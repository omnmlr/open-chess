import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {createCaroKannStarterCourse} from '../src/opening-course-caro-kann.mjs';

const start = (service,chapterId='advance',mode='uncued')=>service.start({chapterId,mode});
function action(service,result,action,move) {
  return service.act(result.session,{action,expectedRevision:result.view.revision,...(move?{move}:{})});
}
const last = r=>r.view.positions.at(-1);

test('demo starts with White but asks the reader only to watch; no evidence credited',()=>{
  const service=createCaroKannStarterCourse();
  let r=start(service,'advance','demonstration');
  assert.equal(r.view.sideToMove,'white');
  assert.equal(r.view.learnerColor,null);
  assert.equal(r.view.canSubmitMove,false);
  assert.equal(r.view.turnRole,'watch');
  const no=action(service,r,'move','e2e4');
  assert.equal(no.view.feedback.code,'watch-only');
  assert.equal(last(no).fen,last(r).fen);
  for(let i=1;i<=8;i++){
    r=action(service,r,'next');
    assert.equal(last(r).ply,i);
  }
  assert.equal(r.view.turnRole,'complete');
  assert.equal(r.view.evidence,undefined);
});

test('uncued starts at an actual Black decision and conceals solutions and future scripted replies',()=>{
  const service=createCaroKannStarterCourse();
  const r=start(service);
  assert.equal(last(r).san,'e5');
  assert.equal(new Chess(last(r).fen).turn(),'b');
  assert.equal(r.view.sideToMove,'black');
  assert.equal(r.view.learnerColor,'black');
  assert.equal(r.view.orientation,'black');
  assert.equal(r.view.turnRole,'your-move');
  assert.equal(r.view.canSubmitMove,true);
  for(const uci of ['c8f5','c6c5','g1f3','d4c5','e7e6'])assert.ok(!JSON.stringify(r.view).includes(uci));
  assert.ok(!('answers' in r.view));
  const resumed=service.act(r.session,{action:'resume'});
  assert.deepEqual(resumed.view.positions,r.view.positions);
  assert.equal(resumed.view.revision,0);
});

test('accepts both independently legal Advance plans and replies once as White',()=>{
  const service=createCaroKannStarterCourse();
  for(const [plan,answer,san] of [['c8f5','g1f3','Nf3'],['c6c5','d4c5','dxc5']]){
    const r=start(service), a=action(service,r,'move',plan);
    assert.equal(a.view.feedback.code,'accepted');
    assert.deepEqual(a.view.opponentReply,{role:'scripted-white',uci:answer,san});
    assert.equal(last(a).ply,last(r).ply+2);
    assert.equal(a.view.sideToMove,'black');
    assert.equal(new Chess(last(a).fen).turn(),'b');
    assert.equal(a.view.canSubmitMove,true);
    const duplicate=action(service,r,'move',plan);
    assert.equal(duplicate.view.feedback.code,'stale-view');
    assert.equal(last(duplicate).ply,last(a).ply);
    const done=action(service,a,'move','e7e6');
    assert.equal(done.view.turnRole,'complete');
    assert.equal(done.view.sideToMove,'white');
    assert.equal(done.view.canSubmitMove,false);
    assert.equal(last(done).ply,last(a).ply+1);
    assert.equal(done.view.evidence.firstAttemptCorrect,2);
  }
});

test('wrong color, illegal move and legal off-lesson move have distinct feedback and no board mutation',()=>{
  const service=createCaroKannStarterCourse();
  const r=start(service);
  const bad=[['e5e6','wrong-side'],['c8c7','illegal-move'],['a7a6','legal-outside-lesson']];
  for(const [uci,code] of bad){
    const no=action(service,r,'move',uci);
    assert.equal(no.view.feedback.code,code);
    assert.equal(last(no).fen,last(r).fen);
  }
  const resume=service.act(r.session,{action:'resume'});
  const a=action(service,resume,'move','c8f5');
  const done=action(service,a,'move','e7e6');
  assert.equal(done.view.evidence.observedFirstAttempts,2);
  assert.equal(done.view.evidence.firstAttemptCorrect,1);
});

test('Classical changes White’s plan; two allowed Black developments remain valid',()=>{
  const service=createCaroKannStarterCourse();
  for(const selected of ['c8f5','b8d7']){
    const r=start(service,'classical');
    assert.equal(last(r).san,'Nc3');
    const a=action(service,r,'move','d5e4');
    assert.equal(last(a).san,'Nxe4');
    assert.equal(a.view.sideToMove,'black');
    assert.equal(action(service,a,'move',selected).view.turnRole,'complete');
  }
});

test('guided completion, delayed guided familiar review, and attempt cap stay separate',()=>{
  let now=438_000_000;
  const service=createCaroKannStarterCourse({now:()=>now});
  let r=start(service,'advance','guided');
  r=action(service,r,'hint');
  r=action(service,r,'move','c8f5');
  const completion=action(service,r,'move','e7e6');
  assert.equal(completion.view.evidence.kind,'guided-practice');
  assert.equal(completion.view.evidence.hintsUsed,1);
  assert.equal(service.recall(completion.session).view.feedback.code,'recall-not-due');
  now+=86_400_000;
  let recall=service.recall(completion.session);
  assert.equal(recall.view.mode,'recall');
  assert.equal(action(service,recall,'hint').view.feedback.code,'hint-unavailable');
  recall=action(service,recall,'move','c8f5');
  recall=action(service,recall,'move','e7e6');
  assert.equal(recall.view.evidence.kind,'delayed-guided-familiar-review');
  assert.equal(service.recall(completion.session).view.feedback.code,'recall-unavailable');
  let retry=start(service);
  for(let n=0;n<6;n++) retry=action(service,retry,'move','a7a6');
  assert.equal(action(service,retry,'move','c8f5').view.feedback.code,'attempt-budget');
});
