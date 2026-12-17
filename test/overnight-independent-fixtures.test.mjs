import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {Chess} from 'chess.js';
import {parsePgn} from '../src/history.mjs';

const contents=(name)=>readFileSync(new URL(`./fixtures/overnight-review/${name}.pgn`,import.meta.url),'utf8');
const resultFromPerspective=(result,color)=>result==='1/2-1/2'?'draw':(result==='1-0')===(color==='w')?'win':'loss';

test('independent controlled career fixture contains 6 comparable dates in distinct time pools and no uncompleted games',()=>{
  const {games,rejected}=parsePgn(contents('controlled-career'));
  assert.deepEqual(rejected,[]);
  assert.equal(games.length,12);
  const rows=games.map(g=>{
    const side=g.headers.White==='ReviewStudent'?'w':'b';
    const playerRating=Number(g.headers[side==='w'?'WhiteElo':'BlackElo']);
    const opponentRating=Number(g.headers[side==='w'?'BlackElo':'WhiteElo']);
    assert.equal(g.complete,true);
    const board=new Chess(g.startFen);
    for(const ply of g.plies){
      assert.equal(board.fen(),ply.before);
      const move=board.move({from:ply.uci.slice(0,2),to:ply.uci.slice(2,4),promotion:ply.uci[4]});
      assert.equal(move.san,ply.san);
      assert.equal(board.fen(),ply.after);
    }
    assert.equal(g.plies.filter(x=>x.turn===side).length,3);
    assert.equal(board.isGameOver(),false,'result is a synthetic completed non-board outcome, not a mating line');
    return {time:g.headers.TimeControl,date:g.headers.Date,side,relative:opponentRating-playerRating,outcome:resultFromPerspective(g.result,side)};
  });
  const by=(time)=>rows.filter(r=>r.time===time);
  const rapid=by('600+0'),blitz=by('180+2');
  assert.equal(rapid.length,6);assert.equal(blitz.length,6);
  const g=a=>a.map(({date,side,relative})=>({date,side,relative}));
  assert.deepEqual(g(rapid),g(blitz));
  assert.deepEqual(rapid.map(r=>r.outcome),['win','win','loss','win','draw','win']);
  assert.deepEqual(blitz.map(r=>r.outcome),['loss','loss','win','loss','draw','loss']);
  // Deliberately hand-calculated independently of the product report.
  assert.equal(rapid.filter(r=>r.outcome==='win').length+0.5*rapid.filter(r=>r.outcome==='draw').length,4.5);
  assert.equal(blitz.filter(r=>r.outcome==='win').length+0.5*blitz.filter(r=>r.outcome==='draw').length,1.5);
});

test('clock stress fixture is a legal completed game despite missing and inconsistent clock annotations',()=>{
  const {games,rejected}=parsePgn(contents('clock-edges'));
  assert.deepEqual(rejected,[]);assert.equal(games.length,1);assert.equal(games[0].plies.length,14);
  assert.equal(games[0].complete,true);
  const found=[...contents('clock-edges').matchAll(/\[%clk (\d+):(\d+):(\d+)\]/g)].map(m=>60*Number(m[2])+Number(m[3])+3600*Number(m[1]));
  assert.equal(found.length,13); // one malformed white annotation
  assert.ok(found.includes(167)); // impossible post-clock increase to 2:47 is intentional
});
