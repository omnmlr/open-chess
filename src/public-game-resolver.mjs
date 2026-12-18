// Resolves exactly ONE deliberately requested public finished game through
// documented provider endpoints. Run on an egress-restricted data helper,
// never in an engine process. No scraping, auth, arbitrary URL or live-game API.
import {framePgn,parseFrame} from './history.mjs';
import {acquireHistoryProvider,historyRetryDelay,noteHistoryRateLimit} from './platforms.mjs';
import {chesscomPublicPresentation,lichessPublicPresentation,lichessPresentationName} from './public-game-presentation.mjs';
import {avatarLocator,makePublicAvatarThumbnail,PUBLIC_AVATAR_LIMITS} from './public-avatar.mjs';

const LICHESS='https://lichess.org';
const CHESSCOM='https://api.chess.com';
const USER_AGENT='OpenChess (https://github.com/omnmlr/open-chess)';
const HANDLE=/^[A-Za-z0-9_-]{1,32}$/u;
const LICHESS_ID=/^[A-Za-z0-9]{8}$/u;
const MONTH=/^[0-9]{4}-(0[1-9]|1[0-2])$/u;
const CHESSCOM_ID=/^(live|daily)\/([0-9]{1,20})$/u;
const FINISHED=new Set(['mate','resign','stalemate','timeout','draw','outoftime','insufficientMaterialClaim']);
const DRAW_CODES=new Set(['agreed','repetition','stalemate','insufficient','50move','timevsinsufficient']);
const LOSS_CODES=new Set(['checkmated','timeout','resigned','lose','abandoned']);
const LICHESS_CLASSES=new Set(['ultraBullet','bullet','blitz','rapid','classical','correspondence']);
const TIME_CLASSES=new Set([...LICHESS_CLASSES,'daily']);
const FIELD_KEYS=new Set(['platform','game','username','yearMonth','permitted','includeAvatars']);
export const PUBLIC_GAME_LIMITS=Object.freeze({pgnBytes:64*1024,singleResponseBytes:256*1024,archiveListBytes:512*1024,monthlyResponseBytes:8*1024*1024,latestLichessPrefix:4,archiveMonths:3,wallMs:25_000});

export class PublicGameError extends Error {
  constructor(code,message,{retryDelayMs}={}){
    super(message);this.name='PublicGameError';this.code=code;
    if(Number.isFinite(retryDelayMs))this.retryDelayMs=retryDelayMs;
  }
}
const fail=(code,message,extra)=>new PublicGameError(code,message,extra);
const ownObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=Date.UTC(9999,11,31);
const providerTimestamp=x=>Number.isSafeInteger(x)&&time(x*1000)?x*1000:null;
const monthOf=ms=>new Date(ms).toISOString().slice(0,7);
const publicName=x=>typeof x==='string'&&HANDLE.test(x)?x:null;
const sameName=(x,y)=>publicName(x)!==null&&x.toLowerCase()===y;
const rating=x=>typeof x==='string'&&/^[0-9]{1,4}$/u.test(x)&&Number(x)>=1?x:null;
const optionalTimeClass=x=>typeof x==='string'&&TIME_CLASSES.has(x)?x:null;

