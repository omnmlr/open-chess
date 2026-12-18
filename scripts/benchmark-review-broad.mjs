/** Research-only second, independently predeclared, Parquet-source study.
 * Run after extract-review-parquet.py, with exact same scoring-source
 * snapshot as the first pilot. Selection includes no public usernames.
 * Private candidate rows are read locally and never published.
 */
import {readFileSync,writeFileSync,appendFileSync,existsSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {Chess} from 'chess.js';
import {framePgn,parseFrame} from '../src/history.mjs';
import {analyzeSelectedMovesBatch} from '../src/engine.mjs';
import {compareMoveEvidence,commonExactScoringFrame,immediateTactics} from '../src/consumer-advanced-analysis.mjs';
import {scoreMoveQuality,summarizeMoveQuality,REVIEW_METRICS_VERSION} from '../src/review-metrics.mjs';

const [rawDir,priorRaw,priorResults,engineArg,outArg,mode='primary']=process.argv.slice(2);
if(!rawDir||!priorRaw||!priorResults||!engineArg||!outArg||!['primary','selection-only'].includes(mode))
  throw Error('Usage: PARQUET_RAW_DIR PRIOR_RAW_DIR PRIOR_RESULTS ENGINE OUT_DIR [selection-only]');
const enginePath=resolve(engineArg),out=resolve(outArg);
mkdirSync(out,{recursive:true});
const readJson=p=>JSON.parse(readFileSync(p,'utf8'));
const hash=v=>createHash('sha256').update(v).digest('hex');
const jsonHash=v=>hash(JSON.stringify(v));
const seed='openchess-broad-rating-v1',perSide=16,nodes=8000;
const identity=name=>hash(seed+'-split-player:'+name.trim().toLowerCase());
const pools=['bullet','blitz','rapid'];
const bands=['600–1199','1200–1599','1600–1999','2000–2600'];
const band=n=>n<1200?'600–1199':n<1600?'1200–1599':n<2000?'1600–1999':'2000–2600';
const lengthGroup=n=>n<30?'short':n<80?'middle':'long';
const periods={
  '2025-01':{split:'train',quota:10},'2025-02':{split:'train',quota:10},
  '2025-04':{split:'validation',quota:5},'2025-05':{split:'validation',quota:5},
  '2025-08':{split:'test',quota:5},'2025-09':{split:'test',quota:5}
};
const expectedRevision='de4e636eddf568a9394cc01fb0b9e1da04a6babf';
const prior=readJson(join(priorResults,'selection.json'));
const engineSha=hash(readFileSync(enginePath));
const scoringSourceSha=Object.fromEntries(['engine.mjs','consumer-advanced-analysis.mjs','review-metrics.mjs'].map(n=>[n,hash(readFileSync(new URL('../src/'+n,import.meta.url)))]));
if(engineSha!==prior.engineSha||JSON.stringify(scoringSourceSha)!==JSON.stringify(prior.scoringSourceSha))
  throw Error('Broader study must use exact pilot scoring and engine snapshot');
const priorPlayers=new Set();
for(const p of prior.periods) {
  const compressed=readFileSync(join(priorRaw,p.month+'.partial.zst'));
  if(compressed.length!==1048576||hash(compressed)!==p.sha)throw Error('Prior compressed chunk mismatch');
  const frames=framePgn(readFileSync(join(priorRaw,p.month+'.raw.pgn'),'utf8'));
  for(const item of prior.selection.filter(x=>x.month===p.month)) {
    const h=frames[item.sourceFrame]?.headers;
    if(!h||hash(prior.seed+'-game:'+h.Site.replace('/game/','/'))!==item.key
      ||+h.WhiteElo!==item.ratings[0]||+h.BlackElo!==item.ratings[1])
      throw Error('Prior identity proof does not match frozen receipt');
    for(const name of [h.White,h.Black]){
      const k=identity(name);
      if(priorPlayers.has(k))throw Error('Prior player repeated');
      priorPlayers.add(k);
    }
  }
}
if(priorPlayers.size!==prior.globalDistinctPlayers)throw Error('Prior disjoint player audit failed');
const ext=readJson(join(rawDir,'extraction-evidence.json'));
if(ext.revision!==expectedRevision||ext.seed!=='openchess-broad-parquet-v1'||ext.license!=='CC0-1.0'
  ||ext.shards.length!==18||ext.shards.some(s=>s.groupReceipts.length!==2)
  ||ext.rangeAttemptedBytes>150000000)
  throw Error('Invalid or incomplete predeclared source extraction');
const extractionEvidenceSha=hash(readFileSync(join(rawDir,'extraction-evidence.json')));
const byMonth=new Map();
for(const s of ext.shards) {
  const raw=readFileSync(join(rawDir,'candidates',hash(s.shard)+'.jsonl'));
  if(hash(raw)!==s.candidateSha256)throw Error('Candidate range output mismatch');
  for(const r of raw.toString('utf8').split('\n').filter(Boolean).map(JSON.parse)) {
    const list=byMonth.get(s.month)??[];list.push(r);byMonth.set(s.month,list);
  }
}
const headerNames=['Event','Site','White','Black','Result','WhiteElo','BlackElo','UTCDate','UTCTime','ECO','Termination','TimeControl'];
function makeFrame(raw) {
  const headers=headerNames.filter(k=>raw[k]!==null&&raw[k]!==undefined).map(k=>{
    let v=String(raw[k]);
    if(k==='UTCDate')v=v.replaceAll('-','.');
    if(/[\r\n\x00-\x1f]/.test(v)||v.length>512)throw Error('Invalid header');
    return '['+k+' "'+v.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"]';
  }).join('\n');
  const frames=framePgn(headers+'\n\n'+String(raw.movetext));
  if(frames.length!==1||frames[0].bad)return null;
  return frames[0];
}
const selected=[],seenPlayers=new Set(priorPlayers),seenGames=new Set(),counts={};
for(const [month,period] of Object.entries(periods)) {
  const list=byMonth.get(month)??[];
  const byCell=new Map();
  const tally={sourceMetadataEligible:list.length,preselectedCandidates:0,priorPlayerOverlapRejected:0,
    currentStudyPlayerOverlapRejected:0,duplicateGamesRejected:0,illegalRejected:0,cells:{}};
  counts[month]=tally;
  for(const r of list) {
    const pool=/^Rated (Bullet|Blitz|Rapid) game$/.exec(r.Event??'')?.[1]?.toLowerCase();
    if(!pool||!/^https:\/\/lichess\.org\/(?:game\/)?[A-Za-z0-9]{8}$/.test(r.Site??'')
      ||!r.UTCDate?.startsWith(month)||!r.White||!r.Black||!r._source?.path
      ||r._source.month!==month||r._source.split!==period.split
      ||!['1-0','0-1','1/2-1/2'].includes(r.Result))continue;
    const ratings=[r.WhiteElo,r.BlackElo];
    if(ratings.some(x=>!Number.isInteger(x)||x<600||x>2600)||Math.abs(ratings[0]-ratings[1])>400)continue;
    let f;try{f=makeFrame(r)}catch{continue}if(!f)continue;
    const approx=f.moves.filter(t=>!/^\d+\.+$|^\.+$|^(?:1-0|0-1|1\/2-1\/2|\*)$/.test(t)).length;
    if(approx<18||approx>150)continue;
    const group=band((ratings[0]+ratings[1])/2);
    const gameKey=hash(seed+'-game:'+r.Site.replace('/game/','/'));
    const identities=[identity(r.White),identity(r.Black)];
    const sortKey=hash(seed+'-sample:'+month+':'+gameKey);
    const cell=pool+':'+group;
    byCell.set(cell,[...(byCell.get(cell)??[]),{frame:f,pool,group,ratings,gameKey,sortKey,identities,approx,source:r._source,timeControl:r.TimeControl,utc:r.UTCDate+'T'+r.UTCTime+'Z'}]);
    tally.preselectedCandidates++;
  }
  for(const pool of pools)for(const group of bands) {
    const cell=pool+':'+group;
    const candidates=(byCell.get(cell)??[]).sort((a,b)=>a.sortKey.localeCompare(b.sortKey));
    const picked=[],strata={short:0,middle:0,long:0},tried=new Set();
    const extra=Math.max(1,Math.floor(period.quota/4));
    const quotaByLength={short:extra,middle:period.quota-2*extra,long:extra};
    const attempt=c=>{
      if(tried.has(c.gameKey))return false;tried.add(c.gameKey);
      if(seenGames.has(c.gameKey)){tally.duplicateGamesRejected++;return false;}
      if(c.identities.some(x=>priorPlayers.has(x))){tally.priorPlayerOverlapRejected++;return false;}
      if(c.identities[0]===c.identities[1]||c.identities.some(x=>seenPlayers.has(x))){tally.currentStudyPlayerOverlapRejected++;return false;}
      let g;try{g=parseFrame(c.frame,'lichess');if(!g.complete||g.plies.length<18||g.plies.length>150)throw Error('not eligible');}
      catch{tally.illegalRejected++;return false;}
      for(const x of c.identities)seenPlayers.add(x);seenGames.add(c.gameKey);
      const length=lengthGroup(g.plies.length);
      strata[length]++;
      picked.push({key:c.gameKey,split:period.split,month,pool,band:group,ratings:c.ratings,
        source:c.source,length,game:g,playerKeys:c.identities,timeControl:c.timeControl,utc:c.utc});
      return true;
    };
    for(const stratum of ['short','middle','long'])for(const c of candidates) {
      if(strata[stratum]>=quotaByLength[stratum])break;
      if(lengthGroup(c.approx)===stratum)attempt(c);
    }
    for(const c of candidates) {if(picked.length>=period.quota)break;attempt(c);}
    tally.cells[cell]={available:candidates.length,selected:picked.length,target:period.quota,
      deficit:period.quota-picked.length,byLength:strata};
    selected.push(...picked);
  }
}
const allKeys=new Set(selected.flatMap(x=>x.playerKeys));
if(allKeys.size!==selected.length*2||[...allKeys].some(k=>priorPlayers.has(k)))throw Error('Player overlap in broader selection');
const manifest={version:1,seed,source:'Official CC0 Lichess sparse Parquet ranges',extractionEvidenceSha,
  datasetRevision:expectedRevision,periods:Object.entries(periods).map(([month,p])=>({month,...p})),pools,
  metric:REVIEW_METRICS_VERSION,engineSha,scoringSourceSha,perSide,primaryNodes:8000,repeatNodes:32000,
  filters:'Rated bullet/blitz/rapid, completed legal standard starts, 18–150 plies, both rated 600–2600, absolute rating gap <=400, explicit bot titles/Abandoned/Rules infraction excluded, disjoint within study and from prior 734 handles.',
  counts,excludedPriorSelectionHash:prior.selectionHash,excludedPriorDistinctPlayers:priorPlayers.size,
  globalDistinctPlayers:allKeys.size,priorPlayerOverlap:0,
  selection:selected.map(x=>({key:x.key,split:x.split,month:x.month,pool:x.pool,band:x.band,
    ratings:x.ratings,length:x.length,plies:x.game.plies.length,source:x.source,timeControl:x.timeControl,utc:x.utc}))};
manifest.selectionHash=jsonHash(manifest.selection);
const mp=join(out,'selection.json');
if(existsSync(mp)&&jsonHash(readJson(mp))!==jsonHash(manifest))throw Error('Selection changed; cannot resume');
writeFileSync(mp,JSON.stringify(manifest,null,2)+'\n');
const outcomes={selectionHash:manifest.selectionHash,results:Object.fromEntries(selected.map(x=>[x.key,x.game.result]))};
const op=join(out,'outcome-labels.json');
if(existsSync(op)&&jsonHash(readJson(op))!==jsonHash(outcomes))throw Error('Labels changed');
writeFileSync(op,JSON.stringify(outcomes,null,2)+'\n');
const splitCounts={};for(const x of selected)splitCounts[x.split+'/'+x.pool]=(splitCounts[x.split+'/'+x.pool]??0)+1;
console.log(JSON.stringify({phase:'selection',games:selected.length,globalDistinctPlayers:allKeys.size,
  excludedPriorPlayers:priorPlayers.size,splitCounts,selectionHash:manifest.selectionHash}));
if(mode==='selection-only')process.exit(0);

const ledgerPath=join(out,'primary.jsonl');
const done=new Set(existsSync(ledgerPath)?readFileSync(ledgerPath,'utf8').trim().split('\n').filter(Boolean).map(l=>{
  const r=JSON.parse(l);
  if(r.selectionHash!==manifest.selectionHash||r.nodes!==nodes||r.engineSha!==engineSha||jsonHash(r.scoringSourceSha)!==jsonHash(scoringSourceSha))throw Error('Cannot resume mixed evidence');
  return r.key;
}):[]);
function evenly(items,n) {
  return items.length<=n?[...items]:[...new Set(Array.from({length:n},(_,k)=>items[Math.round(k*(items.length-1)/(n-1))]))];
}
function proofLine(row) {
  return row?{uci:row.pv[0],score:row.score,wdl:row.wdl,depth:row.depth,nodes:row.nodes}:null;
}
async function evaluateGame(x) {
  const g=x.game,moves=g.plies.map(p=>p.uci);
  const selection=['w','b'].flatMap(color=>evenly(g.plies.filter(p=>p.turn===color).map(p=>p.ply),perSide)).sort((a,b)=>a-b);
  const receipts=[],timeouts=[];
  let requestedNodes=0,reportedNodes=0,searches=0;
  const t=performance.now();
  for(let i=0;i<selection.length;i+=8) {
    try {
      const r=await analyzeSelectedMovesBatch({fen:g.startFen,moves,selectedPlies:selection.slice(i,i+8),
        nodes,enginePath,timeoutMs:30000,retainExactEvidence:true});
      if(r.stopError)timeouts.push(String(r.stopError).slice(0,160));
      for(const comp of r.comparisons) {
        const p=g.plies[comp.ply-1],side=p.turn==='w'?'white':'black',legalMoveCount=new Chess(p.before).moves().length;
        const best=comp.best.bestMoveEvidence,played=comp.forced.bestMoveEvidence;
        const tactical=immediateTactics(g.startFen,moves.slice(0,p.ply-1),comp.played,comp.best.bestMove);
        const finalRow={ply:p.ply,side,uci:p.uci,best:proofLine(best),played:proofLine(played),
          legalMoveCount,tactical,comparison:compareMoveEvidence(best,played)};
        const fallback=commonExactScoringFrame(comp,best,played,tactical);
        const q=scoreMoveQuality(fallback?{...finalRow,best:fallback.best,played:fallback.played,comparison:fallback.comparison}:finalRow);
        const finalQuality=scoreMoveQuality(finalRow);
        receipts.push({ply:p.ply,side,category:q.category,status:q.status,accuracyEligible:q.accuracyEligible,
          expectedScoreLoss:q.expectedScoreLoss,bestExpectedScore:q.expectedScore.best,
          qualitySource:fallback?(fallback.achievedDepth===null?'proved-immediate-mate':'common-exact-frame'):'final',
          scoringDepth:fallback?.achievedDepth??null,
          finalQuality:{category:finalQuality.category,status:finalQuality.status,accuracyEligible:finalQuality.accuracyEligible,expectedScoreLoss:finalQuality.expectedScoreLoss},
          legalMoveCount,bestDepth:best?.depth??null,playedDepth:played?.depth??null,cpLoss:comp.cpLoss});
        requestedNodes+=comp.resources.requestedNodes;reportedNodes+=comp.resources.reportedNodes;searches+=comp.resources.searches;
      }
    }catch(e){timeouts.push(String(e).slice(0,160));}
  }
  const summary=summarizeMoveQuality(receipts,{totalPlies:g.plies.length});
  appendFileSync(ledgerPath,JSON.stringify({key:x.key,split:x.split,month:x.month,pool:x.pool,band:x.band,
    length:x.length,plies:g.plies.length,ratings:x.ratings,selectedPlies:selection,receipts,coverage:summary.coverage,
    accuracy:summary.sides,timeMs:Math.round(performance.now()-t),searches,requestedNodes,reportedNodes,
    failures:timeouts,engineSha,scoringSourceSha,nodes,selectionHash:manifest.selectionHash})+'\n');
}
const pending=selected.filter(x=>!done.has(x.key));
let n=0;for(const item of pending) {
  await evaluateGame(item);n++;
  if(n===1||n%8===0||n===pending.length)console.log(JSON.stringify({
    phase:'engine',mode:'primary',completed:done.size+n,total:selected.length,lastSplit:item.split,lastPool:item.pool}));
}
