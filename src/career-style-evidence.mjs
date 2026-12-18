/** Observable move choices at sampled, legally replayed completed-game roots.
 * This is not a player-identification model, an engine analysis or a human
 * style/skill score. Counts are conditional on what was actually legal. */
import {Chess,DEFAULT_POSITION} from 'chess.js';
import {framePgn,parseFrame} from './history.mjs';
import {toUci} from './rules.mjs';
import {careerClockRows,careerPhase} from './career-clocks.mjs';

export const STYLE_LIMITS=Object.freeze({games:24,ownRootsPerGame:12,replayedPlies:3000,gamePgnBytes:64*1024,contextGroups:12,minContextGames:3,minContextRoots:12});
const METRICS=['capture','check','openingCastle'];
const phases=new Set(['opening','middle','endgame']);
const bands=new Set(['below','at-or-above','unknown']);
const round=x=>Math.round(x*100)/100;
const ratio=(n,d)=>d?round(100*n/d):null;
export function spreadStyleIndices(length,cap){
  if(!Number.isSafeInteger(length)||length<0||!Number.isSafeInteger(cap)||cap<1)throw TypeError('Invalid style sampling bounds.');
  const n=Math.min(length,cap);return Array.from({length:n},(_,i)=>Math.floor((i+.5)*length/n));
}
const oppositionBand=relative=>!Number.isFinite(relative)?'unknown':relative<=-200?'at-least-200-lower':relative<=-100?'100-to-199-lower':relative<100?'within-99':relative<200?'100-to-199-higher':'at-least-200-higher';
function moveFeatures(m){return {capture:Boolean(m.captured),check:/[+#]$/u.test(m.san),castle:m.isKingsideCastle()?'king-side':m.isQueensideCastle()?'queen-side':null};}

/** The caller supplies an already legally replayed normalized completed game.
 * The exact pre-move FEN was derived through its full history by parseFrame;
 * no standalone user-supplied position or fabricated move is accepted by the
 * archive entry point. Legal options are independently enumerated at each
 * chosen root; no search, provider call or player identity is needed here. */
export function inspectStyleGame(game,context,{phase=null,clockBand=null,clockThresholdSeconds=60,recordedClockRows=null}={}){
  if(!game?.complete||!Array.isArray(game.plies)||game.plies.length<1||game.plies.length>1000||!['white','black'].includes(context?.color)||phase!==null&&!phases.has(phase)||clockBand!==null&&!bands.has(clockBand)||!Number.isSafeInteger(clockThresholdSeconds)||clockThresholdSeconds<1||clockThresholdSeconds>3600)
    throw TypeError('Use a validated completed game, selected color and supported style scope.');
  const turn=context.color==='white'?'w':'b';
  const clocks=clockBand?(recordedClockRows??new Map(careerClockRows(game,turn).map(c=>[c.ply,c.remainingBefore]))):null;
  const isClockEligible=move=>{if(!clockBand)return true;const clock=clocks.get(move.ply);
    return clockBand==='unknown'?clock==null:Number.isFinite(clock)&&(clockBand==='below'?clock<clockThresholdSeconds:clock>=clockThresholdSeconds);};
  const eligible=game.plies.filter(m=>m.turn===turn&&(!phase||careerPhase(m.ply,m.before)===phase)&&isClockEligible(m));
  const sample=spreadStyleIndices(eligible.length,STYLE_LIMITS.ownRootsPerGame).map(index=>eligible[index]);
  const roots=sample.map(move=>{
    const b=new Chess(move.before),legal=b.moves({verbose:true});
    const played=legal.find(m=>toUci(m)===move.uci);
    if(!played||played.san!==move.san||played.color!==turn)throw Error('Recorded style choice did not match its legal root.');
    const choices=legal.map(moveFeatures),actual=moveFeatures(played),openingApplicable=game.startFen===DEFAULT_POSITION&&move.ply<=20;
    return {ply:move.ply,phase:careerPhase(move.ply,move.before),legalCount:legal.length,inCheck:b.isCheck(),
      options:{capture:{count:choices.filter(x=>x.capture).length,chosen:actual.capture},check:{count:choices.filter(x=>x.check).length,chosen:actual.check},
        forcing:{count:choices.filter(x=>x.capture||x.check).length,chosen:actual.capture||actual.check},
        openingCastle:openingApplicable?{count:choices.filter(x=>x.castle).length,chosen:Boolean(actual.castle),side:actual.castle}:null}};
  });
  return {context:{source:context.source,timeClass:context.timeClass,rated:context.rated??null,color:context.color,opponentRelativeBand:oppositionBand(context.relativeRating)},
    eligibleRoots:eligible.length,roots};
}
const blank=()=>({applicablePositions:0,unavailablePositions:0,mandatoryPositions:0,optionalPositions:0,optionalChosen:0,recordedChosen:0,optionalAlternativeShare:0,optionalGameIds:new Set(),kingSideChosen:0,queenSideChosen:0});
function accumulator(){return {games:new Set(),positions:0,singleLegalMovePositions:0,metrics:Object.fromEntries(METRICS.map(m=>[m,blank()]))};}
function addRoot(a,root,gameIndex){
  a.games.add(gameIndex);a.positions++;if(root.legalCount===1)a.singleLegalMovePositions++;
  for(const metric of METRICS){const choice=root.options[metric],m=a.metrics[metric];if(!choice)continue;
    m.applicablePositions++;if(choice.chosen)m.recordedChosen++;
    if(!choice.count)m.unavailablePositions++;
    else if(choice.count===root.legalCount)m.mandatoryPositions++;
    else{m.optionalPositions++;m.optionalGameIds.add(gameIndex);if(choice.chosen)m.optionalChosen++;m.optionalAlternativeShare+=choice.count/root.legalCount;}
    if(choice.chosen&&choice.side==='king-side')m.kingSideChosen++;if(choice.chosen&&choice.side==='queen-side')m.queenSideChosen++;
  }
}
function shape(a){return {games:a.games.size,positions:a.positions,singleLegalMovePositions:a.singleLegalMovePositions,
  metrics:Object.fromEntries(METRICS.map(k=>{const m=a.metrics[k],{optionalAlternativeShare,optionalGameIds,kingSideChosen,queenSideChosen,...counts}=m;
    return [k,{...counts,optionalDistinctGames:optionalGameIds.size,optionalChoicePercentage:ratio(m.optionalChosen,m.optionalPositions),
      meetsOptionalSampleFloor:optionalGameIds.size>=STYLE_LIMITS.minContextGames&&m.optionalPositions>=STYLE_LIMITS.minContextRoots,
      meanQualifyingLegalAlternativeSharePercentage:ratio(optionalAlternativeShare,m.optionalPositions),
      ...(k==='openingCastle'?{kingSideChosen,queenSideChosen}:{})}];}))};}

/** Aggregate bounded root observations for a conversation; never send raw
 * PGNs, FENs, handles, opponent IDs, or arbitrary opening labels. */
export function summarizeStyleEvidence(samples,{selectedGames=samples.length,requestedSampleGames=samples.length,selectedOwnMoves=null,rejectedSampleGames=0,phase=null,clockBand=null,clockThresholdSeconds=60,replayPlies=null}={}){
  const all=accumulator(),groups=new Map();let eligibleRoots=0;
  for(const [i,sample] of samples.entries()){
    eligibleRoots+=sample.eligibleRoots;
    for(const root of sample.roots){
      addRoot(all,root,i);const context={...sample.context,phase:root.phase},key=JSON.stringify(context);
      if(!groups.has(key))groups.set(key,{context,acc:accumulator()});
      addRoot(groups.get(key).acc,root,i);
    }
  }
  const available=[...groups.values()].filter(g=>g.acc.games.size>=STYLE_LIMITS.minContextGames&&g.acc.positions>=STYLE_LIMITS.minContextRoots)
    .sort((a,b)=>b.acc.positions-a.acc.positions||JSON.stringify(a.context).localeCompare(JSON.stringify(b.context)));
  const contextGroups=available.slice(0,STYLE_LIMITS.contextGroups).map(g=>({context:g.context,...shape(g.acc)}));
  return {method:'legal-choice-opportunities-v1',status:METRICS.some(k=>all.metrics[k].optionalPositions>0)?'observed-sample':'insufficient-evidence',
    scope:{phase,clockBand,clockThresholdSeconds:clockBand&&clockBand!=='unknown'?clockThresholdSeconds:null},
    coverage:{selectedGames,selectedOwnMoves,requestedSampleGames,replayedSampleGames:samples.length,rejectedSampleGames,
      gamesWithSampledRoots:all.games.size,eligibleRootsWithinReplayedGames:eligibleRoots,sampledRoots:all.positions,replayPlies,
      gameSampleCap:STYLE_LIMITS.games,rootCapPerGame:STYLE_LIMITS.ownRootsPerGame,replayPlyCap:STYLE_LIMITS.replayedPlies,
      selection:'Evenly spaced chronological game ranks after archive filters (undated last, stable game key breaks ties), then evenly spaced own move ranks in each replay that match phase/clock; not a random or exhaustive sample.'},
    overall:shape(all),contextGroups,contextCoverage:{observedStrata:groups.size,meetingMinima:available.length,returnedStrata:contextGroups.length,
      omittedStrata:groups.size-contextGroups.length,minGames:STYLE_LIMITS.minContextGames,minRoots:STYLE_LIMITS.minContextRoots},
    meaning:'Capture and direct check/mate are separate recorded choices. Opening castling is applicable only in standard-start games through ply 20. An optional position has at least one qualifying and one non-qualifying legal move; mandatory and unavailable positions are not preference evidence. Optional choice percentages divide selected choices by optional positions. Mean qualifying share describes legal option geometry, not a random-human baseline or skill. A check/capture can be good, bad, forced tactically, or defensive. Compare similarly scoped context groups only when both metrics meet the stated optional-root and distinct-game minima (a descriptive floor, not statistical proof). Opponent strength, clock, phase, precise position, opening, game length and selection still confound behavior. No personality, aggression rating, skill score, intentional preference or causal inference.'};
}

/** Called only from the explicit style focus on the already filtered private
 * archive. Full archive totals come from the normal query; sample PGNs are
 * fetched only for evenly spaced ranks and stay in the helper. The cumulative
 * replay cap is enforced on the selected metadata before reading any PGN. */
export function collectArchiveChoiceSamples(db,{where,params,selectedGames,selectedOwnMoves,phase,clockBand,clockThresholdSeconds},inspect,{includeTimingContext=false}={}){
  const ranks=spreadStyleIndices(selectedGames,STYLE_LIMITS.games).map(i=>i+1);
  const metadata=ranks.length?db.prepare(`WITH ranked AS (SELECT job,gkey,row_number() OVER(ORDER BY played_at IS NULL,played_at,gkey) rn FROM career_archive_games WHERE ${where})
    SELECT g.job,g.gkey,g.source,g.time_class,g.rated,g.color,g.relative_rating,g.half_moves${includeTimingContext?',g.opening_key,g.played_at':''} FROM ranked r JOIN career_archive_games g USING(job,gkey)
    WHERE r.rn IN (${ranks.map(()=>'?').join(',')}) ORDER BY r.rn`).all(...params,...ranks):[];
  const sum=rows=>rows.reduce((n,g)=>n+g.half_moves,0);let chosen=metadata;
  for(let cap=metadata.length;sum(chosen)>STYLE_LIMITS.replayedPlies&&cap>0;){cap--;chosen=cap?spreadStyleIndices(metadata.length,cap).map(i=>metadata[i]):[];}
  const sampleRows=[];let rejectedSampleGames=0,replayPlies=0;
  const get=db.prepare('SELECT pgn FROM career_archive_games WHERE job=? AND gkey=?');
  const getClocks=clockBand||includeTimingContext?db.prepare('SELECT ply,remaining'+(includeTimingContext?',elapsed,relative_budget,reason':'')+' FROM career_archive_clocks WHERE job=? AND gkey=?'):null;
  for(const row of chosen){
    try{
      const pgn=get.get(row.job,row.gkey)?.pgn;
      if(typeof pgn!=='string'||Buffer.byteLength(pgn)>STYLE_LIMITS.gamePgnBytes)throw Error('Unavailable or oversized sampled completed game.');
      const frames=framePgn(pgn);if(frames.length!==1)throw Error('Invalid sampled game.');
      const game=parseFrame(frames[0],row.source);replayPlies+=game.plies.length;
      if(!game.complete||game.plies.length!==row.half_moves)throw Error('Inconsistent sampled game.');
      const indexedRows=getClocks?getClocks.all(row.job,row.gkey):null;
      const recordedClockRows=indexedRows?new Map(indexedRows.map(c=>[c.ply,c.remaining])):null;
      sampleRows.push(inspect(game,{source:row.source,timeClass:row.time_class,rated:row.rated===null?null:!!row.rated,color:row.color,relativeRating:row.relative_rating},
        {phase,clockBand,clockThresholdSeconds,recordedClockRows,...(includeTimingContext?{indexedClockRows:indexedRows,archiveRow:row}:{})}));
    }catch{rejectedSampleGames++;}
  }
  return {samples:sampleRows,summaryOptions:{selectedGames,selectedOwnMoves,requestedSampleGames:chosen.length,rejectedSampleGames,phase,clockBand,clockThresholdSeconds,replayPlies},initialGameSample:metadata.length,gameRanksThinned:metadata.length-chosen.length};
}
export function archiveStyleEvidence(db,scope){
  const collected=collectArchiveChoiceSamples(db,scope,inspectStyleGame);
  const result=summarizeStyleEvidence(collected.samples,collected.summaryOptions);
  result.coverage.initialGameSample=collected.initialGameSample;result.coverage.gameRanksThinned=collected.gameRanksThinned;
  return result;
}