function normalizeLichessId(value){
  if(typeof value!=='string'||value.length>256)return null;
  if(LICHESS_ID.test(value))return value;
  const m=/^https:\/\/lichess\.org\/([a-zA-Z0-9]{8})(?:\/(?:white|black))?\/?(?:#[0-9]{1,4})?$/u.exec(value);
  return m?m[1]:null;
}
function normalizeChesscomId(value){
  if(typeof value!=='string'||value.length>256)return null;
  const direct=CHESSCOM_ID.exec(value);
  if(direct)return direct[1]+'/'+direct[2];
  const m=/^https:\/\/(?:www\.)?chess\.com\/(?:game\/(live|daily)|(live|daily)\/game)\/([0-9]{1,20})\/?$/u.exec(value);
  return m?(m[1]??m[2])+'/'+m[3]:null;
}
function validateRequest(raw){
  if(!raw||Object.getPrototypeOf(raw)!==Object.prototype||Object.keys(raw).some(k=>!FIELD_KEYS.has(k)))
    throw fail('invalid_request','Choose one public provider and a game locator or username.');
  if(raw.permitted!==true)throw fail('not_permitted','Use this only for completed public games and authorized retrospective analysis.');
  const platform=raw.platform==='chesscom'?'chess.com':raw.platform;
  if(platform!=='lichess'&&platform!=='chess.com')throw fail('invalid_request','Choose Lichess or Chess.com.');
  if(raw.username!==undefined&&!publicName(raw.username))throw fail('invalid_request','Provide a public player username, not a URL or authentication token.');
  if(raw.yearMonth!==undefined&&(typeof raw.yearMonth!=='string'||!MONTH.test(raw.yearMonth)||platform!=='chess.com'))
    throw fail('invalid_request','A Chess.com archive month must use YYYY-MM.');
  if(raw.includeAvatars!==undefined&&typeof raw.includeAvatars!=='boolean')throw fail('invalid_request','Avatar enrichment is an explicit boolean option.');
  const username=raw.username?.toLowerCase();
  const provided=raw.game!==undefined;
  const gameId=provided?(platform==='lichess'?normalizeLichessId(raw.game):normalizeChesscomId(raw.game)):null;
  if(provided&&!gameId)throw fail('invalid_request',platform==='lichess'?'Use an eight-character public Lichess game ID or public game URL (not a private player link).':'Use an exact Chess.com public game link or live/ID or daily/ID, without query parameters.');
  if(!username&&(!gameId||platform==='chess.com'))
    throw fail('needs_locator',gameId?'The documented Chess.com archives need one participant’s public username; a UTC completion month is preferable. Alternatively supply the completed PGN.':'Provide the player’s public username to find the latest published completed standard game.');
  return {platform,gameId,username,yearMonth:raw.yearMonth,includeAvatars:raw.includeAvatars===true};
}

function providerCooldown(platform){
  const ms=historyRetryDelay(platform);
  if(ms>0)throw fail('provider_rate_limited','The public provider is cooling down. Respect its retry interval.',{retryDelayMs:ms});
}
async function boundedText(url,accept,maxBytes,fetchImpl,signal,platform){
  providerCooldown(platform);
  signal.throwIfAborted();
  const response=await fetchImpl(url,{method:'GET',redirect:'error',credentials:'omit',signal,headers:{'User-Agent':USER_AGENT,Accept:accept}});
  const cancel=()=>{void response.body?.cancel().catch(()=>{});};
  if(response.status===429){
    const raw=response.headers.get('retry-after');
    const seconds=raw&&/^[0-9]{1,10}$/u.test(raw)?Number(raw):NaN;
    const serverDelay=Number.isFinite(seconds)?seconds*1000:Date.parse(raw??'')-Date.now();
    const retryDelayMs=noteHistoryRateLimit(platform,serverDelay);
    cancel();
    throw fail('provider_rate_limited','The public provider rate-limited requests. Retry only after the indicated interval.',{retryDelayMs});
  }
  if(response.redirected||(response.url&&response.url!==url)){
    cancel();throw fail('provider_unavailable','The provider returned an unexpected redirect.');
  }
  if(response.status===404||response.status===410){
    cancel();throw fail('game_not_found','The requested public game locator or archive is unavailable.');
  }
  if(!response.ok){
    cancel();throw fail('provider_unavailable','The public provider could not serve the request; try later or use completed PGN.');
  }
  const type=(response.headers.get('content-type')??'').split(';',1)[0].trim().toLowerCase();
  if(type!==accept&&!(accept==='application/json'&&type==='application/ld+json')){
    cancel();throw fail('invalid_provider_data','The public provider did not return the requested data format.');
  }
  if(Number(response.headers.get('content-length'))>maxBytes){
    cancel();throw fail('response_too_large','The public provider response exceeded the bounded retrieval size. Provide the completed PGN instead.');
  }
  if(!response.body)throw fail('invalid_provider_data','The public provider returned no data.');
  const reader=response.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const chunks=[];let bytes=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>maxBytes)throw fail('response_too_large','The public response exceeded the bounded retrieval size. Provide the completed PGN instead.');
      chunks.push(decoder.decode(value,{stream:true}));
    }
    chunks.push(decoder.decode());return chunks.join('');
  }finally{void reader.cancel().catch(()=>{});}
}
function parseJson(text){
  try{return JSON.parse(text);}catch{throw fail('invalid_provider_data','The public provider returned malformed JSON.');}
}
function parseSinglePgn(pgn,source,sourceId){
  if(typeof pgn!=='string'||!pgn.trim()||Buffer.byteLength(pgn)>PUBLIC_GAME_LIMITS.pgnBytes)
    throw fail('invalid_provider_data','The public provider did not supply one bounded completed PGN.');
  try{
    const frames=framePgn(pgn);
    if(frames.length!==1)throw Error();
    const game=parseFrame(frames[0],source,sourceId);
    if(!game.complete)throw fail('unfinished_game','No completed game was supplied by the provider. Do not analyze a game in progress.');
    return game;
  }catch(e){
    if(e instanceof PublicGameError)throw e;
    throw fail('invalid_provider_data','The provider game could not be replayed legally as one standard game. Supply the completed PGN if available.');
  }
}

