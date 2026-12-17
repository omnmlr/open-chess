import test from 'node:test';
import assert from 'node:assert/strict';
import {planCurriculum} from '../src/curriculum-plan.mjs';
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
