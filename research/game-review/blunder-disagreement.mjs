import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';

const upstreamRevision='626872da98c2c74a1eae1f6126dea0be60d91b44';
const upstream=resolve(process.argv[2]??'');
const pin=spawnSync('git',['-C',upstream,'rev-parse','HEAD'],{encoding:'utf8'});
assert.equal(pin.status,0,'Supply the separate, built pinned upstream checkout.');assert.equal(pin.stdout.trim(),upstreamRevision);
const bytes=readFileSync(new URL('./accuracy-reference/primary.jsonl.gz',import.meta.url));
const ledgerSHA256=createHash('sha256').update(bytes).digest('hex');
assert.equal(ledgerSHA256,'55db8ea53b92c003f43fe48f38341e22d5ce738004f4cd39756f7626b1583fd1');
const games=gunzipSync(bytes).toString('utf8').trim().split('\n').map(JSON.parse);
const frozen=JSON.parse(readFileSync(new URL('./accuracy-reference/selection.json',import.meta.url)));
assert.equal(games.length,35);
assert.equal(frozen.selectedDistinctPlayers,70);
assert.deepEqual(new Set(games.map(x=>x.key)),new Set(frozen.selection.map(x=>x.key)));
const exact=(x,side)=>['cp','mate'].includes(x?.kind)&&x.bound==='exact'&&x.perspective===side&&Number.isSafeInteger(x.value);
const sigmoid=(v)=>1/(1+Math.exp(-.00368208*Math.max(-1000,Math.min(1000,v))));
const sourceCategories=new Set(['inaccuracy','mistake','blunder']);
const eligible=[];
for(const g of games){
  const source=new Map(g.sourceRows.map(x=>[x.ply,x]));
  const measured=g.localRows.filter(x=>x.quality?.accuracyEligible===true).length;
  for(const r of g.localRows){
    const a=r.scoringBest?.score,b=r.scoringPlayed?.score,q=r.quality, s=source.get(r.ply);
    if(!q?.accuracyEligible||!Number.isFinite(q.expectedScoreLoss)||r.legalMoveCount<2||!exact(a,r.side)||!exact(b,r.side))continue;
    const convert=x=>({type:x.kind,value:r.side==='white'?x.value:-x.value});
    eligible.push({key:g.key,month:g.month,pool:g.pool,band:g.ratingBand,length:g.lengthBand,coverage:measured/g.plies,
      sourceGlyph:s?.reference&&sourceCategories.has(s.sourceErrorGlyph)?s.sourceErrorGlyph:null,
      sourceObserved:!!s?.reference, type:a.kind+'→'+b.kind, bestCp:a.kind==='cp'?a.value:null,cpGap:a.kind==='cp'&&b.kind==='cp'?a.value-b.value:null,
      bestPoints:q.expectedScore?.best??null,playedPoints:q.expectedScore?.played??null,receiptSource:r.evidenceSource,
      depth:r.scoringDepth ?? null,bestDepth:r.scoringBest?.depth??null,playedDepth:r.scoringPlayed?.depth??null,choices:r.legalMoveCount,
      local:q.category,localLoss:q.expectedScoreLoss,input:{before:convert(a),after:convert(b),side:r.side},
      candidateLoss:a.kind==='cp'&&b.kind==='cp'?(q.expectedScoreLoss+Math.max(0,sigmoid(a.value)-sigmoid(b.value)))/2:null});
  }
}
assert.equal(eligible.length,1780);
const runner=`
import {readFileSync} from 'node:fs';
import {wplClassify} from './dist/classify.js';
import {getWinPercentLoss} from './dist/engine.js';
const input=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(input.map(r=>{const loss=getWinPercentLoss(r.before,r.after,r.side);return {loss,blunder:wplClassify(loss)==='blunder'};})));
`;
const out=spawnSync(process.execPath,['--input-type=module','-e',runner],{cwd:upstream,
  env:{PATH:process.env.PATH??''},input:JSON.stringify(eligible.map(r=>r.input)),encoding:'utf8',timeout:12000});
