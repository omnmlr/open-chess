// Original instructional positions and verified curriculum reuse. This module
// is trusted evaluator content; consumer tools must never return its rows.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DEFAULT_POSITION} from 'chess.js';
import {checkedBoard,pushUci,toUci} from './rules.mjs';
import {curriculumCatalog} from './curriculum-bank.mjs';
import {exactMate} from './puzzles.mjs';
import {skillSupplement} from './learning-skill-supplement.mjs';
import {assessmentExpansion} from './learning-assessment-expansion.mjs';

const FIDE='https://handbook.fide.com/chapter/e012023';
const own={type:'original-position',license:'MIT',ruleReference:FIDE};
const choice=(label,id)=>({id:String(id),label});
const row=(id,topic,title,fen,goal,fields)=>({id,topic,title,fen,goal,minutes:2,difficulty:1,
  source:own,family:id,kind:'guided-practice',...fields});
const move=(id,topic,title,fen,goal,solutions,hints,explanation,fields={})=>
  row(id,topic,title,fen,goal,{type:'move',solutions,hints,explanation,...fields});
const question=(id,topic,title,fen,goal,labels,correct,hints,explanation,fields={})=>
  row(id,topic,title,fen,goal,{type:'choice',choices:labels.map(choice),solutions:[String(correct)],hints,explanation,...fields});

