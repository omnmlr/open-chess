import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setImmediate as immediate} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {createCareerArchive} from '../src/career-archive.mjs';
import {CAREER_PROVIDER_REQUEST_MS} from '../src/career-sync-provider.mjs';

const BASE=Date.UTC(2020,0,1),SOURCE='https://api.chess.com/pub/player/alice/games';
function game(n,result='1-0'){
  return '[White "alice"]\n[Black "opponent"]\n[Round "'+n+'"]\n[Result "'+result+'"]\n\n1. e4 e5 2. Nf3 Nc6 '+result;
}
const month=n=>({games:[{url:'https://www.chess.com/game/live/'+n,rules:'chess',time_class:'blitz',end_time:Date.UTC(2020,n-1,2)/1000,pgn:game(n),rated:true}]});
const lichess=(n)=>({id:n.toString(36).padStart(8,'0'),variant:'standard',status:'resign',createdAt:BASE+n*1000,perf:'blitz',pgn:game(n),rated:true});
const ndjson=rows=>new Response(rows.map(x=>JSON.stringify(x)).join('\n')+'\n',{headers:{'content-type':'application/x-ndjson'}});
const clock=()=>{let wall=BASE+100*86400000,mono=0;return {now:()=>wall,monotonicNow:()=>mono,advance:ms=>{wall+=ms;mono+=ms;}};};
async function until(predicate){
  for(let i=0;i<1000;i++){const v=predicate();if(v)return v;await immediate();}
  assert.fail('Expected deterministic job state was not reached');
}
function gateFetcher(){
  const requests=[];
  const fetchImpl=(url,options)=>new Promise((resolve,reject)=>{
    const req={url,resolve,reject};requests.push(req);
    if(options.signal.aborted)reject(new Error('aborted'));
    else options.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
  });
  return {requests,fetchImpl,at:i=>until(()=>requests[i])};
}

