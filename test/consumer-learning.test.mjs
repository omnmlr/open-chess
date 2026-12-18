import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Chess} from 'chess.js';
import {createConsumerLearning,LEARNING_TOKEN_LIMIT,ConsumerLearningError} from '../src/consumer-learning.mjs';
import {learningBank} from '../src/learning-bank.mjs';
import {buildPlayerSkillProfile} from '../src/player-intelligence.mjs';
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
  assert.equal(openings.total,6);
  for(const item of openings.items){assert.match(item.exerciseId,/^[0-9a-f]{32}$/);assert.ok(['MIT','CC0-1.0'].includes(item.provenance.license));}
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
    const row=bank.all.get(q.exerciseId);
    const answerValue=q.challenge?.step===2?new Chess(q.positions.at(-1).fen).moves({verbose:true}).filter(m=>m.san.endsWith('#')).map(toUci)[0]:row.solutions[0];
    q=answer(service,q,answerValue);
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
  assert.equal(s.evidence.postPracticeAssessmentAttempts,4);
  assert.equal(s.evidence.postPracticeAssessmentCorrect,4);
  const tacticalTopic=s.evidence.topics.find(x=>x.topic==='tactics');
  // Three new distinct tactical families are now observable; a four-item
  // unanimous sample still has wide uncertainty rather than mastery.
  assert.equal(tacticalTopic.assessmentObservation.attempts,4);
  assert.equal(tacticalTopic.assessmentObservation.observedSuccessPct,100);
  assert.equal(tacticalTopic.assessmentObservation.status,'limited-sample');
  assert.ok(tacticalTopic.assessmentObservation.wilson95Pct.lower>45&&tacticalTopic.assessmentObservation.wilson95Pct.lower<55);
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


test('mate-in-two practice requires both legal moves, withholds solution and records one completed exercise',()=>{
  const f=fixture(),service=f.service;
  const imported=service.library({query:'Lichess',limit:30}).items.filter(x=>x.title.startsWith('Mate in two'));
  assert.equal(imported.length,8);
  for(const item of imported){
    let s=service.start({mode:'practice',focus:'calculation',exerciseId:item.exerciseId});
    const row=learningBank().all.get(item.exerciseId),before=s.positions[0].fen;
    assert.deepEqual(s.challenge,{type:'play-through-mate',step:1,total:2});
    assert.equal(s.evidence.independentFirstAttempts,0);
    s=act(service,s,'move',{move:row.solutions[0]});
    assert.equal(s.interaction.type,'move');assert.equal(s.challenge.step,2);assert.equal(s.feedback.continues,true);
    assert.equal(s.progress.completed,0);assert.equal(s.evidence.independentFirstAttempts,0);
    assert.equal(service.getEvidence({session:s.session}).independentFirstAttempts,0);
    const replay=new Chess(before);
    for(const pos of s.positions.slice(1))assert.equal(pushUci(replay,pos.uci).after,pos.fen);
    assert.equal(s.positions.length,3);assert.ok(!replay.isGameOver());
    const answers=replay.moves({verbose:true}).filter(m=>m.san.endsWith('#'));
    assert.ok(answers.length);assert.ok(!JSON.stringify({...s,session:''}).includes('solutions'));
    const restarted=createConsumerLearning({secret:SECRET,now:f.now});
    s=act(restarted,s,'resume');assert.equal(s.challenge.step,2);assert.equal(s.positions.at(-1).fen,replay.fen());
    s=act(restarted,s,'move',{move:toUci(answers[0])});
    assert.equal(s.positions.length,4);assert.ok(new Chess(s.positions.at(-1).fen).isCheckmate());
    assert.equal(s.feedback.correct,true);assert.equal(s.evidence.practiceFirstAttempts,1);assert.equal(s.evidence.practiceFirstCorrect,1);
    assert.equal(s.evidence.assistedCompletions,0);assert.equal(s.evidence.assessmentRecords.length,0);
    s=act(restarted,s,'next');assert.equal(s.interaction.type,'complete');
  }
});

