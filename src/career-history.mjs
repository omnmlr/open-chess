import {framePgn,parseFrame} from './history.mjs';
import {fetchHistory} from './platforms.mjs';
import {archivePlayedTime} from './archive-index.mjs';
import {CAREER_TIME_CLASSES,careerTimeClass} from './career-clocks.mjs';

export const CAREER_HISTORY_LIMITS=Object.freeze({games:400,plies:80_000,pgnBytes:2*1024*1024,perPool:100,latest:100});
const CLASSES = ['ultraBullet','bullet','blitz','rapid','classical','correspondence','daily'];
const SOURCES=new Set(['pgn','lichess','chess.com']);
export const careerGameKey=g=>g.sourceId && g.source!=='pgn'?`${g.source}:${g.sourceId}`:`pgn:${g.id}`;
function date(value){return Number.isSafeInteger(value)&&value>=0&&value<=Date.UTC(9999,11,31);}

/** Local/anonymous input: replay legal completed PGN, with explicit resource and input caps. */
export function normalizeCareerPgns(pgn) { return normalizeCareerEntries([{pgn,source:'pgn'}]); }

/** Provider entries must be from an actual authorized fetch or the local archive, never caller-supplied trust labels. */
export function normalizeCareerEntries(entries) {
  const {games,rejected}=normalizeCareerRecords(entries);return {games,rejected};
}
function normalizeCareerRecords(entries) {
  if(!Array.isArray(entries)||!entries.length||entries.length>CAREER_HISTORY_LIMITS.games)
    throw new RangeError('Provide one to 400 game imports.');
  let bytes=0, frames=0, plies=0, tokens=0;
  const games=[],rejected=[],acceptedEntries=[],seen=new Set();
  for(const [index,e] of entries.entries()) {
    if(!e||typeof e.pgn!=='string'||!SOURCES.has(e.source??'pgn'))throw new TypeError('Provide bounded PGN text.');
    bytes+=Buffer.byteLength(e.pgn);
    if(bytes>CAREER_HISTORY_LIMITS.pgnBytes)throw new RangeError('Career PGN input exceeds 2 MiB. Split the collection.');
    const parsed=framePgn(e.pgn);
    frames+=parsed.length;
    if(frames>CAREER_HISTORY_LIMITS.games)throw new RangeError('Career input exceeds 400 games. Split the collection.');
    if((e.sourceId||(e.source??'pgn')!=='pgn')&&parsed.length!==1){rejected.push({input:index+1,reason:'One provider entry must identify exactly one game'});continue;}
    for(const [i,f] of parsed.entries()) {
      tokens+=f.moves.length;
      if(tokens>CAREER_HISTORY_LIMITS.plies*3)throw new RangeError('Career input exceeded the bounded move token budget.');
      try {
        const game=parseFrame(f,e.source??'pgn',e.sourceId??null);
        if(!game.complete){rejected.push({input:index+1,game:i+1,reason:'Unfinished game'});continue;}
        if(game.source!=='pgn') {
          if(date(e.playedAt))game.playedAt=e.playedAt;
          if(CLASSES.includes(e.timeClass))game.timeClass=e.timeClass;
          if(typeof e.rated==='boolean')game.rated=e.rated;
        }
        const key=careerGameKey(game);
        if(seen.has(key)){rejected.push({input:index+1,game:i+1,reason:'Duplicate game'});continue;}
        seen.add(key);plies+=game.plies.length;games.push(game);acceptedEntries.push(e);
      } catch(error){rejected.push({input:index+1,game:i+1,reason:String(error.message).slice(0,160)});}
      if(plies>CAREER_HISTORY_LIMITS.plies)throw new RangeError('Career input exceeds 80,000 half-moves. Split the collection.');
    }
  }
  return {games,rejected,acceptedEntries};
}

/** Explicit public completed-game import. No login, private data, or background syncing.
 * Choose latest across all provider standard classes, or a balanced one/two-class sample. */