/** Bind any imported PGN Elo header to the same known provider-side identity
 * before either the canonical PGN or the presentation is built. A valid but
 * different PGN handle contradicts the provider record. An absent, anonymous
 * or non-handle header cannot establish identity; do not transfer its rating
 * to a named participant, even if a provider rating happens to agree. */
function bindPgnSideIdentities(parsed,white,black){
  const headers={...parsed.headers};
  for(const [side,providerName] of [['White',white],['Black',black]]){
    const header=publicName(typeof headers[side]==='string'?headers[side].trim():null);
    const matched=providerName!==null&&header!==null&&header.toLowerCase()===providerName.toLowerCase();
    if(providerName!==null&&header!==null&&!matched)
      throw fail('invalid_provider_data','The public game participant identity contradicted the PGN for the same side.');
    if(!matched)delete headers[side+'Elo'];
  }
  return {...parsed,headers};
}

function formatClock(seconds){
  const millis=Math.round(seconds*1000);
  const hours=Math.floor(millis/3_600_000),minutes=Math.floor(millis/60_000)%60;
  const secs=Math.floor(millis/1000)%60,frac=millis%1000;
  return hours+':'+String(minutes).padStart(2,'0')+':'+String(secs).padStart(2,'0')+(frac?'.'+String(frac).padStart(3,'0'):'');
}
/** Do not transfer upstream prose, external links, analysis or unrecognized
 * headers to the host. Rebuild one legal PGN with only safe metadata + clocks.
 * All player ratings here are PGN header ratings, not API postgame ratings. */