const beginner=[
  question('coordinates','board','Find your way around',DEFAULT_POSITION,
    'White sits at the bottom of this board. Which square contains the white king at the start?',
    ['e1','d1','e8','a1'],0,['Files are the letters a–h; ranks are numbered 1–8.','Look at White’s back rank, near the middle.'],
    'The king starts on e1; the white queen starts on d1. A light square is on each player’s right.'),
  question('recognition','board','Meet the pieces',DEFAULT_POSITION,
    'Which piece starts on b1?', ['Bishop','Knight','Rook','Queen'],1,
    ['Find the second square from the left on White’s back rank.','This piece is often drawn as a horse’s head.'],
    'The knight starts on b1. Each side starts with a king, queen, two rooks, two bishops, two knights and eight pawns.'),
  move('pawn','pawn','The pawn', '6k1/8/8/8/8/8/4P3/6K1 w - - 0 1',
    'White’s pawn is on its starting square. Move it forward two squares.', ['e2e4'],
    ['A pawn moves straight forward to an empty square.','A pawn on its starting rank can advance two squares if both are clear.'],
    'The pawn advances from e2 to e4. After leaving its starting square it can advance only one square at a time.'),
  move('pawn-capture','pawn','Pawns capture diagonally','6k1/8/8/3p4/4P3/8/8/6K1 w - - 0 1',
    'Use White’s pawn to capture the black pawn.', ['e4d5'],['Pawns move forward but capture on a forward diagonal.','Look one file to the left of e4, one rank higher.'],
    'White captured on d5. Pawns cannot normally capture a piece directly in front of them.'),
  move('knight','knight','The knight','6k1/8/8/8/4p3/2N5/8/6K1 w - - 0 1',
    'Capture the black pawn using the white knight.', ['c3e4'],
    ['A knight moves two squares in one direction and one perpendicular.','Count the L-shaped jumps from c3.'],
    'A knight jumps over other pieces; it does not slide along a line.'),
  move('bishop','bishop','The bishop','6k1/8/8/7p/8/8/8/3B2K1 w - - 0 1',
    'Capture the black pawn with your bishop.', ['d1h5'],['Bishops slide diagonally.','Trace the diagonal from d1 towards the upper-right.'],
    'Bishops remain on one square color throughout the game. A blocking piece stops a sliding move.'),
  move('rook','rook','The rook','6k1/8/p7/8/8/8/8/R5K1 w - - 0 1',
    'Take the black pawn with the rook.', ['a1a6'],['Rooks slide along files and ranks.','The pawn and the rook are on the same file.'],
    'The rook moves vertically or horizontally; it cannot jump over blocking pieces.'),
  move('queen','queen','The queen','6k1/8/8/4p3/8/8/8/Q5K1 w - - 0 1',
    'Capture the pawn with the white queen.', ['a1e5'],['A queen combines rook and bishop movement.','Trace the diagonal up and right from a1.'],
    'The queen can move along clear diagonals, files or ranks.'),
  move('king','king','The king','7k/8/8/8/8/8/4p3/4K3 w - - 0 1',
    'Capture the black pawn with your king if it is safe.', ['e1e2'],['A king normally moves one square in any direction.','A king cannot land on a square attacked by the opponent.'],
    'The king captured an unprotected pawn. Kings cannot move into or remain in check.'),
  move('legality','king-safety','Illegal moves','k3r3/8/8/8/8/8/4R3/4K3 w - - 0 1',
    'White’s rook shields the king from the black rook. Capture the attacking rook without exposing your king.',
    ['e2e8'],['Moving this shielding rook sideways would expose your king.','Follow the e-file towards the attacking rook.'],
    'The rook removes the attack without exposing the king. A move that leaves your king attacked is illegal.'),
  move('check','king-safety','Escape check','k3r3/8/8/8/8/8/8/4K3 w - - 0 1',
    'White’s king is in check. Move the king to safety.',
    null,['The black rook attacks the king down the e-file.','Move the king off the attacked file to a legal square.'],
    'A check must be answered immediately. You may move the king, capture the attacker or block a sliding attack if legal.',
    {derive:'all-legal'}),
  question('checkmate','mate','Checkmate','7k/6Q1/5K2/8/8/8/8/8 b - - 0 1',
    'Black is to move. What happened?', ['Black can capture the queen','Checkmate: White wins','Stalemate: draw'],1,
    ['Check whether the black king is attacked.','Check whether Black has a legal reply.'],
    'Black’s king is in check and has no legal move. White wins by checkmate.',{boardStatus:'checkmate'}),
  question('stalemate','mate','Stalemate','7k/5K2/6Q1/8/8/8/8/8 b - - 0 1',
    'Black is to move. What happened?', ['White wins by checkmate','Black must move the king into check','Stalemate: draw'],2,
    ['Does the queen attack the square occupied by Black’s king?','Black has no legal move, but its king is not attacked.'],
    'Stalemate is a draw: the player to move has no legal move but is not in check.',{boardStatus:'stalemate'}),
  move('castle','special','Castling','r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
    'Castle White’s king on the kingside (towards the h-file).',['e1g1'],
    ['Castling moves the king two squares towards a rook and moves that rook across the king.','The king starts on e1; the kingside rook starts on h1.'],
    'The king arrives on g1 and rook on f1. Both must retain castling rights, the path must be clear, and the king cannot start in check or cross or land on an attacked square.'),
  move('promotion','special','Promotion','7k/P7/8/8/8/8/8/6K1 w - - 0 1',
    'Play the pawn to its last rank and choose a queen.',['a7a8q'],
    ['A pawn reaching the farthest rank must become a queen, rook, bishop or knight.','Move a7 to a8 and select queen.'],
    'The pawn becomes a queen immediately. Promotion to a rook, bishop or knight can also be correct in other positions.'),
  move('en-passant','special','En passant','6k1/8/8/3pP3/8/8/8/6K1 w - d6 0 2',
    'Black just moved its pawn from d7 to d5. Capture it en passant with White’s adjacent pawn.',['e5d6'],
    ['A pawn capture can sometimes take a neighboring pawn as if it had advanced only one square.','White’s pawn is on e5; the square the black pawn passed through was d6.'],
    'This special capture must be taken immediately after the opposing two-square advance, and may not leave the king in check.'),
  question('dead-position','draw','When nobody can mate','7k/8/8/8/8/8/8/6K1 w - - 0 1',
    'Only the kings remain. What is the result?', ['Play until one king captures the other','A draw','White wins because it moves first'],1,
    ['Winning requires checkmate rather than capturing a king.','No sequence of legal moves with only two kings can lead to checkmate.'],
    'A dead position is drawn when no legal series of moves can ever produce mate. Two bare kings are one simple example.',{boardStatus:'insufficient-material'}),
  question('draw-claims','draw','Other draws',null,
    'In standard FIDE chess, which draw normally requires a player’s claim rather than occurring automatically?',
    ['Stalemate','Fivefold repetition','Threefold repetition','75 moves by each side without a pawn move or capture'],2,
    ['Some draws end the game automatically. Others require a valid claim.','Three repeated positions and 50 moves without pawn moves or captures may be claimed.'],
    'A valid claim can be made at the third occurrence or after 50 moves by each side without capture/pawn move. Fivefold repetition and 75 moves by each side ordinarily end the game automatically (mate takes precedence); a draw by agreement is also possible.'),
  question('material','material','What pieces are worth',null,
    'In the common approximate material scale, which exchange gains the most material?', ['Your queen for their rook','Your rook for their pawn','Your pawn for their unprotected rook'],2,
    ['Try the rough scale: pawn 1, knight/bishop 3, rook 5, queen 9.','Compare what you give up with what you receive.'],
    'A pawn for a rook gains about four material points. Values are teaching approximations, not rules; tactics, king safety and position can outweigh material.'),
  move('exchange','material','Safe captures','6k1/8/8/4r3/3P4/8/8/6K1 w - - 0 1',
    'Find the pawn capture that wins an unprotected rook.', ['d4e5'],['Check whether the enemy rook can be taken by a pawn.','A white pawn on d4 attacks e5.'],
    'White wins material because the pawn can capture the unprotected rook. In real games, always look for a recapture.'),
  move('development','opening','Develop your pieces',DEFAULT_POSITION,
    'Start with the white knight on g1. Develop it toward the center.', ['g1f3'],
    ['Opening principles include helping your pieces enter the game, contesting the center and keeping your king safe.','The knight on g1 can move to h3 or f3. Which square supports more central squares?'],
    'Nf3 develops the knight and controls central squares. This is a principle drill, not a claim that there is one best opening move.'),
  move('fork','tactics','A fork','6k1/3q4/8/8/4N3/8/8/6K1 w - - 0 1',
    'Find a knight move that attacks both the black king and queen.', ['e4f6'],
    ['A fork uses one piece to threaten two targets at once.','Check where the knight would attack both g8 and d7.'],
    'A knight checking the king while attacking a queen is a powerful fork. Verify the attacks before assuming the queen must be lost.',{derive:'fork'}),
  move('mate-one','mate','Deliver checkmate','7k/5K2/6Q1/8/8/8/8/8 w - - 0 1',
    'White to move: deliver checkmate in one move.',null,
    ['To mate, attack the king and leave no legal escape.','The king on f7 covers key escape squares. Use the queen to finish.'],
    'Checkmate ends the game immediately.',{derive:'mate-one'}),
  move('endgame','endgame','King and pawn in the endgame','7k/8/P7/2K5/8/8/8/8 w - - 0 1',
    'Advance the passed pawn one square toward promotion.',['a6a7'],['The pawn becomes more dangerous as it approaches the last rank.','The pawn is on a6. Move it toward a8.'],
    'This is a basic passed-pawn exercise. In contested endgames, promotion races, king activity and stalemate must also be checked.'),
];

