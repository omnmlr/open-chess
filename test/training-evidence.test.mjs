import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  createTrainingAssignment, submitTrainingAttempt, revealTrainingCue, getTrainingReview,
} from '../src/training-evidence.mjs';

const learner = 'private-pool-a';
const epoch = Date.parse('2026-01-01T00:00:00Z');
const day = 86_400_000;
const when = d => epoch + day*d;
const item = {
  id:'source-puzzle-001', version:'2026-01', fen:'6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1',
  motif:'back rank', goal:'mate', solutions:['a1a8'], familyId:'pair-a', sourceGroup:'source-a',
};
function issue(id,time,mode='practice',priorAttempts=[],priorExposures=[],substitute=item) {
  return createTrainingAssignment({id,playerScope:learner,mode,item:substitute,now:when(time),priorAttempts,priorExposures});
}
const solve = (record, date, move='a1a8') => submitTrainingAttempt({assignment:record,move,now:when(date)}).attempt;
const schedule = (attempts, issue, date) => getTrainingReview({
  attempts, positionKey:issue.record.item.positionKey, playerScope:learner, now:when(date),
});

test('assessment is neutral and emits an exposure on issue before any attempt',()=>{
  const a=issue('opa-1',0,'assessment');
  assert.equal(a.record.novelty,'unseen-in-record');
  assert.deepEqual(Object.keys(a.view).sort(),['assignedAt','fen','goal','id','instruction','mode','objective']);
  assert.equal(a.view.goal,'mate');
  assert.equal(a.exposure.assignmentId,a.view.id);
  assert.equal(a.exposure.familyId,'pair-a');
  assert.throws(()=>revealTrainingCue({assignment:a.record,cue:'hint',now:when(0)}),/disabled/);
  assert.equal(solve(a.record,0).evidence,'unseen-assessment');
});

test('novel only means unseen in this record; mirrors and unknown grouping are conservative',()=>{
  const a=issue('opa-2',0,'assessment');
  // Distinct position with same problem family; black is now to move.
  const mirrored={...item,fen:'r5k1/8/8/8/8/8/5PPP/6K1 b - - 0 1',solutions:['a8a1']};
  assert.equal(issue('opaque-3',1,'assessment',[],[a.exposure],mirrored).record.novelty,'seen-related');
  assert.equal(issue('opaque-4',1,'assessment',[],[a.exposure],{...item,id:'same-pos-other-id'}).record.novelty,'seen-position');
  assert.equal(issue('opaque-5',1,'assessment',[],[],{...item,familyId:null}).record.novelty,'unknown');
  assert.equal(issue('opaque-6',1,'assessment',[],[a.exposure],{...mirrored,familyId:'pair-b'}).record.novelty,'seen-related');
  assert.equal(issue('opaque-7',1,'assessment',[],[{...a.exposure,playerScope:'other'}]).record.novelty,'unseen-in-record');
});

test('catalog and submitted UCI are strict, and all legal accepted alternatives receive credit',()=>{
  assert.throws(()=>issue('opa-8',0,'practice',[],[],{...item,solutions:['a1a8q']}),/canonical UCI/);
  const a=issue('opa-9',0);
  assert.throws(()=>solve(a.record,0,'a1a8q'),/illegal/);
  assert.throws(()=>solve(a.record,0,'a1h8'),/illegal/);
  assert.equal(solve(a.record,0,'a1a7').result,'incorrect');
  const exam={...item,fen:'7k/5Q2/6K1/8/8/8/8/8 w - - 0 1',solutions:['f7g7','f7f8']};
  assert.equal(solve(issue('alt-1',0,'assessment',[],[],exam).record,0,'f7g7').result,'correct');
  assert.equal(solve(issue('alt-2',0,'assessment',[],[],exam).record,0,'f7f8').result,'correct');
});

test('record cue and answer separately, snapshot survives selected catalog mutation',()=>{
  const current={...item,solutions:['a1a8']};
  const a=issue('opa-10',0,'practice',[],[],current);
  current.solutions[0]='a1a5';
  const hint=revealTrainingCue({assignment:a.record,cue:'hint',now:when(1)});
  const answer=revealTrainingCue({assignment:hint,cue:'answer',now:when(2)});
  assert.equal(a.record.cueAt,null);
  assert.equal(answer.cueAt,new Date(when(1)).toISOString());
  assert.equal(solve(answer,2).evidence,'cued-practice');
  assert.equal(solve(answer,2).answerVisible,true);
  assert.equal(solve(answer,2).result,'correct');
  assert.throws(()=>solve(answer,1),/cannot predate a recorded cue/);
});

test('an exact network retry returns one attempt; replacing a submitted answer is disallowed',()=>{
  const a=issue('opa-11',0);
  const attempt=solve(a.record,0);
  assert.deepEqual(submitTrainingAttempt({assignment:a.record,move:'a1a8',now:when(1),existingAttempt:attempt}),
    {attempt,replayed:true});
  assert.throws(()=>submitTrainingAttempt({assignment:a.record,move:'a1a7',now:when(1),existingAttempt:attempt}),/already recorded/);
  assert.throws(()=>revealTrainingCue({assignment:a.record,cue:'answer',now:when(1),existingAttempt:attempt}),/separate teaching/);
});

test('same-day review spam and duplicate attempt rows cannot advance a review interval',()=>{
  const start=issue('start',0);
  const attempts=[solve(start.record,0)];
  for(let k=1;k<=6;++k){
    const a=issue('retry-'+k,k/10,'review',attempts,[start.exposure]);
    attempts.push(solve(a.record,k/10));
  }
  assert.equal(schedule(attempts,start,0.9).credited,0);
  assert.equal(schedule(attempts,start,0.9).dueAt,new Date(when(1)).toISOString());
  const due=issue('due-real',1,'review',attempts,[start.exposure]);
  const first=solve(due.record,1);
  assert.equal(first.evidence,'delayed-uncued-retrieval');
  attempts.push(first,first);
  assert.deepEqual(schedule(attempts,start,2),{stage:1,credited:1,dueAt:new Date(when(4)).toISOString(),due:false});
});

test('a due cued review starts the short interval but earns no retention credit',()=>{
  const initial=issue('original',0);
  const attempts=[solve(initial.record,0)];
  const due=issue('due-one',1,'review',attempts,[initial.exposure]);
  const hinted=revealTrainingCue({assignment:due.record,cue:'hint',now:when(1)});
  attempts.push(solve(hinted,1));
  assert.equal(schedule(attempts,initial,1).credited,0);
  assert.equal(schedule(attempts,initial,1).dueAt,new Date(when(2)).toISOString());
});

test('two assignments issued for one due date cannot both count as spaced retrieval',()=>{
  const initial=issue('initial',0);
  const attempts=[solve(initial.record,0)];
  const a=issue('due-a',1,'review',attempts,[initial.exposure]);
  const b=issue('due-b',1,'review',attempts,[initial.exposure]);
  attempts.push(solve(a.record,1),solve(b.record,5));
  assert.deepEqual(schedule(attempts,initial,5),{stage:1,credited:1,dueAt:new Date(when(4)).toISOString(),due:true});
});

test('a first assessment is not mixed into the review interval nor another player history',()=>{
  const a=issue('unseen',0,'assessment');
  const other={...solve(a.record,0),mode:'practice',playerScope:'other'};
  assert.deepEqual(schedule([solve(a.record,0),other],a,10),{stage:0,credited:0,dueAt:null,due:false});
});
