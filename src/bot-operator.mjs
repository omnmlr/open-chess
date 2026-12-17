import {createLichessBotHttp} from './lichess-bot-http.mjs';
import {createLichessBotInvitations,prepareBotInvitation} from './bot-invitations.mjs';
import {createLichessBotMoves,prepareBotMove} from './bot-moves.mjs';
import {botDispatchApproval,guardedBotWire,botWirePause} from './bot-dispatch-journal.mjs';

const shared=['action','owner','opponent','permitted'];
const fields=Object.freeze({
  move:[...shared,'gameId','seat','expectedPly','prefixHash','uci'],
  create:[...shared,'operationId','challengerColor','limitSeconds','incrementSeconds'],
  accept:[...shared,'operationId','challengerColor','limitSeconds','incrementSeconds','challengeId'],
});
export function prepareBotPlan(raw){
  const allowed=typeof raw?.action==='string'&&Object.hasOwn(fields,raw.action)?fields[raw.action]:null;
  if(!allowed||Array.isArray(raw)||raw.permitted!==true||Object.keys(raw).length!==allowed.length||
    allowed.some(k=>!Object.hasOwn(raw,k)))throw Error('Supply only approved BOT plan fields, without token or credentials.');
  const binding=(raw.action==='move'?prepareBotMove:prepareBotInvitation)(raw);
  return {...binding,notice:'Lichess standard unrated existing BOT accounts only. Match visibility is not private. Confirmed writes are never retried automatically.'};
}

export async function runBotPlan(db,{binding,token,signal,reconcile=false,fetchImpl=globalThis.fetch}){
  const {intent,digest}=binding;
  const move=typeof intent.gameId==='string';
  const receipts=botDispatchApproval(db,{intent,digest});
  const before=receipts.inspect();
  if(reconcile&&(!move||!before?.matchingApproval))throw Error('No prior reservation matches this exact move approval in the local journal.');
  if(!reconcile&&before&&(intent.action!=='create'||before.status!=='created'))
    return {status:'refused',code:'prior-dispatch-inspect-before-continuing',prior:before};
  const guard=guardedBotWire(db,{fetchImpl,signal});
  if(!guard)return botWirePause(db)??{status:'refused',code:'provider-operation-in-progress'};
  try{
    const request=guard.request;
    const wire=createLichessBotHttp({fetchImpl:request});
    const bot=move?createLichessBotMoves({fetchImpl:request,observeGame:wire.openGame,claimDispatch:receipts.claimDispatch}):
      createLichessBotInvitations({fetchImpl:request,verifyBotAccounts:wire.verifyBotAccounts,claimDispatch:receipts.claimDispatch});
    const input={intent,approvedDigest:digest,token,signal};
    const r=await (move?(reconcile?bot.reconcileMove(input):bot.postMove(input)):
      intent.action==='create'?bot.createInvitation(input):bot.acceptInvitation(input));
    if(!reconcile||r.status==='played')receipts.receipt(r);
    const postPause=guard.cooldown();
    return postPause?{...r,retryAfterSeconds:postPause.retryAfterSeconds,notice:'Lichess asked for a pause. Do not repeat any potentially dispatched write.'}:r;
  }finally{guard.release();}
}
