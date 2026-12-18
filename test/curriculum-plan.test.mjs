import test from 'node:test';
import assert from 'node:assert/strict';
import {planCurriculum,timePressurePracticeTiming} from '../src/curriculum-plan.mjs';
const now=Date.parse('2026-12-19T13:00:00Z'), DAY=86400000;
const i=(id,skill,kind,extra={})=>({id,skill,kind,family:id,minutes:4,difficulty:2,...extra});
const a=(itemId, days, extra={})=>({itemId,occurredAt:now-days*DAY,result:'correct',hintsUsed:0,...extra});
const ev=(skill,misses,evaluated=20,candidates=evaluated)=>({skill,detectorVersion:'v1',settingsHash:'h',condition:'uncued',firstEligible:{misses,evaluated,candidates,interval:{lower:misses/evaluated*.7}}});
const report=strata=>({modelVersion:'evidence-v1',scopeId:'alex-rapid',strata});

test('contrasting goal and evidence select a relevant activity without exposing bank answers',()=>{
 const items=[i('a','mate','diagnostic',{solutions:['secret answer']}),i('b','endgame','independent-practice')];
 const r=planCurriculum({items,minutes:4,goal:'endgame',assessment:report([ev('endgame',10)]),now});
 assert.equal(r.activities[0].itemId,'b');
 assert.equal(r.activities[0].gameEvidence.misses,10);
 assert.equal(JSON.stringify(r).includes('secret answer'),false);
 const other=planCurriculum({items,assessment:report([]),minutes:4,goal:'tactics',now});
 assert.equal(other.activities[0].itemId,'a');
 assert.match(other.activities[0].reason,/before inferring/);
});

test('hints lower target difficulty and switch activity, not apparent retained ability',()=>{
 const items=[
  i('old1','mate','independent-practice'),i('old2','mate','independent-practice'),
  i('a-independent','mate','independent-practice'),i('b-guided','mate','guided-practice',{difficulty:1})];
 const attempts=[a('old1',.4,{hintsUsed:2}),a('old2',.2,{hintsUsed:1})];
 const r=planCurriculum({items,attempts,minutes:4,goal:'tactics',now});
 assert.equal(r.activities[0].activity,'guided-practice');
 assert.equal(r.activities[0].estimatedDifficultyTarget,1);
 assert.match(r.activities[0].reason,/needed hints/);
});

test('review requires elapsed time; same family, answer exposure and hint do not establish transfer evidence',()=>{
 const items=[i('1','mate','independent-practice'),i('2','mate','independent-practice',{family:'1'}),
  i('3','mate','independent-practice'),i('4','mate','transfer',{difficulty:3}),
  i('5','mate','transfer',{family:'1'})];
 const earlier=[a('1',.5),a('2',.4),a('3',.2,{hintsUsed:1})];
 const none=planCurriculum({items,attempts:earlier,minutes:10,now});
 assert.equal(none.plannedMinutes,0);
 assert.equal(none.unfilledMinutes,10);
 const exposed=planCurriculum({items,attempts:[a('1',.5),a('3',.2)],
   exposures:[{itemId:'3',occurredAt:now-.3*DAY,answerSeen:true}],minutes:10,now});
 assert.ok(exposed.activities.every(x=>x.activity!=='transfer'));
 const later=planCurriculum({items,attempts:[a('1',4),a('3',.2)],minutes:10,now});
 assert.deepEqual(later.activities.map(x=>[x.itemId,x.activity]),[['1','delayed-review'],['4','transfer']]);
});

test('require distinct prior successes on prerequisites and report unknown or future events',()=>{
 const items=[i('x','legal-move','independent-practice'),i('y','legal-move','independent-practice'),
   i('z','endgame','independent-practice',{prerequisites:['legal-move']})];
 const blocked=planCurriculum({items,goal:'endgame',attempts:[a('future',-1),a('y',-1),a('x',.1)],minutes:4,now});
 assert.deepEqual(blocked.notices.missingPrerequisites,['legal-move']);
 assert.equal(blocked.notices.excludedFutureOrUnknownEvents,2);
 const ready=planCurriculum({items,goal:'endgame',attempts:[a('y',.4),a('x',.2)],minutes:4,now});
 assert.equal(ready.activities[0].itemId,'z');
});

