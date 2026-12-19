/** Exact statistics over the selected durable career rows; no engine is run
 * and no raw collection is loaded into JS. Chart lists are bounded, not the
 * underlying population. Only local/trusted SQLite callers use this module. */
import {flagSummary} from './career-coaching-evidence.mjs';
import {wilson95} from './evidence-model.mjs';
import {CAREER_TIME_CLASSES,CAREER_TROUBLE_RULE} from './career-clocks.mjs';
const validTime=x=>Number.isSafeInteger(x)&&x>=0&&x<=Date.UTC(9999,11,31);
const round=(n,p=1)=>Number.isFinite(n)?Math.round(n*10**p)/10**p:null;
const pct=(a,b)=>b?round(100*a/b):null;
const classes=new Set(CAREER_TIME_CLASSES);
const clean=s=>String(s??'').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').slice(0,160);
function rec(row={}){
  const games=Number(row.games??0),wins=Number(row.wins??0),draws=Number(row.draws??0),losses=games-wins-draws;
  const score=games?(wins+.5*draws)/games:null;
  const ci=wilson95(wins,games),d=games?Math.sqrt(Math.log(40)/(2*games)):null;
  return {games,wins,draws,losses,scorePercentage:pct(wins+.5*draws,games),winPercentage:pct(wins,games),
    scoreInterval95:games?[round(100*Math.max(0,score-d)),round(100*Math.min(1,score+d))]:null,winInterval95:ci?[round(100*ci.lower),round(100*ci.upper)]:null};
}
const GAME_AGG="count(*) games,coalesce(sum(outcome='win'),0) wins,coalesce(sum(outcome='draw'),0) draws";
const fields=new Set(['from','through','timeClasses','color','opening','rated','source','opponentRatingMin','opponentRatingMax','relativeOpponentRatingMin','relativeOpponentRatingMax','timeForfeitLoss']);
export function archiveGameFilter(job,filters={}){
  if(!filters||Object.getPrototypeOf(filters)!==Object.prototype||Object.keys(filters).some(k=>!fields.has(k)))throw new TypeError('Unknown career filter.');
  const clauses=['job=?'],params=[job];
  const add=(s,...p)=>{clauses.push(s);params.push(...p);};
  const {from,through,timeClasses,color,opening,rated,source,opponentRatingMin,opponentRatingMax,relativeOpponentRatingMin,relativeOpponentRatingMax,timeForfeitLoss}=filters;
  if(from!==undefined&&!validTime(from)||through!==undefined&&!validTime(through)||from!==undefined&&through!==undefined&&from>through)
    throw new TypeError('Use ordered UTC millisecond bounds.');
  if(from!==undefined)add('played_at>=?',from);if(through!==undefined)add('played_at<=?',through);
  if(timeClasses!==undefined){
    if(!Array.isArray(timeClasses)||!timeClasses.length||timeClasses.length>classes.size||new Set(timeClasses).size!==timeClasses.length||timeClasses.some(c=>!classes.has(c)))throw new TypeError('Unknown time classes.');
    add('time_class IN ('+timeClasses.map(()=>'?').join(',')+')',...timeClasses);
  }
  if(timeForfeitLoss!==undefined){if(timeForfeitLoss!==true)throw new TypeError('timeForfeitLoss must be literal true.');add('outcome=? AND flagged=?','loss',1);}
  if(color!==undefined){if(!['white','black'].includes(color))throw new TypeError('Choose white or black.');add('color=?',color);}
  if(opening!==undefined){if(typeof opening!=='string'||!opening.trim()||opening.length>160||/[\p{Cc}\p{Cf}]/u.test(opening))throw new TypeError('Use an ECO or exact opening name.');
    if(/^[a-e]\d{2}$/i.test(opening))add('eco=?',opening.toUpperCase());else add('opening_key=?',opening.trim().normalize('NFC').toLowerCase());}
  if(rated!==undefined){if(rated!==null&&typeof rated!=='boolean')throw new TypeError('Rated must be true, false or null.');rated===null?add('rated IS NULL'):add('rated=?',Number(rated));}
  if(source!==undefined){if(!['pgn','lichess','chess.com'].includes(source))throw new TypeError('Unknown source.');add('source=?',source);}
  for(const [v,column,op,relative] of [[opponentRatingMin,'opponent_rating','>=',false],[opponentRatingMax,'opponent_rating','<=',false],[relativeOpponentRatingMin,'relative_rating','>=',true],[relativeOpponentRatingMax,'relative_rating','<=',true]]){
    if(v!==undefined){if(!Number.isSafeInteger(v)||v<(relative?-10000:1)||v>10000)throw new TypeError('Rating filter out of range.');add(column+op+'?',v);}
  }
  if(opponentRatingMin!==undefined&&opponentRatingMax!==undefined&&opponentRatingMin>opponentRatingMax||
  relativeOpponentRatingMin!==undefined&&relativeOpponentRatingMax!==undefined&&relativeOpponentRatingMin>relativeOpponentRatingMax)throw new TypeError('Reversed rating bounds.');
  return {where:clauses.join(' AND '),params};
}
const engine=()=>({games:0,moves:0,comparableMoves:0,nonComparableMoves:0,expectedScoreComparableMoves:0,meanExpectedScoreLoss:null,
  largeLosses:0,largeLossPercentage:null,medianCpLoss:null,winningPositionGames:0,earlierDisadvantageGames:0,flaggedFinalPositionsMeasured:0,
  flaggedWithFinalPositionAdvantage:0,flaggedFinalPositionAdvantageRate:null,mateInOne:{games:0,handled:0,missed:0,handledPercentage:null},
  evidenceStatus:'not-measured',examples:[],tacticalExamples:[],measuredOutcomeExamples:[],method:'No engine search was performed for the archive statistics.'});
