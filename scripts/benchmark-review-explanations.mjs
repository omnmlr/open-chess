// Composed completed-game controls; no source-player data or training set.
// Real native Stockfish and actual selected/retained engine line prefixes.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createPremiumGameReviewer} from '../src/premium-game-review.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
if(!enginePath?.startsWith('/'))throw Error('Set OPENCHESS_TEST_STOCKFISH to a verified native Stockfish executable.');
const nodes=12000,cases=[
  {id:'missed-knight-fork',fen:'8/4k3/3q4/8/8/4N3/8/K7 w - - 0 1',san:'1. Kb2',result:'0-1',expect:{branch:'alternative',kind:'fork-geometry',capture:'Nxd6'}},
  {id:'opponent-fork-recapture',fen:'k7/8/4n3/8/8/3Q4/P3K3/8 w - - 0 1',san:'1. a3 Nf4+ 2. Kf1 Nxd3',result:'0-1',expect:{branch:'played',kind:'fork-geometry',capture:'Nxd3',recapture:'Kxd3'}},
  {id:'missed-king-skewer',fen:'4q3/8/4k3/8/8/8/8/R6K w - - 0 1',san:'1. Rb1',result:'0-1',expect:{branch:'alternative',kind:'king-skewer-geometry',capture:'Rxe8'}},
  {id:'discovered-attack-not-profit',fen:'4k3/8/8/3q4/8/3N4/7K/3R4 w - - 0 1',san:'1. Nf4 Qxd1',result:'0-1',expect:{branch:'played',kind:'discovered-attack-geometry',capture:null,negativeMaterial:true}},
];
const records=[];
for(const x of cases){
  const pgn=`[SetUp "1"]\n[FEN "${x.fen}"]\n[Result "${x.result}"]\n\n${x.san} ${x.result}`,start=performance.now();
  const r=await createPremiumGameReviewer().reviewPage({pgn,permitted:true,pageSize:1,verifySpecialMoves:false},{enginePath,nodes,timeoutMs:10000});
  const row=r.moveEvidence[0],evidence=r.criticalMoments.find(m=>m.ply===1)?.explanationEvidence??row.explanationEvidence;
  assert.ok(evidence,'The concrete line evidence is missing');
  const branch=evidence[x.expect.branch],event=branch.events.find(m=>m.kind===x.expect.kind);
  assert.ok(event,'Expected observed motif was missing: '+x.id);
  assert.equal(event.shownTargetCapture?.san??null,x.expect.capture);
  if(x.expect.recapture)assert.ok(event.shownTargetCapture.recaptureExamples.includes(x.expect.recapture));
  if(x.expect.negativeMaterial)assert.ok(branch.nominalChangeCp<0);
  records.push({id:x.id,source:'OpenChess hand-constructed legal control; recorded result is an exercise boundary, not player evidence.',fen:x.fen,pgn,
    engine:r.engine,requestedNodes:nodes,wallMs:Math.round(performance.now()-start),resultBytes:Buffer.byteLength(JSON.stringify(r)),
    category:row.quality.category,expectedScoreLoss:row.quality.expectedScoreLoss,lineSource:evidence.source,depth:evidence.achievedSearchDepth,
    played:{san:evidence.played.san,nominalChangeCp:evidence.played.nominalChangeCp,recaptureSequences:evidence.played.recaptureSequences},
    alternative:evidence.alternative?{san:evidence.alternative.san,nominalChangeCp:evidence.alternative.nominalChangeCp}:null,
    matchedPrefix:evidence.comparison,motif:event,expectedControl:x.expect});
}
console.log(JSON.stringify({schema:1,node:process.version,platform:process.platform,arch:process.arch,
  basis:'Four deterministic authored controls, actual native selected line evidence. No claim of forced profit, player-strength measurement or population-level motif recall. Re-run may differ if engine or bounded search changes.',records},null,2));