// Measured clocks are controlled directly. No timer sleeps or live service
// calls. A delayed header and body, storage interruption, and resumed cursor
// exercise the actual asynchronous import service with bounded fixtures.
test('Chess.com reports conditional measured month ETA, partial commits and honest pause/restart/resume',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-archive-progress-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'archive.sqlite'),g=gateFetcher(),time=clock();
  let a=createCareerArchive({path,fetchImpl:g.fetchImpl,now:time.now,monotonicNow:time.monotonicNow});
  const token=a.start({platform:'chess.com',username:'alice',permitted:true}).jobToken;
  let bodyController;
  try{
    let p=a.status(token).operationProgress;
    assert.equal(p.phase,'active');assert.equal(p.workStep,'fetching archive month index');
    assert.equal(p.completedUnits,0);assert.equal(p.totalUnits,null);assert.equal(p.etaSeconds,null);
    time.advance(1000);(await g.at(0)).resolve(Response.json({archives:[1,2,3,4].map(n=>SOURCE+'/2020/0'+n)}));
    const first=await g.at(1);assert.ok(first.url.endsWith('/2020/04'));
    p=a.status(token).operationProgress;
    assert.equal(p.totalUnits,4);assert.equal(p.completedUnits,0);assert.equal(p.etaSeconds,null);
    assert.equal(p.lastProgressAt,new Date(time.now()).toISOString());

    // Response headers arrive, but stream body has not. Work step should tell
    // the user that the provider data is being read/processed, not committed.
    const body=new ReadableStream({start(c){bodyController=c;}});
    first.resolve(new Response(body,{headers:{'content-type':'application/json'}}));
    await until(()=>a.status(token).operationProgress.workStep==='reading and processing archive month');
    assert.equal(a.status(token).operationProgress.completedUnits,0);
    time.advance(2000);bodyController.enqueue(new TextEncoder().encode(JSON.stringify(month(4))));bodyController.close();
    const second=await g.at(2);
    p=a.status(token).operationProgress;
    assert.equal(p.completedUnits,1);assert.equal(p.observedRatePerSecond,.5);assert.equal(p.etaSeconds,null);
    assert.equal(p.partialResults.committedGames,1);assert.equal(p.partialResults.wins,1);

    time.advance(4000);second.resolve(Response.json(month(3)));
    await g.at(3);
    p=a.status(token).operationProgress;
    assert.equal(p.completedUnits,2);assert.equal(p.totalUnits,4);assert.equal(p.etaSeconds,6);
    assert.ok(Math.abs(p.observedRatePerSecond-1/3)<1e-12);
    assert.match(p.etaBasis,/Conditional estimate.*remaining whole months/);
    assert.equal(p.partialResults.committedGames,2);assert.equal(p.partialResults.wins,2);
    assert.equal(p.partialResults.draws,0);assert.equal(p.partialResults.losses,0);
    assert.match(a.status(token).summary,/Conditional estimated remaining time: about 6 seconds/);
    const last=p.lastProgressAt;

    // Anonymous reporter polls update retention timestamp, not actual progress.
    time.advance(400);a.report(token);
    assert.equal(a.status(token).operationProgress.lastProgressAt,last);
    time.advance(CAREER_PROVIDER_REQUEST_MS);
    p=a.status(token).operationProgress;
    assert.equal(p.phase,'stalled');assert.equal(p.etaSeconds,null);
    assert.ok(p.secondsSinceProgress>=CAREER_PROVIDER_REQUEST_MS/1000);
    a.cancel(token);await a.waitForIdle();
    p=a.status(token).operationProgress;
    assert.equal(p.phase,'paused');assert.equal(p.completedUnits,2);assert.equal(p.etaSeconds,null);

    // Resuming within process discards earlier rate (paused time is not work)
    // but retains actual last known progress from this scan.
    a.resume(token);const resumed=await g.at(4);
    assert.equal(resumed.url,g.requests[3].url);
    p=a.status(token).operationProgress;
    assert.equal(p.phase,'active');assert.equal(p.observedRatePerSecond,null);assert.equal(p.etaSeconds,null);
    assert.equal(p.lastProgressAt,last);
    a.cancel(token);await a.waitForIdle();await a.close();

    // Simulate writer termination with a committed running job row. On reopen
    // the existing recovery logic must preserve its exact saved month cursor.
    const db=new DatabaseSync(path);try{db.exec("UPDATE career_archive_jobs SET status='running',error=NULL");}finally{db.close();}
    a=createCareerArchive({path,fetchImpl:g.fetchImpl,now:time.now,monotonicNow:time.monotonicNow});
    p=a.status(token).operationProgress;
    assert.equal(p.phase,'interrupted');assert.equal(p.completedUnits,2);assert.equal(p.totalUnits,4);
    assert.equal(p.lastProgressAt,null);assert.equal(p.observedRatePerSecond,null);assert.equal(p.etaSeconds,null);
    assert.equal(p.partialResults.committedGames,2);
    a.resume(token);const third=await g.at(5);
    assert.equal(third.url,g.requests[3].url);time.advance(3000);third.resolve(Response.json(month(2)));
    const fourth=await g.at(6);
    p=a.status(token).operationProgress;assert.equal(p.completedUnits,3);assert.equal(p.etaSeconds,null);
    time.advance(5000);fourth.resolve(Response.json(month(1)));
    await a.waitForIdle();p=a.status(token).operationProgress;
    assert.equal(p.phase,'complete');assert.equal(p.completedUnits,4);assert.equal(p.totalUnits,4);assert.equal(p.etaSeconds,0);
    assert.equal(p.partialResults.committedGames,4);assert.equal(p.partialResults.wins,4);
    assert.equal(p.lastProgressAt,new Date(time.now()).toISOString());
    const elapsed=p.elapsedSeconds;time.advance(7000);assert.equal(a.status(token).operationProgress.elapsedSeconds,elapsed);
    assert.equal(a.report(token).overall.games,4);
  }finally{try{bodyController?.error(new Error('fixture cleanup'));}catch{}await a.close();}
});

test('Lichess active committed-game rate does not invent eligible total or ETA; complete scope is exact',async()=>{
  const g=gateFetcher(),time=clock(),a=createCareerArchive({fetchImpl:g.fetchImpl,now:time.now,monotonicNow:time.monotonicNow});
  const token=a.start({platform:'lichess',username:'alice',permitted:true}).jobToken;
  try{
    const first=await g.at(0),rows=Array.from({length:101},(_,i)=>lichess(101-i));
    time.advance(4000);first.resolve(ndjson(rows.slice(0,100)));
    const second=await g.at(1);
    let p=a.status(token).operationProgress;
    assert.equal(p.phase,'active');assert.equal(p.unit,'games');assert.equal(p.completedUnits,100);
    assert.equal(p.totalUnits,null);assert.equal(p.etaSeconds,null);assert.match(p.etaBasis,/no eligible-game total/);
    assert.equal(p.observedRatePerSecond,25);assert.equal(p.partialResults.committedGames,100);
    assert.equal(p.partialResults.wins,100);assert.equal(a.report(token).overall.games,100);
    time.advance(1000);second.resolve(ndjson(rows.slice(99)));
    await a.waitForIdle();p=a.status(token).operationProgress;
    assert.equal(p.phase,'complete');assert.equal(p.completedUnits,101);assert.equal(p.totalUnits,101);assert.equal(p.etaSeconds,0);
    assert.equal(a.status(token).imported,101);assert.equal(a.status(token).duplicateObservations,1);
  }finally{await a.close();}
});