test('a hint or wrong finishing move for mate-in-two cannot earn uncued full-solve or recall credit',()=>{
  const f=fixture(),service=f.service;
  const row=learningBank().library.find(x=>x.proof?.withinMoves===2);
  let s=service.start({mode:'practice',exerciseId:row.id});
  s=act(service,s,'move',{move:row.solutions[0]});
  const board=new Chess(s.positions.at(-1).fen),legal=board.moves({verbose:true});
  const wrong=legal.find(m=>!m.san.endsWith('#'));
  assert.ok(wrong);s=act(service,s,'move',{move:toUci(wrong)});assert.equal(s.feedback.correct,false);
  assert.equal(s.positions.at(-1).fen,board.fen());s=act(service,s,'hint');
  const restarted=createConsumerLearning({secret:SECRET,now:f.now});
  s=act(restarted,s,'resume');assert.equal(s.hint.level,1);
  s=act(restarted,s,'hint');s=act(restarted,s,'hint');
  assert.ok(s.hint.arrows);const {from,to}=s.hint.arrows[0];
  assert.ok(legal.some(x=>x.san.endsWith('#')&&x.from===from&&x.to===to));
  s=act(restarted,s,'move',{move:toUci(legal.find(x=>x.san.endsWith('#')))});
  assert.equal(s.feedback.correct,true);assert.equal(s.evidence.independentFirstAttempts,1);
  assert.equal(s.evidence.independentFirstCorrect,0);assert.equal(s.evidence.assistedCompletions,1);
  assert.equal(s.evidence.delayedRecallSuccesses,0);
  s=act(restarted,s,'next');f.advance(DAY+1);
  s=service.start({mode:'practice',exerciseId:row.id,session:s.session});s=act(service,s,'move',{move:row.solutions[0]});
  s=act(service,s,'move',{move:toUci(new Chess(s.positions.at(-1).fen).moves({verbose:true}).find(x=>x.san.endsWith('#')))});
  assert.equal(s.evidence.delayedRecallSuccesses,1);assert.equal(s.evidence.familiarCompletions,1);
});

test('comprehensive assessment includes separate positional, opening, threat, calculation, material and endgame criteria without cue leakage',()=>{
  const {service}=fixture();let s=service.start({mode:'diagnostic',focus:'comprehensive'});
  assert.ok(s.progress.total>=35);assert.equal(s.evidence.withheld,true);
  assert.ok(!Object.hasOwn(s.evidence,'assessmentRecords'));
  const expected=new Set();
  while(s.interaction.type!=='complete'){
    if(s.interaction.type==='next')s=act(service,s,'next');
    else{
      const row=learningBank().all.get(s.exerciseId);expected.add(row.proof?.withinMoves===2?'calculation':row.topic);
      assert.equal(s.interaction.canHint,false);assert.equal(s.evidence.withheld,true);
      assert.equal(service.getEvidence({session:s.session}).withheld,true);
      s=answer(service,s,row.solutions[0]);assert.equal(s.feedback.correct,undefined);
    }
  }
  const records=s.evidence.assessmentRecords;assert.ok(records.length>=35);
  assert.equal(records.length,s.evidence.assessmentFirstAttempts);
  for(const record of records){assert.deepEqual(Object.keys(record).sort(),['itemId','family','topic','difficulty','occurredAt','correct','afterRelatedPractice'].sort());assert.equal(record.correct,true);}
  for(const topic of ['positional','opening','threat','calculation','material','endgame'])assert.ok(records.some(r=>r.topic===topic),topic);
  assert.ok(records.filter(r=>r.topic==='positional').length>=5);
  assert.ok(records.filter(r=>r.topic==='calculation').length>=3);
  assert.equal(new Set(records.map(r=>r.family)).size,records.length);
  assert.equal(s.evidence.postPracticeAssessmentAttempts,0);
});

test('positional assessment misses produce a distinct matched practice example with actual feedback',()=>{
  const {service}=fixture();let s=service.start({mode:'diagnostic',focus:'positional'});
  assert.equal(s.progress.total,5);const tested=new Set();
  while(s.interaction.type!=='complete'){
    if(s.interaction.type==='next'){s=act(service,s,'next');continue;}
    const row=learningBank().all.get(s.exerciseId);tested.add(row.id);
    s=answer(service,s,row.choices.find(c=>!row.solutions.includes(c.id)).id);
  }
  assert.equal(s.evidence.assessmentRecords.length,5);assert.ok(s.evidence.assessmentRecords.every(r=>!r.correct));
  const plan=service.plan({session:s.session,focus:'positional',minutes:10});
  assert.ok(plan.activities.length);assert.equal(plan.activities[0].activity,'targeted-practice');assert.match(plan.activities[0].reason,/5 misses in 5/);
  assert.ok(plan.activities.every(a=>a.topic==='positional'&&!tested.has(a.exerciseId)));
  s=service.start({mode:'practice',focus:'positional',session:s.session,exerciseId:plan.activities[0].exerciseId});
  const row=learningBank().all.get(s.exerciseId);s=answer(service,s,row.solutions[0]);
  assert.equal(s.feedback.correct,true);assert.equal(s.evidence.assessmentFirstCorrect,0);assert.equal(s.evidence.practiceFirstCorrect,1);
});

