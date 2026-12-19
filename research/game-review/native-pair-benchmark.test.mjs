import test from 'node:test';
import assert from 'node:assert/strict';
import {benchmarkPair,rootDigest} from './native-pair-benchmark.mjs';

const root=rootDigest('fixture starting position',['e2e4']);
const provenance={engineSha256:'a'.repeat(64),networkSha256:'b'.repeat(64),profileSha256:'c'.repeat(64)};
const line=(uci,value,perspective='black')=>({root,provenance,uci,depth:10,score:{value,kind:'cp',bound:'exact',perspective},
  wdl:{win:1000,draw:0,loss:0,units:'per-mille',perspective:'black'}});
const base={root,provenance,playedUci:'g8f6',mover:'black',best:line('e7e5',585),played:line('g8f6',247)};
test('positive black-root CP and negative white display equivalents normalize identically',()=>{
  const opposite=x=>({...x,score:{...x.score,value:-x.score.value,perspective:'white'},
    wdl:{...x.wdl,win:0,loss:1000,perspective:'white'}});
  assert.deepEqual(benchmarkPair(base),benchmarkPair({...base,best:opposite(base.best),played:opposite(base.played)}));
  assert.deepEqual(benchmarkPair(base).cp,[585,247]);
});
test('saturated WDL is not a missing sample or a claim that CP did not fall',()=>{
  assert.equal(benchmarkPair(base).wdlLossUnits,0);
  assert.equal(benchmarkPair(base).saturated,true);
  assert.equal(benchmarkPair({...base,played:{...base.played,wdl:null}}).wdlLossUnits,null);
});
test('same board without same history, unequal depth, bounds and mate cannot enter CP lane',()=>{
  for(const mutate of [
    {...base.played,root:rootDigest('fixture starting position',[])},
    {...base.played,depth:11},
    {...base.played,score:{...base.played.score,bound:'upperbound'}},
    {...base.played,score:{...base.played.score,kind:'mate',value:1}},
  ]) assert.equal(benchmarkPair({...base,played:mutate}).ok,false);
});
test('root recovery fields cannot substitute for provenance; bad ordering is excluded',()=>{
  assert.equal(benchmarkPair({...base,played:{...base.played,provenance:{...provenance,networkSha256:'d'.repeat(64)}}}).reason,'mismatched-search-provenance');
  assert.equal(benchmarkPair({...base,provenance:{}}).reason,'unknown-provenance');
  assert.equal(benchmarkPair({...base,played:line('g8f6',700)}).reason,'unstable-or-incoherent-order');
  assert.equal(benchmarkPair({...base,played:line('a7a6',247)}).reason,'wrong-root-or-move');
});
