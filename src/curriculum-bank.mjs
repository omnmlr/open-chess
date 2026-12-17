import {advancedTrainingCatalog} from './advanced-training.mjs';
import { checkedBoard, toUci } from './rules.mjs';
import { exactMate } from './puzzles.mjs';
import { scanDirectTactics } from './diagnostics.mjs';

const VERSION='phase2-bank-1';
const FIDE='https://handbook.fide.com/chapter/E012023';
const SYZYGY='https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/';
const own={type:'original-position',license:'MIT',ruleReference:FIDE};
const publicPuzzle={type:'published-puzzle',license:'CC0',sourceUrl:'https://database.lichess.org/#puzzles',
  originalId:'00sHx',initialFen:'q3k1nr/1pp1nQpp/3p4/1P2p3/4P3/B1PP1b2/B5PP/5K2 b k - 0 17',setupUci:'e8d7'};
const tracks=new Set(['practice','assessment']);
const audiences=['beginner','intermediate','advanced'];

// WDL is from the original mover's perspective. No engine search score or
// distance-to-zero claim. Every legal root move is present in each snapshot.
const records=[
  {id:'oc2-castle-1',tier:1,track:'practice',skill:'legal-move',motif:'castling',family:'white-castling-open-files',
    fen:'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',goal:'castle-kingside',check:'rule'},
  {id:'oc2-ep-1',tier:1,track:'practice',skill:'legal-move',motif:'en passant',family:'white-en-passant-central',
    fen:'6k1/8/8/3pP3/8/8/8/6K1 w - d6 0 2',goal:'capture-en-passant',check:'rule'},
  {id:'oc2-underpromotion-1',tier:1,track:'practice',skill:'legal-move',motif:'underpromotion',family:'pawn-capture-promotion-choice',
    fen:'r5k1/1P6/8/8/8/8/8/6K1 w - - 0 1',goal:'promote-to-knight',check:'rule'},
  {id:'oc2-mate-contrast-1',tier:1,track:'practice',skill:'mate',motif:'mate not stalemate',family:'queen-mate-versus-stalemate',
    fen:'7k/5K2/6Q1/8/8/8/8/8 w - - 0 1',goal:'mate',check:'mate',within:1},
  {id:'oc2-ep-2',tier:1,track:'assessment',skill:'legal-move',motif:'en passant',family:'double-en-passant-black',
    fen:'6k1/8/8/8/3pPp2/8/8/6K1 b - e3 0 2',goal:'capture-en-passant',check:'rule'},
  {id:'oc2-mate-contrast-2',tier:1,track:'assessment',skill:'mate',motif:'pawn cage mate',family:'queen-pawn-stopper-black',
    fen:'6k1/8/8/8/8/8/q4PPP/6K1 b - - 0 1',goal:'mate',check:'mate',within:1},
  {id:'oc2-defense-1',tier:2,track:'practice',skill:'defense',motif:'check evasion and immediate refutation',family:'rook-file-check-queen-mate',
    fen:'8/K5r1/2R4P/1k6/8/4q3/8/8 w - - 0 1',goal:'avoid-mate',check:'avoid-one',probe:'a7a8'},
  {id:'oc2-pawn-win-1',tier:2,track:'practice',skill:'endgame',motif:'king and pawn win-preserving moves',family:'pawn race tempo and king support',
    fen:'8/8/5K2/8/8/4k3/6P1/8 w - - 0 1',goal:'convert',check:'tablebase',table:'KPvK',wdl:2,
    all:{f6g7:0,f6f7:0,f6e7:0,f6g6:0,f6e6:0,f6g5:2,f6f5:2,f6e5:2,g2g3:0,g2g4:2}},
  {id:'oc2-defense-2',tier:2,track:'assessment',skill:'defense',motif:'check evasion and immediate refutation',family:'bishop-check-crossing-queen',
    fen:'3q3b/2k5/8/4KR2/8/8/8/8 w - - 0 1',goal:'avoid-mate',check:'avoid-one',probe:'e5e6'},
  {id:'oc2-pawn-draw-2',tier:2,track:'assessment',skill:'endgame',motif:'king defense with limited drawing moves',family:'pawn-king interception angle',
    fen:'8/5K2/8/8/8/8/3P1k2/8 b - - 0 1',goal:'hold-draw',check:'tablebase',table:'KPvK',wdl:0,
    all:{f2g3:-2,f2f3:0,f2g2:-2,f2e2:-2,f2g1:-2,f2f1:-2,f2e1:-2}},
  {id:'oc2-mate-two-1',tier:3,track:'practice',skill:'mate',motif:'forced mate over multiple defenses',family:'line sacrifice with bishop',
    fen:'q5nr/1ppknQpp/3p4/1P2p3/4P3/B1PP1b2/B5PP/5K2 w - - 1 18',goal:'mate',check:'mate',within:2,provenance:publicPuzzle},
  {id:'oc2-rook-win-1',tier:3,track:'practice',skill:'endgame',motif:'rook versus pawn: converting',family:'rook capture or king opposition',
    fen:'7r/8/8/7P/5K2/8/7k/8 b - - 0 1',goal:'convert',check:'tablebase',table:'KRvKP',wdl:2,
    all:{h8g8:0,h8f8:0,h8e8:0,h8d8:0,h8c8:0,h8b8:0,h8a8:0,h8h7:0,h8h6:0,h8h5:2,h2h3:2,h2g2:0,h2h1:0,h2g1:0}},
  {id:'oc2-mate-two-2',tier:3,track:'assessment',skill:'mate',motif:'forced mate over multiple defenses',family:'queen cage with king approach',
    fen:'8/8/8/8/6Q1/8/8/k2K4 w - - 0 1',goal:'mate',check:'mate',within:2},
  {id:'oc2-rook-draw-2',tier:3,track:'assessment',skill:'endgame',motif:'pawn versus rook: drawing resources',family:'pawn double-tempo disruption',
    fen:'8/8/3r4/5K2/8/8/5P2/6k1 w - - 0 1',goal:'hold-draw',check:'tablebase',table:'KRvKP',wdl:0,
    all:{f5g5:-2,f5e5:-2,f5g4:-2,f5f4:-2,f5e4:-2,f2f3:-2,f2f4:0}},
];
const tableHash={KPvK:'02fd2bdcd92821c869458f019f63524def1c9e7a2862ca8d2b16dc7712b16183',
  KRvKP:'3968c2bfced3a5ecfbb54166ec13d4e7b70f3b03c495af4ae87cad2ec75a0749'};
