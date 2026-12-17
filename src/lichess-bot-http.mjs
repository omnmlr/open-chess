import {createHash} from 'node:crypto';
import {DEFAULT_POSITION} from 'chess.js';
import {createReplay} from './rules.mjs';

const ORIGIN='https://lichess.org';
const UA='OpenChess (https://github.com/omnmlr/open-chess)';
const ID=/^[a-zA-Z0-9]{8}$/;
const NAME=/^[a-zA-Z0-9_-]{1,32}$/;
const TOKEN=/^[a-zA-Z0-9._~-]{8,512}$/;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const STATUSES=new Set(['created','started','aborted','mate','resign','stalemate','timeout','draw',
  'outoftime','cheat','noStart','unknownFinish','insufficientMaterialClaim','variantEnd']);
const SIDES=new Set(['white','black']);
const ABOVE=7*24*60*60*1000;
const validClock=n=>Number.isSafeInteger(n)&&n>=0&&n<=ABOVE;
const hash=x=>createHash('sha256').update(x).digest('hex');
export const botPrefixHash=moves=>hash(moves.join(' '));
const result=(status,code,fields)=>Object.freeze({status,code,...fields});
const refused=code=>result('refused',code);
const uncertain=code=>result('uncertain',code);
const normalize=s=>typeof s==='string'&&NAME.test(s)?s.toLowerCase():null;

function inputInfo(input) {
  const {token,gameId}=input,owner=normalize(input.owner),opponent=normalize(input.opponent);
  if(typeof token!=='string'||!TOKEN.test(token)||!owner||!opponent||owner===opponent||
    owner===token.toLowerCase()||opponent===token.toLowerCase()||
    gameId!==undefined&&(typeof gameId!=='string'||!ID.test(gameId)||gameId===token))return null;
  return {token,owner,opponent,gameId};
}
function isBot(o,expected) {
  return o?.title==='BOT'&&normalize(o.id)===expected&&
    (o.username===undefined||normalize(o.username)===expected)&&
    (o.name===undefined||normalize(o.name)===expected)&&o.disabled!==true;
}
function prefix(a,b) {return a.length<=b.length&&a.every((move,i)=>move===b[i]);}
function eventState(value,{gameId,owner,opponent,ownerSide,clock}) {
  if(value?.type!=='gameState'||typeof value.moves!=='string'||value.moves.length>6144||
    !STATUSES.has(value.status)||value.winner!==undefined&&!SIDES.has(value.winner)||
    ![value.wtime,value.btime,value.winc,value.binc].every(validClock))return null;
  const moves=value.moves?value.moves.split(' '):[];
  if(moves.length>1024||!moves.every(x=>UCI.test(x)))return null;
  try{
    const replay=createReplay(DEFAULT_POSITION);
    for(const move of moves)replay.play(move);
    const turn=replay.board.turn()==='w'?'white':'black';
    if((value.status==='started'||value.status==='created')&&(replay.terminal()||value.winner!==undefined))return null;
    if(value.status==='mate'&&(replay.terminal()!=='checkmate'||value.winner===undefined||value.winner===turn))return null;
    return Object.freeze({gameId,owner,opponent,ownerSide,turn,ply:moves.length,moves:Object.freeze(moves),
      fen:replay.board.fen(),prefixHash:botPrefixHash(moves),status:value.status,winner:value.winner??null,
      clock:Object.freeze({...clock,whiteMs:value.wtime,blackMs:value.btime,whiteIncrementMs:value.winc,blackIncrementMs:value.binc})});
  }catch{return null;}
}
function fullState(x,{gameId,owner,opponent}){
  if(x?.type!=='gameFull'||x.id!==gameId||x.variant?.key!=='standard'||x.rated!==false||
    x.initialFen!=='startpos'&&x.initialFen!==DEFAULT_POSITION||x.tournamentId!==undefined||
    x.daysPerTurn!==undefined||
    !validClock(x.clock?.initial)||x.clock.initial<1||!validClock(x.clock?.increment))return null;
  const ownerSide=isBot(x.white,owner)&&isBot(x.black,opponent)?'white':
    isBot(x.black,owner)&&isBot(x.white,opponent)?'black':null;
  return ownerSide?{gameId,owner,opponent,ownerSide,
    clock:{initialMs:x.clock.initial,incrementMs:x.clock.increment}}:null;
}

async function bounded(fn,ms,outer) {
  const ctrl=new AbortController();
  const signal=outer?AbortSignal.any([outer,ctrl.signal]):ctrl.signal;
  let timer,stop;
  try{
    if(signal.aborted)throw Error('bounded');
    timer=setTimeout(()=>ctrl.abort(),ms);
    const halt=new Promise((_,reject)=>{stop=()=>reject(Error('bounded'));signal.addEventListener('abort',stop,{once:true});});
    return await Promise.race([Promise.resolve().then(()=>fn(signal)),halt]);
  }finally{
    clearTimeout(timer);
    if(stop)signal.removeEventListener('abort',stop);
  }
}
function abandon(body){
  if(!body)return;
  try{Promise.resolve(body.cancel()).catch(()=>{});}catch{}
}
function isWire(response,url,transport,accept){
  return response&&!response.redirected&&(response.url===url||(!response.url&&transport!==globalThis.fetch))&&
    response.status===200&&response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()===accept&&response.body;
}

