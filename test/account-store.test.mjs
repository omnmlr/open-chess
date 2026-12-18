import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,readFileSync,writeFileSync,symlinkSync,chmodSync,existsSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {DEFAULT_POSITION} from 'chess.js';
import {openAccountStore,restoreAccountBackup} from '../src/account-store.mjs';
import {ACCOUNT_SCOPES,createAccountTokenVerifier} from '../src/account-auth.mjs';
import {startPractice,checkPractice} from '../src/consumer-practice.mjs';
import {checkedBoard,toUci} from '../src/rules.mjs';

const pgn='[White "One"]\n[Black "Two"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0';
const line={label:'King pawn',startFen:DEFAULT_POSITION,moves:['e2e4','e7e5'],note:'My repertoire'};
const fixture=t=>{const dir=mkdtempSync(join(tmpdir(),'openchess-account-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;};
const req=()=>randomBytes(16).toString('hex');
const byCode=code=>e=>e?.code===code;
function owner(store,pref={}){
  const id=store.createLocalAccount(pref);
  const token=store.issueLocalSession(id).token;
  return {id,token,scope:store.authenticateLocal(token)};
}

test('same owner retains preferences, legal game, repertoire and practice after restart; no unrelated owner or raw tokens',async t=>{
  const dir=fixture(t),path=join(dir,'primary.sqlite');
  let store=openAccountStore(path);
  const alice=owner(store,{chessComUsername:'samePublicChessName',studyMinutes:15});
  const bob=owner(store,{chessComUsername:'samePublicChessName',studyMinutes:45});
  const a=alice.scope,b=bob.scope;
  const profile=a.updatePreferences({preferences:{goal:'Study conversion',boardOrientation:'white'},expectedVersion:1});
  assert.equal(profile.version,2);
  assert.equal(b.getProfile().preferences.studyMinutes,45);
  assert.throws(()=>a.updatePreferences({preferences:{goal:'Overwrite'},expectedVersion:1}),byCode('conflict'));
  const {game,duplicate}=a.saveCompletedGame(pgn);assert.equal(duplicate,false);
  assert.equal(game.provenance,'client-submitted-pgn');
  assert.equal(game.completion,'reported-not-platform-verified');
  assert.equal(a.saveCompletedGame(pgn).duplicate,true);
  assert.equal(a.listGames().entries[0].plies,4);
  assert.deepEqual(a.getGame(game.id).moves,['e2e4','e7e5','g1f3','b8c6']);
  assert.throws(()=>b.getGame(game.id),byCode('not_found'));
  assert.throws(()=>b.deleteGame(game.id,1),byCode('conflict'));
  assert.deepEqual(b.listGames(),{entries:[],next:null});
  const saved=a.saveRepertoire(line);
  assert.throws(()=>b.saveRepertoire(line,{id:saved.id,expectedVersion:1}),byCode('conflict'));
  assert.throws(()=>b.deleteRepertoire(saved.id,1),byCode('conflict'));
  const corrected=a.saveRepertoire({...line,note:'Updated'},{id:saved.id,expectedVersion:1});
  assert.equal(corrected.version,2);
  const exercise=startPractice({difficulty:'beginner'});
  const move=toUci(checkedBoard(exercise.positions[0].fen).moves({verbose:true})[0]);
  const requestId=req(),args={exerciseId:exercise.exerciseId,move,requestId,assisted:false};
  const practice=a.recordPractice(args);
  assert.equal(practice.attempt.correct,checkPractice({exerciseId:args.exerciseId,move}).correct);
  assert.equal(practice.attempt.independentPerformanceVerified,false);
  assert.equal(a.recordPractice(args).duplicate,true);
  assert.throws(()=>a.recordPractice({...args,assisted:true}),byCode('conflict'));
  assert.deepEqual(b.listPractice().entries,[]);
  assert.throws(()=>b.deletePractice(requestId,1),byCode('conflict'));
  const exportData=a.exportProfile();assert.equal(exportData.records.length,3);
  assert.ok(!JSON.stringify(exportData).includes(alice.token));
  assert.ok(!JSON.stringify(exportData).includes(bob.id));
  store.close();
  const raw=readFileSync(path);
  assert.equal(raw.includes(Buffer.from(alice.token)),false);
  assert.equal(raw.includes(Buffer.from(bob.token)),false);
  store=openAccountStore(path);t.after(()=>store.close());
  const resumed=store.authenticateLocal(alice.token);
  assert.equal(resumed.getProfile().preferences.goal,'Study conversion');
  assert.deepEqual(resumed.getProfile().counts,{games:1,lines:1,practice:1});
  assert.equal(resumed.getGame(game.id).id,game.id);
  assert.equal(resumed.listRepertoire().entries[0].note,'Updated');
  assert.equal(resumed.listPractice().entries[0].id,requestId);
  assert.equal(store.authenticateLocal(bob.token).exportProfile().records.length,0);
});

test('revocations, expiration, explicit deletion and capacity are enforced for stale handles',t=>{
  const dir=fixture(t),path=join(dir,'profiles.sqlite');let now=1_800_000_000_000;
  const store=openAccountStore(path,{now:()=>now,maxAccounts:2});t.after(()=>store.close());
  const first=store.createLocalAccount();
  const {token}=store.issueLocalSession(first,{ttlMs:500});const scope=store.authenticateLocal(token);
  const active=store.issueLocalSession(first).token;let a=store.authenticateLocal(active);
  a.saveCompletedGame(pgn);
  now+=500;assert.throws(()=>scope.getProfile(),byCode('invalid_token'));assert.throws(()=>store.authenticateLocal(token),byCode('invalid_token'));
  const revoke=store.issueLocalSession(first).token;
  const stale=store.authenticateLocal(revoke);store.authenticateLocal(revoke).revokeLocalSession();
  assert.throws(()=>stale.getProfile(),byCode('invalid_token'));
  assert.throws(()=>stale.saveCompletedGame(pgn),byCode('invalid_token'));
  assert.throws(()=>store.authenticateLocal(revoke),byCode('invalid_token'));
  const second=owner(store);
  assert.throws(()=>store.createLocalAccount(),byCode('capacity'));
  assert.throws(()=>a.eraseProfile({confirm:true}),byCode('invalid_input'));
  assert.equal(a.getProfile().counts.games,1);
  a.eraseProfile({confirm:'DELETE MY OPENCHESS PROFILE'});
  assert.throws(()=>a.getProfile(),byCode('invalid_token'));
  assert.throws(()=>store.authenticateLocal(active),byCode('invalid_token'));
  assert.equal(second.scope.getProfile().counts.games,0);
  const fresh=owner(store);assert.notEqual(fresh.id,first);
});
test('bounded validated input, deterministic deduplication, cursor pagination and transaction rollback',t=>{
  const dir=fixture(t),store=openAccountStore(join(dir,'profiles.sqlite'),{maxUserBytes:65536});t.after(()=>store.close());
  const {scope}=owner(store);
  for(const bad of ['1. e4 *','1. e5 1-0',pgn+'\n'+pgn, 'a'.repeat(50*1024)])assert.throws(()=>scope.saveCompletedGame(bad),byCode('invalid_input'));
  assert.throws(()=>scope.saveRepertoire({...line,moves:['e2e5']}),byCode('invalid_input'));
  assert.throws(()=>scope.updatePreferences({preferences:{accountId:'someone-else'},expectedVersion:1}),byCode('invalid_input'));
  assert.throws(()=>scope.updatePreferences({preferences:{goal:'x'.repeat(513)},expectedVersion:1}),byCode('invalid_input'));
  const a=scope.saveRepertoire(line),b=scope.saveRepertoire(line);
  const p1=scope.listRepertoire({limit:1});
  assert.equal(p1.entries.length,1);assert.equal(p1.next,p1.entries[0].id);
  const p2=scope.listRepertoire({limit:1,after:p1.next});
  assert.equal(p2.entries.length,1);assert.equal(p2.next,null);
  assert.deepEqual(new Set([p1.entries[0].id,p2.entries[0].id]),new Set([a.id,b.id]));
  assert.throws(()=>scope.listGames({limit:51}),byCode('invalid_input'));
  assert.throws(()=>scope.deleteRepertoire(a.id,999),byCode('conflict'));
  assert.equal(scope.listRepertoire().entries.length,2);
  let n=0;
  const unicode='𝒳'.repeat(512);
  while(n<100){
    try{scope.saveRepertoire({...line,note:unicode});n++;}
    catch(e){assert.equal(e.code,'capacity');break;}
  }
  assert.ok(n>1&&n<100);
  assert.equal(scope.getProfile().counts.lines,n+2);
});

test('migration from v1 preserves a valid private account and rejects non-account databases',t=>{
  const dir=fixture(t),path=join(dir,'legacy.sqlite');
  let store=openAccountStore(path);const a=owner(store,{studyMinutes:37});store.close();
  let db=new DatabaseSync(path);db.exec('DROP TRIGGER account_usage_new; DROP TABLE account_usage; DROP TABLE account_learning; DROP TABLE account_record; PRAGMA user_version=1');db.close();
  store=openAccountStore(path);t.after(()=>store.close());
  assert.equal(store.authenticateLocal(a.token).getProfile().preferences.studyMinutes,37);
  let raw=new DatabaseSync(path,{readOnly:true});assert.equal(raw.prepare('PRAGMA user_version').get().user_version,4);raw.close();
  const unrelated=join(dir,'unrelated.sqlite');writeFileSync(unrelated,'',{mode:0o600});
  db=new DatabaseSync(unrelated);db.exec('CREATE TABLE unrelated(secret TEXT);');db.close();
  assert.throws(()=>openAccountStore(unrelated),/Not a supported OpenChess account database/);
  raw=new DatabaseSync(unrelated,{readOnly:true});assert.ok(raw.prepare("SELECT name FROM sqlite_schema WHERE name='unrelated'").get());raw.close();
  if(process.platform!=='win32'){
    const symlink=join(dir,'symlink.sqlite');symlinkSync(path,symlink);
    assert.throws(()=>openAccountStore(symlink),/private, regular/);
    const broad=join(dir,'broad');mkdirSync(broad);chmodSync(broad,0o755);
    assert.throws(()=>openAccountStore(join(broad,'bad.sqlite')),/private, non-symlink/);
  }
});
test('consistent session-free backup and explicit survivor-only restore; old deleted account stays deleted',async t=>{
  const dir=fixture(t),p=join(dir,'live.sqlite'),snapshot=join(dir,'backup.sqlite'),restored=join(dir,'restored.sqlite');
  const store=openAccountStore(p);t.after(()=>store.close());
  const a=owner(store),b=owner(store);
  a.scope.saveCompletedGame(pgn);b.scope.saveRepertoire(line);
  const pendingBackup=store.backupTo(snapshot);
  assert.equal(existsSync(snapshot),false,'partial snapshot must not be published');
  const result=await pendingBackup;assert.equal(result.sessionsIncluded,false);
  assert.throws(()=>openAccountStore(snapshot),/Not a supported/); // a backup is never a live account DB
  await assert.rejects(store.backupTo(snapshot),/EEXIST/);
  b.scope.eraseProfile({confirm:'DELETE MY OPENCHESS PROFILE'});
  await assert.rejects(restoreAccountBackup(snapshot,restored),/reconciled list/);
  await assert.rejects(restoreAccountBackup(snapshot,restored,{keepAccountIds:[req()]}),/not present/);
  assert.equal(existsSync(restored),false);
  assert.ok(!readdirSync(dir).some(file=>file.startsWith('.openchess-account-partial-')));
  const pendingRestore=restoreAccountBackup(snapshot,restored,{keepAccountIds:[a.id]});
  assert.equal(existsSync(restored),false,'unreconciled restoration must not be published');
  assert.deepEqual(await pendingRestore,{restored:1,discarded:1,sessionsRestored:0});
  const copy=openAccountStore(restored);t.after(()=>copy.close());
  assert.throws(()=>copy.authenticateLocal(a.token),byCode('invalid_token'));
  assert.throws(()=>copy.issueLocalSession(b.id),byCode('not_found'));
  const newToken=copy.issueLocalSession(a.id).token;
  assert.equal(copy.authenticateLocal(newToken).getProfile().counts.games,1);
  const raw=new DatabaseSync(snapshot,{readOnly:true});assert.equal(raw.prepare('SELECT count(*) AS n FROM account').get().n,2);
  assert.equal(raw.prepare('SELECT count(*) AS n FROM local_session').get().n,0);raw.close();
});
test('two independent clients share only an issuer-qualified subject after authenticated introspection',async t=>{
  const dir=fixture(t),now=1_800_000_000_000,issuer='https://issuer.example',resource='https://chess.example/account/mcp';
  const base={iss:issuer,aud:resource,active:true,client_id:'fixture-client',token_type:'Bearer',exp:Math.floor(now/1000)+60,scope:Object.values(ACCOUNT_SCOPES).join(' ')};
  const rows=new Map([['client-one',{...base,sub:'opaque-a'}],['client-two',{...base,client_id:'fixture-client-two',sub:'opaque-a'}],['other-client',{...base,sub:'opaque-b'}],['client-management',{...base,sub:'opaque-a',client_id:'fixture-management',scope:ACCOUNT_SCOPES.manage}]]);
  const verifier=createAccountTokenVerifier({issuer,resource,introspectionEndpoint:issuer+'/introspect',clientId:'test',clientSecret:'fixture-only',
    managementClientId:'fixture-management',now:()=>now,fetcher:async(_,options)=>Response.json(rows.get(options.body.get('token'))??{active:false})});
  const store=openAccountStore(join(dir,'profiles.sqlite'),{oauthVerifier:verifier,now:()=>now});t.after(()=>store.close());
  const client1=await store.authenticateOAuth('client-one');
  assert.equal(client1.hasProfile(),false);
  client1.enroll({chessComUsername:'sameName',studyMinutes:15});
  client1.saveCompletedGame(pgn);
  const client2=await store.authenticateOAuth('client-two');
  assert.equal(client2.getProfile().counts.games,1);
  const other=await store.authenticateOAuth('other-client');other.enroll({chessComUsername:'sameName',studyMinutes:60});
  assert.equal(other.getProfile().counts.games,0);
  rows.delete('client-one');
  await assert.rejects(store.authenticateOAuth('client-one'),byCode('invalid_token'));
  assert.throws(()=>client2.eraseProfile({confirm:'DELETE MY OPENCHESS PROFILE'}),byCode('insufficient_scope'));
  const management=await store.authenticateOAuth('client-management');
  management.eraseProfile({confirm:'DELETE MY OPENCHESS PROFILE'});
  assert.throws(()=>client1.getProfile(),byCode('invalid_token'));
  assert.throws(()=>client2.getProfile(),byCode('invalid_token'));
  const blank=await store.authenticateOAuth('client-two');
  assert.equal(blank.hasProfile(),false);
  blank.enroll({});assert.equal(blank.getProfile().counts.games,0);
  assert.throws(()=>client2.getProfile(),byCode('invalid_token'));
});

test('legacy v2 session-free backup remains recoverable through explicit survivor reconciliation',async t=>{
  const dir=fixture(t),path=join(dir,'primary.sqlite'),old=join(dir,'legacy-v2.sqlite'),restored=join(dir,'restored.sqlite');
  const original=openAccountStore(path);t.after(()=>original.close());
  const a=owner(original);a.scope.saveCompletedGame(pgn);
  await original.backupTo(old);
  const legacy=new DatabaseSync(old);legacy.exec('DROP TABLE account_learning; PRAGMA user_version=2; PRAGMA application_id=1329808209;');legacy.close();
  const result=await restoreAccountBackup(old,restored,{keepAccountIds:[a.id]});
  assert.equal(result.restored,1);
  const migrated=openAccountStore(restored);t.after(()=>migrated.close());
  assert.throws(()=>migrated.authenticateLocal(a.token),byCode('invalid_token'));
  const session=migrated.issueLocalSession(a.id);
  assert.equal(migrated.authenticateLocal(session.token).getProfile().counts.games,1);
});
