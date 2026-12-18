import {createHash} from 'node:crypto';
import {DEFAULT_POSITION} from 'chess.js';
import {analyzePosition,checkedPosition,boundedInteger} from './engine.mjs';
import {createReplay} from './rules.mjs';
import {compareMoveEvidence} from './consumer-advanced-analysis.mjs';

export const ADAPTIVE_TRAINING_MODES=Object.freeze({
  gentle:Object.freeze({multiPv:5,maxCpLoss:120,maxExpectedScoreLoss:0.12}),
  balanced:Object.freeze({multiPv:3,maxCpLoss:45,maxExpectedScoreLoss:0.045}),
  strong:Object.freeze({multiPv:1,maxCpLoss:0,maxExpectedScoreLoss:0}),
});
const MAX_PLIES=120, UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
export class AdaptiveTrainingError extends Error{
  constructor(code,message){super(message);this.name='AdaptiveTrainingError';this.code=code;}
}
const bad=(code,message)=>new AdaptiveTrainingError(code,message);
const abort=signal=>{if(signal?.aborted)throw bad('cancelled','Training cancelled; no move was saved.');};
const name=side=>side==='w'?'white':'black';
const record=(replay,positions,action,uci)=>positions.push({ply:positions.length,fen:replay.board.fen(),san:action?.san??null,uci:uci??null,lastMove:uci??null,turn:name(replay.board.turn())});

/** Select only within a fully observed same-depth coherent engine frame.
 * Strong always follows actual bestmove. Other modes deliberately allow
 * modest exact-scored alternatives; no human-rating or style claim. */
export function chooseTrainingMove(analysis,difficulty,seed){
  const mode=ADAPTIVE_TRAINING_MODES[difficulty];
  if(!Object.hasOwn(ADAPTIVE_TRAINING_MODES,difficulty))throw bad('invalid_difficulty','Choose gentle, balanced or strong.');
  const actual=analysis.bestMove;
  const fallback={uci:actual,eligibleAlternatives:0,method:'actual-best-move'};
  if(difficulty==='strong'||!analysis.ranking?.complete||analysis.ranking?.hasBounds||
     analysis.ranking.rootMove!==actual||analysis.lines?.[0]?.pv?.[0]!==actual)return fallback;
  const lead=analysis.lines[0];
  // Never deliberately forgo a mating line or make a mate-score tradeoff at
  // any depth. For ordinary positions, keep both CP and WDL loss bounded
  // when WDL is supplied, rather than selecting an arbitrary blunder.
  if(lead.score.kind!=='cp'||lead.score.bound!=='exact')return fallback;
  const eligible=analysis.lines.filter(line=>{
    if(line.score.kind!=='cp'||line.score.bound!=='exact')return false;
    const loss=compareMoveEvidence(lead,line);
    return loss.cpLoss!==null&&loss.cpLoss<=mode.maxCpLoss&&
      ((lead.wdl===null&&line.wdl===null)||(loss.expectedScoreLoss!==null&&loss.expectedScoreLoss<=mode.maxExpectedScoreLoss));
  });
  if(eligible.length<2)return {...fallback,eligibleAlternatives:eligible.length};
  const hash=createHash('sha256').update(String(seed)).digest().readUInt32BE();
  const selection=eligible[hash%eligible.length];
  return {uci:selection.pv[0],eligibleAlternatives:eligible.length,method:'deterministic-bounded-multipv-choice',
    comparison:compareMoveEvidence(lead,selection)};
}

/** Offline training, arbitrary legal start and either human color. Input and
 * output are replayable, not an authenticated saved match or clock server. */
