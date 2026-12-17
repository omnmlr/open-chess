import {createHash} from 'node:crypto';
import {DEFAULT_POSITION} from 'chess.js';
import {createReplay} from './rules.mjs';
import {botPrefixHash,createLichessBotHttp} from './lichess-bot-http.mjs';

const ORIGIN='https://lichess.org';
const NAME=/^[a-zA-Z0-9_-]{1,32}$/;
const ID=/^[a-zA-Z0-9]{8}$/;
const HASH=/^[0-9a-f]{64}$/;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const TOKEN=/^[a-zA-Z0-9._~-]{8,512}$/;
const SIDES=new Set(['white','black']);
const MAX_PLY=1024;
const matches=(value,re)=>typeof value==='string'&&re.test(value);
const lower=name=>matches(name,NAME)?name.toLowerCase():null;
const safe=(status,code,fields)=>Object.freeze({status,code,...fields});
const refused=code=>safe('refused',code);
const uncertain=code=>safe('uncertain',code);

export function prepareBotMove(input={}) {
  const {gameId,seat,expectedPly,prefixHash,uci}=input;
  const owner=lower(input.owner),opponent=lower(input.opponent);
  if(!matches(gameId,ID)||!owner||!opponent||owner===opponent||
    !SIDES.has(seat)||!Number.isSafeInteger(expectedPly)||expectedPly<0||expectedPly>=MAX_PLY||
    !matches(prefixHash,HASH)||!matches(uci,UCI))throw new TypeError('Exact BOT game, seat, prefix and UCI move required');
  const intent=Object.freeze({schema:'openchess-bot-move-v1',gameId,owner,opponent,seat,expectedPly,prefixHash,uci});
  const digest=createHash('sha256').update(JSON.stringify(intent)).digest('hex');
  return Object.freeze({intent,digest});
}
function binding(input) {
  try{
    const {token,approvedDigest}=input;
    const {intent,digest}=prepareBotMove(input.intent);
    if(input.intent.schema!==intent.schema||digest!==approvedDigest||!matches(token,TOKEN)||
      token===intent.gameId||token.toLowerCase()===intent.owner||token.toLowerCase()===intent.opponent)return null;
    return {token,intent,digest};
  }catch{return null;}
}
function replayGame(game,intent) {
  if(game?.gameId!==intent.gameId||game.owner!==intent.owner||game.opponent!==intent.opponent||
    game.ownerSide!==intent.seat||!Array.isArray(game.moves)||game.moves.length>MAX_PLY||
    game.ply!==game.moves.length)return null;
  try{
    if(!game.moves.every(x=>matches(x,UCI))||game.prefixHash!==botPrefixHash(game.moves))return null;
    const replay=createReplay(DEFAULT_POSITION);
    for(const uci of game.moves)replay.play(uci);
    if(game.turn!==(replay.board.turn()==='w'?'white':'black')||game.fen!==replay.board.fen())return null;
    return replay;
  }catch{return null;}
}
function cancel(stream){
  try{if(stream)Promise.resolve(stream.cancel()).catch(()=>{});}catch{}
}
async function bounded(run,ms,outer) {
  const ctrl=new AbortController(), signal=outer?AbortSignal.any([outer,ctrl.signal]):ctrl.signal;
  let release,timer;
  try{
    if(signal.aborted)throw Error('aborted');
    timer=setTimeout(()=>ctrl.abort(),ms);
    const halt=new Promise((_,reject)=>{release=()=>reject(Error('aborted'));signal.addEventListener('abort',release,{once:true});});
    return await Promise.race([Promise.resolve().then(()=>run(signal)),halt]);
  }finally{
    clearTimeout(timer);
    if(release)signal.removeEventListener('abort',release);
    ctrl.abort();
  }
}

/**
 * Operator-only. claimDispatch must atomically compare the approved digest
 * and reserve the exact dispatchKey before returning true. Never release
 * that reservation to retry, even if this process exits before sending.
 */
