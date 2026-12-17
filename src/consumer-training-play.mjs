import {DEFAULT_POSITION} from 'chess.js';
import {createReplay} from './rules.mjs';
import {analyzePosition} from './engine.mjs';

export const CONSUMER_TRAINING_MAX_PLIES=120;
const NODES=8000, TIMEOUT_MS=5000;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const isUci=value=>typeof value==='string'&&UCI.test(value);

export class ConsumerTrainingError extends Error{
  constructor(code,message){
    super(message);this.name='ConsumerTrainingError';this.code=code;
  }
}

const bad=(code,message)=>new ConsumerTrainingError(code,message);
function abort(signal){
  if(signal?.aborted)throw bad('CANCELLED','The training turn was cancelled. No move was saved.');
}
function record(replay,positions,move,uci){
  positions.push({ply:positions.length,fen:replay.board.fen(),san:move.san,uci});
}

/**
 * Reconstruct a public variation from the default start and propose one
 * human-White/Stockfish-Black turn. This is not a shared or authenticated
 * game: supplied histories are replaceable; no input or output is saved.
 */
export async function playConsumerTrainingTurn(input,{enginePath,signal,nodes=NODES}={}){
  abort(signal);
  if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).some(key=>key!=='moves'&&key!=='move')||
    !Object.hasOwn(input,'moves')||!Object.hasOwn(input,'move'))
    throw bad('INVALID_REQUEST','Provide the complete chronological UCI history and one White UCI move.');
  const {moves:history,move}=input;
  if(!Array.isArray(history)||history.length>CONSUMER_TRAINING_MAX_PLIES-2||history.length%2!==0)
    throw bad('INVALID_HISTORY','Supply zero to 118 legal plies in order, ending at White’s turn.');
  if(!isUci(move))throw bad('INVALID_MOVE','Use a legal UCI White move such as e2e4, with a promotion suffix if needed.');
  const positions=[{ply:0,fen:DEFAULT_POSITION,san:null,uci:null}];
  const moves=[];
  const replay=createReplay(DEFAULT_POSITION);
  try{
    for(const uci of history){
      if(!isUci(uci))throw Error();
      record(replay,positions,replay.play(uci),uci);
      moves.push(uci);
    }
  }catch{throw bad('INVALID_HISTORY','The supplied moves are not a legal chronological game from the standard start.');}
  if(replay.terminal()||replay.board.turn()!=='w')
    throw bad('NOT_WHITE_TURN','The history must end at an active White turn from the standard start.');
  let userMove;
  try{userMove=replay.play(move);}catch{throw bad('INVALID_MOVE','That White move is not legal in the supplied position.');}
  record(replay,positions,userMove,move);
  moves.push(move);
  let reply=null,engine=null,termination=replay.terminal();
  if(!termination){
    abort(signal);
    try{
      const analyzed=await analyzePosition({fen:DEFAULT_POSITION,moves,nodes,multiPv:1,
        enginePath,signal,timeoutMs:TIMEOUT_MS});
      if(!isUci(analyzed.bestMove)||replay.board.turn()!=='b')throw Error();
      const response=replay.play(analyzed.bestMove);
      record(replay,positions,response,analyzed.bestMove);
      moves.push(analyzed.bestMove);
      reply={uci:analyzed.bestMove,san:response.san};
      engine={name:String(analyzed.engine?.name??'UCI engine').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,120),requestedNodes:nodes,reportedNodes:analyzed.resources.reportedNodes,
        wallLimitMs:TIMEOUT_MS,depth:analyzed.bestMoveEvidence.depth};
      termination=replay.terminal();
    }catch{
      abort(signal);
      throw bad('ENGINE_UNAVAILABLE','Stockfish could not complete a legal reply within this training turn. No move was saved.');
    }
  }
  abort(signal);
  const capped=moves.length===CONSUMER_TRAINING_MAX_PLIES;
  const phase=termination?'finished':capped?'limit-reached':'white-to-move';
  const result=!termination?'*':termination!=='checkmate'?'1/2-1/2':replay.board.turn()==='b'?'1-0':'0-1';
  const action='White played '+userMove.san+(reply?'; Stockfish played '+reply.san:'')+'.';
  const status=phase==='finished'?' Finished: '+termination.replaceAll('-',' ')+' ('+result+').':
    phase==='limit-reached'?' Training history limit reached (unfinished).':' White to move.';
  return {kind:'training-turn',mode:'stateless-human-v-stockfish',moves,positions,phase,result,termination,
    userMove:{uci:move,san:userMove.san},reply,engine,fallback:action+status};
}