assert.equal(out.status,0,out.stderr);
const ext=JSON.parse(out.stdout);assert.equal(ext.length,eligible.length);
const both=(a,b)=>a&&b?'both':a?'openChessOnly':b?'wintrOnly':'neither';
const rows=eligible.map((r,i)=>({...r,wintr:ext[i].blunder,direction:both(r.local==='blunder',ext[i].blunder)}));
const directions=['both','openChessOnly','wintrOnly','neither'];
const cells={localOpenChessRMSUses:'WDL expected score',wintrUses:'exact numeric Wintr WPL only',topTwoGap:'not measured',mateAvailability:'unknown unless actual proved-immediate-mate context is recorded as scoring source'};
const cpBand=c=>c===null?'not-cp-or-unavailable':c<=-400?'≤−400':c<=-150?'(−400,−150]':c<150?'(−150,+150)':c<400?'[+150,+400)':'≥+400';
const gap=c=>c===null?'unknown/non-cp':c<0?'negative-order':c<=50?'0–50':c<=150?'>50–150':c<=300?'>150–300':'>300';
const saturation=p=>p===null?'unknown':p<=.05?'≤.05':p<=.20?'(.05,.20]':p<.80?'(.20,.80)':p<.95?'[.80,.95)':'≥.95';
const choices=c=>c<=5?'2–5':c<=15?'6–15':'>15';
const depth=c=>Number.isSafeInteger(c)?c<6?'<6':c<=9?'6–9':'>9':'not-reported';
const coverage=c=>c<.8?'<.80':c<.95?'[.80,.95)':'≥.95';
const factors={
  bestRootCP:r=>cpBand(r.bestCp),bestVsPlayedCPGap:r=>gap(r.cpGap),bestExpectedPoints:r=>saturation(r.bestPoints),
  playedExpectedPoints:r=>saturation(r.playedPoints),scoreKinds:r=>r.type,
  scoreReceiptSource:r=>r.receiptSource??'unknown',mateProofScope:r=>r.receiptSource==='proved-immediate-mate'?'recorded immediate-mate mixed-depth proof':'not established by ledger',
  legalChoices:r=>choices(r.choices),commonScoringDepth:r=>depth(r.depth),bestDepth:r=>depth(r.bestDepth),playedDepth:r=>depth(r.playedDepth),
  timeControl:r=>r.pool,meanRatingBand:r=>r.band,gamesLength:r=>r.length,eligibleGameCoverage:r=>coverage(r.coverage),
};
function summarize(observed){
  return Object.fromEntries(directions.map(dir=>{
    const a=observed.filter(r=>r.direction===dir); const glyph=n=>a.filter(r=>r.sourceGlyph===n).length;
    return [dir,{n:a.length, explicitSourceBlunder:glyph('blunder'),explicitSourceMistake:glyph('mistake'),explicitSourceInaccuracy:glyph('inaccuracy'),
      noSourceErrorGlyph:a.filter(r=>r.sourceObserved&&!r.sourceGlyph).length,sourcePairMissing:a.filter(r=>!r.sourceObserved).length}];
  }));
}
function group(f){
  return Object.fromEntries([...new Set(rows.map(f))].sort().map(value=>[value,summarize(rows.filter(r=>f(r)===value))]));
}
const split=[...new Set(rows.map(r=>r.month))].sort();
assert.deepEqual(split,['2026-07','2026-09','2026-11']);
const cpRows=rows.filter(r=>r.candidateLoss!==null);
const training=cpRows.filter(r=>r.month!==split.at(-1)),held=cpRows.filter(r=>r.month===split.at(-1));
const count=(n,d)=>d?+(n/d).toFixed(6):null;
function evaluate(list,predict){
  const c={tp:0,fp:0,tn:0,fn:0};
  let positives=0;
  const labeled=list.filter(r=>r.sourceGlyph!==null);
  for(const r of labeled){
    const p=predict(r),y=r.sourceGlyph==='blunder';if(y)positives++;
    c[y?p?'tp':'fn':p?'fp':'tn']++;
  }
  const negatives=labeled.length-positives;
  return {nExactCP:list.length,labeled:labeled.length,positives,negatives,...c,
    precision:count(c.tp,c.tp+c.fp),recall:count(c.tp,positives),specificity:count(c.tn,negatives),
    balancedAccuracy:positives&&negatives ? (c.tp/positives+c.tn/negatives)/2 : null};
}
const grid=[.125,.150,.175,.200,.225,.250,.275,.300];
const fits=grid.map(t=>({threshold:t,...evaluate(training,r=>r.candidateLoss>t)}));
assert.ok(fits[0].positives>=5&&fits[0].negatives>=5);
const winner=fits.slice().sort((a,b)=>b.balancedAccuracy-a.balancedAccuracy||Math.abs(a.threshold-.20)-Math.abs(b.threshold-.20)||b.threshold-a.threshold)[0];
const theModels={
  openChess:r=>r.local==='blunder',wintrWPL:r=>r.wintr,neutralMidpoint:r=>r.candidateLoss>winner.threshold
};
const compare=side=>Object.fromEntries(Object.entries(theModels).map(([k,fn])=>[k,evaluate(side,fn)]));
const heldByGame=Object.groupBy(held.filter(r=>r.sourceGlyph!==null),r=>r.key);
function bootstrap(reference){
  const games=Object.values(heldByGame);
  assert.ok(games.length>0);
  let sr=0xdeca1f7;const pick=n=>{sr=(Math.imul(sr,1664525)+1013904223)>>>0;return Math.floor(sr/2**32*n);};
  const diffs=[];
  for(let i=0;i<2000;i++){
    const draw=games.flatMap(()=>games[pick(games.length)]);
    const a=evaluate(draw,theModels.neutralMidpoint).balancedAccuracy,b=evaluate(draw,theModels[reference]).balancedAccuracy;
    if(a!==null&&b!==null)diffs.push(a-b);
  }
  diffs.sort((a,b)=>a-b);
  return {games:games.length,replicates:diffs.length,interval95:[diffs[Math.floor(.025*diffs.length)],diffs[Math.ceil(.975*diffs.length)-1]]};
}
console.log(JSON.stringify({metadata:{ledgerSHA256, games:games.length, upstreamRevision, cells,
  caveat:'Selected positions and historical Lichess PGN glyphs are not Chess.com labels or human coaching truth. No unseen external benchmark.'},
  all:summarize(rows),strata:Object.fromEntries(Object.entries(factors).map(([k,f])=>[k,group(f)])),
  challenger:{model:'unweighted midpoint of actual WDL and independently specified same-root CP sigmoid; calibrated threshold only',
    trainingMonths:split.slice(0,-1),heldMonth:split.at(-1),trainingGames:new Set(training.map(r=>r.key)).size,heldGames:new Set(held.map(r=>r.key)).size,
    threshold:winner.threshold,grid:fits,training:compare(training),held:compare(held),heldDirection:summarize(held),
    heldGameBootstrapBalancedAccuracyGain95:Object.fromEntries(['openChess','wintrWPL'].map(k=>[k,bootstrap(k)]))
  }
},null,2));