test('named opening family questions are verified against the bundled CC0 index and exact legal prefix',async()=>{
  const {identifyOpening}=await import('../src/openings.mjs');
  const {all}=learningBank();const names=[...all.values()].filter(x=>x.openingPrefix);
  assert.equal(names.length,4);
  for(const item of names){
    const r=identifyOpening({moves:item.openingPrefix});assert.equal(r.currentFen,item.fen);
    assert.equal(r.latest.ply,item.openingPrefix.length);
    assert.ok([r.latest.primary,...r.latest.aliases].some(x=>x.name.replaceAll("'",'’')===item.openingName));
    assert.equal(item.choices.find(c=>c.id===item.solutions[0]).label,item.openingName);
  }
});

// Generated by the untouched b6db554 implementation under a fixed synthetic
// fixture secret/time, not by the code being tested. Covers indexed state
// (guided/diagnostic) and old native-engine-derived personal descriptors.
test('actual prior-release guided, diagnostic and personal continuations resume across library expansion',()=>{
  const f=JSON.parse(readFileSync(new URL('./fixtures/legacy-learning-continuations.json',import.meta.url),'utf8'));
  assert.equal(f.sourceCommit,'b6db55452b2b919a7e4bfc2551f63f54d42f284d');
  const service=createConsumerLearning({secret:f.secret,now:()=>f.now});
  for(const k of ['guided','assessment','personal']){
    const before=f[k],s=service.act({session:before.session,action:'resume'});
    assert.equal(s.exerciseId,before.exerciseId);assert.equal(s.title,before.title);
    assert.deepEqual(s.positions,before.positions);assert.equal(s.progress.mode,before.mode);
    assert.equal(s.interaction.type,before.interaction);
    if(k==='guided')assert.equal(answer(service,s,'1').feedback.correct,true);
    if(k==='assessment'){
      assert.equal(s.evidence.assessmentRecords.length,1);
      assert.equal(s.evidence.assessmentRecords[0].topic,'opening');
      assert.equal(s.evidence.assessmentRecords[0].correct,true);
    }
    if(k==='personal'){
      const solved=answer(service,s,'d8h4');
      assert.equal(solved.feedback.correct,true);assert.equal(solved.evidence.independentFirstAttempts,0);
    }
  }
});

