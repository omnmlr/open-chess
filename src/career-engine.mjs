import {Chess} from 'chess.js';
import * as stockfish from './engine.mjs';
const {analyzePlayed,analyzePosition}=stockfish;
import {careerGameKey,selectCareerGames} from './career-history.mjs';
import {archivePlayedTime} from './archive-index.mjs';
import {selectDecisions} from './career-sampling.mjs';
import {practicalDeterioration} from './career-coaching-evidence.mjs';
import {careerPhase,careerTimeClass} from './career-clocks.mjs';
import {digest} from './history.mjs';
import {reviewMoveMotifs,proveImmediateDefense} from './review-tactical-geometry.mjs';
import {normalizePositionFocus,focusedCareerMoves} from './career-position-focus.mjs';
import {playedExchangeFact,playedReplyFact} from './career-pattern-facts.mjs';

// Only the actual in-process analyzer can issue an evidence receipt. Serialized
// data sent by an assistant or user is never trusted as a measured evaluation.
const issued=new WeakMap();
const playerKey=x=>typeof x==='string'?x.trim().normalize('NFC').toLowerCase():'';
function integer(x,min,max,name){if(!Number.isSafeInteger(x)||x<min||x>max)throw new RangeError(`${name} must be ${min}–${max}`);}
const replayDigest=g=>digest(JSON.stringify([g.startFen,g.result,g.plies.map(x=>x.uci)]));
function expected(wdl){return wdl&&wdl.win+wdl.draw+wdl.loss===1000?(wdl.win+wdl.draw/2)/1000:null;}
function cp(score){return score?.kind==='cp'&&score.bound==='exact'&&Number.isFinite(score.value)?score.value:null;}
function mate(score){return score?.kind==='mate'&&score.bound==='exact'&&Number.isFinite(score.value)?score.value:null;}
function missingMate(best,forced){
  return best?.kind==='mate'&&best.bound==='exact'&&best.value>0&&forced?.bound==='exact'&&!(forced.kind==='mate'&&forced.value>0);
}
const flag=g=>{const text=(g.headers?.Termination??'').trim();const winner=g.result==='1-0'?g.headers?.White:g.result==='0-1'?g.headers?.Black:null;return /^(?:time forfeit|time forfeiture)$/i.test(text)||!!winner&&playerKey(text)===playerKey(winner+' won on time');};
const loss=(g,turn)=>turn==='w'?g.result==='0-1':g.result==='1-0';
function targetTurn(g,person){const w=playerKey(g.headers?.White)===person,b=playerKey(g.headers?.Black)===person;return w===b?null:w?'w':'b';}

/** Local opt-in bounded Stockfish analysis, always of completed games only.
 * Omits non-exact/unstable comparisons rather than treating them as zero loss.
 * Pool rotation and targeted decisions; use a larger, explicit
 * local budget to cover all player moves. Never expose these knobs on anonymous
 * shared HTTP without tighter operator-controlled admission and deadlines. */
