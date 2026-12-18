/**
 * Public completed-game history transport. Lichess uses an overlapping
 * chronological cursor; Chess.com exposes an archive index and monthly JSON.
 * No arbitrary URLs, credentials, redirects, or parallel provider requests.
 * The surrounding durable store owns progress/transaction commits.
 */
import {HistoryError,historyRetryDelay,noteHistoryRateLimit,acquireHistoryProvider} from './platforms.mjs';

const LICHESS='https://lichess.org', CHESSCOM='https://api.chess.com';
const SINCE_MIN=1356998400070;
const USER=/^[a-zA-Z0-9_-]{1,32}$/;
const MAX_PGN=64*1024;
const MAX_RECORD=512*1024;
const MAX_LIST=2*1024*1024;
export const CAREER_PROVIDER_REQUEST_MS=90_000;
const FINISHED=new Set(['mate','resign','stalemate','timeout','draw','outoftime','insufficientMaterialClaim']);
const LICHESS_CLASSES=new Set(['ultraBullet','bullet','blitz','rapid','classical','correspondence']);
const CLASSES=new Set([...LICHESS_CLASSES,'daily']);
const epoch=x=>Number.isSafeInteger(x)&&x>=0&&x<=Date.UTC(9999,11,31);
export function checkCareerProvider(platform,username){
  if(!['lichess','chess.com'].includes(platform)||typeof username!=='string'||!USER.test(username))
    throw new TypeError('Choose Lichess or Chess.com and a public username.');
  return username.toLowerCase();
}
function pgnEntry(pgn,source,sourceId,playedAt,timeClass,rated){
  if(typeof pgn!=='string'||!pgn.length||Buffer.byteLength(pgn)>MAX_PGN||
    !/^\[Result\s+"(?:1-0|0-1|1\/2-1\/2)"\][ \t]*\r?$/mu.test(pgn)||!sourceId||!epoch(playedAt))return null;
  return {pgn,source,sourceId,playedAt,...(CLASSES.has(timeClass)?{timeClass}:{}),...(typeof rated==='boolean'?{rated}:{})};
}
function chesscomId(value){
  const m=typeof value==='string'&&/^https:\/\/www\.chess\.com\/(?:game\/(live|daily)|(live|daily)\/game)\/(\d{1,20})\/?$/u.exec(value);
  return m?(m[1]??m[2])+'/'+m[3]:null;
}
async function withResponse({platform,url,accept,fetchImpl=globalThis.fetch,signal:outer,etag,modified},consume){
  const remaining=historyRetryDelay(platform);
  if(remaining>0){
    const error=new HistoryError('Provider rate limited public history; wait before resuming.');
    error.retryDelayMs=remaining;throw error;
  }
  const release=acquireHistoryProvider(platform);
  const deadline=AbortSignal.timeout(CAREER_PROVIDER_REQUEST_MS);
  const signal=outer?AbortSignal.any([outer,deadline]):deadline;
  let response;
  try{
    signal.throwIfAborted();
    response=await fetchImpl(url,{method:'GET',redirect:'error',credentials:'omit',signal,
      headers:{Accept:accept,'User-Agent':'OpenChess (https://github.com/omnmlr/open-chess)',
        ...(etag?{'If-None-Match':etag}:{}),...(modified?{'If-Modified-Since':modified}:{})}});
    if(response.status===429){
      const retry=response.headers.get('retry-after');
      const seconds=retry&&/^\d{1,10}$/.test(retry)?Number(retry):NaN;
      const delay=Number.isFinite(seconds)?seconds*1000:Date.parse(retry??'')-Date.now();
      const wait=noteHistoryRateLimit(platform,delay);
      const error=new HistoryError('Provider rate limited public history; wait before resuming.');
      error.retryDelayMs=wait;throw error;
    }
    if(response.redirected||response.url&&response.url!==url)throw new HistoryError('Unexpected provider redirect.');
    if(response.status===304&&(etag||modified))return {notModified:true};
    if(!response.ok)throw new HistoryError('Public history provider returned HTTP '+response.status+'.');
    const type=(response.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
    if(type!==accept&&!(accept==='application/json'&&type==='application/ld+json'))throw new HistoryError('Unexpected public history response format.');
    return await consume(response,signal);
  }catch(e){
    if(e instanceof HistoryError||e?.code?.startsWith('ERR_SQLITE'))throw e;
    if(signal.aborted)throw new HistoryError('Public history paused or provider request timed out.');
    throw new HistoryError('Public history response could not be verified.');
  }finally{release();if(response?.body&&!response.body.locked)void response.body.cancel().catch(()=>{});}
}
async function* chunks(response,signal){
  if(!response.body)throw new HistoryError('Empty provider response.');
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  try{for(;;){signal.throwIfAborted();const {done,value}=await reader.read();if(done)break;yield decoder.decode(value,{stream:true});}
    const tail=decoder.decode();if(tail)yield tail;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function textBound(response,signal,max=MAX_LIST){
  let result='',bytes=0;
  for await(const chunk of chunks(response,signal)){bytes+=Buffer.byteLength(chunk);if(bytes>max)throw new HistoryError('Provider response exceeded its metadata bound.');result+=chunk;}
  return result;
}
/** Raw cursor is based on provider rows, including rejected PGNs, not accepted
 * games. Overlap oldest millisecond on next page, dedup in storage, and fail
 * closed rather than skipping a saturated timestamp. */
export async function lichessSyncPage({username,upper,lower=0,limit=100,fetchImpl,signal,onPhase}){
  username=checkCareerProvider('lichess',username);
  if(!epoch(upper)||!epoch(lower)||lower>upper||![100,200].includes(limit))throw new TypeError('Invalid Lichess cursor.');
  // The documented unfiltered user export sorts by creation date. Live
  // qualification reproduced a perfType-filtered stream ordered by last
  // move instead (and upstream has documented filtered-index issues).
  // Keep the provider query unfiltered by performance, advance the cursor
  // over ALL raw observations, and admit only supported standard games
  // locally. Never sort a broken page to conceal a cursor-order violation.
  const params=new URLSearchParams({max:String(limit),pgnInJson:'true',ongoing:'false',finished:'true',clocks:'true',opening:'true',sort:'dateDesc',until:String(upper+1)});
  if(lower-1>=SINCE_MIN)params.set('since',String(lower-1));
  const url=LICHESS+'/api/games/user/'+username+'?'+params;
  return withResponse({platform:'lichess',url,accept:'application/x-ndjson',fetchImpl,signal},async(response,sig)=>{
    onPhase?.();
    let remaining='',raw=0,rejected=0,oldest=null,previous=null;
    const entries=[];
    function consume(line){
      if(!line.trim())return;
      if(Buffer.byteLength(line)>MAX_RECORD)throw new HistoryError('Oversized Lichess game record.');
      const g=JSON.parse(line);raw++;
      if(raw>limit||!g||Array.isArray(g)||!epoch(g.createdAt)||g.createdAt>upper+1||previous!==null&&g.createdAt>previous)
        throw new HistoryError('Unexpected Lichess date/cursor order. Resume rather than skipping records.');
      oldest=g.createdAt;previous=g.createdAt;
      if(g.createdAt<lower||g.createdAt>upper)return;
      const timeClass=g.speed??g.perf;
      if(g.variant!=='standard'||!FINISHED.has(g.status)||!LICHESS_CLASSES.has(timeClass)){rejected++;return;}
      const entry=pgnEntry(g.pgn,'lichess',typeof g.id==='string'&&/^[a-zA-Z0-9]{8}$/.test(g.id)?g.id:null,g.createdAt,timeClass,g.rated);
      entry?entries.push(entry):rejected++;
    }
    for await(const chunk of chunks(response,sig)){
      remaining+=chunk;
      let n;while((n=remaining.indexOf('\n'))>=0){consume(remaining.slice(0,n));remaining=remaining.slice(n+1);}
      if(Buffer.byteLength(remaining)>MAX_RECORD)throw new HistoryError('Oversized Lichess game record.');
    }
    consume(remaining);
    return {entries,raw,rejected,oldest,complete:raw<limit||oldest!==null&&oldest<lower};
  });
}
export async function chesscomArchiveList({username,fetchImpl,signal,onPhase}){
  username=checkCareerProvider('chess.com',username);
  const base=CHESSCOM+'/pub/player/'+username+'/games';
  return withResponse({platform:'chess.com',url:base+'/archives',accept:'application/json',fetchImpl,signal},async(response,sig)=>{
    onPhase?.();
    const data=JSON.parse(await textBound(response,sig));
    if(!Array.isArray(data?.archives))throw new HistoryError('Invalid Chess.com archive list.');
    const months=new Set();
    for(const url of data.archives){
      const month=typeof url==='string'&&url.startsWith(base+'/')?url.slice(base.length+1):null;
      if(!month||!/^\d{4}\/(?:0[1-9]|1[0-2])$/.test(month))throw new HistoryError('Unexpected Chess.com archive path.');
      months.add(month);
    }
    return [...months].sort().reverse();
  });
}
/** Read one documented monthly archive without keeping monthly games in RAM.
 * Expected top-level object: {"games":[{...},...]}. Parse one object at a
 * time, tracking strings and nested structures. Trailing tokens fail closed. */
async function streamArchive(response,signal,consume){
  let state='prefix',prefix='',record='',stack=[],quote=false,escape=false,overflow=false,needsItem=false;
  function push(c){
    if(!overflow){record+=c;if(record.length>MAX_RECORD){record='';overflow=true;}}
    if(quote){if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')quote=false;return false;}
    if(c==='"'){quote=true;return false;}
    if(c==='{'||c==='[')stack.push(c);
    if(c==='}'||c===']'){
      if(stack.pop()!==(c==='}'?'{':'['))throw new HistoryError('Malformed Chess.com game object.');
      if(!stack.length)return true;
    }
    return false;
  }
  for await(const chunk of chunks(response,signal)){
    for(const c of chunk){
      if(state==='prefix'){
        prefix+=c;if(prefix.length>4096)throw new HistoryError('Unexpected Chess.com archive envelope.');
        if(/^\s*\{\s*"games"\s*:\s*\[$/.test(prefix)){state='item';prefix='';}
      }else if(state==='item'){
        if(/\s/.test(c))continue;
        if(c===']'&&!needsItem){state='endObject';continue;}
        if(c!=='{')throw new HistoryError('Invalid Chess.com archive item.');
        record='';stack=[];quote=escape=overflow=false;push(c);state='record';needsItem=false;
      }else if(state==='record'){
        if(push(c)){await consume(overflow?null:JSON.parse(record));state='comma';record='';}
      }else if(state==='comma'){
        if(/\s/.test(c))continue;
        if(c===','){state='item';needsItem=true;}
        else if(c===']')state='endObject';
        else throw new HistoryError('Invalid Chess.com archive separator.');
      }else if(state==='endObject'){
        if(/\s/.test(c))continue;
        if(c!=='}')throw new HistoryError('Unexpected Chess.com archive trailer.');state='done';
      }else if(state==='done'&&!/\s/.test(c))throw new HistoryError('Unexpected data after Chess.com archive.');
    }
  }
  if(state!=='done')throw new HistoryError('Incomplete Chess.com monthly archive.');
}
function header(response,key){
  const s=response.headers.get(key);return typeof s==='string'&&s.length<=512&&!/[\u0000-\u001f\u007f]/.test(s)?s:null;
}
export async function chesscomSyncMonth({username,month,etag,modified,fetchImpl,signal,onBatch,onPhase}){
  username=checkCareerProvider('chess.com',username);
  if(typeof month!=='string'||!/^\d{4}\/(?:0[1-9]|1[0-2])$/.test(month)||typeof onBatch!=='function')throw new TypeError('Invalid Chess.com archive cursor.');
  const url=CHESSCOM+'/pub/player/'+username+'/games/'+month;
  return withResponse({platform:'chess.com',url,accept:'application/json',fetchImpl,signal,etag,modified},async(response,sig)=>{
    onPhase?.();
    let entries=[],rejected=0,raw=0,batchRaw=0;
    const flush=async()=>{if(!batchRaw)return;await onBatch({entries,rejected,raw:batchRaw});entries=[];rejected=0;batchRaw=0;};
    await streamArchive(response,sig,async(g)=>{
      raw++;batchRaw++;
      if(g?.rules==='chess'&&Number.isSafeInteger(g.end_time)&&g.end_time>=0){
        const entry=pgnEntry(g.pgn,'chess.com',chesscomId(g.url),g.end_time*1000,g.time_class,g.rated);
        entry?entries.push(entry):rejected++;
      }else rejected++;
      if(batchRaw>=100)await flush();
    });
    await flush();
    return {raw,etag:header(response,'etag'),modified:header(response,'last-modified')};
  });
}
