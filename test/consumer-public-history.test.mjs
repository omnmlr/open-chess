import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPublicHistoryServer,createPublicHistoryClient} from '../src/consumer-public-history.mjs';

function makeFixture(){
  let calls=0;
  const server=createPublicHistoryServer({fetchCareerHistory:async args=>{
    calls++;assert.equal(args.username,'tester');assert.ok(args.signal instanceof AbortSignal);
    return {games:[{privateRawCanary:'do not echo'}],coverage:{eligible:1},rejected:[]};
  },buildCareerReport:({games,player})=>({kind:'career-insights',player:{name:player},coverage:{eligibleGames:games.length}})});
  return {server,calls:()=>calls};
}
test('public history handler only accepts a named platform and compact report, not arbitrary URLs',async t=>{
  const {server,calls}=makeFixture();
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(()=>new Promise(r=>server.close(r)));
  const url='http://127.0.0.1:'+server.address().port+'/career';
  const ask=body=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  for(const body of [{platform:'lichess',username:'https://localhost/',permitted:true},
    {platform:'lichess',username:'tester',url:'https://localhost/',permitted:true},
    {platform:'lichess',username:'tester',permitted:false}])assert.equal((await ask(body)).status,400);
  assert.equal(calls(),0);
  const r=await ask({platform:'lichess',username:'tester',permitted:true});assert.equal(r.status,200);
  const out=await r.json();assert.equal(out.coverage.eligibleGames,1);assert.ok(!JSON.stringify(out).includes('privateRawCanary'));
  assert.equal((await ask({platform:'lichess',username:'tester',permitted:true})).status,429);assert.equal(calls(),1);
});
test('Unix socket client transfers only validated public-history requests',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-import-'));const socketPath=join(dir,'report.sock');
  const {server,calls}=makeFixture();
  try{await new Promise((r,j)=>{server.once('error',j);server.listen(socketPath,r);});}
  catch(err){
    rmSync(dir,{recursive:true,force:true});
    if(err.code==='EPERM'||err.code==='EACCES'){t.skip('Execution environment disallows Unix-domain listener; require real Unix socket qualification before hosted activation.');return;}
    throw err;
  }
  t.after(()=>new Promise(r=>server.close(()=>{rmSync(dir,{recursive:true,force:true});r();})));
  const client=createPublicHistoryClient({socketPath});
  await assert.rejects(async()=>client({platform:'lichess',username:'https://localhost/',permitted:true}));
  await assert.rejects(async()=>client({platform:'lichess',username:'tester',url:'https://localhost/',permitted:true}));
  await assert.rejects(async()=>client({platform:'lichess',username:'tester',permitted:false}));
  assert.equal(calls(),0);
  const out=await client({platform:'lichess',username:'tester',permitted:true});
  assert.equal(out.coverage.eligibleGames,1);assert.ok(!JSON.stringify(out).includes('privateRawCanary'));
  await assert.rejects(client({platform:'lichess',username:'tester',permitted:true}));
  assert.equal(calls(),1);
});

test('async public import job returns quickly, isolates opaque tokens, and supports cancellation',async t=>{
  let clock=0, resolveFetch, observedSignal;
  const server=createPublicHistoryServer({
    now:()=>clock,
    fetchCareerHistory:async ({signal})=>{
      observedSignal=signal;
      return await new Promise((resolve,reject)=>{
        resolveFetch=()=>resolve({games:[{}],coverage:{eligible:1},rejected:[]});
        signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true});
      });
    },
    buildCareerReport:({games})=>({kind:'career-insights',coverage:{eligibleGames:games.length}})
  });
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(()=>new Promise(r=>server.close(r)));
  const url='http://127.0.0.1:'+server.address().port+'/career';
  const ask=(path,body)=>fetch(url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const start=await ask('/start',{platform:'lichess',username:'tester',permitted:true});assert.equal(start.status,202);
  const job=await start.json();assert.match(job.jobToken,/^[A-Za-z0-9_-]{43}$/);
  assert.equal((await ask('/status',{jobToken:'a'.repeat(43)})).status,404);
  assert.equal((await (await ask('/status',{jobToken:job.jobToken})).json()).status,'running');
  assert.equal((await ask('/start',{platform:'lichess',username:'other',permitted:true})).status,429);
  resolveFetch();await new Promise(r=>setImmediate(r));
  const report=await (await ask('/status',{jobToken:job.jobToken})).json();
  assert.equal(report.jobStatus,'complete');assert.equal(report.coverage.eligibleGames,1);
  clock+=31_000;
  const next=await (await ask('/start',{platform:'chess.com',username:'tester',permitted:true})).json();
  const cancelled=await (await ask('/cancel',{jobToken:next.jobToken})).json();
  assert.equal(cancelled.status,'cancelled');assert.equal(observedSignal.aborted,true);
  clock+=600_001;
  assert.equal((await ask('/status',{jobToken:job.jobToken})).status,404);
});

