import {createReplay} from './rules.mjs';
import {probeThreePieceEndgame} from './local-three-piece-tablebase.mjs';

// A small, reproducible set of starting positions; not copied teaching
// material. The answer is checked with the shipped local Syzygy reference.
export const ENDGAME_TRAINING_PRESETS=Object.freeze({
  'queen-mate':Object.freeze({fen:'7k/8/8/5K2/2Q5/8/8/8 w - - 0 1',humanColor:'white',title:'Checkmate with a queen'}),
  'rook-mate':Object.freeze({fen:'7k/8/8/5K2/2R5/8/8/8 w - - 0 1',humanColor:'white',title:'Checkmate with a rook'}),
  'pawn-promotion':Object.freeze({fen:'8/8/5K2/8/8/4k3/6P1/8 w - - 0 1',humanColor:'white',title:'Convert a king-and-pawn advantage'}),
  'pawn-defense':Object.freeze({fen:'8/5K2/8/8/8/8/3P1k2/8 b - - 0 1',humanColor:'black',title:'Hold the draw against a pawn'}),
});
const MAX_PLIES=120,UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const side=turn=>turn==='w'?'white':'black';
const category=n=>({[-2]:'loss',[-1]:'blessed-loss',0:'draw',1:'cursed-win',2:'win'})[n];
const quality=m=>m.actualTerminalWdl5AfterMove!==null?-m.actualTerminalWdl5AfterMove:m.rootPerspectiveWdl5AtZero;
export class EndgameTrainingError extends Error{
  constructor(code,message){super(message);this.name='EndgameTrainingError';this.code=code;}
}
const fail=(code,message)=>new EndgameTrainingError(code,message);
function row(replay,positions,uci=null,san=null){positions.push({ply:positions.length,fen:replay.board.fen(),turn:side(replay.board.turn()),lastMove:uci,uci,san});}
function reference(startFen,moves){
  const r=probeThreePieceEndgame({fen:startFen,moves,permitted:true});
  if(r.status==='terminal')return r;
  if(r.status!=='available'||!r.coverage?.completeReferenceMoveMap)throw fail('unsupported_endgame','Choose a legal king-and-pawn, king-and-rook or king-and-queen endgame. The complete set of legal reference moves must be available.');
  return r;
}
function compactReference(r){
  if(r.status==='terminal')return {status:r.status,sideToMove:r.sideToMove,termination:r.terminal,category:r.category,source:'local-rules'};
  return {status:'available',sideToMove:r.sideToMove,category:r.category,wdl5AtZero:r.wdl5AtZero,categoryAtZero:r.categoryAtZero,
    halfmoveClock:r.halfmoveClock,dtz50Rounded:r.dtz50Rounded,material:r.material,clockMargin:r.clock.conservativeDtzMargin,
    source:r.source,basis:'Exact WDL class at zero halfmove clock; rounded distance to next zeroing move or end, not mate. Current nonzero clock and prior repetition history are not fully solved.'};
}

/** Choose a robust local opponent response, not a claim of shortest/longest
 * mate. First prefer the best WDL class (known terminal result takes
 * precedence); among wins, seek smaller rounded DTZ, among losses, larger.
 * On equal draws avoid ending the game prematurely when possible. */
function chooseOpponent(r){
  const best=Math.max(...r.moves.map(quality));
  const candidates=r.moves.filter(m=>quality(m)===best);
  const distance=m=>m.localTerminalAfterMove?0:Math.abs(m.dtz50RoundedAfterMove??0)+1;
  candidates.sort((a,b)=>{
    if(best>0){if(!!a.localTerminalAfterMove!==!!b.localTerminalAfterMove)return a.localTerminalAfterMove?-1:1;
      if(a.zeroing!==b.zeroing)return a.zeroing?-1:1;return distance(a)-distance(b)||a.uci.localeCompare(b.uci,'en');}
    if(best<0)return distance(b)-distance(a)||a.uci.localeCompare(b.uci,'en');
    if(!!a.localTerminalAfterMove!==!!b.localTerminalAfterMove)return a.localTerminalAfterMove?1:-1;
    return a.uci.localeCompare(b.uci,'en');
  });
  return {uci:candidates[0].uci,eligibleAlternatives:candidates.length,outcomeClass:category(best),
    method:'best-zero-clock-wdl-with-rounded-dtz-tiebreak'};
}
function feedback(before,candidate){
  const prior=before.wdl5AtZero,next=quality(candidate),preserved=next>=prior;
  const known=!!candidate.localTerminalAfterMove;
  let message;
  if(known)message=`Your move ended the game (${candidate.localTerminalAfterMove.replaceAll('-',' ')}).`;
  else if(next<prior)message=prior>0&&next===0?'That move gives up the reference win. Revisit your king placement, pawn advance or mating net.':
    prior===0&&next<0?'That move turns the drawing reference into a losing one. Try a different defensive move.':
      'That move worsens the local endgame reference. Consider king activity and the opponent’s escape or capturing options.';
  else message=prior>0?'The reference win is preserved. Keep converting; avoid stalemate and unnecessary repetition.':
    prior===0?'The drawing reference is preserved. Keep checking the opposing king and pawn race.':'The reference remains losing; look for legal practical resistance.';
  return {message,beforeClass:category(prior),afterClass:category(next),preserved,actualTerminal:known?candidate.localTerminalAfterMove:null,
    basis:known?'Actual legal game termination from supplied history.': 'Zero-halfmove-clock local tablebase outcome, not a proof of the current nonzero-clock result.'};
}

