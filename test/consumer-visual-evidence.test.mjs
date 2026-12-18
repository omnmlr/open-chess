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
  assert.equal(get('White game performance'),'Independent estimate · 17/17 potential choices');
  assert.equal(get('Black game performance'),'Sample-based estimate · 14/15 potential choices');
});
test('same-public-game authenticated avatar refresh does not allow reassignment to another game or private source',async()=>{
 const {attachReviewPresentation}=await import('../src/review-presentation.mjs');
 const q={accuracyRms:91,eligibleScoredPlies:6,accuracyCoverage:{potentiallyEligibleChoices:7},sampleBased:true,categories:{best:5,blunder:1},notAnalyzedPlies:0};
 const p={source:'public-provider',public:true,platform:'chess.com',sourceId:'daily/123',result:'1-0',white:{name:'PlayerOne',rating:1400,ratingBasis:'post-game'},black:{name:'PlayerTwo'}};
 const r=attachReviewPresentation({kind:'premium-game-review-page',result:'1-0',reviewCoverage:{totalPlies:14,reviewedPlies:14,complete:true},quality:{sides:{white:q,black:q}}},p);
 const s=createVisualEvidence(),issued=s.issue(r),index=issued.visualOptions.find(x=>x.type==='move-quality').index;
 // Synthetic JPEG envelope tests the projection boundary only; the public
 // helper independently decodes/reencodes real bounded provider JPEG bytes.
 const bytes=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(24,1),Buffer.from([255,217])]);
 const avatar={source:'chess.com-public-profile',dataUri:'data:image/jpeg;base64,'+bytes.toString('base64')};
 const same={...p,white:{...p.white,avatar}};
 assert.equal(s.show({receipt:issued.visualReceipt,index,enrichedPresentation:same}).visual.data.match.white.avatar,avatar.dataUri);
 assert.throws(()=>s.show({receipt:issued.visualReceipt,index,enrichedPresentation:{...same,sourceId:'daily/124'}}));
 assert.equal(s.show({receipt:issued.visualReceipt,index,enrichedPresentation:{...same,white:{name:'Impostor',avatar}}}).visual.data.match.white.avatar,undefined);
 assert.equal(s.show({receipt:issued.visualReceipt,index,enrichedPresentation:same,showName:false}).visual.data.match.white.avatar,undefined);
});

test('opening and rating high projections use complete selected evidence, never sampled or an all-time claim',()=>{
 const service=createVisualEvidence(),points=[{at:1,rating:1000},{at:2,rating:1100},{at:3,rating:1200}],pool={source:'pgn',timeClass:'rapid',rated:null,points};
 const report={kind:'career-insights',player:{name:'Private fixture'},overall:{games:3,wins:1,draws:1,losses:1},pools:[{...pool,ratingSummary:{observations:3,latest:points[2]}}],wrapped:{ratingSeries:[pool],openings:[{name:'Opening',eco:'C20',games:3,wins:1,draws:1,losses:1,scorePercentage:50},{name:'Broken',games:2,wins:3,draws:0,losses:0,scorePercentage:0}]}};
 const issued=service.issue(report),opening=issued.visualOptions.find(x=>x.type==='opening-performance'),high=issued.visualOptions.find(x=>x.title.startsWith('Rating high'));
 assert.ok(opening&&high);assert.equal(service.show({receipt:issued.visualReceipt,index:opening.index}).visual.data.openings.length,1);
 const card=service.show({receipt:issued.visualReceipt,index:high.index}).visual;
 assert.equal(card.data.primary.value,'1200');assert.equal(card.data.primary.label,'Recorded rating');assert.equal(card.data.playerName,undefined);assert.match(card.data.qualification,/3 selected rating records/);assert.match(card.coverage,/Not an all-time/);
 assert.equal(service.show({receipt:issued.visualReceipt,index:high.index,showName:true}).visual.data.playerName,'Private fixture');
 const noHigh=r=>assert.ok(!service.issue(r).visualOptions.some(x=>x.title.startsWith('Rating high')));
 noHigh({...report,pools:[{...report.pools[0],ratingSummary:{observations:4,latest:points[2]}}]});
 noHigh({...report,wrapped:{...report.wrapped,ratingSeries:[{...pool,points:[points[0],points[2],points[2]]}]}});
 noHigh({...report,pools:[{...report.pools[0],ratingSummary:{observations:3,latest:points[1]}}]});
});
test('learning progress distinguishes recorded activity and keeps active diagnostic withheld',()=>{
 const service=createVisualEvidence(),e={kind:'learning-evidence',assessmentFirstAttempts:3,assessmentFirstCorrect:2,practiceFirstAttempts:1,practiceFirstCorrect:0,guidedCompletions:2,assistedCompletions:1,familiarCompletions:1,delayedRecallSuccesses:0};
 assert.equal(service.issue({...e,withheld:true}).visualReceipt,undefined);
 assert.equal(service.issue({...e,assessmentFirstCorrect:4}).visualReceipt,undefined);
 const r=service.issue({...e,historyTruncated:true}),v=service.show({receipt:r.visualReceipt}).visual;
 assert.equal(v.type,'training-progress');assert.equal(v.data.practiceFirstCorrect,0);assert.equal(v.data.assistedCompletions,1);assert.match(v.coverage,/Recent retained/);assert.match(v.coverage,/not rated ability/);
});
test('clock comparison gives only clock metrics and measured sample counts rather than cohort total alone',()=>{
 const s=createVisualEvidence(),r=s.issue({kind:'career-comparison',left:{label:'Before',games:10},right:{label:'After',games:5},metrics:[{id:'score',label:'Game score',left:30,right:50,unit:'%',leftN:10,rightN:5},{id:'move-time',label:'Median move time',left:12,right:null,unit:'s',leftN:14,rightN:0}]});
 const clock=r.visualOptions.find(v=>v.title==='Time management');assert.ok(clock);
 const rows=s.show({receipt:r.visualReceipt,index:clock.index}).visual.data.rows;assert.equal(rows.length,1);assert.equal(rows[0].firstN,14);assert.equal(rows[0].second,null);assert.equal(rows[0].sampleUnit,'moves');
});
test('comparable-item skill estimates retain observed interval and authored level, mixed assessments are not scored',()=>{
 const s=createVisualEvidence(),r=s.issue({kind:'player-skill-profile',dimensions:[{label:'Calculation',assessment:{attempts:5,correct:3,estimatePct:58.3,interval95:[23.1,88.2],predictionScope:{difficulty:2}}},{label:'Opening knowledge',assessment:{attempts:6,correct:3,estimatePct:null,predictionStatus:'mixed-strata'}}]});
 const [a,b]=s.show({receipt:r.visualReceipt}).visual.data.items;assert.match(a.detail,/observed 95% interval 23.1–88.2%/);assert.match(a.detail,/authored level 2/);assert.equal(b.value,null);assert.match(b.detail,/no single estimate/);
});