function canonicalPgn(parsed,sourceUrl,white,black){
  const h=parsed.headers;
  const date=x=>typeof x==='string'&&/^\d{4}\.\d{2}\.\d{2}$/u.test(x)?x:undefined;
  const timeTag=x=>typeof x==='string'&&/^\d{2}:[0-5]\d:[0-5]\d$/u.test(x)?x:undefined;
  const tags={
    Event:'OpenChess public completed game',Site:sourceUrl,
    Date:date(h.Date)??'????.??.??',Round:'?',
    White:white??'?',Black:black??'?',Result:parsed.result,Variant:'Standard',
    SetUp:'1',FEN:parsed.startFen,
    ...(date(h.UTCDate)?{UTCDate:date(h.UTCDate)}:{}),
    ...(timeTag(h.UTCTime)?{UTCTime:timeTag(h.UTCTime)}:{}),
    ...(rating(h.WhiteElo)?{WhiteElo:rating(h.WhiteElo)}:{}),
    ...(rating(h.BlackElo)?{BlackElo:rating(h.BlackElo)}:{}),
    ...(typeof h.TimeControl==='string'&&/^\d{1,8}(?:[+/]\d{1,8})?$/u.test(h.TimeControl)?{TimeControl:h.TimeControl}:{}),
    ...(typeof h.ECO==='string'&&/^[A-E][0-9]{2}$/u.test(h.ECO)?{ECO:h.ECO}:{}),
  };
  const headers=Object.entries(tags).map(([k,v])=>'['+k+' "'+v+'"]').join('\n');
  // All SAN and clock values are from the local legal parser, not provider
  // strings. Each move gets its explicit number: valid for a black start too.
  let fullMove=Number(parsed.startFen.split(' ')[5]);
  const moves=parsed.plies.map(m=>{
    const t=fullMove+(m.turn==='w'?'.':'...')+' '+m.san;
    if(m.turn==='b')fullMove++;
    return t+(Number.isFinite(m.clockSeconds)?' {[%clk '+formatClock(m.clockSeconds)+']}':'');
  });
  const pgn=headers+'\n\n'+moves.join(' ')+' '+parsed.result+'\n';
  if(Buffer.byteLength(pgn)>PUBLIC_GAME_LIMITS.pgnBytes)
    throw fail('response_too_large','The validated PGN exceeds the review input limit.');
  const replay=parseSinglePgn(pgn,parsed.source,parsed.sourceId);
  if(replay.startFen!==parsed.startFen||replay.result!==parsed.result||replay.plies.length!==parsed.plies.length||
    replay.plies.some((p,i)=>p.uci!==parsed.plies[i].uci||p.clockSeconds!==parsed.plies[i].clockSeconds))
    throw fail('invalid_provider_data','The canonical game did not preserve legal moves and clock values.');
  return pgn;
}
function lichessPlayer(game,side){
  // Use the same stable identity priority as lichessPresentationName.
  return publicName(game.players?.[side]?.user?.id)??publicName(game.players?.[side]?.userId)??publicName(game.players?.[side]?.user?.name);
}
function validateLichessGame(raw,request,selection,observedAt){
  if(!ownObject(raw)||typeof raw.id!=='string'||!LICHESS_ID.test(raw.id)||(request.gameId&&raw.id!==request.gameId))
    throw fail('invalid_provider_data','The Lichess provider game identity did not match the requested public game.');
  if(raw.variant!=='standard')throw fail('unsupported_game','Only completed standard chess games are supported.');
  if(!FINISHED.has(raw.status))throw fail('unfinished_game','Lichess did not report a supported completed game. No game in progress will be returned.');
  const white=lichessPlayer(raw,'white'),black=lichessPlayer(raw,'black');
  if(request.username&&!sameName(white,request.username)&&!sameName(black,request.username))
    throw fail('invalid_provider_data','The public game participants did not match the selected player.');
  const parsed=bindPgnSideIdentities(parseSinglePgn(raw.pgn,'lichess',raw.id),white,black);
  const result=raw.winner==='white'?'1-0':raw.winner==='black'?'0-1':raw.winner===undefined||raw.winner===null?'1/2-1/2':null;
  if(parsed.result!==result||(['mate','resign'].includes(raw.status)&&result==='1/2-1/2')||
    (['stalemate','draw','insufficientMaterialClaim'].includes(raw.status)&&result!=='1/2-1/2'))
    throw fail('invalid_provider_data','The Lichess finished-game result contradicted the PGN.');
  const sourceUrl=LICHESS+'/'+raw.id;
  const headerId=normalizeLichessId(parsed.headers.Site);
  if(headerId&&headerId!==raw.id)throw fail('invalid_provider_data','The Lichess PGN site did not match the public game identity.');
  return {kind:'public-completed-game',platform:'lichess',sourceId:raw.id,sourceUrl,pgn:canonicalPgn(parsed,sourceUrl,white,black),
    result:parsed.result,totalPlies:parsed.plies.length,createdAt:time(raw.createdAt)?raw.createdAt:null,
    lastMoveAt:time(raw.lastMoveAt)?raw.lastMoveAt:null,completedAt:null,timeClass:optionalTimeClass(raw.speed??raw.perf),
    rated:typeof raw.rated==='boolean'?raw.rated:null,selection,
    presentation:lichessPublicPresentation(raw,parsed,lichessPresentationName(raw.players?.white),lichessPresentationName(raw.players?.black)),
    providerFreshness:{observedAt,cacheMayLag:true,timestampMeaning:'Lichess createdAt and lastMoveAt are start/last recorded move, not a guaranteed game-completion instant.'}};
}
async function lichess(request,get,observedAt){
  const params=new URLSearchParams({moves:'true',pgnInJson:'true',tags:'true',clocks:'true',evals:'false',opening:'true'});
  if(request.gameId){
    const url=LICHESS+'/game/export/'+request.gameId+'?'+params;
    const raw=parseJson(await get(url,'application/json',PUBLIC_GAME_LIMITS.singleResponseBytes));
    return validateLichessGame(raw,request,{kind:'exact-public-id'},observedAt);
  }
  // Do not use perfType: the filtered provider path can reorder by last
  // move rather than creation date. A tiny raw prefix tolerates recent
  // variants without another request or an unbounded scan. Validate the
  // entire returned order, never silently sort a provider violation.
  const limit=PUBLIC_GAME_LIMITS.latestLichessPrefix;
  params.set('max',String(limit));
  params.set('finished','true');
  params.set('ongoing','false');
  params.set('sort','dateDesc');
  const data=await get(LICHESS+'/api/games/user/'+request.username+'?'+params,'application/x-ndjson',PUBLIC_GAME_LIMITS.singleResponseBytes);
  const lines=data.split('\n').filter(line=>line.trim());
  if(lines.length>limit)throw fail('invalid_provider_data','Lichess exceeded the bounded latest-game prefix.');
  const rows=lines.map(parseJson),seen=new Set();let previous=null;
  for(const raw of rows){
    if(!ownObject(raw)||typeof raw.id!=='string'||!LICHESS_ID.test(raw.id)||seen.has(raw.id)||!time(raw.createdAt)||previous!==null&&raw.createdAt>previous||
      typeof raw.variant!=='string'||typeof raw.status!=='string')throw fail('invalid_provider_data','Lichess latest-game raw date order or identity could not be verified.');
    if(!sameName(lichessPlayer(raw,'white'),request.username)&&!sameName(lichessPlayer(raw,'black'),request.username))
      throw fail('invalid_provider_data','The public game participants did not match the selected player.');
    seen.add(raw.id);previous=raw.createdAt;
  }
  const index=rows.findIndex(raw=>raw.variant==='standard'&&FINISHED.has(raw.status));
  if(index<0)throw fail('no_eligible_prefix','No eligible completed standard game in the bounded returned Lichess prefix. Provide an exact completed-game link or use the full history archive.');
  // A selected newer eligible record with a malformed PGN is an error, not
  // permission to call an older valid record the latest.
  return validateLichessGame(rows[index],request,{kind:'latest-published-completed',order:'creation-date-desc-validated-prefix',limit,
    rawRecordsScanned:rows.length,selectedRank:index+1,
    qualification:'Newest qualifying completed standard game within the returned creation-date-ordered prefix; not guaranteed global latest or most recent end time (e.g. long correspondence).'},observedAt);
}

