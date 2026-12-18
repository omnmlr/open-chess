/** Exhaustive short mate verification in a dedicated bounded worker.
 * Stockfish scores are separate search evidence, not this proof. */
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {checkedPosition,boundedInteger} from './engine.mjs';
import {exactMate} from './puzzles.mjs';

const WORKER_TAG='openchess-exact-mate';
const MAX_WALL_MS=2500,MAX_BUDGET=50_000;
const basis='Exhaustive legal move enumeration for a standalone FEN; prior repetitions are unknown. This is not a Stockfish evaluation.';
let busy=false;

if(!isMainThread&&workerData?.task===WORKER_TAG){
  try{parentPort.postMessage(exactMate(workerData.position));}
  catch{parentPort.postMessage({status:'unavailable'});}
}

export async function proveOfflineMate({fen,maxMoves=2,budget=MAX_BUDGET,standalone,permitted}={}, {signal,wallMs=MAX_WALL_MS}={}){
  const unknown=(status,summary,extra={})=>({kind:'offline-mate-proof',status,proofComplete:false,solutions:[],summary,...extra});
  if(permitted!==true)return unknown('not-permitted','Only completed games and permitted offline positions may be analyzed.');
  if(standalone!==true)return unknown('needs-clarification','This bounded proof is for standalone positions only. Use legal full-history engine analysis for historical positions where repetition may matter.');
  if(typeof fen!=='string'||!fen.trim())return unknown('invalid-position','Provide the exact standalone FEN for a bounded mate proof.');
  let clean;
  try{
    clean=checkedPosition(fen).board.fen();
    boundedInteger(maxMoves,'maxMoves',1,2);
    boundedInteger(budget,'budget',1,MAX_BUDGET);
    boundedInteger(wallMs,'wallMs',1,MAX_WALL_MS);
  }catch{return unknown('invalid-position','Provide a valid standard FEN with a one- or two-move proof limit and bounded budget.');}
  if(signal?.aborted)return unknown('interrupted','Mate proof was cancelled.');
  if(busy)return unknown('busy','The exhaustive proof worker is occupied. Try again later; no proof was computed.');
  busy=true;
  let worker,timer,abort;
  try{
    worker=new Worker(new URL(import.meta.url),{workerData:{task:WORKER_TAG,position:{fen:clean,maxMoves,budget}},execArgv:[],
      resourceLimits:{maxOldGenerationSizeMb:40,maxYoungGenerationSizeMb:8}});
    const result=await new Promise(resolve=>{
      abort=()=>resolve({status:'interrupted'});
      signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted)abort();
      timer=setTimeout(()=>resolve({status:'wall-time-exhausted'}),wallMs);
      worker.once('message',resolve);
      worker.once('error',()=>resolve({status:'unavailable'}));
      worker.once('exit',()=>resolve({status:'unavailable'}));
    });
    if(signal?.aborted)return unknown('interrupted','Mate proof was cancelled.');
    if(result.status==='proven'||result.status==='no-mate-within-limit'){
      return {kind:'offline-mate-proof',...result,proofComplete:true,method:basis,budget,
        summary:result.status==='proven'?`Exhaustive legal-rules verification: ${result.solutions.length} force mate within ${maxMoves} moves under the standalone-position assumptions.`:
          `Exhaustive legal-rules verification: no forced mate within ${maxMoves} moves under the standalone-position assumptions.`};
    }
    if(result.status==='budget-exhausted')return unknown(result.status,'Node budget exhausted before exhaustive verification; no proof or uniqueness claim.',{visited:result.visited,budget,method:basis,maxMoves});
    if(result.status==='wall-time-exhausted')return unknown(result.status,'Wall-time budget exhausted before exhaustive verification; no proof or uniqueness claim.',{budget,method:basis,maxMoves});
    return unknown('unavailable','The exact proof did not complete; use bounded engine estimates instead.');
  }catch{return unknown('unavailable','The exact proof worker was unavailable; no proof was computed.');}
  finally{
    if(timer)clearTimeout(timer);
    if(abort)signal?.removeEventListener('abort',abort);
    try{if(worker)await worker.terminate();}catch{/* worker has already exited */}
    busy=false;
  }
}
