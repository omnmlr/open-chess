import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createConsumerLearning} from '../src/consumer-learning.mjs';
import {learningBank} from '../src/learning-bank.mjs';
import {openAccountStore,restoreAccountBackup} from '../src/account-store.mjs';

const DAY=86400000,SECRET='fixture-account-only-learning-key'.repeat(2);
const byCode=code=>e=>e?.code===code;
const fixture=t=>{const dir=mkdtempSync(join(tmpdir(),'openchess-account-learning-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;};
function makeOwner(store){
  const id=store.createLocalAccount();
  const token=store.issueLocalSession(id).token;
  return {id,token,scope:store.authenticateLocal(token)};
}
const noToken=result=>{
  const serialized=JSON.stringify(result);assert.ok(!serialized.includes('oclearn1.'));
  assert.ok(!Object.hasOwn(result.learning??{},'session'));
};
test('only the authenticated account can start, advance, resume or erase its private validated lesson',async t=>{
  const dir=fixture(t),path=join(dir,'account.sqlite');let now=1_800_000_000_000;
  const learning=()=>createConsumerLearning({secret:SECRET,now:()=>now});
  let service=learning(),store=openAccountStore(path,{learningService:service,now:()=>now});
  const a=makeOwner(store),b=makeOwner(store);
  assert.deepEqual(a.scope.getLearning(),{saved:false});
  assert.equal(a.scope.getProfile().learningSaved,false);
  // Even a cryptographically valid anonymous continuation cannot be imported
  // or presented as an authenticated identity.
  const standalone=service.start({mode:'beginner'});
  assert.throws(()=>a.scope.startLearning({session:standalone.session}),byCode('invalid_input'));
  const item=service.library({focus:'tactics',difficulty:'beginner'}).items.find(x=>x.title.includes('mate not stalemate'));
  let lesson=a.scope.startLearning({mode:'practice',focus:'tactics',exerciseId:item.exerciseId});
  assert.equal(lesson.version,1);noToken(lesson);assert.equal(a.scope.getProfile().learningSaved,true);
  assert.equal(lesson.learning.exerciseId,item.exerciseId);
  assert.deepEqual(b.scope.getLearning(),{saved:false});
  assert.throws(()=>b.scope.advanceLearning({action:'move',move:'g6f5',expectedVersion:1}),byCode('conflict'));
  assert.throws(()=>b.scope.eraseLearning(1),byCode('conflict'));
  assert.throws(()=>a.scope.advanceLearning({session:standalone.session,action:'move',move:'g6f5',expectedVersion:1}),byCode('invalid_input'));
  lesson=a.scope.advanceLearning({action:'move',move:'g6f5',expectedVersion:1});
  assert.equal(lesson.learning.feedback.correct,false);assert.equal(lesson.version,2);noToken(lesson);
  // Same previous revision cannot create an arbitrary branch or count twice.
  assert.throws(()=>a.scope.advanceLearning({action:'move',move:'g6g7',expectedVersion:1}),byCode('conflict'));
  lesson=a.scope.advanceLearning({action:'hint',expectedVersion:2});assert.equal(lesson.version,3);noToken(lesson);
  store.close();

  const reopenedLearning=learning();
  store=openAccountStore(path,{learningService:reopenedLearning,now:()=>now});t.after(()=>store.close());
  const resumed=store.authenticateLocal(a.token),separate=store.authenticateLocal(b.token);
  const current=resumed.getLearning();
  assert.equal(current.version,3);assert.equal(current.learning.hint.level,1);noToken(current);
  assert.equal(current.learning.exerciseId,item.exerciseId);
  assert.deepEqual(separate.getLearningEvidence(),{saved:false});
  lesson=resumed.advanceLearning({action:'move',move:'g6g7',expectedVersion:3});
  assert.equal(lesson.learning.feedback.correct,true);assert.equal(lesson.version,4);noToken(lesson);
  const evidence=resumed.getLearningEvidence();
  assert.equal(evidence.latestEvidence.assistedCompletions,1);
  assert.equal(evidence.latestEvidence.independentFirstCorrect,0);
  assert.match(evidence.accountAttribution,/not proof of independent performance/);
  noToken(evidence);
  assert.ok(resumed.planLearning({focus:'tactics',minutes:15}).plannedMinutes<=15);
  const ownExport=resumed.exportProfile();assert.equal(ownExport.learning.version,4);
  assert.equal(ownExport.learning.sealedServiceContinuation,undefined);assert.ok(!JSON.stringify(ownExport).includes('oclearn1.'));
  assert.equal(separate.exportProfile().learning,undefined);
  assert.throws(()=>resumed.eraseLearning(3),byCode('conflict'));
  assert.equal(resumed.eraseLearning(4).deleted,true);
  assert.equal(resumed.getProfile().learningSaved,false);
  assert.deepEqual(resumed.getLearningEvidence(),{saved:false});
});
test('account stores prior validated evidence after abandoned/expired learning and requires explicit versioned restart',t=>{
  const dir=fixture(t);let now=1_800_000_000_000;
  const service=createConsumerLearning({secret:SECRET,now:()=>now});
  const store=openAccountStore(join(dir,'profiles.sqlite'),{learningService:service,now:()=>now});t.after(()=>store.close());
  const a=makeOwner(store);let state=a.scope.startLearning({mode:'beginner'});
  state=a.scope.advanceLearning({action:'skip',expectedVersion:state.version});
  const earlier=a.scope.getLearningEvidence();
  now+=32*DAY;
  const current=store.authenticateLocal(store.issueLocalSession(a.id).token);
  const expired=current.getLearning();assert.equal(expired.continuationExpired,true);
  assert.deepEqual(expired.latestEvidence,earlier.latestEvidence);
  noToken(expired);
  assert.throws(()=>current.startLearning({mode:'beginner'},{expectedVersion:state.version}),byCode('learning_expired'));
  assert.throws(()=>current.startLearning({mode:'beginner'},{expectedVersion:1,resetExpired:true}),byCode('conflict'));
  const newLesson=current.startLearning({mode:'beginner'},{expectedVersion:state.version,resetExpired:true});
  assert.equal(newLesson.version,state.version+1);
  const next=current.getLearningEvidence();assert.equal(next.archivedEvidence.length,1);
  const {assessmentHistoryRecords,assessmentHistoryTruncated,...snapshotEvidence}=earlier.latestEvidence;
  assert.deepEqual(next.archivedEvidence[0].evidence,snapshotEvidence);
  // The cumulative deduplicated receipt ledger lives only in latest evidence.
  assert.deepEqual(next.latestEvidence.assessmentHistoryRecords??[],assessmentHistoryRecords??[]);
  assert.match(next.archivedEvidence[0].reason,/expired/);
  noToken(next);
});
test('account learning survives private snapshot; erased owner is not restored and old local sessions stay revoked',async t=>{
  const dir=fixture(t),path=join(dir,'account.sqlite'),snapshot=join(dir,'snapshot.sqlite'),restored=join(dir,'restored.sqlite');
  const learning=createConsumerLearning({secret:SECRET});
  const store=openAccountStore(path,{learningService:learning});t.after(()=>store.close());
  const a=makeOwner(store),b=makeOwner(store);
  const lesson=a.scope.startLearning({mode:'beginner'});b.scope.startLearning({mode:'diagnostic'});
  await store.backupTo(snapshot);
  b.scope.eraseProfile({confirm:'DELETE MY OPENCHESS PROFILE'});
  assert.equal((await restoreAccountBackup(snapshot,restored,{keepAccountIds:[a.id]})).restored,1);
  const copy=openAccountStore(restored,{learningService:createConsumerLearning({secret:SECRET})});t.after(()=>copy.close());
  assert.throws(()=>copy.authenticateLocal(a.token),byCode('invalid_token'));
  assert.throws(()=>copy.issueLocalSession(b.id),byCode('not_found'));
  const recovered=copy.authenticateLocal(copy.issueLocalSession(a.id).token).getLearning();
  assert.equal(recovered.version,lesson.version);assert.equal(recovered.learning.exerciseId,lesson.learning.exerciseId);noToken(recovered);
});
test('v2-to-v3 upgrade retains legal game data and saved PGN clocks without leaking arbitrary comments',t=>{
  const dir=fixture(t),path=join(dir,'profiles.sqlite');
  let store=openAccountStore(path);
  const a=makeOwner(store);
  const pgn='[White "A"]\n[Black "B"]\n[TimeControl "180+2"]\n[Termination "time forfeit"]\n[Result "1-0"]\n\n1. e4 {[%clk 0:02:58] SECRET COMMENT} e5 {[%clk 0:02:59]} 2. Nf3 {[%clk 0:02:55]} Nc6 {[%clk bogus]} 1-0';
  const game=a.scope.saveCompletedGame(pgn).game;
  assert.deepEqual(game.clockSeconds,[178,179,175,null]);
  assert.equal(game.headers.Termination,'time forfeit');
  assert.ok(!JSON.stringify(game).includes('SECRET COMMENT'));
  assert.equal(a.scope.listGames().entries[0].clockPlies,3);
  assert.ok(!Object.hasOwn(a.scope.listGames().entries[0],'clockSeconds'));
  store.close();
  const legacy=new DatabaseSync(path);legacy.exec('DROP TABLE account_learning; PRAGMA user_version=2');legacy.close();
  store=openAccountStore(path);t.after(()=>store.close());
  assert.equal(store.authenticateLocal(a.token).getProfile().learningSaved,false);
  assert.deepEqual(store.authenticateLocal(a.token).getGame(game.id).clockSeconds,[178,179,175,null]);
});

test('deduplicate only stable first diagnostic family receipts across account learning resets',async()=>{
 const {mergeAssessmentHistory}=await import('../src/account-store.mjs');
 const receipt=(itemId,family,occurredAt,correct)=>({itemId,family,topic:'tactics',difficulty:2,occurredAt,correct});
 const a=receipt('item-a','family-a',100,true),repeat=receipt('item-b','family-a',300,false),b=receipt('item-c','family-b',200,false);
 const old={assessmentRecords:[a],topics:[{assessmentFirstAttempts:999,assessmentFirstCorrect:999}]};
 const current={assessmentRecords:[b,repeat],topics:[{assessmentFirstAttempts:999,assessmentFirstCorrect:999}]};
 const result=mergeAssessmentHistory(current,old,[{evidence:old}]);
 assert.deepEqual(result.assessmentHistoryRecords.map(x=>x.itemId),['item-a','item-c']);
 assert.equal(result.assessmentHistoryRecords.filter(x=>x.correct).length,1);
 assert.equal(result.assessmentHistoryTruncated,false);
 assert.deepEqual(mergeAssessmentHistory({topics:[{assessmentFirstAttempts:100}]},null),{});
 assert.throws(()=>mergeAssessmentHistory({assessmentRecords:[{...a,correct:false}]},old),e=>e.code==='learning_unavailable');
});

test('exact diagnostic band excludes earlier recorded account families across explicit expired reset without affecting another account',t=>{
 const dir=fixture(t);let now=1_800_000_000_000;
 const service=createConsumerLearning({secret:SECRET,now:()=>now});
 const store=openAccountStore(join(dir,'profiles.sqlite'),{learningService:service,now:()=>now});t.after(()=>store.close());
 const a=makeOwner(store),b=makeOwner(store),bank=learningBank();
 const options={mode:'diagnostic',focus:'calculation',assessmentBand:{topic:'calculation',difficulty:3}};
 let s=a.scope.startLearning(options);const families=new Set();
 while(s.learning.exerciseId){
   const row=bank.all.get(s.learning.exerciseId);assert.equal(row.proof?.withinMoves===2?'calculation':row.topic,'calculation');assert.equal(row.difficulty,3);
   assert.ok(!families.has(row.family));families.add(row.family);
   const action=row.type==='choice'?{action:'answer',answer:row.solutions[0]}:{action:'move',move:row.solutions[0]};
   s=a.scope.advanceLearning({...action,expectedVersion:s.version});
   s=a.scope.advanceLearning({action:'next',expectedVersion:s.version});noToken(s);
 }
 assert.ok(families.size>=3);assert.equal(s.learning.interaction.type,'complete');
 const known=a.scope.getLearningEvidence();assert.equal(known.latestEvidence.assessmentHistoryRecords.length,families.size);
 assert.throws(()=>a.scope.startLearning(options,{expectedVersion:s.version}),e=>e?.code==='learning_input'&&/known exposed/i.test(e.message));
 now+=32*DAY;
 const owner=store.authenticateLocal(store.issueLocalSession(a.id).token),other=store.authenticateLocal(store.issueLocalSession(b.id).token);
 const expired=owner.getLearning();assert.equal(expired.continuationExpired,true);assert.equal(expired.version,s.version);
 assert.throws(()=>owner.startLearning(options,{expectedVersion:s.version,resetExpired:true}),e=>e?.code==='learning_input'&&/known exposed/i.test(e.message));
 assert.equal(owner.getLearningEvidence().version,s.version,'failed targeted reset may not mutate saved state');
 const fresh=other.startLearning(options);assert.equal(fresh.version,1);assert.ok(fresh.learning.exerciseId);noToken(fresh);
});
