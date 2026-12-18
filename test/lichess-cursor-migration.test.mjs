import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import {createCareerArchive} from '../src/career-archive.mjs';
import {SNAPSHOT,DAY,USERS,sourceGame,sourceRows,selectRows,ndjson} from './fixtures/legacy-lichess-cursor-source.mjs';

const receipt=JSON.parse(readFileSync(new URL('./fixtures/legacy-lichess-cursor.json',import.meta.url),'utf8'));
const hash=x=>createHash('sha256').update(x).digest('hex');
const dbFixture=()=>{const bytes=gunzipSync(readFileSync(new URL('./fixtures/legacy-lichess-cursor.synthetic.gz',import.meta.url)));assert.equal(hash(bytes),receipt.sha256);return bytes;};
const tok=user=>receipt.jobs[user].token;
const ids=rows=>new Set(rows.map(r=>r.id));
function readIds(archive,token){
  let cursor=null;const found=new Set();do{const page=archive.page(token,{limit:17,cursor});
    for(const game of page.entries){assert.ok(!found.has(game.sourceId));found.add(game.sourceId);}cursor=page.nextCursor;}while(cursor);
  return found;
}
const assertCurrent=state=>assert.equal(state.historyTraversal.method,'creation-unfiltered-v1');
const waitBlocked=async blocked=>{for(let i=0;i<1000&&!blocked();i++)await new Promise(r=>setTimeout(r,5));assert.ok(blocked());};