export async function analyzeCareerGames({games,player,from,through,timeClasses,positionFocus,nodes=6000,maxGames=6,maxMoves=60,perGameMoves=10,enginePath,timeoutMs=60000,signal}={}){
  const selection=selectCareerGames({games,player,from,through,timeClasses}),focus=normalizePositionFocus(positionFocus);
  integer(nodes,1000,100000,'nodes');integer(maxGames,1,100,'maxGames');integer(maxMoves,1,1000,'maxMoves');integer(perGameMoves,1,1000,'perGameMoves');integer(timeoutMs,1000,300000,'timeoutMs');
  const started=performance.now(),wall=AbortSignal.timeout(timeoutMs),combined=signal?AbortSignal.any([signal,wall]):wall;
  signal?.throwIfAborted();
  const who=playerKey(player),groups=new Map();
  const isFlag=x=>!focus&&loss(x.g,x.turn)&&flag(x.g)&&x.g.endFen?.split(' ')[1]===x.turn;
  const keyFor=g=>JSON.stringify([g.source,careerTimeClass(g).name,g.source!=='pgn'&&typeof g.rated==='boolean'?g.rated:null]);
  for(const g of selection.games){
    const turn=targetTurn(g,who),id=careerGameKey(g);
    const key=keyFor(g);if(!groups.has(key))groups.set(key,[]);groups.get(key).push({g,id,turn});
  }
  for(const xs of groups.values())xs.sort((a,b)=>(archivePlayedTime(b.g)??0)-(archivePlayedTime(a.g)??0)||a.id.localeCompare(b.id));
  // Round-robin selection across pools prevents one pool's many more recent
  // games starving the other. Every selected move is from an actual player.
  let selected=[];
  // For unfiltered career analysis reserve at most half of chosen games for
  // exact terminal flag boards (one if only one slot). The rest retains
  // recent pool round-robin coverage, including positive counterexamples.
  const flagSlots=focus?0:Math.max(1,Math.floor(maxGames/2));
  const flagGroups=new Map([...groups].map(([key,xs])=>[key,xs.filter(isFlag)]));
  while(selected.length<flagSlots&&[...flagGroups.values()].some(xs=>xs.length)){
    for(const xs of flagGroups.values())if(xs.length&&selected.length<flagSlots)selected.push(xs.shift());
  }
  const targetedFlagGames=selected.length;
  const initialIds=new Set(selected.map(x=>x.id));
  for(const [key,xs] of groups){
    const remaining=xs.filter(x=>!initialIds.has(x.id));
    // Keep a non-flag counterexample when possible. With space for more
    // games in a pool, prefer the other color and a contrasting result.
    if(flagSlots&&remaining.length){
      const first=xs.find(x=>initialIds.has(x.id))??remaining[0];
      const outcome=x=>x.g.result==='1/2-1/2'?'draw':loss(x.g,x.turn)?'loss':'win';
      const contrast=x=>Number(x.turn!==first.turn)+2*Number(outcome(x)!==outcome(first));
      const head=remaining[0]===first?remaining.shift():null;
      remaining.sort((a,b)=>Number(isFlag(a))-Number(isFlag(b))||contrast(b)-contrast(a));
      if(head)remaining.unshift(head);
    }
    groups.set(key,remaining);
  }
  while(selected.length<maxGames&&[...groups.values()].some(xs=>xs.length)){
    for(const xs of groups.values())if(xs.length&&selected.length<maxGames)selected.push(xs.shift());
  }
  const findings=new Map();let searches=0,processes=0,requestedNodes=0,reportedNodes=0,attempted=0,measured=0,errors=0,stopped=null,finals=0,engineName=null;
  const batchAvailable=typeof stockfish.analyzeSelectedMovesBatch==='function'&&nodes<=50000;
  const jobs=[];
  let eligibleDecisionPositions=0,gamesWithEligiblePositions=0,plannedDecisionPositions=0,plannedFinalPositions=0,attemptedFinalPositions=0;
  for(const item of selected){
    const choices=focusedCareerMoves(item.g,item.turn,focus),queue=choices.slice(0,perGameMoves),
      final=isFlag(item);
    eligibleDecisionPositions+=choices.length;gamesWithEligiblePositions+=Number(choices.length>0);plannedDecisionPositions+=queue.length;plannedFinalPositions+=Number(final);
    jobs.push({item,queue,final});
  }
  // Allocate the actual decision budget after reserving terminal slots.
  // Keep selection spread across each game's full eligible range rather than
  // merely dropping the latest decisions when a terminal consumes a slot.
  let slots=Math.max(0,maxMoves-plannedFinalPositions);
  const capacities=jobs.map(()=>0);
  while(slots>0&&jobs.some((j,i)=>capacities[i]<j.queue.length)){
    for(const [i,j] of jobs.entries())if(slots>0&&capacities[i]<j.queue.length){capacities[i]++;slots--;}
  }
  for(const [i,j] of jobs.entries()){
    const full=focusedCareerMoves(j.item.g,j.item.turn,focus),n=capacities[i];
    j.queue=selectDecisions(j.item.g,j.item.turn,full,n,{flag:j.final,focused:!!focus});
  }
  plannedDecisionPositions=capacities.reduce((n,x)=>n+x,0);
  // Interleave selected games in small batches, so a global budget does not
  // systematically over-sample the first game. Reserve final flag positions
  // before decisions and report their separate coverage.
  const jobsLeft=()=>jobs.some(j=>j.queue.length||j.final);
  while(jobsLeft()&&attempted<maxMoves){
    for(const job of (jobs.some(j=>j.final)?jobs.filter(j=>j.final):jobs)){
      if(compoundAborted())break;
      if(attempted>=maxMoves)break;
      if(!job.queue.length&&!job.final)continue;
      const {g,id,turn}=job.item;
      if(batchAvailable&&job.queue.length&&!job.final){
        const batch=job.queue.splice(0,Math.min(8,maxMoves-attempted,job.queue.length));
        attempted+=batch.length;
        try{
          const run=await stockfish.analyzeSelectedMovesBatch({fen:g.startFen,moves:g.plies.map(x=>x.uci),selectedPlies:batch.map(x=>x.ply),enginePath,nodes,signal:combined,timeoutMs:remaining()});
          processes+=run.resources.processes;searches+=run.resources.searches;requestedNodes+=nodes*run.resources.searches;reportedNodes+=run.resources.completedSearchNodes;
          for(const comparison of run.comparisons){const move=batch.find(x=>x.ply===comparison.ply);record(job.item,decision(g,move,comparison));measured++;}
          if(run.stopError){if(compoundAborted())break;errors++;if(errors>=3){stopped='engine-unavailable-or-repeated-errors';break;}}
        }catch(error){if(compoundAborted())break;errors++;if(errors>=3){stopped='engine-unavailable-or-repeated-errors';break;}}
        continue;
      }
      const final=job.final,move=final?null:job.queue.shift();
      if(final){job.final=false;attemptedFinalPositions++;}
      attempted++;
      try{
        let finding;
        if(final){
          const r=await analyzePosition({fen:g.startFen,moves:g.plies.map(x=>x.uci),enginePath,nodes,multiPv:1,signal:combined,timeoutMs:remaining()});
          const value=cp(r.bestMoveEvidence?.score),mateValue=mate(r.bestMoveEvidence?.score);
          if(value!==null||mateValue!==null){const sign=r.bestMoveEvidence.score.perspective===(turn==='w'?'white':'black')?1:-1;
            finding={ply:g.plies.length+1,phase:careerPhase(g.plies.length+1,g.endFen),bestCp:value===null?null:sign*value,bestMate:mateValue===null?null:sign*mateValue,cpLoss:null,finalPosition:true,fen:g.endFen};finals++;
          }
          if(r.resources){searches++;processes++;requestedNodes+=r.resources.requestedNodes;reportedNodes+=r.resources.reportedNodes;engineName??=r.engine?.name??null;}
        } else {
          const r=await analyzePlayed({fen:g.startFen,moves:g.plies.slice(0,move.ply-1).map(x=>x.uci),played:move.uci,enginePath,nodes,signal:combined,timeoutMs:remaining()});
          finding=decision(g,move,r);
          searches+=r.resources.searches;processes+=r.resources.searches;requestedNodes+=r.resources.requestedNodes;reportedNodes+=r.resources.reportedNodes;measured++;
        }
        if(finding)record(job.item,finding);
      }catch(error){
        if(compoundAborted())break;
        // No raw stderr, file paths or private PGN travel in a receipt.
        errors++;
        if(errors>=3){stopped='engine-unavailable-or-repeated-errors';break;}
      }
    }
    if(compoundAborted()||stopped)break;
  }
  function remaining(){return Math.max(1,Math.min(30_000,timeoutMs-Math.floor(performance.now()-started)));}
  function record({g,id,turn},finding){
    if(!findings.has(id))findings.set(id,{canonical:g.id,replay:replayDigest(g),turn,rows:[]});
    findings.get(id).rows.push(finding);
  }
  function decision(g,move,r){
    engineName??=r.best.engine?.name??null;
    const s=r.best?.bestMoveEvidence?.score,f=r.forced?.bestMoveEvidence?.score;
    // UCI one-sided evidence is only a lower bound on relative bounded
    // search estimates; never convert to exact cp/WDL or persist blindly.
    const boundedLossOnly=s?.kind==='cp'&&f?.kind==='cp'&&s?.perspective===f?.perspective&&
      r.best?.fen===r.forced?.fen&&r.best?.bestMove!==move.uci&&
      ['exact','lowerbound'].includes(s.bound)&&['exact','upperbound'].includes(f.bound)&&
      (s.bound!=='exact'||f.bound!=='exact')&&Number.isFinite(s.value)&&Number.isFinite(f.value)&&s.value>=f.value
      ?{lossAtLeastCp:s.value-f.value,best:{value:s.value,bound:s.bound},played:{value:f.value,bound:f.bound},perspective:s.perspective}:null;
    const eb=expected(r.best?.bestMoveEvidence?.wdl),ef=expected(r.forced?.bestMoveEvidence?.wdl);
    const expectedScoreLoss=s?.bound==='exact'&&f?.bound==='exact'&&eb!==null&&ef!==null&&eb>=ef?eb-ef:null;
    const legalMoves=new Chess(move.before).moves({verbose:true}),immediate=legalMoves.filter(x=>x.san.endsWith('#'));
    const mateInOneOpportunity=immediate.length>0,mateInOneHandled=mateInOneOpportunity&&move.san.endsWith('#');
    const bestLine=r.best.bestMoveEvidence?.pv?.slice(0,8)??[];
    const motifCandidates=[];
    // Only record a motif in a *different* better candidate when a measured
    // loss supports inspecting it. The engine has already replay-verified this
    // line in game context. Geometry at the same FEN is not a forced tactic.
    if(r.best.bestMove!==move.uci&&(r.cpLoss>=100||expectedScoreLoss>=0.1)&&bestLine.length){
      try{for(const m of reviewMoveMotifs({fen:move.before,line:bestLine}).motifs)if(!motifCandidates.includes(m.kind))motifCandidates.push(m.kind);}catch{/* Geometry unavailable for this line. */}
    }
    let immediateDefenseFailure=null;
    // Trigger an actual rule-based proof only when the forced move's exact
    // mate score or replayed PV suggests an opponent mate in one.
    const playedLine=r.forced?.bestMoveEvidence?.san??[];
    if((mate(f)===-1||playedLine[1]?.endsWith('#'))&&legalMoves.length<=80){
      try{
        const proof=proveImmediateDefense({fen:g.startFen,moves:g.plies.slice(0,move.ply-1).map(x=>x.uci),played:move.uci});
        if(proof.status==='exact-enumeration')immediateDefenseFailure=proof.safeMoves.length>0&&proof.played.opponentMates.length>0;
      }catch{/* No verified proof: leave unknown. */}
    }
    const seriousLoss=r.cpLoss>=100||expectedScoreLoss>=0.1||mateInOneOpportunity&&!mateInOneHandled||missingMate(s,f)||immediateDefenseFailure===true;
    const exchange=playedExchangeFact(g,move),reply=playedReplyFact(g,move,seriousLoss);
    return {ply:move.ply,phase:careerPhase(move.ply,move.before),fen:move.before,playedSan:move.san,playedUci:move.uci,bestSan:r.best.bestSan,bestUci:r.best.bestMove,
      playedExchange:exchange?{plies:exchange.plies,nominalMaterialChangeCp:exchange.nominalMaterialChangeCp,truncated:exchange.truncated}:null,
      actualReplyMotifs:reply?.tags??null,
      bestLine:r.best.bestMoveEvidence?.san?.slice(0,8)??[],bestCp:cp(s),bestMate:mate(s),
      bestExpected:s?.bound==='exact'?eb:null,playedCp:cp(f),playedMate:mate(f),playedExpected:f?.bound==='exact'?ef:null,
      boundOnlyComparison:boundedLossOnly,motifCandidates,immediateDefenseFailure,cpLoss:Number.isFinite(r.cpLoss)?r.cpLoss:null,expectedScoreLoss,
      missedMate:mateInOneOpportunity&&!mateInOneHandled||missingMate(s,f),mateInOneOpportunity,mateInOneHandled,
      immediateMates:immediate.map(x=>x.san).slice(0,8),immediateMateUci:immediate.map(x=>x.from+x.to+(x.promotion??'')),legalMoves:legalMoves.length,finalPosition:false};
  }
  function compoundAborted(){if(combined.aborted){stopped=signal?.aborted?'cancelled':'wall-time-budget';return true;}return false;}
  const receipt=Object.freeze({kind:'career-stockfish-receipt',requestedNodesPerSearch:nodes,eligibleGames:selection.games.length,selectedGames:selected.length,measuredGames:findings.size,
    positionFocus:focus,targetedFlagGames,gamesWithEligiblePositions,eligibleDecisionPositions,plannedDecisionPositions,plannedFinalPositions,attemptedFinalPositions,attemptedPositions:attempted,measuredMoves:measured,measuredFinalPositions:finals,searches,processes,requestedNodes,reportedNodes,errors,engine:typeof engineName==='string'?engineName.replace(/[\x00-\x1f\x7f]/g,'').slice(0,120):null,batchReuse:batchAvailable,
    elapsedMs:Math.round(performance.now()-started),stopReason:stopped??(!plannedDecisionPositions&&!plannedFinalPositions?'no-matching-positions':jobsLeft()?'position-budget':measured+finals<attempted?'selected-positions-partial':'selected-positions-finished'),
    resourceScope:'Completed search counters; scheduled positions may include uncompleted work if the budget expires.',
    method:'same-root best/played exact comparisons, bounded per search; '+(focus?'targeted phase/observed pre-move clock sample; ':'')+'selected completed game sample (unfiltered: flag targets plus recent pool selection, terminal boards first; neutral, longest observed and forcing-sequence probes where space permits, including decisions before actual forcing replies. Retrospective selection is not a random sample), no guaranteed exhaustive history'});
  issued.set(receipt,{who,findings});return receipt;
}

