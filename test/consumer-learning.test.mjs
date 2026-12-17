import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {createConsumerLearning,LEARNING_TOKEN_LIMIT,ConsumerLearningError} from '../src/consumer-learning.mjs';
import {learningBank} from '../src/learning-bank.mjs';
import {pushUci,toUci} from '../src/rules.mjs';

const DAY=86_400_000;
const SECRET='a'.repeat(48);
const fixture=()=>{let t=Date.UTC(2026,11,17);return {service:createConsumerLearning({secret:SECRET,now:()=>t}),advance(ms){t+=ms},now:()=>t}};
function act(service,current,action,payload={}){
  const next=service.act({session:current.session,action,...payload});
  assert.deepEqual(next.actionReceipt,{action,exerciseId:current.exerciseId});
  assert.ok(next.session.length<=LEARNING_TOKEN_LIMIT);
  return next;
}
function answer(service,current,value){
  return current.interaction.type==='choice'?act(service,current,'answer',{answer:value}):act(service,current,'move',{move:value});
}

// Explicit acceptance scenario: actual piece moves and a complete legal
// guided game. Answers are stipulated here independently of the evaluator's
// solution lists to avoid validating the same array against itself.
test('a complete beginner can move all pieces, learn the rules and play a first guided game',()=>{
  const {service}=fixture();
  let s=service.start({mode:'beginner'});
  const inputs=['0','1','e2e4','e4d5','c3e4','d1h5','a1a6','a1e5','e1e2','e2e8','e1d1',
    '1','2','e1g1','a7a8q','e5d6','1','2','2','d4e5','g1f3','e4f6','g6g7','a6a7',
    'e2e4','f1c4','d1h5','h5f7'];
  assert.equal(s.progress.total,inputs.length);
  const demo=new Chess();
  for(const [index,value] of inputs.entries()){
    // A novice tries one illegal knight move and requests progressively
    // stronger assistance. Their eventual success remains guided.
    if(index===4){
      let x=act(service,s,'move',{move:'c3c4'});
      assert.equal(x.feedback.legal,false);assert.equal(x.positions[0].fen,s.positions[0].fen);
      x=act(service,x,'hint');assert.equal(x.hint.level,1);
      x=act(service,x,'hint');assert.equal(x.hint.level,2);
      x=act(service,x,'hint');assert.deepEqual(x.hint.highlights,['c3','e4']);
      s=x;
    }
    const prior=s;
    s=answer(service,s,value);
    assert.equal(s.feedback.correct,true,'Expected correct at '+index+': '+prior.title);
    if(index>=24){
      for(const p of s.positions.slice(1)){
        assert.equal(demo.fen(),s.positions[p.ply-1].fen);
        assert.equal(pushUci(demo,p.uci).san,p.san);
        assert.equal(demo.fen(),p.fen);
      }
    }
    s=act(service,s,'next');
  }
  assert.equal(demo.isCheckmate(),true);assert.equal(demo.history().length,7);
  assert.equal(s.interaction.type,'complete');assert.equal(s.progress.completed,28);
  assert.equal(s.evidence.guidedCompletions,28);assert.equal(s.evidence.independentFirstAttempts,0);
  assert.ok(s.nextSteps.some(x=>x.includes('open_training_board')));
  assert.throws(()=>service.act({session:s.session,action:'next'}),{code:'LEARNING_COMPLETE'});
});

