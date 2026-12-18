import test from 'node:test';
import assert from 'node:assert/strict';
import {createVisualEvidence} from '../src/consumer-visual-evidence.mjs';
test('visual receipts derive only actual report fields, no stored data, private name default',()=>{
  let now=0;const service=createVisualEvidence({secret:'test only stable key',now:()=>now});
  const result=service.issue({kind:'career-insights',player:{name:'Private player'},overall:{games:3,wins:2,draws:1,losses:0},
    wrapped:{moves:67,wins:2,streaks:{longestWin:2},ratingSeries:[{source:'lichess',timeClass:'blitz',rated:true,points:[{at:1,rating:900},{at:2,rating:910}]}]}});
  assert.equal(result.visualOptions.length,3);assert.ok(!result.visualReceipt.includes('Private player'));
  const outcome=service.show({receipt:result.visualReceipt,index:0});
  assert.deepEqual(outcome.visual.data,{wins:2,draws:1,losses:0});
  const card=service.show({receipt:result.visualReceipt,index:2});
  assert.equal(card.visual.data.primary.value,'3');assert.equal(card.visual.data.playerName,undefined);
  assert.equal(service.show({receipt:result.visualReceipt,index:2,showName:true}).visual.data.playerName,'Private player');
  assert.throws(()=>service.show({receipt:result.visualReceipt.slice(0,5)+(result.visualReceipt[5]==='A'?'B':'A')+result.visualReceipt.slice(6),index:0}));
  assert.throws(()=>service.show({receipt:result.visualReceipt,index:9}));
  now=16*60_000;assert.throws(()=>service.show({receipt:result.visualReceipt}));
});
test('missing evidence stays unknown and user cannot create new numerical values',()=>{
  const s=createVisualEvidence();
  const r=s.issue({kind:'player-skill-profile',dimensions:[{label:'Calculation',assessment:{attempts:0,estimatePct:null}},{label:'Tactics',assessment:{attempts:6,correct:3,estimatePct:50}}]});
  const v=s.show({receipt:r.visualReceipt,index:0});
  assert.equal(v.visual.data.items[0].value,null);
  assert.equal(v.visual.data.items[1].value,50);
  assert.throws(()=>s.show({receipt:'ocv1.arbitrary'}));
});
test('game accuracy share cards disclose incomplete scored choices even when the reviewed game is complete',()=>{
  const s=createVisualEvidence();
  const quality=(n,potential,reliability)=>({accuracyRms:95.1,eligibleScoredPlies:n,accuracyCoverage:{potentiallyEligibleChoices:potential},sampleBased:n!==potential,reliability,categories:{brilliant:0,great:0,blunder:1},notAnalyzedPlies:0});
  const r=s.issue({kind:'premium-game-review-page',reviewCoverage:{totalPlies:33,reviewedPlies:33,complete:true},quality:{sides:{white:quality(17,17,'descriptive-engine-estimate'),black:quality(14,15,'descriptive-engine-estimate')}}});
  const get=title=>s.show({receipt:r.visualReceipt,index:r.visualOptions.find(v=>v.title===title).index}).visual.data.qualification;
  assert.equal(get('White game performance'),'Independent estimate · 17 of 17 potential choices');
  assert.equal(get('Black game performance'),'Sample-based estimate · 14 of 15 potential choices');
});