// Deliberately different from lesson positions. A correct response supports
// skipping that particular lesson, not certifying mastery of an entire skill.
const diag=[
  question('d-coordinate','board','Board check',DEFAULT_POSITION,'Which square contains Black’s queen at the start?',
    ['e8','d8','d1','a8'],1,[],'',{assesses:['coordinates']}),
  move('d-pawn','pawn','Pawn check','6k1/8/8/8/2p5/3P4/8/6K1 w - - 0 1',
    'Capture the black pawn using White’s pawn.',['d3c4'],[],'',{assesses:['pawn-capture']}),
  move('d-pawn-push','pawn','Pawn advance check','6k1/8/8/8/8/8/1P6/6K1 w - - 0 1',
    'Advance the white pawn two squares.',['b2b4'],[],'',{assesses:['pawn']}),
  move('d-knight','knight','Knight check','6k1/8/8/8/4p3/8/3N4/6K1 w - - 0 1',
    'Capture the black pawn.',['d2e4'],[],'',{assesses:['knight']}),
  move('d-bishop','bishop','Bishop check','6k1/8/8/8/4p3/8/2B5/6K1 w - - 0 1',
    'Capture the black pawn.',['c2e4'],[],'',{assesses:['bishop']}),
  move('d-rook','rook','Rook check','6k1/8/8/7p/8/8/8/6KR w - - 0 1',
    'Capture the black pawn.',['h1h5'],[],'',{assesses:['rook']}),
  move('d-queen','queen','Queen check','6k1/8/8/8/2p5/8/8/2Q3K1 w - - 0 1',
    'Capture the black pawn.',['c1c4'],[],'',{assesses:['queen']}),
  move('d-king','king','King check','7k/8/8/8/8/8/2p5/1K6 w - - 0 1',
    'Capture the black pawn.',['b1c2'],[],'',{assesses:['king']}),
  move('d-check','king-safety','Check evasion','k7/8/8/8/8/1b6/8/3K4 w - - 0 1',
    'Escape check using a legal king move.',null,[],'',{derive:'all-legal',assesses:['check']}),
  move('d-castle','special','Castling check','r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1',
    'Castle Black’s king kingside.',['e8g8'],[],'',{assesses:['castle']}),
  move('d-promotion','special','Promotion check','6k1/8/8/8/8/8/7p/4K3 b - - 0 1',
    'Promote the black pawn to a rook.',['h2h1r'],[],'',{assesses:['promotion']}),
  move('d-en-passant','special','En passant check','6k1/8/8/8/3pPp2/8/8/6K1 b - e3 0 2',
    'White has just played e2 to e4. Capture en passant using either black pawn.',['d4e3','f4e3'],[],'',{assesses:['en-passant']}),
  question('d-draw','draw','Draw check','k7/8/8/8/8/8/8/7K b - - 0 1',
    'What is the result?', ['Black wins','Draw','White wins'],1,[],'',{boardStatus:'insufficient-material',assesses:['dead-position']}),
  question('d-stalemate','mate','Mate or draw','k7/2K5/1Q6/8/8/8/8/8 b - - 0 1',
    'What is the result?', ['Checkmate','Game continues','Stalemate'],2,[],'',{boardStatus:'stalemate',assesses:['stalemate']}),
  move('d-mate','mate','Mate in one','6k1/8/8/8/8/8/q4PPP/6K1 b - - 0 1',
    'Black to move. Deliver checkmate in one.',null,[],'',{derive:'mate-one',assesses:['mate-one']}),
].map(x=>({...x,kind:'diagnostic',minutes:1}));

