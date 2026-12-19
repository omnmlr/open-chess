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
      sourceObserved:!!s?.reference, type:a.kind+'→'+b.kind, playedCp:b.kind==='cp'?b.value:null,bestCp:a.kind==='cp'?a.value:null,cpGap:a.kind==='cp'&&b.kind==='cp'?a.value-b.value:null,
      bestPoints:q.expectedScore?.best??null,playedPoints:q.expectedScore?.played??null,receiptSource:r.evidenceSource,
      depth:r.scoringDepth ?? null,bestDepth:r.scoringBest?.depth??null,playedDepth:r.scoringPlayed?.depth??null,choices:r.legalMoveCount,
      local:q.category,localLoss:q.expectedScoreLoss,input:{before:convert(a),after:convert(b),side:r.side}});
  }
}
assert.equal(eligible.length,1780);
const runner=`
import {readFileSync} from 'node:fs';
import {wplClassify} from './dist/classify.js';
import {getWinPercentLoss} from './dist/engine.js';
const input=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(input.map(r=>{const loss=getWinPercentLoss(r.before,r.after,r.side);return {loss,grade:wplClassify(loss)};})));
`;
const out=spawnSync(process.execPath,['--input-type=module','-e',runner],{cwd:upstream,
  env:{PATH:process.env.PATH??''},input:JSON.stringify(eligible.map(r=>r.input)),encoding:'utf8',timeout:12000});
assert.equal(out.status,0,out.stderr);
const ext=JSON.parse(out.stdout);assert.equal(ext.length,eligible.length);

const logistic=x=>1/(1+Math.exp(-x));
const parameters={base:.00368,floor:.85,range:.70,steepness:.01,midpoint:1500};
const k=r=>r===null?parameters.base:parameters.base*(parameters.floor+parameters.range*logistic(parameters.steepness*(r-parameters.midpoint)));
const grade=v=>v<=0?'best':v<=.02?'excellent':v<=.05?'good':v<.1?'inaccuracy':v<.2?'mistake':'blunder';
assert.deepEqual([0,.02,.05,.1,.2].map(grade),['best','excellent','good','mistake','blunder']);
const getGrade=(r,elo)=>grade(logistic(k(elo)*r.bestCp)-logistic(k(elo)*r.playedCp));
const rows=eligible.flatMap((r,i)=>r.type==='cp→cp'?[{...r,wintr:ext[i].grade,component:getGrade(r,null),at1000:getGrade(r,1000),at1500:getGrade(r,1500),at2000:getGrade(r,2000)}]:[]);
const fields=['local','wintr','component','at1000','at1500','at2000'];
const classes=[...sourceCategories];
const by=(rows)=>Object.fromEntries(fields.map(f=>{
  const tab={};
  for(const r of rows){ if(!r.sourceGlyph)continue; const a=tab[r.sourceGlyph]??={}; a[r[f]]=(a[r[f]]??0)+1; }
  const count=(x,y)=>tab[x]?.[y]??0, rate=(x,y)=>y?+(x/y).toFixed(6):null;
  return [f,{confusion:tab,classes:Object.fromEntries(classes.map(x=>{
    const tp=count(x,x), predicted=classes.reduce((n,y)=>n+count(y,x),0), source=Object.values(tab[x]??{}).reduce((a,b)=>a+b,0);
    return [x,{tp,predictedAmongExplicit:predicted,explicitSourceCount:source,precision:rate(tp,predicted),recall:rate(tp,source)}];
  })), agreement:rate(classes.reduce((a,c)=>a+count(c,c),0),rows.filter(r=>r.sourceGlyph).length)}];
}));
const report=rs=>({games:new Set(rs.map(r=>r.key)).size,cpPairs:rs.length,explicit:rs.filter(r=>r.sourceGlyph).length,
  noGlyphWithSourcePair:rs.filter(r=>!r.sourceGlyph&&r.sourceObserved).length,noSourcePair:rs.filter(r=>!r.sourceObserved).length,
  anchorChanges:rs.filter(r=>new Set([r.at1000,r.at1500,r.at2000]).size>1).length,
  anchorBlunderChanges:rs.filter(r=>new Set([r.at1000,r.at1500,r.at2000].map(x=>x==='blunder')).size>1).length,metrics:by(rs)});
console.log(JSON.stringify({protocol:'fixed source-only comparison, no fit; historical Lichess severity glyphs, not Chess.com',
ledgerSHA256,upstreamRevision,chessLensRevision:'ec309617b6027f096d70c9bf2ada934efdce4b10',
parameters,matePairsExcluded:eligible.length-rows.length,all:report(rows),julySeptember:report(rows.filter(r=>r.month!=='2026-11')),november:report(rows.filter(r=>r.month==='2026-11'))},null,2));
