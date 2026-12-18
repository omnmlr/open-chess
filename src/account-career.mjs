import {createReplay,toUci} from './rules.mjs';
import {archivePlayedTime} from './archive-index.mjs';
import {buildCareerReport} from './career.mjs';
import {careerTimeClass,careerTimeControl,careerTroubleSeconds,CAREER_TIME_CLASSES} from './career-clocks.mjs';
import {AccountError} from './account-auth.mjs';

const MAX_GAMES=200,MAX_PLIES=40_000;
const fail=message=>{throw new AccountError('invalid_input',message);};
const playerKey=p=>typeof p==='string'?p.trim().normalize('NFC').toLowerCase():'';
const rating=value=>typeof value==='string'&&/^\d{1,5}$/.test(value)&&+value>0&&+value<=10000?+value:null;
const round=x=>Math.round(x*100)/100;
const pct=(n,d)=>d?round(100*n/d):null;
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
const aggregate=()=>({games:0,wins:0,draws:0,losses:0,moves:0,halfMoves:0,clockMoves:0,clockGames:0,thinking:0,timeTroubleMoves:0,remainingObserved:0,flaggedLosses:0});
function record(acc,obs){
  acc.games++;acc[obs.outcome==='win'?'wins':obs.outcome==='draw'?'draws':'losses']++;
  acc.moves+=obs.moves;acc.halfMoves+=obs.halfMoves;acc.clockMoves+=obs.clock.moves;acc.clockGames+=Number(obs.clock.moves>0);acc.thinking+=obs.clock.thinking;
  acc.timeTroubleMoves+=obs.clock.trouble;acc.remainingObserved+=obs.clock.remaining;acc.flaggedLosses+=Number(obs.flaggedLoss);
}
function serialize(a){
  const {thinking,halfMoves,...counts}=a;
  return {...counts,scorePercentage:pct(a.wins+.5*a.draws,a.games),winPercentage:pct(a.wins,a.games),
    averageMoves:a.games?round(halfMoves/(2*a.games)):null,estimatedThinkingSeconds:a.clockMoves?round(thinking):null,
    timeTroubleMovePercentage:pct(a.timeTroubleMoves,a.remainingObserved)};
}
function exactCompactClock(g,turn){
  // Equivalent conservative elapsed/remaining arithmetic to careerClockRows,
  // without reconstructing every board just to measure all saved clocks.
  const tc=g.timeControlConflict?null:careerTimeControl(g.headers?.TimeControl);
  const out={moves:0,thinking:0,trouble:0,remaining:0};
  if(!tc)return out;
  let ownMoves=0,previous=null;
  const start=g.startFen.split(' ')[1],first=start===turn?0:1,conflicts=new Set(g.clockConflictPlies??[]);
  for(let i=first;i<g.moves.length;i+=2){
    ownMoves++;
    const current=g.clockSeconds?.[i],possible=!conflicts.has(i+1)&&typeof current==='number'&&Number.isFinite(current)&&current>=0&&current<=tc.base+tc.increment*ownMoves+1;
    const raw=possible&&previous!==null?previous+tc.increment-current:null;
    const elapsed=raw!==null&&raw>=-1&&raw<=previous+1?Math.max(0,raw):null;
    const adjusted=raw!==null&&elapsed===null;
    if(previous!==null&&!adjusted){out.remaining++;if(previous<=careerTroubleSeconds(tc))out.trouble++;}
    if(elapsed!==null){out.moves++;out.thinking+=elapsed;}
    previous=possible?current:null;
  }
  return out;
}
const byGroup=(map,key,obs)=>{if(!map.has(key))map.set(key,aggregate());record(map.get(key),obs);};
const recent=(a,b)=>(b.at??-1)-(a.at??-1)||b.updatedMs-a.updatedMs||a.id.localeCompare(b.id);
function pushSample(sample,row,capacity){
  if(!capacity)return;
  if(sample.length===capacity&&recent(row,sample.at(-1))>=0)return;
  let l=0,r=sample.length;
  while(l<r){const m=(l+r)>>>1;if(recent(row,sample[m])<0)r=m;else l=m+1;}
  sample.splice(l,0,row);if(sample.length>capacity)sample.pop();
}
function checkText(v,max){return typeof v==='string'&&v.trim()&&v.length<=max&&!/[\p{Cc}\p{Cf}]/u.test(v);}
function flaggedLoss(g,outcome){
  if(outcome!=='loss'||g.terminationConflict)return false;
  const note=playerKey(g.headers?.Termination),winner=g.result==='1-0'?g.headers?.White:g.headers?.Black;
  return /^(?:time forfeit|time forfeiture)$/.test(note)||!!winner&&note===playerKey(winner+' won on time');
}