// A short, explicitly scripted demonstration, not a computer opponent. Black
// deliberately misses mate. The subsequent independent board is a separate
// existing Stockfish-powered training tool.
const guided=[];
const game=checkedBoard(DEFAULT_POSITION);
for(const [id,title,goal,white,black,hints,explanation] of [
  ['g1','Your first game: occupy the center','Play your white e-pawn forward two squares.','e2e4','e7e5',['Control the center to free your pieces.','Move the king’s pawn from e2 to e4.'],'Both sides are contesting the center.'],
  ['g2','Bring out a bishop','Develop the bishop from f1 to c4, pointing toward the opposing kingside.','f1c4','b8c6',['Look along the open diagonal from f1.','The c4 square points the bishop toward f7.'],'The bishop develops toward an exposed target. Black develops a knight.'],
  ['g3','Set up the mating idea','In this demonstration, move the queen from d1 to h5 to attack f7 together with your bishop.','d1h5','g8f6',['Follow the diagonal freed by your e-pawn.','h5 lets the queen target f7.'],'Black’s scripted reply fails to prevent mate; bringing the queen out early is not a general opening recommendation.'],
  ['g4','Complete the game','Capture f7 with the queen to give checkmate.','h5f7',null,['The bishop on c4 protects f7.','The queen can land on f7 and attack the king.'],'Black is checkmated. This is a worked example of a vulnerable f7 square, not a strategy that works against sound defense.'],
]){
  guided.push(move(id,'guided-game',title,game.fen(),goal,[white],hints,explanation,{reply:black,kind:'worked-example',minutes:1,guided:true}));
  pushUci(game,white);if(black)pushUci(game,black);
}
if(!game.isCheckmate())throw Error('Invalid guided game: final position is not checkmate.');

