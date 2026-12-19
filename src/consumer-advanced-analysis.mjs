import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {DEFAULT_POSITION} from 'chess.js';
import {analyzePlayedPageBatch,analyzePosition,checkedPosition,boundedInteger} from './engine.mjs';
import {framePgn,parseFrame} from './history.mjs';
import {describePosition,traceVariations} from './position-evidence.mjs';
import {createReplay} from './rules.mjs';

// Concise, stateless consumer workflows. A page is a receipt for only the
// analyzed plies in that page; it does not imply completion of earlier pages.
export const ADVANCED_LIMITS=Object.freeze({pgnBytes:64*1024,maxGamePlies:1000,
  defaultPageSize:4,maxPageSize:8,maxNodes:50_000,defaultNodes:8_000,
  timeoutMs:8_000,maxTimeoutMs:30_000,maxHistory:512,variationPlies:12});

export class AdvancedAnalysisError extends Error {
  constructor(code,message){super(message);this.name='AdvancedAnalysisError';this.code=code;}
}
const fail=(code,message)=>new AdvancedAnalysisError(code,message);
const color=fen=>fen.split(' ')[1]==='w'?'white':'black';
const safeEngine=name=>typeof name==='string'?name.replace(/[\x00-\x1f\x7f]/g,'').slice(0,128):null;
const cancellation=signal=>{if(signal?.aborted)throw fail('cancelled','Analysis cancelled; no work was saved.');};
function permitted(input){
  if(input?.permitted!==true)throw fail('not_permitted','Use analysis only for completed games and authorized offline study, not competitive games in progress.');
}
function limits(runtime){
  return {nodes:boundedInteger(runtime.nodes??ADVANCED_LIMITS.defaultNodes,'nodes',1000,ADVANCED_LIMITS.maxNodes),
    timeoutMs:boundedInteger(runtime.timeoutMs??ADVANCED_LIMITS.timeoutMs,'timeoutMs',1,ADVANCED_LIMITS.maxTimeoutMs)};
}
function status(error,wall,signal){
  cancellation(signal);
  if(wall.aborted||/timed out/i.test(error?.message??''))return 'timeout';
  if(/analysis busy/i.test(error?.message??''))return 'busy';
  return 'unavailable';
}
function searchError(code){return fail(code,{timeout:'The engine exceeded its review time budget.',
  busy:'The engine is busy. Retry after the current review ends.',unavailable:'The chess engine could not complete this search.'}[code]);}

/** Convert signed engine estimates and bounds to an explicitly named perspective. */
export function scoreForSide(score,side='white'){
  if(!score)return null;
  const flip=score.perspective!==side;
  const value=flip?-score.value:score.value;
  const bound=flip?({lowerbound:'upperbound',upperbound:'lowerbound'}[score.bound]??score.bound):score.bound;
  const prefix=bound==='lowerbound'?'≥ ':bound==='upperbound'?'≤ ':'';
  const signed=value>0?'+':'';
  return {kind:score.kind,value:Object.is(value,-0)?0:value,bound,perspective:side,
    label:prefix+(score.kind==='mate'?`Mate ${signed}${value}`:`${signed}${(value/100).toFixed(2)}`)};
}
function wdlForSide(wdl,side){
  if(!wdl)return null;
  const flip=wdl.perspective!==side;
  const result={win:flip?wdl.loss:wdl.win,draw:wdl.draw,loss:flip?wdl.win:wdl.loss,
    units:'per-mille',perspective:side};
  return {...result,expectedScore:(result.win+result.draw/2)/1000,
    basis:'engine self-play WDL estimate, not human win probability'};
}
function lineSummary(row,side=row?.score?.perspective){
  if(!row)return null;
  return {uci:row.pv[0],san:row.san[0],pv:row.pv.slice(0,ADVANCED_LIMITS.variationPlies),
    sanLine:row.san.slice(0,ADVANCED_LIMITS.variationPlies),score:scoreForSide(row.score,side),
    wdl:wdlForSide(row.wdl,side),depth:row.depth,nodes:row.nodes,
    ...(row.truncatedAtAutomaticTermination?{truncatedAtAutomaticTermination:row.truncatedAtAutomaticTermination}:{})};
}

