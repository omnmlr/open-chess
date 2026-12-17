// Factual game scores transcribed from the cited historical chess books.
// No source commentary, illustrations or modern editorial annotations copied.
import {DEFAULT_POSITION} from 'chess.js';
import {checkedBoard,createReplay,toUci} from './rules.mjs';
import {exactMate} from './puzzles.mjs';

const chessStrategy={title:'Chess Strategy',author:'Edward Lasker (translated by J. du Mont)',edition:'Second edition (1915)',
  url:'https://www.gutenberg.org/files/5614/5614-h/5614-h.htm'};
const records=[
  {
    id:'opera-1858',title:'The Opera Game: Morphy’s development and open files',
    white:'Paul Morphy',black:'Duke of Brunswick and Count Isouard (consultation)',year:1858,site:'Paris',
    result:'1-0',endReason:'checkmate',difficulty:'beginner',opening:'Philidor Defence',
    themes:['development','open-files','castling','sacrifice','checkmate'],
    source:{title:"The Chess-Players’ Manual",author:'G. H. D. Gossip; revised by S. Lipschütz',edition:'1888 revised edition',
      locator:'Game VII, printed p. 61',
      url:'https://upload.wikimedia.org/wikipedia/commons/e/e2/The_chess-players%27_manual_-_containing_the_laws_of_the_game_according_to_the_revised_code_laid_down_by_the_British_chess_association_in_1862_%28IA_chessplayersmanu00goss%29.pdf#page=74',
      contextUrl:'https://chesshistory.com/winter/extra/morphy.html'},
    moves:'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#',
    highlights:[
      {ply:22,title:'Develop with castling',question:'White can castle queenside. Where will the king and rook arrive?',
        explanation:'White’s recorded long castle puts the king on c1 and rook on d1. The rook enters a useful central file without a separate rook move.',
        kind:'castle',expect:'O-O-O'},
      {ply:30,title:'A queen sacrifice with a purpose',question:'White to move. Can you force checkmate in exactly two moves?',
        explanation:'Morphy gives up the queen with Qb8+. The knight captures on b8, leaving the d-file clear for Rd8#. Examine the rook and bishop’s coordination rather than the queen’s material value.',
        kind:'mate',within:2,expect:'Qb8+'},
    ]
  },
  {
    id:'reti-tartakower-1910',title:'Réti–Tartakower: double check and mating geometry',
    white:'Richard Réti',black:'Savielly Tartakower',year:1910,site:'Vienna',
    result:'1-0',endReason:'checkmate',difficulty:'beginner',opening:'Caro-Kann Defence',
    themes:['development','castling','discovered-check','double-check','sacrifice','checkmate'],
    source:{...chessStrategy,locator:'Part II, Game No. 35 (contents: Vienna, 1910)'},
    moves:'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Qd3 e5 dxe5 Qa5+ Bd2 Qxe5 O-O-O Nxe4 Qd8+ Kxd8 Bg5+ Kc7 Bd8#',
    highlights:[
      {ply:16,title:'Remove the defender',question:'Why might White be willing to give up the queen on d8?',
        explanation:'The actual Qd8+ Kxd8 sequence draws Black’s king onto the rook’s file. Count which pieces can give check after the bishop leaves d2.',
        kind:'line',expect:'Qd8+',plies:2},
      {ply:18,title:'Two checkers, two king escapes',question:'White to move after the queen has been captured. Find the mating move sequence.',
        explanation:'Bg5+ simultaneously uncovers the rook’s attack and delivers a bishop check. The only two legal king replies both allow an immediate mate. The game continued Kc7 and Bd8#.',
        kind:'double-check-mate',within:2,expect:'Bg5+'},
    ]
  },
  {
    id:'rotlewi-rubinstein-1907',title:'Rotlewi–Rubinstein: coordinating bishops and sacrifices',
    white:'Rotlewi',black:'Akiba Rubinstein',year:1907,site:'Łódź',
    result:'0-1',endReason:'reported-win',difficulty:'advanced',opening:'Queen’s Gambit Declined',
    themes:['development','initiative','sacrifice','piece-coordination','king-safety'],
    source:{...chessStrategy,locator:'Part II, Game No. 39 (contents: Lodz, 1907)'},
    moves:'d4 d5 Nf3 e6 e3 c5 c4 Nc6 Nc3 Nf6 dxc5 Bxc5 a3 a6 b4 Bd6 Bb2 O-O Qd2 Qe7 Bd3 dxc4 Bxc4 b5 Bd3 Rd8 Qe2 Bb7 O-O Ne5 Nxe5 Bxe5 f4 Bc7 e4 Rac8 e5 Bb6+ Kh1 Ng4 Be4 Qh4 g3 Rxc3 gxh4 Rd2 Qxd2 Bxe4+ Qg2 Rh3',
    highlights:[
      {ply:43,title:'Calculate checks and the actual captures',question:'Black’s queen is attacked. What tactical continuations should you examine before retreating it?',
        explanation:'The recorded Rxc3 is followed by gxh4, Rd2, Qxd2 and Bxe4+. Black allowed the queen and a rook to be captured, and the bishop delivered check. Reconstruct those capture/check relationships from the board.',
        kind:'line',expect:'Rxc3',plies:5},
      {ply:49,title:'A mating net, not a recorded mate',question:'If Black plays Rh3, which pawn will the rook attack, and how are the bishops aligned?',
        explanation:'The historical score ends after Rh3. The rook attacks the pawn on h2 while bishops on e4 and b6 attack along their respective diagonals. The published win is not a checkmate actually played, and the shown score alone does not prove a short forced mate against every possible defense.',
        kind:'rook-net',expect:'Rh3'},
    ]
  },
  {
    id:'marshall-capablanca-1918',title:'Marshall–Capablanca: active rooks and a dangerous pawn',
    white:'Frank Marshall',black:'José Raúl Capablanca',year:1918,site:'New York',
    result:'0-1',endReason:'reported-resignation',difficulty:'intermediate',opening:'Queen’s Gambit Declined',
    themes:['endgame','rook-activity','passed-pawn','piece-coordination','king-activity'],
    source:{title:'Chess Fundamentals',author:'José Raúl Capablanca',edition:'Originally published 1921',
      locator:'Part II, Game 14, printed pp. 238–246',
      url:'https://www.gutenberg.org/files/33870/33870-h/33870-h.htm',
      originalEditionUrl:'https://archive.org/details/chessfundamental00capa'},
    moves:'d4 d5 Nf3 Nf6 c4 e6 Nc3 Nbd7 Bg5 Be7 e3 O-O Rc1 c6 Qc2 dxc4 Bxc4 Nd5 Bxe7 Qxe7 O-O Nxc3 Qxc3 b6 e4 Bb7 Rfe1 Rfd8 d5 Nc5 dxe6 Nxe6 Bxe6 Qxe6 Nd4 Qe5 Nxc6 Qxc3 Rxc3 Rd2 Rb1 Re8 e5 g5 h4 gxh4 Re1 Re6 Rec1 Kg7 b4 b5 a3 Rg6 Kf1 Ra2 Kg1 h3 g3 a6 e6 Rxe6 g4 Rh6 f3 Rd6 Ne7 Rdd2 Nf5+ Kf6 Nh4 Kg5 Nf5 Rg2+ Kf1 h2 f4+ Kxf4',
    highlights:[
      {ply:39,title:'Activity versus an extra pawn',question:'Black to move. White has an extra pawn; how can Black’s rook gain access to White’s camp?',
        explanation:'The recorded Rd2 penetrates the second rank and attacks b2 and f2. Compare these targets and the arrangement of active pieces rather than judging the position only by material.',
        kind:'rook-activity',expect:'Rd2'},
      {ply:75,title:'A pawn one square from promotion',question:'Black to move. Which pawn can create an immediate promotion problem?',
        explanation:'The recorded h2 places a black pawn one square from promotion. The game then ends after f4+ Kxf4 and White resigns, as Capablanca reports. This is an illustration of activity and pawn pressure, not a general proof of the position’s best continuation.',
        kind:'pawn-promotion',expect:'h2'},
    ]
  }
];

