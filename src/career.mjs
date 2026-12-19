import {archivePlayedTime} from './archive-index.mjs';
import {filteredGames} from './store.mjs';
import {wilson95} from './evidence-model.mjs';
import {CAREER_HISTORY_LIMITS,careerGameKey,selectCareerGames} from './career-history.mjs';
import {careerClockRows,careerTimeClass,careerPhase,CAREER_TIME_CLASSES,CAREER_TROUBLE_RULE} from './career-clocks.mjs';
import {extractCareerDrills,readCareerEngineEvidence} from './career-engine.mjs';
import {lichessPositionUrl} from './premium-game-review.mjs';
import {terminalFlagBand,flagSummary,longThinkContext,practicalDeterioration} from './career-coaching-evidence.mjs';
import {reviewPoints} from './career-review-points.mjs';
import {identifyOpening} from './openings.mjs';

const CLASSES=new Set(CAREER_TIME_CLASSES);
const DAY=86_400_000;
const round=(x,p=1)=>Number.isFinite(x)?Math.round(x*10**p)/10**p:null;
const mean=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
const pct=(n,d)=>d?round(100*n/d):null;
const validNumber=x=>typeof x==='number'&&Number.isFinite(x);
const clean=(s,max=160)=>typeof s==='string'?s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').trim().slice(0,max):'';
const identity=s=>typeof s==='string'?s.trim().normalize('NFC').toLowerCase():'';
const rating=v=>typeof v==='string'&&/^\d{1,5}$/.test(v)&&Number(v)>=1&&Number(v)<=10000?Number(v):null;
function median(xs){const t=xs.filter(validNumber).sort((a,b)=>a-b);return t.length?round((t[(t.length-1)>>1]+t[t.length>>1])/2,2):null;}
function interval95(n,d){const ci=wilson95(n,d);return ci?[round(100*ci.lower),round(100*ci.upper)]:null;}
function scoreInterval(stats){
  if(!stats.games)return null;
  // Scores are [0,.5,1], not Bernoulli wins: conservative Hoeffding bound,
  // not a fictitious binomial interval with fractional successes.
  const p=(stats.wins+0.5*stats.draws)/stats.games;
  const delta=Math.sqrt(Math.log(40)/(2*stats.games));
  return [round(100*Math.max(0,p-delta)),round(100*Math.min(1,p+delta))];
}
function records(rows){
  const n=rows.length,w=rows.filter(x=>x.outcome==='win').length,d=rows.filter(x=>x.outcome==='draw').length;
  return {games:n,wins:w,draws:d,losses:n-w-d,scorePercentage:pct(w+0.5*d,n),winPercentage:pct(w,n),
    scoreInterval95:scoreInterval({games:n,wins:w,draws:d}),winInterval95:interval95(w,n)};
}
const score=x=>x.outcome==='win'?1:x.outcome==='draw'?0.5:0;
const poolKey=x=>JSON.stringify([x.source,x.timeClass,x.rated]);
function opening(g){
  let name=clean(g.headers?.Opening),eco=/^[A-E]\d{2}$/i.test(g.headers?.ECO??'')?g.headers.ECO.toUpperCase():null;
  if(!name){
    // Chess.com commonly supplies ECO but no human-readable Opening tag.
    // Identify a locally packaged legal named line without following ECOUrl.
    try{
      const named=identifyOpening({fen:g.startFen,moves:g.plies.slice(0,30).map(x=>x.uci)}).latest;
      const matched=named&&(eco?[named.primary,...named.aliases].find(x=>x.eco===eco):named.primary);
      if(matched){name=clean(matched.name);eco=matched.eco;}
    }catch{/* Opening names are optional; retain ECO or abstain. */}
  }
  return name||eco?{name:name||eco,eco,key:JSON.stringify([eco,name||eco])}:null;
}
function termination(g){
  const text=clean(g.headers?.Termination,180).toLowerCase();
  // Lichess uses Time forfeit. Chess.com may use '<username> won on time'.
  // Do not infer a flag just because the final clock value is small.
  if(/^(?:time forfeit|time forfeiture)$/.test(text))return 'time-forfeit';
  const winner=g.result==='1-0'?g.headers?.White:g.result==='0-1'?g.headers?.Black:null;
  return winner&&identity(text)===identity(clean(winner)+' won on time')?'time-forfeit':null;
}
function ordered(a,b){return (a.at??Number.MAX_SAFE_INTEGER)-(b.at??Number.MAX_SAFE_INTEGER)||a.id.localeCompare(b.id);}
function samplePoints(rows,limit=40){
  if(rows.length<=limit)return rows;
  return Array.from({length:limit},(_,i)=>rows[Math.round(i*(rows.length-1)/(limit-1))]);
}
function openings(rows){
  const groups=new Map();
  for(const x of rows){if(!x.opening)continue;const {key,name,eco}=x.opening;if(!groups.has(key))groups.set(key,{name,eco,rows:[]});groups.get(key).rows.push(x);}
  return [...groups.values()].map(({name,eco,rows})=>({name,eco,...records(rows)})).sort((a,b)=>b.games-a.games||a.name.localeCompare(b.name)).slice(0,12);
}
function clockSummary(rows){
  const clocks=rows.flatMap(x=>x.clocks),elapsed=clocks.filter(r=>validNumber(r.elapsed)),before=clocks.filter(r=>validNumber(r.remainingBefore));
  const trouble=before.filter(r=>r.inTrouble),games=rows.filter(x=>x.clocks.some(r=>validNumber(r.elapsed))).length;
  const observedClockGames=rows.filter(x=>x.clocks.some(r=>validNumber(r.remainingBefore))).length;
  const troubleGames=rows.filter(x=>x.clocks.some(r=>r.inTrouble===true)).length;
  const phases={};
  for(const phase of ['opening','middle','endgame']){
    const phaseRows=elapsed.filter(r=>r.phase===phase);
    phases[phase]={moves:phaseRows.length,medianSeconds:median(phaseRows.map(x=>x.elapsed)),
      estimatedSeconds:phaseRows.length?round(phaseRows.reduce((s,x)=>s+x.elapsed,0),2):null};
  }
  return {games,moves:elapsed.length,playerMoves:rows.reduce((n,x)=>n+x.moves,0),medianSeconds:median(elapsed.map(r=>r.elapsed)),
    openingMedianSeconds:phases.opening.medianSeconds,middleMedianSeconds:phases.middle.medianSeconds,endgameMedianSeconds:phases.endgame.medianSeconds,
    phases,estimatedThinkingSeconds:elapsed.length?round(elapsed.reduce((s,x)=>s+x.elapsed,0),2):null,
    medianBudgetPercent:elapsed.length?round(median(elapsed.map(r=>r.relativeBudget*100)),3):null,budgetObservedMoves:elapsed.length,
    timeTroubleMoves:trouble.length,observedRemainingMoves:before.length,timeTroubleMovePercentage:pct(trouble.length,before.length),
    observedClockGames,timeTroubleGames:troubleGames,timeTroubleGamePercentage:pct(troubleGames,observedClockGames),
    timeTroubleGameInterval95:interval95(troubleGames,observedClockGames),
    flaggedLosses:rows.filter(x=>x.outcome==='loss'&&x.termination==='time-forfeit').length,
    missingElapsedMoves:rows.reduce((n,x)=>n+x.moves,0)-elapsed.length,
    longestObservedMoves:rows.flatMap(x=>x.clocks.filter(c=>validNumber(c.elapsed)).map(c=>({gameId:x.id,ply:c.ply,san:c.san,phase:c.phase,elapsed:round(c.elapsed,2),remainingBefore:c.remainingBefore,budgetPercent:round(c.relativeBudget*100,2)}))).sort((a,b)=>b.elapsed-a.elapsed).slice(0,3),
    clockExclusions:{adjustedMoves:clocks.filter(r=>r.reason==='clock-adjustment').length,missingOrImpossibleClockMoves:clocks.filter(r=>r.reason==='missing-or-impossible-clock').length,noAdjacentSameColorClockMoves:clocks.filter(r=>r.reason==='no-adjacent-same-color-clock').length,unsupportedControlMoves:rows.reduce((n,x)=>n+(x.clocks.length?0:x.moves),0)},
    method:'adjacent same-color post-move clocks + Fischer increment; first move and missing/adjusted clocks excluded',
    timeTroubleRule:CAREER_TROUBLE_RULE};
}
function streaks(rows){
  let longestWin=0,longestLoss=0,win=0,loss=0;
  // Unordered same-timestamp games cannot safely establish sequence.
  const timestamps=new Map();for(const x of rows)if(x.at!==null)timestamps.set(x.at,(timestamps.get(x.at)??0)+1);
  let orderedGames=0;
  for(const x of [...rows].sort(ordered)){
    if(x.at===null||timestamps.get(x.at)>1){win=loss=0;continue;}
    orderedGames++;
    win=x.outcome==='win'?win+1:0;loss=x.outcome==='loss'?loss+1:0;
    longestWin=Math.max(longestWin,win);longestLoss=Math.max(longestLoss,loss);
  }
  return {longestWin:orderedGames?longestWin:null,longestLoss:orderedGames?longestLoss:null,orderedGames,
    sampleOnly:true,limitation:'Sample order only; omitted/tied/undated games can break real career streaks.'};
}
function trends(rows){
  const groups=new Map();
  for(const x of rows){if(x.at===null)continue;const month=new Date(x.at).toISOString().slice(0,7);if(!groups.has(month))groups.set(month,[]);groups.get(month).push(x);}
  return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).slice(-24).map(([month,x])=>({month,...records(x)}));
}
function ratingSeries(rows){return samplePoints(rows.filter(x=>x.at!==null&&x.rating!==null).sort(ordered).map(x=>({at:x.at,rating:x.rating})));}
// Relative pregame rating model for one source/time/rated pool. This is
// logistic expected score, not an official platform probability, and draws
// count as half points. No cross-pool rating conversion.
function ratingBaseline(rows){
  const selected=rows.filter(x=>x.rated===true&&x.source!=='pgn'&&x.relativeRating!==null);
  if(!selected.length)return null;
  const observations=selected.map(x=>({actual:score(x),expected:1/(1+10**(x.relativeRating/400))}));
  const actual=mean(observations.map(x=>x.actual)),expected=mean(observations.map(x=>x.expected));
  return {games:observations.length,observedScorePercentage:round(actual*100),expectedScorePercentage:round(expected*100),
    differencePoints:round((actual-expected)*100),meanSquaredScoreError:round(mean(observations.map(x=>(x.actual-x.expected)**2)),6),
    method:'Logistic 400-point opponent-relative expected-score baseline within this rated provider pool; not an official probability or calibrated ability estimate.'};
}
function summary(rows){
  const c=clockSummary(rows);
  return {...records(rows),averageMoves:round(mean(rows.map(x=>x.halfMoves/2))),moves:rows.reduce((s,x)=>s+x.moves,0),
    estimatedThinkingSeconds:c.estimatedThinkingSeconds,clock:c,
    colors:{white:records(rows.filter(x=>x.color==='white')),black:records(rows.filter(x=>x.color==='black'))},
    openings:openings(rows),trends:trends(rows),streaks:streaks(rows)};
}
function familiarity(rows){
  const played=new Map(),groups=new Map();for(const x of rows){if(x.at===null||!x.opening)continue;if(!groups.has(x.at))groups.set(x.at,[]);groups.get(x.at).push(x);}
  const familiar=[],unfamiliar=[];
  for(const [,group] of [...groups].sort(([a],[b])=>a-b)){
    for(const row of group){const key=JSON.stringify([row.color,row.opening.key]);const prior=played.get(key)??0;(prior>=3?familiar:unfamiliar).push(row);}
    for(const row of group){const key=JSON.stringify([row.color,row.opening.key]);played.set(key,(played.get(key)??0)+1);}
  }
  return {repeated:records(familiar),notYetRepeated:records(unfamiliar),method:'At least three prior dated same-color games with this reported opening within this sample/pool; no lookahead. Not proof of actual opening knowledge.'};
}
function engineStats(rows, evidence,includeReviewLines=false){
  const all=rows.flatMap(x=>(evidence.get(x.id)??[]).map(m=>({row:x,m})));
  const comparable=all.filter(x=>validNumber(x.m.cpLoss)),large=comparable.filter(x=>x.m.cpLoss>=100);
  const pressure=(x)=>x.row.clocks.find(r=>r.ply===x.m.ply)?.inTrouble??null;
  const byClock=(v)=>{const x=comparable.filter(r=>pressure(r)===v),bad=x.filter(r=>r.m.cpLoss>=100);return {games:new Set(x.map(r=>r.row.id)).size,moves:x.length,largeLosses:bad.length,largeLossPercentage:pct(bad.length,x.length),medianCpLoss:median(x.map(y=>y.m.cpLoss))};};
  const byPhase={};for(const name of ['opening','middle','endgame']){const x=comparable.filter(r=>r.m.phase===name);byPhase[name]={moves:x.length,largeLosses:x.filter(r=>r.m.cpLoss>=100).length,medianCpLoss:median(x.map(r=>r.m.cpLoss))};}
  // First qualifying exact winning (+200cp) observation per game, never count
  // the same game repeatedly; incomplete sampling is explicitly acknowledged.
  const winning=new Map(),disadvantage=new Map(),defensive=new Map(),mateMisses=new Map(),mateInOne=new Map();
  const favorable=m=>(m.bestCp!==null&&m.bestCp>=200)||(m.bestMate!==null&&m.bestMate>0);
  const unfavorable=m=>(m.bestCp!==null&&m.bestCp<=-200)||(m.bestMate!==null&&m.bestMate<0);
  for(const x of all){
    if(!x.m.finalPosition&&favorable(x.m)&&!winning.has(x.row.id))winning.set(x.row.id,x);
    if(!x.m.finalPosition&&unfavorable(x.m)&&!disadvantage.has(x.row.id))disadvantage.set(x.row.id,x);
    if(!x.m.finalPosition&&x.m.bestCp!==null&&x.m.bestCp<0&&x.m.bestCp>=-150&&!defensive.has(x.row.id))defensive.set(x.row.id,x.row);
    if(x.m.missedMate&&!mateMisses.has(x.row.id))mateMisses.set(x.row.id,x.row);
    if(x.m.mateInOneOpportunity&&!mateInOne.has(x.row.id))mateInOne.set(x.row.id,x);
  }
  const timeForfeitWithAdvantage=[...winning.values()].filter(x=>x.row.outcome==='loss'&&x.row.termination==='time-forfeit');
  const flaggedLosses=rows.filter(x=>x.outcome==='loss'&&x.termination==='time-forfeit');
  const finalFlagLossesMeasured=flaggedLosses.filter(x=>(evidence.get(x.id)??[]).some(m=>m.finalPosition===true));
  // Only claim last-position favorability when the engine receipt actually
  // evaluated the final position for the player that lost on time.
  const finalFavourableFlagLosses=finalFlagLossesMeasured.filter(x=>(evidence.get(x.id)??[]).some(m=>m.finalPosition===true&&favorable(m)));
  const terminalCounts={alreadyLosing:0,competitive:0,favorable:0};
  const terminalExamples=[];
  for(const row of finalFlagLossesMeasured){
    const m=evidence.get(row.id).find(x=>x.finalPosition);
    const band=terminalFlagBand(m.bestCp,m.bestMate);
    if(band!=='uncertain')terminalCounts[band]++;
    terminalExamples.push({gameId:row.id,ply:m.ply,positionFen:m.fen,band,exactPositionLichessUrl:m.fen?lichessPositionUrl(m.fen):null,rootEstimate:{cp:m.bestCp,mate:m.bestMate,perspective:'player'},kind:'recorded-final-board'});
  }
  const longThinkExamples=all.filter(x=>!x.m.finalPosition).map(x=>({...x,clock:x.row.clocks.find(r=>r.ply===x.m.ply)})).filter(x=>validNumber(x.clock?.elapsed)).sort((a,b)=>b.clock.elapsed-a.clock.elapsed).slice(0,3).map(({row,m,clock})=>({gameId:row.id,ply:m.ply,positionFen:m.fen,exactPositionLichessUrl:lichessPositionUrl(m.fen),played:m.playedSan,elapsedSeconds:clock.elapsed,remainingBefore:clock.remainingBefore,rootEstimate:{cp:m.bestCp,mate:m.bestMate,perspective:'player'},playedEstimate:{cp:m.playedCp,mate:m.playedMate,perspective:'player'},context:longThinkContext({...m,playedUci:m.playedUci})}));
  const decisionRows=all.filter(x=>validNumber(x.m.legalMoves)&&!x.m.finalPosition),complexity=(v)=>{
    const y=decisionRows.filter(x=>(x.m.legalMoves>=30)===v).map(x=>x.row.clocks.find(r=>r.ply===x.m.ply)?.elapsed).filter(validNumber);
    return {moves:y.length,medianSeconds:median(y)};
  };
  const immediate=[...mateInOne.values()],handled=immediate.filter(x=>x.m.mateInOneHandled).length;
  const decisions=all.filter(x=>!x.m.finalPosition),expected=decisions.filter(x=>validNumber(x.m.expectedScoreLoss));
  const boundOnly=decisions.filter(x=>x.m.boundOnlyComparison!==null&&x.m.boundOnlyComparison!==undefined);
  const boundedComparisonExamples=boundOnly.filter(x=>x.m.boundOnlyComparison.lossAtLeastCp>=100).sort((a,b)=>b.m.boundOnlyComparison.lossAtLeastCp-a.m.boundOnlyComparison.lossAtLeastCp).slice(0,2).map(({row,m})=>({gameId:row.id,ply:m.ply,positionFen:m.fen,exactPositionLichessUrl:lichessPositionUrl(m.fen),played:m.playedSan,evidence:m.boundOnlyComparison,meaning:'One-sided bounded search comparison only; no exact CP loss, WDL or proven optimality. Investigate a compatible deeper search before diagnosing.'}));
  const deteriorated=x=>practicalDeterioration(x.m);
  const decisionGames=new Set(decisions.filter(({m})=>
    (validNumber(m.bestCp)||validNumber(m.bestMate))&&(validNumber(m.playedCp)||validNumber(m.playedMate))).map(x=>x.row.id)).size;
  return {decisionGames,gamesWithPracticalLoss:new Set(decisions.filter(deteriorated).map(x=>x.row.id)).size,gamesWithFavorableDeterioration:new Set(decisions.filter(x=>terminalFlagBand(x.m.bestCp,x.m.bestMate)==='favorable'&&deteriorated(x)).map(x=>x.row.id)).size,games:rows.filter(x=>evidence.has(x.id)).length,moves:decisions.length,comparableMoves:comparable.length,nonComparableMoves:decisions.length-comparable.length,
    expectedScoreComparableMoves:expected.length,meanExpectedScoreLoss:expected.length?round(100*mean(expected.map(x=>x.m.expectedScoreLoss)),2):null,
    largeLosses:large.length,largeLossPercentage:pct(large.length,comparable.length),medianCpLoss:median(comparable.map(x=>x.m.cpLoss)),
    underTimeTrouble:byClock(true),outsideTimeTrouble:byClock(false),byPhase,
    winningPositionGames:winning.size,winningPositionOutcomes:records([...winning.values()].map(x=>x.row)),
    earlierDisadvantageGames:disadvantage.size,earlierDisadvantageOutcomes:records([...disadvantage.values()].map(x=>x.row)),
    measuredOutcomeExamples:[...winning.values()].filter(x=>x.row.outcome==='loss').slice(0,2).concat([...disadvantage.values()].filter(x=>x.row.outcome==='win').slice(0,2)).map(x=>({gameId:x.row.id,outcome:x.row.outcome,ply:x.m.ply,earlierEvaluation:x.m.bestCp!==null?{kind:'cp',value:x.m.bestCp}:{kind:'mate',value:x.m.bestMate}})),
    recoverableDisadvantageGames:defensive.size,recoverableDisadvantageOutcomes:records([...defensive.values()]),
    flaggedLosses:flaggedLosses.length,flaggedFinalPositionsMeasured:finalFlagLossesMeasured.length,flaggedAfterEarlierAdvantage:timeForfeitWithAdvantage.length,flaggedWithFinalPositionAdvantage:finalFavourableFlagLosses.length,flaggedFinalPositionAdvantageRate:pct(finalFavourableFlagLosses.length,finalFlagLossesMeasured.length),
    terminalFlagContext:{...flagSummary(flaggedLosses.length,terminalCounts),examples:terminalExamples.sort((a,b)=>Number(a.band==='alreadyLosing')-Number(b.band==='alreadyLosing')).slice(0,3)},longThinkExamples,boundOnlyComparisonCount:boundOnly.length,boundedComparisonExamples,
    sampledMateMissGames:mateMisses.size,mateInOne:{games:immediate.length,handled,missed:immediate.length-handled,handledPercentage:pct(handled,immediate.length),interval95:interval95(handled,immediate.length),definition:'First sampled legal mate-in-one opportunity per completed game; verified by chess rules, not an engine score.'},
    tacticalExamples:immediate.filter(x=>!x.m.mateInOneHandled).slice(0,3).map(x=>({gameId:x.row.id,ply:x.m.ply,fen:x.m.fen,played:x.m.playedSan,...(includeReviewLines?{solutions:x.m.immediateMates}:{}),reason:'A legal move would have checkmated immediately.'})),decisionComplexity:{manyLegalMoves:complexity(true),fewerLegalMoves:complexity(false),method:'30+ legal moves is a choice-count proxy, not measured position complexity or cognition'},
    examples:decisions.filter(deteriorated).sort((a,b)=>a.m.ply-b.m.ply).slice(0,4).map(x=>({gameId:x.row.id,ply:x.m.ply,phase:x.m.phase,played:x.m.playedSan,cpLoss:x.m.cpLoss,fen:x.m.fen,exactPositionLichessUrl:lichessPositionUrl(x.m.fen),...(includeReviewLines?{best:x.m.bestSan,bestLine:x.m.bestLine}:{})})),
    method:'Exact same-root bounded Stockfish centipawn estimates. Large loss >=100cp; earlier favorable/unfavorable estimates ±200cp or exact positive/negative mate score. No human accuracy or causal inference.'};
}
function pairs(rapid,blitz){
  const available=blitz.filter(x=>x.at!==null&&x.relativeRating!==null),used=new Set(),matched=[];
  for(const r of [...rapid].sort(ordered)){
    if(r.at===null||r.relativeRating===null)continue;
    const candidates=available.filter(x=>!used.has(x.id)&&x.color===r.color&&Math.abs(x.at-r.at)<=30*DAY&&Math.abs(x.relativeRating-r.relativeRating)<=100)
      .sort((a,b)=>Math.abs(a.at-r.at)-Math.abs(b.at-r.at)||Math.abs(a.relativeRating-r.relativeRating)-Math.abs(b.relativeRating-r.relativeRating)||ordered(a,b));
    if(!candidates.length)continue;const b=candidates[0];used.add(b.id);matched.push({r,b});
  }
  const r=matched.map(x=>x.r),b=matched.map(x=>x.b);
  return {pairs:matched.length,rapid:records(r),blitz:records(b),rapidClock:clockSummary(r),blitzClock:clockSummary(b),
    scoreDifferencePoints:matched.length?round(100*mean(matched.map(x=>score(x.r)-score(x.b)))):null,
    method:'Greedy one-to-one pairing by same color, dates within 30 days and opponent-minus-player rating difference within 100 points; closest date first. Ratings remain within their own pools. Not a randomized or causal comparison.',
    limitation:matched.length<10?'Limited matched sample. Sample selection and unequal pools still confound outcomes.':'Unobserved game/context differences still confound results.'};
}
function observations(a,b){
  const rows=[];const add=(metric,rapid,blitz,unit,interpretation)=>{if(rapid!==null||blitz!==null)rows.push({metric,rapid,blitz,unit,interpretation});};
  add('Score',a.scorePercentage,b.scorePercentage,'%','Win = 1, draw = 0.5; descriptive sample, not rating-pool equivalence.');
  add('Median move time',a.clock.medianSeconds,b.clock.medianSeconds,'s','Only adjacent observed post-move clocks. Faster time controls are expected to take fewer seconds.');
  if(a.clock.moves&&b.clock.moves)add('Median share of estimated clock budget per move',a.clock.medianBudgetPercent,b.clock.medianBudgetPercent,'%','Per move relative to initial time plus 40 increments; a normalization heuristic.');
  add('Games reaching time trouble',a.clock.timeTroubleGamePercentage,b.clock.timeTroubleGamePercentage,'%','Among games with observed pre-move remaining clocks. '+CAREER_TROUBLE_RULE);
  for(const [key,label] of [['openingMedianSeconds','Opening move time'],['middleMedianSeconds','Middlegame move time'],['endgameMedianSeconds','Endgame move time']])add(label,a.clock[key],b.clock[key],'s','Phase from ply count and non-pawn material; descriptive medians.');
  add('Flagged losses',a.clock.flaggedLosses,b.clock.flaggedLosses,'games','Explicit PGN time-forfeit evidence only; no inference from low clock alone.');
  if(a.engine.comparableMoves&&b.engine.comparableMoves){
    add('Median measured centipawn loss',a.engine.medianCpLoss,b.engine.medianCpLoss,'cp','Same-root measured searches only; coverage and engine configuration matter.');
    add('Large measured score loss',a.engine.largeLossPercentage,b.engine.largeLossPercentage,'%','Among comparable sampled moves, >=100cp. Not a direct tactical-miss or human accuracy score.');
    add('Large loss in time trouble',a.engine.underTimeTrouble.largeLossPercentage,b.engine.underTimeTrouble.largeLossPercentage,'%','Only sampled moves with both engine and clock evidence.');
  }
  if(a.engine.expectedScoreComparableMoves&&b.engine.expectedScoreComparableMoves)add('Mean engine expected-score loss',a.engine.meanExpectedScoreLoss,b.engine.meanExpectedScoreLoss,'percentage points','Model of Stockfish self-play outcomes, not human win probability.');
  return rows;
}
function recommend(a,b,label='blitz'){
  const out=[];
  if(b.engine.mateInOne.missed>=1)out.push({title:'Immediate mating patterns',reason:`Missed a verified mate in one in ${b.engine.mateInOne.missed}/${b.engine.mateInOne.games} sampled games with such an opportunity.`,practice:'Replay those completed-game positions without hints. Check all forcing checks first; then retry an unseen mate-in-one exercise.'});
  if(b.engine.comparableMoves>=8&&b.engine.gamesWithPracticalLoss>=2)out.push({title:'Candidate-move discipline',reason:`${b.engine.gamesWithPracticalLoss}/${b.engine.decisionGames} games with comparable decisions in this ${label} sample showed substantial deterioration at the selected bounded search budget.`,practice:'Replay the listed completed-game mistakes. Name the opponent’s most forcing response before choosing a candidate; reveal the engine line only after trying.'});
  if(b.engine.gamesWithFavorableDeterioration>=2)out.push({title:'Advantage conversion',reason:`In ${b.engine.gamesWithFavorableDeterioration} sampled games a measured decision crossed from favorable to non-favorable.`,practice:'Start a training game from a verified winning position. Aim to reduce counterplay, then convert with a modest clock.'});
  if(!out.length)out.push({title:'Collect a matched sample',reason:'The observed sample does not establish a recurring clock or engine-measured weakness.',practice:'Play one meaningful game at your chosen control, review one decision with sufficient engine evidence, and try one relevant answer-hidden practice position.'});
  return out;
}
function dimensions(rows,overall,engine){
  const place=(id,label,observations,value,unit,meaning,limitations,interval95=null)=>({id,label,status:observations>0&&value!==null?'observed':'insufficient-evidence',observations,value,unit,interval95,meaning,limitations});
  const unavailable=(id,label,meaning)=>place(id,label,0,null,null,meaning,'Game logs alone do not identify this skill. Use an independent, uncued assessment.');
  return [
    place('time-management','Time management',overall.clock.observedClockGames,overall.clock.timeTroubleGamePercentage,'percent games reaching trouble','Observed time-trouble frequency (lower is not automatically better).','Clock annotations are incomplete; this is not a latent skill rating.',overall.clock.timeTroubleGameInterval95),
    place('decision-quality','Decision quality',engine.comparableMoves,engine.largeLossPercentage,'% moves losing ≥100cp','Exact same-root engine loss rate in sampled decisions; not accuracy.','Decisions within a game are dependent, and the sample and search budget matter.'),
    place('advantage-conversion','Advantage conversion',engine.winningPositionGames,engine.winningPositionOutcomes.winPercentage,'% games won','Won among games with at least one measured +200cp or positive mate estimate.','Earlier sampled advantage is not proof of a forced win.',engine.winningPositionOutcomes.winInterval95),
    place('opening-familiarity','Opening familiarity',rows.filter(x=>x.opening).length,pct(rows.filter(x=>x.opening).length,rows.length),'% games with opening labels','Coverage of recorded openings, not demonstrated opening ability.','No claim of knowledge from repeated opening names.'),
    place('endgame-technique','Endgame technique',engine.byPhase.endgame.moves,engine.byPhase.endgame.moves?engine.byPhase.endgame.medianCpLoss:null,'median cp loss','Bounded engine evaluation of sampled low-material decisions.','Does not measure uncued endgame mastery; phase is a material heuristic.'),
    place('tactical-awareness','Tactical awareness',engine.mateInOne.games,engine.mateInOne.handledPercentage,'% first mate-in-one opportunities found','Actual legal immediate-checkmate opportunities from sampled completed games.','Only this specific motif; not general tactical ability or independent exercise mastery.',engine.mateInOne.interval95),
    unavailable('opening-knowledge','Opening knowledge','Record independently demonstrated opening decisions, not merely familiarity counts.'),
    unavailable('calculation','Calculation','Assess on unfamiliar positions with candidate lines, not guessed thinking from clock use.'),
    unavailable('positional-understanding','Positional understanding','Assess structure, space, piece activity and plans in independent exercises.'),
    unavailable('defensive-awareness','Defensive awareness','Measure threat recognition and defensive resources with verified exercises.'),
    unavailable('threat-recognition','Threat recognition','Measure on unseen checks, captures, tactical and quiet threats.'),
    unavailable('strategic-planning','Strategic planning','Collect independent plan and follow-through evidence.'),
    unavailable('exchange-evaluation','Exchange evaluation','Use verified exchange decisions beyond mere material totals.'),
    place('pressure-performance','Performance under time pressure',engine.underTimeTrouble.moves,engine.underTimeTrouble.largeLossPercentage,'% moves losing ≥100cp','Observed engine loss frequency in sampled clock-trouble moves.','Not a psychological explanation; positions and clock conditions are confounded.'),
    unavailable('consistency','Consistency','Need sufficiently broad matched repeated performance observations.')
  ];
}

