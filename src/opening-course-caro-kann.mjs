import {Chess} from 'chess.js';

const COURSE = 'caro-kann-black-starter-v1';
const DAY = 86_400_000;
const MAX_ATTEMPTS = 6;
const PUBLIC = Object.freeze({
  id: COURSE, name: 'Caro-Kann starter for Black', learnerColor: 'black',
  coverage: 'Advance with two planned Black choices, and one Classical deviation. Not a complete repertoire.',
  source: 'Original OpenChess teaching examples; all plies verified with chess.js. The selected moves suit this lesson, not a claim of engine-best play.',
});
const CHAPTERS = Object.freeze({
  advance: {
    title: 'Advance: develop the bishop or challenge the centre',
    prefix: ['e2e4','c7c6','d2d4','d7d5','e4e5'],
    demonstration: ['c8f5','g1f3','e7e6'],
    goal: 'White advanced the e-pawn. Choose a planned response: develop outside the pawn chain, or challenge the centre immediately.',
    options: {
      c8f5: {reply:'g1f3',second:['e7e6'],goal:'White developed a knight. Now support d5 and prepare to develop your kingside.',feedback:'With the bishop already on f5, ...e6 supports d5 without trapping it inside the chain.'},
      c6c5: {reply:'d4c5',second:['e7e6'],goal:'White took on c5. Open the f8 bishop’s diagonal so it can recapture the pawn later.',feedback:'This is the early ...c5 branch. ...e6 opens f8–c5; it does not regain the pawn immediately.'},
    },
  },
  classical: {
    title: 'Classical: respond to a developing move',
    prefix: ['e2e4','c7c6','d2d4','d7d5','b1c3'],
    demonstration: ['d5e4','c3e4','c8f5'],
    goal: 'White developed a knight instead of advancing the e-pawn. Resolve the pawn tension in the played line.',
    options: {
      d5e4: {reply:'c3e4',second:['c8f5','b8d7'],goal:'White recaptured with the knight. Either develop the bishop outside the chain or bring out the queenside knight.',feedback:'Both developments belong to named Classical plans; they lead to different positions. This lesson stops here rather than assuming White’s next move.'},
    },
  },
});
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const LAB = Object.entries(CHAPTERS).map(([id, lesson])=>Object.freeze({id, title: lesson.title}));
const roster = Object.freeze(LAB);
function game(moves) {
  const board = new Chess();
  const history = moves.map(uci => { const m = execute(board, uci);
    return {uci, san:m.san, color:m.color==='w'?'white':'black', fen:board.fen()}; });
  return {board, history};
}
function execute(board, uci) {
  return board.move({from:uci.slice(0,2),to:uci.slice(2,4),...(uci.length===5?{promotion:uci[4]}:{})});
}
function verify() {
  for (const lesson of Object.values(CHAPTERS)) {
    if (game(lesson.prefix).board.turn()!=='b') throw Error('Course must start with a Black decision.');
    game([...lesson.prefix,...lesson.demonstration]);
    for (const [first, branch] of Object.entries(lesson.options)) {
      const middle = [...lesson.prefix,first,branch.reply];
      if(game(middle).board.turn()!=='b') throw Error('Script did not return the turn to Black.');
      for (const answer of branch.second) game([...middle,answer]);
    }
  }
}
verify();

/** Preview harness: the opaque local handle is for a trusted caller; only
 * view is transport-safe. Do not expose or accept raw handles through MCP.
 * An integration must use OpenChess's authenticated continuation and replay guards.
 */
