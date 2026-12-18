// Original OpenChess diagnostic problems, not a copy of a third-party puzzle
// bank. Every answer is a specified legal/nominal/tablebase criterion, not a
// claim that the same move is objectively best. Author-assigned difficulty
// is a curriculum category only; no human calibration is implied.
import {DEFAULT_POSITION} from 'chess.js';
import {checkedBoard,pushUci,toUci,automaticTermination} from './rules.mjs';
import {describePosition} from './position-evidence.mjs';
import {probeThreePieceEndgame} from './local-three-piece-tablebase.mjs';

const FIDE='https://handbook.fide.com/chapter/e012023';
const own=Object.freeze({type:'original-position',license:'MIT',ruleReference:FIDE});
const value={p:1,n:3,b:3,r:5,q:9,k:0};
const other=c=>c==='w'?'b':'w';
const king=(b,c)=>b.board().flat().find(x=>x?.type==='k'&&x.color===c)?.square;
const balance=(b,c)=>b.board().flat().reduce((sum,p)=>sum+(p?(p.color===c?1:-1)*value[p.type]:0),0);
const inMove=(b,u,fn)=>{pushUci(b,u);try{return fn();}finally{b.undo();}};
const legal=b=>automaticTermination(b)?[]:b.moves({verbose:true});
const hasMate=b=>legal(b).some(m=>m.san.endsWith('#'));
const recaptures=(b,sq)=>legal(b).filter(m=>m.to===sq&&!!m.captured);
const prefixFen=moves=>{const b=checkedBoard(DEFAULT_POSITION);for(const u of moves)pushUci(b,u);return b.fen();};

