import { Chess } from 'chess.js';
import { toUci } from './rules.mjs';

const PREFIX=['e2e4','c7c6','d2d4','d7d5','e4d5','c6d5','g1f3','b8c6','f1d3'];
const TARGET='c8g4';
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const notes={
  c8f5:'The old bishop square is vulnerable here: Bxf5 captures it, and Black has no immediate recapture on f5.',
  c8h3:'This bishop move ventures too far here: gxh3 can take it.',
  c8e6:'This develops the bishop, but it occupies e6 and postpones the e-pawn plan.',
  c8d7:'Bd7 is legal development. It does not demonstrate the active bishop placement this exercise observes.',
};
function play(board,uci){
  return board.move({from:uci.slice(0,2),to:uci.slice(2,4),...(uci.length===5?{promotion:uci[4]}:{})});
}
function position(){const b=new Chess();for(const uci of PREFIX)play(b,uci);return b;}
function line(first,sequence){
  const b=position();
  return [first,...sequence].map(uci=>{const m=play(b,uci);return {uci,san:m.san};});
}
const examples=Object.freeze({
  active:line(TARGET,['h2h3','g4h5']),
  copied:line('c8f5',['d3f5']),
  exposed:line('c8h3',['g2h3']),
});
if(position().turn()!=='b')throw Error('The delayed exercise requires an actual Black decision.');
const capture=new Chess(position().fen());play(capture,'c8f5');play(capture,'d3f5');
if(capture.moves({verbose:true}).some(m=>m.to==='f5'))throw Error('This exercise no longer supports the immediate recapture example.');
const reference=position().fen();
const status=(code,message)=>({status:code,message});

/** Trusted offline pilot API. Takes the actual opaque starter-course handle,
 * never a host assertion or a user-supplied receipt. Do not expose handles to
 * an MCP client or imply persistence from the current private-process map.
 */
export function createCaroKannDelayedTransfer({course,now=Date.now}={}){
  if(typeof course?.act!=='function'||typeof now!=='function')throw TypeError('Expected the trusted starter service and a clock.');
  const bySource=new WeakMap(), sessions=new WeakMap();
  function present(session,s,feedback){
    const attempted=!!s.attempt;
    return {session,view:{
      kind:'caro-kann-delayed-practice',phase:attempted?'review':'your-move',revision:attempted?1:0,
      sideToMove:'black',learnerColor:'black',fen:reference,
      prompt:attempted?'Compare the idea with your first move.':'Choose a move for Black. Try it without asking for a hint or looking up the position.',
      feedback,
      ...(attempted?{attempt:{...s.attempt},evidence:{
        kind:'delayed-uncued-near-transfer-observation',firstLegalAttemptObserved:true,
        demonstratedTargetMove:s.attempt.uci===TARGET,sampleSize:1,
        meaning:'This first legal move occurred on a different authored position with no exercise hint. Outside study and prior exposure are unknown. This is not an estimate of ability, proof of transfer or mastery.'},
      review:{
        meaning:'Consider an active home-bishop square before playing ...e6. In this structure ...Bg4 develops and relatively pins Nf3 to the queen; the reserve move ...Bh5 is one option after h3. This is not a forced or best engine line.',
        example:structuredClone(examples.active),
        ...(s.attempt.uci==='c8f5'?{whyCopyingFails:structuredClone(examples.copied)}:{}),
        ...(s.attempt.uci==='c8h3'?{whyCopyingFails:structuredClone(examples.exposed)}:{}),
      }}:{}),
    }};
  }
  function start(sourceSession){
    let source;
    try{source=course.act(sourceSession,{action:'resume'}).view;}
    catch{return status('source-unavailable','Complete the starter practice in the same trusted service first.');}
    // Only offer near transfer after actually playing the demonstrated idea.
    // The separate ...c5 course branch teaches another plan.
    if(source.courseId!=='caro-kann-black-starter-v1'||source.chapterId!=='advance'||
       !['guided','uncued'].includes(source.mode)||source.turnRole!=='complete'||
       source.positions.at(6)?.uci!=='c8f5'||!Number.isSafeInteger(source.recallDueAt))
      return status('source-ineligible','Complete the eligible Advance starter practice before returning for this exercise.');
    const time=now();
    if(!Number.isSafeInteger(time))throw TypeError('Expected an integer clock timestamp.');
    if(time<source.recallDueAt)return {...status('not-due','The delayed exercise is not ready.'),availableAt:source.recallDueAt};
    let session=bySource.get(sourceSession),s;
    if(!session){session=Object.freeze(Object.create(null));s={attempt:null};bySource.set(sourceSession,session);sessions.set(session,s);}
    else s=sessions.get(session);
    return present(session,s,{code:s.attempt?'already-reviewed':'ready'});
  }
  function act(session,{action,move,expectedRevision}={}){
    const s=sessions.get(session);
    if(!s)return status('exercise-unavailable','Start from the trusted completed starter practice.');
    const show=(code,message)=>present(session,s,{code,...(message?{message}:{})});
    if(action==='resume')return show('resumed');
    if(expectedRevision!==(s.attempt?1:0))return show('stale','Use the current exercise view.');
    if(s.attempt)return show('already-reviewed','The first legal attempt stays recorded for this exercise.');
    if(action!=='move')return show('move-only','Enter your own Black move to continue.');
    if(typeof move!=='string'||!UCI.test(move))return show('move-format','Enter a source and destination square.');
    const b=position();
    const piece=b.get(move.slice(0,2));
    if(piece?.color==='w')return show('wrong-side','You are playing Black.');
    let selected;
    try{selected=play(b,move);}catch{return show('illegal-move','That is not a legal Black move; no attempt was recorded.');}
    s.attempt={uci:toUci(selected),san:selected.san};
    const code=move===TARGET?'demonstrated-target':'target-not-observed';
    return show(code,move===TARGET?'Your move develops the bishop before ...e6 and puts pressure on Nf3.':
      (Object.hasOwn(notes,move)?notes[move]:'Your move is legal. It does not demonstrate the specific bishop-development idea being observed.'));
  }
  return Object.freeze({start,act});
}
