import {DEFAULT_POSITION} from 'chess.js';
import {checkedBoard,pushUci,toUci} from './rules.mjs';
import {describePosition} from './position-evidence.mjs';
import {probeThreePieceEndgame} from './local-three-piece-tablebase.mjs';
import {exactMate} from './puzzles.mjs';

// Original narrow criteria, not an imported teaching book or a claim about
// unique best strategic moves. Separate practice and assessment positions.
const source=Object.freeze({type:'original-position',license:'MIT',ruleReference:'https://handbook.fide.com/chapter/E012023'});
const sourceOpening=Object.freeze({type:'published-opening-name',license:'CC0-1.0',sourceUrl:'https://github.com/lichess-org/chess-openings'});
const values={p:1,n:3,b:3,r:5,q:9,k:0};
function item({id,topic,track,title,fen,goal,explanation,hints,difficulty=2,minutes=2,proof,source:provenance=source}){
  // Independent assessment prompts do not return the explanations or hints
  // until the learner has submitted the entire diagnostic. The evidence is
  // a response to a specified criterion on a distinct board only.
  return {id,topic,skill:topic,family:'skill-supplement-'+id,track,title,fen:checkedBoard(fen).fen(),goal,difficulty,minutes,
    kind:track==='assessment'?'diagnostic':'independent-practice',assesses:[],hints:track==='assessment'?[]:hints,
    explanation:track==='assessment'?'':explanation,source:provenance,proof};
}
function boardChoice(args,labels,test){
  const board=item(args);const features=describePosition({fen:board.fen});
  const choices=labels.map((label,index)=>({id:String(index),label}));
  const solutions=choices.filter(c=>test(features,c.label)).map(c=>c.id);
  if(solutions.length!==1)throw Error('Ambiguous board feature criterion: '+args.id);
  return {...board,type:'choice',choices,solutions,proof:{status:'verified-board-geometry'}};
}
function moveChoice(args,test,{proof='verified-legal-goal'}={}){
  const row=item(args),board=checkedBoard(row.fen);
  const legal=board.moves({verbose:true}),solutions=legal.filter(m=>test(board,m)).map(toUci).sort();
  if(!solutions.length||solutions.length===legal.length)throw Error('Non-discriminating move criterion: '+args.id);
  return {...row,type:'move',solutions,proof:{status:proof}};
}
function prefix(moves){const b=checkedBoard(DEFAULT_POSITION);for(const move of moves.split(' '))pushUci(b,move);return b.fen();}
function openingName(args,labels,correct){
  const row=item({...args,fen:prefix(args.prefix),source:sourceOpening,proof:{status:'named-cc0-opening-prefix'}});
  if(!labels.includes(correct)||new Set(labels).size!==labels.length)throw Error('Invalid opening-name criterion: '+args.id);
  return {...row,type:'choice',choices:labels.map((label,i)=>({id:String(i),label})),solutions:[String(labels.indexOf(correct))],
    // Retain the actual chronological prefix for independent index validation.
    // Public learning responses do not expose this evaluator metadata.
    openingPrefix:args.prefix.split(' '),openingName:correct};
}
function swapGain(board,m){
  if(m.captured!=='r')return false;
  let gains=values[m.captured];pushUci(board,toUci(m));
  const recapture=board.moves({verbose:true}).some(x=>x.to===m.to&&x.captured);
  if(recapture)gains-=values[m.piece];board.undo();return gains>0;
}
function avoidsImmediateMate(board,m){pushUci(board,toUci(m));const ok=!board.moves().some(san=>san.endsWith('#'));board.undo();return ok;}
function exactEndgame(args){
  const row=item(args),r=probeThreePieceEndgame({fen:row.fen,permitted:true});
  if(r.status!=='available'||!r.coverage.completeReferenceMoveMap||![0,2].includes(r.wdl5)||
    !r.referencePreservingMoves.length||r.referencePreservingMoves.length===r.moves.length)throw Error('Invalid endgame criterion: '+args.id);
  return {...row,type:'move',solutions:r.referencePreservingMoves,proof:{status:'local-syzygy-wdl',wdl5:r.wdl5,source:r.provenance.source}};
}
function exactCalculation(args){
  const row=item(args),r=exactMate({fen:row.fen,maxMoves:2});
  if(r.status!=='proven'||!r.solutions.length||r.solutions.some(m=>m.mateIn!==2))throw Error('Invalid calculation criterion: '+args.id);
  return {...row,type:'move',solutions:r.solutions.map(x=>x.uci),proof:{status:'exhaustive-forced-mate',withinMoves:2,visited:r.visited}};
}
const practice=(id,topic,title,fen,goal,explanation,hints,difficulty=2)=>({id:'supp-p-'+id,topic,track:'practice',title,fen,goal,explanation,hints,difficulty});
const assess=(id,topic,title,fen,goal,difficulty=2)=>({id:'supp-a-'+id,topic,track:'assessment',title,fen,goal,difficulty,minutes:2});