test('diagnostic decisions are withheld, graded once, and only individually demonstrated lessons can be skipped',()=>{
  const {service}=fixture();let s=service.start({mode:'diagnostic'});
  assert.equal(s.interaction.canHint,false);
  assert.throws(()=>service.act({session:s.session,action:'hint'}),{code:'LEARNING_HINT_UNAVAILABLE'});
  assert.throws(()=>service.plan({session:s.session}),{code:'LEARNING_DIAGNOSTIC_ACTIVE'});
  // Wrong knight move; skip no-one else. Skill profile must not infer mastery.
  const inputs=['1','d3c4','b2b4','d2d3','c2e4','h1h5','c1c4','b1c2','d1e1','e8g8',
    'h2h1r','d4e3','1','2','a2a1'];
  for(const value of inputs){
    const prior=s;
    s=answer(service,s,value);
    assert.equal(s.evidence.withheld,true);
    assert.equal(s.feedback.correct,undefined);assert.equal(s.feedback.legal,undefined);
    assert.equal(s.positions.length,prior.positions.length);
    assert.throws(()=>service.act({session:s.session,action:prior.interaction.type==='move'?'move':'answer',
      ...(prior.interaction.type==='move'?{move:value}:{answer:value})}),{code:'LEARNING_NEXT_REQUIRED'});
    s=act(service,s,'next');
  }
  assert.equal(s.title,'Diagnostic complete');assert.equal(s.progress.completed,15);
  assert.equal(s.evidence.independentFirstAttempts,15);assert.equal(s.evidence.independentFirstCorrect,14);
  assert.ok(s.diagnostic.skippableLessons.includes('The bishop'));
  assert.ok(!s.diagnostic.skippableLessons.includes('The knight'));
  assert.ok(!s.diagnostic.skippableLessons.includes('Meet the pieces'));
  assert.ok(s.summary.includes('not a mastery test'));
  const rem=s.diagnostic.remainingLessons+4;
  s=act(service,s,'next');assert.equal(s.progress.mode,'beginner');assert.equal(s.progress.total,rem);
  assert.equal(s.title,'Meet the pieces'); // coordinates tested, recognition not
});

test('hinted correction, independent-first miss, and delayed rehearsal remain separate evidence',()=>{
  const f=fixture(),service=f.service;
  const item=service.library({focus:'tactics',difficulty:'beginner'}).items.find(x=>x.title.includes('mate not stalemate'));
  let s=service.start({mode:'practice',exerciseId:item.exerciseId,focus:'tactics',timedSeconds:20});
  f.advance(21_000);
  s=act(service,s,'move',{move:'g6f5'});
  assert.equal(s.feedback.correct,false);assert.equal(s.timing.expired,true);
  s=act(service,s,'hint');assert.equal(s.hint.level,1);
  s=act(service,s,'move',{move:'g6g7'});
  assert.equal(s.feedback.correct,true);assert.equal(s.evidence.independentFirstAttempts,1);
  assert.equal(s.evidence.independentFirstCorrect,0);assert.equal(s.evidence.assistedCompletions,1);
  assert.match(s.timing.interpretation,/not a player-speed measurement/);
  s=act(service,s,'next');
  const before=service.plan({session:s.session,focus:'tactics',minutes:15});
  assert.ok(before.plannedMinutes<=15);
  assert.ok(before.activities.some(x=>x.activity==='guided-lesson'&&x.topic==='mate'));
  const review=before.nextReviews.find(x=>x.exerciseId===item.exerciseId);
  assert.ok(review);assert.ok(!before.activities.some(x=>x.activity==='delayed-review'));
  f.advance(DAY+1);
  const after=service.plan({session:s.session,focus:'tactics',minutes:15});
  assert.equal(after.activities[0].exerciseId,item.exerciseId);
  assert.equal(after.activities[0].activity,'delayed-review');
  s=service.start({session:s.session,mode:'practice',exerciseId:item.exerciseId,focus:'tactics'});
  s=act(service,s,'move',{move:'g6g7'});
  assert.equal(s.evidence.familiarCompletions,1);
  assert.equal(s.evidence.independentFirstAttempts,1);
  assert.equal(s.evidence.independentFirstCorrect,0);
  assert.equal(s.evidence.assistedCompletions,1);
});

test('library is searchable, paginated, bounded, and contains no evaluator keys or diagnostic items',()=>{
  const {service}=fixture();
  const list=service.library({query:'knight',limit:2});
  assert.ok(list.items.length<=2);assert.ok(list.total>=2);
  const openings=service.library({focus:'opening'});
  assert.equal(openings.total,2);
  for(const item of openings.items){assert.match(item.exerciseId,/^[0-9a-f]{32}$/);assert.equal(item.provenance.license,'MIT');}
  const first=service.library({limit:4}),second=service.library({limit:4,offset:first.nextOffset});
  assert.equal(new Set([...first.items,...second.items].map(x=>x.exerciseId)).size,8);
  for(const item of service.library({limit:30}).items){
    assert.ok(item.evidenceMethod);assert.ok(item.provenance.license);
    assert.ok(!Object.hasOwn(item,'solutions'));assert.ok(!Object.hasOwn(item,'proof'));assert.ok(!Object.hasOwn(item,'fen'));
    assert.ok(!learningBank().assessment.some(x=>x.id===item.exerciseId));
  }
  let s=service.start({mode:'practice',focus:'opening',minutes:2});
  const row=learningBank().all.get(s.exerciseId);
  assert.equal(s.progress.total,1);assert.equal(row.topic,'opening');
  s=answer(service,s,row.solutions[0]);assert.equal(s.evidence.independentFirstAttempts,1);
});

