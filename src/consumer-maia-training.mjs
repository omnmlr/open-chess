import {DEFAULT_POSITION} from 'chess.js';
import {createReplay} from './rules.mjs';
import {predictMaiaPolicy,MaiaPolicyError} from './maia-policy.mjs';
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/,MAX_PLIES=120;
const name=turn=>turn==='w'?'white':'black';
const bad=(code,message)=>new MaiaPolicyError(code,message);
const cancelled=signal=>{if(signal?.aborted)throw bad('cancelled','Training was cancelled; nothing was saved.');};
const validRating=n=>Number.isSafeInteger(n)&&n>=500&&n<=3000;
const boardRow=(replay,ply,uci,san)=>({ply,fen:replay.board.fen(),uci:uci??null,lastMove:uci??null,san:san??null,turn:name(replay.board.turn())});

/** Optional, local-only Maia training turn, not a hosted service. The model's
 * rank conditioning and sampled move are not authenticated player ratings or
 * Stockfish analysis. Keep this distinct from the default Stockfish route. */
export async function playMaiaTrainingTurn(input,runtime={}){
  cancelled(runtime.signal);
  if(input?.permitted!==true||input?.localModelOptIn!==true)throw bad('not_permitted','Enable the optional local human-move model only for permitted offline training.');
  if(runtime.enabled!==true)throw bad('disabled','The optional local Maia-3 model is not configured or enabled.');
  const {startFen=DEFAULT_POSITION,moves:history=[],humanColor='white',move,modelRating=1500,humanRating=1500,temperature=1}=input;
  if(!['white','black'].includes(humanColor)||!validRating(modelRating)||!validRating(humanRating)||![0,1].includes(temperature))
    throw bad('invalid_input','Choose a human color, rating conditions from 500–3000 and argmax (0) or sampling (1).');
  if(!Array.isArray(history)||history.length>MAX_PLIES||history.some(m=>typeof m!=='string'||!UCI.test(m)))
    throw bad('invalid_history','Supply up to 120 legal chronological UCI moves.');
  let replay,clean;const positions=[];
  try{replay=createReplay(startFen);clean=replay.board.fen();positions.push(boardRow(replay,0));
    for(const uci of history){const a=replay.play(uci);positions.push(boardRow(replay,positions.length,uci,a.san));}}
  catch{throw bad('invalid_history','The starting board or history is not legal standard chess.');}
  const moves=[...history];let userMove=null,reply=null,engine=null,termination=replay.terminal();
  if(termination||moves.length===MAX_PLIES){
    if(move!==undefined&&move!==null)throw bad('game_ended','The offline training game has ended or reached its history cap.');
  }else if(name(replay.board.turn())===humanColor){
    if(move!==undefined&&move!==null){
      if(typeof move!=='string'||!UCI.test(move))throw bad('invalid_move','Use a legal coordinate move.');
      let a;try{a=replay.play(move);}catch{throw bad('invalid_move','That human move is not legal in this position.');}
      moves.push(move);positions.push(boardRow(replay,positions.length,move,a.san));userMove={uci:move,san:a.san};termination=replay.terminal();
    }
  }else if(move!==undefined&&move!==null)throw bad('engine_turn','It is the Maia opponent’s turn; omit the human move.');
  if(!termination&&moves.length<MAX_PLIES&&name(replay.board.turn())!==humanColor){
    const predicted=await predictMaiaPolicy({fen:clean,moves,selfElo:modelRating,opponentElo:humanRating,topK:3,temperature,
      permitted:true,localModelOptIn:true},runtime);
    cancelled(runtime.signal);
    const action=replay.play(predicted.selection.uci);moves.push(predicted.selection.uci);
    positions.push(boardRow(replay,positions.length,predicted.selection.uci,action.san));
    reply={uci:predicted.selection.uci,san:action.san};
    engine={name:'Maia-3 5M (local optional model)',selection:predicted.selection,wallMs:predicted.processResources.totalWallMs,
      wallMsBasis:'Measured model process launch through close; checkpoint verification preflight excluded.',
      inferenceWallMs:predicted.resources.queryWallMs,ratingCondition:predicted.ratingCondition,
      rankedMoveCount:predicted.rankedMoves.length,checkpointSha256:predicted.checkpointSha256};
    termination=replay.terminal();
  }
  cancelled(runtime.signal);
  const phase=termination?'finished':moves.length===MAX_PLIES?'limit-reached':`${humanColor}-to-move`;
  const result=!termination?'*':termination!=='checkmate'?'1/2-1/2':replay.board.turn()==='b'?'1-0':'0-1';
  const fallback=[userMove?`${humanColor} played ${userMove.san}.`:null,reply?`Maia played ${reply.san}.`:null,
    termination?`Finished: ${termination.replaceAll('-',' ')} (${result}).`:phase==='limit-reached'?'Unfinished training history limit reached.':`${humanColor} to move.`].filter(Boolean).join(' ');
  return {kind:'adaptive-training-turn',mode:'stateless-offline-human-v-maia3',startFen:clean,humanColor,modelRating,humanRating,
    temperature,moves,positions,phase,result,termination,userMove,reply,engine,modelStatus:engine?'verified-local-reply':'not-probed-this-turn',fallback,action:userMove||reply?'played-turn':phase.endsWith('-to-move')?'inspection':'terminal-inspection',
    qualification:'Optional separately installed Maia-3 5M CPU model. Rating values condition move prediction, not certified opponent strength. Sampling can choose outside emitted top-ranked moves; no Stockfish search or authenticated clock/profile is implied. No automatic model installation or hosted inference.'};
}
