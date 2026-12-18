/** Facts from completed, legally replayed games. A capture chain or attacked
 * piece is an observed event, not evidence of player intent or a forced line. */
import {reviewMoveMotifs} from './review-tactical-geometry.mjs';
const weights={p:100,n:300,b:300,r:500,q:900,k:0};
const balance=(fen,turn)=>[...fen.split(' ')[0]].reduce((sum,p)=>{
  const v=weights[p.toLowerCase()]??0;
  return sum+((p===p.toUpperCase())===(turn==='w')?v:-v);
},0);
const capture=m=>typeof m?.san==='string'&&m.san.includes('x');
const square=m=>m?.uci?.slice(2,4);

/** Detect an actual, contiguous capture/recapture sequence on the same square,
 * initiated by the sampled player. Limit to six plies and flag a longer
 * sequence. A material delta describes the shown replay, not positional merit. */
export function playedExchangeFact(game,move){
  const i=move.ply-1,plies=game.plies;
  if(!capture(move)||!capture(plies[i+1])||square(move)!==square(plies[i+1]))return null;
  const target=square(move),end=Math.min(plies.length,i+6);
  let last=i+1;
  while(last+1<end&&capture(plies[last+1])&&square(plies[last+1])===target)last++;
  const truncated=last===end-1&&capture(plies[last+1])&&square(plies[last+1])===target;
  return {square:target,plies:last-i+1,nominalMaterialChangeCp:balance(plies[last].after,move.turn)-balance(move.before,move.turn),truncated:!!truncated,
    line:plies.slice(i,last+1).map(m=>({san:m.san,uci:m.uci})),basis:'Observed same-square capture/recapture replay initiated by this move. Material change is nominal, not a forced or positional evaluation.'};
}
/** Only after measured serious loss or exact verified mate failure, inspect
 * the actual opponent response. This is independent of a hypothetical engine
 * alternative. Geometry may be defended or incidental; do not claim a
 * forced tactic or that the opponent response alone caused the evaluation. */
export function playedReplyFact(game,move,inspect){
  if(!inspect)return null;
  const reply=game.plies[move.ply];
  if(!reply||reply.turn===move.turn)return null;
  try{
    const verified=reviewMoveMotifs({fen:reply.before,line:[reply.uci]});
    return {replySan:reply.san,tags:[...new Set(verified.motifs.map(m=>m.kind))]};
  }catch{return null;}
}
