import {analyzePlayed,analyzePosition,checkedPosition} from './engine.mjs';
import {framePgn,parseFrame} from './history.mjs';

export const CONSUMER_REVIEW_LIMITS=Object.freeze({
  pgnBytes:32*1024, plies:200, searches:5, requestedNodesPerSearch:6000,
  timeoutMs:8000, variationPlies:8, comparisonHistoryPlies:1000,
});

// Keep operator profiles separate from inputs controlled by the assistant.
export const CONSUMER_SEARCH_NODES_MAX=50000;

export class ConsumerReviewError extends Error {
  constructor(code,message){
    super(message);
    this.name='ConsumerReviewError';
    this.code=code;
  }
}
const error=(code,message)=>new ConsumerReviewError(code,message);
const turnFromFen=fen=>fen.split(' ')[1]==='w'?'white':'black';
const terminalText=code=>({
  'checkmate':'Checkmate', 'stalemate':'Stalemate', 'insufficient-material':'Draw by insufficient material',
  'fivefold-repetition':'Draw by fivefold repetition','seventy-five-moves':'Draw by the seventy-five-move rule',
})[code]??'The position has already ended.';

function throwIfCancelled(signal){
  if(signal?.aborted)throw error('cancelled','Analysis was cancelled.');
}
function signals(caller){
  const wall=AbortSignal.timeout(CONSUMER_REVIEW_LIMITS.timeoutMs);
  return {wall,combined:caller?AbortSignal.any([caller,wall]):wall};
}
function formatScore({kind,value,perspective,bound}){
  const inequality=bound==='lowerbound'?'≥ ':bound==='upperbound'?'≤ ':'';
  const signed=value>0?'+':'';
  const estimate=kind==='mate'?'Mate '+signed+value:signed+(value/100).toFixed(2);
  return {kind,value,perspective,bound,label:inequality+estimate};
}
function enrich(row,result){
  const best=result.bestMoveEvidence;
  if(!best)return;
  row.evaluation=formatScore(best.score);
  row.variation=best.san.slice(0,CONSUMER_REVIEW_LIMITS.variationPlies);
}
async function engineReview({fen,moves,enginePath,caller,wall,combined,nodes}){
  try{
    const r=await analyzePosition({fen,moves,enginePath,signal:combined,
      nodes,multiPv:1,
      timeoutMs:CONSUMER_REVIEW_LIMITS.timeoutMs});
    throwIfCancelled(caller);
    if(wall.aborted)throw error('timeout','The chess engine exceeded its review time budget.');
    if(!r.terminal&&!r.bestMoveEvidence)throw error('unavailable','No engine evidence is available for this position.');
    return r;
  }catch(e){
    throwIfCancelled(caller);
    if(wall.aborted||/timed out/i.test(e?.message??''))throw error('timeout','The chess engine exceeded its review time budget.');
    if(e instanceof ConsumerReviewError)throw e;
    if(/analysis busy/i.test(e?.message??''))throw error('busy','The chess engine is busy. Try again after the current review finishes.');
    // Child-process messages, executable locations and raw input do not cross
    // the public boundary. The host may log a fixed code, never a game.
    throw error('unavailable','The chess engine could not complete this review.');
  }
}
function eligiblePgn(pgn){
  if(typeof pgn!=='string'||!pgn.trim()||Buffer.byteLength(pgn)>CONSUMER_REVIEW_LIMITS.pgnBytes)
    throw error('invalid_pgn','Provide a PGN of one completed standard chess game (up to 32 KiB).');
  try{
    const frames=framePgn(pgn);
    if(frames.length!==1)throw error('invalid_pgn','Provide exactly one completed standard chess game.');
    const frame=frames[0];
    const count=frame.moves.map(m=>m.replace(/^\d+\.(?:\.\.)?/,'').replace(/^[.]+/,'').replace(/[!?]+$/,''))
      .filter(m=>m&&!['1-0','0-1','1/2-1/2','*'].includes(m)).length;
    if(count>CONSUMER_REVIEW_LIMITS.plies)throw error('too_many_plies','This review supports at most 200 half-moves.');
    const game=parseFrame(frame);
    if(!game.complete||game.plies.length<1)throw error('unfinished_game','Review only a finished game. The PGN needs a completed result.');
    // Discard headers and identity immediately. Neither is needed for replay.
    return {startFen:game.startFen,plies:game.plies,result:game.result};
  }catch(e){
    if(e instanceof ConsumerReviewError)throw e;
    throw error('invalid_pgn','The PGN could not be replayed as a single legal standard chess game.');
  }
}