export const TEACHING_GAME_DIFFICULTIES=Object.freeze(['beginner','intermediate','advanced']);
export const TEACHING_GAME_THEMES=Object.freeze([...new Set(records.flatMap(x=>x.themes))].sort());
const object=(input,keys)=>input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>keys.includes(k));
const normalize=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function fail(message){throw new TypeError(message)}
function check(ok){if(!ok)throw Error('Unverified teaching-game highlight.')}
function pieceCounts(board,who){
  return Object.fromEntries(['p','n','b','r','q','k'].map(type=>[type,board.board().flat().filter(p=>p?.color===who&&p.type===type).length]));
}
function mateProof(position,played,within){
  const result=exactMate({fen:position.fen,maxMoves:within,budget:50_000});
  check(result.status==='proven'&&result.solutions.some(m=>m.uci===played.uci&&m.mateIn===within)&&
    result.solutions.every(m=>m.mateIn===within));
  return {kind:'exhaustive-forced-mate',withinMoves:within,visited:result.visited,
    acceptedMoves:result.solutions.map(m=>({uci:m.uci,san:m.san,mateIn:m.mateIn})),playedMove:played.san};
}
function actualLine(positions,moveRecords,ply,length){
  const moves=positions.slice(ply+1,ply+length+1).map((p,i)=>{
    const record=moveRecords[ply+i];
    return {ply:p.ply,san:p.san,uci:p.uci,...(record.captured?{capture:record.captured}:{}),
      check:p.san.endsWith('+')||p.san.endsWith('#'),mate:p.san.endsWith('#')};
  });check(moves.length===length);
  return {kind:'observed-replay',moves,note:'This is the recorded legal line, not an exhaustive claim about all alternatives.'};
}
function highlight(row,positions,moveRecords){
  const position=positions[row.ply],played=positions[row.ply+1];
  check(position&&played?.san===row.expect);
  const before=checkedBoard(position.fen),after=checkedBoard(played.fen);
  const basicProof={kind:'board-facts',playedMove:played.san};
  let evidence;
  if(row.kind==='mate')evidence=mateProof(position,played,row.within);
  else if(row.kind==='double-check-mate'){
    const proof=mateProof(position,played,row.within);
    const checkers=after.attackers('d8','w').sort();check(JSON.stringify(checkers)===JSON.stringify(['d1','g5']));
    const replies=after.moves({verbose:true}).map(m=>{
      const b=checkedBoard(after.fen());b.move(m);
      const mates=b.moves({verbose:true}).filter(x=>x.san.endsWith('#')).map(x=>x.san);
      check(mates.length>0);
      return {reply:m.san,immediateMates:mates};
    });
    check(replies.length===2);
    evidence={...proof,checkers,replies};
  }else if(row.kind==='line'){
    evidence=actualLine(positions,moveRecords,row.ply,row.plies);
    if(row.expect==='Rxc3')check(evidence.moves.some(x=>x.capture==='q')&&evidence.moves.at(-1).check);
  }else if(row.kind==='castle'){
    check(after.get('c1')?.type==='k'&&after.get('c1').color==='w'&&after.get('d1')?.type==='r'&&after.get('d1').color==='w'&&moveRecords[row.ply].isQueensideCastle());
    evidence={...basicProof,king:{from:'e1',to:'c1'},rook:{from:'a1',to:'d1'}};
  }else if(row.kind==='rook-net'){
    check(after.get('h3')?.type==='r'&&after.get('h3').color==='b'&&after.attackers('h2','b').includes('h3')&&
      after.get('e4')?.type==='b'&&after.get('b6')?.type==='b');
    evidence={...basicProof,rook:'h3',attacksPawnAt:'h2',bishops:['e4','b6'],actualMate:false};
  }else if(row.kind==='rook-activity'){
    const white=pieceCounts(before,'w'),black=pieceCounts(before,'b');
    check(white.p===black.p+1&&after.get('d2')?.type==='r'&&after.get('d2').color==='b'&&
      ['b2','f2'].every(s=>after.get(s)?.type==='p'&&after.get(s).color==='w'&&after.attackers(s,'b').includes('d2')));
    evidence={...basicProof,beforeMaterial:{white,black},rook:'d2',rookAttacksWhitePawns:['b2','f2']};
  }else if(row.kind==='pawn-promotion'){
    check(after.get('h2')?.type==='p'&&after.get('h2').color==='b');
    evidence={...basicProof,pawn:'h2',promotionSquare:'h1',squaresToPromotion:1,nextTurn:after.turn()==='w'?'white':'black'};
  }else fail('Unknown teaching highlight.');
  return {ply:row.ply,title:row.title,question:row.question,explanation:row.explanation,evidence};
}
function prepare(row){
  const replay=createReplay(DEFAULT_POSITION),moveRecords=[];
  const positions=[{ply:0,fen:replay.board.fen(),turn:'white'}];
  for(const san of row.moves.split(' ')){
    const move=replay.board.moves({verbose:true}).find(m=>m.san===san);
    check(move);
    const played=replay.play(toUci(move));moveRecords.push(played);
    positions.push({ply:positions.length,fen:replay.board.fen(),san:played.san,uci:toUci(played),turn:replay.board.turn()==='w'?'white':'black'});
  }
  const termination=replay.terminal();
  check(row.endReason==='checkmate'?termination==='checkmate'&&row.result===(replay.board.turn()==='b'?'1-0':'0-1'):termination===null);
  const lines=[];
  for(let i=1;i<positions.length;i+=2)lines.push(Math.ceil(i/2)+'. '+positions[i].san+(positions[i+1]?' '+positions[i+1].san:''));
  const pgn=['[Event "Historical teaching game"]','[Site "'+row.site+'"]','[Date "'+row.year+'.??.??"]','[Round "?"]',
    '[White "'+row.white+'"]','[Black "'+row.black+'"]','[Result "'+row.result+'"]','',lines.join(' ')+' '+row.result].join('\n');
  const {id,title,white,black,year,site,result,difficulty,themes,opening,endReason}=row;
  const game={id,title,white,black,year,site,result,difficulty,themes,opening,plies:positions.length-1,endReason};
  return {kind:'teaching-game',game,source:{...row.source,rights:'Historical factual move score only; original OpenChess lesson commentary.'},
    pgn,positions,highlights:row.highlights.map(h=>highlight(h,positions,moveRecords)),
    summary:row.title+'. '+(positions.length-1)+' legally replayed half-moves, '+row.result+'.',
    limitation:'Historical study, not an assessment or engine-best-move ranking. Tactical proofs are bounded to the stated positions; other explanations describe observed board facts or the recorded line. No exact day is asserted.'};
}
let catalog;
function prepared(){
  if(!catalog)catalog=new Map(records.map(row=>{
    const result=prepare(row);return [row.id,result];
  }));
  return catalog;
}

