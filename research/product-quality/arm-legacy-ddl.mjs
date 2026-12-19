/* Synthetic SQLite DDL/rollback only; creates its own DB in a fresh 0700 directory. */
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {chmodSync,mkdtempSync,readdirSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
const load=async p=>(await import(pathToFileURL(join(p,'src/career-archive.mjs')))).createCareerArchive;
const stable=await load(process.argv[2]),candidate=await load(process.argv[3]);
const dir=mkdtempSync(join(tmpdir(),'oc-arm-ddl-')),path=join(dir,'legacy.sqlite'),backup=join(dir,'rollback.sqlite');
let clock=Date.UTC(2026,6,1);
const opts={path,now:()=>clock,fetchImpl:()=>assert.fail('Provider network forbidden')};
const bytes=()=>readdirSync(dir).reduce((sum,f)=>sum+statSync(join(dir,f)).size,0);
try{
 const first=stable(opts);
 const {jobToken}=first.startLocal({player:'fixture-owner',sourceKind:'pgn',permitted:true});
 first.appendPgn(jobToken,'[White "fixture-owner"]\n[Black "fixture-peer"]\n[Result "1-0"]\n\n1. e4 e5 1-0');
 first.finishLocal(jobToken);
 // Separate public grant with injected clock: exact TTL remains valid, +1ms expires.
 const pending=first.start({platform:'lichess',username:'fixture-expiry',permitted:true},{defer:true});
 // Use a synthetic paused public grant in DB below; no provider reaches the interceptor.
 await first.waitForIdle();await first.close();
 const raw=new DatabaseSync(path);
 try{
  const cols=raw.prepare('PRAGMA table_info(career_archive_games)').all().map(r=>r.name);
  assert(!cols.includes('opponent_key'));
  assert.equal(raw.prepare('SELECT count(*) n FROM career_archive_games').get().n,1);
  raw.exec('WITH RECURSIVE nn(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nn WHERE n<19999), seed AS (SELECT * FROM career_archive_games LIMIT 1) INSERT INTO career_archive_games ('+cols.join(',')+') SELECT '+cols.map(c=>c==='gkey'||c==='canonical'?"'fixture-'||nn.n":"seed."+c).join(',')+' FROM nn CROSS JOIN seed');
  raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  raw.prepare('VACUUM INTO ?').run(backup);
  chmodSync(backup,0o600);
 }finally{raw.close();}
 const before=bytes(),t=performance.now(), next=candidate(opts),ddlMs=performance.now()-t;
 let peak=bytes();
 try{
  const p=next.opponents(jobToken,{query:'fixture-peer'});
  assert.deepEqual([p.identityStatus,p.coverage.backfilledThisCall,p.coverage.pendingGames],['partial',512,19488]);
  peak=Math.max(peak,bytes());
 }finally{await next.close();}
 const reopened=candidate(opts);
 try{
  const p=reopened.opponents(jobToken,{query:'fixture-peer'});
  assert.equal(p.coverage.pendingGames,18976);
  peak=Math.max(peak,bytes());
  clock+=7*86400000;
  assert.doesNotThrow(()=>reopened.status(pending.jobToken));
  clock++;
  assert.throws(()=>reopened.status(pending.jobToken),/expired or unavailable/);
 }finally{await reopened.close();}
 const rollback=stable({...opts,path:backup});
 try{
  assert.equal(rollback.status(jobToken).imported,20000);
  const check=new DatabaseSync(backup,{readOnly:true});
  try{assert.equal(check.prepare('PRAGMA quick_check').get().quick_check,'ok');}finally{check.close();}
 }finally{await rollback.close();}
 assert(ddlMs<=15000 && peak-before<=128*1024*1024);
 console.log(JSON.stringify({syntheticGames:20000,ddlMs,observedExtraBytes:peak-before,stableBackupBytes:before,rollback:'verified',ttlBoundary:'verified'}));
}finally{rmSync(dir,{recursive:true,force:true});}
