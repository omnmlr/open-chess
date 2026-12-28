import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';

const prefix='https://api.chess.com/pub/player/';
const u=(name,suffix)=>prefix+name+'/games/'+suffix;
const response=(data,status=200,headers={})=>new Response(JSON.stringify(data),{
  status,headers:{'content-type':'application/json',...headers}
});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const percentile=(values,p)=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
const ms=x=>Number(x.toFixed(3));
const askBody=(username,platform='chess.com')=>({username,platform,permitted:true});

test('mixed-user baseline: slow provider parks the second archive without starving status or leaking tokens', {timeout:8000}, async t=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-mixed-baseline-'));
  const dbPath=join(dir,'archive.sqlite');
  const monthStarted=deferred(),release=deferred();
  let clock=Date.UTC(2026,6,1),inFlight=0,maxInFlight=0;
  const calls=[];
  async function fetchImpl(url,{signal}={}){
    calls.push(url);maxInFlight=Math.max(maxInFlight,++inFlight);
    try{
      if(url===u('firstplayer','archives'))return response({archives:[u('firstplayer','2026/01')]});
      if(url===u('firstplayer','2026/01')){
        monthStarted.resolve();
        await release.promise;
        signal.throwIfAborted();
        return response({games:[{rules:'chess',url:'https://www.chess.com/game/live/10914141',
          end_time:1768485600,time_class:'rapid',rated:true,
          pgn:'[White "firstplayer"]\n[Black "fixtureopponent"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1'}]});
      }
      if(url===u('secondplayer','archives'))return response({archives:[]});
      if(url.startsWith('https://lichess.org/api/games/user/thirdplayer?'))
        return new Response('',{headers:{'content-type':'application/x-ndjson'}});
      assert.fail('Unexpected injected provider route');
    } finally{inFlight--;}
  }
  const opened=[];
  async function open(){
    const arc=createCareerArchive({path:dbPath,now:()=>clock,fetchImpl});
    const srv=createPublicHistoryServer({
      now:()=>clock,careerArchive:arc,
      fetchCareerHistory:async()=>{assert.fail('Sample provider not used');},
      buildCareerReport:()=>{assert.fail('Sample report not used');}
    });
    opened.push({arc,srv});
    await new Promise((resolve,reject)=>{srv.once('error',reject);srv.listen(0,'127.0.0.1',resolve);});
    const base='http://127.0.0.1:'+srv.address().port+'/career/archive/';
    return {arc,srv,async ask(verb,body){
      const started=performance.now();
      const out=await fetch(base+verb,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
        signal:AbortSignal.timeout(2500)});
      const data=await out.json();
      return {http:out.status,data,ms:performance.now()-started};
    }};
  }
  const stop=async ({arc,srv})=>{
    await arc.close();
    if(srv.listening)await new Promise(resolve=>srv.close(resolve));
  };
  t.after(async()=>{release.resolve();for(const h of opened)await stop(h);rmSync(dir,{recursive:true,force:true});});
  let h=await open();
  const first=await h.ask('start',askBody('firstplayer'));
  assert.deepEqual([first.http,first.data.status],[202,'running']);
  await monthStarted.promise;
  const second=await h.ask('start',askBody('secondplayer'));
  assert.deepEqual([second.http,second.data.status,second.data.admission,second.data.canResume],[202,'paused','shared-worker',true]);
  assert.notEqual(first.data.jobToken,second.data.jobToken);
  const a={jobToken:first.data.jobToken},b={jobToken:second.data.jobToken},unknown={jobToken:'a'.repeat(43)};
  const blocked=await h.ask('resume',b);
  assert.deepEqual([blocked.http,blocked.data.code],[429,'shared-worker']);

  const timings=[];
  for(let i=0;i<8;i++){
    const [busy,parked,wrong]=await Promise.all([h.ask('status',a),h.ask('status',b),h.ask('status',unknown)]);
    assert.deepEqual([busy.http,busy.data.status,busy.data.player,busy.data.imported],[200,'running','firstplayer',0]);
    assert.deepEqual([parked.http,parked.data.status,parked.data.player,parked.data.imported],[200,'paused','secondplayer',0]);
    assert.equal(wrong.http,404);
    assert.ok(!JSON.stringify(wrong.data).includes('firstplayer'));
    assert.ok(!JSON.stringify(wrong.data).includes('secondplayer'));
    assert.ok(!JSON.stringify(busy.data).includes(b.jobToken));
    assert.ok(!JSON.stringify(parked.data).includes(a.jobToken));
    timings.push(busy.ms,parked.ms,wrong.ms);
  }
  assert.deepEqual(calls,[u('firstplayer','archives'),u('firstplayer','2026/01')]);

  release.resolve();await h.arc.waitForIdle();
  const done=await h.ask('status',a);
  assert.deepEqual([done.data.complete,done.data.imported,done.data.providerRecordsSeen,done.data.duplicateObservations],[true,1,1,0]);
  assert.equal((await h.ask('status',b)).data.status,'paused'); // No automatic scheduler.
  assert.equal(calls.length,2);
  // Persist a simulated provider-issued cooldown; its transport semantics
  // are separately tested. Restart the same operator-owned SQLite archive.
  h.arc.noteProviderDelay('chess.com',90_000);
  await stop(h);h=await open();
  const restored=await h.ask('status',b);
  assert.deepEqual([restored.data.status,restored.data.player,restored.data.canResume],['paused','secondplayer',true]);
  assert.equal((await h.ask('status',a)).data.imported,1);
  assert.equal((await h.ask('status',unknown)).http,404);
  const cooldown=await h.ask('resume',b);
  assert.deepEqual([cooldown.http,cooldown.data.code],[429,'provider-cooldown']);
  const otherProvider=await h.ask('start',askBody('thirdplayer','lichess'));
  assert.equal(otherProvider.http,202);
  await h.arc.waitForIdle();assert.equal((await h.ask('status',{jobToken:otherProvider.data.jobToken})).data.complete,true);
  clock+=91_000;const resumed=await h.ask('resume',b);assert.equal(resumed.http,202);
  await h.arc.waitForIdle();
  assert.equal((await h.ask('status',b)).data.complete,true);
  assert.equal((await h.ask('status',a)).data.imported,1);
  assert.equal(calls.length,4);assert.equal(new Set(calls).size,4);assert.equal(maxInFlight,1);
  t.diagnostic(JSON.stringify({kind:'localhost-injected-provider-baseline',statusSamples:timings.length,statusMedianMs:ms(percentile(timings,.5)),
    statusP95Ms:ms(percentile(timings,.95)),parkedAdmissionMs:ms(second.ms),providerRequests:calls.length,maxInFlight,
    secondAutomaticallyRuns:false,independentOpaqueStatus:true,parkedTokenSurvivesRestart:true,cooldownProviderScoped:true}));
});