test('actual pre-fix partial, complete and incremental archives preserve data but require full unfiltered reconciliation',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-legacy-lichess-migration-')),path=join(dir,'archive.sqlite');t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(path,dbFixture(),{mode:0o600});
  let archive,clock=receipt.generatedAt,interrupt=true,blocked=false,partialCalls=0,additional=false;
  const calls=[],fetchImpl=async(url,opts)=>{
    const u=new URL(url),user=u.pathname.split('/').at(-1),q=u.searchParams;assert.ok(USERS.includes(user));assert.equal(q.has('perfType'),false);
    calls.push({user,until:Number(q.get('until')),since:q.get('since'),max:Number(q.get('max'))});
    if(user==='fixturepartial'&&++partialCalls===2&&interrupt){blocked=true;return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(Error('fixture pause')),{once:true}));}
    return ndjson(selectRows(sourceRows(user,{corrected:true,additional:user==='fixturecomplete'&&additional}),url));
  };
  try{
    archive=createCareerArchive({path,fetchImpl,now:()=>clock});assert.equal(calls.length,0,'migration itself must not contact the provider');
    for(const user of USERS){
      const old=receipt.jobs[user].before,state=archive.status(tok(user));
      assert.equal(state.status,'paused',user);assert.equal(state.complete,false,user);assertCurrent(state);
      assert.equal(state.imported,old.imported,user);assert.equal(state.providerRecordsSeen,old.providerRecordsSeen,user);
      assert.equal(state.lastCompletedAt,old.lastCompletedAt,user);assert.equal(state.snapshotAt,old.snapshotAt,user);
      assert.equal(state.selection,'full-public-scan',user);assert.equal(state.progress.work.lowerBoundAt,0,user);
      assert.equal(state.progress.work.oldestScannedBoundaryAt,old.snapshotAt,user);
      assert.equal(state.historyTraversal.terminalPageCommitted,false,user);assert.equal(state.historyTraversal.pendingReconciliation,true,user);
      assert.equal(state.historyTraversal.confirmedGamesThisScan,0,user);assert.match(state.summary,/Full unfiltered recheck required/);
      const report=archive.report(tok(user));assert.equal(report.overall.games,old.imported,user);assert.equal(report.archiveCoverage.complete,false,user);
    }
    // The genuine old filtered DB contains game 111, lacks newer 112.
    const partial=tok('fixturepartial'),preserved=readIds(archive,partial);
    assert.equal(preserved.size,100);assert.ok(preserved.has(sourceGame('fixturepartial',111).id));assert.ok(!preserved.has(sourceGame('fixturepartial',112).id));
    archive.resume(partial);await waitBlocked(()=>blocked);
    let state=archive.status(partial);assert.equal(calls[0].until,SNAPSHOT+1);assert.equal(calls[0].since,null);
    assert.equal(state.complete,false);assert.equal(state.historyTraversal.confirmedGamesThisScan,100);
    assert.equal(state.imported,101);assert.ok(readIds(archive,partial).has(sourceGame('fixturepartial',111).id),'old row must not be pruned before a successful full rescan');
    archive.cancel(partial);await archive.waitForIdle();await archive.close();archive=null;
    const interrupted=calls.at(-1);interrupt=false;
    archive=createCareerArchive({path,fetchImpl,now:()=>clock});state=archive.status(partial);
    assert.equal(state.historyTraversal.confirmedGamesThisScan,100);assert.equal(state.imported,101);assert.equal(state.complete,false);
    archive.resume(partial);await archive.waitForIdle();state=archive.status(partial);
    assert.deepEqual(calls[2],interrupted,'versioned interrupted reconciliation must reuse committed cursor, not reset again');
    assert.equal(state.complete,true);assert.equal(state.status,'complete');assert.equal(state.historyTraversal.terminalPageCommitted,true);
    assert.equal(state.historyTraversal.pendingReconciliation,false);assert.deepEqual(readIds(archive,partial),ids(sourceRows('fixturepartial',{corrected:true})));
    assert.equal(state.imported,111);assert.equal(state.historyTraversal.confirmedGamesThisScan,111);
    // A previous complete cache was readable while unverified, then obtains
    // exactly the corrected set under its original snapshot. It can later
    // refresh normally to a new cutoff without replaying all older games.
    const completed=tok('fixturecomplete');archive.resume(completed);await archive.waitForIdle();state=archive.status(completed);
    assert.equal(state.complete,true);assert.deepEqual(readIds(archive,completed),ids(sourceRows('fixturecomplete',{corrected:true})));
    assert.equal(state.snapshotAt,SNAPSHOT);assertCurrent(state);
    clock+=DAY;additional=true;archive.refresh(completed,{full:false});await archive.waitForIdle();state=archive.status(completed);
    assert.equal(state.complete,true);assert.equal(state.selection,'incremental-refresh');assert.equal(state.snapshotAt,clock);
    assert.equal(state.historyTraversal.cutoffAt,clock);assert.equal(state.historyTraversal.terminalPageCommitted,true);
    assert.equal(state.historyTraversal.pendingReconciliation,undefined);assert.equal(Number(calls.at(-1).since),SNAPSHOT-7*DAY-1);
    assert.deepEqual(readIds(archive,completed),ids(sourceRows('fixturecomplete',{corrected:true,additional:true})));
    // An old *in-progress incremental* scan is also unverified. Merely
    // finishing its narrow window would not resolve the old full archive.
    const incremental=tok('fixtureincremental');archive.resume(incremental);await archive.waitForIdle();state=archive.status(incremental);
    assert.equal(state.complete,true);assert.equal(state.selection,'full-public-scan');assert.equal(state.snapshotAt,receipt.generatedAt);
    assert.equal(calls.at(-1).until,receipt.generatedAt+1);assert.equal(calls.at(-1).since,null);
    assert.deepEqual(readIds(archive,incremental),ids(sourceRows('fixtureincremental',{corrected:true})));
    // Reopening fully qualified jobs does not manufacture another rescan.
    await archive.close();archive=null;const before=calls.length;
    archive=createCareerArchive({path,fetchImpl,now:()=>clock});for(const u of USERS)assert.equal(archive.status(tok(u)).complete,true,u);
    assert.equal(calls.length,before);
  }finally{await archive?.close();}
});

