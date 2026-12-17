import { checkedBoard, toUci } from './rules.mjs';

const ENDPOINT = 'https://tablebase.lichess.ovh/standard';
const MAX_BYTES = 128 * 1024;
const TIMEOUT_MS = 8000;
const EXACT = new Map([
  ['loss',-2], ['blessed-loss',-1], ['draw',0], ['cursed-win',1], ['win',2],
]);
const UNCERTAIN = new Set(['unknown','syzygy-win','syzygy-loss','maybe-win','maybe-loss']);
let inProgress=false;
let rateLimitedUntil=0;

function metrics(value) {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
      (!EXACT.has(value.category) && !UNCERTAIN.has(value.category))) {
    throw new Error('Unrecognized tablebase evaluation.');
  }
  const nullableInteger = key => {
    const result=value[key] ?? null;
    if (result !== null && !Number.isSafeInteger(result)) throw new Error('Invalid tablebase distance.');
    return result;
  };
  const dtz=nullableInteger('dtz'), preciseDtz=nullableInteger('precise_dtz');
  if(preciseDtz!==null && preciseDtz!==dtz) throw new Error('Inconsistent precise tablebase distance.');
  return {
    category:value.category,
    wdl5:EXACT.get(value.category) ?? null,
    dtz, preciseDtz, dtm:nullableInteger('dtm'),
    categoryEvidence:EXACT.has(value.category)?'provider-exact-category':'provider-uncertain-category',
  };
}

function pause(response) {
  const value=response.headers.get('retry-after');
  const seconds=value && /^\d{1,7}$/.test(value)?Number(value)*1000:NaN;
  const until=value?Date.parse(value)-Date.now():NaN;
  return Math.max(60_000,Number.isFinite(seconds)?seconds:Number.isFinite(until)?until:0);
}

function drop(response) {
  void response.body?.cancel().catch(()=>{});
}
async function readJson(response) {
  if(!response.body || !/^application\/json(?:\s*;|\s*$)/i.test(response.headers.get('content-type')??'') ||
    Number(response.headers.get('content-length'))>MAX_BYTES) {
    drop(response);
    throw new Error('Invalid or oversized tablebase response.');
  }
  const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
  const chunks=[];
  let size=0;
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_BYTES)throw Error('Oversized tablebase response.');
      chunks.push(decoder.decode(value,{stream:true}));
    }
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join(''));
  } catch {
    throw new Error('Malformed or oversized tablebase response.');
  } finally {
    void reader.cancel().catch(()=>{});
  }
}

/**
 * Authorized fixed-origin lookup for an offline/permitted position. No credentials,
 * game histories, or shell. A FEN is not sufficient to know repetition claims.
 */
export async function probeEndgame({ fen, permitted, allowExternal=false, fetchImpl=globalThis.fetch, signal }={}) {
  if(permitted!==true) throw new Error('Use endgame analysis only in a permitted position.');
  const board=checkedBoard(fen);
  const [, , castling,,halfmoveField]=fen.split(' ');
  const pieces=board.board().flat().filter(Boolean).length, halfmoveClock=Number(halfmoveField);
  if(pieces>7 || castling!=='-') throw new TypeError('Tablebase lookup requires at most seven pieces and no castling rights.');
  const legal=new Map(board.moves({verbose:true}).map(m=>[toUci(m),m]));
  const common = {
    fen:board.fen(), pieces, halfmoveClock, sideToMove:board.turn()==='w'?'white':'black',
    repetitionHistory:'unknown-from-fen',
    fiftyMoveClaimThresholdReached:halfmoveClock>=100,
  };
  const terminal=board.isCheckmate()?'checkmate':board.isStalemate()?'stalemate':
    board.isInsufficientMaterial()?'insufficient-material':halfmoveClock>=150?'automatic-75-move-draw':null;
  if(terminal){
    return {...common,source:'local-rules',sentExternal:false,status:'terminal',terminal,
      category:terminal==='checkmate'?'loss':'draw',wdl5:terminal==='checkmate'?-2:0,dtz:null,preciseDtz:null,dtm:null,moves:[]};
  }
  if(allowExternal!==true) throw new TypeError('An exact lookup sends the position FEN to Lichess. Explicit consent is required.');
  if(typeof fetchImpl!=='function') throw Error('Tablebase transport unavailable.');
  if(rateLimitedUntil>Date.now()) throw Error('Lichess tablebase rate limit is active. Try again later.');
  if(inProgress) throw Error('A Lichess tablebase request is already running.');
  signal?.throwIfAborted();
  const url=new URL(ENDPOINT);
  url.searchParams.set('fen',common.fen);
  inProgress=true;
  try {
    let response;
    try {
      response=await fetchImpl(url.href,{
        method:'GET',redirect:'error',credentials:'omit',cache:'no-store',
        headers:{Accept:'application/json','User-Agent':'OpenChess (https://github.com/omnmlr/open-chess)'},
        signal:signal?AbortSignal.any([signal,AbortSignal.timeout(TIMEOUT_MS)]):AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw Error('Could not reach Lichess tablebase.');
    }
    if(response.redirected || (response.url&&response.url!==url.href)) {
      drop(response);throw Error('Unexpected tablebase redirect.');
    }
    if(response.status===429){
      rateLimitedUntil=Date.now()+pause(response);
      drop(response);throw Error('Lichess tablebase rate-limited this request. No automatic retry.');
    }
    if(response.status===404){
      drop(response);return {...common,source:'lichess-tablebase',sentExternal:true,status:'unavailable',moves:[]};
    }
    if(!response.ok){drop(response);throw Error('Lichess tablebase request failed (HTTP '+response.status+').');}
    const data=await readJson(response);
    const evaluation=metrics(data);
    if(!Array.isArray(data.moves) || data.moves.length>legal.size)throw Error('Invalid tablebase move list.');
    const seen=new Set();
    const moves=data.moves.map(move=>{
      const played=legal.get(move?.uci);
      if(!played||seen.has(move.uci))throw Error('Illegal or duplicate tablebase move.');
      seen.add(move.uci);
      const zeroing=played.piece==='p'||!!played.captured;
      if(move.zeroing!==zeroing)throw Error('Invalid tablebase zeroing flag.');
      return {uci:move.uci,san:played.san,zeroing,
        perspective:'side-to-move-after-move',...metrics(move)};
    });
    return {...common,source:'lichess-tablebase',sentExternal:true,status:'available',
      ...evaluation,perspective:'root-side-to-move',
      coverage:{legalMoves:legal.size,returnedMoves:moves.length,classifiedMoves:moves.filter(m=>m.wdl5!==null).length},
      moves};
  } finally {
    inProgress=false;
  }
}