test('real mixed-band diagnostic exhausts its known family catalogue and routes actual higher-band errors to appropriate practice',()=>{
 const {service}=fixture(),initial=service.plan({focus:'opening',minutes:15});
 const before=buildPlayerSkillProfile({learningEvidence:initial.evidence}),openingBefore=before.dimensions.find(x=>x.id==='opening-knowledge');
 assert.equal(openingBefore.nextAssessment.status,'available');assert.equal(openingBefore.nextAssessment.focus,'opening');
 assert.ok(initial.evidence.assessmentAvailability.bands.find(b=>b.topic==='opening'&&b.difficulty===2).unseenFamilies>0);
 assert.ok(!JSON.stringify(initial.evidence.assessmentAvailability).includes('solutions'));
 let s=service.start({mode:'diagnostic',focus:'opening'});
 const b=learningBank(),actual={};
 while(s.exerciseId){
   assert.equal(s.evidence.withheld,true);assert.equal(s.evidence.assessmentAvailability,undefined);
   const row=b.all.get(s.exerciseId),good=row.difficulty===1;
   const chosen=good?row.solutions[0]:row.type==='choice'?row.choices.find(c=>!row.solutions.includes(c.id)).id:
     new Chess(row.fen).moves({verbose:true}).map(toUci).find(u=>!row.solutions.includes(u));
   assert.ok(chosen);
   s=answer(service,s,chosen);assert.equal(s.evidence.withheld,true);
   s=act(service,s,'next');
   const band=actual[row.difficulty]??{attempts:0,correct:0};band.attempts++;band.correct+=Number(good);actual[row.difficulty]=band;
 }
 assert.equal(s.interaction.type,'complete');
 const report=buildPlayerSkillProfile({learningEvidence:s.evidence}),opening=report.dimensions.find(x=>x.id==='opening-knowledge');
 assert.equal(opening.assessment.predictionStatus,'mixed-strata');assert.equal(opening.assessment.estimatePct,null);assert.equal(opening.assessment.interval95,null);
 for(const band of opening.assessment.byStratum){
   assert.equal(band.attempts,actual[band.difficulty].attempts);assert.equal(band.correct,actual[band.difficulty].correct);
 }
 assert.equal(opening.nextAssessment.status,'no-unencountered-family');
 assert.equal(s.evidence.assessmentAvailability.bands.find(b=>b.topic==='opening'&&b.difficulty===2).unseenFamilies,0);
 const practice=service.plan({session:s.session,focus:'opening',minutes:15});
 const targeted=practice.activities.find(a=>a.activity==='targeted-practice');
 assert.ok(targeted);assert.match(targeted.reason,/authored difficulty 2/);
 assert.ok(targeted.difficulty<=2);
 assert.ok(practice.activities.every(a=>b.library.some(x=>x.id===a.exerciseId)||b.lessons.some(x=>x.id===a.exerciseId)));
 assert.ok(practice.activities.every(a=>!b.assessment.some(x=>x.id===a.exerciseId)&&!b.focusedAssessment.some(x=>x.id===a.exerciseId)));
});

test('time-pressure plan launches a real adjustable timed exercise and reserves review without turning a late or familiar solve into assessment evidence',()=>{
 const f=fixture(),service=f.service,p=service.plan({focus:'time-pressure',minutes:15});
 assert.ok(p.plannedMinutes>0&&p.plannedMinutes<=15);assert.equal(p.timePressureSummary.timedActivities,p.activities.filter(x=>x.practiceTiming.mode==='timed').length);
 assert.equal(p.timePressureSummary.attemptTargetSeconds+p.timePressureSummary.reservedReviewSeconds+p.timePressureSummary.untimedInstructionAndReviewSeconds,p.plannedMinutes*60);
 assert.equal(p.timePressureSummary.unallocatedSeconds,(15-p.plannedMinutes)*60);
 for(const row of p.activities){
   const a=row.practiceTiming;
   assert.equal(row.startArguments.exerciseId,row.exerciseId);assert.equal(row.startArguments.mode,'practice');
   if(a.mode==='timed'){
     assert.ok(a.targetSeconds>=10&&a.targetSeconds<=300);assert.equal(a.targetSeconds+a.reviewSeconds,row.plannedMinutes*60);
     assert.equal(row.startArguments.timedSeconds,a.targetSeconds);assert.equal(row.startArguments.focus,'time-pressure');
   }else{
     assert.equal(a.untimedSeconds,row.plannedMinutes*60);assert.equal(row.startArguments.timedSeconds,undefined);
   }
 }
 const planned=p.activities.find(x=>x.practiceTiming.mode==='timed'&&learningBank().all.get(x.exerciseId).proof?.withinMoves!==2);
 assert.ok(planned);
 const actual=learningBank().all.get(planned.exerciseId);
 let s=service.start(planned.startArguments);
 assert.equal(s.exerciseId,planned.exerciseId);assert.equal(s.timing.targetSeconds,planned.practiceTiming.targetSeconds);assert.equal(s.timing.expired,false);
 f.advance((s.timing.targetSeconds+1)*1000);
 s=answer(service,s,actual.solutions[0]);
 assert.equal(s.feedback.correct,true);assert.equal(s.timing.expired,true);assert.match(s.timing.interpretation,/not a player-speed measurement/);
 assert.equal(s.evidence.assessmentFirstAttempts,0);assert.equal(s.evidence.practiceFirstAttempts,1);
 s=act(service,s,'next');
 // Reuse the validated continuation and deliberately adjust the soft target.
 s=service.start({...planned.startArguments,session:s.session,timedSeconds:10});
 assert.equal(s.timing.targetSeconds,10);s=answer(service,s,actual.solutions[0]);
 assert.equal(s.evidence.familiarCompletions,1);assert.equal(s.evidence.practiceFirstAttempts,1);assert.equal(s.evidence.assessmentFirstAttempts,0);
 assert.equal(service.plan({focus:'opening',minutes:15}).timePressureSummary,undefined);
});