// Extra independent practice, different from the beginner and diagnostic
// fixtures. Narrow criterion: a specific legal move or a structural principle,
// never an engine-best-move assertion without engine evidence.
const ownPractice=[
  move('p-fork-1','tactics','Knight fork','k7/3q4/8/3N4/8/8/8/6K1 w - - 0 1',
    'Find a knight move that simultaneously attacks Black’s king and queen.',null,
    ['List the knight’s possible jumps.','Which jump attacks both targets?'],
    'A knight fork has been verified on this board.',{derive:'fork',difficulty:2,minutes:3}),
  move('p-fork-2','tactics','Knight fork','6k1/8/8/8/4n3/8/8/3Q3K b - - 0 1',
    'Find a knight move that attacks White’s king and queen.',null,
    ['Imagine the knight on each legal destination.','Look for a checking move that also attacks the queen.'],
    'The knight attacks both targets.',{derive:'fork',difficulty:2,minutes:3}),
  move('p-opening-1','opening','Opening: control the center',DEFAULT_POSITION,
    'Advance White’s d-pawn two squares, taking a central starting position.',['d2d4'],
    ['The four central squares are d4, e4, d5 and e5.','Your central d-pawn can advance two squares on its first move.'],
    'd4 occupies a central square. Other openings are also sound; this only checks the requested development principle.',{minutes:2}),
  move('p-opening-2','opening','Opening: develop a knight','rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
    'Develop either white knight to a square that attacks d4, d5, e4 or e5.',['g1f3','b1c3'],
    ['Develop a knight towards the center.','Count which central squares it attacks.'],
    'Both Nf3 and Nc3 develop a knight and influence the center; this drill does not rank opening moves.',{minutes:2}),
  move('p-exchange-1','material','Material opportunity','6k1/8/8/8/4r3/3P4/8/6K1 w - - 0 1',
    'Capture an unprotected rook using a pawn.',['d3e4'],
    ['Look for the most valuable available target.','Remember how a pawn captures.'],
    'Taking an unprotected rook gains material.',{minutes:2}),
  move('p-mate-1','mate','Checkmate in one','k7/2K5/8/1Q6/8/8/8/8 w - - 0 1',
    'Give checkmate in a single move.',null,
    ['Which pieces can control the black king’s exits?','Check all the king’s possible replies.'],
    'A legal mating move has been verified.',{derive:'mate-one',minutes:2}),
].map(x=>({...x,kind:'independent-practice',skill:x.topic}));

const goals={
  'castle-kingside':'Castle kingside legally.',
  'capture-en-passant':'Make a legal en passant capture.',
  'promote-to-knight':'Promote a pawn to a knight.',
  'mate':'Deliver checkmate in one move.',
  'mate-within-two':'Find the first move of a forced mate in two.',
  'avoid-mate':'Escape check without allowing an immediate checkmate.',
  'convert':'Play a move that preserves the win.',
  'hold-draw':'Play a move that preserves the draw.',
};

const publicId=(id)=>createHash('sha256').update('openchess-learning-v1:'+id).digest('hex').slice(0,32);
function prepare(raw){
  const x={...raw,id:publicId(raw.id),key:raw.id,family:raw.family??raw.id,solutions:raw.solutions?.slice()};
  if(x.type==='move'){
    const board=checkedBoard(x.fen);
    const legal=board.moves({verbose:true});
    if(x.derive==='all-legal')x.solutions=legal.map(toUci);
    if(x.derive==='mate-one')x.solutions=legal.filter(m=>{board.move(m);const mate=board.isCheckmate();board.undo();return mate}).map(toUci);
    if(x.derive==='fork')x.solutions=legal.filter(m=>{
      if(m.piece!=='n')return false;
      board.move(m);
      const enemy=board.turn(), queen=board.board().flat().find(p=>p?.type==='q'&&p.color===enemy),king=board.board().flat().find(p=>p?.type==='k'&&p.color===enemy);
      const attacks=t=>t&&[1,2].includes(Math.abs(m.to.charCodeAt(0)-t.square.charCodeAt(0)))&&Math.abs(m.to.charCodeAt(0)-t.square.charCodeAt(0))+Math.abs(Number(m.to[1])-Number(t.square[1]))===3;
      const ok=attacks(queen)&&attacks(king)&&board.isCheck();board.undo();return ok;
    }).map(toUci);
    if(!x.solutions?.length||!x.solutions.every(u=>legal.some(m=>toUci(m)===u)))throw Error('Invalid lesson moves: '+raw.id);
    if(x.reply)for(const u of x.solutions){const b=checkedBoard(x.fen);pushUci(b,u);pushUci(b,x.reply)}
  } else {
    if(!Array.isArray(x.choices)||!x.solutions?.every(a=>x.choices.some(c=>c.id===a)))throw Error('Invalid lesson choice: '+raw.id);
    if(x.fen){const board=checkedBoard(x.fen);
      const checks={'checkmate':()=>board.isCheckmate(),'stalemate':()=>board.isStalemate(),'insufficient-material':()=>board.isInsufficientMaterial()};
      if(x.boardStatus&&!checks[x.boardStatus]())throw Error('Incorrect board status: '+raw.id);
    }
  }
  return Object.freeze(x);
}

