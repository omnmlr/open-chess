import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_POSITION} from 'chess.js';
import {reviewMoveMotifs,proveImmediateDefense} from '../src/review-tactical-geometry.mjs';

test('a checking castle moves its rook; does not falsely claim a discovered check',()=>{
  const result=reviewMoveMotifs({fen:'5k2/8/8/8/8/8/8/4K2R w K - 0 1',line:['e1g1']});
  assert.equal(result.move.san,'O-O+');
  assert.ok(!result.motifs.some(x=>x.kind==='discovered-check'));
});
test('en passant may reveal a genuine stationary rook check and verified pawn capture',()=>{
  const result=reviewMoveMotifs({fen:'8/8/8/R2Pp2k/8/8/8/K7 w - e6 0 1',line:['d5e6']});
  assert.equal(result.move.san,'dxe6+');
  assert.deepEqual(result.motifs.find(x=>x.kind==='discovered-check').checkingSquares,['a5']);
  assert.equal(result.line.nominalChangeCp,100);
});
test('underpromotion retains exact material and automatic ending; no extra line after dead position',()=>{
  const fen='8/4P1k1/8/8/8/8/8/K7 w - - 0 1';
  const result=reviewMoveMotifs({fen,line:['e7e8n']});
  assert.equal(result.move.san,'e8=N+');
  assert.equal(result.line.terminal,'insufficient-material');
  assert.equal(result.line.nominalChangeCp,200);
  assert.throws(()=>reviewMoveMotifs({fen,line:['e7e8n','g7h7']}));
});
test('exact 75-move rule and historical fivefold repetition do not permit extra analysis plies',()=>{
  const fen='4k2r/8/8/8/8/8/8/K5N1 w - - 149 76';
  assert.equal(reviewMoveMotifs({fen,line:['g1f3']}).line.terminal,'seventy-five-moves');
  assert.throws(()=>reviewMoveMotifs({fen,line:['g1f3','h8h7']}));
  const history=Array(3).fill(['g1f3','g8f6','f3g1','f6g8']).flat().concat(['g1f3','g8f6','f3g1']);
  const result=proveImmediateDefense({fen:DEFAULT_POSITION,moves:history,played:'f6g8'});
  assert.equal(result.played.terminal,'fivefold-repetition');
  assert.deepEqual(result.played.opponentMates,[]);
  assert.equal(result.alternatives.length,result.legalMoveCount);
});