function chesscomResult(game){
  const a=game.white?.result,b=game.black?.result;
  if(a==='win'&&LOSS_CODES.has(b))return '1-0';
  if(b==='win'&&LOSS_CODES.has(a))return '0-1';
  if(DRAW_CODES.has(a)&&DRAW_CODES.has(b))return '1/2-1/2';
  return null;
}
function chesscomProviderId(url){return typeof url==='string'&&url.startsWith('https://')?normalizeChesscomId(url):null;}
function validateChesscomGame(game,request,selection,observedAt){
  if(!ownObject(game)||game.rules!=='chess')throw fail('unsupported_game','Only completed standard chess games are supported.');
  const id=chesscomProviderId(game.url),end=providerTimestamp(game.end_time);
  if(!id||(request.gameId&&id!==request.gameId)||end===null)
    throw fail('invalid_provider_data','The Chess.com archive did not contain a matching completed public game identity.');
  const white=publicName(game.white?.username),black=publicName(game.black?.username);
  if(!white||!black||!sameName(white,request.username)&&!sameName(black,request.username))
    throw fail('invalid_provider_data','The public game participants did not match the selected player.');
  const result=chesscomResult(game);
  if(!result)throw fail('unfinished_game','Chess.com did not provide a supported completed-game result. No game in progress will be returned.');
  const parsed=bindPgnSideIdentities(parseSinglePgn(game.pgn,'chess.com',id),white,black);
  if(parsed.result!==result)throw fail('invalid_provider_data','The Chess.com finished-game result contradicted the PGN.');
  const sourceUrl='https://www.chess.com/game/'+id;
  const headerId=normalizeChesscomId(parsed.headers.Site);
  if(headerId&&headerId!==id)throw fail('invalid_provider_data','The Chess.com PGN site did not match the public game identity.');
  const start=providerTimestamp(game.start_time);
  return {kind:'public-completed-game',platform:'chess.com',sourceId:id,sourceUrl,pgn:canonicalPgn(parsed,sourceUrl,white,black),
    result:parsed.result,totalPlies:parsed.plies.length,createdAt:start!==null&&start<=end?start:null,lastMoveAt:null,
    completedAt:end,timeClass:optionalTimeClass(game.time_class),rated:typeof game.rated==='boolean'?game.rated:null,
    selection,presentation:chesscomPublicPresentation(game,parsed,white,black,id),
    providerFreshness:{observedAt,cacheMayLag:true,timestampMeaning:'Chess.com archive end_time is a reported completion timestamp. The Published-Data API is cached and not real time.'}};
}
function archiveMonth(value,username){
  if(typeof value!=='string')return null;
  const p=/^https:\/\/api\.chess\.com\/pub\/player\/([a-zA-Z0-9_-]{1,32})\/games\/(\d{4})\/(0[1-9]|1[0-2])$/u.exec(value);
  return p&&p[1].toLowerCase()===username?p[2]+'-'+p[3]:null;
}
async function chesscom(request,get,observedAt){
  const base=CHESSCOM+'/pub/player/'+request.username+'/games';
  let months;
  if(request.yearMonth)months=[request.yearMonth];
  else {
    const list=parseJson(await get(base+'/archives','application/json',PUBLIC_GAME_LIMITS.archiveListBytes));
    if(!Array.isArray(list?.archives)||list.archives.length>1000)
      throw fail('invalid_provider_data','The Chess.com archive locator was malformed.');
    const normalized=list.archives.map(x=>archiveMonth(x,request.username));
    if(normalized.some(x=>x===null))throw fail('invalid_provider_data','The Chess.com archive returned an unexpected locator.');
    months=[...new Set(normalized)].sort().reverse().slice(0,PUBLIC_GAME_LIMITS.archiveMonths);
  }
  let monthsScanned=0;
  for(const month of months){
    const archive=parseJson(await get(base+'/'+month.replace('-','/'),'application/json',PUBLIC_GAME_LIMITS.monthlyResponseBytes));
    monthsScanned++;
    if(!Array.isArray(archive?.games)||archive.games.length>50_000)
      throw fail('invalid_provider_data','The Chess.com monthly archive was malformed.');
    if(request.gameId){
      // Do not guess by opponent, result, board, date or numeric ID alone.
      const matches=archive.games.filter(g=>chesscomProviderId(g?.url)===request.gameId);
      if(matches.length>1)throw fail('invalid_provider_data','The Chess.com archive returned duplicate game identities.');
      if(!matches.length)continue;
      if(providerTimestamp(matches[0].end_time)===null||monthOf(providerTimestamp(matches[0].end_time))!==month)
        throw fail('invalid_provider_data','The Chess.com game end time did not match the archive month.');
      return validateChesscomGame(matches[0],request,{kind:'exact-public-id',archiveMonth:month,archiveMonthsScanned:monthsScanned},observedAt);
    }
    // Monthly archives contain finished games ordered by end month. We check
    // the end month and decline a malformed/tampered latest row instead of
    // quietly replacing it with an older game advertised as "latest."
    const eligible=archive.games.filter(g=>g?.rules==='chess');
    if(!eligible.length)continue;
    if(eligible.some(g=>providerTimestamp(g.end_time)===null||monthOf(providerTimestamp(g.end_time))!==month))
      throw fail('invalid_provider_data','The Chess.com standard-game dates did not match the selected archive month.');
    const end=eligible.reduce((max,g)=>Math.max(max,g.end_time),0);
    const latest=eligible.filter(g=>g.end_time===end);
    if(new Set(latest.map(g=>chesscomProviderId(g.url))).size!==latest.length)
      throw fail('invalid_provider_data','The Chess.com archive returned duplicate latest game identities.');
    return validateChesscomGame(latest[0],request,{kind:'latest-published-completed',order:'provider-archive-end-time-desc',
      archiveMonth:month,archiveMonthsScanned:monthsScanned,equalCompletionTimestamps:latest.length,
      qualification:request.yearMonth?'Latest published completed standard game within the explicitly selected UTC archive month.':
        'Latest completed standard game in the most recent eligible published archive searched (up to three months); cached public data may lag.'},observedAt);
  }
  throw fail('game_not_found',request.yearMonth?'No matching completed standard game was found in the selected UTC archive month. Confirm month, username, link or supply PGN.':
    'No matching completed standard game was found in the bounded recent published archives. Provide the UTC completion month or completed PGN.');
}