function importedMates(){
  const raw=JSON.parse(readFileSync(new URL('../data/learning/lichess-mates-v1.json',import.meta.url),'utf8'));
  if(raw.license!=='CC0-1.0'||!Array.isArray(raw.rows)||raw.rows.length!==24)throw Error('Invalid pinned Lichess exercise sample.');
  const seen=new Set(),games=new Set();
  return raw.rows.map(x=>{
    if(!/^[0-9A-Za-z]{5}$/.test(x.puzzleId)||seen.has(x.puzzleId)||games.has(x.sourceGameId)||![1,2].includes(x.depth)||
      !Number.isSafeInteger(x.rating)||x.rating<0||x.rating>4000||
      !Array.isArray(x.sourceMoves)||x.sourceMoves.length!==x.depth*2)throw Error('Invalid pinned Lichess row.');
    seen.add(x.puzzleId);games.add(x.sourceGameId);
    const b=checkedBoard(x.initialFen);pushUci(b,x.sourceMoves[0]);
    if(b.fen()!==x.displayFen)throw Error('Pinned Lichess setup no longer matches.');
    for(const m of x.sourceMoves.slice(1))pushUci(b,m);
    if(!b.isCheckmate())throw Error('Pinned Lichess line is not mate.');
    const proved=exactMate({fen:x.displayFen,maxMoves:x.depth,budget:50_000});
    const answers=proved.solutions.map(m=>m.uci).sort();
    if(proved.status!=='proven'||proved.solutions.some(m=>m.mateIn!==x.depth)||
      JSON.stringify(answers)!==JSON.stringify(x.solutions)||!answers.includes(x.sourceMoves[1])||
      answers.length===checkedBoard(x.displayFen).moves().length)throw Error('Pinned Lichess proof no longer holds.');
    const difficulty=x.depth===1?(x.rating<950?1:2):(x.rating<1300?2:3);
    const name=x.depth===1?'Mate in one':'Mate in two';
    return {
      id:'lichess-mate-'+x.puzzleId,family:'lichess-game-'+x.sourceGameId,topic:'mate',skill:'mate',
      title:name+' · Lichess '+(x.phase==='endgame'?'endgame':'position'),goal:x.depth===1?goals.mate:goals['mate-within-two'],
      fen:x.displayFen,type:'move',solutions:answers,minutes:x.depth===1?2:4,difficulty,kind:'independent-practice',
      proof:{status:'exhaustive-forced-mate',withinMoves:x.depth,visited:proved.visited},
      source:{type:'published-puzzle',license:'CC0-1.0',sourceUrl:'https://lichess.org/training/'+x.puzzleId,
        originalId:x.puzzleId},sourceRating:x.rating,
      hints:['Look for forcing checks and attacks on the king’s escape squares.',
        x.depth===1?'Test every immediate escape or capture after your candidate.':'After your first move, check every legal defensive reply; each must permit an immediate mate.'],
      explanation:'Verified: the move '+(x.depth===1?'gives checkmate now.':'forces mate in two against every legal defensive reply from this position.')+' Source: Lichess puzzle '+x.puzzleId+' (CC0).'
    };
  });
}