test('resume survives restart with stable secret and restores revealed hint; malformed and expired tokens fail closed',()=>{
  const f=fixture(),service=f.service;
  let s=service.start({mode:'practice',focus:'opening',minutes:2});
  s=act(service,s,'hint');
  const restarted=createConsumerLearning({secret:SECRET,now:f.now});
  let r=act(restarted,s,'resume');
  assert.equal(r.hint.level,s.hint.level);assert.deepEqual(r.positions,s.positions);
  assert.deepEqual(r.evidence,s.evidence);assert.equal(r.exerciseId,s.exerciseId);
  const other=createConsumerLearning({secret:'b'.repeat(48),now:f.now});
  assert.throws(()=>other.act({session:s.session,action:'resume'}),{code:'INVALID_LEARNING_SESSION'});
  const ephemeral=createConsumerLearning({now:f.now}).start();
  assert.throws(()=>createConsumerLearning({now:f.now}).act({session:ephemeral.session,action:'resume'}),{code:'INVALID_LEARNING_SESSION'});
  const chunks=s.session.split('.');chunks[2]=(chunks[2][0]==='A'?'B':'A')+chunks[2].slice(1);
  assert.throws(()=>restarted.act({session:chunks.join('.'),action:'resume'}),{code:'INVALID_LEARNING_SESSION'});
  assert.throws(()=>restarted.act({session:'x'.repeat(LEARNING_TOKEN_LIMIT+1),action:'resume'}),{code:'INVALID_LEARNING_SESSION'});
  assert.throws(()=>createConsumerLearning({secret:'short'}),TypeError);
  f.advance(32*DAY);
  assert.throws(()=>restarted.act({session:r.session,action:'resume'}),{code:'INVALID_LEARNING_SESSION'});
});

test('strict request options reject injection, invalid action arguments, and accidental mode grants',()=>{
  const {service}=fixture(),s=service.start();
  for(const input of [
    {mode:'corrupt'},{timedSeconds:20},{minutes:121},{mode:'practice',timedSeconds:1},{secret:SECRET},
    {mode:'practice',exerciseId:'a'.repeat(32)},{mode:'practice',focus:'unknown'},
  ])assert.throws(()=>service.start(input),ConsumerLearningError);
  for(const input of [
    {session:s.session,action:'hint',move:'e2e4'},{session:s.session,action:'answer',answer:'bad'},
    {session:s.session,action:'move',move:'e2e4;whoami'},
    {session:s.session,action:'answer',answer:'5'},{session:s.session,action:'next'},
    {session:s.session,action:'answer',answer:'0',admin:true},
  ])assert.throws(()=>service.act(input),ConsumerLearningError);
  assert.throws(()=>service.library({query:'foo\u0000bar'}),ConsumerLearningError);
});

test('bounded high-water continuation and old familiar items do not become fresh when history is truncated',()=>{
  const service=createConsumerLearning({secret:SECRET,now:()=>7_999_990_000_000_000});
  let s=service.start({mode:'beginner'});
  const bank=learningBank();
  function finish(current){let q=current;while(q.interaction.type!=='complete'){
    if(q.interaction.type==='next'){q=act(service,q,'next');continue;}
    const row=bank.all.get(q.exerciseId);q=answer(service,q,row.solutions[0]);
  }return q;}
  s=finish(s);
  s=service.start({session:s.session,mode:'diagnostic'});
  while(s.progress.mode==='diagnostic'&&s.exerciseId!==null){
    if(s.interaction.type==='next')s=act(service,s,'next');
    else s=answer(service,s,bank.all.get(s.exerciseId).solutions[0]);
  }
  for(const row of bank.library){
    s=service.start({mode:'practice',session:s.session,exerciseId:row.id});
    s=finish(s);
  }
  for(let i=0;i<90;i++){
    const row=bank.library[0];
    s=service.start({mode:'practice',session:s.session,exerciseId:row.id,timedSeconds:10});
    s=finish(s);
  }
  assert.equal(s.evidence.historyTruncated,true);
  assert.equal(s.evidence.independentFirstAttempts,0);
  assert.ok(s.evidence.familiarCompletions+s.evidence.guidedCompletions<=80);
  assert.ok(s.session.length<=LEARNING_TOKEN_LIMIT);
  assert.ok(JSON.stringify({params:{arguments:{session:s.session,action:'resume'}}}).length<32768);
});

