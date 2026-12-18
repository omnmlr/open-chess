/**
 * Research-only, not the hosted product. Analyze a bounded, predeclared
 * sample of CC0 Lichess games with the actual OpenChess native-engine path.
 * No private API, identities, PGNs or source URLs are retained in output.
 * Download each pinned prefix according to research/game-review/mathematics.md.
 * Run: node scripts/benchmark-review-rating.mjs RAW_DIR ENGINE OUTPUT_DIR
 *
 * RAW_DIR contains 2026-07.raw.pgn, 2026-09.raw.pgn, 2026-11.raw.pgn
 * and their original .partial.zst (exact SHA below).
 */
import {readFileSync,writeFileSync,appendFileSync,existsSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {Chess} from 'chess.js';
import {framePgn, parseFrame} from '../src/history.mjs';
import {analyzeSelectedMovesBatch} from '../src/engine.mjs';
import {compareMoveEvidence, commonExactScoringFrame, immediateTactics} from '../src/consumer-advanced-analysis.mjs';
import {scoreMoveQuality, summarizeMoveQuality,REVIEW_METRICS_VERSION} from '../src/review-metrics.mjs';

const [rawDir,engineArg,outArg,mode='primary']=process.argv.slice(2);
if(!rawDir||!engineArg||!outArg||!['primary','repeat-depth'].includes(mode))
  throw Error('Usage: RAW_DIR ENGINE OUTPUT_DIR [primary|repeat-depth]');
const enginePath=resolve(engineArg),out=resolve(outArg);
mkdirSync(out,{recursive:true});
const hash=v=>createHash('sha256').update(v).digest('hex');
const jsonHash=v=>hash(JSON.stringify(v));
const engineSha=hash(readFileSync(enginePath));
const scoringSourceSha=Object.fromEntries(['engine.mjs','consumer-advanced-analysis.mjs','review-metrics.mjs'].map(name=>[name,hash(readFileSync(new URL('../src/'+name,import.meta.url)))]));
const periods=[
  {month:'2026-07',split:'train',quota:24,sha:'a7c5ec8f9070c8480f21e6e4d484ddc46bf9239316bc0e7f9b84ad60bb187b37'},
  {month:'2026-09',split:'validation',quota:10,sha:'ea2225ee27cabf15fb2a1aad3b71e5dea7f20fad53ab191aa192d4af0d5dec88'},
  {month:'2026-11',split:'test',quota:12,sha:'14c61c41022a47fbaef316d3452825ef16d89602c01ace5a22b815be741fc335'}
];
const decodedSha = {
  '2026-07':'f8627ed1c85cfe20113540080e4e5c1c1054ca840bdcc5328888ae472239a2f3',
  '2026-09':'cce009df6ddc441e7540fe332a9a8e957e1683cd8c479ca973d27ef8ae668aeb',
  '2026-11':'98db2c233e0a9ba062279092a19be39038320ef1f818e8b31d5f88ac6e88d379'
};
const seed='openchess-review-rating-v1';
const perSide=16,nodes=mode==='primary'?8000:32000;
const privacyIdentity=name=>hash(seed+'-split-player:'+name.trim().toLowerCase());
const band=n=>n<1200?'600–1199':n<1600?'1200–1599':n<2000?'1600–1999':'2000–2600';
const lengthGroup=n=>n<30?'short':n<80?'middle':'long';
const pools=['blitz','rapid'];
const bands=['600–1199','1200–1599','1600–1999','2000–2600'];
const seenPlayers=new Set(),seenGames=new Set(),selected=[],counts={};

function evenly(items,n) {
  if(items.length<=n)return [...items];
  return [...new Set(Array.from({length:n},(_,k)=>items[Math.round(k*(items.length-1)/(n-1))]))];
}

for(const spec of periods) {
  const prefix=readFileSync(join(rawDir,spec.month+'.partial.zst'));
  if(prefix.length!==1048576||hash(prefix)!==spec.sha)throw Error('Mismatched pinned Lichess prefix: '+spec.month);
  const bytes=readFileSync(join(rawDir,spec.month+'.raw.pgn'));
  if(hash(bytes)!==decodedSha[spec.month])throw Error('Mismatched decoded prefix: '+spec.month);
  const raw=bytes.toString('utf8');
  const frames=framePgn(raw);
  const byCell=new Map(),tally={rawFrames:frames.length,metadataEligible:0,illegalRejected:0,duplicatePlayersRejected:0,duplicateGamesRejected:0,cells:{}};
  counts[spec.split]=tally;
  for (let i=0;i<frames.length;i++) {
    const f=frames[i], h=f.headers;
    const pool=/^Rated (Blitz|Rapid)(?:\s|$)/i.exec(h.Event??'')?.[1].toLowerCase();
    if(!pool||f.bad||!/^https:\/\/lichess\.org\/(?:game\/)?[A-Za-z0-9]{8}$/.test(h.Site??'')
      || !h.White||!h.Black||!h.UTCDate?.startsWith(spec.month.replace('-','.'))
      || !/^\d{3,4}$/.test(h.WhiteElo??'')||!/^\d{3,4}$/.test(h.BlackElo??'')
      || !/^(1-0|0-1|1\/2-1\/2)$/.test(h.Result??'')
      || h.Termination==='Abandoned'||h.Termination==='Rules infraction'||h.SetUp==='1'||h.FEN)
      continue;
    const ratings=[+h.WhiteElo,+h.BlackElo];
    if(ratings.some(r=>r<600||r>2600)||Math.abs(ratings[0]-ratings[1])>400)continue;
    // PGN moves are already framed, with standalone move numbers and a result.
    // Pre-stratify length without replay; selected candidates are verified below.
    const approx=f.moves.filter(t=>!/^\d+\.+$|^\.+$|^(?:1-0|0-1|1\/2-1\/2|\*)$/.test(t)).length;
    if(approx<18||approx>150)continue;
    const avg=(ratings[0]+ratings[1])/2;
    const group=band(avg), cell=pool+':'+group;
    const gameKey=hash(seed+'-game:'+h.Site.replace('/game/','/'));
    const sortKey=hash(seed+'-sample:'+spec.month+':'+gameKey);
    const identities=[privacyIdentity(h.White),privacyIdentity(h.Black)];
    byCell.set(cell,[...(byCell.get(cell)??[]),{frame:f,pool,ratings,group,approx,gameKey,sortKey,identities,sourceFrame:i}]);
    tally.metadataEligible++;
  }
  for(const pool of pools)for(const group of bands) {
    const cell=pool+':'+group;
    const candidates=(byCell.get(cell)??[]).sort((a,b)=>a.sortKey.localeCompare(b.sortKey));
    const picked=[], strata={short:0,middle:0,long:0};
    const quotaByLength={short:Math.max(1,Math.floor(spec.quota/4)),
      long:Math.max(1,Math.floor(spec.quota/4)),
      middle:spec.quota-2*Math.max(1,Math.floor(spec.quota/4))};
    const tried=new Set();
    const attempt=c=>{
      if(tried.has(c.gameKey))return false;tried.add(c.gameKey);
      if(seenGames.has(c.gameKey)){tally.duplicateGamesRejected++;return false;}
      if(c.identities[0]===c.identities[1]||c.identities.some(x=>seenPlayers.has(x))){tally.duplicatePlayersRejected++;return false;}
      let g;
      try{g=parseFrame(c.frame,'lichess');if(!g.complete||g.plies.length<18||g.plies.length>150)throw Error('not eligible');}
      catch{tally.illegalRejected++;return false;}
      for(const p of c.identities)seenPlayers.add(p);
      seenGames.add(c.gameKey);
      const length=lengthGroup(g.plies.length);
      strata[length]++;
      picked.push({key:c.gameKey,split:spec.split,month:spec.month,pool,band:group,ratings:c.ratings,
        sourceFrame:c.sourceFrame,game:g,length,playerKeys:c.identities});
      return true;
    };
    for(const stratum of ['short','middle','long']) {
      for(const c of candidates) {
        if(strata[stratum]>=quotaByLength[stratum])break;
        if(lengthGroup(c.approx)===stratum)attempt(c);
      }
    }
    for(const c of candidates) {
      if(picked.length>=spec.quota)break;
      attempt(c);
    }
    tally.cells[cell]={available:candidates.length,selected:picked.length,byLength:strata};
    selected.push(...picked);
  }
}
const allSelected=selected;
const absProof=new Set(allSelected.flatMap(x=>x.playerKeys));
if(absProof.size!==allSelected.length*2)throw Error('Player overlap in chosen games');
const manifest={version:1,seed,source:'Lichess standard rated CC0 bounded chronological prefixes',periods,
  metric:REVIEW_METRICS_VERSION,engineSha,scoringSourceSha,perSide,primaryNodes:8000,repeatNodes:32000,
  filters:'Blitz/rapid, completed standard starts, 18–150 plies, both rated 600–2600, absolute rating gap <=400, no explicit Abandoned/Rules infraction, all selected games and normalized player identities disjoint.',
  counts,globalDistinctPlayers:absProof.size,
  selection:allSelected.map(x=>({key:x.key,split:x.split,month:x.month,pool:x.pool,band:x.band,
    sourceFrame:x.sourceFrame,ratings:x.ratings,length:x.length,plies:x.game.plies.length}))};
manifest.selectionHash=jsonHash(manifest.selection);
// Preserve identity-disjoint proof by checking all source frame names in
// memory; only aggregate count is kept in the published artifact.
const mp=join(out,'selection.json');
if(existsSync(mp)&&jsonHash(JSON.parse(readFileSync(mp,'utf8')))!==jsonHash(manifest))
  throw Error('Cannot resume against a different dataset/engine/sample plan');
writeFileSync(mp,JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({phase:'selection',games:allSelected.length,counts,globalDistinctPlayers:absProof.size,
  selectionHash:manifest.selectionHash,engineSha}));

const jobs=mode==='primary'?allSelected:
  // 4 test games per pool and length group, independent of model fit or error.
  pools.flatMap(pool=>['short','middle','long'].flatMap(length=>
    allSelected.filter(x=>x.split==='test'&&x.pool===pool&&x.length===length)
      .sort((a,b)=>a.key.localeCompare(b.key)).slice(0,4)));
const ledgerPath=join(out,mode==='primary'?'primary.jsonl':'depth-repeat.jsonl');
const done=new Set(existsSync(ledgerPath)?readFileSync(ledgerPath,'utf8').trim().split('\n').filter(Boolean).map(l=>{
  const r=JSON.parse(l);
  if(r.selectionHash!==manifest.selectionHash||r.nodes!==nodes||r.engineSha!==engineSha||jsonHash(r.scoringSourceSha)!==jsonHash(scoringSourceSha))throw Error('Cannot resume mixed engine evidence');
  return r.key;
}):[]);

function proofLine(row) {
  if(!row)return null;
  return {uci:row.pv[0],score:row.score,wdl:row.wdl,depth:row.depth,nodes:row.nodes};
}

function chosen(g) {
  const white=g.plies.filter(p=>p.turn==='w').map(p=>p.ply),black=g.plies.filter(p=>p.turn==='b').map(p=>p.ply);
  return [...evenly(white,perSide),...evenly(black,perSide)].sort((a,b)=>a-b);
}

async function evaluateGame(x) {
  const g=x.game,selection=chosen(g),moves=g.plies.map(p=>p.uci);
  const receipts=[],timeouts=[];
  let requestedNodes=0,reportedNodes=0,searches=0;
  const t=performance.now();
  for(let i=0;i<selection.length;i+=8) {
    const batch=selection.slice(i,i+8);
    try{
      const r=await analyzeSelectedMovesBatch({fen:g.startFen,moves,selectedPlies:batch,nodes,enginePath,timeoutMs:30000,retainExactEvidence:true});
      if(r.stopError)timeouts.push(String(r.stopError).slice(0,160));
      for(const comp of r.comparisons){
        const p=g.plies[comp.ply-1],side=p.turn==='w'?'white':'black';
        const lb=new Chess(p.before);
        const legalMoveCount=lb.moves().length;
        const best=comp.best.bestMoveEvidence,played=comp.forced.bestMoveEvidence;
        const tactical=immediateTactics(g.startFen,moves.slice(0,p.ply-1),comp.played,comp.best.bestMove);
        const finalRow={ply:p.ply,side,uci:p.uci,best:proofLine(best),played:proofLine(played),
          legalMoveCount,tactical,comparison:compareMoveEvidence(best,played)};
        const fallback=commonExactScoringFrame(comp,best,played,tactical);
        // Exactly the premium review's scoring-evidence substitution; final
        // PV/score remains separate. Keep both final and amended coverage
        // to quantify the change without repeating engine queries.
        const scoringRow=fallback?{...finalRow,best:fallback.best,played:fallback.played,comparison:fallback.comparison}:finalRow;
        const q=scoreMoveQuality(scoringRow);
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
  const record={key:x.key,split:x.split,month:x.month,pool:x.pool,band:x.band,length:x.length,
    plies:g.plies.length,ratings:x.ratings,selectedPlies:selection,receipts,
    coverage:summary.coverage,accuracy:summary.sides,timeMs:Math.round(performance.now()-t),
    searches,requestedNodes,reportedNodes,failures:timeouts,engineSha,scoringSourceSha,nodes,selectionHash:manifest.selectionHash};
  appendFileSync(ledgerPath,JSON.stringify(record)+'\n');
}
const pending=jobs.filter(x=>!done.has(x.key));
let count=0;
for(const item of pending) {
  await evaluateGame(item);
  count++;
  if(count===1||count%8===0||count===pending.length)console.log(JSON.stringify({
    phase:'engine',mode,completed:done.size+count,total:jobs.length,lastSplit:item.split,lastPool:item.pool}));
}