function seed(id,topic,difficulty,title,fen,goal,proof){
  const board=checkedBoard(fen);
  if(automaticTermination(board))throw Error('Terminal assessment root: '+id);
  return {id:'extra-a-'+id,topic,skill:topic,family:'assessment-expansion-'+id,track:'assessment',
    title,fen:board.fen(),goal,difficulty,minutes:difficulty===3?4:2,kind:'diagnostic',assesses:[],hints:[],explanation:'',source:own,proof};
}
function moving(args,criterion){
  const board=checkedBoard(args.fen),moves=legal(board),solutions=moves.filter(m=>criterion(board,m)).map(toUci).sort();
  if(!solutions.length||solutions.length===moves.length||solutions.length>32)throw Error('Non-discriminating or unwieldy assessment: '+args.id);
  return {...args,type:'move',solutions};
}
// Supply only legal hypothetical replies. The root itself is the displayed
// board; the proposed first move is stated in the prompt, not silently played.
function replyChoice(args,proposed,options,test){
  const board=checkedBoard(args.fen);pushUci(board,proposed);
  const replies=legal(board),choices=options.map((u,i)=>{
    const m=replies.find(m=>toUci(m)===u);if(!m)throw Error('Illegal answer option: '+args.id+' '+u);
    return {id:String(i),label:m.san.replace(/[+#]$/,'')}; // omit outcome cues in diagnostic choices
  });
  const all=replies.filter(m=>test(board,m)).map(toUci);
  const solutions=options.map((u,i)=>all.includes(u)?String(i):null).filter(x=>x!==null);
  if(all.length!==1||solutions.length!==1||new Set(options).size!==options.length)throw Error('Nonunique reply criterion: '+args.id);
  return {...args,type:'choice',choices,solutions,proof:{...args.proof,proposed,options}};
}
function lineArithmetic(args,line,labels,numbers){
  const board=checkedBoard(args.fen),c=board.turn(),before=balance(board,c);
  for(const u of line)pushUci(board,u);
  const net=balance(board,c)-before;
  const choices=labels.map((label,i)=>({id:String(i),label}));
  const solutions=numbers.map((n,i)=>n===net?String(i):null).filter(x=>x!==null);
  if(solutions.length!==1||labels.length!==numbers.length)throw Error('Invalid arithmetic criterion: '+args.id);
  return {...args,type:'choice',choices,solutions,proof:{...args.proof,line,numbers}};
}
function pinGeometry(board,move,target){
  const actor=board.turn(),enemy=other(actor);
  return inMove(board,toUci(move),()=>describePosition({fen:board.fen()}).sides[enemy==='w'?'white':'black'].absolutePinGeometry.some(p=>p.pinned===target&&p.pinner===move.to));
}
function rookSkewer(board,move){
  if(move.piece!=='r')return false;
  const c=board.turn();return inMove(board,toUci(move),()=>{
    const enemyKing=king(board,other(c)),[x,y]=[move.to.charCodeAt(0),Number(move.to[1])],kx=enemyKing.charCodeAt(0),ky=Number(enemyKing[1]);
    if(!board.isCheck()||!board.attackers(enemyKing,c).includes(move.to)||(x!==kx&&y!==ky))return false;
    const dx=Math.sign(kx-x),dy=Math.sign(ky-y);
    for(let i=kx+dx,j=ky+dy;i>=97&&i<=104&&j>=1&&j<=8;i+=dx,j+=dy){
      const p=board.get(String.fromCharCode(i)+j);if(p)return p.color!==c&&p.type==='q';
    }
    return false;
  });
}
function gainAfterRecapture(board,move){
  if(move.captured!=='b')return false;
  const c=board.turn(),before=balance(board,c),u=toUci(move);
  return inMove(board,u,()=>{
    const branches=recaptures(board,move.to);
    return balance(board,c)>before&&branches.every(reply=>inMove(board,toUci(reply),()=>balance(board,c)>before));
  });
}
function threePlyGain(board,move){
  if(move.captured!=='b')return false;
  const c=board.turn(),before=balance(board,c);
  return inMove(board,toUci(move),()=>{
    const replies=recaptures(board,move.to);
    // The task explicitly conditions on immediate recapture. Require each
    // such actual legal reply to permit a legal recapture restoring >=4,
    // rather than proving a forced sequence or excluding non-recaptures.
    return replies.length>0&&replies.every(reply=>inMove(board,toUci(reply),()=>
      recaptures(board,move.to).some(last=>inMove(board,toUci(last),()=>balance(board,c)-before>=4))));
  });
}
function kqDraw(args){
  const r=probeThreePieceEndgame({fen:args.fen,permitted:true});
  if(r.status!=='available'||r.wdl5!==0||!r.coverage.completeReferenceMoveMap||
    !r.referencePreservingMoves.length||r.referencePreservingMoves.length===r.moves.length)throw Error('Unverified draw criterion: '+args.id);
  return {...args,type:'move',solutions:[...r.referencePreservingMoves].sort(),source:{...own,verificationUrl:'https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/KQvK.rtbw'},
    proof:{...args.proof,status:'local-syzygy-wdl',wdl5:0,source:r.provenance.source}};
}

export function assessmentExpansion(){
  const threat=[
    replyChoice(seed('back-rank-reply','threat',2,'Anticipate a reply','6k1/4nppp/8/8/8/8/8/4R1K1 b - - 0 1',
      'Suppose Black moves the knight from e7 to c6. Which of these White replies would immediately checkmate Black?',
      {status:'exhaustive-legal-reply',criterion:'reply-mate'}),'e7c6',['e1e7','e1e8','e1d1','g1f1'],(_b,m)=>m.san.endsWith('#')),
    replyChoice(seed('fork-reply','threat',2,'Anticipate a double attack','k7/8/8/5n2/8/8/P1Q3K1/8 w - - 0 1',
      'Suppose White plays a3. Which of these Black replies checks White’s king and also attacks White’s queen?',
      {status:'exhaustive-legal-reply',criterion:'reply-knight-fork'}),'a2a3',['f5h4','f5d4','f5e3','f5g3'],(b,m)=>m.piece==='n'&&inMove(b,toUci(m),()=>b.isCheck()&&b.attackers(king(b,'w'),'b').includes(m.to)&&b.attackers('c2','b').includes(m.to))),
  ];
  const defense=[
    moving(seed('back-rank-defend','defense',2,'Defend your king','4r2k/8/8/8/2B5/8/5PPP/6K1 w - - 0 1',
      'Make any legal White move after which Black has no immediate checkmating reply.',{status:'exhaustive-immediate-defense',criterion:'avoid-mate'}),
      (b,m)=>inMove(b,toUci(m),()=>!hasMate(b))),
    moving(seed('queen-escape','defense',2,'Save the attacked queen','3r2k1/8/4n3/8/3Q4/8/8/6K1 w - - 0 1',
      'Move White’s queen to a square where Black cannot legally capture it on the next move.',{status:'exhaustive-legal-immediate-capture',criterion:'queen-safe'}),
      (b,m)=>m.piece==='q'&&inMove(b,toUci(m),()=>recaptures(b,m.to).length===0)),
  ];
  const material=[
    moving(seed('bishop-exchange','material',2,'Evaluate a capture and recapture','6k1/8/2p5/3b4/4P3/8/3R4/6K1 w - - 0 1',
      'Capture Black’s bishop so White gains nominal material even after any legal immediate recapture of the capturing piece. Use pawn=1, knight/bishop=3, rook=5, queen=9.',
      {status:'exhaustive-immediate-recapture-material',criterion:'bishop-profit'}),gainAfterRecapture),
    moving(seed('pinned-defender','material',2,'Check the supposed defender','5k2/8/5n2/3q4/8/8/6B1/3R1RK1 w - - 0 1',
      'Capture Black’s queen with a move that cannot be legally recaptured on the next move.',{status:'exhaustive-legal-immediate-capture',criterion:'queen-capture-safe'}),
      (b,m)=>m.captured==='q'&&inMove(b,toUci(m),()=>recaptures(b,m.to).length===0)),
    lineArithmetic(seed('exchange-arithmetic','material',2,'Calculate nominal material','6k1/8/8/4R3/3q1P2/8/8/7K b - - 0 1',
      'Consider Black’s Qxe5 followed immediately by White’s fxe5. Using pawn=1, knight/bishop=3, rook=5, queen=9, how does Black’s nominal material balance change?',
      {status:'exact-legal-exchange-arithmetic',criterion:'material-line'}),['d4e5','f4e5'],['Black gains 4 points','Black loses 4 points','Black loses 9 points','Black gains 5 points'],[4,-4,-9,5]),
  ];
  const tactics=[
    moving(seed('create-skewer','tactics',2,'Create a skewer','4q3/8/4k3/8/R7/8/8/6K1 w - - 0 1',
      'Make a legal White rook move that checks Black’s king and places Black’s queen directly behind that king on the checking rook’s line.',
      {status:'exhaustive-legal-tactical-geometry',criterion:'rook-king-skewer'}),rookSkewer),
    moving(seed('discovered-check','tactics',2,'Discover a check','8/8/6k1/8/8/3N4/8/1B4K1 w - - 0 1',
      'Deliver double check: move White’s knight so both it and the bishop that stays on b1 check Black’s king.',{status:'exhaustive-legal-tactical-geometry',criterion:'discovered-double-check'}),
      (b,m)=>m.piece==='n'&&inMove(b,toUci(m),()=>{const attackers=b.attackers(king(b,'b'),'w');return b.isCheck()&&attackers.includes('b1')&&attackers.includes(m.to);})),
    moving(seed('create-pin','tactics',2,'Create an absolute pin','k7/r7/8/8/8/6N1/8/6K1 b - - 0 1',
      'Make a Black rook move that pins White’s knight to White’s king.',{status:'exhaustive-legal-tactical-geometry',criterion:'rook-pin-knight'}),
      (b,m)=>m.piece==='r'&&pinGeometry(b,m,'g3')),
  ];
  const bishopPrefix=['e2e4','e7e5','g1f3','b8c6'];
  const castlePrefix=['d2d4','d7d5','b1c3','g8f6','c1f4','e7e6','d1d2','f8e7'];
  const opening=[
    moving(seed('bishop-development','opening',1,'Develop with a purpose',prefixFen(bishopPrefix),
      'Develop White’s bishop from f1 to a square from which it attacks Black’s knight on c6, without making a capture.',{status:'exact-legal-opening-prefix',criterion:'bishop-attacks-knight',prefix:bishopPrefix}),
      (b,m)=>m.from==='f1'&&!m.captured&&inMove(b,toUci(m),()=>b.attackers('c6','w').includes(m.to))),
    moving(seed('castle-long','opening',1,'King safety in the opening',prefixFen(castlePrefix),
      'Castle White’s king on the queenside (toward the a-file), if legal.',{status:'exact-legal-opening-prefix',criterion:'castle-queenside',prefix:castlePrefix}),
      (_b,m)=>m.isQueensideCastle()),
  ];
  const calculation=[moving(seed('three-ply-exchange','calculation',3,'Calculate the whole exchange','6k1/8/8/4qn2/3b4/2P5/8/3R2K1 w - - 0 1',
    'Capture the black bishop. For every legal immediate Black recapture of your capturing piece on that square, you must have a legal recapture there leaving White at least 4 nominal material points better than at the start. Use pawn=1, knight/bishop=3, rook=5, queen=9.',
    {status:'exhaustive-conditional-three-ply-exchange',criterion:'three-ply-gain'}),threePlyGain)];
  const endgame=[kqDraw(seed('queen-draw','endgame',2,'Defend a queen ending','8/8/8/4Q3/3k4/8/8/K7 b - - 0 1',
    'Black to move. Find a move that preserves the zero-clock endgame draw.',{criterion:'kqk-draw'}))];
  // Calculation is a measured topic within the tactical exercise focus.
  // Existing calculation/tactics focus filters include this skill, while
  // the diagnostic evidence retains the distinct calculation topic.
  return [...threat,...defense,...material,...tactics,...opening,...calculation.map(row=>({...row,skill:'tactics'})),...endgame];
}