export function createCaroKannStarterCourse({now=Date.now}={}) {
  if(typeof now!=='function') throw TypeError('Expected a clock function.');
  const internal = new WeakMap();
  function begin(chapterId='advance', mode='guided', recallFrom=null){
    if (!Object.hasOwn(CHAPTERS,chapterId) || (!['demonstration','guided','uncued','recall'].includes(mode))) throw TypeError('Unknown opening lesson or mode.');
    const lesson=CHAPTERS[chapterId];
    const session=Object.freeze(Object.create(null));
    const s={chapterId,mode,phase:'active',moves:mode==='demonstration'?[]:[...lesson.prefix],shown:0,
      step:0,branch:null,attempts:[0,0],first:[null,null],hints:0,recallFrom,completedAt:null,revision:0};
    internal.set(session,s);
    return result(session,s, {code:'started'});
  }
  function present(s){
    const lesson=CHAPTERS[s.chapterId];
    const {board,history}=game(s.moves);
    const demo=s.mode==='demonstration';
    const done=s.phase==='complete';
    if(!demo&&!done&&board.turn()!=='b')throw Error('Inconsistent learner turn.');
    const role=done?'complete':demo?'watch':'your-move';
    return {courseId:COURSE,chapterId:s.chapterId,title:lesson.title,mode:s.mode,revision:s.revision,
      turnRole:role,sideToMove:board.turn()==='w'?'white':'black',orientation:'black',
      learnerColor:demo?null:'black',canSubmitMove:role==='your-move',canAdvanceDemo:role==='watch',
      goal:done?(demo?'Demonstration finished. Try the position yourself.':'Lesson complete. Review the selected idea.'):
        demo?'Watch the moves. Use Next to continue; you are not playing either side.':
        s.step===0?lesson.goal:lesson.options[s.branch].goal,
      positions:[{fen:new Chess().fen(),ply:0}, ...history.map((x,i)=>({...x,ply:i+1}))],
      progress:{decisionsCompleted:s.step,decisionsTotal:demo?0:2},
      ...(done&&!demo?{evidence:{kind:s.mode==='recall'?'delayed-guided-familiar-review':s.mode==='guided'?'guided-practice':s.hints>0?'cued-practice':'uncued-in-this-session',
        firstAttemptCorrect:s.first.filter(x=>x===true).length,observedFirstAttempts:s.first.filter(x=>x!==null).length,hintsUsed:s.hints,
        interpretation:'Two authored opening decisions, not a rating, independent diagnostic, transfer measure, or proof of mastery.'},
        recallDueAt:s.mode==='recall'?null:s.completedAt+DAY,
        recommendation:s.first.every(x=>x===true)&&s.hints===0?'Try the other branch, then revisit this line from memory.':'Review the idea, then revisit without hints.'}:{}),
    };
  }
  function result(session,s,feedback,opponentReply=null){
    return {session,view:{...present(s),feedback,...(opponentReply?{opponentReply}:{})}};
  }
  function state(session){const s=internal.get(session);if(!s)throw TypeError('Opening lesson continuation unavailable.');return s;}
  function act(session,{action,move,expectedRevision}={}){
    const s=state(session), l=CHAPTERS[s.chapterId];
    const respond=(code,message)=>result(session,s,{code,...(message?{message}:{})});
    if(action==='resume')return respond('resumed');
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision!==s.revision)
      return respond('stale-view','This board changed. Resume the current position.');
    if(s.phase==='complete')return respond('complete');
    if(s.mode==='demonstration'){
      if(action!=='next')return respond('watch-only','This is a demonstration. Use Next, or start practice as Black.');
      const tape=[...l.prefix,...l.demonstration];
      const next=tape[s.shown];
      game([...s.moves,next]);
      s.moves.push(next);s.shown++;s.revision++;
      if(s.shown===tape.length)s.phase='complete';
      const note = ({c7c6:'Black prepares a challenge to the centre with the d-pawn.',
        d7d5:'Black challenges the e-pawn without mirroring White’s first move.',
        e4e5:'White chose the Advance. White’s e5–d4 pawn chain now matters.',
        b1c3:'White chose to develop rather than close the centre.',
        c8f5:'The light-square bishop develops outside the pawn chain.',
        e7e6:'The bishop is already outside the chain; Black now supports d5.',
        d5e4:'Black resolves the tension. Watch how White recaptures.',
      })[next];
      return respond('demo-advanced',note);
    }
    if(action==='hint'){
      if(s.mode!=='guided')return respond('hint-unavailable','Finish this attempt first, or switch to guided practice.');
      s.hints=Math.min(s.hints+1,2);s.revision++;
      return respond('hint','Describe what your move does before committing it. Look for a change to the centre or development.');
    }
    if(action!=='move')return respond('move-required','Black to move. Try a move, or leave this lesson.');
    if(s.attempts[s.step]>=MAX_ATTEMPTS)return respond('attempt-budget','This lesson has reached its retry limit. Watch the demonstration before starting another attempt.');
    if(typeof move!=='string'||!UCI.test(move))return respond('move-format','Choose a square and its destination, then provide a promotion piece if needed.');
    const {board}=game(s.moves);
    const piece=board.get(move.slice(0,2));
    if(piece?.color==='w')return respond('wrong-side','You are playing Black. White’s scripted turn is already complete.');
    if(!piece)return respond('empty-square','Select one of your pieces; that square is empty.');
    try{execute(board,move);}catch{return respond('illegal-move','That piece cannot legally move there from this position. Your board has not changed.');}
    const branch=s.step===0?(Object.hasOwn(l.options,move)?l.options[move]:null):l.options[s.branch];
    const accepted=s.step===0?!!branch:branch.second.includes(move);
    if(s.first[s.step]===null)s.first[s.step]=accepted;
    s.attempts[s.step]++;s.revision++;
    if(!accepted)return respond('legal-outside-lesson','That is a legal move, but it is outside this exercise’s chosen plans. It is not graded as a blunder.');
    if(s.step===0){
      const response=execute(board,branch.reply);
      if(board.turn()!=='b')throw Error('The lesson must reply to Black with White.');
      s.branch=move;s.moves.push(move,branch.reply);s.step=1;
      return result(session,s,{code:'accepted',message:'White played '+response.san+'. Black to move.'},
        {role:'scripted-white',uci:branch.reply,san:response.san});
    }
    s.moves.push(move);s.step=2;s.phase='complete';s.completedAt=now();
    return respond('accepted',branch.feedback);
  }
  return Object.freeze({
    catalog:()=>({...PUBLIC,chapters:roster}),
    start:({chapterId='advance',mode='guided'}={})=>{
      if(mode==='recall')throw TypeError('Start delayed recall from a completed lesson.');
      return begin(chapterId,mode);
    },act,
    recall(session){
      const s=state(session);
      if(s.phase!=='complete'||s.mode==='demonstration'||s.mode==='recall')
        return result(session,s,{code:'recall-unavailable',message:'Complete a practice lesson before scheduling recall.'});
      if(now()<s.completedAt+DAY)
        return result(session,s,{code:'recall-not-due',message:'This repeat is not due yet. Try a different line first.'});
      if(s.recallFrom!==null)return result(session,s,{code:'recall-unavailable',message:'This branch already started recall.'});
      const run=begin(s.chapterId,'recall',s.completedAt);
      s.recallFrom=s.completedAt;
      return run;
    },
  });
}