/** The account store supplies a tenant-scoped iterable of already legally
 * normalized compact games. Count the whole selected history in one pass; use
 * a separately labelled, bounded position-detail sample for richer chess
 * evidence. No full-history replay or engine invocation to compute basics. */
export function accountCareerReport(rows,preferences,request={},{details=true}={}){
  const allowed=['player','limit','from','through','timeClasses','balanced','color','opening','opponentRatingMin','opponentRatingMax','relativeRatingMin','relativeRatingMax'];
  if(!request||Object.getPrototypeOf(request)!==Object.prototype||Object.keys(request).some(k=>!allowed.includes(k)))
    return fail('Provide a valid saved-game career selection.');
  const aliases=[...new Set([preferences.chessComUsername,preferences.lichessUsername].filter(Boolean))];
  const player=request.player??(aliases.length===1?aliases[0]:undefined);
  if(!checkText(player,160))return fail('Choose the exact player name in your saved PGN headers. It does not establish identity.');
  const limit=request.limit??100;
  if(!Number.isInteger(limit)||limit<1||limit>MAX_GAMES)return fail('Choose 1 to 200 games for the detailed sample. Full history totals are always included.');
  const date=d=>Number.isSafeInteger(d)&&d>=0&&d<=Date.UTC(9999,11,31);
  const {from,through,timeClasses,color,opening,opponentRatingMin:opMin,opponentRatingMax:opMax,relativeRatingMin:relMin,relativeRatingMax:relMax}=request;
  if(from!==undefined&&!date(from)||through!==undefined&&!date(through)||from!==undefined&&through!==undefined&&from>through)
    return fail('Choose ordered UTC epoch-millisecond period bounds.');
  if(timeClasses!==undefined&&(!Array.isArray(timeClasses)||timeClasses.length<1||timeClasses.length>CAREER_TIME_CLASSES.length||
    new Set(timeClasses).size!==timeClasses.length||timeClasses.some(x=>!CAREER_TIME_CLASSES.includes(x))))
    return fail('Choose distinct supported time classes.');
  if(color!==undefined&&!['white','black'].includes(color)||opening!==undefined&&!checkText(opening,160))
    return fail('Choose a supported color and reported opening name or ECO code.');
  const validBound=(v,min,max)=>v===undefined||Number.isInteger(v)&&v>=min&&v<=max;
  if(!validBound(opMin,1,10000)||!validBound(opMax,1,10000)||!validBound(relMin,-10000,10000)||!validBound(relMax,-10000,10000)||
    opMin!==undefined&&opMax!==undefined&&opMin>opMax||relMin!==undefined&&relMax!==undefined&&relMin>relMax)
    return fail('Choose ordered opponent rating bounds.');
  const balanced=request.balanced??false;
  if(typeof balanced!=='boolean'||balanced&&(!timeClasses||timeClasses.length<2||limit<timeClasses.length))
    return fail('A balanced sample needs at least two chosen time classes and enough games.');
  const who=playerKey(player),openingKey=playerKey(opening),totals=aggregate(),colors=new Map(),pools=new Map(),openings=new Map(),months=new Map();
  const samples=new Map(),global=[];
  let totalSaved=0,headerMatches=0,eligible=0,undated=0,invalid=0,firstDate=null,lastDate=null,unlabelledOpening=0,unknownRating=0;
  const firstRating=new Map(),lastRating=new Map(),ratingObservations=new Map(),ratingMonths=new Map(),orderedResults=[];
  for(const row of rows){
    totalSaved++;
    const g=row.game,w=playerKey(g.headers?.White)===who,b=playerKey(g.headers?.Black)===who;
    if(w===b)continue;
    headerMatches++;
    const at=archivePlayedTime(g);
    if(at===null)undated++;
    if(from!==undefined&&(at===null||at<from)||through!==undefined&&(at===null||at>through))continue;
    const timeClass=careerTimeClass({...g,source:'pgn',headers:g.timeControlConflict?{...g.headers,TimeControl:undefined}:g.headers}).name;
    if(timeClasses&&!timeClasses.includes(timeClass))continue;
    const side=w?'white':'black',turn=w?'w':'b';
    if(color!==undefined&&side!==color)continue;
    const h=g.headers??{},label=h.Opening||h.ECO;
    if(openingKey&&!playerKey(h.Opening).includes(openingKey)&&!playerKey(h.ECO).includes(openingKey))continue;
    const own=rating(w?h.WhiteElo:h.BlackElo),op=rating(w?h.BlackElo:h.WhiteElo),rel=own!==null&&op!==null?op-own:null;
    if(opMin!==undefined&&(op===null||op<opMin)||opMax!==undefined&&(op===null||op>opMax)||
      relMin!==undefined&&(rel===null||rel<relMin)||relMax!==undefined&&(rel===null||rel>relMax))continue;
    if(!Array.isArray(g.moves)||!g.moves.length||g.moves.length>1000||
      typeof g.startFen!=='string'||!['w','b'].includes(g.startFen.split(' ')[1])||!['1-0','0-1','1/2-1/2'].includes(g.result)){invalid++;continue;}
    eligible++;
    const outcome=g.result==='1/2-1/2'?'draw':w&&g.result==='1-0'||b&&g.result==='0-1'?'win':'loss';
    const halfMoves=g.moves.length,moves=g.startFen.split(' ')[1]===turn?Math.ceil(halfMoves/2):Math.floor(halfMoves/2);
    const obs={outcome,moves,halfMoves,clock:exactCompactClock(g,turn),flaggedLoss:flaggedLoss(g,outcome)};
    record(totals,obs);byGroup(colors,side,obs);byGroup(pools,timeClass,obs);
    if(label)byGroup(openings,label.slice(0,160),obs);else unlabelledOpening++;
    if(op===null||own===null)unknownRating++;
    if(at!==null){
      firstDate=firstDate===null?at:Math.min(firstDate,at);lastDate=lastDate===null?at:Math.max(lastDate,at);
      const month=new Date(at).toISOString().slice(0,7);
      byGroup(months,month,obs);orderedResults.push({at,outcome});

      if(own!==null){
        ratingObservations.set(timeClass,(ratingObservations.get(timeClass)??0)+1);
        const point={at,rating:own,id:row.id};
        if(!ratingMonths.has(timeClass))ratingMonths.set(timeClass,new Map());
        const monthly=ratingMonths.get(timeClass),latest=monthly.get(month);
        if(!latest||at>latest.at||at===latest.at&&row.id>latest.id)monthly.set(month,point);
        if(!firstRating.has(timeClass)||point.at<firstRating.get(timeClass).at||point.at===firstRating.get(timeClass).at&&point.id<firstRating.get(timeClass).id)firstRating.set(timeClass,point);
        if(!lastRating.has(timeClass)||point.at>lastRating.get(timeClass).at||point.at===lastRating.get(timeClass).at&&point.id>lastRating.get(timeClass).id)lastRating.set(timeClass,point);
      }
    }
    if(!details)continue;
    const candidate={...row,at,timeClass};
    if(balanced){
      if(!samples.has(timeClass))samples.set(timeClass,[]);
      const i=timeClasses.indexOf(timeClass),cap=Math.floor(limit/timeClasses.length)+(i<limit%timeClasses.length?1:0);
      pushSample(samples.get(timeClass),candidate,cap);
    }else pushSample(global,candidate,limit);
  }
  const selected=balanced?[...samples.values()].flat().sort(recent):global;
  const games=[];let plies=0,moveBudgetSkipped=0;
  for(const row of selected){
    if(plies+row.game.moves.length>MAX_PLIES){moveBudgetSkipped++;continue;}
    try{const g=reconstruct(row);games.push(g);plies+=g.plies.length;}catch{invalid++;}
  }
  const report=details?buildCareerReport({games,player,from,through,timeClasses,maxReportBytes:70*1024}):null;
  const topOpenings=[...openings].sort((a,b)=>b[1].games-a[1].games||a[0].localeCompare(b[0])).slice(0,12).map(([name,a])=>({name,...serialize(a)}));
  const trends=[...months].sort(([a],[b])=>a.localeCompare(b)).slice(-24).map(([month,a])=>({month,...serialize(a)}));
  let win=0,loss=0,longestWin=0,longestLoss=0,orderedGames=0;
  orderedResults.sort((a,b)=>a.at-b.at);
  for(let i=0;i<orderedResults.length;){
    let j=i+1;while(j<orderedResults.length&&orderedResults[j].at===orderedResults[i].at)j++;
    if(j-i!==1){win=loss=0;i=j;continue;}
    const outcome=orderedResults[i].outcome;orderedGames++;
    win=outcome==='win'?win+1:0;loss=outcome==='loss'?loss+1:0;
    longestWin=Math.max(longestWin,win);longestLoss=Math.max(longestLoss,loss);i=j;
  }
  // Without dates an omitted game could split any apparent sequence.
  const reliableOrder=orderedResults.length===eligible;
  const streaks={longestWin:reliableOrder&&orderedGames?longestWin:null,longestLoss:reliableOrder&&orderedGames?longestLoss:null,
    orderedGames,sampleOnly:false,limitation:reliableOrder?'Tied timestamps reset the sequence; observed streaks can be lower than actual streaks.':'Undated matching games prevent a defensible full-history streak.'};
  const ratingSeries=kind=>{
    const points=[...(ratingMonths.get(kind)?.values()??[])].sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
    const selected=points.length<=40?points:Array.from({length:40},(_,i)=>points[Math.round(i*(points.length-1)/39)]);
    return selected.map(({at,rating})=>({at,rating}));
  };
  const ratingSummary=kind=>{
    const first=firstRating.get(kind),last=lastRating.get(kind);
    return first?{first:{at:first.at,rating:first.rating},latest:{at:last.at,rating:last.rating},observations:ratingObservations.get(kind),meaning:'Recorded PGN header ratings; snapshot basis and provider-pool ratings are not independently established. Latest of tied timestamps is deterministically selected, order not established.'}:null;
  };
  const fullArchive={
    kind:'saved-career-full',scope:'all locally saved completed game records matching selection',sampleOnly:false,
    player:player.trim(),filters:{from:from??null,through:through??null,timeClasses:timeClasses??null,color:color??null,opening:opening??null,opponentRatingMin:opMin??null,opponentRatingMax:opMax??null,relativeRatingMin:relMin??null,relativeRatingMax:relMax??null},
    period:{from:firstDate,through:lastDate},overall:serialize(totals),
    pools:[...pools].map(([timeClass,a])=>({timeClass,...serialize(a),ratingSummary:ratingSummary(timeClass),ratings:ratingSeries(timeClass),rated:null,source:'pgn'})).sort((a,b)=>b.games-a.games||a.timeClass.localeCompare(b.timeClass)),
    colors:Object.fromEntries(['white','black'].map(k=>[k,serialize(colors.get(k)??aggregate())])),
    openings:topOpenings,openingGroups:openings.size,unlabelledOpeningGames:unlabelledOpening,
    trends,datedMonths:months.size,unknownRatingGames:unknownRating,streaks,
    provenance:'All saved matching compact PGN records, legally replayed at import. Metadata, game completion and aliases client-reported.',
    limitations:['All saved games does not establish all games ever played. Clock totals omit first moves, gaps, conflicting observations and unsupported controls. Opening groups use reported headers only. Rating pools are local duration buckets. Top openings and monthly chart samples are presentation limits, not analysis limits. Detailed evidence below remains a bounded position sample; no engine-derived measures are claimed for unsampled games.'],
  };
  if(!details)return fullArchive;
  return {...report,fullArchive,savedCollection:{
    totalSaved,headerMatches,eligibleWithinFilters:eligible,selectedGames:games.length,selectedPlies:plies,
    unknownDateMatches:undated,skippedStoredRecordIssues:invalid,skippedMoveBudget:moveBudgetSkipped,
    omittedBySampleLimit:eligible-selected.length,
    selection:balanced?'balanced time-class capped detail sample':'most recent known game dates, then undated saved games, for detail',
    provenance:'user-submitted legal PGNs in this authenticated account; no verified platform ownership',
    limits:'Full archive totals cover all matching saved records. Detailed replay is limited per request to 200 games and 40,000 half-moves. Uncertain dates, metadata and clock observations are not platform-verified.',
  }};
}