test('time-pressure plan explicitly launches prerequisite guided lesson without the default timed focus',()=>{
 const f=fixture(),service=f.service;
 const item=service.library({focus:'tactics',difficulty:'beginner'}).items.find(x=>x.title.includes('mate not stalemate'));
 let s=service.start({mode:'practice',exerciseId:item.exerciseId,focus:'tactics'});
 s=act(service,s,'move',{move:'g6f5'});s=act(service,s,'hint');s=act(service,s,'move',{move:'g6g7'});s=act(service,s,'next');
 const p=service.plan({session:s.session,focus:'time-pressure',minutes:15});
 const guided=p.activities.find(x=>x.activity==='guided-lesson'&&x.topic==='mate');
 assert.ok(guided);assert.equal(guided.practiceTiming.mode,'untimed');assert.equal(guided.startArguments.focus,'balanced');assert.equal(guided.startArguments.timedSeconds,undefined);
 assert.ok(p.timePressureSummary.untimedInstructionAndReviewSeconds>=guided.plannedMinutes*60);
 s=service.start({...guided.startArguments,session:s.session});
 assert.equal(s.exerciseId,guided.exerciseId);assert.equal(s.timing,undefined);
 assert.equal(s.evidence.assessmentFirstAttempts,0);
});

test('timed mate-in-two from a plan keeps one soft clock through the legal reply and final mate',()=>{
 const f=fixture(),service=f.service,p=service.plan({focus:'time-pressure',minutes:15});
 const planned=p.activities.find(x=>x.practiceTiming.mode==='timed'&&learningBank().all.get(x.exerciseId).proof?.withinMoves===2);
 assert.ok(planned);assert.match(planned.practiceTiming.basis,/multi-move challenge/);
 const row=learningBank().all.get(planned.exerciseId);assert.equal(row.proof.withinMoves,2);
 let s=service.start(planned.startArguments);
 const target=planned.practiceTiming.targetSeconds,firstBudget=Math.floor(target/2);
 assert.equal(s.challenge.step,1);assert.equal(s.timing.targetSeconds,target);
 f.advance(firstBudget*1000);s=act(service,s,'move',{move:row.solutions[0]});
 assert.equal(s.challenge.step,2);assert.equal(s.timing.elapsedSeconds,firstBudget);assert.equal(s.timing.expired,false);
 assert.equal(s.evidence.practiceFirstAttempts,0);
 const finishing=new Chess(s.positions.at(-1).fen).moves({verbose:true}).find(m=>m.san.endsWith('#'));assert.ok(finishing);
 f.advance((target-firstBudget+5)*1000);s=act(service,s,'move',{move:toUci(finishing)});
 assert.equal(s.feedback.correct,true);assert.equal(s.timing.elapsedSeconds,target+5);assert.equal(s.timing.expired,true);
 assert.equal(s.evidence.practiceFirstCorrect,1);assert.equal(s.evidence.assessmentFirstAttempts,0);
});

