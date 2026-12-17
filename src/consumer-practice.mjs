import {createHash,randomInt} from 'node:crypto';
import {curriculumCatalog} from './curriculum-bank.mjs';
import {checkedBoard,pushUci} from './rules.mjs';

const DIFFICULTIES=new Set(['beginner','intermediate','advanced']);
const SKILLS=new Set(['legal-move','mate','defense','endgame']);
const ID=/^[0-9a-f]{32}$/;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const GOALS=Object.freeze({
  'castle-kingside':'Castle kingside legally.',
  'capture-en-passant':'Make the legal en passant capture.',
  'promote-to-knight':'Promote a pawn to a knight on this move.',
  'mate':'Deliver checkmate in one move.',
  'mate-within-two':'Find the first move of a forced mate in two.',
  'avoid-mate':'Escape check without allowing an immediate checkmate.',
  'convert':'Play a move that preserves the win.',
  'hold-draw':'Play a move that preserves the draw.',
});

export class ConsumerPracticeError extends Error{
  constructor(code,message){
    super(message);
    this.name='ConsumerPracticeError';
    this.code=code;
  }
}
const bad=(code,message)=>new ConsumerPracticeError(code,message);
let prepared;
function bank(){
  if(prepared)return prepared;
  const built=new Map();
  for(const x of curriculumCatalog({track:'practice'})){
    if(!Object.hasOwn(GOALS,x.goal)||!DIFFICULTIES.has(x.audience)||!SKILLS.has(x.skill)||
      !x.solutions.length||!x.solutions.every(m=>UCI.test(m)))
      throw bad('unavailable','The verified practice catalog could not load.');
    // A stable name for a versioned, public content item. Not a session token
    // or cryptographic promise that the answer is hidden from the source repo.
    const exerciseId=createHash('sha256')
      .update(JSON.stringify(['openchess-consumer-practice-v1',x.id,x.version,x.fen,x.goal]))
      .digest('hex').slice(0,32);
    if(built.has(exerciseId))throw bad('unavailable','The verified practice catalog could not load.');
    built.set(exerciseId,Object.freeze({exerciseId,fen:x.fen,goal:GOALS[x.goal],skill:x.skill,
      difficulty:x.audience,solutions:Object.freeze(x.solutions.slice())}));
  }
  prepared=built;
  return prepared;
}

/** Stateless sample selection; does not reserve or mutate a user's progress. */
export function startPractice({difficulty,skill,previousExerciseId}={}){
  if(difficulty!==undefined&&!DIFFICULTIES.has(difficulty)||
    skill!==undefined&&!SKILLS.has(skill)||
    previousExerciseId!==undefined&&(typeof previousExerciseId!=='string'||!ID.test(previousExerciseId)))
    throw bad('invalid_practice_options','Choose a supported difficulty and practice skill.');
  const level=difficulty??(skill===undefined?'beginner':undefined);
  const all=[...bank().values()].filter(x=>(level===undefined||level===x.difficulty)&&(skill===undefined||skill===x.skill));
  if(!all.length)throw bad('no_matching_exercise','No verified practice exercise matches those filters.');
  const unseen=all.filter(x=>x.exerciseId!==previousExerciseId);
  const choices=unseen.length?unseen:all;
  const {exerciseId,fen,goal,difficulty:chosenDifficulty}=choices[randomInt(choices.length)];
  const turn=fen.split(' ')[1]==='w'?'white':'black';
  const side=turn==='white'?'White':'Black';
  return {exerciseId,goal,difficulty:chosenDifficulty,
    positions:[{ply:0,fen,turn}],
    summary:`${side} to move. ${goal} Give your move as a starting square and ending square, plus the piece letter if promoting. Store the exercise ID with your move to check it.`,
    ...(exerciseId===previousExerciseId?{repeated:true}:{})};
}

/** Grade only the submitted move against exact, versioned catalog evidence. */
export function checkPractice({exerciseId,move}={}){
  if(typeof exerciseId!=='string'||!ID.test(exerciseId))throw bad('invalid_exercise_id','Provide the practice exercise ID.');
  if(typeof move!=='string'||!UCI.test(move))throw bad('invalid_move','Provide one move in UCI (such as e2e4), without extra text.');
  const row=bank().get(exerciseId);
  if(!row)throw bad('unknown_exercise','This practice exercise is not available. Ask for a new position.');
  let played;
  try{played=pushUci(checkedBoard(row.fen),move);}
  catch{throw bad('illegal_move','That move is not legal in this position. No grade was recorded.');}
  const correct=row.solutions.includes(move);
  return {exerciseId,move,playedSan:played.san,correct,
    feedback:correct?'That move meets the verified goal.':'Legal move, but it does not meet the verified goal. Try another move.'};
}