/** Same-root bounded estimates. This is not a human accuracy or rating model. */
export function compareMoveEvidence(best,played){
  if(!best?.score||!played?.score||best.score.perspective!==played.score.perspective)
    return {status:'not-comparable',cpLoss:null,expectedScoreLoss:null,critical:null};
  const a=best.score,b=played.score;
  if(best===played)return {status:'same-returned-move',cpLoss:a.kind==='cp'?0:null,cpLossLowerBound:a.kind==='cp'?0:null,
    expectedScoreLoss:best.wdl?0:null,mateTransition:null,lostAdvantage:false,critical:null,
    interpretation:'The played move is the engine’s returned choice in this bounded search. Zero relative move difference is not proof of optimal play.'};
  const exact=a.bound==='exact'&&b.bound==='exact';
  const cpLoss=exact&&a.kind==='cp'&&b.kind==='cp'&&a.value>=b.value?a.value-b.value:null;
  const possibleLowerBound=a.kind==='cp'&&b.kind==='cp'&&a.bound!=='upperbound'&&b.bound!=='lowerbound'&&a.value>=b.value?a.value-b.value:null;
  const aw=wdlForSide(best.wdl,a.perspective),bw=wdlForSide(played.wdl,a.perspective);
  const unstable=exact&&a.kind==='cp'&&b.kind==='cp'&&b.value>a.value;
  // WDL values may be present alongside a bound, or disagree with centipawn
  // ordering at shallow depth. Neither supports a confident loss estimate.
  const expectedScoreLoss=exact&&!unstable&&aw&&bw&&aw.expectedScore>=bw.expectedScore
    ?Math.round((aw.expectedScore-bw.expectedScore)*10000)/10000:null;
  const mateTransition=exact&&a.kind==='mate'&&a.value>0&&!(b.kind==='mate'&&b.value>0)?'winning-mate-not-preserved':
    exact&&b.kind==='mate'&&b.value<0&&!(a.kind==='mate'&&a.value<0)?'played-line-allows-mate':null;
  const lostAdvantage=possibleLowerBound!==null&&a.value>=200&&b.value<100;
  const critical=mateTransition??(lostAdvantage?'large-advantage-not-preserved':
    cpLoss!==null&&cpLoss>=150?'large-centipawn-loss':possibleLowerBound!==null&&possibleLowerBound>=150?'large-centipawn-loss-lower-bound':
    expectedScoreLoss!==null&&expectedScoreLoss>=0.15?'large-expected-score-loss':null);
  return {status:!exact?'bounded':unstable?'unstable-search-order':a.kind!==b.kind?'different-score-kinds':'exact-estimates',
    cpLoss,cpLossLowerBound:possibleLowerBound,expectedScoreLoss,mateTransition,lostAdvantage,critical,
    interpretation:'Heuristic flag from limited same-root engine searches; deeper verification may change it.'};
}
/** Select the deepest common retained exact rank-one frame for the actual
 * returned root moves. Do not select a shallower frame because its ordering
 * happens to be favorable. A checkmate search may resolve at shallow depth;
 * otherwise depth below five is not used for derivative move-quality metrics.
 * Final returned PV/score evidence remains unchanged.
 */