test('public job can explicitly request operator-enabled engine evidence; disabled helper rejects it before fetching',async t=>{
  const {server,calls}=makeFixture();
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(()=>new Promise(r=>server.close(r)));
  const body={platform:'lichess',username:'tester',permitted:true,engineSample:true};
  const ask=(base,path,value)=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value)});
  const base='http://127.0.0.1:'+server.address().port+'/career';
  assert.equal((await ask(base,'/start',body)).status,422);assert.equal(calls(),0);
  const opted=createPublicHistoryServer({
    allowEngineEvidence:true,
    fetchCareerHistory:async()=>({games:[{privateRawCanary:'never return'}],entries:[{pgn:'public completed game fixture',source:'lichess',sourceId:'fixture'}],coverage:{eligible:1},rejected:[]}),
    buildCareerReport:({games,engineEvidence})=>{assert.equal(engineEvidence,undefined);return {kind:'career-insights',coverage:{eligibleGames:games.length}};}
  });
  await new Promise((r,j)=>{opted.once('error',j);opted.listen(0,'127.0.0.1',r);});
  t.after(()=>new Promise(r=>opted.close(r)));
  const selected='http://127.0.0.1:'+opted.address().port+'/career';
  const response=await ask(selected,'/start',body);assert.equal(response.status,202);
  const job=await response.json();
  const complete=await (await ask(selected,'/status',{jobToken:job.jobToken})).json();
  assert.equal(complete.kind,'career-insights');assert.equal(complete.engineSampleAvailable,true);
  assert.ok(!JSON.stringify(complete).includes('privateRawCanary'));assert.ok(!JSON.stringify(complete).includes('public completed game fixture'));
  assert.equal((await ask(selected,'/evidence',{jobToken:'a'.repeat(43)})).status,404);
  const input=await (await ask(selected,'/evidence',{jobToken:job.jobToken})).json();
  assert.equal(input.kind,'public-career-input');assert.equal(input.entries[0].pgn,'public completed game fixture');assert.equal(input.selection.player,'tester');
  await ask(selected,'/cancel',{jobToken:job.jobToken});assert.equal((await ask(selected,'/evidence',{jobToken:job.jobToken})).status,404);
});

test('public-history caps distinguish latest overall from balanced and smaller engine snapshot',async t=>{
  const {server,calls}=makeFixture();
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(()=>new Promise(r=>server.close(r)));
  const url='http://127.0.0.1:'+server.address().port+'/career/start';
  const ask=body=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({platform:'lichess',username:'tester',permitted:true,...body})});
  for(const wrong of [{latestLimit:100,timeClasses:['rapid']},{latestLimit:100,perPoolLimit:50},{latestLimit:101},{perPoolLimit:51,timeClasses:['rapid','blitz']},{latestLimit:41,engineSample:true}])
    assert.equal((await ask(wrong)).status,400);
  assert.equal(calls(),0);
  const response=await ask({latestLimit:100});assert.equal(response.status,202);
  const job=await response.json();assert.ok(job.jobToken);assert.equal(calls(),1);
});