export function skillSupplement(){
  const pawns=(side,feature,labelsAreFiles=false)=>(f,label)=>f.sides[side].pawns.some(p=>p[feature]&&(labelsAreFiles?p.square[0]===label:p.square===label));
  const open=(f,label)=>f.files[label]?.status==='open';
  const pinned=(side)=>(f,label)=>f.sides[side].absolutePinGeometry.some(p=>p.pinned===label);
  const structuralPractice=[
    boardChoice(practice('isolated','positional','Spot an isolated pawn','6k1/pp3ppp/8/8/3P4/8/PP3PPP/6K1 w - - 0 1',
      'Which of these White pawns is isolated?','The d4 pawn has no friendly pawn on an adjacent file. This can make pawn support harder; the tactical consequences depend on the position.',
      ['Look at the files to either side of each pawn.','An isolated pawn has no friendly pawn on either neighboring file.']),['d4','a2','b2','f2'],pawns('white','isolated')),
    boardChoice(practice('doubled','positional','Recognize doubled pawns','6k1/5ppp/8/8/2P5/2P5/P4PPP/6K1 w - - 0 1',
      'On which file does White have doubled pawns?','White has two pawns on the c-file. Their value depends on the squares, supporting pawns and open files.',
      ['Look for two same-color pawns in one column.','Both White pawns on the c-file occupy the same file.']),['c','a','f','g'],pawns('white','doubled',true)),
    boardChoice(practice('passed','positional','Find a passed pawn','6k1/pp3ppp/8/3P4/8/8/PP3PPP/6K1 w - - 0 1',
      'Which White pawn is passed?','The d5 pawn has no enemy pawn ahead of it on the d-file or either neighboring file. Passed pawns can promote, but enemy pieces still matter.',
      ['Trace the squares ahead on the pawn’s file and the adjacent files.','Look for a pawn with no opposing pawn able to meet it on those files.']),['a2','d5','f2','g2'],pawns('white','passed')),
    boardChoice(practice('open-file','positional','Find an open file','6k1/pp2pppp/8/8/8/8/PPP2PPP/6K1 w - - 0 1',
      'Which of these files is open (contains no pawn of either color)?','The d-file is open. Open files often create activity for rooks, but do not establish the best move by themselves.',
      ['Inspect each whole column, not just central squares.','An open file has neither White nor Black pawns.']),['a','c','d','e'],open),
    boardChoice(practice('pin','positional','Recognize an absolute pin','k7/8/8/8/7b/8/5N2/4K3 w - - 0 1',
      'Which White piece is pinned against its king?','The f2 knight shields White’s king from the black bishop. Moving it away would expose the king and is illegal.',
      ['Trace the diagonal from the black bishop toward the white king.','A piece between its king and an enemy sliding attacker can be pinned.']),['e1','f2','h4','a8'],pinned('white')),
  ];
  const structuralAssessment=[
    boardChoice(assess('isolated','positional','Pawn structure assessment','6k1/1ppp3p/8/8/4P3/8/P4PPP/6K1 w - - 0 1','Which of these White pawns is isolated?'),['e4','a2','f2','h2'],pawns('white','isolated')),
    boardChoice(assess('doubled','positional','Pawn structure assessment','6k1/pp3ppp/4p3/4p3/8/8/PP3PPP/6K1 b - - 0 1','On which file does Black have doubled pawns?'),['a','b','e','g'],pawns('black','doubled',true)),
    boardChoice(assess('passed','positional','Passed pawn assessment','6k1/p4ppp/8/8/3p4/8/PP3PPP/6K1 b - - 0 1','Which of these Black pawns is passed?'),['a7','f7','d4','g7'],pawns('black','passed')),
    boardChoice(assess('file','positional','Open file assessment','6k1/p2ppppp/8/8/8/8/PP2PPPP/6K1 b - - 0 1','Which of these files contains no pawn of either color?'),['b','c','d','e'],open),
    boardChoice(assess('pin','positional','Pin assessment','4k3/4b3/8/8/8/8/8/4R2K b - - 0 1','Which Black piece is pinned against its king?'),['e8','e7','e1','h1'],pinned('black')),
  ];
  const openingPractice=[
    moveChoice(practice('castle','opening','Opening: complete development and castle',prefix('e2e4 e7e5 g1f3 b8c6 f1c4 g8f6'),
      'Castle White’s king on the kingside, if legal.','Castling brings the king away from the central files and connects it with the rook. This is one common principle, not a unique best move here.',
      ['Check the path between king and rook.','The king cannot start in check, cross an attacked square or land in check.']),(_b,m)=>m.isKingsideCastle()),
    moveChoice(practice('capture-center','opening','Opening: contest the center',prefix('d2d4 d7d5 c2c4'),
      'With the black d-pawn, capture White’s c4 pawn.','This is the Queen’s Gambit Accepted move order. Declining the gambit is also a sound choice; the criterion is to rehearse this line.',
      ['The pawn moves diagonally when it captures.','Black’s d5 pawn can capture c4.']),(_b,m)=>m.from==='d5'&&m.to==='c4'&&!!m.captured),
    openingName({...practice('sicilian','opening','Recognize the Sicilian Defense',DEFAULT_POSITION,'Which opening begins with White’s king pawn advancing two squares and Black’s c-pawn advancing two squares?',
      'This is the Sicilian Defense: Black contests the center asymmetrically. The name describes the move order, not its strength for a particular player.',
      ['Black chose a flank pawn rather than mirroring White.','The c-pawn reply to e4 identifies the Sicilian family.']),prefix:'e2e4 c7c5'},['Caro-Kann Defense','Sicilian Defense','French Defense','Scandinavian Defense'],'Sicilian Defense'),
    openingName({...practice('qg','opening','Recognize the Queen’s Gambit',DEFAULT_POSITION,'Which opening family commonly begins with d4, d5 and c4?',
      'This is the Queen’s Gambit family. White attacks Black’s d5 pawn with the c-pawn.',
      ['White uses the c-pawn to challenge the opposing d-pawn.','The opening begins with the queen pawns.']),prefix:'d2d4 d7d5 c2c4'},['King’s Gambit','Queen’s Gambit','Italian Game','London System'],'Queen’s Gambit'),
  ];
  const openingAssessment=[
    moveChoice(assess('castle','opening','King safety in the opening',prefix('d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 g1f3 f8e7 e2e3'),'Castle Black’s king on the kingside if legal.'),(_b,m)=>m.isKingsideCastle()),
    moveChoice(assess('capture-center','opening','Central contest assessment',prefix('e2e4 e7e5 d2d4'),'Use Black’s e5 pawn to capture White’s d4 pawn.'),(_b,m)=>m.from==='e5'&&m.to==='d4'&&!!m.captured),
    openingName({...assess('french','opening','Opening family assessment',DEFAULT_POSITION,'Which opening begins with White’s e-pawn advancing two squares and Black’s e-pawn advancing one square?'),prefix:'e2e4 e7e6'},['Caro-Kann Defense','Sicilian Defense','French Defense','Scandinavian Defense'],'French Defense'),
    openingName({...assess('caro-kann','opening','Opening family assessment',DEFAULT_POSITION,'Which opening begins with White’s e-pawn advancing two squares and Black’s c-pawn advancing one square?'),prefix:'e2e4 c7c6'},['Sicilian Defense','Caro-Kann Defense','French Defense','Scandinavian Defense'],'Caro-Kann Defense'),
  ];
  const tacticalPractice=[
    moveChoice(practice('scholars-defense','threat','Spot a mate threat',prefix('e2e4 e7e5 f1c4 b8c6 d1h5'),
      'Make any legal Black move after which White has no immediate checkmate.','The chosen move avoids every immediate mating reply. This does not prove it is the strongest defense.',
      ['Look at what the queen and bishop are attacking together.','White’s queen and bishop both pressure f7. Find a legal reply that stops mate on White’s next turn.']),avoidsImmediateMate,{proof:'exhaustive-avoid-mate-in-one'}),
    moveChoice(practice('safe-exchange','material','A better exchange','6k1/8/5p2/4r3/3P4/8/4R3/6K1 w - - 0 1',
      'Capture the black rook with a move that gains nominal material even if the opponent recaptures immediately on that square.','Using the pawn risks only one nominal point while taking a five-point rook. This exercise checks the immediate exchange, not later tactics.',
      ['Compare your pawn and rook as possible capturers.','Consider what the f6 pawn could capture after each move.']),swapGain,{proof:'verified-immediate-recapture-material'}),
    exactCalculation(practice('mate-net','mate','Calculation: mate in two','k7/8/2K5/8/4Q3/8/8/8 w - - 0 1',
      'Find a forcing first move that leads to mate in two.','Every legal black defense after this first move allows an immediate mate.',
      ['Restrict the black king’s available squares.','Look for checks and quiet moves that force the king into a mating net.'],3)),
    exactEndgame(practice('rook-save','endgame','Rook ending: keep the win','8/8/8/8/8/2k5/R7/K7 w - - 0 1',
      'Play a move that preserves White’s winning endgame under the zero-clock tablebase.','The local three-piece tablebase verifies that this move preserves the win. Some alternatives let the defender capture the rook.',
      ['Protect the rook from the black king.','Avoid giving a free capture or stalemate.'])),
  ];
  const tacticalAssessment=[
    moveChoice(assess('mate-threat','threat','Defensive awareness assessment',prefix('f2f3 e7e5'),'Make any legal White move after which Black cannot deliver immediate checkmate.'),avoidsImmediateMate,{proof:'exhaustive-avoid-mate-in-one'}),
    moveChoice(assess('exchange','material','Exchange evaluation assessment','6k1/3r4/8/2p5/3R4/4P3/8/6K1 b - - 0 1','Capture White’s rook so Black gains nominal material even if White immediately recaptures on that square.'),swapGain,{proof:'verified-immediate-recapture-material'}),
    exactCalculation(assess('rook-mate','mate','Calculation assessment','7k/8/6K1/8/8/6R1/8/8 w - - 0 1','Find the first move of a forced mate in two.',3)),
    exactCalculation(assess('rook-mate-black','mate','Calculation assessment','8/8/8/8/6r1/5k2/8/7K b - - 0 1','Black to move. Find the first move of a forced mate in two.',3)),
    exactEndgame(assess('rook-save','endgame','Rook ending assessment','8/8/8/8/8/3k4/2R5/K7 w - - 0 1','Find a move that preserves White’s zero-clock tablebase win.')),
    exactEndgame(assess('pawn-defense','endgame','King and pawn defense assessment','8/8/7k/8/8/6K1/6P1/8 b - - 0 1','Find the defensive move that preserves the zero-clock draw.')),
  ];
  return {practice:[...structuralPractice,...openingPractice,...tacticalPractice],assessment:[...structuralAssessment,...openingAssessment,...tacticalAssessment]};
}