export function commonExactScoringFrame(data,best,played,tactical){
  const finalComparison=compareMoveEvidence(best,played);
  if(best.score.bound==='exact'&&played.score.bound==='exact'&&best.wdl&&played.wdl&&
    finalComparison.status!=='unstable-search-order'&&finalComparison.expectedScoreLoss!==null)return null;
  const a=data.best.bestMoveExactFrames??[],b=data.forced.bestMoveExactFrames??[];
  // Exact rules prove immediate mate, independently of search depth. A
  // solved mate can make UCI report hundreds of rapidly repeated iterations
  // and no matching achieved depth. Pair its actual exact WDL receipt with
  // the deepest retained exact estimate for the other returned root move;
  // label the distinct achieved depths rather than inventing a common one.
  const bestMateProven=tactical?.kind==='missed-mate-in-one'&&best.score.kind==='mate'&&best.score.value===1&&
    best.score.bound==='exact'&&best.wdl&&tactical.legalMates.some(m=>m.uci===best.pv[0]);
  const playedMateProven=tactical?.kind==='played-move-allows-immediate-mate'&&played.score.kind==='mate'&&played.score.value===-1&&
    played.score.bound==='exact'&&played.wdl&&tactical.opponentMates.length>0;
  const exactMatePair=bestMateProven&&b[0]?.depth>=5?[best,b[0]]:
    playedMateProven&&a[0]?.depth>=5?[a[0],played]:null;
  if(exactMatePair){
    const [x,y]=exactMatePair;
    return {basis:'Immediate mating continuation independently proved by legal enumeration; paired with the other actual returned root move’s deepest retained exact finite-depth estimate. Achieved depths differ.',
      achievedDepth:null,bestDepth:x.depth,playedDepth:y.depth,best:lineSummary(x),played:lineSummary(y),comparison:compareMoveEvidence(x,y)};
  }
  const right=new Map(b.map(row=>[row.depth,row]));
  const paired=a.filter(row=>right.has(row.depth)).sort((x,y)=>y.depth-x.depth)[0];
  if(!paired)return null;
  const candidate=data.best===data.forced?paired:right.get(paired.depth);
  if(paired.depth<5&&paired.score.kind!=='mate'&&candidate.score.kind!=='mate')return null;
  return {basis:'Deepest common achieved exact primary frame for the actual returned root moves; final reported bounds remain separate. No hypothetical human outcome or deeper optimality claim.',
    achievedDepth:paired.depth,best:lineSummary(paired),played:lineSummary(candidate),comparison:compareMoveEvidence(paired,candidate)};
}

