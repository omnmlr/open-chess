/*
 * Repeatable local Stockfish review comparison. No network, no cloud, no
 * private game data. Trusted engine must be installed separately.
 * OPENCHESS_STOCKFISH=/absolute/path node scripts/benchmark-advanced-review.mjs
 */
import {performance} from 'node:perf_hooks';
import {arch,cpus,platform,release} from 'node:os';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {isAbsolute} from 'node:path';
import {analyzePlayed,analyzePlayedPageBatch} from '../src/engine.mjs';
import {framePgn,parseFrame} from '../src/history.mjs';
const enginePath=process.env.OPENCHESS_STOCKFISH;
if(!enginePath||!isAbsolute(enginePath))throw Error('Configure an absolute trusted Stockfish executable path via OPENCHESS_STOCKFISH.');
const pgn='1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 1-0';
const game=parseFrame(framePgn(pgn)[0]);
const moves=game.plies.map(p=>p.uci),nodes=8000,trials=3;
const canonical=rows=>rows.map(r=>[r.ply,r.best.bestMove,r.best.bestMoveEvidence.score,r.forced.bestMoveEvidence.score]);
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
async function fresh(){
  const started=performance.now(),comparisons=[];
  for(let i=0;i<moves.length;i++){
    const row=await analyzePlayed({fen:game.startFen,moves:moves.slice(0,i),played:moves[i],enginePath,nodes});
    comparisons.push({...row,ply:i+1});
  }
  return {wallMs:Math.round(performance.now()-started),comparisons,searches:comparisons.reduce((n,x)=>n+x.resources.searches,0),
    processes:comparisons.reduce((n,x)=>n+x.resources.searches,0)};
}
async function reuse(){
  const started=performance.now(),r=await analyzePlayedPageBatch({fen:game.startFen,moves,throughPly:moves.length,nodes,enginePath,timeoutMs:30000});
  if(r.stopError||r.comparisons.length!==moves.length)throw Error('Incomplete sequence benchmark.');
  return {wallMs:Math.round(performance.now()-started),comparisons:r.comparisons,searches:r.resources.searches,processes:r.resources.processes};
}
const summary=[];let engine;
for(let i=0;i<trials;i++){
  // Alternate ordering to reduce warm OS cache/order confounding.
  let a,b;if(i%2){b=await reuse();a=await fresh();}else{a=await fresh();b=await reuse();}
  engine??=a.comparisons[0].best.engine.name;
  summary.push({freshWallMs:a.wallMs,resetWallMs:b.wallMs,freshSearches:a.searches,resetSearches:b.searches,
    freshProcesses:a.processes,resetProcesses:b.processes,comparedPlies:b.comparisons.length,
    exactScoreRowsMatch:JSON.stringify(canonical(a.comparisons))===JSON.stringify(canonical(b.comparisons))});
}
const sha=createHash('sha256');for await(const chunk of createReadStream(enginePath))sha.update(chunk);
const freshMedian=median(summary.map(x=>x.freshWallMs)),resetMedian=median(summary.map(x=>x.resetWallMs));
console.log(JSON.stringify({kind:'local-advanced-review-performance-v1',engine,engineSha256:sha.digest('hex'),environment:{platform:platform(),arch:arch(),kernel:release(),cpu:cpus()[0]?.model,node:process.version},
  pgn,pgnSource:'synthetic legal completed-game fixture, not a recorded human game',nodesPerSearch:nodes,trials:summary,
  freshMedianMs:freshMedian,resetMedianMs:resetMedian,speedRatio:freshMedian/resetMedian,
  limitations:'Small serial local sample; engine startup and OS cache affect timings. No live AWS measurements, concurrency or human-move prediction claims. Exact score-row equality is observed in these fixtures, not a universal reproducibility guarantee.'},null,2));