test('scoped condition separation, bounds, ordering, and no time inflation',()=>{
 const items=[i('a','mate','diagnostic',{family:'opening-fam',evidenceSkills:['f1']}),i('b','endgame','diagnostic',{family:'opening-fam',minutes:1}),i('heavy','defense','diagnostic',{minutes:30})];
 const first=ev('f1',2,20);
 const second={...ev('f1',9,11),condition:'assisted'};
 const r=planCurriculum({items,assessment:report([second,first]),minutes:8,now,goal:'balanced'});
 assert.equal(r.activities[0].gameEvidence.sourceCondition,'uncued');
 assert.equal(r.activities[0].gameEvidence.skill,'f1');
 assert.equal(r.plannedMinutes,4);
 assert.equal(r.unfilledMinutes,4);
 assert.equal(r.notices.itemsOverBudget,1);
 assert.throws(()=>planCurriculum({items,assessment:report([]),attempts:[a('a',.2,{scopeId:'wrong'})],now}),/scope/);
 assert.throws(()=>planCurriculum({items:[items[0],items[0]],now}),/Duplicate/);
});

test('worked and guided receipts cannot be counted as independent prerequisites',()=>{
 const items=[i('w','mate','worked-example'),i('g','mate','guided-practice'),
   i('end','endgame','independent-practice',{prerequisites:['mate']})];
 const r=planCurriculum({items,attempts:[a('w',.1),a('g',.1)],goal:'endgame',now,minutes:20});
 assert.deepEqual(r.notices.missingPrerequisites,['mate']);
 assert.equal(r.unfilledMinutes,20);
});

test('unsupported goal stays unfilled rather than substituting unrelated beginner drills',()=>{
 const r=planCurriculum({items:[i('mate','mate','diagnostic')],goal:'strategy',level:'advanced',minutes:20,now});
 assert.equal(r.notices.goalAvailable,false);
 assert.deepEqual(r.activities,[]);
 assert.equal(r.unfilledMinutes,20);
});


test('scoped planning rejects anonymous events and future audit reports',()=>{
 const items=[i('mate','mate','independent-practice')];
 assert.throws(()=>planCurriculum({items,assessment:report([]),attempts:[a('mate',.1)],now}),/scope/);
 assert.throws(()=>planCurriculum({items,assessment:{...report([]),asOf:now+1},now}),/cutoff/);
});


test('durable rehearsal and non-novel assessment stay out of prerequisite evidence',()=>{
 const items=[i('x','legal-move','independent-practice'),i('y','legal-move','independent-practice'),
  i('end','endgame','independent-practice',{prerequisites:['legal-move']})];
 const attempts=[a('x',1,{evidence:'rehearsal'}),a('y',2,{evidence:'assessment-not-novel'})];
 const p=planCurriculum({items,attempts,goal:'endgame',now});
 assert.deepEqual(p.notices.missingPrerequisites,['legal-move']);
});

test('trusted durable review receipts supersede the standalone sketch schedule',()=>{
 const items=[i('test','mate','independent-practice')];
 const attempts=[a('test',1.1)];
 const due=planCurriculum({items,attempts,now,dueByItem:new Map([['test',true]])});
 assert.equal(due.activities[0].activity,'delayed-review');
 assert.equal(planCurriculum({items,attempts:[a('test',4)],now,dueByItem:new Map([['test',false]])}).activities.length,0);
});