test('single public game background job shares admission with career and exposes PGN only privately',async t=>{
 let clock=0,finish,seen,calls=0;
 const server=createPublicHistoryServer({now:()=>clock,fetchCareerHistory:async()=>({games:[],coverage:{},rejected:[]}),buildCareerReport:()=>({kind:'career-insights'}),
   resolvePublicGame:async(args,{signal})=>{calls++;seen=signal;return new Promise((resolve,reject)=>{finish=()=>resolve({kind:'public-completed-game',platform:args.platform,sourceId:'abcdefgh',sourceUrl:'https://lichess.org/abcdefgh',pgn:'TEST_PRIVATE_PGN',totalPlies:4,result:'0-1'});signal.addEventListener('abort',()=>reject(new Error('cancel')),{once:true});});}});
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});t.after(()=>new Promise(r=>server.close(r)));
 const ask=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await ask('/game/start',{platform:'lichess',game:'abcdefgh',permitted:false})).status,400);assert.equal(calls,0);
 const accepted=await ask('/game/start',{platform:'lichess',game:'abcdefgh',permitted:true});assert.equal(accepted.status,202);
 const job=await accepted.json();assert.equal(job.status,'running');assert.match(job.jobToken,/^[A-Za-z0-9_-]{43}$/);
 assert.equal((await ask('/career/start',{platform:'lichess',username:'test',permitted:true})).status,429);
 assert.equal((await ask('/career/status',{jobToken:job.jobToken})).status,404);
 assert.equal((await ask('/game/evidence',{jobToken:job.jobToken})).status,404);
 finish();await new Promise(r=>setImmediate(r));
 const status=await (await ask('/game/status',{jobToken:job.jobToken})).json();assert.equal(status.status,'complete');assert.equal(status.game.totalPlies,4);assert.ok(!JSON.stringify(status).includes('TEST_PRIVATE_PGN'));
 const evidence=await (await ask('/game/evidence',{jobToken:job.jobToken})).json();assert.equal(evidence.pgn,'TEST_PRIVATE_PGN');
 assert.equal((await (await ask('/game/cancel',{jobToken:job.jobToken})).json()).status,'cancelled');
 assert.equal((await ask('/game/evidence',{jobToken:job.jobToken})).status,404);
 clock+=31_000;const next=await(await ask('/game/start',{platform:'lichess',game:'abcdefgh',permitted:true})).json();
 await ask('/game/cancel',{jobToken:next.jobToken});assert.equal(seen.aborted,true);
});


test('no eligible bounded latest prefix returns actionable status, not raw provider data or a global no-games assertion',async t=>{
 const server=createPublicHistoryServer({fetchCareerHistory:async()=>({games:[]}),buildCareerReport:()=>({kind:'career-insights'}),
   resolvePublicGame:async()=>{throw Object.assign(Error('PRIVATE_PROVIDER_CANARY'),{code:'no_eligible_prefix'});}});
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});t.after(()=>new Promise(r=>server.close(r)));
 const ask=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const started=await(await ask('/game/start',{platform:'lichess',username:'tester',permitted:true})).json();
 const r=await(await ask('/game/status',{jobToken:started.jobToken})).json();assert.equal(r.status,'failed');assert.equal(r.code,'no_eligible_prefix');assert.match(r.summary,/bounded returned Lichess prefix/);assert.match(r.summary,/full history archive/);assert.doesNotMatch(JSON.stringify(r),/PRIVATE_PROVIDER_CANARY/);
});

