import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const stockfish=process.env.OPENCHESS_TEST_STOCKFISH??'/usr/games/stockfish';
const fixture=readFileSync(new URL('../examples/qualification/synthetic-career-timing.pgn',import.meta.url),'utf8');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const within=async(fn,predicate,limit=30_000)=>{const end=Date.now()+limit;do{const value=await fn();if(predicate(value))return value;await wait(1100);}while(Date.now()<end);throw Error('Timed out awaiting real career analysis status');};
const deferred=()=>{let resolve;return {promise:new Promise(r=>{resolve=r;}),resolve};};
async function awaitGate(promise,ms){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Controlled helper gate did not execute')),ms);})]);}finally{clearTimeout(timer);}}
const listen=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});
const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});
const blocked=()=>{throw Error('External provider disabled in authored career qualification.');};
const epoch=1780000000000;
test('actual native career background pages, fair admission, pause/resume/atomic boundary and durable restart', {skip:!existsSync(stockfish),timeout:110_000},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'oc-bkg-career-')),dbPath=join(dir,'history.sqlite');let archive,helper,service,client,jobToken;
 const focus={phase:'opening',clockBand:'below',clockThresholdSeconds:60};
 let gateClock=1000,recorded=[],holdEvidence,holdCommit;const pendingGates=[];
 const privateCall=async(action,args)=>{
  const response=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});
  return {status:response.status,body:await response.json()};
 };
 async function open(seed){
  archive=createCareerArchive({path:dbPath,now:()=>epoch,fetchImpl:blocked});
  if(seed){jobToken=archive.startLocal({player:'Sample Learner',permitted:true}).jobToken;archive.appendPgn(jobToken,fixture);archive.finishLocal(jobToken);}
  helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:blocked,buildCareerReport:blocked,allowEngineEvidence:true});
  const invoke=action=>async(args,ctx)=>{
   const r=await privateCall(action,args);if(r.status!==200)throw Error('Private helper rejected '+action);
   if(action==='recordEnginePage'){recorded.push(structuredClone(args));if(holdCommit){const h=holdCommit;holdCommit=null;h.seen.resolve();await h.release.promise;}}
   if(action==='evidence'&&holdEvidence){const h=holdEvidence;holdEvidence=null;h.seen.resolve();await h.release.promise;}
   ctx?.signal?.throwIfAborted();return r.body;
  };
  const jobs={start:blocked,status:blocked,cancel:blocked,archiveStart:blocked,archiveStatus:blocked,archiveResume:blocked,archiveRefresh:blocked,archiveCancel:blocked,archiveDelete:blocked,
   archiveEvidence:invoke('evidence'),archiveReport:invoke('report'),archiveEngineProgress:invoke('engineProgress'),archiveRecordEnginePage:invoke('recordEnginePage')};
  service=createConsumerHttp({enginePath:stockfish,reviewNodes:4_000,reviewsPerMinute:4,now:()=>gateClock,extension:createOvernightConsumerExtension({publicHistoryJobs:jobs,publicHistoryEngine:true})});
  await listen(helper);await listen(service);client=new Client({name:'native bounded career QA',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+service.address().port+'/mcp')));
 }
 async function shutdown(){
  if(client)await client.close();client=null;
  if(service?.listening)await close(service);service=null;
  if(helper?.listening)await close(helper);else if(archive)await archive.close();helper=null;archive=null;
 }
 const call=(name,args)=>client.callTool({name,arguments:args});
 const data=async(name,args)=>{const r=await call(name,args);assert.ok(!r.isError,r.content?.[0]?.text);return r.structuredContent;};
 const get=k=>data('get_full_history_analysis_status',{careerAnalysisJobToken:k});
 const control=(k,action)=>data('control_full_history_analysis',{careerAnalysisJobToken:k,action});
 const launch=(maxPages,maxGames)=>data('start_full_history_analysis',{jobToken,positionFocus:focus,permitted:true,maxPages,maxGames});
 try{
  try{await open(true);}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback not available');return;}throw e;}
  const tools=(await client.listTools()).tools;for(const name of ['start_full_history_analysis','get_full_history_analysis_status','control_full_history_analysis'])assert.equal(tools.find(x=>x.name===name)._meta?.ui,undefined);
  const first=await launch(5,20);assert.equal(first.status,'queued');const k=first.careerAnalysisJobToken;
  // Exactly one explicit start, no manual page calls; three native pages
  // commit automatically before the fourth admission can consume the reserve.
  const waiting=await within(()=>get(k),x=>x.status==='waiting-engine'&&x.progress.completedPages===3);
  assert.equal(waiting.progress.completedScannedGames,12);assert.equal(recorded.length,3);assert.equal(waiting.budget.attemptedPages,3);assert.equal(waiting.progress.selectedGames,20);
  assert.ok(waiting.progress.uniqueMeasuredDecisions>0);assert.equal(waiting.progressCurrent,true);
  // Fixed admission clock: 4/minute permits three automatic pages and retains
  // the last review token for a real interactive native request.
  const foreground=await call('analyze_offline_position',{fen:'7k/8/8/8/8/8/8/KR6 w - - 0 1',permitted:true});assert.ok(!foreground.isError,foreground.content?.[0]?.text);
  const duplicate=await launch(1,4);assert.equal(duplicate.status,'unavailable');
  assert.equal((await control(k,'pause')).status,'paused');
  gateClock+=15_000;
  const manual=await data('analyze_full_history_positions',{jobToken,positionFocus:focus});assert.equal(manual.status,'unavailable');assert.match(manual.summary,/active or paused/);assert.equal(recorded.length,3);
  // Resume, then pause while a real private evidence response is deliberately
  // held before search/commit dispatch. No extra measured page is committed.
  const h={seen:deferred(),release:deferred()};pendingGates.push(h);holdEvidence=h;gateClock+=30_000;assert.equal((await control(k,'resume')).status,'queued');
  await awaitGate(h.seen.promise,15_000);
  assert.equal((await control(k,'pause')).status,'pausing');h.release.resolve();
  const paused=await within(()=>get(k),x=>x.status==='paused');assert.equal(paused.progress.completedPages,3);assert.equal(recorded.length,3);assert.equal(paused.budget.attemptedPages,4);assert.equal(paused.budget.gameSlotsReserved,16);assert.equal(paused.canResume,true);
  // The final attempt in this explicit allowance advances a fourth page.
  gateClock+=15_000;assert.equal((await control(k,'resume')).status,'queued');
  const partial=await within(()=>get(k),x=>x.status==='partial');assert.equal(partial.progress.completedPages,4);assert.equal(partial.progress.completedScannedGames,16);assert.equal(partial.budget.attemptedPages,5);assert.equal(partial.budget.gameSlotsReserved,20);
  assert.equal(recorded.length,4);
  // A duplicate old first-page write is rejected by the existing cursor CAS.
  const prior=recorded[0],duplicateWrite=await privateCall('recordEnginePage',prior);assert.equal(duplicateWrite.status,400);
  const saved=archive.engineProgress(jobToken,{},focus);assert.equal(saved.completedPages,4);
  await shutdown();
  // Verify the actual SQLite checkpoint from a different OS process, with
  // the test capability passed via stdin and no raw records printed.
  const child=spawnSync(process.execPath,['--input-type=module','-e',`import {readFileSync} from 'node:fs';import {createCareerArchive} from './src/career-archive.mjs';const [path,token,focus]=JSON.parse(readFileSync(0,'utf8'));const a=createCareerArchive({path,now:()=>${epoch},fetchImpl:()=>{throw Error('blocked')}});try{console.log(JSON.stringify(a.engineProgress(token,{},focus)));}finally{await a.close();}`],
   {cwd:new URL('..',import.meta.url),input:JSON.stringify([dbPath,jobToken,focus]),encoding:'utf8',timeout:10_000});
  assert.equal(child.status,0,child.stderr);const restored=JSON.parse(child.stdout);
  assert.equal(restored.completedPages,saved.completedPages);assert.deepEqual(restored.nextCursor,saved.nextCursor);assert.equal(restored.archiveRevision,saved.archiveRevision);assert.equal(restored.uniqueMeasuredDecisions,saved.uniqueMeasuredDecisions);
  // New history/consumer services have no temporary job token, yet a fresh
  // explicit start continues the exact fifth checkpoint.
  gateClock=1000;await open(false);assert.equal((await get(k)).status,'unavailable');
  const commit={seen:deferred(),release:deferred()};pendingGates.push(commit);holdCommit=commit;
  const second=await launch(1,4),newKey=second.careerAnalysisJobToken;assert.equal(second.progress.completedPages,4);
  await awaitGate(commit.seen.promise,20_000);
  assert.equal(archive.engineProgress(jobToken,{},focus).completedPages,5);
  const settling=await control(newKey,'pause');assert.equal(settling.status,'pausing');assert.match(settling.summary,/atomic page commit/);
  commit.release.resolve();
  const done=await within(()=>get(newKey),x=>x.status==='complete');assert.equal(done.progress.completedPages,5);assert.equal(done.progress.completedScannedGames,20);assert.equal(done.progress.finishedPageScan,true);assert.equal(done.progress.matchingGamesSeen,8);assert.equal(done.progress.matchingDecisionsSeen,12);assert.equal(done.progress.sampledDecisionsInScan,12);assert.equal(done.progress.measuredGames,8);assert.equal(done.progress.uniqueMeasuredDecisions,12);assert.equal(done.budget.checkpointPagesAdvancedSinceStart,1);assert.equal(recorded.length,5);
  // Even a repeated identical same-millisecond archive snapshot must reject
  // an old null-cursor page after a local completed import is reopened.
  archive.resumeLocal(jobToken);archive.finishLocal(jobToken);const revision=archive.engineProgress(jobToken,{},focus);
  assert.equal(revision.archiveSnapshot,saved.archiveSnapshot);assert.equal(revision.archiveRevision,saved.archiveRevision+1);assert.equal(revision.completedPages,0);
  assert.equal(revision.uniqueMeasuredDecisions,done.progress.uniqueMeasuredDecisions);
  const stale=await privateCall('recordEnginePage',prior);assert.equal(stale.status,400);assert.equal(archive.engineProgress(jobToken,{},focus).completedPages,0);
  const {expectedArchiveRevision,expectedArchiveSnapshot,...withoutRevision}=prior;
  assert.equal((await privateCall('recordEnginePage',withoutRevision)).status,400);
  // Actual autonomous work receives an old private page just before a
  // same-millisecond completed archive reopen. The helper refuses the
  // stale generated receipt and the controller stops, rather than silently
  // jumping to the new revision and retrying behind the user's back.
  const race={seen:deferred(),release:deferred()};pendingGates.push(race);holdEvidence=race;
  const staleJob=await launch(1,4),staleKey=staleJob.careerAnalysisJobToken;
  await awaitGate(race.seen.promise,15_000);
  archive.resumeLocal(jobToken);archive.finishLocal(jobToken);race.release.resolve();
  const failed=await within(()=>get(staleKey),x=>x.status==='partial');
  assert.equal(failed.progressCurrent,false);assert.match(failed.summary,/checkpoint changed|cannot be confirmed/);
  assert.equal(archive.engineProgress(jobToken,{},focus).archiveRevision,revision.archiveRevision+1);
  assert.equal(archive.engineProgress(jobToken,{},focus).completedPages,0);
  assert.equal(archive.engineProgress(jobToken,{},focus).uniqueMeasuredDecisions,done.progress.uniqueMeasuredDecisions);
  assert.equal(recorded.length,5);
 }finally{for(const g of pendingGates)g.release.resolve();await shutdown();rmSync(dir,{recursive:true,force:true});}
});

