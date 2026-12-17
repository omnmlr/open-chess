import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initStudyJournal,draftStudy,approveStudy,runApprovedStudy,recoverStudy,exportStudyJournal} from '../src/study-journal.mjs';
const fen='6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', time=Date.parse('2026-12-17T05:00:00Z');
const auth={accessToken:'a-secret-never-serialize',account:{id:'owner',scopes:['study:read','study:write']}};
function setup(t,approval=true){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());initStudyJournal(db);
 const plan=draftStudy(db,{fen,moves:['a1a8'],owner:'Owner',title:'Training test',chapterTitle:'Example',permitted:true,now:time});
 if(approval)approveStudy(db,{id:plan.id,expectedDigest:plan.digest,owner:'owner',now:time});
 return {db,plan};
}
test('new digest, owner and approval deadline are required before any network operation',async t=>{
 const {db,plan}=setup(t,false);
 const http={createPrivateStudy(){assert.fail('Unapproved external operation');}};
 assert.equal((await runApprovedStudy(db,{id:plan.id,auth,http,now:()=>time})).state,'draft');
 assert.throws(()=>approveStudy(db,{id:plan.id,expectedDigest:'a'.repeat(64),owner:'owner',now:time}),/does not match/);
 assert.throws(()=>approveStudy(db,{id:plan.id,expectedDigest:plan.digest,owner:'stranger',now:time}),/does not match/);
 assert.throws(()=>approveStudy(db,{id:plan.id,expectedDigest:plan.digest,owner:'owner',now:time+910_000}),/does not match/);
});
test('journal verifies destination before upload and records each dispatch before calling the adapter',async t=>{
 const {db,plan}=setup(t), steps=[];
 const state=()=>exportStudyJournal(db)[0].state;
 const http={
  createPrivateStudy(x){assert.equal(state(),'creating');assert.equal(x.title,plan.preview.title);steps.push('create');return {status:'created',studyId:'ABab0123'};},
  verifyPrivateBlank(x){assert.equal(state(),'created');assert.equal(x.studyId,'ABab0123');steps.push('prove');return {status:'verified',chapterId:'blank123'};},
  importPrivateChapter(x){assert.equal(state(),'importing');assert.equal(x.privacyReceipt.chapterId,'blank123');assert.deepEqual(x.moves,['a1a8']);assert.equal(x.mode,'gamebook');steps.push('import');return {status:'imported',chapterId:'study123'};},
  readImportedChapter(){steps.push('read');return {status:'imported',chapterId:'study123'};},
 };
 const r=await runApprovedStudy(db,{id:plan.id,auth,http,now:()=>time});
 assert.equal(r.state,'completed');assert.deepEqual(steps,['create','prove','import','read']);
 assert.equal((await runApprovedStudy(db,{id:plan.id,auth,http,now:()=>time})).state,'completed');
 assert.equal(steps.length,4);assert.ok(!JSON.stringify(exportStudyJournal(db)).includes(auth.accessToken));
});
test('uncertain creation blocks retry; positive read-only reconciliation does not import',async t=>{
 const {db,plan}=setup(t); let post=0;
 const http={createPrivateStudy(){post++;throw Error('secret raw upstream error');},
  readCreatedByMarker(x){assert.equal(x.title,plan.preview.title);return {status:'found',studyId:'ABab0123'};},
  importPrivateChapter(){assert.fail('reconciliation must not upload');},
 };
 assert.equal((await runApprovedStudy(db,{id:plan.id,auth,http,now:()=>time})).state,'uncertain-create');
 assert.equal((await runApprovedStudy(db,{id:plan.id,auth,http,now:()=>time})).state,'uncertain-create');
 assert.equal(post,1);
 await assert.rejects(recoverStudy(db,{id:plan.id,auth,http,now:()=>time+1000}),/Wait/);
 assert.equal((await recoverStudy(db,{id:plan.id,auth,http,now:()=>time+50_000})).state,'created');
 assert.ok(!JSON.stringify(exportStudyJournal(db)).includes('secret raw upstream error'));
});
test('failed privacy proof sends no lesson, and missed or expired consent cannot be renewed silently',async t=>{
 const {db,plan}=setup(t);let post=0;
 const http={createPrivateStudy(){post++;return {status:'created',studyId:'ABab0123'};},
  verifyPrivateBlank(){return {status:'uncertain',chapterId:'blank123'};},
  importPrivateChapter(){assert.fail('no lesson should leave local state');},
 };
 await assert.rejects(runApprovedStudy(db,{id:plan.id,auth:{...auth,account:{...auth.account,id:'stranger'}},http,now:()=>time}),/approved Lichess account/);
 await assert.rejects(runApprovedStudy(db,{id:plan.id,auth,http,now:()=>time+1_000_000}),/expired/);
 assert.equal(post,0);
 assert.equal((await runApprovedStudy(db,{id:plan.id,auth,http,now:()=>time})).state,'privacy-not-confirmed');
 assert.equal(post,1);
});

test('whole journal uses the real HTTP adapter with a scripted official response contract',async t=>{
 const {createLichessStudyHttp}=await import('../src/lichess-study-http.mjs');
 const {DEFAULT_POSITION}=await import('chess.js');
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());initStudyJournal(db);
 const plan=draftStudy(db,{fen:DEFAULT_POSITION,moves:['e2e4','e7e5'],owner:'owner',title:'Synthetic study',chapterTitle:'Approved lesson',permitted:true,now:time});
 approveStudy(db,{id:plan.id,expectedDigest:plan.digest,owner:'owner',now:time});
 const title=plan.preview.title, chapter=plan.preview.chapterTitle;
 const ids={study:'Ab23cE67',blank:'de45Fg89',lesson:'XZ01uv98'};
 const build=(id,name,moves)=>`[Event "${name}"]
[Result "*"]
[Variant "Standard"]
[StudyName "${title}"]
[ChapterName "${name}"]
[ChapterURL "https://lichess.org/study/${ids.study}/${id}"]
[Annotator "https://lichess.org/@/owner"]

${moves}
`;
 const blank=build(ids.blank,'Chapter 1','*'), lesson=build(ids.lesson,chapter,'1. e4 e5 *').replace('[Result "*"]','[Result "*"]\n[ChapterMode "gamebook"]');
 const json=data=>new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
 const pgn=data=>new Response(data,{headers:{'content-type':'application/x-chess-pgn'}});
 const replies=[json({id:ids.study}),pgn(blank),pgn(blank),new Response('',{status:401}),
   json({error:null,chapters:[{id:ids.lesson,name:chapter}]}),pgn(blank+'\n'+lesson),new Response('',{status:401})];
 const seen=[];
 const http=createLichessStudyHttp({fetchImpl:async(url,init)=>{
   seen.push({url,method:init.method,body:init.body,hasToken:!!init.headers.Authorization});return replies.shift();
 }});
 const result=await runApprovedStudy(db,{id:plan.id,auth,http,now:()=>time});
 assert.equal(result.state,'completed');assert.equal(result.chapterId,ids.lesson);
 assert.deepEqual(seen.map(x=>x.method),['POST','GET','GET','GET','POST','GET','GET']);
 assert.equal(seen[3].hasToken,false);assert.equal(seen[6].hasToken,false);
 assert.equal(new URLSearchParams(seen[0].body).get('visibility'),'private');
 const sent=new URLSearchParams(seen[4].body);
 assert.equal(sent.get('mode'),'gamebook');assert.match(sent.get('pgn'),/e4 1\.\.\. e5/);
 assert.equal(replies.length,0);
 assert.ok(!JSON.stringify(exportStudyJournal(db)).includes(auth.accessToken));
});
