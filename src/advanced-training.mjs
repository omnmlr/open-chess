import {Chess,DEFAULT_POSITION} from 'chess.js';
import {checkedBoard,pushUci,toUci} from './rules.mjs';
import {traceVariations} from './position-evidence.mjs';
import {analyzeCandidates} from './engine.mjs';
import {ROOK_SNAPSHOTS} from './advanced-endgame-snapshots.mjs';

const WDL_TABLE='https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/KRPvKR.rtbw';
const WDL_SHA256='1100e6deaee14ca9a56b69441208462c02ef45b3f56daa3d75f687eb5cf12319';
const AUDIENCES=['beginner','intermediate','advanced'];

export function advancedTrainingCatalog({track='practice',audience}={}){
  if(!['practice','assessment'].includes(track)||audience!==undefined&&!AUDIENCES.includes(audience))throw new TypeError('Unknown curriculum track or audience.');
  if(audience!==undefined&&audience!=='advanced')return [];
  return ROOK_SNAPSHOTS.filter(x=>x.track===track).map(row=>{
    const legal=checkedBoard(row.fen).moves({verbose:true}).map(toUci).sort();
    const all=Object.keys(row.moves).sort();
    if(legal.length!==all.length||legal.some((m,i)=>m!==all[i])||
      !Object.values(row.moves).every(v=>[-2,-1,0,1,2].includes(v))||
      Math.max(...Object.values(row.moves))!==row.wdl||![0,2].includes(row.wdl)){
      throw new Error('Rook endgame WDL fixture no longer matches the complete legal move set.');
    }
    const solutions=legal.filter(m=>row.moves[m]===row.wdl);
    if(!solutions.length||solutions.length===legal.length)throw new Error('Rook endgame requires both preserving and inferior moves.');
    return {
      id:row.id,version:'phase2-rook-supplement-1',fen:row.fen,goal:row.wdl===2?'convert':'hold-draw',
      solutions,motif:row.title,familyId:row.id,family:row.id,sourceGroup:row.id,
      audience:'advanced',track:row.track,skill:'endgame',difficulty:3,minutes:7,
      kind:row.track==='assessment'?'diagnostic':'independent-practice',prerequisites:[],
      source:WDL_TABLE,
      proof:{status:'pinned-syzygy-wdl-snapshot',table:row.table,sha256:WDL_SHA256,
        perspective:'root-side-to-move',rootWdl5:row.wdl,rootHalfmoveClock:0,moveWdl5:{...row.moves}},
      provenance:{type:'original-position',license:'MIT',verificationUrl:WDL_TABLE,
        verification:'Complete WDL map checked separately with python-chess; no binary table shipped.'},
    };
  });
}

// Authored position probes. These are pairs worth comparing, not "correct"
// moves. Opening prefixes are legal game moves, not copied annotations.
const labs=[
 {id:'oc2-pos-carlsbad',title:'Carlsbad structure: two competing pawn plans',
  san:'d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 O-O Bd3 Nbd7 Qc2 Re8 Nge2 Nf8 O-O c6 Rab1 a5',
  candidates:['b2b4','f2f3'],
  prompt:'Compare a queenside minority advance with preparing a center pawn break. Identify which pawns the candidate actually changes, a plausible reply, and what is still unproven.'},
 {id:'oc2-pos-iqp',title:'Isolated d-pawn: push now or improve a rook?',
  san:'d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Nf3 c5 dxc5 Bxc5 Bg5 O-O e3 Nc6 Be2 Be6 O-O',
  candidates:['d5d4','f8e8'],
  prompt:'Locate the isolated pawn and compare its advance with a rook move. Does the shown line liquidate, preserve, or move the liability? Do not assume all defenses transpose.'},
 {id:'oc2-pos-closed',title:'Locked center: b-pawn expansion or c-pawn contact?',
  san:'d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7',
  candidates:['b2b4','c4c5'],
  prompt:'Compare what each move changes on the queenside and how the defender may react. Separate observed pawn contact and file status from an inferred long-term plan.'},
 {id:'oc2-pos-rooks',title:'Two-rook conversion: advance, exchange, or activate?',
  fen:'r4rk1/pp3ppp/2p5/3P4/2P5/6P1/P4PBP/2R1R1K1 w - - 0 1',
  candidates:['d5c6','c4c5','e1e7'],
  prompt:'Compare how each continuation changes the passed-pawn geometry and rook access. Check whether an apparent gain remains after the opponent’s first reply.'},
 {id:'oc2-pos-bishop',title:'Bishop endgame: piece activity or pawn exchange?',
  fen:'8/5k2/pp1b1pp1/2pP3p/2P3PP/1P2KB2/P7/8 w - - 0 1',
  candidates:['f3e4','g4h5'],
  prompt:'Determine the bishop-square colors and examine two different practical choices. Compare the position after an answer, not just material points at the root.'},
];
function prepareLab(lab){
  const start=lab.fen??DEFAULT_POSITION;
  const board=lab.san?new Chess(start):checkedBoard(start);
  const moves=[];
  for(const token of (lab.san??'').split(' ').filter(Boolean))moves.push(toUci(board.move(token,{strict:true})));
  const fn=board.fen();
  const root=checkedBoard(fn);
  const candidates=lab.candidates.map(uci=>{
    const m=pushUci(root,uci); root.undo();
    return {uci,san:m.san};
  });
  return {id:lab.id,title:lab.title,fen:fn,initialFen:start,moves,prompt:lab.prompt,candidates,
    condition:'analysis-not-graded',provenance:{type:'original-prompt-and-position-probe',license:'MIT'}};
}

export function positionalStudyCatalog(){
  return labs.map(prepareLab);
}

/**
 * Local engine evidence on matched requested caps (actual depth may differ).
 * The server must keep enginePath/operator privileges out of participant args.
 */
export async function comparePositionalStudy({id,permitted,nodes=50_000,enginePath,signal}={}){
  if(permitted!==true)throw new Error('Positional comparisons are only for permitted offline or study positions.');
  const raw=labs.find(x=>x.id===id);
  if(!raw)throw new Error('Unknown positional study.');
  const study=prepareLab(raw);
  const studyArgs={fen:study.initialFen,moves:study.moves};
  const analyzed=await analyzeCandidates({...studyArgs,candidates:study.candidates.map(x=>x.uci),nodes,enginePath,signal});
  const lines=analyzed.candidates.map(x=>({id:x.move,uci:x.analysis.bestMoveEvidence.pv.slice(0,12)}));
  const matched=traceVariations({...studyArgs,variations:lines});
  return {
    study,
    engineEvidence:{full:analyzed,kind:'bounded-engine-candidate-comparison'},
    position:matched.root,
    lines:matched.variations,
    guidance:[
      'Search estimates or score bounds are not strategic truth or a unique grading key.',
      'Compare score types, root perspective, actual depth and bounds before drawing conclusions.',
      'Observed pawn, file, and material changes apply to the displayed variations, not all legal defenses.',
    ],
  };
}