const MEDIAN_COLS=new Set(['elapsed','relative_budget','rating','relative_rating']);
function sqlMedian(db,base,col,count,args){
  if(!MEDIAN_COLS.has(col))throw new TypeError('Internal median column.');
  if(!count)return null;
  const first=Math.floor((count-1)/2),n=count%2?1:2;
  const row=db.prepare('SELECT avg(v) value FROM (SELECT '+col+' v '+base+' AND '+col+' IS NOT NULL ORDER BY '+col+' LIMIT ? OFFSET ?)').get(...args,n,first);
  return round(row.value,2);
}
function sqlSummary(db,where,args,{compact=false,complete}={}){
  const get=(sql,...extra)=>db.prepare(sql).get(...args,...extra),all=(sql,...extra)=>db.prepare(sql).all(...args,...extra);
  const base=' FROM career_archive_games WHERE '+where;
  const raw=get('SELECT '+GAME_AGG+',coalesce(sum(half_moves),0) half_moves,coalesce(sum(own_moves),0) moves,'+
    "coalesce(sum(outcome='loss' AND flagged=1),0) flagged, count(played_at) dated, min(played_at) first, max(played_at) last, "+
    'count(rating) rated_n,count(relative_rating) relative_n,count(forcing_moves) style_games,coalesce(sum(CASE WHEN forcing_moves IS NOT NULL THEN own_moves ELSE 0 END),0) style_moves,'+
    'coalesce(sum(forcing_moves),0) forcing_moves,coalesce(sum(opening_eligible),0) opening_eligible,coalesce(sum(opening_castled),0) opening_castled,coalesce(sum(endgame_reached),0) endgame_reached,'+
    'count(opening_key) opening_labeled,count(distinct opening_key) distinct_openings'+base);
  // Drive repeated clock aggregates from the selected games. SQLite may
  // otherwise scan every clock row for this archive for each rating pool,
  // even for narrow date or time-control filters. Keep the join and exact
  // medians unchanged; CROSS JOIN fixes only the loop order.
  const counts=rec(raw),clockBase=' FROM (SELECT job,gkey FROM career_archive_games WHERE '+where+') g CROSS JOIN career_archive_clocks c ON c.job=g.job AND c.gkey=g.gkey WHERE 1=1';
  const clockRaw=get('SELECT count(elapsed) moves,sum(elapsed) seconds,count(relative_budget) budget_n,count(remaining) remaining_n,coalesce(sum(trouble=1),0) trouble_n,'+
    'count(distinct CASE WHEN elapsed IS NOT NULL THEN c.gkey END) clock_games,count(distinct CASE WHEN remaining IS NOT NULL THEN c.gkey END) before_games,'+
    "count(distinct CASE WHEN trouble=1 THEN c.gkey END) trouble_games,coalesce(sum(reason='clock-adjustment'),0) adjusted,"+
    "coalesce(sum(reason='missing-or-impossible-clock'),0) impossible,coalesce(sum(reason='no-adjacent-same-color-clock'),0) gaps,count(*) accounted"+clockBase);
  const phases={};
  for(const phase of ['opening','middle','endgame']){
    const condition=clockBase+' AND phase=?',x=get('SELECT count(elapsed) n,sum(elapsed) seconds'+condition,phase);
    phases[phase]={moves:x.n,medianSeconds:sqlMedian(db,condition,'elapsed',x.n,[...args,phase]),estimatedSeconds:round(x.seconds,2)};
  }
  const tci=wilson95(clockRaw.trouble_games,clockRaw.before_games);
  const clock={games:clockRaw.clock_games,moves:clockRaw.moves,playerMoves:raw.moves,medianSeconds:sqlMedian(db,clockBase,'elapsed',clockRaw.moves,args),
    openingMedianSeconds:phases.opening.medianSeconds,middleMedianSeconds:phases.middle.medianSeconds,endgameMedianSeconds:phases.endgame.medianSeconds,phases,
    estimatedThinkingSeconds:round(clockRaw.seconds,2),medianBudgetPercent:round(sqlMedian(db,clockBase,'relative_budget',clockRaw.budget_n,args),3),budgetObservedMoves:clockRaw.budget_n,
    timeTroubleMoves:clockRaw.trouble_n,observedRemainingMoves:clockRaw.remaining_n,timeTroubleMovePercentage:pct(clockRaw.trouble_n,clockRaw.remaining_n),
    observedClockGames:clockRaw.before_games,timeTroubleGames:clockRaw.trouble_games,timeTroubleGamePercentage:pct(clockRaw.trouble_games,clockRaw.before_games),
    timeTroubleGameInterval95:tci?[round(tci.lower*100),round(tci.upper*100)]:null,flaggedLosses:raw.flagged,missingElapsedMoves:raw.moves-clockRaw.moves,
    longestObservedMoves:all('SELECT c.gkey gameId,ply,san,phase,elapsed,remaining remainingBefore,relative_budget budgetPercent'+clockBase+' AND elapsed IS NOT NULL ORDER BY elapsed DESC,c.gkey,ply LIMIT 3'),
    clockExclusions:{adjustedMoves:clockRaw.adjusted,missingOrImpossibleClockMoves:clockRaw.impossible,noAdjacentSameColorClockMoves:clockRaw.gaps,unsupportedControlMoves:raw.moves-clockRaw.accounted},
    method:'Adjacent same-color post-move clocks and Fischer increment; first/missing/adjusted values excluded.',
    timeTroubleRule:CAREER_TROUBLE_RULE};
  const colors=Object.fromEntries(['white','black'].map(c=>[c,rec(get('SELECT '+GAME_AGG+base+' AND color=?',c))]));
  const openings=all('SELECT opening_name name,eco,'+GAME_AGG+base+' AND opening_name IS NOT NULL GROUP BY opening_name,eco ORDER BY games DESC,name,eco LIMIT 12').map(x=>({name:x.name,eco:x.eco,...rec(x)}));
  const trendLimit=compact?12:24;
  // Only the chart list is windowed. Each monthly bucket is exact across all
  // imported games matching the caller's date/opening/color/etc filters.
  const trends=all("SELECT strftime('%Y-%m',played_at/1000,'unixepoch') month,"+GAME_AGG+base+' AND played_at IS NOT NULL GROUP BY month ORDER BY month DESC LIMIT ?',trendLimit)
    .reverse().map(x=>({month:x.month,...rec(x)}));
  let longestWin=0,longestLoss=0,win=0,loss=0,orderedGames=0;
  for(const row of db.prepare('SELECT outcome,played_at,count(*) OVER(PARTITION BY played_at) ties'+base+' ORDER BY played_at,gkey').iterate(...args)){
    if(row.played_at===null||row.ties>1){win=loss=0;continue;}orderedGames++;
    win=row.outcome==='win'?win+1:0;loss=row.outcome==='loss'?loss+1:0;
    longestWin=Math.max(longestWin,win);longestLoss=Math.max(longestLoss,loss);
  }
  const streaks={longestWin:orderedGames?longestWin:null,longestLoss:orderedGames?longestLoss:null,orderedGames,sampleOnly:!complete,
    limitation:'Observed selected dated games in order; same-timestamp games break streaks; filters define the sequence.'};
  const ratings=all('WITH ordered AS (SELECT played_at at,rating,row_number() OVER(ORDER BY played_at,gkey) rn,count(*) OVER() n'+base+
    ' AND played_at IS NOT NULL AND rating IS NOT NULL) SELECT at,rating FROM ordered WHERE rn=1 OR rn=n OR ((rn-1) % max(1,(n+38)/39))=0 ORDER BY rn');
  const ratingSummary=ratings.length?{first:ratings[0],latest:ratings.at(-1),median:sqlMedian(db,base,'rating',raw.rated_n,args),observations:get('SELECT count(*) n'+base+' AND rating IS NOT NULL AND played_at IS NOT NULL').n}:null;
  const notableWins=all("SELECT played_at at,gkey gameId,opponent_rating opponentRating,rating playerRating,relative_rating opponentMinusPlayer"+base+
    " AND outcome='win' AND relative_rating IS NOT NULL ORDER BY relative_rating DESC,gkey LIMIT 3");
  const familiarityRows=all('WITH prior AS (SELECT outcome,count(*) OVER(PARTITION BY source,time_class,rated,color,opening_key ORDER BY played_at RANGE BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) previously'+base+
    ' AND played_at IS NOT NULL AND opening_key IS NOT NULL) SELECT previously>=3 repeated,'+GAME_AGG+' FROM prior GROUP BY repeated');
  const familiarity={repeated:rec(familiarityRows.find(x=>x.repeated===1)),notYetRepeated:rec(familiarityRows.find(x=>x.repeated===0)),
    method:'Three prior earlier-dated games in the same source/time/rated pool, color and opening within the selected archive; equal timestamps excluded from prior count.'};
  const styleMeasurements={games:raw.style_games,playerMoves:raw.style_moves,forcingMoves:raw.forcing_moves,forcingMovePercentage:pct(raw.forcing_moves,raw.style_moves),
    openingEligibleGames:raw.opening_eligible,openingCastledGames:raw.opening_castled,openingCastlingPercentage:pct(raw.opening_castled,raw.opening_eligible),
    endgameGames:raw.endgame_reached,endgameGamePercentage:pct(raw.endgame_reached,raw.style_games),openingLabeledGames:raw.opening_labeled,distinctOpenings:raw.distinct_openings,
    meaning:'Observed captures/checks/mating moves, castling and low-material phase frequency; not a hidden psychological trait. Style coverage excludes any unmigrated records.'};
  return {...counts,moves:raw.moves,averageMoves:counts.games?round(raw.half_moves/2/counts.games):null,estimatedThinkingSeconds:clock.estimatedThinkingSeconds,
    clock,colors,openings,trends,streaks,ratings,ratingSummary,notableWins,familiarity,styleMeasurements,ratingMeaning:'Recorded source/header rating snapshots; exact pre/post-game basis is not independently established. Separate rating pools are not interchangeable.',
    medianRelativeOpponentRating:sqlMedian(db,base,'relative_rating',raw.relative_n,args),engine:{...engine(),flaggedLosses:raw.flagged,terminalFlagContext:flagSummary(raw.flagged)},datedGames:raw.dated,first:raw.first,last:raw.last};
}
/** A bounded output view; exact counts, medians and grouping use every
 * matching archived game/observed clock, never the first 100 or 400. */