/** Read-focused adapter. Mock move transport is disabled unless separately injected. */
export function createLichessBotHttp({
  fetchImpl=globalThis.fetch,mockMoveTransport=null,
  timeoutMs=5000,openingTimeoutMs=5000,idleTimeoutMs=3000,maxStreamMs=15000,maxFrameBytes=16384,
}={}) {
  const boundedInt=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
  if(typeof fetchImpl!=='function'||
     mockMoveTransport!==null&&(typeof mockMoveTransport!=='function'||mockMoveTransport===globalThis.fetch)||
     ![timeoutMs,openingTimeoutMs,idleTimeoutMs,maxStreamMs].every(x=>boundedInt(x,25,30000))||
     !boundedInt(maxFrameBytes,512,65536))throw new TypeError('Invalid Lichess bot HTTP adapter configuration');
  let rateUntil=0;
  const sessions=new Map(), attemptKeys=new Set();
  const sessionKey=a=>[hash(a.token),a.owner,a.opponent,a.gameId].join('|');
  const wire=(url,transport,{signal,method='GET',token,accept})=>{
    const headers={Accept:accept,'User-Agent':UA};
    if(token)headers.Authorization='Bearer '+token;
    return transport(url,{headers,method,signal,cache:'no-store',credentials:'omit',redirect:'error'});
  };
  function note429(response){
    if(response?.status!==429)return;
    const retry=response.headers?.get('retry-after');
    const ms=retry&&/^\d{1,8}$/.test(retry)?Number(retry)*1000:retry?Date.parse(retry)-Date.now():0;
    rateUntil=Date.now()+Math.max(60000,Number.isFinite(ms)?ms:0);
  }
  async function getJson(path,input,{token,transport=fetchImpl,method='GET'}={}) {
    const url=ORIGIN+path;
    if(Date.now()<rateUntil)return null;
    try{
      return await bounded(async signal=>{
        const response=await wire(url,transport,{signal,method,token,accept:'application/json'});
        note429(response);
        if(!isWire(response,url,transport,'application/json')||Number(response.headers.get('content-length'))>65536){
          abandon(response?.body);return null;
        }
        const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
        let count=0,raw='';
        const stop=()=>abandon(reader);
        signal.addEventListener('abort',stop,{once:true});
        try{
          for(;;){
            const {done,value}=await reader.read();
            if(done)break;
            count+=value.byteLength;if(count>65536)return null;
            raw+=decoder.decode(value,{stream:true});
          }
          return {payload:JSON.parse(raw+decoder.decode()),scopes:response.headers.get('x-oauth-scopes')};
        }finally{signal.removeEventListener('abort',stop);abandon(reader);}
      },timeoutMs,input.signal);
    }catch{return null;}
  }

  async function verifyBotAccounts(input={}) {
    const a=inputInfo(input);if(!a)return refused('invalid-bot-binding');
    if(input.signal?.aborted)return refused('aborted-before-read');
    const myself=await getJson('/api/account',input,{token:a.token});
    if(!isBot(myself?.payload,a.owner)||myself.scopes!=='bot:play')return refused('bot-owner-or-scope-unconfirmed');
    const other=await getJson('/api/user/'+a.opponent+'?profile=false',input);
    if(!isBot(other?.payload,a.opponent))return refused('bot-opponent-unconfirmed');
    return result('verified','exact-bot-owner-and-opponent',{owner:a.owner,opponent:a.opponent});
  }

  async function observeGame(input={}) {
    const a=inputInfo(input),maxSnapshots=input.maxSnapshots??1;
    if(!a?.gameId||!boundedInt(maxSnapshots,1,8))return refused('invalid-bot-game-input');
    const auth=await verifyBotAccounts(input);
    if(auth.status!=='verified')return auth;
    if(Date.now()<rateUntil)return refused('provider-cooldown');
    const url=ORIGIN+'/api/bot/game/stream/'+a.gameId;
    let reader, streamSignal,deadline, cancel;
    const snapshots=[];
    let meta, previous,buffer='',frames=0,total=0;
    const begin=performance.now(), openingEnd=begin+openingTimeoutMs, fullEnd=begin+maxStreamMs;
    const connected=new AbortController();
    streamSignal=input.signal?AbortSignal.any([input.signal,connected.signal]):connected.signal;
    deadline=setTimeout(()=>connected.abort(),maxStreamMs);
    try{
      const response=await bounded(()=>wire(url,fetchImpl,{signal:streamSignal,token:a.token,accept:'application/x-ndjson'}),
        Math.min(openingTimeoutMs,maxStreamMs),streamSignal);
      note429(response);
      if(!isWire(response,url,fetchImpl,'application/x-ndjson')) {abandon(response?.body);return refused('bot-stream-unconfirmed');}
      reader=response.body.getReader();
      cancel=()=>abandon(reader);
      streamSignal.addEventListener('abort',cancel,{once:true});
      const decoder=new TextDecoder('utf-8',{fatal:true});
      while(snapshots.length<maxSnapshots){
        const ms=Math.min(meta?idleTimeoutMs:openingEnd-performance.now(),fullEnd-performance.now());
        if(ms<1)throw Error('bounded');
        const {done,value}=await bounded(()=>reader.read(),ms,streamSignal);
        if(done){buffer+=decoder.decode();if(buffer.trim())throw Error('incomplete');break;}
        total+=value.byteLength;
        if(total>maxFrameBytes*32)throw Error('stream limit');
        buffer+=decoder.decode(value,{stream:true});
        let eol;
        while((eol=buffer.indexOf('\n'))!==-1&&snapshots.length<maxSnapshots){
          const rawLine=buffer.slice(0,eol);buffer=buffer.slice(eol+1);
          if(Buffer.byteLength(rawLine)>maxFrameBytes||++frames>128)throw Error('frame limit');
          const line=rawLine.trim();
          if(!line)continue; // NDJSON keepalive is not a first game frame.
          const x=JSON.parse(line);
          if(!meta){
            meta=fullState(x,a);if(!meta)return refused('exact-bot-game-unconfirmed');
            previous=eventState(x.state,meta);if(!previous)return refused('illegal-initial-bot-history');
            snapshots.push(previous);
          }else if(x?.type==='gameState'){
            const state=eventState(x,meta);
            if(!state||!prefix(previous.moves,state.moves)||
              !['created','started'].includes(previous.status)&&state.status!==previous.status)
              return refused('nonmonotonic-bot-history');
            snapshots.push(previous=state);
          }else if(x?.type!=='chatLine'&&x?.type!=='opponentGone'){
            return refused('unexpected-bot-frame');
          }
        }
        if(Buffer.byteLength(buffer)>maxFrameBytes&&snapshots.length<maxSnapshots)throw Error('oversized frame');
      }
    }catch{
      if(!snapshots.length)return refused('bot-stream-read-bounded');
      return result('uncertain','bot-stream-ended-before-requested-frames',
        {game:snapshots.at(-1),snapshots:Object.freeze(snapshots)});
    }finally{
      clearTimeout(deadline);
      if(cancel)streamSignal.removeEventListener('abort',cancel);
      if(reader)abandon(reader);
      connected.abort();
    }
    if(snapshots.length<maxSnapshots)
      return snapshots.length?result('uncertain','bot-stream-ended-before-requested-frames',
        {game:snapshots.at(-1),snapshots:Object.freeze(snapshots)}):refused('bot-game-frame-missing');
    if(input.signal?.aborted)return refused('aborted-before-observation');
    const game=snapshots.at(-1),key=sessionKey(a),seen=sessions.get(key);
    if(seen&&(!prefix(seen.game.moves,game.moves)||seen.game.ownerSide!==game.ownerSide||
      !['created','started'].includes(seen.game.status)&&game.status!==seen.game.status))
      return refused('bot-game-history-rewound');
    if(!seen&&sessions.size>=128)return refused('bot-session-capacity');
    sessions.set(key,{game,expires:performance.now()+10000});
    return result('observed','exact-bot-game-observed',{game,snapshots:Object.freeze(snapshots)});
  }

  async function postMove(input={}) {
    if(!mockMoveTransport)return refused('bot-move-disabled-outside-mock');
    const a=inputInfo(input);
    if(!a?.gameId||!SIDES.has(input.seat)||!Number.isSafeInteger(input.expectedPly)||
      typeof input.prefixHash!=='string'||!/^[0-9a-f]{64}$/.test(input.prefixHash)||
      typeof input.uci!=='string'||!UCI.test(input.uci))return refused('invalid-mock-move-binding');
    if(input.signal?.aborted||Date.now()<rateUntil)return refused('mock-move-not-dispatched');
    const key=sessionKey(a),observed=sessions.get(key),g=observed?.game;
    if(!g||performance.now()>=observed.expires||g.status!=='started'||g.ownerSide!==input.seat||
      g.turn!==input.seat||g.ply!==input.expectedPly||g.prefixHash!==input.prefixHash)
      return refused('fresh-exact-game-binding-required');
    const moveKey=key+'|'+input.seat+'|'+input.expectedPly;
    if(attemptKeys.has(moveKey)||attemptKeys.size>=4096)return refused('mock-move-already-attempted-or-capped');
    try{
      const replay=createReplay(DEFAULT_POSITION);
      for(const move of g.moves)replay.play(move);
      replay.play(input.uci);
    }catch{return refused('illegal-standard-uci-move');}
    attemptKeys.add(moveKey);
    const r=await getJson('/api/bot/game/'+a.gameId+'/move/'+input.uci,input,{
      token:a.token,transport:mockMoveTransport,method:'POST',
    });
    if(r?.payload?.ok===true&&Object.keys(r.payload).length===1)
      return result('acknowledged','mock-post-acknowledged-stream-required',{gameId:a.gameId,expectedPly:g.ply});
    return uncertain('mock-post-unconfirmed-no-retry');
  }
  return Object.freeze({verifyBotAccounts,openGame:observeGame,observeGame,postMove});
}
