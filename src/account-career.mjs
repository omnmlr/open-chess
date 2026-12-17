import {createReplay,toUci} from './rules.mjs';
import {archivePlayedTime} from './archive-index.mjs';
import {buildCareerReport} from './career.mjs';
import {careerTimeClass,CAREER_TIME_CLASSES} from './career-clocks.mjs';
import {AccountError} from './account-auth.mjs';

const MAX_GAMES=200,MAX_PLIES=40_000;
const fail=message=>{throw new AccountError('invalid_input',message);};
const playerKey=p=>typeof p==='string'?p.trim().normalize('NFC').toLowerCase():'';
function reconstruct(row){
  const g=row.game;
  if(!Array.isArray(g.moves)||!g.moves.length||g.moves.length>1000)throw Error('Invalid record.');
  const replay=createReplay(g.startFen),plies=[],conflicts=new Set(g.clockConflictPlies??[]);
  for(let index=0;index<g.moves.length;index++){
    const before=replay.board.fen(),move=replay.play(g.moves[index]),clock=g.clockSeconds?.[index];
    plies.push({ply:index+1,turn:move.color,san:move.san,uci:toUci(move),before,after:replay.board.fen(),
      ...(typeof clock==='number'&&Number.isFinite(clock)&&clock>=0&&clock<=86400&&!conflicts.has(index+1)&&!g.timeControlConflict?{clockSeconds:clock}:{})});
  }
  if(replay.board.fen()!==g.endFen||!['1-0','0-1','1/2-1/2'].includes(g.result))throw Error('Invalid stored game.');
  const headers={...g.headers};
  if(g.timeControlConflict)delete headers.TimeControl;
  if(g.terminationConflict)delete headers.Termination;
  return {id:row.id,source:'pgn',sourceId:null,startFen:g.startFen,endFen:g.endFen,headers,result:g.result,complete:true,plies};
}

/** Trusted store passes only its authenticated account's already-normalized PGN
 * rows. Reconstruct legally before sending chess evidence to the career engine.
 * The player name selects matching PGN headers; it is never authentication. */
export function accountCareerReport(rows,preferences,request={}){
  const allowed=['player','limit','from','through','timeClasses','balanced'];
  if(!request||Object.getPrototypeOf(request)!==Object.prototype||Object.keys(request).some(k=>!allowed.includes(k)))
    return fail('Provide a bounded saved-game career selection.');
  const aliases=[...new Set([preferences.chessComUsername,preferences.lichessUsername].filter(Boolean))];
  const player=request.player??(aliases.length===1?aliases[0]:undefined);
  if(typeof player!=='string'||!playerKey(player)||player.length>160||/[\p{Cc}\p{Cf}]/u.test(player))
    return fail('Choose the exact player name in your saved PGN headers. It does not establish identity.');
  const limit=request.limit??100;
  if(!Number.isInteger(limit)||limit<1||limit>MAX_GAMES)return fail('Choose 1 to 200 saved games per report.');
  const date=d=>Number.isSafeInteger(d)&&d>=0&&d<=Date.UTC(9999,11,31);
  const {from,through,timeClasses}=request;
  if(from!==undefined&&!date(from)||through!==undefined&&!date(through)||from!==undefined&&through!==undefined&&from>through)
    return fail('Choose ordered UTC epoch-millisecond period bounds.');
  if(timeClasses!==undefined&&(!Array.isArray(timeClasses)||timeClasses.length<1||timeClasses.length>CAREER_TIME_CLASSES.length||
    new Set(timeClasses).size!==timeClasses.length||timeClasses.some(x=>!CAREER_TIME_CLASSES.includes(x))))
    return fail('Choose distinct supported time classes.');
  const balanced=request.balanced??false;
  if(typeof balanced!=='boolean'||balanced&&(!timeClasses||timeClasses.length<2||limit<timeClasses.length))
    return fail('A balanced sample needs at least two chosen time classes and enough games.');
  const who=playerKey(player);
  let headerMatches=0,eligible=0,undated=0,invalid=0;
  const candidates=[];
  for(const row of rows){
    const g=row.game;
    if((playerKey(g.headers?.White)===who)===(playerKey(g.headers?.Black)===who))continue;
    headerMatches++;
    const at=archivePlayedTime(g);
    if(at===null)undated++;
    if(from!==undefined&&(at===null||at<from)||through!==undefined&&(at===null||at>through))continue;
    const timeClass=careerTimeClass({...g,source:'pgn',headers:g.timeControlConflict?{...g.headers,TimeControl:undefined}:g.headers}).name;
    if(timeClasses&&!timeClasses.includes(timeClass))continue;
    eligible++;
    candidates.push({...row,at,timeClass});
  }
  const recent=(a,b)=>(b.at??-1)-(a.at??-1)||b.updatedMs-a.updatedMs||a.id.localeCompare(b.id);
  candidates.sort(recent);
  const selected=balanced?timeClasses.flatMap((kind,i)=>candidates.filter(row=>row.timeClass===kind)
    .slice(0,Math.floor(limit/timeClasses.length)+(i<limit%timeClasses.length?1:0))).sort(recent):candidates.slice(0,limit);
  const games=[];let plies=0,moveBudgetSkipped=0;
  for(const row of selected){
    if(!Array.isArray(row.game.moves)){invalid++;continue;}
    if(plies+row.game.moves.length>MAX_PLIES){moveBudgetSkipped++;continue;}
    try{const g=reconstruct(row);games.push(g);plies+=g.plies.length;}catch{invalid++;}
  }
  const report=buildCareerReport({games,player,from,through,timeClasses,maxReportBytes:70*1024});
  return {...report,savedCollection:{
    totalSaved:rows.length,headerMatches,eligibleWithinFilters:eligible,selectedGames:games.length,selectedPlies:plies,
    unknownDateMatches:undated,skippedStoredRecordIssues:invalid,skippedMoveBudget:moveBudgetSkipped,
    omittedBySampleLimit:eligible-selected.length,
    selection:balanced?'balanced time-class capped sample':'most recent known game dates, then undated saved games',
    provenance:'user-submitted legal PGNs in this authenticated account; no verified platform ownership',
    limits:'Up to 200 games and 40,000 half-moves per synchronous account report. Uncertain dates, metadata and clock observations are not platform-verified.',
  }};
}
