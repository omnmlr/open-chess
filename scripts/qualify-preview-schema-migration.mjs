import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {DatabaseSync,backup} from 'node:sqlite';
import {chmodSync,copyFileSync,existsSync,mkdtempSync,readFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';

const OLD='3b80cffe0b07e04b50e60dfa27c5a42fd751dec0';
const NEW='c4d107f45e40090ae13d118c42b79d59d1bef3f5';
assert.equal(process.argv.length,4,'Supply only two pinned code checkouts, never a production database path.');
function checkout(path,sha){
  const root=realpathSync(resolve(path)), git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
  assert.equal(git('rev-parse','HEAD'),sha);
  assert.equal(git('status','--porcelain','--untracked-files=no'),'','Tracked source must be clean.');
  return root;
}
const oldRoot=checkout(process.argv[2],OLD),newRoot=checkout(process.argv[3],NEW);
assert.notEqual(oldRoot,newRoot);
const load=(root,name)=>import(pathToFileURL(join(root,'src',name)).href);
let externalCalls=0;globalThis.fetch=async()=>{externalCalls++;throw Error('No network in migration fixture');};
const O=await load(oldRoot,'career-archive.mjs'),N=await load(newRoot,'career-archive.mjs');
const OL=await load(oldRoot,'consumer-learning.mjs'),NL=await load(newRoot,'consumer-learning.mjs');
const now=Date.UTC(2026,11,18,10,0,0),gameTime=Date.UTC(2026,11,17,10,0,0);
const secret=randomBytes(48),dir=mkdtempSync(join(tmpdir(),'openchess-migrate-fixture-'));
chmodSync(dir,0o700);
const pgn='[Event "Synthetic migration fixture"]\n[Date "2026.12.17"]\n[White "fixtureplayer"]\n[Black "fixtureopponent"]\n[WhiteElo "1100"]\n[BlackElo "1150"]\n[TimeControl "300+0"]\n[Result "0-1"]\n\n1. f3 {[%clk 0:04:58]} e5 {[%clk 0:04:58]} 2. g4 {[%clk 0:04:57]} Qh4# 0-1';
const lrow={id:'FiXt0001',createdAt:gameTime,variant:'standard',status:'mate',speed:'blitz',rated:false,pgn};
const crow={rules:'chess',end_time:gameTime/1000,url:'https://www.chess.com/game/live/100000001',time_class:'blitz',rated:false,pgn};
let fixtureCalls=0,blockedCalls=0;
function reply(value,type){return new Response(value,{headers:{'content-type':type}});}
async function fixtureFetch(input){
  fixtureCalls++;
  const u=new URL(input);
  if(u.origin==='https://lichess.org'&&u.pathname==='/api/games/user/fixtureplayer')
    return reply(JSON.stringify(lrow)+'\n','application/x-ndjson');
  if(u.href==='https://api.chess.com/pub/player/fixtureplayer/games/archives')
    return reply(JSON.stringify({archives:['https://api.chess.com/pub/player/fixtureplayer/games/2026/12']}),'application/json');
  if(u.href==='https://api.chess.com/pub/player/fixtureplayer/games/2026/12')
    return reply(JSON.stringify({games:[crow]}),'application/json');
  throw Error('Unexpected provider fixture URL');
}
const blocked=async()=>{blockedCalls++;throw Error('No provider requests during qualification');};
const opts=(path,fetchImpl=blocked)=>({path,fetchImpl,now:()=>now,maxBytes:8*1024*1024,maxJobs:8,ttlMs:7*86400000});
const paths=Object.fromEntries(['baseline','backup','candidate','rollback','mixed'].map(k=>[k,join(dir,k+'.sqlite')]));
const hash=x=>createHash('sha256').update(x).digest('hex');
const counts=(d,t)=>d.prepare('SELECT count(*) n FROM '+t).get().n;
const baseFields='job,gkey,ply,engine,nodes,phase,final,cp_loss,expected_loss,mate_opportunity,mate_handled';
const tableEngine='career_archive_engine_positions',tableCheckpoint='career_archive_engine_checkpoints';
const cols=(d,t)=>d.prepare('PRAGMA table_info('+t+')').all().map(x=>x.name);
function inspect(path){
  const d=new DatabaseSync(path,{readOnly:true});
  try{
    assert.equal(d.prepare('PRAGMA quick_check').get().quick_check,'ok');
    assert.deepEqual(d.prepare('PRAGMA foreign_key_check').all(),[]);
    const jobs=d.prepare('SELECT id,platform,status,cursor,snapshot_at,scan_generation FROM career_archive_jobs ORDER BY platform').all();
    const gameRows=d.prepare('SELECT job,gkey,digest,seen_generation FROM career_archive_games ORDER BY job,gkey').all();
    const oldRows=d.prepare('SELECT '+baseFields+' FROM '+tableEngine+' ORDER BY job,gkey,ply').all();
    const checkRows=d.prepare('SELECT job,cohort,snapshot,cursor,done,pages FROM '+tableCheckpoint+' ORDER BY job,cohort').all();
    const engineColumns=cols(d,tableEngine),checkpointColumns=cols(d,tableCheckpoint);
    return {jobs,gameRows,oldRows,checkRows,engineColumns,checkpointColumns,counts:{
      jobs:jobs.length,games:gameRows.length,clocks:counts(d,'career_archive_clocks'),months:counts(d,'career_archive_months'),
      engine:oldRows.length,checkpoints:checkRows.length},
      legacy:engineColumns.includes('evidence_version')?d.prepare('SELECT evidence_version,best_cp,best_mate,best_expected,played_cp,played_mate,played_expected,best_uci,motifs_json,immediate_defense_failure,exchange_plies,exchange_material_cp,exchange_truncated,reply_motifs_json FROM '+tableEngine+' ORDER BY job,gkey,ply').all():null};
  } finally {d.close();}
}
const rowFor=(state,token)=>state.gameRows.find(g=>g.job===hash(token));
const jobFor=(state,token)=>state.jobs.find(g=>g.id===hash(token));
function sample(key,extended=false){
  return {cursor:null,nextCursor:null,engine:'Synthetic migration fixture, not a Stockfish result',nodes:1000,advance:true,
    rows:[{key,ply:1,phase:'opening',final:false,cpLoss:120,expectedLoss:.08,mateOpportunity:false,mateHandled:false,
      ...(extended?{evidenceVersion:3,bestCp:40,bestExpected:.56,playedCp:-80,playedExpected:.48,bestUci:'e2e4',motifCandidates:[]}: {})}],
    ...(extended?{scan:{scannedGames:1,matchingGames:1,matchingDecisionPositions:1,sampledDecisionPositions:1}}:{})};
}
async function withArchive(mod,path,fn,fetchImpl=blocked){
  const a=mod.createCareerArchive(opts(path,fetchImpl));try{return await fn(a);}finally{await a.close();}
}

try{
  const tokens=await withArchive(O,paths.baseline,async a=>{
    const l=a.start({platform:'lichess',username:'fixtureplayer',permitted:true}).jobToken;
    await a.waitForIdle(); assert.equal(a.status(l).status,'complete');assert.equal(a.status(l).imported,1);
    const c=a.start({platform:'chess.com',username:'fixtureplayer',permitted:true}).jobToken;
    await a.waitForIdle(); assert.equal(a.status(c).status,'complete');assert.equal(a.status(c).imported,1);
    const p=a.startLocal({player:'fixtureplayer',permitted:true}).jobToken;
    a.appendPgn(p,pgn); a.finishLocal(p);assert.equal(a.status(p).imported,1);
    return {l,c,p};
  },fixtureFetch);
  assert.equal(fixtureCalls,3);
  const seeded=inspect(paths.baseline);
  assert.equal(seeded.counts.jobs,3);assert.equal(seeded.counts.games,3);
  assert.equal(seeded.counts.months,1);assert.ok(seeded.counts.clocks>0);
  assert.equal(seeded.engineColumns.length,11);assert.equal(seeded.checkpointColumns.length,6);
  assert.ok(Object.values(tokens).every(t=>rowFor(seeded,t)));
  await withArchive(O,paths.baseline,async a=>{
    for(const t of [tokens.l,tokens.c])a.recordEnginePage(t,{page:sample(rowFor(seeded,t).gkey)});
  });
  const before=inspect(paths.baseline);
  assert.equal(before.counts.engine,2);assert.equal(before.counts.checkpoints,2);
  assert.equal(jobFor(before,tokens.l).status,'complete');
  assert.equal(JSON.parse(jobFor(before,tokens.l).cursor).traversal,undefined);
  assert.ok(!existsSync(paths.baseline+'-journal'),'Baseline must be quiescent before backup.');
  const beforeFileHash=hash(readFileSync(paths.baseline));
  const src=new DatabaseSync(paths.baseline,{readOnly:true});
  try{await backup(src,paths.backup);}finally{src.close();}
  chmodSync(paths.backup,0o600);
  assert.deepEqual(inspect(paths.backup),before,'Backup aggregate/logical identity mismatch');
  const backupFileHash=hash(readFileSync(paths.backup));
  for(const name of ['candidate','rollback']){
    copyFileSync(paths.backup,paths[name]);chmodSync(paths[name],0o600);
    assert.equal(hash(readFileSync(paths[name])),backupFileHash);
  }
  // Issue exact v1 token with baseline code and an ephemeral synthetic key.
  const oldLearning=OL.createConsumerLearning({secret,now:()=>now});
  const newLearning=NL.createConsumerLearning({secret,now:()=>now});
  const first=oldLearning.start({mode:'beginner',minutes:15});
  const oldSkip=oldLearning.act({session:first.session,action:'skip'});
  const oldResume=oldLearning.act({session:oldSkip.session,action:'resume'});
  const newResume=newLearning.act({session:oldSkip.session,action:'resume'});
  assert.equal(newResume.exerciseId,oldResume.exerciseId);
  assert.equal(newResume.progress.completed,oldResume.progress.completed);
  // The candidate deliberately adds assessmentAvailability and other evidence metadata.\n  // User progress and observed counters, not entire evolving output schema, must survive.\n  for(const k of ['independentFirstAttempts','independentFirstCorrect','assessmentFirstAttempts','assessmentFirstCorrect','practiceFirstAttempts','practiceFirstCorrect','guidedCompletions','assistedCompletions','familiarCompletions','skipped','delayedRecallSuccesses'])\n    assert.equal(newResume.evidence[k],oldResume.evidence[k],k+' must survive the old continuation');
  const next=newLearning.act({session:newResume.session,action:'next'});
  assert.notEqual(next.exerciseId,newResume.exerciseId);
  const nextResumed=newLearning.act({session:next.session,action:'resume'});
  assert.equal(nextResumed.exerciseId,next.exerciseId);
  await withArchive(N,paths.candidate,async a=>{
    const l=a.status(tokens.l),c=a.status(tokens.c),p=a.status(tokens.p);
    assert.equal(l.status,'paused');assert.equal(l.complete,false);assert.equal(l.imported,1);
    assert.equal(c.status,'complete');assert.equal(c.imported,1);
    assert.equal(p.status,'complete');assert.equal(p.imported,1);
    assert.ok(a.page(tokens.l,{limit:1}).entries.length===1);
  });
  const migrated=inspect(paths.candidate);
  assert.equal(migrated.engineColumns.length,25);assert.equal(migrated.checkpointColumns.length,10);
  assert.deepEqual(migrated.gameRows,before.gameRows);
  assert.deepEqual(migrated.oldRows,before.oldRows);
  assert.equal(migrated.counts.jobs,3);assert.equal(migrated.counts.clocks,before.counts.clocks);
  assert.equal(migrated.counts.months,before.counts.months);
  assert.equal(migrated.counts.checkpoints,1);
  assert.deepEqual(migrated.checkRows,before.checkRows.filter(x=>x.job!==hash(tokens.l)));
  const ol=jobFor(before,tokens.l),nl=jobFor(migrated,tokens.l),cur=JSON.parse(nl.cursor);
  assert.equal(nl.snapshot_at,ol.snapshot_at);assert.equal(nl.scan_generation,ol.scan_generation+1);
  assert.equal(cur.traversal,'creation-unfiltered-v1');assert.equal(cur.cutoffAt,ol.snapshot_at);
  assert.equal(cur.upper,ol.snapshot_at);assert.equal(cur.verifiedUpper,ol.snapshot_at);
  assert.equal(cur.lower,0);assert.equal(cur.terminal,false);
  assert.equal(cur.reconciliationOf,'unversioned-or-unverified');
  assert.deepEqual(jobFor(migrated,tokens.c),jobFor(before,tokens.c));
  assert.ok(migrated.legacy.every(r=>r.evidence_version===1&&Object.entries(r).every(([k,v])=>k==='evidence_version'||v===null)));
  // Before candidate writes, prove mixed deployment breaks only on a disposable copy.
  copyFileSync(paths.candidate,paths.mixed);chmodSync(paths.mixed,0o600);
  await withArchive(O,paths.mixed,async a=>{
    assert.equal(a.status(tokens.p).imported,1);
    assert.throws(()=>a.recordEnginePage(tokens.p,{page:sample(rowFor(before,tokens.p).gkey)}),
      /columns|values/i,'Expected positional SQL mismatch, not an unrelated failure');
  });
  assert.equal(inspect(paths.mixed).counts.engine,2);
  // Candidate writable, including new evidence and checkpoint coverage.
  await withArchive(N,paths.candidate,async a=>{
    a.recordEnginePage(tokens.p,{page:sample(rowFor(before,tokens.p).gkey,true)});
    assert.equal(a.engineProgress(tokens.p).finishedPageScan,true);
  });
  const after=inspect(paths.candidate);
  assert.equal(after.counts.engine,3);assert.equal(after.counts.checkpoints,2);
  assert.deepEqual(after.gameRows,before.gameRows);
  assert.ok(after.legacy.some(r=>r.evidence_version===3&&r.best_cp===40&&r.played_cp===-80));
  // Restore old code against exact unmodified backup copy and prove new writes.
  await withArchive(O,paths.rollback,async a=>{
    assert.equal(a.status(tokens.l).status,'complete');
    a.recordEnginePage(tokens.p,{page:sample(rowFor(before,tokens.p).gkey)});
    assert.equal(a.engineProgress(tokens.p).finishedPageScan,true);
  });
  const rolled=inspect(paths.rollback);
  assert.equal(rolled.engineColumns.length,11);assert.equal(rolled.checkpointColumns.length,6);
  assert.equal(rolled.counts.engine,3);assert.equal(rolled.counts.checkpoints,3);
  assert.deepEqual(rolled.gameRows,before.gameRows);
  assert.equal(hash(readFileSync(paths.baseline)),beforeFileHash);
  assert.equal(hash(readFileSync(paths.backup)),backupFileHash);
  assert.equal(blockedCalls,0);assert.equal(externalCalls,0);
  console.log(JSON.stringify({status:'passed',old:OLD,candidate:NEW,syntheticFixture:true,
    baseline:before.counts,migrated:migrated.counts,candidateAfterWrite:after.counts,oldRollbackAfterWrite:rolled.counts,
    schema:{engine:[11,25],checkpoints:[6,10]},legacyLichess:'paused with games retained; stale checkpoint removed',
    oldToken:'resumed and advanced by candidate',mixedWrite:'expected SQL column mismatch on disposable copy',
    rollback:'old code writes to exact backup copy; original and saved backup unchanged',
    injectedProviderCalls:fixtureCalls,unexpectedProviderCalls:0,externalCalls:0,sqlite:'quick_check and foreign_key_check passed for audited copies'},null,2));
}finally{secret.fill(0);rmSync(dir,{recursive:true,force:true});}