test('contending career start preserves a resumable archive without calling the provider',async t=>{
  const {createCareerArchive}=await import('../src/career-archive.mjs');
  let clock=0, requests=0, finish;
  const archive=createCareerArchive({fetchImpl:async()=>{requests++;return new Response('{"archives":[]}',{headers:{'content-type':'application/json'}});}});
  const server=createPublicHistoryServer({
    now:()=>clock,careerArchive:archive,fetchCareerHistory:async()=>new Promise(resolve=>{finish=()=>resolve({games:[],coverage:{}});}),
    buildCareerReport:()=>({kind:'career-insights'}),resolvePublicGame:async()=>{assert.fail('must not start while occupied');}
  });
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(async()=>{finish?.();await new Promise(r=>server.close(r));});
  const ask=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const params={platform:'chess.com',username:'first',permitted:true};
  assert.equal((await ask('/career/start',params)).status,202);
  const waiting=await ask('/game/start',{platform:'lichess',game:'abcdefgh',permitted:true});
  assert.equal(waiting.status,429);assert.equal(waiting.headers.get('retry-after'),'30');
  const retry=await waiting.json();
  assert.deepEqual([retry.kind,retry.code,retry.retryAfterSeconds],['public-history-admission','shared-worker',30]);
  const response=await ask('/career/archive/start',{...params,username:'second'});
  assert.equal(response.status,202);
  const parked=await response.json(), token=parked.jobToken;
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual([parked.status,parked.admission,parked.canResume,requests],['paused','shared-worker',true,0]);
  const secondParked=await (await ask('/career/archive/start',{...params,username:'second'})).json();
  assert.match(secondParked.jobToken,/^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(secondParked.jobToken,token);
  const overLimit=await ask('/career/archive/start',{...params,username:'fourth'});
  assert.equal(overLimit.status,429);
  const refused=await overLimit.json();
  assert.deepEqual([refused.code,refused.retryAfterSeconds,refused.jobToken],['parked-capacity',null,undefined]);
  assert.equal((await ask('/career/archive/resume',{jobToken:token})).status,429);
  assert.equal(requests,0);
  finish();await new Promise(r=>setImmediate(r));
  clock+=30_000;
  assert.equal((await ask('/career/archive/resume',{jobToken:token})).status,202);
  await archive.waitForIdle();
  const status=await (await ask('/career/archive/status',{jobToken:token})).json();
  assert.equal(status.complete,true);
  assert.equal(requests,1);
});

test('socket job client reads bounded local admission and preserves real exceptions',async t=>{
  const {createPublicHistoryJobClient}=await import('../src/consumer-public-history.mjs');
  const dir=mkdtempSync(join(tmpdir(),'oc-admission-'));const socketPath=join(dir,'report.sock');
  const {server,calls}=makeFixture();
  try{await new Promise((r,j)=>{server.once('error',j);server.listen(socketPath,r);});}
  catch(err){rmSync(dir,{recursive:true,force:true});if(err.code==='EPERM'||err.code==='EACCES'){t.skip('Execution environment disallows Unix-domain listener.');return;}throw err;}
  t.after(()=>new Promise(r=>server.close(()=>{rmSync(dir,{recursive:true,force:true});r();})));
  const client=createPublicHistoryJobClient({socketPath});
  const args={platform:'lichess',username:'tester',permitted:true};
  const first=await client.start(args);assert.match(first.jobToken,/^[A-Za-z0-9_-]{43}$/);
  const waiting=await client.start(args);
  assert.deepEqual([waiting.kind,waiting.status,waiting.code,waiting.retryAfterSeconds],['public-history-admission','waiting','request-spacing',30]);
  assert.equal(waiting.jobToken,undefined);
  assert.equal(calls(),1);
  await assert.rejects(client.status({jobToken:'a'.repeat(43)}),/Public history retrieval failed/);
});

test('archive resume and refresh use the provider cooldown from the trusted archive clock',async t=>{
  const {createCareerArchive}=await import('../src/career-archive.mjs');
  const clock=Date.UTC(2026,0,1);let calls=0;
  const archive=createCareerArchive({now:()=>clock,fetchImpl:async()=>{
    calls++;return new Response('{"archives":[]}',{headers:{'content-type':'application/json'}});
  }});
  const input={platform:'chess.com',username:'tester',permitted:true};
  const completed=archive.start(input);await archive.waitForIdle();assert.equal(archive.status(completed.jobToken).complete,true);
  const paused=archive.start({...input,username:'other'},{defer:true});
  archive.noteProviderDelay('chess.com',120_000);
  const server=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:async()=>({games:[],coverage:{}}),buildCareerReport:()=>({kind:'career-insights'})});
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(()=>new Promise(r=>server.close(r)));
  const ask=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  for(const [route,job] of [['resume',paused],['refresh',completed]]){
    const res=await ask('/career/archive/'+route,{jobToken:job.jobToken});
    assert.equal(res.status,429);assert.equal(res.headers.get('retry-after'),'120');
    const body=await res.json();
    assert.deepEqual([body.code,body.retryAfterSeconds,body.jobToken],['provider-cooldown',120,undefined]);
  }
  assert.equal(calls,1);
});