// Optional enrichment is best-effort on the same explicit selected public
// participants and shared Chess.com cooldown. A denied image or profile never
// invalidates the completed game. The image URL must come from avatarLocator.
async function boundedJpeg(url,fetchImpl,signal){
  providerCooldown('chess.com');signal.throwIfAborted();
  const response=await fetchImpl(url,{method:'GET',redirect:'error',credentials:'omit',signal,
    headers:{'User-Agent':USER_AGENT,Accept:'image/jpeg'}});
  const cancel=()=>{void response.body?.cancel().catch(()=>{});};
  if(response.status===429){
    const raw=response.headers.get('retry-after'),seconds=raw&&/^[0-9]{1,10}$/u.test(raw)?Number(raw):NaN;
    const delay=noteHistoryRateLimit('chess.com',Number.isFinite(seconds)?seconds*1000:Date.parse(raw??'')-Date.now());
    cancel();throw fail('provider_rate_limited','The public provider rate-limited optional avatar retrieval.',{retryDelayMs:delay});
  }
  if(!response.ok||response.redirected||response.url&&response.url!==url||
    (response.headers.get('content-type')??'').split(';',1)[0].trim().toLowerCase()!=='image/jpeg'||
    Number(response.headers.get('content-length'))>PUBLIC_AVATAR_LIMITS.imageBytes||!response.body){cancel();return null;}
  const reader=response.body.getReader();let total=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();signal.throwIfAborted();if(done)break;
    total+=value.byteLength;if(total>PUBLIC_AVATAR_LIMITS.imageBytes)return null;chunks.push(value);}
    return Buffer.concat(chunks,total);
  }finally{void reader.cancel().catch(()=>{});}
}
async function enrichAvatars(game,fetchImpl,signal){
  const memo=new Map();
  for(const side of ['white','black']){
    const participant=game.presentation[side],username=participant.name?.toLowerCase();
    if(!username||signal.aborted)continue;
    try{
      if(!memo.has(username)){
        const profile=parseJson(await boundedText(CHESSCOM+'/pub/player/'+username,'application/json',PUBLIC_AVATAR_LIMITS.profileBytes,fetchImpl,signal,'chess.com'));
        const locator=avatarLocator(profile,username),image=locator?await boundedJpeg(locator,fetchImpl,signal):null;
        const dataUri=image?await makePublicAvatarThumbnail(image,{signal}):null;
        memo.set(username,dataUri?{dataUri,source:'chess.com-public-profile',observedAt:Date.now()}:null);
      }
      const avatar=memo.get(username);
      if(avatar&&!signal.aborted)participant.avatar=avatar;
    }catch(e){
      // Respect provider-requested cooldown even when ordinary game retrieval
      // succeeded. The caller persists this interval in its durable helper.
      if(e?.code==='provider_rate_limited'){
        game.providerFreshness.avatarRetryDelayMs=e.retryDelayMs;break;
      }
      if(signal.aborted)break;
    }
  }
}