test('unfiltered versioned same-timestamp expansion traverses rejected records, retries identical 200-row checkpoint, and fails closed at saturation',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-lichess-mixed-tie-')),path=join(dir,'archive.sqlite');t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const user='fixturepartial',T=SNAPSHOT-10000,game=(n,at=T)=>sourceGame(user,n,at),newer=Array.from({length:8},(_,i)=>game(i+1,T+100+i)),
    tied=Array.from({length:140},(_,i)=>game(i+9)),older=Array.from({length:16},(_,i)=>game(i+149,T-100-i));
  for(const x of tied.slice(0,120))x.variant='chess960';
  tied[120].status='started';tied[121].speed='unsupported';tied[122].pgn='invalid PGN';
  const rows=[...newer,...tied,...older],calls=[];let a,fail=true;
  const fetchImpl=async url=>{const q=new URL(url).searchParams;assert.equal(q.has('perfType'),false);calls.push([Number(q.get('until')),Number(q.get('max'))]);const chosen=selectRows(rows,url);
    if(calls.length===3&&fail){assert.equal(q.get('max'),'200');let first=true;return new Response(new ReadableStream({pull(c){if(first){first=false;c.enqueue(new TextEncoder().encode(JSON.stringify(chosen[0])+'\n'));}else c.error(Error('interrupted raw response'));}}),{headers:{'content-type':'application/x-ndjson'}});}
    return ndjson(chosen);};
  try{
    a=createCareerArchive({path,fetchImpl,now:()=>SNAPSHOT});const token=a.start({platform:'lichess',username:user,permitted:true}).jobToken;await a.waitForIdle();let s=a.status(token);
    assert.equal(s.status,'failed');assert.equal(s.imported,8);assert.equal(s.complete,false);assert.equal(s.providerRecordsSeen,200);assert.equal(s.rejectedObservations,192);
    assert.equal(s.progress.work.oldestScannedBoundaryAt,T);assertCurrent(s);
    await a.close();a=null;fail=false;a=createCareerArchive({path,fetchImpl,now:()=>SNAPSHOT});a.resume(token);await a.waitForIdle();s=a.status(token);
    assert.deepEqual(calls,[[SNAPSHOT+1,100],[T+1,100],[T+1,200],[T+1,200]]);
    assert.equal(s.complete,true);assert.equal(s.imported,41);assert.equal(s.providerRecordsSeen,356);assert.equal(s.rejectedObservations,315);assert.equal(s.duplicateObservations,0);
    assert.deepEqual(readIds(a,token),ids([...newer,...tied.slice(123),...older]));
    await a.close();a=null;
    const saturated=Array.from({length:210},(_,i)=>({...game(i+1),variant:'chess960'}));saturated.push(game(211,T-1));
    a=createCareerArchive({fetchImpl:async url=>ndjson(selectRows(saturated,url)),now:()=>SNAPSHOT});
    const stuck=a.start({platform:'lichess',username:user,permitted:true}).jobToken;await a.waitForIdle();s=a.status(stuck);
    assert.equal(s.status,'failed');assert.equal(s.complete,false);assert.equal(s.imported,0);assert.equal(s.providerRecordsSeen,400);assert.equal(s.rejectedObservations,400);assert.match(s.summary,/timestamp exceeded/);
  }finally{await a?.close();}
});

test('terminal marker survives restart without network and stale rollback-like cursor advancement cannot qualify a prefix',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-lichess-cursor-markers-')),path=join(dir,'archive.sqlite');t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const user='fixturecomplete';let a,calls=0;const fetchImpl=async url=>{calls++;return ndjson(selectRows(sourceRows(user,{corrected:true}),url));};
  const update=fn=>{const db=new DatabaseSync(path);try{const r=db.prepare('SELECT id,cursor FROM career_archive_jobs').get();fn(db,r,JSON.parse(r.cursor));}finally{db.close();}};
  try{
    a=createCareerArchive({path,fetchImpl,now:()=>SNAPSHOT});const token=a.start({platform:'lichess',username:user,permitted:true}).jobToken;await a.waitForIdle();assert.equal(a.status(token).complete,true);
    await a.close();a=null;
    // Represent a process stop between the final verified page transaction
    // and the completion transaction. A terminal marker has already been
    // created by the actual runtime, not fabricated as a provider receipt.
    update((db,r)=>db.prepare("UPDATE career_archive_jobs SET status='running' WHERE id=?").run(r.id));
    a=createCareerArchive({path,fetchImpl,now:()=>SNAPSHOT});let s=a.status(token);assert.equal(s.complete,false);assert.equal(s.historyTraversal.terminalPageCommitted,true);
    a.resume(token);await a.waitForIdle();assert.equal(a.status(token).complete,true);assert.equal(calls,1);
    await a.close();a=null;
    // A rollback binary wrote its old upper field without the corresponding
    // proof checkpoint. Reopening must not interpret its stale method label
    // as a new verified full traversal.
    update((db,r,c)=>db.prepare("UPDATE career_archive_jobs SET cursor=?,status='complete' WHERE id=?").run(JSON.stringify({...c,upper:c.upper-100}),r.id));
    a=createCareerArchive({path,fetchImpl,now:()=>SNAPSHOT});s=a.status(token);
    assert.equal(s.status,'paused');assert.equal(s.complete,false);assert.equal(s.historyTraversal.pendingReconciliation,true);
    assert.equal(s.imported,15);assert.equal(s.historyTraversal.confirmedGamesThisScan,0);assert.equal(calls,1);
  }finally{await a?.close();}
});