export async function playAdaptiveTrainingTurn(input,runtime={}){
  abort(runtime.signal);
  if(input?.permitted!==true)throw bad('not_permitted','Play in an OpenChess offline training context, not an external competitive game.');
  const {startFen=DEFAULT_POSITION,moves:history=[],humanColor='white',move,difficulty='balanced'}=input;
  if(!['white','black'].includes(humanColor))throw bad('invalid_color','Choose white or black.');
  if(!Object.hasOwn(ADAPTIVE_TRAINING_MODES,difficulty))throw bad('invalid_difficulty','Choose gentle, balanced or strong.');
  if(!Array.isArray(history)||history.length>MAX_PLIES||history.some(x=>typeof x!=='string'||!UCI.test(x)))
    throw bad('invalid_history','Supply up to 120 chronological legal UCI moves.');
  let replay,clean;
  const positions=[];
  try{clean=checkedPosition(startFen).start;replay=createReplay(clean);record(replay,positions,null,null);
    for(const uci of history)record(replay,positions,replay.play(uci),uci);}
  catch{throw bad('invalid_history','The starting position or move history is not legal standard chess.');}
  const moves=[...history];
  let userMove=null,reply=null,engine=null,termination=replay.terminal();
  if(termination||moves.length===MAX_PLIES){
    if(move!==undefined&&move!==null)throw bad('game_ended','The game has ended or reached the training history limit.');
  }else if(name(replay.board.turn())===humanColor){
    // Opening a board, reopening an existing position or changing difficulty
    // does not invent a human move or spend engine resources. A missing move
    // is inspection only while it is the human's turn.
    if(move!==undefined&&move!==null){
      if(typeof move!=='string'||!UCI.test(move))throw bad('invalid_move','Supply one legal human move using UCI coordinates.');
      let action;
      try{action=replay.play(move);}catch{throw bad('invalid_move','That move is not legal in the supplied position.');}
      record(replay,positions,action,move);moves.push(move);userMove={uci:move,san:action.san};
      termination=replay.terminal();
    }
  }else if(move!==undefined&&move!==null)throw bad('engine_turn','It is the engine’s turn; omit the human move.');
  if(!termination&&moves.length<MAX_PLIES&&name(replay.board.turn())!==humanColor){
    abort(runtime.signal);
    const nodes=boundedInteger(runtime.nodes??12000,'nodes',1000,50000),timeoutMs=boundedInteger(runtime.timeoutMs??5000,'timeoutMs',1,8000);
    try{
      const analyzed=await analyzePosition({fen:clean,moves,nodes,multiPv:ADAPTIVE_TRAINING_MODES[difficulty].multiPv,
        enginePath:runtime.enginePath,signal:runtime.signal,timeoutMs});
      const seed=JSON.stringify([clean,moves,difficulty]);
      const chosen=chooseTrainingMove(analyzed,difficulty,seed);
      if(typeof chosen.uci!=='string'||!UCI.test(chosen.uci))throw Error();
      const action=replay.play(chosen.uci);record(replay,positions,action,chosen.uci);moves.push(chosen.uci);
      reply={uci:chosen.uci,san:action.san};
      engine={name:String(analyzed.engine?.name??'UCI engine').replace(/[\x00-\x1f\x7f]/g,'').slice(0,128),
        requestedNodes:nodes,reportedNodes:analyzed.resources.reportedNodes,wallMs:analyzed.resources.wallMs,
        requestedMultiPv:ADAPTIVE_TRAINING_MODES[difficulty].multiPv,ranking:analyzed.ranking,selection:chosen};
      termination=replay.terminal();
    }catch(e){abort(runtime.signal);if(/analysis busy/i.test(e?.message??''))throw bad('busy','The engine is busy; retry this turn. No move was saved.');
      throw bad('unavailable','The engine could not complete a legal reply within the search budget. No move was saved.');}
  }
  abort(runtime.signal);
  const phase=termination?'finished':moves.length===MAX_PLIES?'limit-reached':`${humanColor}-to-move`;
  const result=!termination?'*':termination!=='checkmate'?'1/2-1/2':replay.board.turn()==='b'?'1-0':'0-1';
  const fallback=[userMove?`${humanColor} played ${userMove.san}.`:null,reply?`Stockfish played ${reply.san}.`:null,
    termination?`Finished: ${termination.replaceAll('-',' ')} (${result}).`:phase==='limit-reached'?'Unfinished training history limit reached.':`${humanColor} to move.`].filter(Boolean).join(' ');
  return {kind:'adaptive-training-turn',mode:'stateless-offline-human-v-stockfish',startFen:clean,humanColor,difficulty,moves,positions,phase,result,termination,userMove,reply,engine,fallback,
    action:userMove||reply?'played-turn':phase.endsWith('-to-move')?'inspection':'terminal-inspection',
    qualification:'Difficulty is a bounded engine alternative-selection strategy, not a calibrated Elo, human-like prediction or guaranteed easier game. Clocks and authenticated results are not tracked.'};
}