export function createLichessBotMoves({
  fetchImpl=globalThis.fetch,observeGame,claimDispatch,timeoutMs=5000,
  maxObservationAgeMs=2000,observationTimeoutMs=20000,
}={}) {
  const limits=[[timeoutMs,25,10000],[maxObservationAgeMs,25,3000],[observationTimeoutMs,25,30000]];
  if(typeof fetchImpl!=='function'||typeof claimDispatch!=='function'||
    observeGame!==undefined&&typeof observeGame!=='function'||
    !limits.every(([v,lo,hi])=>Number.isSafeInteger(v)&&v>=lo&&v<=hi))
    throw new TypeError('Explicit durable BOT move dispatch journal required');
  const observe=observeGame??createLichessBotHttp({fetchImpl}).observeGame;
  let rateUntil=0;
  async function fresh(ob,input) {
    try{
      const {owner,opponent,gameId}=ob.intent;
      const receipt=await bounded(signal=>observe({token:ob.token,owner,opponent,gameId,signal,maxSnapshots:1}),
        observationTimeoutMs,input.signal);
      return receipt?.status==='observed'?receipt.game:null;
    }catch{return null;}
  }
  function cooldown(response) {
    if(response?.status!==429)return;
    const retry=response.headers?.get('retry-after');
    const delay=retry&&/^\d{1,8}$/.test(retry)?1000*Number(retry):retry?Date.parse(retry)-Date.now():0;
    rateUntil=Date.now()+Math.max(60000,Number.isFinite(delay)?delay:0);
  }
  async function dispatch(ob,deadline,outer) {
    const {gameId,uci}=ob.intent;
    const url=ORIGIN+'/api/bot/game/'+gameId+'/move/'+uci;
    try{
      return await bounded(async signal=>{
        if(signal.aborted||performance.now()>=deadline||Date.now()<rateUntil)
          return refused('move-not-dispatched-after-claim');
        const response=await fetchImpl(url,{method:'POST',headers:{
          Accept:'application/json','User-Agent':'OpenChess (https://github.com/omnmlr/open-chess)',
          Authorization:'Bearer '+ob.token,
        },signal,redirect:'error',credentials:'omit',cache:'no-store'});
        cooldown(response);
        if(!response||response.redirected||response.url!==url&&(response.url||fetchImpl===globalThis.fetch)||
          response.status!==200||response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()!=='application/json'||
          !response.body||Number(response.headers.get('content-length'))>4096){
          cancel(response?.body);return uncertain('move-response-unconfirmed-do-not-retry');
        }
        const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
        const abort=()=>cancel(reader);
        signal.addEventListener('abort',abort,{once:true});
        try{
          if(signal.aborted)return uncertain('move-response-unconfirmed-do-not-retry');
          let bytes=0, buffer='';
          for(;;){
            const {done,value}=await reader.read();if(done)break;
            bytes+=value.byteLength;if(bytes>4096)return uncertain('move-response-unconfirmed-do-not-retry');
            buffer+=decoder.decode(value,{stream:true});
          }
          const data=JSON.parse(buffer+decoder.decode());
          if(!signal.aborted&&data?.ok===true&&Object.keys(data).length===1)
            return safe('acknowledged','move-acknowledged-authoritative-observation-required',{gameId,expectedPly:ob.intent.expectedPly});
          return uncertain('move-response-unconfirmed-do-not-retry');
        }finally{signal.removeEventListener('abort',abort);cancel(reader);}
      },timeoutMs,outer);
    }catch{return uncertain('move-response-unconfirmed-do-not-retry');}
  }
  async function postMove(input={}) {
    const ob=binding(input);
    if(!ob)return refused('exact-approved-move-digest-required');
    if(input.signal?.aborted||Date.now()<rateUntil)return refused('move-not-dispatched');
    const game=await fresh(ob,input), deadline=performance.now()+maxObservationAgeMs, i=ob.intent;
    if(!game||game.status!=='started'||game.turn!==i.seat||game.ply!==i.expectedPly||
      game.prefixHash!==i.prefixHash)return refused('fresh-exact-move-state-required');
    const replay=replayGame(game,i);
    if(!replay||replay.terminal())return refused('fresh-exact-move-state-required');
    try{replay.play(i.uci);}catch{return refused('illegal-standard-uci-move');}
    if(input.signal?.aborted||Date.now()<rateUntil)return refused('move-not-dispatched');
    const dispatchKey='lichess-bot-move:'+i.gameId+':'+i.expectedPly;
    let claimed;
    try{
      claimed=await bounded(signal=>claimDispatch({intent:i,digest:ob.digest,dispatchKey,signal}),maxObservationAgeMs,input.signal);
    }catch{return uncertain('move-claim-unknown-no-post-do-not-retry');}
    if(claimed!==true)return refused('move-dispatch-not-claimed');
    if(input.signal?.aborted||performance.now()>=deadline||Date.now()<rateUntil)
      return refused('move-not-dispatched-after-claim');
    return dispatch(ob,deadline,input.signal);
  }
  async function reconcileMove(input={}) {
    const ob=binding(input);
    if(!ob)return refused('exact-approved-move-digest-required');
    if(input.signal?.aborted||Date.now()<rateUntil)return uncertain('authoritative-move-observation-unavailable');
    const game=await fresh(ob,input), i=ob.intent;
    if(!replayGame(game,i)||game.ply<i.expectedPly||
      botPrefixHash(game.moves.slice(0,i.expectedPly))!==i.prefixHash)
      return uncertain('authoritative-move-observation-unavailable');
    if(game.ply===i.expectedPly)return uncertain('exact-move-not-yet-observed-do-not-retry');
    if(game.moves[i.expectedPly]!==i.uci)return safe('conflict','different-authoritative-move-observed-no-retry',
      {gameId:i.gameId,expectedPly:i.expectedPly});
    return safe('played','exact-approved-move-in-authoritative-history',{gameId:i.gameId,expectedPly:i.expectedPly});
  }
  return Object.freeze({postMove,reconcileMove});
}
