import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {CONSUMER_REVIEW_LIMITS,ConsumerReviewError,reviewGame,reviewPosition} from '../src/consumer-review.mjs';

const realEngine=process.env.OPENCHESS_TEST_STOCKFISH;
const game=`[Event "DoNotEchoEvent"]
[White "DoNotEchoWhite"]
[Black "DoNotEchoBlack"]
[Result "0-1"]

1. f3 {DoNotEchoComment} e5 2. g4 Qh4# 0-1`;

test('only one completed legal standard game; bounded before any engine launch',async()=>{
  const rejects=[
    [game+'\n'+game,'invalid_pgn'],
    [game.replaceAll('0-1','*'),'unfinished_game'],
    [game.replace('f3','Nf8'),'invalid_pgn'],
    ['[Variant "Chess960"]\n'+game,'invalid_pgn'],
    ['x'.repeat(CONSUMER_REVIEW_LIMITS.pgnBytes+1),'invalid_pgn'],
    ['[White "SensitivePerson"]\n1. SecretBadMove 1-0','invalid_pgn'],
    ['1. '+('e4 '.repeat(CONSUMER_REVIEW_LIMITS.plies+1))+'1-0','too_many_plies'],
  ];
  for(const [pgn,code] of rejects){
    await assert.rejects(reviewGame({pgn,enginePath:'/operator/nonexistent'}),e=>
      e instanceof ConsumerReviewError&&e.code===code&&!e.message.includes('SensitivePerson')&&!e.message.includes('SecretBadMove'));
  }
});
test('invalid positions, unconfigured engine and external cancellation return fixed safe error classes',async()=>{
  await assert.rejects(reviewPosition({fen:'invalid-SecretCanary'}),e=>e.code==='invalid_fen'&&!e.message.includes('SecretCanary'));
  await assert.rejects(reviewGame({pgn:game,enginePath:'/operator/SecretEngineCanary'}),e=>e.code==='unavailable'&&!e.message.includes('SecretEngineCanary'));
  const controller=new AbortController();controller.abort('SecretAbortReason');
  await assert.rejects(reviewGame({pgn:game,signal:controller.signal}),e=>e.code==='cancelled'&&!e.message.includes('SecretAbortReason'));
});
test('terminal FEN reports rules and deliberately omits fabricated engine output',async()=>{
  const out=await reviewPosition({fen:'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3',
    enginePath:'/operator/nonexistent'});
  assert.equal(out.summary,'Checkmate');
  assert.equal(out.engine,undefined);
  assert.equal(out.positions[0].evaluation,undefined);
  assert.deepEqual(out.coverage.analyzedPlies,[]);
});
test('real Stockfish and chess replay agree across exact snapshots; no tags or comments cross the boundary',
  {skip:!realEngine},async()=>{
    const r=await reviewGame({pgn:game,enginePath:realEngine});
    assert.match(r.engine,/stockfish/i);
    assert.equal(r.positions.length,5);
    assert.deepEqual(r.coverage.analyzedPlies,[0,1,2,3]);
    const b=new Chess();
    const moves=['f3','e5','g4','Qh4#'];
    r.positions.forEach((p,i)=>{
      if(i)b.move(moves[i-1],{strict:true});
      assert.equal(p.fen,b.fen());
      assert.equal(p.ply,i);
      assert.equal(p.turn,b.turn()==='w'?'white':'black');
      if(i<4){
        assert.equal(p.evaluation.perspective,p.turn);
        const line=new Chess(p.fen);
        for(const m of p.variation)assert.ok(line.move(m,{strict:true}));
      }else assert.equal(p.evaluation,undefined);
    });
    assert.equal(r.positions[3].evaluation.kind,'mate');
    assert.equal(r.positions[3].evaluation.value,1);
    assert.ok(!JSON.stringify(r).includes('DoNotEcho'));
  });
test('longer review preserves every snapshot but never exceeds five scored engine positions',
  {skip:!realEngine},async()=>{
    const pgn='[Result "1/2-1/2"]\n\n1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 1/2-1/2';
    const r=await reviewGame({pgn,enginePath:realEngine});
    assert.equal(r.positions.length,13);
    assert.deepEqual(r.positions.filter(x=>x.evaluation).map(x=>x.ply),r.coverage.analyzedPlies);
    assert.equal(r.coverage.analyzedPlies.length,5);
    assert.match(r.summary,/not every move/);
  });
