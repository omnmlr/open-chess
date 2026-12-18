import {DEFAULT_POSITION} from 'chess.js';
import {careerTimeControl,careerClockRows} from './career-clocks.mjs';
import {collectArchiveChoiceSamples,inspectStyleGame,STYLE_LIMITS} from './career-style-evidence.mjs';
const MIN_MATCHED_GAMES=3,MAX_CONTEXTS=10,MAX_CONTRASTS=12,MAX_OPENING_CONTRASTS=6,WINDOW=30*86400000;
const known=v=>typeof v==='number'&&Number.isFinite(v),round=v=>known(v)?Math.round(v*100)/100:null;
const pct=(n,d)=>d?round(100*n/d):null;
function median(values){const a=values.filter(known).sort((x,y)=>x-y),n=a.length,m=Math.floor(n/2);return n?(n%2?a[m]:(a[m-1]+a[m])/2):null;}
const obsReason=new Set(['clock-adjustment','missing-or-impossible-clock','no-adjacent-same-color-clock','not-estimable']);
const preClockBand=(remaining,threshold)=>!known(remaining)||remaining<0?'unknown':remaining<threshold?'below':'at-or-above';
const legalBand=n=>n===1?'single-legal':n>=30?'at-least-30-legal':'2-to-29-legal';
const openingKey=move=>move.before.split(' ').slice(0,4).join(' ');
const priorLabel=n=>n===null?'unknown':n>=3?'at-least-3-earlier-records':'fewer-than-3-known-earlier-records';
function clockEvidence(row,control,verified){
  if(!control)return {elapsed:null,budget:null,reason:'unsupported-control'};
  if(!row)return {elapsed:null,budget:null,reason:'no-indexed-clock-row'};
  if(row.reason!==null||!known(row.elapsed)||row.elapsed<0||!known(row.remaining)||row.remaining<0||row.elapsed>row.remaining+1)
    return {elapsed:null,budget:null,reason:obsReason.has(row.reason)?row.reason:'not-estimable'};
  if(!verified||!known(verified.elapsed)||!known(verified.remainingBefore)||Math.abs(verified.elapsed-row.elapsed)>1e-6||Math.abs(verified.remainingBefore-row.remaining)>1e-6)
    return {elapsed:null,budget:null,reason:'indexed-clock-replay-mismatch'};
  const budget=known(row.relative_budget)&&row.relative_budget>=0&&Math.abs(row.relative_budget-row.elapsed/(control.base+40*control.increment)*100)<=1e-6?row.relative_budget:null;
  return {elapsed:row.elapsed,budget,reason:null};
}
export function inspectDecisionTimeGame(game,context,options){
  const {phase=null,clockBand=null,clockThresholdSeconds=60,indexedClockRows=[],previousOpeningRecords=null,playedAt=null,openingRecordKey=null}=options??{};
  const indexed=new Map(indexedClockRows.map(r=>[r.ply,r]));
  const remaining=new Map(indexedClockRows.map(r=>[r.ply,r.remaining]));
  const common=inspectStyleGame(game,context,{phase,clockBand,clockThresholdSeconds,recordedClockRows:remaining});
  const control=careerTimeControl(game.headers?.TimeControl),turn=context.color==='white'?'w':'b',standard=game.startFen===DEFAULT_POSITION;
  const verifiedRows=new Map(careerClockRows(game,turn).map(r=>[r.ply,r]));
  const openingKeys=standard?[...new Set(game.plies.filter(m=>m.turn===turn&&m.ply>=5&&m.ply<=20).map(openingKey))]:[];
  return {...common,playedAt:known(playedAt)?playedAt:null,relativeRating:known(context.relativeRating)?context.relativeRating:null,
    control:control?{baseSeconds:control.base,incrementSeconds:control.increment}:null,
    previousOpeningRecords:standard?previousOpeningRecords:null,openingRecordKey:standard?openingRecordKey:null,openingKeys,
    roots:common.roots.map(r=>({...r,...clockEvidence(indexed.get(r.ply),control,verifiedRows.get(r.ply)),preClockBand:preClockBand(indexed.get(r.ply)?.remaining,clockThresholdSeconds),
      positionKey:standard&&r.ply>=5&&r.ply<=20?openingKey(game.plies[r.ply-1]):null}))};
}
function metric(rows){
  const observed=rows.filter(r=>r.elapsed!==null),budgets=observed.filter(r=>r.budget!==null);
  return {sampledRoots:rows.length,measuredRoots:observed.length,measuredGames:new Set(observed.map(r=>r.gameIndex)).size,
    medianElapsedSeconds:round(median(observed.map(r=>r.elapsed))),sampledElapsedSeconds:observed.length?round(observed.reduce((s,r)=>s+r.elapsed,0)):null,
    indexedBudgetRoots:budgets.length,medianRelativeBudgetPercentage:round(median(budgets.map(r=>r.budget)))};
}
const definitions=[
  {id:'many-vs-fewer-legal',left:'at least 30 legal moves',right:'2–29 legal moves',classify:r=>r.legalCount>=30?'left':r.legalCount>=2?'right':null},
  {id:'single-vs-multiple-legal',left:'one legal move',right:'more than one legal move',classify:r=>r.legalCount===1?'left':'right'},
  {id:'in-check-vs-not-in-check',left:'side to move in check',right:'side to move not in check',classify:r=>r.inCheck?'left':'right'},
  {id:'optional-capture-or-check-vs-other',left:'played a capture or check/mate',right:'played another legal move',classify:r=>r.options.forcing.count>0&&r.options.forcing.count<r.legalCount?(r.options.forcing.chosen?'left':'right'):null},
];
const pool=s=>({...s.context,timeControl:s.control});
function paired(left,right){
  return {leftRoots:left.length,rightRoots:right.length,leftMedian:median(left.map(r=>r.elapsed)),rightMedian:median(right.map(r=>r.elapsed)),leftBudget:median(left.map(r=>r.budget)),rightBudget:median(right.map(r=>r.budget))};
}
function summarizePairs(pairs){
  const budget=pairs.filter(r=>r.leftBudget!==null&&r.rightBudget!==null);
  return {leftRoots:pairs.reduce((n,r)=>n+r.leftRoots,0),rightRoots:pairs.reduce((n,r)=>n+r.rightRoots,0),medianLeftSeconds:round(median(pairs.map(r=>r.leftMedian))),medianRightSeconds:round(median(pairs.map(r=>r.rightMedian))),medianPairedDifferenceSeconds:round(median(pairs.map(r=>r.leftMedian-r.rightMedian))),pairedBudgetObservations:budget.length,medianPairedBudgetDifferencePoints:round(median(budget.map(r=>r.leftBudget-r.rightBudget)))};
}
const argsKey=x=>JSON.stringify(x);
function contextKey(sample,root){return {...pool(sample),phase:root.phase};}
function markRepeatedPositions(samples){
  for(const s of samples)for(const r of s.roots)delete r.priorSamplePositionGames;
  const counts=new Map(),dated=samples.map((s,i)=>({s,i})).filter(({s})=>s.playedAt!==null).sort((a,b)=>a.s.playedAt-b.s.playedAt||a.i-b.i);
  const keys=s=>JSON.stringify([s.context.source,s.context.timeClass,s.context.rated,s.context.color]);
  for(let i=0;i<dated.length;){
    let end=i+1;while(end<dated.length&&dated[end].s.playedAt===dated[i].s.playedAt)end++;
    for(const {s} of dated.slice(i,end))for(const r of s.roots)if(r.positionKey){const k=keys(s)+'|'+r.positionKey;r.priorSamplePositionGames=counts.get(k)??0;}
    for(const {s} of dated.slice(i,end))for(const p of s.openingKeys){const k=keys(s)+'|'+p;counts.set(k,(counts.get(k)??0)+1);}
    i=end;
  }
}
function summarizeOpeningMatches(blocks){
  const candidates=[];
  for(const g of blocks.values()){
    const earlier=g.games.filter(x=>x.prior<3).sort((a,b)=>a.at-b.at||a.gameIndex-b.gameIndex),later=g.games.filter(x=>x.prior>=3).sort((a,b)=>a.at-b.at||a.gameIndex-b.gameIndex),used=new Set(),pairs=[];
    for(const left of later){
      const possible=earlier.filter(r=>!used.has(r.gameIndex)&&r.openingKey===left.openingKey&&Math.abs(r.at-left.at)<=WINDOW&&Math.abs(r.relative-left.relative)<=100).sort((a,b)=>Math.abs(a.at-left.at)-Math.abs(b.at-left.at)||Math.abs(a.relative-left.relative)-Math.abs(b.relative-left.relative)||a.gameIndex-b.gameIndex);
      if(!possible.length)continue;const right=possible[0];used.add(right.gameIndex);pairs.push(paired(left.roots,right.roots));
    }
    if(pairs.length)candidates.push({context:g.context,pairs:pairs.length,...summarizePairs(pairs)});
  }
  const qualified=candidates.filter(r=>r.pairs>=MIN_MATCHED_GAMES).sort((a,b)=>b.pairs-a.pairs||argsKey(a.context).localeCompare(argsKey(b.context))),returned=qualified.slice(0,MAX_OPENING_CONTRASTS);
  return {comparisons:returned,contextsWithAnyPairs:candidates.length,meetingMinimum:qualified.length,omittedQualified:qualified.length-returned.length,minimumPairs:MIN_MATCHED_GAMES,meaning:'Opening-phase matched game pairs only: same reported opening key (not exposed), source/time/rated/exact Fischer control, player color, relative opponent band, legal-count band, observed pre-clock band, dates within 30 days and absolute opponent-minus-player difference within 100 recorded points. Left at least three strictly earlier recorded opening encounters; right fewer than three known encounters. Distinct games matched one-to-one inside each context; contexts can overlap. No claim of recognition, knowledge, improvement or causality.'};
}
export function summarizeDecisionTimeEvidence(samples,summaryOptions){
  const {phase,clockBand,clockThresholdSeconds}=summaryOptions;
  markRepeatedPositions(samples);
  const roots=[],groups=new Map(),matched=new Map(),openingBlocks=new Map(),missingReasons={},openingPrior={unknown:0,'at-least-3-earlier-records':0,'fewer-than-3-known-earlier-records':0};
  let eligibleRoots=0,openingRepeatRoots=0,openingNoEarlierRoot=0,openingUnknownRoot=0;
  for(const [gameIndex,s] of samples.entries()){
    eligibleRoots+=s.eligibleRoots;openingPrior[priorLabel(s.previousOpeningRecords)]++;
    const own=[],gameBlocks=new Map();
    for(const r of s.roots){
      const row={...r,gameIndex,openingPrior:priorLabel(s.previousOpeningRecords)};roots.push(row);own.push(row);
      if(row.reason!==null)missingReasons[row.reason]=(missingReasons[row.reason]??0)+1;
      if(row.positionKey){if(row.priorSamplePositionGames===undefined)openingUnknownRoot++;else if(row.priorSamplePositionGames>0)openingRepeatRoots++;else openingNoEarlierRoot++;}
      const context=contextKey(s,row),key=argsKey(context);
      if(!groups.has(key))groups.set(key,{context,rows:[]});groups.get(key).rows.push(row);
      if(row.elapsed!==null){const matchContext={...context,preClockBand:row.preClockBand},matchKey=argsKey(matchContext);
        if(!gameBlocks.has(matchKey))gameBlocks.set(matchKey,{context:matchContext,rows:[]});gameBlocks.get(matchKey).rows.push(row);}
    }
    for(const block of gameBlocks.values())for(const def of definitions){
      const left=block.rows.filter(r=>def.classify(r)==='left'),right=block.rows.filter(r=>def.classify(r)==='right');
      if(!left.length||!right.length)continue;
      const key=argsKey([block.context,def.id]);if(!matched.has(key))matched.set(key,{context:block.context,comparison:def.id,left:def.left,right:def.right,pairs:[]});
      matched.get(key).pairs.push({gameIndex,...paired(left,right)});
    }
    if(s.previousOpeningRecords!==null&&s.playedAt!==null&&s.openingRecordKey!==null&&s.relativeRating!==null&&s.control){
      const groupsForGame=new Map();
      for(const r of own.filter(r=>r.phase==='opening'&&r.elapsed!==null)){
        const context={...contextKey(s,r),preClockBand:r.preClockBand,legalCountBand:legalBand(r.legalCount)},key=argsKey(context);
        if(!groupsForGame.has(key))groupsForGame.set(key,{context,roots:[]});groupsForGame.get(key).roots.push(r);
      }
      for(const [key,g] of groupsForGame){if(!openingBlocks.has(key))openingBlocks.set(key,{context:g.context,games:[]});
        openingBlocks.get(key).games.push({gameIndex,at:s.playedAt,relative:s.relativeRating,openingKey:s.openingRecordKey,prior:s.previousOpeningRecords,roots:g.roots});}
    }
  }
  const byContext=[...groups.values()].sort((a,b)=>b.rows.filter(r=>r.elapsed!==null).length-a.rows.filter(r=>r.elapsed!==null).length||argsKey(a.context).localeCompare(argsKey(b.context)));
  const contexts=byContext.slice(0,MAX_CONTEXTS).map(g=>({context:g.context,...metric(g.rows),
    legalCount:Object.fromEntries(['single-legal','2-to-29-legal','at-least-30-legal'].map(k=>[k,metric(g.rows.filter(r=>legalBand(r.legalCount)===k))])),
    checkState:{inCheck:metric(g.rows.filter(r=>r.inCheck)),notInCheck:metric(g.rows.filter(r=>!r.inCheck))},
    optionalForcingChoice:{captureOrCheck:metric(g.rows.filter(r=>definitions[3].classify(r)==='left')),other:metric(g.rows.filter(r=>definitions[3].classify(r)==='right'))},
    ...(g.context.phase==='opening'?{previousOpeningRecords:Object.fromEntries(Object.keys(openingPrior).map(k=>[k,metric(g.rows.filter(r=>r.openingPrior===k))]))}:{})}));
  const pairedContexts=[...matched.values()].map(g=>{const {pairs,...other}=g;return {...other,matchedGames:new Set(pairs.map(p=>p.gameIndex)).size,...summarizePairs(pairs)};});
  const qualified=pairedContexts.filter(g=>g.matchedGames>=MIN_MATCHED_GAMES).sort((a,b)=>b.matchedGames-a.matchedGames||argsKey([a.context,a.comparison]).localeCompare(argsKey([b.context,b.comparison])));
  const matchedComparisons=qualified.slice(0,MAX_CONTRASTS),observed=roots.filter(r=>r.elapsed!==null),s=summaryOptions;
  const openingMatches=summarizeOpeningMatches(openingBlocks);
  return {method:'clock-and-legal-choice-context-v1',status:observed.length?'observed-sample':'insufficient-evidence',scope:{phase,clockBand,clockThresholdSeconds},
    coverage:{selectedGames:s.selectedGames,selectedOwnMoves:s.selectedOwnMoves,requestedSampleGames:s.requestedSampleGames,replayedSampleGames:samples.length,rejectedSampleGames:s.rejectedSampleGames,
      eligibleRootsWithinReplayedGames:eligibleRoots,sampledRoots:roots.length,gamesWithSampledRoots:new Set(roots.map(r=>r.gameIndex)).size,
      measuredElapsedRoots:observed.length,gamesWithMeasuredElapsed:new Set(observed.map(r=>r.gameIndex)).size,indexedBudgetRoots:observed.filter(r=>r.budget!==null).length,
      missingElapsedRoots:roots.length-observed.length,elapsedCoveragePercentage:pct(observed.length,roots.length),missingReasons,replayPlies:s.replayPlies,
      gameSampleCap:STYLE_LIMITS.games,rootCapPerGame:STYLE_LIMITS.ownRootsPerGame,replayPlyCap:STYLE_LIMITS.replayedPlies,
      selection:'Evenly spaced chronological filtered archive game ranks, then evenly spaced eligible own move ranks; not exhaustive, random or a representative estimate.'},
    contexts,contextCoverage:{observedStrata:groups.size,returnedStrata:contexts.length,omittedStrata:groups.size-contexts.length},
    matchedComparisons,comparisonCoverage:{contextsWithAnyMatchedGames:pairedContexts.length,meetingMinimum:qualified.length,returned:matchedComparisons.length,omittedQualified:qualified.length-matchedComparisons.length,minimumDistinctGames:MIN_MATCHED_GAMES},
    previousOpeningRecords:{replayedGameCounts:openingPrior,matched:openingMatches,
      exactOpeningPositionSample:{previouslyObserved:openingRepeatRoots,noEarlierMatchInSample:openingNoEarlierRoot,unknownDate:openingUnknownRoot,
        meaning:'Exact canonical four-field board position (from verified standard-start ply 5–20) found in a strictly earlier sampled same-source/time/rated/color game; earlier sample games only, ties/undated games do not establish prior observation. No-earlier-match is not unfamiliarity.'}},
    meaning:'Elapsed is observed clock consumption estimated from genuine adjacent same-color post-move Fischer clock pairs; first moves, missing/edited/unsupported intervals remain unknown, not zero. Indexed relative budget is percentage of base plus forty increments, not actual total game time. The legal-option count is exact, not objective difficulty or a measure of calculation; even one legal move may take time. Direct checks/captures are observable choices, not necessarily aggression or tactically simple. Each displayed paired contrast compares medians inside the SAME game, heuristic phase and observed pre-clock band, then summarizes per-game differences within the same provider/time/rated/exact control/color/opponent band. No mixed-pool seconds average, player-thought inference, causal or skill claim. Opening record counts refer to strictly earlier dates in the currently committed archive and retrospectively assigned opening metadata; not proof the player recognized a position. Small and incomplete samples may not support comparisons.'};
}
export function archiveDecisionTimeEvidence(db,scope){
  const earlier=db.prepare(`SELECT count(*) n FROM (SELECT 1 FROM career_archive_games INDEXED BY career_archive_filter WHERE job=? AND time_class=? AND color=? AND played_at<? AND source=? AND rated IS ? AND opening_key=? LIMIT 3)`);
  const collected=collectArchiveChoiceSamples(db,scope,(game,context,options)=>{
    const r=options.archiveRow,key=r.opening_key,at=r.played_at;
    const n=game.startFen===DEFAULT_POSITION&&typeof key==='string'&&key&&known(at)?earlier.get(r.job,r.time_class,r.color,at,r.source,r.rated,key).n:null;
    return inspectDecisionTimeGame(game,context,{...options,previousOpeningRecords:n,playedAt:at,openingRecordKey:key??null});
  },{includeTimingContext:true});
  const result=summarizeDecisionTimeEvidence(collected.samples,collected.summaryOptions);
  result.coverage.initialGameSample=collected.initialGameSample;result.coverage.gameRanksThinned=collected.gameRanksThinned;
  return result;
}