test('manual local upload exposes waiting-input and committed evidence without pretending an autonomous rate',async()=>{
  const time=clock(),a=createCareerArchive({now:time.now,monotonicNow:time.monotonicNow,fetchImpl:async()=>assert.fail('no public request')});
  try{
    const token=a.startLocal({player:'alice',permitted:true}).jobToken;
    let p=a.status(token).operationProgress;
    assert.equal(p.phase,'queued');assert.equal(p.totalUnits,null);assert.equal(p.etaSeconds,null);
    time.advance(500);a.appendPgn(token,game(1));p=a.status(token).operationProgress;
    assert.equal(p.phase,'queued');assert.equal(p.observedRatePerSecond,null);assert.equal(p.completedUnits,1);
    assert.equal(p.lastProgressAt,new Date(time.now()).toISOString());
    a.finishLocal(token);p=a.status(token).operationProgress;
    assert.equal(p.phase,'complete');assert.equal(p.etaSeconds,0);assert.equal(p.totalUnits,1);
  }finally{await a.close();}
});

test('streamed month exposes a useful committed batch while its month checkpoint is still incomplete',async()=>{
  const time=clock(),g=gateFetcher(),a=createCareerArchive({now:time.now,monotonicNow:time.monotonicNow,fetchImpl:g.fetchImpl});
  const token=a.start({platform:'chess.com',username:'alice',permitted:true}).jobToken;
  let c;
  try{
    (await g.at(0)).resolve(Response.json({archives:[SOURCE+'/2020/01']}));
    const request=await g.at(1);
    const records=Array.from({length:101},(_,i)=>({url:'https://www.chess.com/game/live/'+(i+1),rules:'chess',
      time_class:'blitz',end_time:BASE/1000+i,pgn:game(i+1),rated:true}));
    const stream=new ReadableStream({start(controller){c=controller;}});
    request.resolve(new Response(stream,{headers:{'content-type':'application/json'}}));
    time.advance(2800);
    c.enqueue(new TextEncoder().encode('{"games":['+records.slice(0,100).map(x=>JSON.stringify(x)).join(',')+','));
    await until(()=>a.status(token).imported===100);
    const s=a.status(token),p=s.operationProgress;
    assert.equal(p.phase,'active');assert.equal(p.completedUnits,0);assert.equal(p.totalUnits,1);
    assert.equal(p.etaSeconds,null);assert.equal(p.partialResults.committedGames,100);
    assert.equal(p.partialResults.wins,100);assert.equal(p.lastProgressAt,new Date(time.now()).toISOString());
    assert.ok(!JSON.stringify(p).includes('[White'));assert.equal(Object.hasOwn(p,'jobToken'),false);
    assert.equal(a.report(token).overall.games,100);assert.equal(a.report(token).archiveCoverage.complete,false);
    c.enqueue(new TextEncoder().encode(JSON.stringify(records[100])+']}'));c.close();
    await a.waitForIdle();
    assert.equal(a.status(token).operationProgress.completedUnits,1);assert.equal(a.status(token).imported,101);
    assert.equal(a.status(token).operationProgress.phase,'complete');
  }finally{try{c?.error(new Error('fixture cleanup'));}catch{}await a.close();}
});

// Last: provider rate limit is process-shared, so don't run more provider
// requests after this artificial 429 in the same test file.
test('provider cooldown is reported as waiting, never a completion ETA or unauthorized auto retry',async()=>{
  const time=clock(),a=createCareerArchive({now:time.now,monotonicNow:time.monotonicNow,fetchImpl:async()=>new Response('',{status:429,headers:{'retry-after':'120'}})});
  try{
    const token=a.start({platform:'chess.com',username:'alice',permitted:true}).jobToken;await a.waitForIdle();
    const s=a.status(token),p=s.operationProgress;
    assert.equal(s.status,'failed');assert.equal(p.phase,'waiting-provider');assert.equal(p.etaSeconds,null);
    assert.equal(p.lastProgressAt,null);assert.equal(p.completedUnits,0);assert.equal(p.totalUnits,null);
    assert.ok(s.retryAfterAt>time.now());assert.match(p.etaBasis,/Resume after the reported delay/);
    assert.throws(()=>a.resume(token),/rate limited/);
  }finally{await a.close();}
});