test('automatic focused queue and plan launches agree on per-item timers after guided remediation; explicit user override remains fixed',()=>{
 const f=fixture(),service=f.service;
 const item=service.library({focus:'tactics',difficulty:'beginner'}).items.find(x=>x.title.includes('mate not stalemate'));
 let previous=service.start({mode:'practice',exerciseId:item.exerciseId,focus:'tactics'});
 previous=act(service,previous,'move',{move:'g6f5'});previous=act(service,previous,'hint');previous=act(service,previous,'move',{move:'g6g7'});previous=act(service,previous,'next');
 const plan=service.plan({session:previous.session,focus:'time-pressure',minutes:15});
 assert.equal(plan.activities[0].activity,'guided-lesson');assert.equal(plan.activities[0].practiceTiming.mode,'untimed');
 let automatic=service.start({mode:'practice',focus:'time-pressure',minutes:15,session:previous.session});
 assert.equal(automatic.exerciseId,plan.activities[0].exerciseId);assert.equal(automatic.timing,undefined);
 const plannedGuided=service.start({...plan.activities[0].startArguments,session:previous.session});
 assert.equal(plannedGuided.timing,undefined);
 const checked=[];
 for(const expected of plan.activities){
   assert.equal(automatic.exerciseId,expected.exerciseId);
   if(expected.practiceTiming.mode==='timed'){
     assert.equal(automatic.timing.targetSeconds,expected.practiceTiming.targetSeconds);checked.push(automatic.timing.targetSeconds);
   }else assert.equal(automatic.timing,undefined);
   automatic=act(service,automatic,'skip');
   if(expected.practiceTiming.mode==='timed')assert.equal(automatic.timing.targetSeconds,expected.practiceTiming.targetSeconds);
   else assert.equal(automatic.timing,undefined);
   automatic=act(service,automatic,'next');
 }
 assert.equal(automatic.interaction.type,'complete');assert.ok(checked.length);
 assert.equal(automatic.evidence.assessmentFirstAttempts,0);
 // A user-supplied timer is intentionally constant, even if they request
 // one on a guided exercise. Automatic guided practice never gets it.
 let explicit=service.start({mode:'practice',focus:'time-pressure',minutes:15,session:previous.session,timedSeconds:25});
 assert.equal(explicit.exerciseId,plan.activities[0].exerciseId);assert.equal(explicit.timing.targetSeconds,25);
 explicit=act(service,explicit,'skip');explicit=act(service,explicit,'next');
 assert.equal(explicit.timing.targetSeconds,25);
 const explicitResume=createConsumerLearning({secret:SECRET,now:f.now});
 explicit=act(explicitResume,explicit,'resume');assert.equal(explicit.timing.targetSeconds,25);
});

test('automatic time-pressure queue keeps a plan-suggested mate-in-two timer through both moves and signed resume',()=>{
 const f=fixture(),service=f.service,p=service.plan({focus:'time-pressure',minutes:15});
 const practiceCheck=p.activities.find(x=>learningBank().all.get(x.exerciseId).kind==='diagnostic');
 assert.ok(practiceCheck);assert.equal(practiceCheck.activity,'practice-check');assert.match(practiceCheck.reason,/not as an independent diagnostic/);
 const planned=p.activities.find(x=>x.practiceTiming.mode==='timed'&&learningBank().all.get(x.exerciseId).proof?.withinMoves===2);
 assert.ok(planned);
 let s=service.start({mode:'practice',focus:'time-pressure',minutes:15});
 for(const expected of p.activities){
   assert.equal(s.exerciseId,expected.exerciseId);
   if(expected.practiceTiming.mode==='timed')assert.equal(s.timing.targetSeconds,expected.practiceTiming.targetSeconds);
   else assert.equal(s.timing,undefined);
   if(s.exerciseId===planned.exerciseId)break;
   s=act(service,s,'skip');s=act(service,s,'next');
 }
 const row=learningBank().all.get(s.exerciseId),target=planned.practiceTiming.targetSeconds,firstSeconds=Math.floor(target/2);
 assert.equal(row.proof.withinMoves,2);assert.equal(s.challenge.step,1);assert.equal(s.timing.targetSeconds,target);
 // Directly choosing a particular item without a timer also uses its
 // authored default rather than a global 60-second fallback.
 const selected=service.start({mode:'practice',focus:'time-pressure',exerciseId:planned.exerciseId,minutes:planned.plannedMinutes});
 assert.equal(selected.timing.targetSeconds,target);
 f.advance(firstSeconds*1000);s=act(service,s,'move',{move:row.solutions[0]});
 assert.equal(s.challenge.step,2);assert.equal(s.timing.elapsedSeconds,firstSeconds);assert.equal(s.evidence.practiceFirstAttempts,0);
 const restarted=createConsumerLearning({secret:SECRET,now:f.now});
 s=act(restarted,s,'resume');assert.equal(s.timing.targetSeconds,target);assert.equal(s.timing.elapsedSeconds,firstSeconds);
 const m=new Chess(s.positions.at(-1).fen).moves({verbose:true}).find(x=>x.san.endsWith('#'));assert.ok(m);
 f.advance((target-firstSeconds+5)*1000);s=act(restarted,s,'move',{move:toUci(m)});
 assert.equal(s.feedback.correct,true);assert.equal(s.timing.elapsedSeconds,target+5);assert.equal(s.timing.expired,true);
 assert.equal(s.evidence.practiceFirstCorrect,1);assert.equal(s.evidence.assessmentFirstAttempts,0);
});
