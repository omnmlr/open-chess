import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';

async function fixture(t,options){
  const server=createPublicHistoryServer({fetchCareerHistory:async()=>({games:[]}),buildCareerReport:({games})=>({kind:'career-insights',coverage:{eligibleGames:games.length}}),...options});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const make=path=>async body=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if(!response.ok)throw Error('Request failed: '+response.status);
    return response.json();
  };
  return {start:make('/career/start'),status:make('/career/status'),gameStart:make('/game/start'),gameStatus:make('/game/status'),gameCancel:make('/game/cancel'),gameEvidence:make('/game/evidence')};
}
const careerArgs={platform:'lichess',username:'tester',permitted:true,latestLimit:100};
const gameArgs={platform:'lichess',game:'abcdefgh',permitted:true};
const nextTick=()=>new Promise(resolve=>setImmediate(resolve));
function waiting(result,elapsed){
  assert.equal(result.status,'running');
  assert.deepEqual(result.operationProgress,{phase:'waiting-provider',completedUnits:0,totalUnits:null,unit:'validated retrievals',observedRatePerSecond:null,etaSeconds:null,etaBasis:'Provider work and response time are unknown; no reliable ETA.',lastProgressAt:null,elapsedSeconds:elapsed});
  assert.match(result.summary,/no reliable ETA/i);
}
function completed(result,elapsed){
  const p=result.operationProgress;
  assert.equal(p.phase,'complete');assert.equal(p.totalUnits,1);assert.equal(p.completedUnits,1);assert.equal(p.etaSeconds,0);assert.equal(p.elapsedSeconds,elapsed);
  assert.equal(new Date(p.lastProgressAt).toISOString(),p.lastProgressAt);
}
test('sampled history: unchanged opaque work remains indeterminate, polls do not restart, validated report freezes progress',async t=>{
  let clock=0,calls=0,settle;
  const client=await fixture(t,{now:()=>clock,fetchCareerHistory:()=>{calls++;return new Promise(resolve=>{settle=resolve;});}});
  const job=await client.start(careerArgs);waiting(job,0);
  const token={jobToken:job.jobToken};
  clock=7000;waiting(await client.status(token),7);
  clock=23000;waiting(await client.status(token),23);
  assert.equal(calls,1);
  settle({games:[{privateCanary:'private provider record'}],coverage:{eligible:1},rejected:[]});await nextTick();
  const result=await client.status(token);assert.equal(result.jobStatus,'complete');completed(result,23);assert.equal(result.coverage.eligibleGames,1);
  assert.doesNotMatch(JSON.stringify(result),/private provider record/);
  clock=45000;assert.deepEqual((await client.status(token)).operationProgress,result.operationProgress);
});
test('game retrieval: completed record appears only once validated and cancellation removes it',async t=>{
  let clock=0,calls=0,settle;
  const client=await fixture(t,{now:()=>clock,resolvePublicGame:()=>{calls++;return new Promise(resolve=>{settle=resolve;});}});
  const start=await client.gameStart(gameArgs);waiting(start,0);
  const token={jobToken:start.jobToken};
  clock=4000;waiting(await client.gameStatus(token),4);assert.equal(calls,1);await assert.rejects(client.gameEvidence(token));
  settle({kind:'public-completed-game',pgn:'private raw PGN',totalPlies:2,result:'1-0'});await nextTick();
  const out=await client.gameStatus(token);completed(out,4);assert.equal(out.status,'complete');assert.equal(out.game.totalPlies,2);assert.doesNotMatch(JSON.stringify(out),/private raw PGN/);
  assert.equal((await client.gameCancel(token)).operationProgress.phase,'cancelled');await assert.rejects(client.gameEvidence(token));
});
test('provider rate limit is failed, not spinning or a fake ETA; only bounded typed retry escapes',async t=>{
  const error=Object.assign(new Error('private provider canary'),{code:'provider_rate_limited',retryDelayMs:42000});
  const client=await fixture(t,{fetchCareerHistory:async()=>{throw error;}});
  const start=await client.start(careerArgs),status=await client.status({jobToken:start.jobToken});
  assert.equal(status.operationProgress.phase,'failed');assert.equal(status.operationProgress.etaSeconds,null);assert.equal(status.operationProgress.completedUnits,0);assert.equal(status.retryAfterSeconds,42);assert.equal(status.pollAfterSeconds,null);assert.doesNotMatch(JSON.stringify(status),/private provider canary/);
});
test('timeout marks interrupted even before uncooperative provider settles and late data cannot turn it complete',async t=>{
  let clock=0,settle;const timeout=new AbortController();
  const client=await fixture(t,{now:()=>clock,resolvePublicGame:()=>new Promise(resolve=>{settle=resolve;})});
  const original=AbortSignal.timeout.bind(AbortSignal);
  const mock=t.mock.method(AbortSignal,'timeout',ms=>ms===27000?timeout.signal:original(ms));
  const start=await client.gameStart(gameArgs);mock.mock.restore();const token={jobToken:start.jobToken};
  clock=27000;timeout.abort();const interrupted=await client.gameStatus(token);
  assert.equal(interrupted.status,'timed-out');assert.equal(interrupted.operationProgress.phase,'interrupted');assert.equal(interrupted.operationProgress.etaSeconds,null);assert.equal(interrupted.operationProgress.elapsedSeconds,27);assert.equal(interrupted.pollAfterSeconds,null);
  settle({kind:'public-completed-game',pgn:'late private record',totalPlies:2});await nextTick();
  clock=30000;assert.deepEqual((await client.gameStatus(token)).operationProgress,interrupted.operationProgress);await assert.rejects(client.gameEvidence(token));
});
