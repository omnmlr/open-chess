import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {createCaroKannStarterCourse} from '../src/opening-course-caro-kann.mjs';
import {createCaroKannDelayedTransfer} from '../src/opening-course-transfer.mjs';
const DAY=86400000;
function manager(){
  let time=42;
  const now=()=>time;
  const course=createCaroKannStarterCourse({now});
  const transfer=createCaroKannDelayedTransfer({course,now});
  function complete({first='c8f5',second='e7e6',chapterId='advance',mode='guided'}={}){
    const x=course.start({chapterId,mode});
    course.act(x.session,{action:'move',expectedRevision:0,move:first});
    const done=course.act(x.session,{action:'move',expectedRevision:1,move:second});
    assert.equal(done.view.turnRole,'complete');
    return done;
  }
  return {course,transfer,complete,date:value=>time=value};
}
const move=(m,p,uci,revision=0)=>m.transfer.act(p.session,{action:'move',expectedRevision:revision,move:uci});
test('only actual eligible practice source can start; never return the delayed board early',()=>{
  const m=manager();
  assert.equal(m.transfer.start({recallDueAt:0}).status,'source-unavailable');
  const active=m.course.start();
  assert.equal(m.transfer.start(active.session).status,'source-ineligible');
  const deviation=m.complete({first:'c6c5'});
  const learned=m.complete();
  const timing=m.transfer.start(learned.session);
  assert.deepEqual(timing,{status:'not-due',message:'The delayed exercise is not ready.',availableAt:42+DAY});
  m.date(42+DAY-1);assert.equal(m.transfer.start(learned.session).status,'not-due');
  m.date(42+DAY);assert.equal(m.transfer.start(deviation.session).status,'source-ineligible');
  const exercise=m.transfer.start(learned.session);
  assert.notEqual(exercise.view.fen,learned.view.positions.at(-1).fen);
  assert.equal(exercise.view.revision,0);
  assert.equal(exercise.view.sideToMove,'black');
  assert.equal(new Chess(exercise.view.fen).turn(),'b');
  assert.doesNotMatch(JSON.stringify(exercise.view),/Bg4|c8g4|Bf5|outside-bishop|relative.{0,3}pin|review/i);
  assert.equal(exercise.view.evidence,undefined);
  assert.equal(m.transfer.start(learned.session).session,exercise.session);
});
test('no hints, early reveal, or scoring invalid moves; first legal copied move is retained',()=>{
  const m=manager(),s=m.complete();m.date(42+DAY);
  const p=m.transfer.start(s.session);
  for(const action of ['hint','show-answer']){
    const response=m.transfer.act(p.session,{action,expectedRevision:0});
    assert.equal(response.view.feedback.code,'move-only');
    assert.equal(response.view.evidence,undefined);
  }
  assert.equal(move(m,p,'d3f5').view.feedback.code,'wrong-side');
  assert.equal(move(m,p,'a7a4').view.feedback.code,'illegal-move');
  assert.equal(move(m,p,'...Bg4').view.feedback.code,'move-format');
  const extraSuffix=move(m,p,'c8g4q').view;
  assert.equal(extraSuffix.feedback.code,'illegal-move');
  assert.equal(extraSuffix.revision,0);
  assert.equal(extraSuffix.evidence,undefined);
  const copied=move(m,p,'c8f5').view;
  assert.equal(copied.feedback.code,'target-not-observed');
  assert.equal(copied.evidence.demonstratedTargetMove,false);
  assert.equal(copied.evidence.sampleSize,1);
  assert.match(copied.evidence.meaning,/not an estimate.*proof of transfer or mastery/);
  assert.deepEqual(copied.review.whyCopyingFails.map(m=>m.san),['Bf5','Bxf5']);
  assert.equal(move(m,p,'c8g4',0).view.feedback.code,'stale');
  assert.equal(move(m,p,'c8g4',1).view.feedback.code,'already-reviewed');
  assert.deepEqual(m.transfer.start(s.session).view.attempt,copied.attempt);
});
test('active bishop idea on the changed position is observed, not engine-best or mastery',()=>{
  const m=manager(),s=m.complete({mode:'uncued'});m.date(42+DAY);
  const p=m.transfer.start(s.session);
  const observed=move(m,p,'c8g4').view;
  assert.equal(observed.evidence.demonstratedTargetMove,true);
  assert.equal(observed.evidence.kind,'delayed-uncued-near-transfer-observation');
  assert.doesNotMatch(JSON.stringify(observed),/"correct":|\belo\b|proven-mastery/i);
  assert.match(observed.review.meaning,/not a forced or best engine line/);
  const b=new Chess(p.view.fen);
  for(const m of observed.review.example)assert.equal(b.move(m.san).san,m.san);
  assert.equal(m.transfer.act(p.session,{action:'resume'}).view.revision,1);
});
test('different sensible legal move is an observation rather than a chess error',()=>{
  const m=manager(),s=m.complete();m.date(42+DAY);
  const observed=move(m,m.transfer.start(s.session),'c8d7').view;
  assert.equal(observed.evidence.demonstratedTargetMove,false);
  assert.match(observed.feedback.message,/Bd7 is legal development/);
});