/** Small searchable teaching catalog. No game positions/PGN until selection. */
export function listTeachingGames(input={}){
  if(!object(input,['query','theme','difficulty','limit'])||
    input.query!==undefined&&(typeof input.query!=='string'||input.query.length>80||/[\u0000-\u001f\u007f]/u.test(input.query))||
    input.theme!==undefined&&!TEACHING_GAME_THEMES.includes(input.theme)||
    input.difficulty!==undefined&&!TEACHING_GAME_DIFFICULTIES.includes(input.difficulty)||
    input.limit!==undefined&&(!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>5))
    fail('Choose a supported teaching game query, theme, difficulty or limit.');
  const query=normalize(input.query??'');
  const matches=[...prepared().values()].filter(({game,source})=>
    (!input.theme||game.themes.includes(input.theme))&&(!input.difficulty||game.difficulty===input.difficulty)&&
    (!query||normalize([game.title,game.white,game.black,game.year,game.site,game.opening,game.difficulty,game.themes.join(' '),source.title].join(' ')).includes(query)));
  return {kind:'teaching-library',items:matches.slice(0,input.limit??5).map(({game,source,highlights})=>({game:structuredClone(game),source:structuredClone(source),highlightCount:highlights.length})),
    total:matches.length,summary:matches.length?'Choose a historical teaching game to replay with verified lesson highlights.':'No teaching games match these filters.'};
}
export function getTeachingGame(input){
  if(!object(input,['id'])||typeof input.id!=='string'||!prepared().has(input.id))fail('Choose a verified historical teaching game ID from the catalog.');
  return structuredClone(prepared().get(input.id));
}
