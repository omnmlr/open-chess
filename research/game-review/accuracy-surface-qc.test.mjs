import test from 'node:test';
import assert from 'node:assert/strict';
import {roundedInterval,accuracySurfaceQc} from './accuracy-surface-qc.mjs';

const sample=(fixture,surface,display,extra={})=>({fixture,surface,display,side:'white',
  inputProfile:'synthetic-profile',producerVersion:'synthetic-v1',mode:'full',rounding:'nearest',...extra});
const twoFixtures=[
  sample('synthetic-a','history','59.4'),sample('synthetic-a','walkthrough','60.1'),
  sample('synthetic-b','history','43.25'),sample('synthetic-b','walkthrough','43.22'),
];
test('two fictional conflicting scores exclude one exact shared score within each matched context',()=>{
  assert.deepEqual(accuracySurfaceQc(twoFixtures),{validRows:4,quarantined:0,comparablePairs:2,infeasiblePairs:2,unresolvedPairs:0,withinSurfaceConflicts:0});
  assert.deepEqual(accuracySurfaceQc(twoFixtures.toReversed()),accuracySurfaceQc(twoFixtures));
});
test('unknown mode or different mode/context/side cannot establish a pair',()=>{
  const h=sample('synthetic-a','history','20');
  for(const extra of [{mode:'unknown'},{mode:'quick'},{inputProfile:'other'},{side:'black'},{producerVersion:'other'},{rounding:'unknown'}]){
    const r=accuracySurfaceQc([h,sample('synthetic-a','walkthrough','80',extra)]);
    assert.equal(r.comparablePairs,0);
    assert.equal(r.infeasiblePairs,0);
  }
});
test('adjacent closed rounding envelopes touch; other precision can overlap',()=>{
  const h=sample('synthetic-b','history','55.0');
  for(const w of ['55.1','55.04','55.0'])assert.equal(accuracySurfaceQc([h,sample('synthetic-b','walkthrough',w)]).unresolvedPairs,1);
  assert.deepEqual(roundedInterval('0'),[0,1_000_000]);
  assert.deepEqual(roundedInterval('100.0'),[199_900_000,200_000_000]);
  assert.equal(roundedInterval('100.000001'),null);
  assert.equal(roundedInterval('055.0'),null);
});
test('inconsistent replicate within a source is flagged rather than voted into a cross-source conflict',()=>{
  const r=accuracySurfaceQc([sample('synthetic-a','history','20'),sample('synthetic-a','history','40'),sample('synthetic-a','walkthrough','60')]);
  assert.equal(r.withinSurfaceConflicts,1);
  assert.equal(r.comparablePairs,0);
});
