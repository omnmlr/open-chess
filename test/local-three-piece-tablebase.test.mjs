import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createReplay} from '../src/rules.mjs';
import {probeThreePieceEndgame} from '../src/local-three-piece-tablebase.mjs';
const probe=fen=>probeThreePieceEndgame({fen,permitted:true});
const winning='8/4P1k1/4K3/8/8/8/8/8 w - - 0 1';
const drawn='k7/8/8/8/8/8/P7/K7 w - - 0 1';

test('native tablebase verifies arbitrary king/pawn winner/draw and all promotion alternatives without external I/O',()=>{
  const r=probe(winning);
  assert.equal(r.sentExternal,false);assert.equal(r.status,'available');assert.equal(r.wdl5,2);assert.equal(r.category,'win');assert.equal(r.dtz50Rounded,1);
  assert.equal(r.coverage.completeReferenceMoveMap,true);assert.equal(r.coverage.legalMoves,r.moves.length);
  const promotion=Object.fromEntries(r.moves.filter(m=>m.uci.startsWith('e7e8')).map(m=>[m.uci.at(-1),m.rootPerspectiveWdl5AtZero]));
  assert.deepEqual(promotion,{n:0,b:0,r:2,q:2});
  assert.ok(r.referencePreservingMoves.includes('e7e8q'));
  assert.ok(!r.referencePreservingMoves.includes('e7e8n'));
  const d=probe(drawn);assert.equal(d.wdl5,0);assert.equal(d.dtz50Rounded,0);assert.equal(d.coverage.completeReferenceMoveMap,true);
});
test('color/rank mirror and pawnless board symmetries retain reference scores and legal moves',()=>{
  const mirrored='8/8/8/8/8/4k3/4p1K1/8 b - - 0 1';
  const p=probe(winning),m=probe(mirrored);assert.equal(m.wdl5,p.wdl5);assert.equal(m.dtz50Rounded,p.dtz50Rounded);
  const rook=probe('7k/8/8/8/8/8/R7/K7 w - - 0 1');
  const rotated=probe('K7/R7/8/8/8/8/8/7k w - - 0 1');
  assert.deepEqual([rotated.wdl5,rotated.dtz50Rounded],[rook.wdl5,rook.dtz50Rounded]);
  const queen=probe('k7/8/8/8/8/8/2q5/7K b - - 0 1');
  assert.equal(queen.wdl5,2);assert.equal(queen.coverage.completeReferenceMoveMap,true);
  const replay=createReplay(queen.fen);
  assert.deepEqual(new Set(queen.moves.map(x=>x.uci)),new Set(replay.board.moves({verbose:true}).map(x=>x.from+x.to+(x.promotion??''))));
});
test('nonzero-clock and fifty-move uncertainty remain explicit; terminal outcomes are local rules',()=>{
  const q=probe('7k/8/8/8/8/8/R7/K7 b - - 99 1');
  assert.equal(q.wdl5,null);assert.equal(q.wdl5AtZero,-2);assert.equal(q.clock.conservativeDtzMargin,false);
  const r=probe('7k/8/8/8/8/8/R7/K7 w - - 150 76');
  assert.equal(r.status,'terminal');assert.equal(r.terminal,'seventy-five-moves');assert.equal(r.wdl5,0);
  const mate=probe('7k/6Q1/6K1/8/8/8/8/8 b - - 150 76');assert.equal(mate.terminal,'checkmate');assert.equal(mate.wdl5,-2);
});
test('unsupported material/castling, invalid positions, and absent permission do not trigger an external lookup',()=>{
  const fourth=probe('8/8/8/8/8/5k2/7p/R6K w - - 0 1');assert.equal(fourth.status,'unsupported');assert.equal(fourth.sentExternal,false);
  const castling=probe('k7/8/8/8/8/8/8/4K2R w K - 0 1');assert.equal(castling.status,'unsupported');
  assert.throws(()=>probeThreePieceEndgame({fen:'PRIVATE_CANARY',permitted:true}),e=>e.code==='invalid_position'&&!e.message.includes('PRIVATE_CANARY'));
  assert.throws(()=>probeThreePieceEndgame({fen:winning,permitted:false}),{code:'not_permitted'});
});
test('known repetition in supplied prefix is honored, not silently replaced by FEN-only table value',()=>{
  const start='7k/8/8/8/8/8/R7/K7 w - - 0 1';
  const cycle=['a2b2','h8g8','b2a2','g8h8'];
  const h=probeThreePieceEndgame({fen:start,moves:Array(4).fill(cycle).flat(),permitted:true});
  assert.equal(h.terminal,'fivefold-repetition');assert.equal(h.wdl5,0);assert.equal(h.sentExternal,false);
});
