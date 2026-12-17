import { z } from 'zod';
import { DEFAULT_POSITION } from 'chess.js';
import { PublicMcpError } from './mcp.mjs';
import { describePosition,traceVariations } from './position-evidence.mjs';

const fen=z.string().min(1).max(160);
const move=z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const moves=z.array(move).max(512);
const permitted=z.literal(true);
function publicValidation(run){
  try{return run();}catch(error){
    if(error instanceof TypeError||error instanceof RangeError||/illegal|invalid|termination|in check/i.test(error.message))throw new PublicMcpError('Cannot verify the submitted position or move line. Check the full FEN and legal UCI moves.');
    throw error;
  }
}
export function factTools(op){
 return {
  position_facts:op('Return verified board geometry, material, pawn structure, file openness and legal mobility. Facts are not strategic recommendations.',{fen:fen.optional(),moves:moves.optional(),permitted},input=>publicValidation(()=>describePosition({fen:input.fen??DEFAULT_POSITION,moves:input.moves}))),
  variation_facts:op('Compare up to eight independently replayed legal lines from the same root. Reports changes along each line, not the best plan.',{fen:fen.optional(),moves:moves.optional(),variations:z.array(z.strictObject({id:z.string().min(1).max(80),uci:z.array(move).min(1).max(24)})).min(1).max(8),permitted},input=>publicValidation(()=>traceVariations({fen:input.fen??DEFAULT_POSITION,moves:input.moves,variations:input.variations}))),
 };
}

// Contexts intersect the client signal with an explicit shared wall window.
// Individual engine calls still own child cancellation and reaping.
export function boundedSignal(signal,timeoutMs){
  const wall=AbortSignal.timeout(timeoutMs);
  return signal?AbortSignal.any([signal,wall]):wall;
}
export function boundedGamePage({plies,nodes,maxRequested=2_000_000}){
  // Worst case is independent best and played-move searches on each ply.
  const requestCeiling=plies*nodes*2;
  if(requestCeiling>maxRequested)throw new PublicMcpError('Reduce the number of plies or nodes per search. A reviewed move can require two independent searches.');
  return {requestCeiling,perSearch:nodes,maxRequested};
}
export function turningPoints(evidence){
 return evidence.flatMap(row=>{
   const exact=row.analysis.cpLoss;
   const lower=row.analysis.cpLossLowerBound;
   const comparison=Number.isFinite(exact)&&exact>=80?{value:exact,kind:'matched-search-difference'}
     :Number.isFinite(lower)&&lower>=80?{value:lower,kind:'search-bound-difference'}:null;
   return comparison?[{ply:row.ply,side:row.side,san:row.san,...comparison}]:[];
 }).sort((a,b)=>b.value-a.value||a.ply-b.ply);
}
