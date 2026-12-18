// Standalone MIT Stockfish rank baseline for the frozen post-training fixture.
// Does not access Maia, broad rating holdout, or external services.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {analyzePosition,checkedPosition} from '../src/engine.mjs';
const [fixturePath,out]=process.argv.slice(2),enginePath=process.env.OPENCHESS_STOCKFISH;
if(!fixturePath||!out||!enginePath||!isAbsolute(enginePath))throw Error('Provide frozen selection, fresh output and trusted absolute engine path.');
const bytes=readFileSync(fixturePath),digest=b=>createHash('sha256').update(b).digest('hex');
assert.equal(digest(bytes),'e7e78ccacdeca8ff93d5ab06bf50ed008a1f01972616d87afd4a40ec44c63d21');
const fixture=JSON.parse(bytes),rows=[];let engine=null;const h=createHash('sha256');for await(const b of createReadStream(enginePath))h.update(b);
for(const band of fixture.bands)for(const p of band.positions){
 const board=checkedPosition(undefined,p.history).board;assert.equal(digest(board.fen()),p.positionSha256);assert.equal(board.moves().length,p.legalMoves);assert.ok(board.moves({verbose:true}).some(m=>m.from+m.to+(m.promotion??'')===p.observed));
 const row={ordinal:p.archiveOrdinal,ply:p.ply,positionSha256:p.positionSha256,observed:p.observed,band:[band.min,band.max]};
 for(const k of [1,5]){
  try{
   const r=await analyzePosition({moves:p.history,enginePath,nodes:30000,multiPv:Math.min(k,p.legalMoves)});
   engine??=r.engine?.name;assert.equal(engine,r.engine?.name);assert.match(engine,/Stockfish/i);
   const ranked=r.lines.map(x=>x.pv[0]);row['multiPv'+k]={bestMove:r.bestMove,rankedMoves:ranked,rank:r.lines.find(x=>x.pv[0]===p.observed)?.rank??null,coherentRanking:r.ranking.complete,hasBounds:r.ranking.hasBounds,actualNodes:r.resources.reportedNodes,wallMs:r.resources.wallMs};
  }catch(e){row['multiPv'+k]={failure:String(e?.code??e?.name??'unknown').slice(0,120)};}
 }
 rows.push(row);
 if(rows.length%8===0)process.stderr.write(`Native Stockfish positions ${rows.length}/32\n`);
}
const result={kind:'maia-fresh-stockfish-rank-baseline',fixtureSha256:digest(bytes),engine,engineSha256:h.digest('hex'),requestedNodesPerSearch:30000,definition:'SinglePV actual best and independent MultiPV5 coherent ranks. No policy probability; same total 30k node budget per search, MultiPV5 may allocate fewer to each candidate.',rows};writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({singlePvTop1:rows.filter(r=>r.multiPv1.bestMove===r.observed).length,multiPvTop3:rows.filter(r=>r.multiPv5.rank!==null&&r.multiPv5.rank<=3).length,multiPvTop5:rows.filter(r=>r.multiPv5.rank!==null&&r.multiPv5.rank<=5).length,failures:rows.filter(r=>r.multiPv1.failure||r.multiPv5.failure).length,engine,fixtureSha256:result.fixtureSha256}));
