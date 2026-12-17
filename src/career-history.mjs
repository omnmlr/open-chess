import {framePgn,parseFrame} from './history.mjs';
import {fetchHistory} from './platforms.mjs';
import {archivePlayedTime} from './archive-index.mjs';
import {CAREER_TIME_CLASSES,careerTimeClass} from './career-clocks.mjs';

export const CAREER_HISTORY_LIMITS=Object.freeze({games:400,plies:80_000,pgnBytes:2*1024*1024,perPool:100});
const CLASSES = ['ultraBullet','bullet','blitz','rapid','classical','correspondence','daily'];
const SOURCES=new Set(['pgn','lichess','chess.com']);
export const careerGameKey=g=>g.sourceId && g.source!=='pgn'?`${g.source}:${g.sourceId}`:`pgn:${g.id}`;
function date(value){return Number.isSafeInteger(value)&&value>=0&&value<=Date.UTC(9999,11,31);}

/** Local/anonymous input: replay legal completed PGN, with explicit resource and input caps. */
export function normalizeCareerPgns(pgn) { return normalizeCareerEntries([{pgn,source:'pgn'}]); }

/** Provider entries must be from an actual authorized fetch or the local archive, never caller-supplied trust labels. */
export function normalizeCareerEntries(entries) {
  if(!Array.isArray(entries)||!entries.length||entries.length>CAREER_HISTORY_LIMITS.games)
    throw new RangeError('Provide one to 400 game imports.');
  let bytes=0, frames=0, plies=0, tokens=0;
  const games=[],rejected=[],seen=new Set();
  for(const [index,e] of entries.entries()) {
    if(!e||typeof e.pgn!=='string'||!SOURCES.has(e.source??'pgn'))throw new TypeError('Provide bounded PGN text.');
    bytes+=Buffer.byteLength(e.pgn);
    if(bytes>CAREER_HISTORY_LIMITS.pgnBytes)throw new RangeError('Career PGN input exceeds 2 MiB. Split the collection.');
    const parsed=framePgn(e.pgn);
    frames+=parsed.length;
    if(frames>CAREER_HISTORY_LIMITS.games)throw new RangeError('Career input exceeds 400 games. Split the collection.');
    for(const [i,f] of parsed.entries()) {
      tokens+=f.moves.length;
      if(tokens>CAREER_HISTORY_LIMITS.plies*3)throw new RangeError('Career input exceeded the bounded move token budget.');
      if(e.sourceId&&parsed.length!==1){rejected.push({input:index+1,game:i+1,reason:'One source ID must identify one game'});continue;}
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
        seen.add(key);plies+=game.plies.length;games.push(game);
      } catch(error){rejected.push({input:index+1,game:i+1,reason:String(error.message).slice(0,160)});}
      if(plies>CAREER_HISTORY_LIMITS.plies)throw new RangeError('Career input exceeds 80,000 half-moves. Split the collection.');
    }
  }
  return {games,rejected};
}

/** Explicit public completed-game import. No login, private data, or background syncing. */
export async function fetchCareerHistory({platform,username,perPoolLimit=30,timeClasses=['rapid','blitz'],since,through,fetchImpl,signal}={}) {
  if(!Array.isArray(timeClasses)||timeClasses.length<1||timeClasses.length>2||new Set(timeClasses).size!==timeClasses.length||
    timeClasses.some(x=>!CLASSES.includes(x))||!Number.isSafeInteger(perPoolLimit)||perPoolLimit<1||perPoolLimit>CAREER_HISTORY_LIMITS.perPool)
    throw new RangeError('Select one or two time classes, up to 100 completed games per class.');
  const common={platform,username,since,through,fetchImpl,signal};
  let entries=[];
  if(platform==='chess.com'||platform==='chesscom') {
    entries=await fetchHistory({...common,timeClasses,perTimeClassLimit:perPoolLimit,limit:perPoolLimit*timeClasses.length});
  } else {
    // Lichess limits by time class, serial requests only. Avoid a recent blitz
    // burst silently crowding rapid out of a comparison.
    for(const timeClass of timeClasses)entries.push(...await fetchHistory({...common,timeClasses:[timeClass],limit:perPoolLimit}));
  }
  const parsed=entries.length?normalizeCareerEntries(entries):{games:[],rejected:[]};
  return {...parsed,entries,coverage:{requestedPerClass:perPoolLimit,timeClasses:[...timeClasses],received:entries.length,
    eligible:parsed.games.length,scope:'bounded public completed-game sample, not an exhaustive account history',
    ...(platform==='chess.com'||platform==='chesscom'?{archiveMonthsAtMost:6}:{}),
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
