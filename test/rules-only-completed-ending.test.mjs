import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectCompletedPgnEnding as inspect} from '../src/premium-game-review.mjs';

const pgn=(moves,result='1/2-1/2',fen)=>`[White "FixturePersonPrivate"]
[Black "FixtureOpponentPrivate"]
[Site "FixtureSitePrivate"]
[Result "${result}"]
${fen?`[SetUp "1"]\n[FEN "${fen}"]\n`:''}
${moves} ${result}`;
const read=(moves,result,fen)=>inspect({pgn:pgn(moves,result,fen),permitted:true});

test('completed PGNs keep exact mate, stalemate and played underpromotion without engine or private game metadata',()=>{
  const mate=read('1. f3 e5 2. g4 Qh4#','0-1');
  assert.equal(mate.automaticEnd,'checkmate');assert.equal(mate.recordedResult,'0-1');
  assert.deepEqual(mate.lastPlayedMove,{san:'Qh4#',uci:'d8h4'});assert.equal(mate.finalPosition.ply,4);
  assert.match(mate.finalPosition.fen,/rnb1kbnr\/pppp1ppp\/8\/4p3\/6Pq\/5P2\/PPPPP2P\/RNBQKBNR w/);
  const stale=read('1. Qg6',undefined,'7k/5K2/8/6Q1/8/8/8/8 w - - 0 1');
  assert.equal(stale.automaticEnd,'stalemate');assert.equal(stale.recordedResult,'1/2-1/2');
  const promote=read('1. a8=N',undefined,'7k/P7/7K/8/8/8/8/8 w - - 0 1');
  assert.equal(promote.automaticEnd,'insufficient-material');
  assert.deepEqual(promote.lastPlayedMove,{san:'a8=N',uci:'a7a8n'});
  assert.equal(promote.finalPosition.fen,'N6k/8/7K/8/8/8/8/8 b - - 0 1');
  for(const result of [mate,stale,promote]){
    assert.equal(result.kind,'completed-game-ending-rules-only');
    assert.match(result.summary,/no engine evaluation or move grades/);
    assert.doesNotMatch(JSON.stringify(result),/Fixture|token|continuation|accuracy/);
    assert.deepEqual(Object.keys(result).sort(),['automaticEnd','finalPosition','kind','lastPlayedMove','recordedResult','resultBasis','summary']);
  }
});
test('recorded adjudication, claimable draws and automatic draws stay distinct',()=>{
  const two='1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8';
  const threefold=read(two),fivefold=read(two+' 5. Nf3 Nf6 6. Ng1 Ng8 7. Nf3 Nf6 8. Ng1 Ng8');
  assert.equal(threefold.automaticEnd,null);assert.equal(fivefold.automaticEnd,'fivefold-repetition');
  const fifty=read('50. Rf2',undefined,'7k/8/8/8/8/8/6R1/K7 w - - 99 50');
  assert.equal(fifty.automaticEnd,null);assert.match(fifty.finalPosition.fen,/ b - - 100 50$/);
  const seventyFive=read('75. Rf2',undefined,'7k/8/8/8/8/8/6R1/K7 w - - 149 75');
  assert.equal(seventyFive.automaticEnd,'seventy-five-moves');
  const record=read('1. e4 e5','0-1');
  assert.equal(record.automaticEnd,null);assert.equal(record.recordedResult,'0-1');
  assert.match(record.resultBasis,/cause not established/);
  assert.equal(record.lastPlayedMove.san,'e5');
});
test('reject ongoing, contradictory, out-of-bounds, and non-PGN-only requests without producing a result',()=>{
  assert.throws(()=>read('1. e4','*'),{code:'unfinished_game'});
  assert.throws(()=>read('1. f3 e5 2. g4 Qh4#','1-0'),{code:'invalid_pgn'});
  assert.throws(()=>read('1. Qg6','1-0','7k/5K2/8/6Q1/8/8/8/8 w - - 0 1'),{code:'invalid_pgn'});
  assert.throws(()=>read('1. a8=N Kh7',undefined,'7k/P7/7K/8/8/8/8/8 w - - 0 1'),{code:'invalid_pgn'});
  assert.throws(()=>inspect({pgn:' '.repeat(65_536)+'1.e4 e5 0-1',permitted:true}),{code:'invalid_pgn'});
  assert.throws(()=>inspect({pgn:pgn('1. e4 e5','0-1'),permitted:false}),{code:'not_permitted'});
  assert.throws(()=>inspect({continuation:'not-opened',permitted:true}),{code:'invalid_pgn'});
  assert.throws(()=>inspect({pgn:pgn('1. e4 e5','0-1'),reviewJobToken:'not-opened',permitted:true}),{code:'invalid_pgn'});
});
