import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {DatabaseSync} from 'node:sqlite';
import {learningBank} from '../src/learning-bank.mjs';
import {createConsumerLearning,LEARNING_TOKEN_LIMIT} from '../src/consumer-learning.mjs';
import {openAccountStore} from '../src/account-store.mjs';
import {assessmentExpansion} from '../src/learning-assessment-expansion.mjs';
import {checkedBoard,toUci} from '../src/rules.mjs';
const prior=JSON.parse(readFileSync(new URL('./fixtures/prior-assessment-expansion-continuations.json',import.meta.url),'utf8'));
const make=()=>createConsumerLearning({secret:prior.secret,now:()=>prior.now});
const act=(service,s,action,opts={})=>service.act({session:s.session,action,...opts});
const answer=(service,s,value)=>act(service,s,s.interaction.type==='move'?'move':'answer',s.interaction.type==='move'?{move:value}:{answer:value});
const root=x=>x.fen?.split(' ').slice(0,4).join(' ');

test('fourteen new distinct families improve targeted comparable bands without replacing old bank rows, lesson sequence or practice items',()=>{
  const bank=learningBank(),rows=assessmentExpansion(),added=bank.focusedAssessment.filter(x=>x.key.startsWith('extra-a-'));
  assert.equal(rows.length,14);assert.equal(added.length,14);assert.equal(bank.priorAll.size,127);assert.equal(bank.all.size,141);
  assert.deepEqual([...bank.all.keys()].slice(0,127),[...bank.priorAll.keys()]);
  assert.equal(bank.lessons.length+bank.games.length,28);assert.equal(bank.assessment.length,15);
  const old=new Set([...bank.priorAll.values()].filter(x=>x.fen).map(root)),families=new Set([...bank.priorAll.values()].map(x=>x.family));
  for(const x of added){assert.ok(!old.has(root(x)));assert.ok(!families.has(x.family));old.add(root(x));families.add(x.family);
    assert.equal(x.kind,'diagnostic');assert.deepEqual(x.hints,[]);assert.equal(x.explanation,'');assert.ok(!bank.library.some(p=>p.id===x.id));
    if(x.type==='choice')assert.ok(x.choices.every(c=>!/[+#]$/.test(c.label)));
  }
  const service=make(),a=service.plan({focus:'calculation'}).evidence.assessmentAvailability;
  const by=Object.fromEntries(a.bands.map(x=>[x.topic+'/'+x.difficulty,x.totalFamilies]));
  assert.equal(a.bands.length,23);assert.equal(a.bands.reduce((n,x)=>n+x.totalFamilies,0),57);
  assert.equal(a.bands.filter(x=>x.totalFamilies>=3).length,11);
  for(const [k,n] of Object.entries({'threat/2':3,'defense/2':3,'material/2':4,'tactics/2':4,'opening/1':3,'calculation/3':4,'endgame/2':4}))assert.equal(by[k],n,k);
  assert.ok(a.bands.find(x=>x.topic==='calculation'&&x.difficulty===3).foci.includes('calculation'));
});

test('comprehensive diagnostic actually serves and grades every new family, hides all outcomes until completion, and withholds calibrated skill claims',()=>{
  const service=make(),bank=learningBank();let s=service.start({mode:'diagnostic',focus:'comprehensive'});const seen=new Set();
  while(s.exerciseId){
    assert.ok(s.session.length<=LEARNING_TOKEN_LIMIT);assert.equal(s.evidence.withheld,true);
    const row=bank.all.get(s.exerciseId);if(row.key.startsWith('extra-a-')){
      seen.add(row.id);assert.equal(s.interaction.canHint,false);assert.equal(s.evidence.assessmentAvailability,undefined);
      assert.doesNotMatch(JSON.stringify({...s,session:'[sealed]'}),/"solutions"|"proof"|"correct":/);
      assert.throws(()=>act(service,s,'hint'),{code:'LEARNING_HINT_UNAVAILABLE'});
    }
    // Use one legal wrong move on a new task to prove the grading boundary.
    const value=row.key==='extra-a-three-ply-exchange'?checkedBoard(row.fen).moves({verbose:true}).map(toUci).find(u=>u==='d1d4'):row.solutions[0];
    assert.ok(value);s=answer(service,s,value);assert.equal(s.feedback.correct,undefined);assert.equal(s.evidence.withheld,true);
    s=act(service,s,'next');
  }
  assert.equal(s.interaction.type,'complete');assert.equal(seen.size,14);assert.equal(s.evidence.assessmentFirstAttempts,57);
  assert.equal(s.evidence.assessmentFirstCorrect,56);const records=s.evidence.assessmentRecords.filter(r=>seen.has(r.itemId));assert.equal(records.length,14);
  assert.equal(records.filter(r=>r.correct).length,13);assert.equal(records.find(r=>r.itemId===bank.focusedAssessment.find(x=>x.key==='extra-a-three-ply-exchange').id).topic,'calculation');
  assert.match(s.evidence.limitation,/not a calibrated skill score/);
});

test('actual pre-expansion guided and in-progress graded diagnostic tokens resume the exact predecessor sequence',()=>{
  const service=make(),bank=learningBank();assert.equal(prior.sourceCommit,'4745ae0f22049aab3f58de0088a86c4c887daba3');
  for(const key of ['guided','assessmentActive']){
    const before=prior[key],s=service.act({session:before.session,action:'resume'});
    assert.equal(s.exerciseId,before.exerciseId);assert.equal(s.title,before.title);assert.deepEqual(s.positions,before.positions);
    assert.equal(s.interaction.type,before.interaction.type);assert.deepEqual(s.progress,before.progress);
    if(key==='guided')assert.equal(answer(service,s,bank.all.get(s.exerciseId).solutions[0]).feedback.correct,true);
    else{
      assert.equal(s.evidence.withheld,true);assert.equal(s.feedback.correct,undefined);
      let next=act(service,s,'next');while(next.exerciseId){const item=bank.all.get(next.exerciseId);assert.ok(bank.priorAll.has(item.id));next=act(service,answer(service,next,item.solutions[0]),'next');}
      assert.equal(next.progress.total,5);assert.equal(next.evidence.assessmentFirstAttempts,5);assert.equal(next.evidence.assessmentFirstCorrect,5);
    }
  }
});

test('old completed opening diagnostic carries forward evidence, and only genuinely new board families add independent attempts',()=>{
  const service=make(),bank=learningBank(),resumed=act(service,prior.assessmentComplete,'resume');
  assert.equal(resumed.interaction.type,'complete');assert.equal(resumed.evidence.assessmentFirstAttempts,5);
  assert.deepEqual(resumed.evidence.assessmentRecords,prior.assessmentComplete.evidence.assessmentRecords);
  const availability=resumed.evidence.assessmentAvailability.bands.filter(x=>x.topic==='opening');
  assert.deepEqual(availability.map(x=>[x.difficulty,x.totalFamilies,x.currentRecordedFamilies,x.unseenFamilies]),[[1,3,1,2],[2,4,4,0]]);
  let s=service.start({mode:'diagnostic',focus:'opening',session:resumed.session});
  while(s.exerciseId){const item=bank.all.get(s.exerciseId);s=act(service,answer(service,s,item.solutions[0]),'next');}
  assert.equal(s.progress.total,7);assert.equal(s.evidence.assessmentFirstAttempts,7);assert.equal(s.evidence.assessmentFirstCorrect,7);
  assert.equal(new Set(s.evidence.assessmentRecords.map(x=>x.family)).size,7);
  assert.ok(s.evidence.assessmentAvailability.bands.filter(x=>x.topic==='opening').every(x=>x.unseenFamilies===0));
});

test('actual pre-expansion personal exercise uses the original personal index offset and remains familiar practice',()=>{
  const service=make(),s=act(service,prior.personal,'resume');
  assert.equal(s.exerciseId,prior.personal.exerciseId);assert.equal(s.title,prior.personal.title);assert.deepEqual(s.positions,prior.personal.positions);
  const solved=answer(service,s,'g2g3');assert.equal(solved.feedback.correct,true);
  assert.equal(solved.evidence.personalPracticeCompletions,1);assert.equal(solved.evidence.assessmentFirstAttempts,0);assert.equal(solved.evidence.independentFirstAttempts,0);
});

test('actual prior candidate account-owned database progression remains usable under expanded bank without exposing sealed service continuation',t=>{
  // The row was exported from the real account store under 4745ae0 after a
  // wrong move+hint, with only synthetic fixture data and an explicit test key.
  const dir=mkdtempSync(join(tmpdir(),'oc-assessment-account-migration-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'account.sqlite'),service=make();let store=openAccountStore(path,{learningService:service,now:()=>prior.now});
  const id=store.createLocalAccount(),token=store.issueLocalSession(id).token;store.close();
  const db=new DatabaseSync(path),r=prior.account.row;
  db.prepare('INSERT INTO account_learning VALUES(?,?,?,?,?,?,?)').run(id,r.continuation,r.evidence,r.archive,r.version,r.bytes,r.updated_ms);db.close();
  store=openAccountStore(path,{learningService:make(),now:()=>prior.now});t.after(()=>store.close());
  const owner=store.authenticateLocal(token),saved=owner.getLearning();assert.equal(saved.version,3);assert.equal(saved.learning.exerciseId,prior.account.prior.learning.exerciseId);
  assert.equal(saved.learning.hint.level,1);assert.doesNotMatch(JSON.stringify(saved),/oclearn1\./);
  const planned=owner.planLearning({focus:'threat',minutes:10});
  assert.equal(planned.evidence.assessmentAvailability.bands.find(b=>b.topic==='threat'&&b.difficulty===2).totalFamilies,3);
  assert.equal(owner.getLearning().version,3);
  const solved=owner.advanceLearning({action:'move',move:'g6g7',expectedVersion:3});assert.equal(solved.version,4);assert.equal(solved.learning.feedback.correct,true);
  assert.equal(owner.getLearningEvidence().latestEvidence.assistedCompletions,1);assert.equal(owner.getLearningEvidence().latestEvidence.independentFirstCorrect,0);
  assert.doesNotMatch(JSON.stringify(solved),/oclearn1\./);
});
