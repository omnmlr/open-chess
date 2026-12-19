import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';

const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'oc-auto-queue-')),path=join(dir,'archive.sqlite');
  let clock=Date.UTC(2026,6,1),inFlight=0,high=0,stops=[];
  const calls=[],gates=new Map();
  async function pauseIfGated(key,signal){
    const gate=gates.get(key);
    if(!gate)return;
    gate.enter.resolve();
    await new Promise((resolve,reject)=>{
      const abort=()=>reject(new Error('Cancelled by synthetic provider'));
      if(signal.aborted){abort();return;}
      signal.addEventListener('abort',abort,{once:true});
      gate.release.promise.then(()=>{signal.removeEventListener('abort',abort);resolve();});
    });
  }
  async function counted(name,signal,work){
    calls.push(name);high=Math.max(high,++inFlight);
    try{await pauseIfGated(name,signal);return work();}finally{inFlight--;}
  }
  const emptyJson=()=>new Response('{"archives":[]}',{headers:{'content-type':'application/json'}});
  const emptyNdjson=()=>new Response('',{headers:{'content-type':'application/x-ndjson'}});
  const fetchImpl=(url,{signal})=>{
    const chess=/^https:\/\/api\.chess\.com\/pub\/player\/([a-z]+)\/games\/archives$/.exec(url);
    const lichess=/^https:\/\/lichess\.org\/api\/games\/user\/([a-z]+)\?/.exec(url);
    assert.ok(chess||lichess,'Unexpected provider wire request');
    return counted((chess??lichess)[1],signal,chess?emptyJson:emptyNdjson);
  };
  async function open(){
    const owned=createCareerArchive({path,fetchImpl,now:()=>clock});
    const server=createPublicHistoryServer({careerArchive:owned,autoAdmitParkedArchives:true,now:()=>clock,
      fetchCareerHistory:async()=>assert.fail('Unexpected sample path'),buildCareerReport:()=>assert.fail('Unexpected sample report'),
      resolvePublicGame:(args,{signal})=>counted('short',signal,()=>({kind:'public-completed-game',platform:args.platform,
        pgn:'[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1',totalPlies:4}))});
    const stop=async()=>{
      if(server.listening)await new Promise(resolve=>server.close(resolve));
      await owned.waitForIdle();
      await owned.close();
    };
    stops.push(stop);
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const ask=async(path,body)=>{
      const out=await fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',
        headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(1000)});
      return {http:out.status,data:await out.json()};
    };
    const action=(verb,jobOrBody)=>ask('/career/archive/'+verb,typeof jobOrBody==='string'?{jobToken:jobOrBody}:jobOrBody);
    return {owned,ask,action,stop,start:(username,platform='chess.com')=>action('start',{username,platform,permitted:true})};
  }
  t.after(async()=>{for(const g of gates.values())g.release.resolve();for(const stop of stops)await stop();rmSync(dir,{recursive:true,force:true});});
  return {open,calls,active:()=>inFlight,max:()=>high,advance:ms=>{clock+=ms;},
    block(name){const g={enter:deferred(),release:deferred()};gates.set(name,g);return {entered:g.enter.promise,release:g.release.resolve};}};
}
async function eventual(ask,predicate){
  for(let i=0;i<80;i++){
    const r=await ask();
    if(predicate(r))return r;
    await wait(5);
  }
  assert.fail('Expected admission state did not arrive');
}
const token=r=>r.data.jobToken;

test('opt-in archive waits for completion and real spacing, then admits the same token exactly once', {timeout:5000}, async t=>{
  const f=fixture(t),firstGate=f.block('first'),h=await f.open();
  const first=await h.start('first');
  await firstGate.entered;
  const second=await h.start('second');
  assert.deepEqual([second.http,second.data.status,second.data.canResume,second.data.operationProgress.phase],[202,'queued',false,'queued']);
  assert.notEqual(token(first),token(second));
  assert.equal((await h.action('resume',token(second))).data.status,'queued'); // no duplicate start
  const foreign=await h.action('status','a'.repeat(43));assert.equal(foreign.http,404);
  assert.doesNotMatch(JSON.stringify(foreign.data),/first|second|queued/);
  firstGate.release();await h.owned.waitForIdle();
  assert.equal((await h.action('status',token(first))).data.complete,true);
  assert.equal((await h.action('status',token(second))).data.status,'queued');
  assert.deepEqual(f.calls,['first']); // spacing has not elapsed.
  f.advance(30_000);
  await eventual(()=>h.action('status',token(second)),r=>r.data.complete===true);
  assert.deepEqual(f.calls,['first','second']);assert.equal(f.max(),1);
});

