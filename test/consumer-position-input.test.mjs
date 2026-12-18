import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareScreenshotPosition} from '../src/consumer-position-input.mjs';
import {proveOfflineMate} from '../src/consumer-mate-proof.mjs';
import {checkedBoard,pushUci,toUci} from '../src/rules.mjs';
import {exactMate} from '../src/puzzles.mjs';

const rows=['.......k','.....K..','......Q.','........','........','........','........','........'];
const base={rows,orientation:'white-bottom',turn:'white',standalone:true,permitted:true};
const fen='7k/5K2/6Q1/8/8/8/8/8 w - - 0 1';
const proofArgs={fen,standalone:true,permitted:true};
test('screenshot transcription: either observed orientation reconstructs same legal position',()=>{
  for(const args of [base,{...base,orientation:'black-bottom',rows:rows.slice().reverse().map(row=>row.split('').reverse().join(''))}]){
    const prepared=prepareScreenshotPosition(args);assert.equal(prepared.status,'validated-position');assert.equal(prepared.fen,fen);
    assert.match(prepared.transcription,/not read or verified/);assert.match(prepared.assumptions.join(' '),/repetitions are not known/);
  }
});
test('uncertain orientation, turn, history, home-square castling and legally possible EP ask before producing FEN',()=>{
  const ambiguous=prepareScreenshotPosition({rows,permitted:true});
  assert.equal(ambiguous.status,'needs-clarification');assert.deepEqual(ambiguous.questions.map(x=>x.field),['orientation','turn']);assert.equal(ambiguous.fen,undefined);
  const history=prepareScreenshotPosition({...base,standalone:undefined});
  assert.deepEqual(history.questions.map(x=>x.field),['standalone']);assert.equal(history.fen,undefined);
  const castles=prepareScreenshotPosition({...base,rows:['r...k..r','........','........','........','........','........','........','R...K..R']});
  assert.equal(castles.status,'needs-clarification');assert.deepEqual(castles.possibleCastling,['K','Q','k','q']);assert.equal(castles.fen,undefined);
  const ep=prepareScreenshotPosition({...base,rows:['.......k','........','........','...pP...','........','........','........','K.......']});
  assert.equal(ep.status,'needs-clarification');assert.deepEqual(ep.possibleEnPassant,['d6']);assert.equal(ep.fen,undefined);
  const confirmed=prepareScreenshotPosition({...base,rows:['.......k','........','........','...pP...','........','........','........','K.......'],enPassant:'d6'});
  assert.equal(confirmed.status,'validated-position');assert.match(confirmed.fen,/ w - d6 0 1$/);
  const noEp=prepareScreenshotPosition({...base,rows:['.......k','........','........','...pP...','........','........','........','K.......'],halfmove:2});
  assert.equal(noEp.status,'validated-position');assert.match(noEp.fen,/ w - - 2 1$/);
});
test('geometric but illegal pinned EP does not demand clarification; explicit noncapturable target is canonicalized',()=>{
  const pinned=['....r..k','........','........','...pP...','........','........','........','....K...'];
  const response=prepareScreenshotPosition({...base,rows:pinned});
  assert.equal(response.status,'validated-position');assert.match(response.fen,/ w - - 0 1$/);
  const canonical=prepareScreenshotPosition({...base,rows:pinned,enPassant:'d6'});
  assert.equal(canonical.status,'validated-position');assert.match(canonical.fen,/ w - - 0 1$/);assert.match(canonical.assumptions.join(' '),/Canonical FEN/);
});
test('invalid or prohibited position never produces puzzle FEN',()=>{
  for(const args of [{...base,permitted:false},{...base,rows:['........']},{...base,rows:['.......k','.....K..','......Q.','........','........','........','........','P.......']},{...base,castling:'K'},{...base,enPassant:'d6'},{...base,rows:['R......k',...rows.slice(1)]},{...base,orientation:'unknown'}]){
    const r=prepareScreenshotPosition(args);assert.ok(['invalid-position','not-permitted'].includes(r.status),JSON.stringify(r));assert.equal(r.fen,undefined);
  }
});
test('bounded worker proves mate in one/two and all first moves; replay legal mating SAN',async()=>{
  const prepared=prepareScreenshotPosition(base);
  const result=await proveOfflineMate({...proofArgs,fen:prepared.fen,maxMoves:1});
  assert.equal(result.status,'proven');assert.equal(result.proofComplete,true);assert.ok(result.solutions.some(x=>x.san==='Qh5#'));
  for(const solution of result.solutions){const board=checkedBoard(fen);pushUci(board,solution.uci);assert.ok(board.isCheckmate());}
  const mate2Fen='8/8/8/8/8/2K5/2Q5/k7 w - - 0 1';
  const direct=exactMate({fen:mate2Fen,maxMoves:2});assert.ok(direct.solutions.some(x=>x.mateIn===2));
  const proof=await proveOfflineMate({...proofArgs,fen:mate2Fen,maxMoves:2});
  assert.equal(proof.proofComplete,true);assert.deepEqual(proof.solutions,direct.solutions);
  for(const first of proof.solutions.filter(x=>x.mateIn===2)){
    const b=checkedBoard(mate2Fen);pushUci(b,first.uci);
    for(const reply of b.moves({verbose:true})){pushUci(b,toUci(reply));assert.ok(b.moves().some(san=>san.endsWith('#')));b.undo();}
  }
});
test('worker makes no false proof on budget, deadline, cancellation or prohibited use',async()=>{
  assert.equal((await proveOfflineMate({...proofArgs,permitted:false})).status,'not-permitted');
  assert.equal((await proveOfflineMate({...proofArgs,standalone:false})).status,'needs-clarification');
  for(const r of [await proveOfflineMate({...proofArgs,budget:1}),await proveOfflineMate(proofArgs,{wallMs:1})]){
    assert.ok(['budget-exhausted','wall-time-exhausted'].includes(r.status),JSON.stringify(r));assert.equal(r.proofComplete,false);assert.deepEqual(r.solutions,[]);
  }
  const controller=new AbortController(),pending=proveOfflineMate(proofArgs,{signal:controller.signal});
  assert.equal((await proveOfflineMate(proofArgs)).status,'busy');controller.abort();
  const interrupted=await pending;assert.equal(interrupted.status,'interrupted');assert.equal(interrupted.proofComplete,false);
  assert.equal((await proveOfflineMate({...proofArgs,maxMoves:1})).status,'proven');
});