export function buildArchiveCareerReport(db,job,player,filters,archiveCoverage){
  const {where,params}=archiveGameFilter(job,filters),complete=archiveCoverage.complete===true;
  const overall=sqlSummary(db,where,params,{complete});
  const pools=db.prepare('SELECT source,time_class timeClass,rated,count(*) n FROM career_archive_games WHERE '+where+' GROUP BY source,time_class,rated ORDER BY n DESC,source,timeClass,rated').all(...params)
    .map(p=>({source:p.source,timeClass:p.timeClass,rated:p.rated===null?null:!!p.rated,timeClassOrigin:p.source==='pgn'?'local-pgn-duration-bucket':'provider',
      ...sqlSummary(db,where+' AND source=? AND time_class=? AND rated IS ?', [...params,p.source,p.timeClass,p.rated],{compact:true,complete})}));
  for(const p of pools)if(p.rated===false){p.ratings=[];p.ratingSummary=null;}
  // Overall ratings could mix providers/pools; suppress against false strength comparisons.
  overall.ratings=[];overall.ratingSummary=null;
  const skillDimensions=[{id:'time-management',label:'Time management',status:overall.clock.observedClockGames?'observed':'insufficient-evidence',
    observations:overall.clock.observedClockGames,value:overall.clock.timeTroubleGamePercentage,unit:'% observed games reaching time trouble',interval95:overall.clock.timeTroubleGameInterval95,
    meaning:'Observed game clock pattern, not a latent skill rating.',limitations:'Incomplete clock evidence and relative time controls matter.'},
    ...[['tactical-awareness','Tactical awareness'],['calculation','Calculation'],['opening-knowledge','Opening knowledge'],['positional-understanding','Positional understanding'],
      ['defensive-awareness','Defensive awareness'],['endgame-technique','Endgame technique'],['decision-quality','Decision quality'],['advantage-conversion','Advantage conversion']].map(([id,label])=>({id,label,status:'insufficient-evidence',observations:0,value:null,unit:null,interval95:null,meaning:'Requires independent assessment or verified sampled engine evidence.'}))];
  const familiarityTotal=overall.familiarity.repeated.games+overall.familiarity.notYetRepeated.games;
  skillDimensions.push({id:'opening-familiarity',label:'Opening familiarity',status:familiarityTotal?'observed':'insufficient-evidence',observations:familiarityTotal,value:pct(overall.familiarity.repeated.games,familiarityTotal),
    unit:'% repeatedly encountered openings',interval95:null,meaning:'Three prior dated encounters within the same pool and color; not a mastery rating.'});
  const trainingPlan=[{title:'Target an independent assessment',reason:'Archive totals describe results and clock observations, but do not establish why games were lost or which weaknesses recur.',practice:'Play a meaningful game, review one decision from a completed game (using a bounded engine sample), then choose one answer-hidden practice position.'}];
  const wrapped={period:{from:filters?.from??overall.first,through:filters?.through??overall.last},...rec(overall),moves:overall.moves,averageMoves:overall.averageMoves,
    estimatedThinkingSeconds:overall.estimatedThinkingSeconds,openings:overall.openings,streaks:overall.streaks,color:overall.colors,trends:overall.trends,
    ratingSeries:pools.filter(x=>x.ratings.length).map(x=>({source:x.source,timeClass:x.timeClass,rated:x.rated,points:x.ratings})),
    engineHighlights:{winningPositionGames:0,earlierDisadvantageGames:0,flaggedFinalPositionsMeasured:0,flaggedWithFinalPositionAdvantage:0},sampleOnly:!complete};
  const report={schemaVersion:1,kind:'career-insights',player:{name:clean(player)},coverage:{inputGames:archiveCoverage.imported,eligibleGames:overall.games,
      skippedGames:archiveCoverage.imported-overall.games,clockGames:overall.clock.games,clockMoves:overall.clock.moves,engineGames:0,engineMoves:0,datedGames:overall.datedGames},
    archiveCoverage,filters:filters??{},overall,pools,rapidVsBlitz:[],skillDimensions,trainingPlan,trainingDrills:[],wrapped,
    limitations:[complete?'All eligible records received within this completed archive scan are included. Provider-unavailable, unsupported or rejected records are excluded.':'Synchronization is incomplete; totals reflect the committed archive so far.',
      'No engine analysis is performed automatically. Use a separate selected completed-game engine sample or independent assessment.',
      'Clock totals are estimated from adjacent post-move clocks only. Rating pools are separate. Streaks reset on ambiguous timestamps.',
      'Win and score intervals assume independent games; repeated play can violate this assumption. Opening and trend charts display bounded lists, not truncated game counts.']};
  // Defensive transport cap for unusually many source/time/rated pools. Keep all
  // pool counts and phase/time metrics; trim duplicated chart lists only.
  if(Buffer.byteLength(JSON.stringify(report))>85*1024){
    for(const p of pools){p.trends=p.trends.slice(-3);p.openings=p.openings.slice(0,3);p.ratings=p.ratings.length?[p.ratings[0],p.ratings.at(-1)]:[];p.notableWins=p.notableWins.slice(0,1);p.clock.longestObservedMoves=[];}
    wrapped.ratingSeries=pools.filter(p=>p.ratings.length).map(p=>({source:p.source,timeClass:p.timeClass,rated:p.rated,points:p.ratings}));
    report.coverage.detailTrimmed=true;
  }
  if(Buffer.byteLength(JSON.stringify(report))>85*1024){
    // A local archive may mix many providers, rating statuses and speeds.
    // Retain exact pool totals, clocks/rating summaries, style and familiarity
    // but avoid copying all explanatory charts across every small pool.
    for(const p of pools){
      p.trends=[];p.openings=p.openings.slice(0,1);p.ratings=p.ratings.length?[p.ratings[0],p.ratings.at(-1)]:[];p.notableWins=[];
      p.engine={games:0,moves:0,evidenceStatus:'not-measured'};
      delete p.clock.method;delete p.clock.timeTroubleRule;delete p.familiarity.method;delete p.styleMeasurements.meaning;
      delete p.streaks.limitation;delete p.ratingMeaning;
    }
    wrapped.ratingSeries=pools.filter(p=>p.ratings.length).map(p=>({source:p.source,timeClass:p.timeClass,rated:p.rated,points:p.ratings}));
    report.coverage.detailProfile='wide-pool-archive';report.coverage.detailTrimmed=true;
  }
  return report;
}
