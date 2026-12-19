import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_POSITION,Chess} from 'chess.js';
import {assessSaturation as assess,assessSaturationScalar as scalar} from '../research/game-review/wdl-saturation-evidence.mjs';

function line(uci,value,side,win,draw=0,depth=12){
  return {uci,score:{kind:'cp',value,bound:'exact',perspective:side},depth,
    wdl:{win,draw,loss:1000-win-draw,perspective:side,units:'per-mille'}};
}
function roots({fen=DEFAULT_POSITION,moves=[],side='white',played='d2d4',best='e2e4',cp=[900,180],wdl=[1000,990]}={}){
  const b=new Chess(fen);for(const u of moves)b.move(u);
  return {fen,moves,played,permitted:true,comparison:{startFen:fen,fen:b.fen(),moves:[...moves],
    row:{side,uci:played,best:line(best,cp[0],side,wdl[0]),played:line(played,cp[1],side,wdl[1]),comparison:{status:'exact-estimates'}}}};
}
test('legal white-ceiling and black-floor examples emit separate unclassified evidence',()=>{
  const a=assess(roots());
  assert.equal(a.evidence?.kind,'engine-advantage-loss-despite-saturated-wdl');
  assert.equal(a.evidence.cause,'unconfirmed');assert.equal(a.evidence.wdlExpectedScoreLoss,0.01);
  const b=assess(roots({moves:['e2e4'],side:'black',played:'e7e5',best:'c7c5',cp:[-180,-900],wdl:[10,0]}));
  assert.equal(b.evidence?.kind,'engine-position-deteriorated-while-already-disfavored');
  for(const r of [a,b]){assert.ok(r.evidence.scoreIndexLoss>0.1);assert.equal(r.grade,undefined);assert.equal(r.accuracy,undefined);}
});
test('outside the closed tails, small index change, zero change, or sign disagreement produce no flag',()=>{
  for(const params of [{wdl:[1000,989]},{cp:[260,245]},{cp:[200,200]},{cp:[900,-180]}])assert.equal(assess(roots(params)).evidence,null);
});
test('bounds, missing WDL, mismatched depth, invalid WDL, and reversed CP/WDL order abstain',()=>{
  for(const edit of [
    x=>x.played.score.bound='upperbound',x=>x.best.wdl=null,x=>x.played.depth=11,
    x=>x.played.wdl.draw=50,x=>x.best.score.value=90,x=>x.best.wdl={...x.best.wdl,win:985,loss:15}
  ]){
    const a=roots();edit(a.comparison.row);
    assert.equal(assess(a).evidence,null);
  }
});
test('mate distance never grants a numeric flag, even with both saturated',()=>{
  const r=roots().comparison.row;
  Object.assign(r.best.score,{kind:'mate',value:3});Object.assign(r.played.score,{kind:'mate',value:7});
  assert.equal(scalar(r).evidence,null);
});
test('mismatched root/prefix, unsafe scope and contradictory played receipt are rejected',()=>{
  for(const edit of [x=>x.permitted=false,x=>x.comparison.moves=['e2e4'],x=>x.comparison.fen='other',
    x=>x.comparison.row.best.uci='a7a6',x=>x.comparison.row.played.uci='a2a3',x=>x.comparison.row.comparison.status='unstable-search-order']){
    const a=roots();edit(a);assert.equal(assess(a).evidence,null);
  }
});
test('actual mate, stalemate outcome or forced mover has no numeric evidence',()=>{
  const fen='7k/5Q2/6K1/8/8/8/8/8 w - - 0 1';
  assert.equal(assess(roots({fen,played:'f7g7',best:'f7e6'})).status,'terminal-played');
  assert.equal(assess(roots({fen,played:'f7e6',best:'f7g7'})).status,'terminal-played');
  assert.equal(assess(roots({fen,played:'f7f6',best:'f7g7'})).status,'terminal-alternative');
  assert.equal(assess(roots({fen:'7k/6Q1/8/8/8/8/8/K7 b - - 0 1',side:'black',played:'h8g7'})).status,'forced-no-choice');
});
