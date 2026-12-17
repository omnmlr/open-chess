import {test} from 'node:test';
import assert from 'node:assert/strict';
import {backup,DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  deleteStudyEntry,eraseAllStudyMemory,eraseStudyMemory,exportAllStudyMemory,exportStudyMemory,initStudyMemory,listStudyEntries,writeStudyEntry,
} from '../src/study-memory.mjs';

const RAPID='a'.repeat(64), BLITZ='b'.repeat(64);
const fresh=(db,kind,text,scopeId=RAPID,now=3000)=>writeStudyEntry(db,{scopeId,kind,text,now});
function memory(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  return db;
}

test('read-only summary and export of a legacy database make no schema writes',t=>{
  const db=memory(t);
  assert.deepEqual(listStudyEntries(db,{scopeId:RAPID}),[]);
  assert.deepEqual(exportStudyMemory(db,{scopeId:RAPID}).entries,[]);
  assert.equal(db.prepare("SELECT count(*) AS count FROM sqlite_schema").get().count,0);
  initStudyMemory(db);
  initStudyMemory(db);
  assert.deepEqual(listStudyEntries(db,{scopeId:RAPID,includeNotes:true}),[]);
});

test('real private notes do not appear or consume default summary/export rows',t=>{
  const db=memory(t);
  const goal=fresh(db,'goal','Study queen endings');
  const note=fresh(db,'note','My private annotated observations',RAPID,4000);
  const preference=fresh(db,'preference','Candidate moves first',RAPID,2000);
  fresh(db,'goal','Blitz only',BLITZ,6000);
  assert.deepEqual(listStudyEntries(db,{scopeId:RAPID,limit:2}).map(x=>x.id),[goal.id,preference.id]);
  assert.deepEqual(exportStudyMemory(db,{scopeId:RAPID}).entries.map(x=>x.id),[goal.id,preference.id]);
  assert.deepEqual(listStudyEntries(db,{scopeId:RAPID,includeNotes:true,limit:2}).map(x=>x.id),[note.id,goal.id]);
  assert.deepEqual(exportStudyMemory(db,{scopeId:RAPID,includeNotes:true}).entries.map(x=>x.id),[note.id,goal.id,preference.id]);
  assert.equal(exportStudyMemory(db,{scopeId:RAPID,includeNotes:true}).includesNotes,true);
  assert.equal(exportStudyMemory(db,{scopeId:RAPID}).includesNotes,false);
  assert.doesNotMatch(JSON.stringify(exportStudyMemory(db,{scopeId:BLITZ,includeNotes:true})),/private annotated/);
});

test('correction and deletion enforce scope, optimistic version and immutable visibility',t=>{
  const db=memory(t), first=fresh(db,'note','Draft');
  const correction={scopeId:RAPID,id:first.id,expectedVersion:1,kind:'note',text:'Updated',now:2000};
  assert.throws(()=>writeStudyEntry(db,{...correction,scopeId:BLITZ}),{code:'STUDY_MEMORY_CONFLICT'});
  assert.throws(()=>writeStudyEntry(db,{...correction,kind:'goal'}),{code:'STUDY_MEMORY_CONFLICT'});
  const updated=writeStudyEntry(db,correction);
  assert.equal(updated.version,2);
  assert.equal(updated.id,first.id);
  assert.equal(updated.createdAt,first.createdAt);
  assert.equal(updated.updatedAt,first.updatedAt);
  assert.throws(()=>writeStudyEntry(db,correction),{code:'STUDY_MEMORY_CONFLICT'});
  assert.throws(()=>deleteStudyEntry(db,{scopeId:RAPID,id:first.id,expectedVersion:1}),{code:'STUDY_MEMORY_CONFLICT'});
  assert.throws(()=>deleteStudyEntry(db,{scopeId:BLITZ,id:first.id,expectedVersion:2}),{code:'STUDY_MEMORY_CONFLICT'});
  assert.deepEqual(deleteStudyEntry(db,{scopeId:RAPID,id:first.id,expectedVersion:2}),{deleted:true,id:first.id});
  assert.deepEqual(listStudyEntries(db,{scopeId:RAPID,includeNotes:true}),[]);
  const newEntry=fresh(db,'note','A new record');
  assert.notEqual(newEntry.id,updated.id);
  assert.throws(()=>writeStudyEntry(db,correction),{code:'STUDY_MEMORY_CONFLICT'});
});

test('erase is scoped; confirmed all-player hook removes all remaining study rows and preserves schema',t=>{
  const db=memory(t);
  fresh(db,'note','Remove me');fresh(db,'goal','Remove too');fresh(db,'goal','Keep separate',BLITZ);
  assert.deepEqual(eraseStudyMemory(db,{scopeId:RAPID}),{erased:2});
  assert.deepEqual(exportStudyMemory(db,{scopeId:RAPID,includeNotes:true}).entries,[]);
  assert.equal(listStudyEntries(db,{scopeId:BLITZ})[0].text,'Keep separate');
  assert.deepEqual(eraseAllStudyMemory(db),{erased:1});
  assert.deepEqual(eraseAllStudyMemory(db),{erased:0});
  assert.deepEqual(exportStudyMemory(db,{scopeId:BLITZ,includeNotes:true}).entries,[]);
});