const proofCache=new Map();

function evaluate(row) {
  if (proofCache.has(row.id)) return proofCache.get(row.id);
  const board=checkedBoard(row.fen);
  const legal=board.moves({verbose:true});
  let solutions,proof;
  if(row.check==='rule'){
    const isGoal={
      'castle-kingside':m=>m.isKingsideCastle(),
      'capture-en-passant':m=>m.isEnPassant(),
      'promote-to-knight':m=>m.promotion==='n',
    }[row.goal];
    solutions=legal.filter(isGoal).map(toUci);
    proof={status:'exhaustive-legal-enumeration',target:row.goal};
  }else if(row.check==='mate'){
    const result=exactMate({fen:row.fen,maxMoves:row.within});
    if(result.status!=='proven'||!result.solutions.every(m=>m.mateIn===row.within))throw new Error('Mate catalog proof no longer holds: '+row.id);
    solutions=result.solutions.map(m=>m.uci);
    proof={status:'exhaustive-forced-mate',withinMoves:row.within,visited:result.visited};
  }else if(row.check==='avoid-one'){
    const {findings,abstained}=scanDirectTactics({fen:row.fen,played:row.probe,maxNodes:512});
    const result=findings.find(x=>x.motif==='check-evasion-concedes-mate'&&x.missed);
    if(!result||abstained.length)throw new Error('Defense catalog proof no longer holds: '+row.id);
    solutions=result.solutions;
    proof={status:'exhaustive-immediate-evasions',opponentMovesConsidered:1,refutations:result.refutations};
  }else if(row.check==='tablebase'){
    const legalUci=legal.map(toUci);
    if(legalUci.length!==Object.keys(row.all).length||!legalUci.every(m=>Object.hasOwn(row.all,m))||
      Math.max(...Object.values(row.all))!==row.wdl)throw new Error('Tablebase fixture incomplete: '+row.id);
    solutions=legalUci.filter(m=>row.all[m]===row.wdl);
    proof={status:'pinned-syzygy-wdl-snapshot',table:row.table,sha256:tableHash[row.table],
      perspective:'root-side-to-move',rootWdl5:row.wdl,moveWdl5:{...row.all},rootHalfmoveClock:0};
  }else throw new Error('Unknown catalog proof.');
  if(!solutions.length||solutions.length===legal.length)throw new Error('Exercise must have at least one acceptable and one refutable move: '+row.id);
  const result={solutions:[...solutions].sort(),proof};
  proofCache.set(row.id,result);
  return result;
}

/**
 * Trusted evaluator catalog, not an assistant/participant response. Strip
 * solution/proof/motif metadata as appropriate; the durable assignment
 * service owns the allowlist exposed for each learning condition.
 */
export function curriculumCatalog({track='practice',audience}={}) {
  if(!tracks.has(track)||audience!==undefined&&!audiences.includes(audience))throw new TypeError('Unknown curriculum track or audience.');
  const base=records.filter(r=>r.track===track&&(audience===undefined||audiences[r.tier-1]===audience)).map(row=>{
    const {solutions,proof}=evaluate(row);
    const provenance=row.provenance??(row.check==='tablebase'?{...own,
      verificationUrl:SYZYGY+row.table+'.rtbw'}:own);
    return {
      id:row.id,version:VERSION,fen:row.fen,goal:row.within===2?'mate-within-two':row.goal,solutions:[...solutions],motif:row.motif,
      familyId:row.family,family:row.family,sourceGroup:row.provenance?row.provenance.originalId:row.id,
      audience:audiences[row.tier-1],track:row.track,proof:structuredClone(proof),provenance:{...provenance},
      skill:row.skill,difficulty:row.tier,minutes:row.tier===1?2:row.tier===2?4:7,
      kind:row.track==='assessment'||['oc2-defense-1','oc2-rook-win-1','oc2-mate-two-1'].includes(row.id)
        ?'diagnostic':row.id==='oc2-castle-1'?'guided-practice':'independent-practice',
      prerequisites:row.id==='oc2-pawn-win-1'?['legal-move']:[],source:row.provenance?.sourceUrl??provenance.verificationUrl??'OpenChess original exercise',
    };
  });
  return [...base,...advancedTrainingCatalog({track,audience})];
}
