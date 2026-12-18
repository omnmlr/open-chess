/** Bounded, deterministic position selection shared by career engine and
 * private archive ledger. This filters observed moves, not completed games. */
import {careerClockRows,careerPhase} from './career-clocks.mjs';
const keys=new Set(['phase','clockBand','clockThresholdSeconds']);
export function normalizePositionFocus(focus){
  if(focus===undefined||focus===null)return null;
  if(!focus||Object.getPrototypeOf(focus)!==Object.prototype||Object.keys(focus).some(k=>!keys.has(k)))
    throw new TypeError('Invalid position focus.');
  const {phase,clockBand,clockThresholdSeconds}=focus;
  if(phase!==undefined&&!['opening','middle','endgame'].includes(phase)||clockBand!==undefined&&!['below','at-or-above','unknown'].includes(clockBand)||
     phase===undefined&&clockBand===undefined||clockThresholdSeconds!==undefined&&(!['below','at-or-above'].includes(clockBand)||
       !Number.isSafeInteger(clockThresholdSeconds)||clockThresholdSeconds<1||clockThresholdSeconds>3600))
    throw new RangeError('Choose a move phase or observed clock band; a threshold requires below/at-or-above.');
  return Object.freeze({...(phase!==undefined?{phase}:{}),...(clockBand!==undefined?{clockBand}:{}),
    ...(clockBand==='below'||clockBand==='at-or-above'?{clockThresholdSeconds:clockThresholdSeconds??60}:{})});
}
/** For a validated player's completed game, stand-alone PGN clocks are
 * optional. Unknown includes unsupported controls and missing intervals. */
export function focusedCareerMoves(game,turn,positionFocus){
  const focus=normalizePositionFocus(positionFocus),own=game.plies.filter(m=>m.turn===turn);
  if(!focus)return own;
  const clocks=focus.clockBand?new Map(careerClockRows(game,turn).map(c=>[c.ply,c.remainingBefore])):null;
  return own.filter(m=>{
    if(focus.phase&&careerPhase(m.ply,m.before)!==focus.phase)return false;
    return matchingClockBand(focus,clocks?.get(m.ply)??null);
  });
}
export function matchingClockBand(focus,remaining){
  if(!focus?.clockBand)return true;
  if(focus.clockBand==='unknown')return remaining===null;
  if(remaining===null)return false;
  return focus.clockBand==='below'?remaining<focus.clockThresholdSeconds:remaining>=focus.clockThresholdSeconds;
}
/** Only fixed developer-owned SQL aliases. The caller joins the exact clock
 * row by archive job, game key and player ply. */
export function focusLedgerSql(input){
  const focus=normalizePositionFocus(input);
  if(!focus)return {sql:'',params:[]};
  const parts=['e.final=0'],params=[];
  if(focus.phase){parts.push('e.phase=?');params.push(focus.phase);}
  if(focus.clockBand==='unknown')parts.push('c.remaining IS NULL');
  else if(focus.clockBand){parts.push('c.remaining'+(focus.clockBand==='below'?'<?':'>=?'));params.push(focus.clockThresholdSeconds);}
  return {sql:' AND '+parts.join(' AND '),params};
}