let saved;
export function learningBank(){
  if(saved)return saved;
  const practice=curriculumCatalog({track:'practice'}).map(x=>({
    ...x,type:'move',topic:x.skill,title:x.audience[0].toUpperCase()+x.audience.slice(1)+' '+(x.motif??x.skill)+' practice',
    goal:goals[x.goal],source:x.provenance,kind:x.kind,solutions:x.solutions,
    explanation:'That move meets the verified goal. '+(x.proof.status.includes('syzygy')?'The catalog verifies the win/draw outcome against a pinned endgame tablebase.':'The catalog verifies the solution using chess rules or bounded exhaustive search.'),
    hints:x.skill==='mate'?['Ask which squares the opposing king can escape to.','Look for checks, then verify every legal defensive reply.']:
      x.skill==='defense'?['Answer the immediate threat first.','Verify whether the opponent has a mating reply to each legal evasion.']:
      x.skill==='endgame'?['Consider the kings, pawn promotion and opposing threats.','Compare your possible moves and look ahead to the opponent’s reply.']:
      ['Think about the relevant movement rule.','Check which move actually meets the goal without exposing the king.'],
  }));
  const extraAssessment=[
    ...curriculumCatalog({track:'assessment'}).map(x=>({
      ...x,type:'move',topic:x.skill,title:'Independent position assessment',goal:goals[x.goal],source:x.provenance,
      kind:'diagnostic',hints:[],explanation:'',solutions:x.solutions,assesses:[]
    })),
    {...move('a-opening','opening','Opening principle assessment','rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2',
      'Develop White’s knight from g1 to a square that controls d4 or e5.',['g1f3'],[],''),kind:'diagnostic',assesses:[]},
    {...move('a-material','material','Material assessment','6k1/8/8/8/5q2/4P3/8/6K1 w - - 0 1',
      'Take the most valuable piece available with White’s pawn.',['e3f4'],[],''),kind:'diagnostic',assesses:[]},
    {...move('a-tactics','tactics','Tactical assessment','7k/4q3/8/8/5N2/8/8/6K1 w - - 0 1',
      'Find a knight move that attacks both Black’s king and queen.',null,[],'',{derive:'fork',difficulty:2}),kind:'diagnostic',assesses:[]}
  ];
  const build=x=>{try{return prepare(x)}catch(error){throw new Error('Learning item '+x.id+': '+error.message,{cause:error})}};
  const lessons=beginner.map(build),assessment=diag.map(build),games=guided.map(build),oldLibrary=[...practice,...ownPractice,...importedMates()].map(build),oldFocused=extraAssessment.map(build);
  const legacyAll=new Map([...lessons,...assessment,...games,...oldLibrary,...oldFocused].map(x=>[x.id,x]));
  const supplement=skillSupplement(),newPractice=supplement.practice.map(build),newFocused=supplement.assessment.map(build);
  // Retain the exact previous bank ordering to migrate already sealed
  // continuations, including dynamic personal indices. New rows are appended.
  const library=[...oldLibrary,...newPractice],priorAll=new Map([...legacyAll,...[...newPractice,...newFocused].map(x=>[x.id,x])]);
  const added=assessmentExpansion().map(build),focusedAssessment=[...oldFocused,...newFocused,...added];
  // The immediately preceding revision was the skill-supplement bank.
  // Preserve its ordered map, including old personal-item index offsets,
  // separately from the older pre-supplement legacy map.
  const roots=new Set([...priorAll.values()].flatMap(x=>x.fen?[x.fen.split(' ').slice(0,4).join(' ')]:[]));
  const families=new Set([...priorAll.values()].map(x=>x.family));
  for(const x of added){
    const root=x.fen.split(' ').slice(0,4).join(' ');
    if(roots.has(root)||families.has(x.family))throw Error('Assessment expansion repeats an existing board or family: '+x.key);
    roots.add(root);families.add(x.family);
  }
  const all=new Map([...priorAll,...added.map(x=>[x.id,x])]);
  if(priorAll.size!==legacyAll.size+newPractice.length+newFocused.length||all.size!==priorAll.size+added.length||[...all.values()].some(x=>!x.goal))throw Error('Duplicate or undefined exercise goal.');
  const beginnerByKey=new Map(lessons.map(x=>[x.key,x]));
  saved={lessons,assessment,games,library,focusedAssessment,all,legacyAll,priorAll,beginnerByKey};
  return saved;
}