function displayEngine(name){
  return typeof name==='string'?name.replace(/[\x00-\x1f\x7f]/g,'').slice(0,128):undefined;
}

/** Review a single finished game in memory. No DB, remote I/O or game-log side effects. */
export async function reviewGame({pgn,signal,enginePath,nodes=CONSUMER_REVIEW_LIMITS.requestedNodesPerSearch}={}){
  throwIfCancelled(signal);
  const {startFen,plies,result}=eligiblePgn(pgn);
  const run=signals(signal);
  const positions=[{ply:0,fen:startFen,turn:turnFromFen(startFen)},
    ...plies.map(({ply,after,san})=>({ply,fen:after,san,turn:turnFromFen(after)}))];
  const moves=plies.map(x=>x.uci), sampled=[];
  const count=Math.min(plies.length,CONSUMER_REVIEW_LIMITS.searches);
  for(let k=0;k<count;k++)sampled.push(count===1?0:Math.round(k*(plies.length-1)/(count-1)));
  let engine;
  for(const ply of sampled){
    const data=await engineReview({fen:startFen,moves:moves.slice(0,ply),enginePath,caller:signal,nodes,...run});
    enrich(positions[ply],data);
    engine??=displayEngine(data.engine?.name);
  }
  return {positions,engine,
    summary:`Replayed all ${plies.length} half-moves (${result}). Engine estimates cover ${sampled.length} evenly sampled positions at up to ${nodes.toLocaleString('en-US')} requested nodes each, not every move or a blunder ranking. Scores are from each position's side to move.`,
    coverage:{plies:plies.length,analyzedPlies:sampled,method:'evenly-spaced-pre-move',requestedNodesPerSearch:nodes}};
}

/** Position analysis does not claim that a pasted FEN actually came from a finished game. */
export async function reviewPosition({fen,signal,enginePath,
  nodes=CONSUMER_REVIEW_LIMITS.requestedNodesPerSearch,positionCache}={}){
  throwIfCancelled(signal);
  let clean;
  try{
    if(typeof fen!=='string')throw TypeError();
    clean=checkedPosition(fen).board.fen();
  }catch{ throw error('invalid_fen','Provide a complete, legal standard-chess FEN.'); }
  const row={ply:0,fen:clean,turn:turnFromFen(clean)};
  let finding=positionCache?.get(clean,nodes);
  if(!finding){
    const run=signals(signal);
    const data=await engineReview({fen:clean,moves:[],enginePath,caller:signal,nodes,...run});
    const evidence={};
    enrich(evidence,data);
    finding={...evidence,terminal:data.terminal,engine:displayEngine(data.engine?.name)};
    // Do not keep the submitted FEN, a game header, or a replay in a cache value.
    // A terminal position requires no search and gains nothing from caching.
    if(!data.terminal)positionCache?.set(clean,nodes,finding);
  }
  if(finding.evaluation){row.evaluation=finding.evaluation;row.variation=finding.variation;}
  return {positions:[row],engine:finding.engine,
    summary:finding.terminal?terminalText(finding.terminal):
      `Engine estimate with ${nodes.toLocaleString('en-US')} requested nodes, from the side to move.`,
    coverage:{plies:0,analyzedPlies:finding.terminal?[]:[0],method:'position',requestedNodesPerSearch:nodes}};
}