test('actual native lost commit reply, two MCP clients, exact durable continuation without retry', {skip:!existsSync(stockfish),timeout:55_000},async t=>{
 const archive=createCareerArchive({now:()=>epoch,fetchImpl:blocked});
 const {jobToken}=archive.startLocal({player:'Sample Learner',permitted:true});archive.appendPgn(jobToken,fixture);archive.finishLocal(jobToken);
 const helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:blocked,buildCareerReport:blocked,allowEngineEvidence:true});
 const firstCommitted=deferred(),loseReply=deferred(),records=[];
 const focus={phase:'opening',clockBand:'below',clockThresholdSeconds:60};
 const invoke=action=>async(args,ctx)=>{
  const response=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});
  if(response.status!==200)throw Error('Private helper rejected '+action);
  const result=await response.json();
  if(action==='recordEnginePage'){
   records.push({cursor:args.page.cursor,nextCursor:args.page.nextCursor,completedPages:result.completedPages});
   if(records.length===1){firstCommitted.resolve();await loseReply.promise;throw Error('Injected transport loss after actual durable helper commit.');}
  }
  ctx?.signal?.throwIfAborted();return result;
 };
 const jobs={start:blocked,status:blocked,cancel:blocked,archiveStart:blocked,archiveStatus:blocked,archiveResume:blocked,archiveRefresh:blocked,archiveCancel:blocked,archiveDelete:blocked,
  archiveEvidence:invoke('evidence'),archiveReport:invoke('report'),archiveEngineProgress:invoke('engineProgress'),archiveRecordEnginePage:invoke('recordEnginePage')};
 const service=createConsumerHttp({enginePath:stockfish,reviewNodes:4_000,reviewsPerMinute:4,now:()=>1000,extension:createOvernightConsumerExtension({publicHistoryJobs:jobs,publicHistoryEngine:true})});
 const a=new Client({name:'independent actual commit QA A',version:'1'}),b=new Client({name:'independent actual commit QA B',version:'1'});
 const call=async(c,name,args)=>{const r=await c.callTool({name,arguments:args});assert.ok(!r.isError,r.content?.[0]?.text);return r;};
 const status=async(c,token)=>(await call(c,'get_full_history_analysis_status',{careerAnalysisJobToken:token})).structuredContent;
 const startArgs={jobToken,positionFocus:focus,permitted:true,maxPages:2,maxGames:8};
 try{
  try{await listen(helper);await listen(service);}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback not available');return;}throw e;}
  for(const c of [a,b])await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+service.address().port+'/mcp')));
  const started=await call(a,'start_full_history_analysis',startArgs),token=started.structuredContent.careerAnalysisJobToken;
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);assert.ok(!started.content[0].text.includes(token));assert.ok(started.content.slice(1).some(c=>c.text.includes(token)));assert.ok(!JSON.stringify(started).includes(jobToken));
  await awaitGate(firstCommitted.promise,20_000);
  const stored=archive.engineProgress(jobToken,{},focus);assert.equal(stored.completedPages,1);assert.equal(stored.completedScannedGames,4);
  // The pending reply still owns this archive even from another actual client.
  const blockedStart=await call(b,'start_full_history_analysis',{...startArgs,positionFocus:{phase:'opening',clockBand:'below'}});
  assert.equal(blockedStart.structuredContent.status,'unavailable');
  const wrong=await status(b,'A'.repeat(43));assert.equal(wrong.status,'unavailable');assert.equal(wrong.progress,undefined);
  assert.equal((await status(b,token)).status,'running'); // exact bearer intentionally valid across clients
  loseReply.resolve();
  const ended=await within(()=>status(a,token),x=>x.status==='partial');
  assert.equal(ended.progressCurrent,true);assert.equal(ended.progress.completedPages,1);assert.equal(ended.progress.uniqueMeasuredDecisions,stored.uniqueMeasuredDecisions);assert.equal(ended.budget.attemptedPages,1);
  // The normal automatic page interval elapses; no retry of the committed page.
  await wait(3400);assert.equal(records.length,1);assert.equal(archive.engineProgress(jobToken,{},focus).completedPages,1);
  const resumed=(await call(b,'start_full_history_analysis',{...startArgs,maxPages:1,maxGames:4})).structuredContent;
  assert.equal(resumed.progress.completedPages,1);assert.notEqual(resumed.careerAnalysisJobToken,token);
  const settled=await within(()=>status(b,resumed.careerAnalysisJobToken),x=>x.status==='partial');
  assert.equal(settled.progress.completedPages,2);assert.equal(settled.progress.completedScannedGames,8);assert.equal(settled.budget.checkpointPagesAdvancedSinceStart,1);
  assert.equal(records.length,2);assert.equal(records[0].cursor,null);assert.deepEqual(records[1].cursor,records[0].nextCursor);assert.equal(records[1].completedPages,2);
  assert.equal(archive.engineProgress(jobToken,{},focus).completedPages,2);
 }finally{loseReply.resolve();await a.close();await b.close();if(service.listening)await close(service);if(helper.listening)await close(helper);else await archive.close();}
});