test('catalog original moves are legal, guided reply legal and learner positions consistent',()=>{
  const {all}=learningBank();
  assert.equal(new Set([...all.keys()]).size,all.size);
  for(const row of all.values()){
    if(row.type==='choice'){assert.ok(row.solutions.every(x=>row.choices.some(c=>c.id===x)));continue;}
    const root=new Chess(row.fen),legal=root.moves({verbose:true}).map(toUci);
    for(const solution of row.solutions){
      assert.ok(legal.includes(solution),row.key);
      const b=new Chess(row.fen);pushUci(b,solution);if(row.reply)pushUci(b,row.reply);
    }
  }
});

test('a focused fresh-family assessment separates post-practice observations from practice scores',()=>{
  const {service}=fixture();const item=service.library({query:'Knight fork',limit:20}).items[0];
  let s=service.start({mode:'practice',exerciseId:item.exerciseId,focus:'tactics'});
  const row=learningBank().all.get(s.exerciseId);
  s=answer(service,s,row.solutions[0]);s=act(service,s,'next');
  assert.equal(s.evidence.practiceFirstAttempts,1);
  assert.equal(s.evidence.assessmentFirstAttempts,0);
  s=service.start({mode:'diagnostic',session:s.session,focus:'tactics'});
  const focusedTotal=s.progress.total;
  assert.ok(focusedTotal>=3);
  while(s.interaction.type!=='complete'){
    if(s.interaction.type==='next')s=act(service,s,'next');
    else{
      const current=learningBank().all.get(s.exerciseId);
      assert.equal(s.interaction.canHint,false);
      assert.equal(service.getEvidence({session:s.session}).withheld,true);
      s=answer(service,s,current.solutions[0]);
    }
  }
  assert.equal(s.title,'Assessment complete');
  assert.equal(s.evidence.practiceFirstAttempts,1);
  assert.ok(s.evidence.assessmentFirstAttempts>0);
  assert.equal(s.evidence.assessmentFirstAttempts,s.evidence.assessmentFirstCorrect);
  assert.equal(s.evidence.postPracticeAssessmentAttempts,1);
  assert.equal(s.evidence.postPracticeAssessmentCorrect,1);
  const tacticalTopic=s.evidence.topics.find(x=>x.topic==='tactics');
  assert.equal(tacticalTopic.assessmentObservation.attempts,1);
  assert.equal(tacticalTopic.assessmentObservation.observedSuccessPct,100);
  assert.equal(tacticalTopic.assessmentObservation.status,'insufficient-evidence');
  assert.ok(tacticalTopic.assessmentObservation.wilson95Pct.lower<30);
  assert.equal(tacticalTopic.assessmentObservation.wilson95Pct.upper,100);
  assert.match(tacticalTopic.assessmentObservation.limitation,/not a calibrated player-skill interval/i);
  assert.match(s.evidence.limitation,/not by itself proof/);
  assert.ok(s.nextSteps.some(x=>x.includes('practice plan')));
});