function comparisonLine(root,evidence,first){
  if(!Array.isArray(evidence?.pv)||evidence.pv[0]!==first)throw Error('Missing verified comparison line.');
  const branch=root.fork(),positions=[];
  for(const uci of evidence.pv.slice(0,CONSUMER_REVIEW_LIMITS.variationPlies)){
    const step=branch.play(uci),fen=branch.board.fen(),terminal=branch.terminal();
    positions.push({ply:positions.length+1,fen,san:step.san,turn:turnFromFen(fen),...(terminal?{terminal}:{})});
    if(terminal)break;
  }
  return {positions,variation:positions.map(x=>x.san),terminal:positions[0]?.terminal??null,shownLineTerminal:positions.at(-1)?.terminal??null};
}
/** Same-root bounded comparison, with the caller's exact supplied prefix. */
export async function compareOfflineMove({fen,moves=[],move,signal,enginePath,nodes=CONSUMER_REVIEW_LIMITS.requestedNodesPerSearch}={}){
  throwIfCancelled(signal);
  let root;
  if(!Array.isArray(moves)||moves.length>CONSUMER_REVIEW_LIMITS.comparisonHistoryPlies)throw error('invalid_history','Provide at most 1,000 legal chronological UCI half-moves from the starting FEN.');
  try{
    if(typeof fen!=='string')throw TypeError();
    root=checkedPosition(fen,moves);
  }catch(e){
    const terminal=/^Move after automatic termination: (checkmate|stalemate|insufficient-material|fivefold-repetition|seventy-five-moves)$/.exec(e?.message??'')?.[1];
    if(terminal)throw error('invalid_history',`The supplied history continues after ${terminalText(terminal).toLowerCase()}. No engine search was run.`);
    throw error(moves.length?'invalid_history':'invalid_candidate',moves.length?'Provide a valid starting FEN and a legal chronological UCI move history.':'Provide a legal offline position and a legal move in coordinate notation.');
  }
  const ended=root.terminal();
  if(ended)throw error('terminal_position',`The analysis position has already ended: ${terminalText(ended)}. No engine search was run.`);
  let candidateTerminal;
  try{const branch=root.fork();branch.play(move);candidateTerminal=branch.terminal();}
  catch{throw error('invalid_candidate','Provide a legal candidate move in coordinate notation at the selected offline position.');}
  const run=signals(signal);
  try{
    const result=await analyzePlayed({fen:root.start,moves:root.moves,played:move,enginePath,nodes,signal:run.combined,timeoutMs:CONSUMER_REVIEW_LIMITS.timeoutMs});
    throwIfCancelled(signal);if(run.wall.aborted)throw Error();
    const {best,forced}=result,clean=root.board.fen(),historyPlies=root.moves.length;
    if(result.fen!==clean)throw Error('Comparison root changed.');
    const main=comparisonLine(root,best.bestMoveEvidence,best.bestMove),candidate=comparisonLine(root,forced.bestMoveEvidence,move);
    if(candidate.terminal!==candidateTerminal)throw Error('Candidate termination mismatch.');
    const row={ply:0,fen:clean,turn:turnFromFen(clean),evaluation:formatScore(best.bestMoveEvidence.score),variation:main.variation};
    const candidateScore=formatScore(forced.bestMoveEvidence.score);
    const observed=(x,line,score)=>line.terminal?`${x}: ${terminalText(line.terminal)} immediately by rule (engine estimate ${score.label})`:`${x}: ${score.label}${line.shownLineTerminal?`; the shown variation reaches ${terminalText(line.shownLineTerminal).toLowerCase()}, not a proof of a forced result`:''}`;
    const scope=historyPlies?`Replayed ${historyPlies} supplied chronological half-moves from the starting FEN. Any history before that FEN is unknown.`:'Standalone FEN: no earlier repetition history was supplied.';
    const summary=`${observed('Candidate '+result.playedSan,candidate,candidateScore)}. ${observed('Stockfish alternative '+best.bestSan,main,row.evaluation)}. Engine scores are bounded estimates from ${row.turn}’s perspective; verified automatic game endings take precedence. ${scope}`;
    return {positions:[row,...main.positions],engine:displayEngine(best.engine?.name),candidate:{san:result.playedSan,evaluation:candidateScore,variation:candidate.variation,terminal:candidate.terminal,shownLineTerminal:candidate.shownLineTerminal},
      alternative:{san:best.bestSan,terminal:main.terminal,shownLineTerminal:main.shownLineTerminal},summary,coverage:{analyzedPlies:[0],historyPlies,historyScope:historyPlies?'supplied-prefix':'standalone-fen',method:'same-root-bounded-candidate-comparison',requestedNodesPerSearch:nodes,searches:result.resources.searches}};
  }catch{
    throwIfCancelled(signal);
    throw error('unavailable',candidateTerminal?`The candidate immediately ends the game by rule: ${terminalText(candidateTerminal)}. Stockfish could not return a verified bounded alternative comparison.`:'Stockfish could not return a verified bounded move comparison.');
  }
}