test('mixed easy success or hard errors cannot shift an untested intermediate band; historical diagnostics are never scheduled',()=>{
 const candidates=[i('easy-practice','mate','independent-practice',{difficulty:1}),i('mid-practice','mate','independent-practice',{difficulty:2}),i('hard-practice','mate','independent-practice',{difficulty:3})];
 const easy=Array.from({length:4},(_,j)=>i('easy-test'+j,'mate','diagnostic',{difficulty:1})),hard=Array.from({length:4},(_,j)=>i('hard-test'+j,'mate','diagnostic',{difficulty:3})),mid=Array.from({length:6},(_,j)=>i('mid-test'+j,'mate','diagnostic',{difficulty:2}));
 const learned=(rows,result)=>rows.map((x,j)=>a(x.id,j+1,{result,evidence:'unseen-assessment'}));
 const e=planCurriculum({items:candidates,historicalItems:easy,attempts:learned(easy,'correct'),goal:'tactics',minutes:4,now});
 assert.equal(e.activities[0].estimatedDifficultyTarget,2);assert.equal(e.activities[0].itemId,'mid-practice');
 const h=planCurriculum({items:candidates,historicalItems:hard,attempts:learned(hard,'incorrect'),goal:'tactics',minutes:4,now});
 assert.equal(h.activities[0].estimatedDifficultyTarget,2);assert.equal(h.activities[0].itemId,'mid-practice');
 const success=planCurriculum({items:candidates,historicalItems:mid,attempts:learned(mid,'correct'),goal:'tactics',minutes:4,now});
 assert.equal(success.activities[0].estimatedDifficultyTarget,3);assert.equal(success.activities[0].practiceDifficultyBasis.reason,'adjacent-challenge');
 const anchored=planCurriculum({items:candidates,historicalItems:[...mid,...hard],attempts:[...learned(mid,'correct'),...learned(hard,'incorrect')],goal:'tactics',minutes:4,now});
 assert.equal(anchored.activities[0].estimatedDifficultyTarget,2);
 assert.ok(!JSON.stringify(anchored.activities).includes('test0'));
 assert.throws(()=>planCurriculum({items:candidates,historicalItems:[{...candidates[0],difficulty:3}],now}),/disagree/);
});

test('a genuine uncued first attempt followed by later assistance stays useful for planning without counting assisted success',()=>{
 const historical=[i('assess1','mate','diagnostic'),i('assess2','mate','diagnostic')];
 const items=[i('guided','mate','guided-practice',{difficulty:1}),i('middle','mate','independent-practice')];
 const attempts=[a('assess1',.2,{result:'incorrect',hintsUsed:0,laterHintsUsed:2,evidence:'unseen-assessment'}),a('assess2',.1,{result:'incorrect',hintsUsed:0,laterHintsUsed:1,evidence:'unseen-assessment'})];
 const p=planCurriculum({items,historicalItems:historical,attempts,goal:'tactics',minutes:4,now});
 assert.equal(p.activities[0].itemId,'guided');assert.equal(p.activities[0].practiceDifficultyBasis.attempts,2);
 assert.equal(p.activities[0].practiceDifficultyBasis.correct,0);assert.equal(p.activities[0].practiceDifficultyBasis.hintedRecentAttempts,2);
});

test('authored practice timers reserve real review time, cap short slots, and keep guided work untimed',()=>{
 const beginner=timePressurePracticeTiming({difficulty:1,minutes:2,kind:'independent-practice'});
 const intermediate=timePressurePracticeTiming({difficulty:2,minutes:2,kind:'independent-practice'});
 const advanced=timePressurePracticeTiming({difficulty:3,minutes:4,kind:'independent-practice'});
 assert.equal(beginner.targetSeconds,45);assert.equal(intermediate.targetSeconds,60);assert.equal(advanced.targetSeconds,90);
 const tiny=timePressurePracticeTiming({difficulty:1,minutes:1,kind:'independent-practice'});
 assert.equal(tiny.targetSeconds,30);assert.equal(tiny.reviewSeconds,30);
 const multi=timePressurePracticeTiming({difficulty:2,minutes:2,kind:'independent-practice',multiMove:true});
 assert.equal(multi.targetSeconds,80);assert.equal(multi.reviewSeconds,40);assert.equal(multi.adjustableTargetSeconds.maximumWithinPlannedSlot,80);
 const guided=timePressurePracticeTiming({difficulty:1,minutes:2,kind:'guided-practice'});
 assert.equal(guided.mode,'untimed');assert.equal(guided.untimedSeconds,120);assert.equal(guided.targetSeconds,undefined);
 for(const a of [beginner,intermediate,advanced,tiny,multi]){
   assert.ok(a.targetSeconds>=10&&a.targetSeconds<=300&&a.reviewSeconds>=a.minimumReviewSeconds);
   assert.match(a.interpretation,/not an independent assessment or measurement of player speed/);
 }
});