function parseCompleted(pgn){
  if(typeof pgn!=='string'||!pgn.trim()||Buffer.byteLength(pgn)>ADVANCED_LIMITS.pgnBytes)
    throw fail('invalid_pgn','Provide a PGN of exactly one completed standard game, up to 64 KiB.');
  try{
    const frames=framePgn(pgn);
    if(frames.length!==1)throw fail('invalid_pgn','Provide exactly one completed standard game.');
    const g=parseFrame(frames[0]);
    if(!g.complete)throw fail('unfinished_game','Review only a completed game with a recorded result.');
    return {startFen:g.startFen,plies:g.plies,result:g.result};
  }catch(e){if(e instanceof AdvancedAnalysisError)throw e;throw fail('invalid_pgn','The PGN could not be replayed as one legal completed game (up to 1,000 plies).');}
}
function rowPosition(ply,fen,lastMove,san){return {ply,fen,turn:color(fen),lastMove,uci:lastMove,san};}
// Exact, local rule evidence: a legal mating move from a position. This
// does not infer deeper forced mating sequences from a search score. Respect
// automatic termination (including the full game repetition ledger).
function matingMoves(replay){
  if(replay.terminal())return [];
  return replay.board.moves({verbose:true}).filter(m=>m.san.endsWith('#'))
    .map(m=>({uci:m.from+m.to+(m.promotion??''),san:m.san}));
}
function immediateTacticsAtRoot(root,played,bestMove){
  const mateAtRoot=matingMoves(root);
  if(mateAtRoot.length&&!mateAtRoot.some(m=>m.uci===played))return {kind:'missed-mate-in-one',legalMates:mateAtRoot,
    basis:'Exhaustive legal mate-in-one enumeration at the pre-move board.'};
  if(bestMove===played)return null;
  const playedRoot=root.fork();playedRoot.play(played);const afterPlayed=matingMoves(playedRoot);
  if(!afterPlayed.length)return null;
  const alternative=root.fork();
  const action=alternative.play(bestMove),afterAlternative=matingMoves(alternative);
  if(afterAlternative.length)return null;
  return {kind:'played-move-allows-immediate-mate',opponentMates:afterPlayed,alternative:{uci:bestMove,san:action.san,opponentMates:afterAlternative},
    basis:'Legal mating replies after the played move; none after the engine alternative. This proves avoidance of immediate mate, not overall survival.'};
}
export function immediateTactics(fen,prefix,played,bestMove){
  const root=createReplay(fen);for(const m of prefix)root.play(m);
  return immediateTacticsAtRoot(root,played,bestMove);
}
function conciseFacts(fact){
  const sides={};
  for(const side of ['white','black']){
    const s=fact.sides[side];
    sides[side]={material:s.material,passedPawns:s.pawns.filter(p=>p.passed).map(p=>p.square),
      isolatedPawns:s.pawns.filter(p=>p.isolated).map(p=>p.square),doubledPawns:s.pawns.filter(p=>p.doubled).map(p=>p.square),
      bishopPair:s.oppositeColorBishopPair,kingFrontPawns:s.kingFront.filter(p=>p.friendlyPawn).map(p=>p.square),
      absolutePins:s.absolutePinGeometry};
  }
  return {turn:fact.turn,check:fact.check,terminal:fact.terminal,sides,
    legalMobility:{side:fact.legalMobility.side,moves:fact.legalMobility.moves},
    nonOccupiedFiles:Object.entries(fact.files).filter(([,x])=>x.status!=='pawn-occupied').map(([file,x])=>({file,status:x.status})),
    basis:'observable legal board geometry, not a causal strategic explanation'};
}
function criticalLineEvidence(fen,prefix,best,played){
  if(prefix.length>ADVANCED_LIMITS.maxHistory)return null;
  const traces=traceVariations({fen,moves:prefix,variations:[{id:'engine-alternative',uci:best.pv.slice(0,6)},
    {id:'played-move',uci:played.pv.slice(0,6)}]});
  return {root:conciseFacts(traces.root),lines:traces.variations.map(v=>({id:v.id,
    moves:v.plies.map(x=>x.san),events:v.plies.filter(x=>x.captured||x.promotion||/[+#]$/.test(x.san))
      .map(({ply,san,piece,captured,promotion})=>({ply,san,piece,captured,promotion})),
    changes:v.changes,end:{fen:v.end.fen,check:v.end.check,terminal:v.end.terminal,materialDifference:v.end.nominalMaterialDifference}})),
    basis:'Legal prefixes of the returned engine lines. The shown opponent responses are not necessarily forced, and shorter lines are not comparable by raw material changes.'};
}
function replayPositions(fen,prefix,row){
  const r=createReplay(fen);for(const move of prefix)r.play(move);
  const positions=[rowPosition(0,r.board.fen(),null,null)];
  for(const uci of row.pv.slice(0,ADVANCED_LIMITS.variationPlies)){
    const m=r.play(uci);positions.push(rowPosition(positions.length,r.board.fen(),uci,m.san));
  }
  return positions;
}

/** MultiPV and concrete legal-line differences for an offline position. */
export async function analyzeDeepPosition(input,runtime={}){
  permitted(input);cancellation(runtime.signal);
  const {fen=DEFAULT_POSITION,moves=[],multiPv=3}=input;
  if(!Array.isArray(moves)||moves.length>ADVANCED_LIMITS.maxHistory)throw fail('invalid_history','Provide at most 512 legal chronological history moves.');
  let checked;
  try{checked=checkedPosition(fen,moves);boundedInteger(multiPv,'multiPv',1,5);}catch{throw fail('invalid_position','Provide a standard-chess position, legal history and one to five alternatives.');}
  const {nodes,timeoutMs}=limits(runtime),wall=AbortSignal.timeout(timeoutMs);
  const signal=runtime.signal?AbortSignal.any([runtime.signal,wall]):wall;
  let data;
  try{data=await analyzePosition({fen,moves,nodes,multiPv,enginePath:runtime.enginePath,signal,timeoutMs});
    cancellation(runtime.signal);if(wall.aborted)throw Error('timed out');}
  catch(e){throw searchError(status(e,wall,runtime.signal));}
  const profile=runtime.searchProfile??{requestedLevel:'direct',requestedNodes:nodes,effectiveNodes:nodes,operatorNodeCap:nodes,maximumAvailableNodes:nodes,limitedByOperator:false};
  const configuredMultiPv=data.engine?.multiPv??0;
  const hasReportedNodes=data.resources?.hasReportedNodes===true;
  const searchProfile={...profile,executed:!data.terminal,requestedMultiPv:multiPv,searchedMultiPv:configuredMultiPv,
    configuredMultiPv,verifiedRankedAlternatives:data.lines.length,hasReportedNodes,
    rankingDepth:data.ranking?.depth??null,bestMoveDepth:data.bestMoveEvidence?.depth??null,
    reportedNodes:hasReportedNodes?data.resources.reportedNodes:null,wallMs:data.resources?.wallMs??null,
    engineAppliedWallLimitMs:data.resources?.wallLimitMs??null};
  const root=rowPosition(0,checked.board.fen(),null,null);
  const facts=conciseFacts(describePosition({fen,moves}));
  if(data.terminal)return {kind:'deep-position',positions:[root],terminal:data.terminal,alternatives:[],facts,searchProfile,
    summary:'This legal position is already terminal; no search was performed.'};
  // Coherent ranked frame and actual returned best move can differ after an
  // interrupted iteration. Show both, never synthesize missing rankings.
  const lines=data.lines;
  const alternatives=lines.map(line=>({...lineSummary(line),rank:line.rank,positions:replayPositions(fen,moves,line)}));
  const bestMove=lineSummary(data.bestMoveEvidence);
  if(bestMove){root.evaluation=scoreForSide(data.bestMoveEvidence.score,'white');root.variation=bestMove.sanLine;}
  const traces=lines.length?traceVariations({fen,moves,variations:lines.map(line=>({id:String(line.rank),uci:line.pv.slice(0,ADVANCED_LIMITS.variationPlies)}))}):null;
  for(let i=0;i<alternatives.length;i++){
    const trace=traces.variations[i];
    alternatives[i].boardEvidence={events:trace.plies.filter(p=>p.captured||p.promotion||/[+#]$/.test(p.san))
      .map(({ply,san,piece,captured,promotion})=>({ply,san,piece,captured,promotion})),changes:trace.changes,
      end:conciseFacts(trace.end)};
  }
  const separateBest=bestMove?{...bestMove,positions:replayPositions(fen,moves,data.bestMoveEvidence)}:null;
  return {kind:'deep-position',positions:[root],engine:safeEngine(data.engine?.name),actualBestMove:{uci:data.bestMove,san:data.bestSan,evidence:separateBest},
    alternatives,ranking:{...data.ranking,requested:multiPv,searched:configuredMultiPv,configured:configuredMultiPv},facts,resources:data.resources,searchProfile,
    summary:lines.length?'Legal principal variations and board changes at one root. Alternative ranking is from a coherent engine iteration; actual best move is separate. Scores are bounded estimates, not proofs. WDL models engine self-play, not this player’s odds.':
      'The engine returned a legal best move, but no coherent ranked alternatives. Do not infer an evaluation, a forced outcome, or a comparison from the missing lines.'};
}

/** Analyze each requested played move with matched same-root searches. Page
 * through the entire finished game, with explicit timeout / busy continuation.
 */
export async function reviewCompletedGamePage(input,runtime={}){
  permitted(input);cancellation(runtime.signal);
  const game=parseCompleted(input.pgn);
  const totalPlies=game.plies.length;
  const fromPly=boundedInteger(input.fromPly??1,'fromPly',1,totalPlies);
  const pageSize=boundedInteger(input.pageSize??ADVANCED_LIMITS.defaultPageSize,'pageSize',1,ADVANCED_LIMITS.maxPageSize);
  const {nodes,timeoutMs}=limits(runtime);
  const wall=AbortSignal.timeout(timeoutMs),signal=runtime.signal?AbortSignal.any([runtime.signal,wall]):wall;
  const deadline=performance.now()+timeoutMs;
  const moves=game.plies.map(p=>p.uci), target=Math.min(totalPlies,fromPly+pageSize-1);
  const gameFingerprint=createHash('sha256').update(JSON.stringify([game.startFen,moves,game.result])).digest('hex');
  const positionStartPly=fromPly-1;
  const prior=game.plies[positionStartPly-1];
  const positions=[rowPosition(positionStartPly,prior?.after??game.startFen,prior?.uci??null,prior?.san??null)];
  const moveEvidence=[];let stopReason=null,engine=null,reportedNodes=0,requestedNodes=0,searches=0;
  let batch;
  try{
    const remaining=Math.floor(deadline-performance.now());
    if(remaining<1||wall.aborted)throw Error('timed out');
    batch=await analyzePlayedPageBatch({fen:game.startFen,moves,fromPly,throughPly:target,nodes,
      enginePath:runtime.enginePath,signal,timeoutMs:remaining,retainExactEvidence:runtime.retainExactEvidence===true});
    cancellation(runtime.signal);
    if(batch.stopError)stopReason=status(batch.stopError,wall,runtime.signal);
    else if(wall.aborted)stopReason='timeout';
  }catch(e){stopReason=status(e,wall,runtime.signal);}
  // Reuse one forward historical replay for tactical evidence across this
  // page. Speculative alternatives fork independently from each exact root.
  // This avoids replaying an increasing late-game prefix for every move.
  const tacticalHistory=batch?.comparisons?.length?createReplay(game.startFen):null;
  let tacticalCursor=0;
  for(const data of batch?.comparisons??[]){
    cancellation(runtime.signal);
    const ply=data.ply,item=game.plies[ply-1];
    const best=data.best.bestMoveEvidence,played=data.forced.bestMoveEvidence;
    const comparison=compareMoveEvidence(best,played);
    const prefix=moves.slice(0,ply-1);
    while(tacticalCursor<ply-1)tacticalHistory.play(moves[tacticalCursor++]);
    const tactical=immediateTacticsAtRoot(tacticalHistory,item.uci,data.best.bestMove);
    const scoringEvidence=runtime.retainExactEvidence===true?commonExactScoringFrame(data,best,played,tactical):null;
    const criticalEvidence=tactical||comparison.critical?criticalLineEvidence(game.startFen,prefix,best,played):null;
    const row={ply,side:item.turn==='w'?'white':'black',turn:item.turn,uci:item.uci,san:item.san,before:item.before,after:item.after,
      best:lineSummary(best),played:lineSummary(played),comparison,tactical,criticalEvidence,resources:data.resources,
      ...(scoringEvidence?{scoringEvidence}:{})};
    moveEvidence.push(row);
    const position=positions.at(-1);
    position.evaluation=scoreForSide(best.score,'white');position.variation=row.best.sanLine;
    position.playedMove={uci:item.uci,san:item.san,evaluation:scoreForSide(played.score,'white'),comparison};
    positions.push(rowPosition(ply,item.after,item.uci,item.san));
    engine??=safeEngine(data.best.engine?.name);
    requestedNodes+=data.resources.requestedNodes;reportedNodes+=data.resources.reportedNodes;searches+=data.resources.searches;
  }
  cancellation(runtime.signal);
  const throughPly=fromPly+moveEvidence.length-1;
  const nextPly=throughPly<totalPlies?throughPly+1:null;
  if(!moveEvidence.length&&stopReason)throw searchError(stopReason);
  const criticalMoments=moveEvidence.filter(r=>r.tactical||r.comparison.critical)
    .map(r=>({ply:r.ply,side:r.side,san:r.san,kind:r.tactical?.kind??r.comparison.critical,tactical:r.tactical,cpLoss:r.comparison.cpLoss,cpLossLowerBound:r.comparison.cpLossLowerBound,
      expectedScoreLoss:r.comparison.expectedScoreLoss,bestSan:r.best.san,playedSan:r.played.san}));
  return {kind:'completed-game-review-page',gameFingerprint,result:game.result,totalPlies,fromPly,throughPly,nextPly,
    complete:fromPly===1&&nextPly===null,pageComplete:throughPly===target,stopReason,
    positionStartPly,positionEndPly:throughPly,startFen:game.startFen,endFen:game.plies.at(-1).after,
    positions,moveEvidence,criticalMoments,engine,coverage:{method:'same-root-played-move-page',totalPlies,
      analyzedPlies:moveEvidence.map(r=>r.ply-1),analyzedMovePlies:moveEvidence.map(r=>r.ply),requestedNodesPerSearch:nodes},
    resources:{searches,requestedNodes,reportedNodes,engineProcesses:batch?.resources.processes??0,
      engineIsolation:batch?.resources.isolation??null,wallMs:Math.round(timeoutMs-(deadline-performance.now())),
      scope:'completed comparisons only; a failed partial search may consume additional resources'},
    summary:`Reviewed moves ${fromPly}–${throughPly} of ${totalPlies} with matched same-root estimates. ${nextPly===null?(fromPly===1?'Full game covered.':'End reached; combine only verified consecutive pages with the same game fingerprint.'):`Continue at ply ${nextPly} for more coverage.`} Critical moments are page-local; exact immediate-mate evidence is distinguished from provisional search flags. The replay covers only this page, with absolute ply offsets; its chart is White-perspective.`};
}