test('explicit queued cancellation is not requeued; queued tokens persist paused after helper restart', {timeout:5000},async t=>{
  const f=fixture(t),firstGate=f.block('first');let h=await f.open();
  const first=await h.start('first');await firstGate.entered;
  const cancelled=await h.start('cancelled'),pending=await h.start('pending');
  assert.equal(cancelled.data.status,'queued');assert.equal(pending.data.status,'queued');
  assert.equal((await h.start('full')).data.code,'parked-capacity');
  const stop=await h.action('cancel',token(cancelled));
  assert.deepEqual([stop.http,stop.data.status],[200,'paused']);assert.match(stop.data.summary,/Automatic retrieval cancelled/);
  await h.stop();h=await f.open();
  for(const x of [first,cancelled,pending]){
    const persisted=await h.action('status',token(x));
    assert.deepEqual([persisted.http,persisted.data.status,persisted.data.canResume],[200,'paused',true]);
  }
  assert.deepEqual(f.calls,['first']);
  f.advance(31_000);
  assert.equal((await h.action('resume',token(pending))).http,202);
  await eventual(()=>h.action('status',token(pending)),r=>r.data.complete===true);
  assert.deepEqual(f.calls,['first','pending']);assert.equal((await h.action('status',token(cancelled))).data.status,'paused');
  // The deferred provider callback is released only after durable stop.
  firstGate.release();assert.equal(f.max(),1);
});

test('a provider cooldown cannot block a ready alternate or let a cancelled archive reach the provider', {timeout:5000}, async t=>{
  const f=fixture(t),firstGate=f.block('first'),alternateGate=f.block('alternate'),h=await f.open();
  const first=await h.start('first','lichess');await firstGate.entered;
  const oldest=await h.start('oldest'),alternate=await h.start('alternate','lichess');
  assert.equal(oldest.data.status,'queued');assert.equal(alternate.data.status,'queued');
  h.owned.noteProviderDelay('chess.com',90_000);
  f.advance(31_000);firstGate.release();await alternateGate.entered;
  assert.equal((await h.action('status',token(first))).data.complete,true);
  assert.equal((await h.action('status',token(oldest))).data.status,'queued');
  assert.deepEqual(f.calls,['first','alternate']);
  await h.action('cancel',token(oldest));
  f.advance(91_000);alternateGate.release();await h.owned.waitForIdle();
  assert.deepEqual(f.calls,['first','alternate']);assert.equal(f.max(),1);
  assert.equal((await h.action('status',token(oldest))).data.status,'paused');
});

test('existing exact completed-game boundary lane settles before the next queued archive', {timeout:5000}, async t=>{
  const f=fixture(t),firstGate=f.block('first'),shortGate=f.block('short'),h=await f.open();
  await h.start('first','lichess');await firstGate.entered;
  const queued=await h.start('queued');
  f.advance(31_000);
  const game=await h.ask('/game/start',{platform:'lichess',game:'abcdefgh',permitted:true});
  assert.deepEqual([game.http,game.data.status],[202,'queued']);
  firstGate.release();await shortGate.entered;
  assert.equal((await h.action('status',token(queued))).data.status,'queued');
  assert.deepEqual(f.calls,['first','short']);
  f.advance(31_000);shortGate.release();
  await eventual(()=>h.action('status',token(queued)),r=>r.data.complete===true);
  assert.deepEqual(f.calls,['first','short','queued']);assert.equal(f.max(),1);
});