/** Stateless offline sparring, accepts complete legal history. Nothing is
 * saved or sent off-device; no engine subprocess/network/generation needed.
 * The caller may undo a move by deliberately submitting an earlier history.
 * The supplied history is not proof that a user took a particular turn. */
export function playEndgameTrainingTurn(input={},runtime={}){
  runtime.signal?.throwIfAborted();
  if(input?.permitted!==true)throw fail('not_permitted','Use endgame sparring only in a permitted offline training context.');
  if(typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['preset','startFen','moves','humanColor','move','permitted'].includes(k)))throw fail('invalid_input','Choose an endgame training preset or a legal starting position.');
  const {preset,startFen,moves:history=[],move}=input;
  if(preset!==undefined&&(!Object.hasOwn(ENDGAME_TRAINING_PRESETS,preset)||startFen!==undefined)||
    startFen!==undefined&&typeof startFen!=='string'||!Array.isArray(history)||history.length>MAX_PLIES||history.some(x=>typeof x!=='string'||!UCI.test(x))||
    move!==undefined&&(typeof move!=='string'||!UCI.test(move)))throw fail('invalid_input','Choose one supported training preset or position and at most 120 legal coordinate moves.');
  const scenario=ENDGAME_TRAINING_PRESETS[preset??(startFen===undefined?'queen-mate':'')];
  let clean,replay,initial;const positions=[];
  try{replay=createReplay(scenario?.fen??startFen);clean=replay.board.fen();
    // Validate the initial material, so a caller cannot start from an
    // arbitrary opening then feed a fabricated endgame history.
    initial=reference(clean,[]);if(initial.pieces>3||clean.split(' ')[2]!=='-')throw fail('unsupported_endgame','Only three-piece endgames without castling rights are supported.');row(replay,positions);
    for(const uci of history){const m=replay.play(uci);row(replay,positions,uci,m.san);}}
  catch(e){if(e instanceof EndgameTrainingError)throw e;throw fail('invalid_history','The starting endgame or move history is not legal standard chess.');}
  const humanColor=input.humanColor??scenario?.humanColor??initial.sideToMove;
  if(!['white','black'].includes(humanColor))throw fail('invalid_color','Choose white or black.');
  const moves=[...history];let termination=replay.terminal(),userMove=null,reply=null,engine=null,trainingFeedback=null;
  if(termination||moves.length===MAX_PLIES){if(move!==undefined)throw fail('game_ended','The sparring game has ended or reached the training history bound.');}
  else if(side(replay.board.turn())===humanColor){
    if(move!==undefined){
      const before=reference(clean,moves);
      const candidate=before.moves.find(x=>x.uci===move);
      if(!candidate)throw fail('invalid_move','That move is not legal on this endgame board.');
      const played=replay.play(move);moves.push(move);row(replay,positions,move,played.san);userMove={uci:move,san:played.san};
      trainingFeedback=feedback(before,candidate);termination=replay.terminal();
    }
  }else if(move!==undefined)throw fail('opponent_turn','It is the sparring opponent’s turn; omit the human move.');
  if(!termination&&moves.length<MAX_PLIES&&side(replay.board.turn())!==humanColor){
    runtime.signal?.throwIfAborted();
    const selection=chooseOpponent(reference(clean,moves));
    const response=replay.play(selection.uci);moves.push(selection.uci);row(replay,positions,selection.uci,response.san);
    reply={uci:selection.uci,san:response.san};engine={name:'Local Syzygy endgame sparring',selection};termination=replay.terminal();
  }
  runtime.signal?.throwIfAborted();
  const final=reference(clean,moves),endgameReference=compactReference(final);
  const phase=termination?'finished':moves.length===MAX_PLIES?'limit-reached':`${humanColor}-to-move`;
  const result=!termination?'*':termination!=='checkmate'?'1/2-1/2':replay.board.turn()==='b'?'1-0':'0-1';
  const summary=[userMove?`You played ${userMove.san}.`:null,trainingFeedback?.message,
    reply?`Endgame opponent played ${reply.san}.`:null,termination?`Finished: ${termination.replaceAll('-',' ')} (${result}).`:phase==='limit-reached'?'Unfinished training history limit reached.':`${humanColor} to move.`].filter(Boolean).join(' ');
  return {kind:'adaptive-training-turn',mode:'stateless-offline-human-v-tablebase',startFen:clean,humanColor,moves,positions,phase,result,termination,userMove,reply,engine,
    trainingFeedback,endgameReference,...(scenario?{preset:preset??'queen-mate',title:scenario.title}:{}),fallback:summary,summary,
    action:userMove||reply?'played-turn':phase.endsWith('-to-move')?'inspection':'terminal-inspection',
    qualification:'Offline local Syzygy K+P/R/Q versus K; ordinary legal game endings use the supplied history. Opponent chooses by zero-clock WDL and rounded DTZ, not shortest mate/calibrated strength. No search process, network or authenticated progress is implied.'};
}
