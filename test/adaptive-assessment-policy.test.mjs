import test from 'node:test';
import assert from 'node:assert/strict';
import {learningBank} from '../src/learning-bank.mjs';
import {selectAdaptiveAssessmentItem,summarizeAdaptiveAssessmentEvidence} from '../src/adaptive-assessment-policy.mjs';
const bank=learningBank(),catalog=[...bank.all.values()];
const domain=r=>r.proof?.withinMoves===2?'calculation':r.topic;
const row=id=>bank.all.get(id);
const events=(topic,tier)=>catalog.filter(r=>r.kind==='diagnostic'&&domain(r)===topic&&r.difficulty===tier);
const clean=(r,outcome='correct',overrides={})=>({itemId:r.id,outcome,condition:'independent',hintsUsed:0,firstAttempt:true,session:'current',...overrides});
const select=o=>selectAdaptiveAssessmentItem({catalog,...o});

test('authored foundations and intermediate routes start in different actual bank domains',()=>{
  const first=select({startingLevel:'foundations'}),mid=select({startingLevel:'intermediate'});
  assert.equal(row(first.itemId).topic,'board');
  assert.equal(row(first.itemId).difficulty,1);
  assert.equal(row(mid.itemId).topic,'defense');
  assert.equal(row(mid.itemId).difficulty,2);
  assert.equal(row(select({startingLevel:'advanced'}).itemId).difficulty,3);
  assert.equal(select({topics:['board'],startingLevel:'intermediate'}).action,'stop');
  assert.equal(select({topics:['time-management']}).reason,'no-catalog-coverage');
  assert.equal(select({topics:['calculation'],startingLevel:'foundations'}).action,'stop');
  assert.equal(select({topics:['calculation'],startingLevel:'intermediate'}).basis,'adjacent-catalog-coverage');
});

test('wrong, ambiguous, skip and resume remain distinct in a synthetic learner transcript',()=>{
  const first=select({topics:['material'],startingLevel:'intermediate'});
  const a=row(first.itemId);
  const ambiguous={itemId:a.id,outcome:'clarification',session:'current'};
  assert.deepEqual(select({topics:['material'],pendingItemId:a.id,history:[ambiguous],minutesRemaining:0}),{action:'resume',itemId:a.id});
  const second=select({topics:['material'],history:[ambiguous,clean(a,'incorrect')]});
  const b=row(second.itemId);
  assert.equal(b.difficulty,2);assert.notEqual(a.family,b.family);
  const skip={itemId:b.id,outcome:'skipped',session:'current'};
  const third=select({topics:['material'],history:[clean(a,'incorrect'),skip]});
  assert.equal(row(third.itemId).difficulty,2);
  const other=clean(row(third.itemId),'incorrect');
  const after=select({topics:['material'],history:[clean(a,'incorrect'),skip,other]});
  assert.equal(after.basis,'repeated-comparable-misses');
  assert.equal(row(after.itemId).difficulty,1);
  const assessed=summarizeAdaptiveAssessmentEvidence({catalog,history:[clean(a,'incorrect'),skip,other]}).find(x=>x.topic==='material');
  assert.deepEqual(assessed.bands,[
    {difficulty:1,independentAttempts:0,correct:0,interpretation:'unknown'},
    {difficulty:2,independentAttempts:2,correct:0,interpretation:'repeated-comparable-misses'}
  ]);
});

test('only distinct clean endgame successes permit a one-band challenge; guided, hinted and repeat are not proof',()=>{
  const [a,b]=events('endgame',2);
  const noisy=[clean(a,'correct',{condition:'guided'}),clean(a),clean(b,'correct',{hintsUsed:1}),clean(b)];
  const q=select({topics:['endgame'],history:noisy});
  assert.equal(row(q.itemId).difficulty,2);
  const report=summarizeAdaptiveAssessmentEvidence({catalog,history:noisy}).find(x=>x.topic==='endgame');
  assert.ok(report.bands.every(x=>x.independentAttempts===0&&x.interpretation==='unknown'));
  const trueHistory=[clean(a),clean(b)];
  const challenged=select({topics:['endgame'],history:trueHistory,minutesRemaining:12});
  assert.equal(challenged.basis,'adjacent-challenge');
  assert.equal(row(challenged.itemId).difficulty,3);
  const insufficient=select({topics:['endgame'],history:trueHistory,minutesRemaining:2});
  assert.equal(insufficient.basis,'starting-band-fallback');
  assert.equal(row(insufficient.itemId).difficulty,2);
  const hardMiss=clean(row(challenged.itemId),'incorrect');
  const avoidRechallenge=select({topics:['endgame'],history:[...trueHistory,hardMiss],minutesRemaining:12});
  assert.equal(row(avoidRechallenge.itemId).difficulty,2);
});

test('budget, completion limit, and interrupted pending step are bounded and deterministic',()=>{
  let minutes=15,history=[],topics=[];
  for(let i=0;i<12;i++){
    const q=select({history,minutesRemaining:minutes});
    if(q.action==='stop')break;
    assert.equal(q.action,'present');
    assert.ok(q.estimatedMinutes<=minutes);
    minutes-=q.estimatedMinutes;
    topics.push(domain(row(q.itemId)));
    history.push(clean(row(q.itemId)));
  }
  assert.ok(new Set(topics).size>=5);
  assert.equal(select({history,minutesRemaining:minutes}).action,'stop');
  assert.equal(select({minutesRemaining:0}).reason,'budget-exhausted');
  assert.equal(select({pendingItemId:'missing-item'}).reason,'unknown-current-item');
  const consumed=catalog.filter(r=>r.kind==='diagnostic').slice(0,12).map(r=>clean(r,'skipped'));
  assert.equal(select({history:consumed,minutesRemaining:120}).reason,'session-item-limit');
});