test('discarding four retained jobs frees slots without losing their cancelled receipts',async t=>{
  let clock=0,calls=0;
  const server=createPublicHistoryServer({
    now:()=>clock,allowEngineEvidence:true,
    fetchCareerHistory:async()=>{calls++;return {games:[{}],entries:[{pgn:'CANARY CAREER',source:'lichess',sourceId:'abcdefgh'}],coverage:{eligible:1}};},
    buildCareerReport:()=>({kind:'career-insights',coverage:{eligibleGames:1}}),
    resolvePublicGame:async()=>{calls++;return {kind:'public-completed-game',pgn:'CANARY GAME',totalPlies:4};}
  });
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(()=>new Promise(r=>server.close(r)));
  const ask=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const query={platform:'lichess',username:'tester',permitted:true};
  const jobs=[];
  for(const kind of ['career','game','career','game']){
    const res=await ask('/'+kind+'/start',kind==='career'?{...query,engineSample:true}:query);
    assert.equal(res.status,202);
    const {jobToken}=await res.json();
    jobs.push({kind,jobToken,created:clock});
    clock+=30_000;
  }
  const full=await ask('/career/start',query);
  assert.equal(full.status,429);assert.equal((await full.json()).code,'job-capacity');assert.equal(calls,4);
  for(const {kind,jobToken} of jobs){
    const read=await ask('/'+kind+'/status',{jobToken});
    assert.equal(read.status,200);
    const prior=await read.json();
    assert.equal(prior.status??prior.jobStatus,'complete');
    const cancel=await (await ask('/'+kind+'/cancel',{jobToken})).json();
    assert.equal(cancel.status,'cancelled');
    assert.equal((await ask('/'+kind+'/evidence',{jobToken})).status,404);
  }
  const resumed=await ask('/career/start',{...query,username:'independent'});
  assert.equal(resumed.status,202);assert.equal(calls,5);
  const {kind,jobToken,created}=jobs[0];
  clock=created+600_000;
  assert.equal((await (await ask('/'+kind+'/status',{jobToken})).json()).status,'cancelled');
  clock++;
  assert.equal((await ask('/'+kind+'/status',{jobToken})).status,404);
});

test('public cancellation does not release a still-settling provider lease',async t=>{
  let clock=0,calls=0,release,received;
  const settled=new Promise(r=>release=r);
  const server=createPublicHistoryServer({
    now:()=>clock,
    fetchCareerHistory:async({signal})=>{calls++;received=signal;await settled;return {games:[],coverage:{}};},
    buildCareerReport:()=>({kind:'career-insights'})
  });
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(async()=>{release();await new Promise(r=>server.close(r));});
  const ask=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const query={platform:'lichess',username:'tester',permitted:true};
  const {jobToken}=await (await ask('/career/start',query)).json();
  assert.equal((await (await ask('/career/cancel',{jobToken})).json()).status,'cancelled');
  assert.equal(received.aborted,true);
  clock=30_000;
  const stillBusy=await ask('/career/start',{...query,username:'other'});
  assert.equal(stillBusy.status,429);assert.equal((await stillBusy.json()).code,'shared-worker');assert.equal(calls,1);
  release();await new Promise(r=>setImmediate(r));
  assert.equal((await ask('/career/start',{...query,username:'other'})).status,202);assert.equal(calls,2);
});