test('early same-item retries cannot advance a spacing interval or claim delayed recall',()=>{
  const f=fixture(),service=f.service;
  const id=service.library({focus:'opening'}).items[0].exerciseId;
  let s=service.start({mode:'practice',exerciseId:id,focus:'opening'});
  function complete(step){
    const row=learningBank().all.get(step.exerciseId);
    return act(service,answer(service,step,row.solutions[0]),'next');
  }
  s=complete(s);
  const due=service.plan({session:s.session,focus:'opening'}).nextReviews.find(x=>x.exerciseId===id).dueAt;
  assert.equal(Date.parse(due),f.now()+DAY);
  for(let i=0;i<5;i++){
    s=service.start({mode:'practice',session:s.session,exerciseId:id,focus:'opening'});
    s=complete(s);
  }
  assert.equal(service.plan({session:s.session,focus:'opening'}).nextReviews.find(x=>x.exerciseId===id).dueAt,due);
  assert.equal(s.evidence.delayedRecallSuccesses,0);
  // Assigned just before the due date, submitted after it: still not a due recall.
  f.advance(DAY-1);
  s=service.start({mode:'practice',session:s.session,exerciseId:id,focus:'opening'});
  f.advance(2);s=complete(s);
  assert.equal(s.evidence.delayedRecallSuccesses,0);
  assert.equal(service.plan({session:s.session,focus:'opening'}).activities[0].exerciseId,id);
  // A new due assignment earns one delayed recall; a new independent family is
  // a different observation entirely.
  s=service.start({mode:'practice',session:s.session,exerciseId:id,focus:'opening'});
  s=complete(s);
  assert.equal(s.evidence.delayedRecallSuccesses,1);
  const next=service.plan({session:s.session,focus:'opening'}).nextReviews.find(x=>x.exerciseId===id).dueAt;
  assert.equal(Date.parse(next),f.now()+3*DAY);
  assert.equal(s.evidence.independentFirstAttempts,1);
});

test('seven-day plan fits each daily budget, keeps proposed exercises distinct, and writes no future observations',()=>{
  const {service}=fixture();let s=service.start({mode:'beginner'});
  const week=service.plan({session:s.session,minutes:15,days:7});
  assert.equal(week.week.length,7);
  assert.ok(week.weekTotalPlannedMinutes<=105);
  const all=week.week.flatMap(x=>x.activities.map(a=>a.exerciseId));
  assert.equal(new Set(all).size,all.length);
  assert.ok(week.week.every(d=>d.plannedMinutes<=15&&d.plannedMinutes+d.unfilledMinutes===15));
  assert.equal(week.evidence.independentFirstAttempts,0);
  assert.equal(week.evidence.guidedCompletions,0);
  assert.match(week.weekNotice,/not assumed/);
  assert.deepEqual(service.getEvidence({session:s.session}),week.evidence);
  assert.throws(()=>service.plan({days:8}),ConsumerLearningError);
});

test('pinned CC0 source library provides legal sourced mate drills without the published solution key',()=>{
  const {service}=fixture();
  const source=service.library({query:'Lichess',limit:30});
  // Also count only the 24 newly ingested positions, not legacy 00sHx.
  const imported=source.items.filter(row=>row.provenance.license==='CC0-1.0');
  assert.equal(imported.length,24);
  assert.equal(imported.filter(x=>x.title.startsWith('Mate in one')).length,16);
  assert.equal(imported.filter(x=>x.title.startsWith('Mate in two')).length,8);
  assert.ok(imported.every(x=>Number.isSafeInteger(x.sourcePuzzleRating)&&x.evidenceMethod==='exhaustive-forced-mate'&&
    x.provenance.url==='https://lichess.org/training/'+x.provenance.originalId));
  assert.ok(imported.every(x=>!Object.hasOwn(x,'solutions')&&!Object.hasOwn(x,'fen')));
  let sample=service.start({mode:'practice',exerciseId:imported[0].exerciseId});
  const row=learningBank().all.get(sample.exerciseId),sourceFen=sample.positions[0].fen;
  assert.equal(sourceFen,row.fen);
  sample=answer(service,sample,row.solutions[0]);
  assert.equal(sample.feedback.correct,true);
  assert.match(sample.feedback.message,/Source: Lichess puzzle/);
});

test('an operator-only account-owned continuation can survive a year without weakening anonymous expiry',()=>{
  let t=Date.UTC(2026,11,17);
  const account=createConsumerLearning({secret:SECRET,now:()=>t,sessionTtlDays:730});
  const anonymous=createConsumerLearning({secret:'n'.repeat(48),now:()=>t});
  const saved=account.start(),publicOne=anonymous.start();
  assert.throws(()=>anonymous.act({session:saved.session,action:'resume'}),{code:'INVALID_LEARNING_SESSION'});
  t+=366*DAY;
  assert.equal(account.act({session:saved.session,action:'resume'}).title,saved.title);
  assert.throws(()=>anonymous.act({session:publicOne.session,action:'resume'}),{code:'INVALID_LEARNING_SESSION'});
  assert.throws(()=>createConsumerLearning({sessionTtlDays:730}),TypeError);
  assert.throws(()=>createConsumerLearning({secret:SECRET,sessionTtlDays:3651}),TypeError);
});