test('missing FEN never silently proves the default starting board',async()=>{
  const r=await proveOfflineMate({standalone:true,permitted:true,maxMoves:1});
  assert.equal(r.status,'invalid-position');assert.equal(r.proofComplete,false);
});

test('impossible promotion counts cannot be normalized or certified',async()=>{
  const x=prepareScreenshotPosition({rows:['.......k','........','........','........','........','........','PPPPPPPP','KQQ.....'],orientation:'white-bottom',turn:'white',standalone:true,permitted:true});
  assert.equal(x.status,'invalid-position');assert.equal(x.fen,undefined);
  const proof=await proveOfflineMate({fen:'7k/8/8/8/8/8/PPPPPPPP/KQQ5 w - - 0 1',standalone:true,permitted:true,maxMoves:1});
  assert.equal(proof.status,'invalid-position');assert.equal(proof.proofComplete,false);
});

test('an explicitly uncertain piece does not authorize analysis even on a legal-looking board',()=>{
  const x=prepareScreenshotPosition({rows:['.......k','.....K..','......Q.','........','........','........','........','........'],orientation:'white-bottom',turn:'white',uncertainSquares:['g6','g6'],standalone:true,permitted:true});
  assert.equal(x.status,'needs-clarification');assert.equal(x.fen,undefined);assert.match(x.questions[0].question,/g6/);
});
