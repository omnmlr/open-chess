// Generate the committed synthetic SQLite fixture by actually running the
// previous perfType-filtered archive code. No internet or account involved.
// Usage: node scripts/prepare-legacy-lichess-cursor-fixture.mjs /path/to/ec2466c-checkout
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {SNAPSHOT,DAY,USERS,sourceRows,selectRows,ndjson} from '../test/fixtures/legacy-lichess-cursor-source.mjs';

assert.ok(process.argv[2],'Provide the installed pre-fix source checkout ec2466c.');
const {createCareerArchive}=await import(pathToFileURL(resolve(process.argv[2],'src/career-archive.mjs')).href);
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../test/fixtures');
const dir=mkdtempSync(join(tmpdir(),'oc-pre-fix-lichess-')),path=join(dir,'archive.sqlite');let a;
let clock=SNAPSHOT,blocked=false,mode='normal',calls=0;
const fetchImpl=async(url,opts)=>{
  const u=new URL(url),user=u.pathname.split('/').at(-1);assert.equal(u.origin,'https://lichess.org');
  assert.ok(u.searchParams.has('perfType'),'This must be the pre-correction transport');
  if((mode==='partial'&&++calls===2)||mode==='incremental'){
    blocked=true;return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(Error('synthetic paused response')),{once:true}));
  }
  return ndjson(selectRows(sourceRows(user),url));
};
const waitBlocked=async()=>{for(let i=0;i<1000&&!blocked;i++)await new Promise(r=>setTimeout(r,5));assert.ok(blocked);};
const jobs={};
try{
  a=createCareerArchive({path,fetchImpl,now:()=>clock});
  for(const user of USERS){
    mode=user==='fixturepartial'?'partial':'normal';calls=0;blocked=false;
    const t=a.start({platform:'lichess',username:user,permitted:true}).jobToken;jobs[user]={token:t};
    if(mode==='partial'){await waitBlocked();assert.equal(a.status(t).imported,100);a.cancel(t);}
    await a.waitForIdle();const state=a.status(t);
    assert.equal(state.status,mode==='partial'?'paused':'complete');
    jobs[user].before={status:state.status,imported:state.imported,providerRecordsSeen:state.providerRecordsSeen,selection:state.selection,
      snapshotAt:state.snapshotAt,lastCompletedAt:state.lastCompletedAt,oldest:state.progress.work.oldestScannedBoundaryAt};
  }
  clock+=2*DAY;mode='incremental';blocked=false;
  const t=jobs.fixtureincremental.token;a.refresh(t,{full:false});await waitBlocked();a.cancel(t);await a.waitForIdle();const state=a.status(t);
  assert.equal(state.status,'paused');assert.equal(state.selection,'incremental-refresh');
  jobs.fixtureincremental.before={status:state.status,imported:state.imported,providerRecordsSeen:state.providerRecordsSeen,selection:state.selection,
    snapshotAt:state.snapshotAt,lastCompletedAt:state.lastCompletedAt,oldest:state.progress.work.oldestScannedBoundaryAt};
  await a.close();a=null;
  const db=new DatabaseSync(path,{readOnly:true});assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  const persisted=db.prepare('SELECT player,cursor,scan_generation FROM career_archive_jobs ORDER BY player').all();db.close();
  for(const r of persisted){const c=JSON.parse(r.cursor);assert.equal(c.traversal,undefined);jobs[r.player].cursor=c;jobs[r.player].scanGeneration=r.scan_generation;}
  const bytes=readFileSync(path),zip=gzipSync(bytes,{level:9});
  writeFileSync(join(root,'legacy-lichess-cursor.synthetic.gz'),zip);
  writeFileSync(join(root,'legacy-lichess-cursor.json'),JSON.stringify({sourceCommit:'ec2466c',scope:'Synthetic actual pre-fix database; tokens only name test fixtures, not accounts or real data.',
    sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,gzipBytes:zip.length,generatedAt:clock,jobs},null,2)+'\n');
  console.log('Persisted synthetic legacy fixture',bytes.length,'bytes; gzip',zip.length,'bytes');
}finally{await a?.close();rmSync(dir,{recursive:true,force:true});}