/** Shared identity and cohort facts for already legally normalized records.
 * Callers first use selectCareerGames; no raw unvalidated PGN here. */
export function careerCohortFacts(g,player){
  const who=identity(player),w=identity(g.headers?.White)===who,b=!w,at=archivePlayedTime(g),time=careerTimeClass(g),id=careerGameKey(g);
  const turn=w?'w':'b',color=w?'white':'black',own=rating(g.headers?.[w?'WhiteElo':'BlackElo']),opponent=rating(g.headers?.[w?'BlackElo':'WhiteElo']);
  const outcome=g.result==='1/2-1/2'?'draw':(w&&g.result==='1-0')||(b&&g.result==='0-1')?'win':'loss';
  return {id,source:g.source,rated:g.source!=='pgn'&&typeof g.rated==='boolean'?g.rated:null,timeClass:time.name,timeClassOrigin:time.origin,
    at,turn,color,outcome,opening:opening(g),rating:own,opponentRating:opponent,relativeRating:own!==null&&opponent!==null?opponent-own:null};
}
function styleFacts(g,turn){
  const own=g.plies.filter(x=>x.turn===turn);
  const standard=g.startFen?.split(' ').slice(0,4).join(' ')==='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
  const openingEligible=standard&&g.plies.length>=20;
  return {forcing:own.filter(x=>/[x+#]/u.test(x.san??'')).length,moves:own.length,
    openingEligible,castled:openingEligible&&own.some(x=>x.ply<=20&&/^O-O(?:-O)?[+#]?$/u.test(x.san??'')),
    endgame:own.some(x=>careerPhase(x.ply,x.before)==='endgame')||(g.endFen&&careerPhase(g.plies.length+1,g.endFen)==='endgame')};
}
function styleMeasurements(rows){
  const playerMoves=rows.reduce((sum,x)=>sum+x.style.moves,0),forcingMoves=rows.reduce((sum,x)=>sum+x.style.forcing,0),
    openingEligibleGames=rows.filter(x=>x.style.openingEligible).length,openingCastledGames=rows.filter(x=>x.style.castled).length,
    endgameGames=rows.filter(x=>x.style.endgame).length,openingLabeledGames=rows.filter(x=>x.opening).length;
  return {games:rows.length,playerMoves,forcingMoves,forcingMovePercentage:pct(forcingMoves,playerMoves),
    openingEligibleGames,openingCastledGames,openingCastlingPercentage:pct(openingCastledGames,openingEligibleGames),
    endgameGames,endgameGamePercentage:pct(endgameGames,rows.length),openingLabeledGames,
    distinctOpenings:new Set(rows.filter(x=>x.opening).map(x=>x.opening.key)).size,
    meaning:'Observed legal move choices, not personality or calibrated playing style.'};
}
/** Deterministic evidence-backed career/period report. `games` must come from
 * OpenChess's legally replayed completed history or an authenticated archive.
 * A normalized record's headers are still self-reported unless fetched. */
export function buildCareerReport({games,player,from,through,timeClasses,engineEvidence,includeReviewLines=false,maxReportBytes=72*1024}={}) {
  const {games:selected,skipped}=selectCareerGames({games,player,from,through,timeClasses});
  const rows=[],evidence=readCareerEngineEvidence(engineEvidence,{games:selected,player});
  for(const g of selected){
    const facts=careerCohortFacts(g,player),turn=facts.turn;
    rows.push({...facts,halfMoves:g.plies.length,moves:g.plies.filter(x=>x.turn===turn).length,
      termination:termination(g),clocks:careerClockRows(g,turn),style:styleFacts(g,turn)});
  }
  rows.sort(ordered);
  const groups=new Map();for(const x of rows){const key=poolKey(x);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(x);}
  const pools=[...groups.values()].map(group=>{
    const [first]=group;
    return {source:first.source,timeClass:first.timeClass,rated:first.rated,timeClassOrigin:first.timeClassOrigin,...summary(group),
      ratings:first.rated===false?[]:ratingSeries(group),ratingSummary:first.rated===false?null:(()=>{const x=ratingSeries(group);return x.length?{first:x[0],latest:x.at(-1),median:median(group.map(g=>g.rating)),observations:group.filter(g=>g.rating!==null&&g.at!==null).length}:null;})(),notableWins:group.filter(g=>g.outcome==='win'&&g.relativeRating!==null).sort((x,y)=>y.relativeRating-x.relativeRating).slice(0,3).map(g=>({at:g.at,gameId:g.id,opponentRating:g.opponentRating,playerRating:g.rating,opponentMinusPlayer:g.relativeRating})),ratingMeaning:'Recorded source/header rating snapshots; basis is not independently established. Not rating changes or cross-pool strength estimates.',
      medianRelativeOpponentRating:median(group.map(x=>x.relativeRating)),ratingBaseline:ratingBaseline(group),familiarity:familiarity(group),engine:engineStats(group,evidence,includeReviewLines)};
  }).sort((a,b)=>b.games-a.games||poolKey(a).localeCompare(poolKey(b)));
  const rapidVsBlitz=[];
  for(const a of pools.filter(x=>x.timeClass==='rapid')){
    const b=pools.find(x=>x.source===a.source&&x.rated===a.rated&&x.timeClass==='blitz');if(!b)continue;
    const r=groups.get(poolKey(a)),s=groups.get(poolKey(b));
    rapidVsBlitz.push({source:a.source,rated:a.rated,rapid:a,blitz:b,matched:pairs(r,s),ratingSnapshotDifference:a.ratingSummary&&b.ratingSummary?{rapid:a.ratingSummary.latest,blitz:b.ratingSummary.latest,difference:a.ratingSummary.latest.rating-b.ratingSummary.latest.rating,meaning:'Latest recorded source/header ratings from separate pools; snapshot basis is not independently established and raw point gap is not a calibrated skill disparity.'}:null,observations:observations(a,b),
      confounders:['Raw ratings are from separate time-control pools and are not directly comparable.','Opponent strength, selection, opening, color, position, era, clock adjustments and sample dependence may explain differences.',
        'PGN clock estimates omit first moves and incomplete/adjusted clocks. Time trouble and phase are heuristics.','A clock observation cannot establish whether the player was calculating, uncertain, distracted, or unfamiliar.',
        ...(a.source==='pgn'?['PGN time-class buckets are local estimates; provider/rating identities are unverified.']:[]),...(a.games<10||b.games<10?['Fewer than ten games in one or both pools: exploratory only.']:[])],recommendations:recommend(a,b)});
  }
  const overall={...summary(rows),styleMeasurements:styleMeasurements(rows)},engine=engineStats(rows,evidence,includeReviewLines);
  const skillDimensions=dimensions(rows,overall,engine);
  const openingRepeated=pools.reduce((n,x)=>n+x.familiarity.repeated.games,0),openingLabeled=pools.reduce((n,x)=>n+x.familiarity.repeated.games+x.familiarity.notYetRepeated.games,0);
  Object.assign(skillDimensions.find(x=>x.id==='opening-familiarity'),{status:openingLabeled?'observed':'insufficient-evidence',observations:openingLabeled,value:pct(openingRepeated,openingLabeled),unit:'% games in repeatedly recorded openings',meaning:'Prior same-color opening encounters in each dated pool sample.',limitations:'Three prior encounters counts as repeated; does not measure opening knowledge.'});
  const suggestions=pools.length>1?pools.flatMap(p=>recommend(null,p,p.timeClass)):
    recommend(overall,{...overall,engine},'selected');
  if(!suggestions.length)suggestions.push(...recommend(overall,{...overall,engine},'selected'));
  if(engine.moves){
    engine.reviewPoints=reviewPoints(rows,evidence,new Map(selected.map(g=>[careerGameKey(g),g])));
    engine.reviewGuidance='These are sampled decisions. Give credit for sound alternatives. Ask for a move before revealing the actual reply. Verify alternatives at the same root and keep hypothetical lines separate. Adjust the prompt to experience, never infer difficulty or intention from rating or time.';
  }
  const concrete=suggestions.filter(x=>x.title!=='Collect a matched sample');
  const trainingPlan=(concrete.length?concrete:suggestions).filter((x,i,a)=>a.findIndex(y=>y.title===x.title)===i).slice(0,3);
  const wrapped={period:{from:from??rows.find(x=>x.at!==null)?.at??null,through:through??rows.filter(x=>x.at!==null).at(-1)?.at??null},
    ...records(rows),moves:overall.moves,averageMoves:overall.averageMoves,estimatedThinkingSeconds:overall.estimatedThinkingSeconds,
    openings:overall.openings,streaks:overall.streaks,color:overall.colors,trends:overall.trends,styleMeasurements:overall.styleMeasurements,
    ratingSeries:pools.filter(x=>x.ratings.length).map(x=>({source:x.source,timeClass:x.timeClass,rated:x.rated,points:x.ratings})),
    engineHighlights:{winningPositionGames:engine.winningPositionGames,winningPositionOutcomes:engine.winningPositionOutcomes,earlierDisadvantageGames:engine.earlierDisadvantageGames,earlierDisadvantageOutcomes:engine.earlierDisadvantageOutcomes,flaggedAfterEarlierAdvantage:engine.flaggedAfterEarlierAdvantage,flaggedFinalPositionsMeasured:engine.flaggedFinalPositionsMeasured,flaggedWithFinalPositionAdvantage:engine.flaggedWithFinalPositionAdvantage},sampleOnly:true};
  const report={schemaVersion:1,kind:'career-insights',player:{name:clean(player,160)},coverage:{inputGames:games.length,eligibleGames:rows.length,skippedGames:games.length-rows.length,skipped,
    ...(engineEvidence?{engineReceipt:engineEvidence,engineReceiptScope:'Receipt counters describe its full engine job; engineGames/engineMoves below count only the selected report games.'}:{}),
    clockGames:overall.clock.games,clockMoves:overall.clock.moves,engineGames:engine.games,engineMoves:engine.moves,datedGames:rows.filter(x=>x.at!==null).length},
    overall:{...overall,engine},pools,rapidVsBlitz,skillDimensions,trainingPlan,trainingDrills:extractCareerDrills({games:selected,player,engineEvidence}),wrapped,limitations:[
      'Only supplied, completed, legally replayed games; not necessarily a complete history. Public imported and local PGN metadata differ in provenance.',
      'Counts describe the selected sample. 95% Wilson win/game-time-trouble and conservative Hoeffding score intervals assume independent games; repeated or selected games can violate this assumption.',
      'Explicit PGN time-forfeit labels only. Clock spend is partial estimated player thinking time; it excludes first moves, missing clocks, non-Fischer controls and time before a flag.',
      'No claim about hidden cognition, psychological style labels, a calibrated skill rating, or deliberate causal effects. Generic PGN time classes use base+40 increments; provider rating pools are not combined. Per-pool rating baseline is logistic expected score with a 400-point scale, not an official player win probability.',
      'Exact-position Lichess analysis links are optional; opening one shares the FEN and does not include prior repetition history.',
      engine.games?'Engine findings are bounded search estimates with sampled-move coverage, not exhaustive game analysis.':'No engine-measured positions in this report. Tactical errors, accuracy, advantage conversion and favorable-position time losses are not inferred.',
      'Player names are selection keys, not account authentication. Reports are local/in-memory; share only after reviewing sensitive content.']};
  return compactCareerReport(report,maxReportBytes);
}

/** Bound UI/MCP payloads even for a valid short PGN with hundreds of labels.
 * Never drop pools, game totals, comparison/matching results, skills or plans.
 * Repeated comparison charts may instead refer to the canonical pool detail. */
export function compactCareerReport(report,maxBytes=72*1024){
  if(!Number.isSafeInteger(maxBytes)||maxBytes<32*1024||maxBytes>512*1024)throw new RangeError('Career report byte limit must be 32–512 KiB.');
  const size=r=>Buffer.byteLength(JSON.stringify(r));
  if(size(report)<=maxBytes)return report;
  const out=structuredClone(report);
  out.coverage.detailTrimmed=true;
  out.limitations.push('Compact report: optional opening, rating, trend and example lists may be shortened; totals, pools, comparisons and coverage are retained. Request a narrower period or pool for additional detail.');
  for(const c of out.rapidVsBlitz){
    c.poolDetailsLocation='pools';
    c.matched.rapidClock.longestObservedMoves=[];c.matched.blitzClock.longestObservedMoves=[];
    for(const key of ['rapid','blitz']){
      const p=c[key];
      // Keep the analytical comparison fields, not copies of six chart lists.
      c[key]={source:p.source,timeClass:p.timeClass,rated:p.rated,timeClassOrigin:p.timeClassOrigin,
        games:p.games,wins:p.wins,draws:p.draws,losses:p.losses,scorePercentage:p.scorePercentage,scoreInterval95:p.scoreInterval95,
        averageMoves:p.averageMoves,moves:p.moves,estimatedThinkingSeconds:p.estimatedThinkingSeconds,clock:{...p.clock,longestObservedMoves:[]},ratingSummary:p.ratingSummary,
        medianRelativeOpponentRating:p.medianRelativeOpponentRating,engine:{games:p.engine.games,moves:p.engine.moves,comparableMoves:p.engine.comparableMoves,
          medianCpLoss:p.engine.medianCpLoss,largeLossPercentage:p.engine.largeLossPercentage,underTimeTrouble:p.engine.underTimeTrouble,
          outsideTimeTrouble:p.engine.outsideTimeTrouble,winningPositionGames:p.engine.winningPositionGames,winningPositionOutcomes:p.engine.winningPositionOutcomes,
          flaggedLosses:p.engine.flaggedLosses,flaggedAfterEarlierAdvantage:p.engine.flaggedAfterEarlierAdvantage,flaggedFinalPositionsMeasured:p.engine.flaggedFinalPositionsMeasured,flaggedWithFinalPositionAdvantage:p.engine.flaggedWithFinalPositionAdvantage,flaggedFinalPositionAdvantageRate:p.engine.flaggedFinalPositionAdvantageRate},
        openings:[],trends:[],ratings:[],notableWins:[]};
    }
  }
  if(size(out)<=maxBytes)return out;
  const trim=(s)=>{for(const x of [out.overall,...out.pools]){
    x.openings=x.openings.slice(0,s.openings);x.trends=x.trends.slice(-s.trends);
    if(x.ratings)x.ratings=samplePoints(x.ratings,s.ratings);
    if(x.notableWins)x.notableWins=x.notableWins.slice(0,s.highlights);
    x.clock.longestObservedMoves=x.clock.longestObservedMoves.slice(0,s.highlights);
    x.engine.measuredOutcomeExamples=x.engine.measuredOutcomeExamples.slice(0,s.highlights);
    x.engine.longThinkExamples=x.engine.longThinkExamples.slice(0,s.highlights);if(x.engine.terminalFlagContext?.examples)x.engine.terminalFlagContext.examples=x.engine.terminalFlagContext.examples.slice(0,s.highlights);x.engine.boundedComparisonExamples=x.engine.boundedComparisonExamples.slice(0,s.highlights);x.engine.examples=x.engine.examples.slice(0,s.highlights);x.engine.tacticalExamples=x.engine.tacticalExamples.slice(0,s.highlights);
  }
  out.wrapped.openings=out.wrapped.openings.slice(0,s.openings);out.wrapped.trends=out.wrapped.trends.slice(-s.trends);
  for(const a of out.wrapped.ratingSeries)a.points=samplePoints(a.points,s.ratings);};
  for(const stage of [{openings:6,trends:12,ratings:20,highlights:2},{openings:3,trends:6,ratings:10,highlights:1},{openings:1,trends:3,ratings:4,highlights:0}]){
    trim(stage);if(size(out)<=maxBytes)return out;
  }
  // A genuine latest-100 sample may span all provider classes and rated/casual
  // pools at once. Do not require narrowing solely because empty engine detail
  // and repeated method explanations consumed the transport budget.
  out.coverage.detailProfile='broad-pool-summary';
  const compactClock=c=>({...c,method:'See overall.clock.method.',timeTroubleRule:'See overall.clock.timeTroubleRule.',longestObservedMoves:[]});
  const compactRecords=r=>({games:r.games,wins:r.wins,draws:r.draws,losses:r.losses,scorePercentage:r.scorePercentage});
  const compactEngine=e=>{
    if(e.games||e.moves)return {...e,method:'See overall.engine.method.',...(e.decisionComplexity?{decisionComplexity:{...e.decisionComplexity,method:'See overall.engine.decisionComplexity.method.'}}:{}),...(e.mateInOne?{mateInOne:{...e.mateInOne,definition:'See overall.engine.mateInOne.definition.'}}:{})};
    return {games:0,moves:0,comparableMoves:0,nonComparableMoves:0,expectedScoreComparableMoves:0,meanExpectedScoreLoss:null,
      largeLosses:0,largeLossPercentage:null,medianCpLoss:null,flaggedLosses:e.flaggedLosses,flaggedFinalPositionsMeasured:0,
      flaggedAfterEarlierAdvantage:0,flaggedWithFinalPositionAdvantage:0,flaggedFinalPositionAdvantageRate:null,
      winningPositionGames:0,earlierDisadvantageGames:0,sampledMateMissGames:0,mateInOne:{games:0,handled:0,missed:0,handledPercentage:null},
      evidenceStatus:'not-measured',examples:[],tacticalExamples:[],measuredOutcomeExamples:[]};
  };
  for(const p of out.pools){
    p.clock=compactClock(p.clock);p.engine=compactEngine(p.engine);
    p.ratingMeaning='See report rating limitations.';if(p.ratingBaseline)p.ratingBaseline.method='See report rating limitations.';p.streaks.limitation='See overall.streaks.limitation.';
    p.familiarity={repeated:compactRecords(p.familiarity.repeated),notYetRepeated:compactRecords(p.familiarity.notYetRepeated),method:'Prior dated same-pool, same-color opening encounters; three prior games.'};
    p.colors={white:compactRecords(p.colors.white),black:compactRecords(p.colors.black)};
    p.openings=p.openings.slice(0,1);p.trends=p.trends.slice(-1);p.ratings=samplePoints(p.ratings,2);
  }
  for(const c of out.rapidVsBlitz){
    for(const key of ['rapid','blitz']){
      c[key].clock=compactClock(c[key].clock);c[key].engine=compactEngine(c[key].engine);
    }
    c.matched.rapidClock=compactClock(c.matched.rapidClock);c.matched.blitzClock=compactClock(c.matched.blitzClock);
  }
  for(const a of out.wrapped.ratingSeries)a.points=samplePoints(a.points,2);
  out.limitations.push('Broad pool summary: unmeasured engine detail is omitted with an explicit not-measured status; method definitions are in the overall record. The per-pool latest rating points and all pool totals remain represented.');
  if(size(out)<=maxBytes)return out;
  // Missing provider rating-status metadata creates a third pool status. Keep
  // even this unusually broad sample useful without inflating the envelope.
  out.coverage.detailProfile='wide-pool-summary';
  const wideClock=c=>{const {phases,method,timeTroubleRule,longestObservedMoves,...metrics}=c;return metrics;};
  const wideEngine=e=>e.games||e.moves?e:{games:0,moves:0,comparableMoves:0,largeLossPercentage:null,medianCpLoss:null,
    meanExpectedScoreLoss:null,flaggedLosses:e.flaggedLosses,flaggedFinalPositionsMeasured:0,flaggedWithFinalPositionAdvantage:0,flaggedFinalPositionAdvantageRate:null,evidenceStatus:'not-measured'};
  for(const p of out.pools){
    p.clock=wideClock(p.clock);p.engine=wideEngine(p.engine);
    delete p.familiarity.method;delete p.streaks.limitation;delete p.ratingMeaning;
    p.trends=[];
  }
  for(const c of out.rapidVsBlitz){
    for(const key of ['rapid','blitz']){
      const p=c[key];c[key]={source:p.source,timeClass:p.timeClass,rated:p.rated,games:p.games,wins:p.wins,draws:p.draws,losses:p.losses,scorePercentage:p.scorePercentage,
        scoreInterval95:p.scoreInterval95,clock:wideClock(p.clock),engine:wideEngine(p.engine),ratingSummary:p.ratingSummary};
    }
    c.matched.rapidClock=wideClock(c.matched.rapidClock);c.matched.blitzClock=wideClock(c.matched.blitzClock);
  }
  out.limitations.push('Wide pool summary: the overall record retains method definitions, optional duplicated phase totals and monthly lists are omitted per pool, and unmeasured engine metrics remain unavailable; per-pool phase medians, counts and exact comparisons remain.');
  if(size(out)>maxBytes){
    for(const p of out.pools)p.openings=[];
    out.limitations.push('Per-pool opening preview lists omitted; exact pool totals and overall opening lists remain.');
  }
  if(size(out)>maxBytes)throw new RangeError('Career report exceeded its compact response budget. Select a narrower date range, source or time class.');
  return out;
}

/** Use a private OpenChess local archive, filtered before the bounded report. */
export function careerFromArchive(db,{player,from,through,source,limit=200,timeClasses,...options}={}) {
  if(!Number.isSafeInteger(limit)||limit<1||limit>CAREER_HISTORY_LIMITS.games)throw new RangeError('Archive career limit must be 1 to 400.');
  const filters={player,source,complete:true,fromEpoch:from,throughEpoch:through};
  // Source-specific archive comparisons can reserve space for each pool so the
  // most frequently played control doesn't crowd the other out of the cap.
  if(timeClasses!==undefined&&(!Array.isArray(timeClasses)||!timeClasses.length||timeClasses.length>CLASSES.size||new Set(timeClasses).size!==timeClasses.length||timeClasses.some(x=>!CLASSES.has(x))))throw new TypeError('Unknown distinct time classes.');
  const balanced=!!timeClasses&&['lichess','chess.com'].includes(source)&&limit>=timeClasses.length;
  const games=balanced?timeClasses.flatMap(timeControl=>filteredGames(db,{...filters,timeControl,limit:Math.floor(limit/timeClasses.length)})):filteredGames(db,{...filters,limit});
  return buildCareerReport({games,player,from,through,timeClasses,...options});
}