async function overlapFixture(t){
  const {createCareerArchive}=await import('../src/career-archive.mjs');
  let clock=0,inFlight=0,maxInFlight=0,archiveStarted,monthRelease,shortStarted,shortRelease,shortCalls=0;
  const monthReady=new Promise(r=>archiveStarted=r),monthGate=new Promise(r=>monthRelease=r);
  const shortReady=new Promise(r=>shortStarted=r),shortGate=new Promise(r=>shortRelease=r);
  const moments=[];
  const prefix='https://api.chess.com/pub/player/archiveowner/games/';
  const months=[1,2,3,4,5,6].map(n=>'2026/0'+n);
  const during=async fn=>{inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);try{return await fn();}finally{inFlight--;}};
  const response=body=>new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
  const archive=createCareerArchive({fetchImpl:url=>during(async()=>{
    if(url===prefix+'archives')return response({archives:months.map(m=>prefix+m)});
    const index=months.indexOf(url.slice(prefix.length));assert.ok(index>=0);
    moments.push('archive-'+index);
    if(moments.length===1){archiveStarted();await monthGate;}
    const pgn='[White "archiveowner"]\n[Black "opponent"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
    return response({games:[{rules:'chess',pgn,url:'https://www.chess.com/game/live/'+(1000+index),end_time:1770000000+index}]});
  })});
  const server=createPublicHistoryServer({
    now:()=>clock,careerArchive:archive,fetchCareerHistory:async()=>assert.fail('recent sample is not enabled in this fixture'),
    buildCareerReport:()=>({kind:'career-insights'}),
    resolvePublicGame:args=>during(async()=>{
      assert.equal(args.username,'shortplayer');shortCalls++;moments.push('short');shortStarted();await shortGate;
      return {kind:'public-completed-game',pgn:'[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1',totalPlies:4};
    })
  });
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(async()=>{monthRelease();shortRelease();await archive.waitForIdle();await new Promise(r=>server.close(r));});
  const ask=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const start=await (await ask('/career/archive/start',{platform:'chess.com',username:'archiveowner',permitted:true})).json();
  await monthReady;
  const getGame=()=>ask('/game/start',{platform:'chess.com',username:'shortplayer',game:'live/9',yearMonth:'2026-01',permitted:true});
  return {archive,start,ask,getGame,monthRelease,shortRelease,shortReady,moments,advance:n=>clock+=n,shortCalls:()=>shortCalls,maxInFlight:()=>maxInFlight};
}

test('one exact game gets a committed month boundary without duplicating archive records',async t=>{
  const f=await overlapFixture(t);const archiveToken=f.start.jobToken;f.advance(30_000);
  const accepted=await f.getGame();assert.equal(accepted.status,202);
  const queued=await accepted.json();assert.equal(queued.status,'queued');
  const shortToken=queued.jobToken;
  assert.equal((await (await f.ask('/game/status',{jobToken:shortToken})).json()).status,'queued');
  assert.equal((await f.getGame()).status,429);assert.equal(f.shortCalls(),0);
  f.monthRelease();await f.shortReady;
  const mid=await (await f.ask('/career/archive/status',{jobToken:archiveToken})).json();
  assert.deepEqual([mid.imported,mid.progress.work.completed,mid.complete],[1,1,false]);
  assert.equal((await (await f.ask('/game/status',{jobToken:shortToken})).json()).status,'running');
  assert.deepEqual(f.moments.slice(1),['short']); // The next month hasn't started.
  f.shortRelease();await f.archive.waitForIdle();
  const done=await (await f.ask('/career/archive/status',{jobToken:archiveToken})).json();
  assert.deepEqual([done.complete,done.imported,done.duplicateObservations,done.providerRecordsSeen],[true,6,0,6]);
  assert.equal((await (await f.ask('/game/status',{jobToken:shortToken})).json()).status,'complete');
  assert.equal(f.maxInFlight(),1);
});

test('queued game cancel and queue timeout never reach the provider or stop the archive',async t=>{
  const f=await overlapFixture(t);f.advance(30_000);
  const first=await (await f.getGame()).json();assert.equal(first.status,'queued');
  assert.equal((await (await f.ask('/game/cancel',{jobToken:first.jobToken})).json()).status,'cancelled');
  f.advance(30_000);
  const second=await (await f.getGame()).json();assert.equal(second.status,'queued');
  f.advance(120_000);
  f.monthRelease();await f.archive.waitForIdle();
  const result=await (await f.ask('/game/status',{jobToken:second.jobToken})).json();
  assert.deepEqual([result.status,result.code,f.shortCalls(),f.maxInFlight()],['timed-out','queue-timeout',0,1]);
  assert.equal(f.archive.status(f.start.jobToken).imported,6);
});