/** Only output data for one resolved public completed game. The canonical
 * PGN belongs inside the trusted review path, not logs or a public list. */
export async function resolvePublicGame(raw,{fetchImpl=globalThis.fetch,signal:callerSignal}={}){
  const request=validateRequest(raw);
  if(typeof fetchImpl!=='function'||(callerSignal!==undefined&&!(callerSignal instanceof AbortSignal)))
    throw fail('invalid_request','Public game transport or cancellation signal is unavailable.');
  const wall=AbortSignal.timeout(PUBLIC_GAME_LIMITS.wallMs);
  const signal=callerSignal?AbortSignal.any([callerSignal,wall]):wall;
  if(signal.aborted)throw fail('cancelled','Public game request cancelled.');
  providerCooldown(request.platform);
  let release;
  try{release=acquireHistoryProvider(request.platform);}catch{throw fail('provider_busy','A request to this public provider is in progress. Retry later.');}
  const get=(url,accept,maxBytes)=>boundedText(url,accept,maxBytes,fetchImpl,signal,request.platform);
  try{
    const observedAt=Date.now();
    const result=await (request.platform==='lichess'?lichess(request,get,observedAt):chesscom(request,get,observedAt));
    signal.throwIfAborted();
    result.providerFreshness.observedAt=Date.now();
    // Never let missing optional photos turn a confirmed completed game into
    // a timeout. Still honor caller cancellation and the original wall budget.
    if(request.includeAvatars&&request.platform==='chess.com')await enrichAvatars(result,fetchImpl,signal);
    callerSignal?.throwIfAborted();
    return result;
  }catch(e){
    if(callerSignal?.aborted)throw fail('cancelled','Public game request cancelled.');
    if(wall.aborted)throw fail('timeout','The public game request timed out. Try later or supply completed PGN.');
    if(e instanceof PublicGameError)throw e;
    throw fail('provider_unavailable','The bounded public game request could not complete. Try later or supply completed PGN.');
  }finally{release();}
}