/** Produce drills from real measured completed-game mistakes. The default
 * excludes the reference move/line, even from the generated id. Exact mate
 * exercises can be graded; a bounded engine candidate is only a comparison
 * reference, not the sole acceptable human solution. */
export function extractCareerDrills({games,player,engineEvidence,includePrivateSolutions=false,limit=6}={}){
  integer(limit,1,12,'drill limit');
  const measured=readCareerEngineEvidence(engineEvidence,{games,player}),items=[],seen=new Set();
  for(const [gameId,rows] of measured){
    for(const row of rows){
      if(row.finalPosition)continue;
      const mate=row.mateInOneOpportunity&&!row.mateInOneHandled;
      if(!mate&&!practicalDeterioration(row)&&!row.immediateDefenseFailure)continue;
      const kind=mate?'mate-in-one':'candidate-comparison',key=kind+'|'+row.fen.split(' ').slice(0,4).join(' ');
      if(seen.has(key))continue;seen.add(key);
      const item={id:'career-'+digest(key).slice(0,24),gameId,ply:row.ply,fen:row.fen,phase:row.phase,kind,
        motif:mate?'mate-in-one':'candidate-move',goal:mate?'Find a legal move that delivers immediate checkmate.':'Choose a candidate move and explain the strongest reply you anticipate, then compare it with bounded Stockfish evidence.',
        hint:mate?'Look for forcing checks.':'Check the opponent’s checks, captures and threats.',
        practiceOnly:true,evidence:mate?'Verified legal mate in one was missed in this completed game.':row.immediateDefenseFailure?'The move allowed an avoidable mate in one.':'The bounded same-root comparison showed a practical deterioration.',
        ...(!includePrivateSolutions?{}:mate?{solutions:[...row.immediateMateUci]}:{reference:{uci:row.bestUci,san:row.bestSan,line:row.bestLine}})};
      items.push(item);
    }
  }
  return items.sort((a,b)=>Number(b.kind==='mate-in-one')-Number(a.kind==='mate-in-one')).slice(0,limit);
}

export function readCareerEngineEvidence(receipt,{games,player}={}){
  if(receipt===undefined)return new Map();
  const e=issued.get(receipt);
  if(!e||!Array.isArray(games)||e.who!==playerKey(player))throw new TypeError('Engine evidence must come from an actual current OpenChess career analysis for this player.');
  const out=new Map();
  for(const g of games){if(!g||!Array.isArray(g.plies))continue;const key=careerGameKey(g),x=e.findings.get(key);if(x?.canonical===g.id&&x.replay===replayDigest(g)&&x.turn===targetTurn(g,e.who))out.set(key,structuredClone(x.rows));}
  return out;
}
