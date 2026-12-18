import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_POSITION} from 'chess.js';
import {reviewMoveMotifs,proveImmediateDefense} from '../src/review-tactical-geometry.mjs';

test('legal knight fork records concrete targets without promising forced gain',()=>{
  const r=reviewMoveMotifs({fen:'8/4k3/3q4/8/8/4N3/8/K7 w - - 0 1',line:['e3f5']});
  const fork=r.motifs.find(m=>m.kind==='fork-geometry');
  assert.deepEqual(fork.targets.map(x=>x.square).sort(),['d6','e7']);
  assert.equal(r.move.san,'Nf5+');assert.equal(r.line.nominalChangeCp,0);assert.equal(r.sacrificeEvidence,null);
});
test('new absolute pin, discovered check and king skewer are verified from exact board rays',()=>{
  let r=reviewMoveMotifs({fen:'4k3/4n3/8/8/8/8/8/R6K w - - 0 1',line:['a1e1']});
  assert.deepEqual(r.motifs.find(x=>x.kind==='absolute-pin-geometry').pinned,{square:'e7',piece:'n'});
  r=reviewMoveMotifs({fen:'4k3/8/8/8/8/8/4N3/4R2K w - - 0 1',line:['e2c3']});
  assert.deepEqual(r.motifs.find(x=>x.kind==='discovered-check').checkingSquares,['e1']);
  r=reviewMoveMotifs({fen:'4q3/8/4k3/8/8/8/8/R6K w - - 0 1',line:['a1e1']});
  assert.equal(r.motifs.find(x=>x.kind==='king-skewer-geometry').behind.square,'e8');
});
test('exact immediate defense enumeration catches the Fool’s Mate enabling move, not a forced loss',()=>{
  const r=proveImmediateDefense({fen:DEFAULT_POSITION,moves:['f2f3','e7e5'],played:'g2g4'});
  assert.equal(r.status,'exact-enumeration');
  assert.deepEqual(r.played.opponentMates,[{uci:'d8h4',san:'Qh4#'}]);
  assert.ok(r.safeMoves.some(x=>x.uci==='g2g3'));assert.equal(r.uniqueAvoidance,false);
  assert.equal(r.alternatives.length,r.legalMoveCount);
});
test('motif claims never survive illegal continuation or history',()=>{
  assert.throws(()=>reviewMoveMotifs({fen:DEFAULT_POSITION,line:['e2e5']}));
  assert.throws(()=>reviewMoveMotifs({fen:DEFAULT_POSITION,moves:['e2e4'],line:['d2d4']}));
  const r=reviewMoveMotifs({fen:DEFAULT_POSITION,line:['e2e4','e7e5']});
  assert.deepEqual(r.motifs,[]);assert.equal(r.sacrificeEvidence,null);
});