test('local content stays plain data and limits do not obscure valid Unicode',t=>{
  const db=memory(t);
  assert.throws(()=>fresh(db,'goal','ab\u0000cd'),{code:'STUDY_MEMORY_INPUT'});
  assert.throws(()=>fresh(db,'goal','x'.repeat(513)),{code:'STUDY_MEMORY_INPUT'});
  assert.throws(()=>fresh(db,'goal','   '),{code:'STUDY_MEMORY_INPUT'});
  assert.throws(()=>fresh(db,'goal','test','unvalidated-scope'),{code:'STUDY_MEMORY_INPUT'});
  assert.throws(()=>listStudyEntries(db,{scopeId:RAPID,includeNotes:'true'}),{code:'STUDY_MEMORY_INPUT'});
  const text="Choose rook♜; DROP TABLE study_memory_v1; \nUser-authored 😃.";
  assert.equal(fresh(db,'note',text).text,text);
  assert.equal(listStudyEntries(db,{scopeId:RAPID,includeNotes:true})[0].text,text);
});

test('fixed cap applies per canonical scope',t=>{
  const db=memory(t);
  for(let i=0;i<512;i++)fresh(db,'goal','goal '+i);
  assert.throws(()=>fresh(db,'note','One too many'),{code:'STUDY_MEMORY_CAPACITY'});
  assert.equal(exportStudyMemory(db,{scopeId:RAPID}).entries.length,512);
  assert.equal(fresh(db,'goal','Other scope',BLITZ).version,1);
});

test('SQLite backup reopens with notes intact but the least-privilege JSON summary still omits them',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'openchess-study-backup-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const db=new DatabaseSync(join(dir,'live.sqlite'));
  const output=join(dir,'backup.sqlite');
  const entry=fresh(db,'note','Persistently private trace');
  await backup(db,output);
  db.close();
  const reopened=new DatabaseSync(output,{readOnly:true});
  try {
    assert.deepEqual(exportStudyMemory(reopened,{scopeId:RAPID}).entries,[]);
    assert.deepEqual(listStudyEntries(reopened,{scopeId:RAPID,includeNotes:true}),[entry]);
  } finally {reopened.close();}
});

test('two independent local writers cannot both replace the same revision', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'openchess-study-write-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'live.sqlite'), db=new DatabaseSync(path);
  const first=fresh(db,'goal','Initial');
  db.close();
  const target=new URL('../src/study-memory.mjs',import.meta.url).href;
  function worker(text){
    return new Promise((resolve,reject)=>{
      const code=`
        import {writeStudyEntry} from ${JSON.stringify(target)};
        import {DatabaseSync} from 'node:sqlite';
        import {readFileSync} from 'node:fs';
        const {path,args}=JSON.parse(readFileSync(0,'utf8'));
        const db=new DatabaseSync(path);
        db.exec('PRAGMA busy_timeout=3000;');
        try{console.log(writeStudyEntry(db,args).version);}
        catch(e){console.log(e.code||e.message);}
        finally{db.close();}
      `;
      const child=spawn(process.execPath,['--input-type=module','-e',code],{stdio:['pipe','pipe','inherit']});
      let out='';
      child.stdout.on('data',x=>{out+=x;});
      child.on('error',reject);
      child.on('close',status=>status===0?resolve(out.trim()):reject(new Error('Child failed')));
      child.stdin.end(JSON.stringify({path,args:{id:first.id,scopeId:RAPID,kind:'goal',text,expectedVersion:1}}));
    });
  }
  assert.deepEqual((await Promise.all([worker('A'),worker('B')])).sort(),['2','STUDY_MEMORY_CONFLICT']);
  const reopened=new DatabaseSync(path);
  try{
    const [updated]=listStudyEntries(reopened,{scopeId:RAPID});
    assert.equal(updated.version,2);
    assert.ok(['A','B'].includes(updated.text));
  } finally {reopened.close();}
});

test('all-player owner export is separately opted into and defaults to no notes',t=>{
  const db=memory(t);
  fresh(db,'note','rapid note');
  const goal=fresh(db,'goal','rapid goal');
  const note=fresh(db,'note','blitz note',BLITZ);
  assert.deepEqual(exportAllStudyMemory(db).entries.map(x=>[x.scopeId,x.id]),[[RAPID,goal.id]]);
  const all=exportAllStudyMemory(db,{includeNotes:true});
  assert.equal(all.includesNotes,true);
  assert.deepEqual(all.entries.map(x=>x.scopeId),[RAPID,RAPID,BLITZ]);
  assert.equal(all.entries[2].id,note.id);
});