export async function fetchCareerHistory({platform,username,latestLimit,perPoolLimit,timeClasses,since,through,fetchImpl,signal}={}) {
  if(platform==='chesscom')platform='chess.com';
  if(platform!=='lichess'&&platform!=='chess.com')throw new RangeError('Use provider lichess or chess.com.');
  const latest=latestLimit!==undefined;
  if(latest){
    if(perPoolLimit!==undefined||timeClasses!==undefined)throw new RangeError('Choose latestLimit or a balanced per-class selection, not both.');
    if(!Number.isSafeInteger(latestLimit)||latestLimit<1||latestLimit>CAREER_HISTORY_LIMITS.latest)throw new RangeError('Latest completed-game limit must be 1–100.');
  }else{
    if(perPoolLimit===undefined)perPoolLimit=30;if(timeClasses===undefined)timeClasses=['rapid','blitz'];
    if(!Array.isArray(timeClasses)||timeClasses.length<1||timeClasses.length>2||new Set(timeClasses).size!==timeClasses.length||
      timeClasses.some(x=>!CLASSES.includes(x))||!Number.isSafeInteger(perPoolLimit)||perPoolLimit<1||perPoolLimit>CAREER_HISTORY_LIMITS.perPool)
      throw new RangeError('Select one or two time classes, up to 100 completed games per class.');
  }
  const common={platform,username,since,through,fetchImpl,signal};
  const requestedTotal=latest?latestLimit:perPoolLimit*timeClasses.length;
  const query={...common,limit:requestedTotal,...(latest?{}:{timeClasses,perTimeClassLimit:perPoolLimit})};
  // One unfiltered Lichess prefix consumes no more than the previous total
  // raw request allowance. Local quotas are upper bounds, not promises to
  // find the newest N games of each rare pool within that prefix.
  let entries,sourceCoverage;
  if(platform==='lichess')({entries,sourceCoverage}=await fetchHistory({...query,includeSourceCoverage:true}));
  else entries=await fetchHistory(query);
  const parsed=entries.length?normalizeCareerRecords(entries):{games:[],rejected:[],acceptedEntries:[]};
  const selected=selectCareerGames({games:parsed.games,player:username,from:since,through,...(latest?{}:{timeClasses})});
  const games=[...selected.games].sort((a,b)=>(archivePlayedTime(b)??-1)-(archivePlayedTime(a)??-1));
  const byGame=new Map(parsed.games.map((game,i)=>[game,parsed.acceptedEntries[i]]));
  const selectedEntries=games.map(game=>byGame.get(game));
  const classesOf=(xs,key)=>Object.fromEntries(CAREER_TIME_CLASSES.map(c=>[c,xs.filter(x=>key(x)===c).length]).filter(([,n])=>n));
  const timeframe=since!==undefined||through!==undefined?{from:since??null,through:through??null}:null;
  return {games,rejected:parsed.rejected,entries:selectedEntries,coverage:{source:platform,
    selection:latest?'latest-completed':'balanced-time-classes',requestedTotal,
    ...(latest?{requestedLatestGames:latestLimit,timeClasses:platform==='lichess'?['ultraBullet','bullet','blitz','rapid','classical','correspondence']:['bullet','blitz','rapid','daily']}: {requestedPerClass:perPoolLimit,timeClasses:[...timeClasses]}),
    received:entries.length,eligible:games.length,rejected:entries.length-games.length,normalizationRejected:parsed.rejected.length,selectionSkipped:selected.skipped,
    receivedByClass:classesOf(entries,x=>CAREER_TIME_CLASSES.includes(x.timeClass)?x.timeClass:'unclassified'),eligibleByClass:classesOf(games,x=>careerTimeClass(x).name),
    filledRequestedCount:games.length===requestedTotal,timeframe,
    ...(sourceCoverage?{sourceScan:sourceCoverage}:{}),
    scope:platform==='lichess'?
      (latest?'Newest qualifying completed standard games within the bounded returned creation-date-ordered raw prefix; rejected or otherwise unavailable records are not backfilled. Not a global latest or exhaustive-history guarantee.':
      'Up to the requested quota per time class, selected locally from one bounded returned creation-date-ordered raw prefix. Rare classes may underfill; records are not backfilled. For fuller per-class comparison use the full archive, not a claimed globally balanced latest sample.'):
      (latest?'Bounded latest completed standard-game sample returned by the provider; rejected or otherwise unavailable records are not backfilled and this is not exhaustive history.':'Bounded per-class public completed-game sample, not an exhaustive account history.'),
    ...(platform==='chess.com'?{archiveMonthsAtMost:6}:{}),
    // Lichess dates refer to creation; Chess.com dates to completion as reported by their public APIs.
    dateBasis:platform==='lichess'?'game-created':'game-ended'}};
}

const playerKey=s=>typeof s==='string'?s.trim().normalize('NFC').toLowerCase():'';
/** The exact shared selection gate for aggregate reports and engine work. */
export function selectCareerGames({games,player,from,through,timeClasses}={}){
  if(typeof player!=='string'||!playerKey(player)||player.length>160||/[\p{Cc}\p{Cf}]/u.test(player))throw new TypeError('Provide the exact player name from your completed games.');
  if(!Array.isArray(games)||games.length>CAREER_HISTORY_LIMITS.games)throw new RangeError('Career report accepts up to 400 normalized games per batch.');
  if((from!==undefined&&!date(from))||(through!==undefined&&!date(through))||(from!==undefined&&through!==undefined&&from>through))throw new TypeError('Use ordered UTC epoch millisecond period bounds.');
  if(timeClasses!==undefined&&(!Array.isArray(timeClasses)||!timeClasses.length||timeClasses.length>CAREER_TIME_CLASSES.length||new Set(timeClasses).size!==timeClasses.length||timeClasses.some(x=>!CAREER_TIME_CLASSES.includes(x))))throw new TypeError('Unknown distinct time classes.');
  const seen=new Set(),selected=[];let plies=0;
  const authoritativeCanonicalIds=new Set(games.filter(g=>g?.sourceId&&g.source!=='pgn'&&SOURCES.has(g.source)&&g.complete===true).map(g=>g.id));
  const skipped={unfinished:0,otherPlayer:0,duplicate:0,outsidePeriod:0,otherTimeClass:0,invalid:0};
  const who=playerKey(player);
  for(const g of games){
    if(!g||!Array.isArray(g.plies)||!SOURCES.has(g.source)||typeof g.id!=='string'||!g.plies.length||g.plies.length>1000){skipped.invalid++;continue;}
    plies+=g.plies.length;if(plies>CAREER_HISTORY_LIMITS.plies)throw new RangeError('Career report exceeded 80,000 half-moves.');
    if(g.complete!==true||!['1-0','0-1','1/2-1/2'].includes(g.result)){skipped.unfinished++;continue;}
    if((playerKey(g.headers?.White)===who)===(playerKey(g.headers?.Black)===who)){skipped.otherPlayer++;continue;}
    const at=archivePlayedTime(g);
    if((from!==undefined&&(at===null||at<from))||(through!==undefined&&(at===null||at>through))){skipped.outsidePeriod++;continue;}
    if(timeClasses&&!timeClasses.includes(careerTimeClass(g).name)){skipped.otherTimeClass++;continue;}
    const id=careerGameKey(g);if(seen.has(id)||(g.source==='pgn'&&authoritativeCanonicalIds.has(g.id))){skipped.duplicate++;continue;}
    seen.add(id);selected.push(g);
  }
  return {games:selected,skipped};
}
