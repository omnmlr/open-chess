import test from 'node:test';
import assert from 'node:assert/strict';
import {createPremiumReviewJobs} from '../src/premium-review-jobs.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const pgn='[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 1-0';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const settle=()=>new Promise(resolve=>setImmediate(resolve));
async function until(read,predicate,ms=5000){
  const end=Date.now()+ms;while(Date.now()<end){const value=read();if(predicate(value))return value;await wait(3);}
  throw Error('Expected review state did not arrive');
}
function receipt({before,delta,total,from,nodes,stopReason}){
  const reviewed=before+delta,through=from+reviewed-1,done=through===total,complete=done&&from===1;
  return {kind:'premium-game-review-page',gameFingerprint:'fixture',continuation:'fixture:'+reviewed,nextPly:done?null:through+1,complete,
    reviewCoverage:{totalPlies:total,reviewedPlies:reviewed,reviewedFromPly:from,reviewedThroughPly:through,complete,nodesPerSearch:nodes,specialVerification:'disabled'},
    moveEvidence:Array.from({length:delta},(_,i)=>({ply:from+before+i})),criticalMoments:[],stopReason};
}
// A controlled trusted-reviewer fixture tests the queue, not Stockfish quality.
// Both clocks advance only when the test explicitly models time passing.
function fixture(t,{total=16,from=1,initial=0,pageSize=2,pollMs=80}={}){
  let wall=Date.UTC(2026,11,18,12),mono=100,permits=0,entries=[];
  const advance=(ms,wallMs=ms)=>{mono+=ms;wall+=wallMs;};
  const reviewer={exportGame:()=>({pgn,totalPlies:total,annotatedPlies:initial}),reviewPage:async(input,runtime)=>{
    const before=input.continuation?Number(input.continuation.split(':').at(-1)):0;
    return new Promise((resolve,reject)=>entries.push({input,runtime,before,
      succeed:(delta=Math.min(input.pageSize,total-from-before+1),stopReason)=>resolve(receipt({before,delta,total,from,nodes:runtime.nodes,stopReason})),reject}));
  }};
  const queue=createPremiumReviewJobs({reviewer,now:()=>wall,monotonicNow:()=>mono,pollMs});
  t.after(()=>{queue.close();for(const r of entries)r.reject(Error('fixture cleanup'));});
  const acquire=()=>{if(!permits)return null;permits--;return()=>{};};
  const args=initial?{continuation:'fixture:'+initial,permitted:true,pageSize}:{pgn,permitted:true,pageSize};
  const start=queue.start(args,{nodes:8000},acquire),token=start.reviewJobToken,read=()=>queue.status({reviewJobToken:token});
  const control=action=>queue.control({reviewJobToken:token,action});
  const next=async(gap=0)=>{
    const n=entries.length;advance(gap);permits++;
    await until(()=>entries.length,n2=>n2===n+1);
    return entries[n];
  };
  const commit=async(attempt,ms=1000,delta,stopReason)=>{
    advance(ms);attempt.succeed(delta,stopReason);await settle();
    return read();
  };
  const fail=async(attempt,ms=1000)=>{
    advance(ms);attempt.reject(Object.assign(Error('fixture interrupted page'),{code:'timeout'}));await settle();return read();
  };
  return {queue,start,read,control,next,commit,fail,advance,entries,clock:()=>({wall,mono})};
}
async function fourPages(f){
  let out;for(let i=0;i<4;i++)out=await f.commit(await f.next(i?3000:2000));
  return out;
}
test('active processing rate excludes queue and polling; conditional wall ETA uses actual commit intervals and suspends under contention',async t=>{
  const f=fixture(t);
  let p=f.start.operationProgress;
  assert.equal(p.phase,'queued');assert.equal(p.completedUnits,0);assert.equal(p.remainingUnits,16);
  assert.equal(p.etaSeconds,null);assert.equal(p.lastProgressAt,null);assert.equal(p.observedRatePerSecond,null);
  const first=await f.next(2000);
  p=f.read().operationProgress;assert.equal(p.phase,'active');assert.equal(p.completedUnits,0);
  assert.equal(p.elapsedSeconds,2);assert.equal(p.activeSeconds,0);
  const firstResult=await f.commit(first);
  p=firstResult.operationProgress;
  assert.equal(p.completedUnits,2);assert.equal(p.observedRatePerSecond,2);
  assert.equal(p.activeSeconds,1);assert.equal(p.elapsedSeconds,3);assert.equal(p.etaSeconds,null);
  assert.equal(p.lastProgressAt,new Date(f.clock().wall).toISOString());assert.ok(firstResult.review.moveEvidence.length);
  const unchanged=f.read().operationProgress;assert.deepEqual(unchanged,p,'polling must not add progress or samples');
  for(let i=0;i<3;i++)await f.commit(await f.next(3000));
  let result=f.read();p=result.operationProgress;
  assert.equal(p.phase,'queued');assert.equal(p.completedUnits,8);assert.equal(p.totalUnits,16);assert.equal(p.remainingUnits,8);
  assert.equal(p.observedRatePerSecond,2);assert.equal(p.observedWallRatePerSecond,.5);
  assert.equal(p.measuredPageCount,4);assert.equal(p.measuredWallIntervalCount,3);assert.equal(p.activeSeconds,4);assert.equal(p.elapsedSeconds,15);
  assert.equal(p.remainingProcessingSeconds,4);assert.deepEqual(p.remainingProcessingRangeSeconds,[4,4]);
  assert.equal(p.etaSeconds,16);assert.deepEqual(p.etaRangeSeconds,[16,16]);assert.match(result.summary,/recent measured pace.*16 seconds/);
  const lastProgress=p.lastProgressAt;
  // A different accepted review invalidates a solo-lane wall estimate.
  const competitor=f.queue.start({pgn,permitted:true,pageSize:2},{nodes:8000},()=>null);
  assert.equal(f.read().operationProgress.etaSeconds,null);assert.equal(f.read().operationProgress.remainingProcessingSeconds,4);
  f.queue.control({reviewJobToken:competitor.reviewJobToken,action:'cancel'});
  assert.equal(f.read().operationProgress.etaSeconds,16);
  // Actual elapsed time subtracts from the estimate; wall-clock corrections
  // do not change monotonic duration or historical commit timestamp.
  f.advance(1000,90_000);
  p=f.read().operationProgress;assert.equal(p.etaSeconds,15);assert.equal(p.secondsSinceProgress,1);assert.equal(p.lastProgressAt,lastProgress);
  // Wait for an actual refusal. Estimates remain absent after admission
  // succeeds in this contended interval, until another verified commit.
  await until(f.read,r=>r.status==='waiting-engine');
  p=f.read().operationProgress;assert.equal(p.etaSeconds,null);assert.equal(p.queueContended,true);
  assert.equal(p.observedRatePerSecond,2);assert.equal(p.lastProgressAt,lastProgress);
  const fifth=await f.next(3500);
  p=f.read().operationProgress;assert.equal(p.phase,'active');assert.equal(p.etaSeconds,null);assert.equal(p.queueContended,true);
  result=await f.commit(fifth);
  p=result.operationProgress;assert.equal(p.completedUnits,10);assert.equal(p.measuredWallIntervalCount,4);
  // Three actual 4s intervals and one 5.5s interval; 8/17.5 units/s.
  assert.equal(p.observedWallRatePerSecond,.457);assert.equal(p.observedRatePerSecond,2);
  assert.equal(p.etaSeconds,14);assert.deepEqual(p.etaRangeSeconds,[12,17]);assert.equal(p.remainingProcessingSeconds,3);
  const sixth=await f.next(3000);
  p=f.read().operationProgress;assert.equal(p.phase,'active');assert.equal(p.etaSeconds,11);assert.equal(p.secondsSinceProgress,3);
  assert.match(f.read().summary,/recent measured pace/);
  await f.commit(sixth);
  for(let i=0;i<2;i++)result=await f.commit(await f.next(3000));
  const done=result.operationProgress;assert.equal(done.phase,'complete');assert.equal(done.completedUnits,16);assert.equal(done.etaSeconds,0);
  f.advance(50_000);assert.deepEqual(f.read().operationProgress,done,'completion freezes elapsed and active time');
  const fresh=f.queue.start({pgn,permitted:true,pageSize:2},{nodes:8000},()=>null);
  assert.equal(fresh.operationProgress.etaSeconds,null);assert.equal(fresh.operationProgress.measuredPageCount,0);
});

test('pause, resume, watchdog, failure and short-page retry never invent committed progress or wall pace',async t=>{
  const f=fixture(t);await fourPages(f);
  const first=f.read().operationProgress;assert.equal(first.etaSeconds,16);
  const attempt=await f.next(3000);f.advance(500);
  const paused=f.control('pause').operationProgress;
  assert.equal(paused.phase,'paused');assert.equal(paused.completedUnits,8);assert.equal(paused.etaSeconds,null);assert.equal(paused.measuredWallIntervalCount,0);
  assert.ok(attempt.runtime.signal.aborted);
  f.advance(250);attempt.succeed();await settle();
  const still=f.read().operationProgress;assert.equal(still.completedUnits,8);assert.equal(still.activeSeconds,4.75);assert.equal(still.lastProgressAt,first.lastProgressAt);
  f.advance(10000);const resumed=f.control('resume').operationProgress;
  assert.equal(resumed.phase,'queued');assert.equal(resumed.etaSeconds,null);assert.equal(resumed.measuredWallIntervalCount,0);
  const retry=await f.next(1000);f.advance(11_001);
  let p=f.read().operationProgress;
  assert.equal(p.phase,'stalled');assert.equal(p.completedUnits,8);assert.equal(p.etaSeconds,null);assert.equal(p.remainingProcessingSeconds,null);
  p=(await f.fail(retry,100)).operationProgress;
  assert.equal(p.phase,'waiting-engine');assert.equal(p.completedUnits,8);assert.equal(p.lastProgressAt,first.lastProgressAt);
  assert.equal(p.measuredPageCount,0,'old page-size throughput cannot qualify the reduced page size');
  assert.equal(p.measuredWallIntervalCount,0);assert.equal(p.observedRatePerSecond,null);assert.equal(p.retrying,true);
  const one=await f.next(1000);
  assert.equal(one.input.pageSize,1);assert.equal(one.input.continuation,'fixture:8');
  const partial=await f.commit(one,1000);assert.equal(partial.operationProgress.completedUnits,9);
  assert.equal(partial.operationProgress.observedRatePerSecond,1);assert.equal(partial.operationProgress.etaSeconds,null);
  const cancelled=f.control('cancel').operationProgress;
  assert.equal(cancelled.phase,'cancelled');assert.equal(cancelled.completedUnits,0);assert.equal(cancelled.lastProgressAt,null);
  assert.equal(cancelled.observedRatePerSecond,null);assert.equal(cancelled.etaSeconds,null);
});

test('variable cadence withholds wall ETA; bounded partial page commits only measured units and resets wall evidence',async t=>{
  const f=fixture(t,{total:20});
  await f.commit(await f.next(),1000);
  await f.commit(await f.next(),1000);
  await f.commit(await f.next(11_000),1000);
  let p=(await f.commit(await f.next(),1000)).operationProgress;
  assert.equal(p.measuredWallIntervalCount,3);assert.equal(p.etaSeconds,null);
  assert.equal(p.etaBasis,'recent-wall-pace-varies');assert.equal(p.remainingProcessingSeconds,6);
  p=(await f.commit(await f.next(3000),4000,1,'timeout')).operationProgress;
  assert.equal(p.completedUnits,9);assert.equal(p.measuredWallIntervalCount,0);
  assert.equal(p.measuredPageCount,5);assert.equal(p.comparablePageCount,4);
  assert.equal(p.observedRatePerSecond,1.125);assert.equal(p.etaSeconds,null);
});

test('partial prior cursor is unknown until verified; reaching its end is interrupted, not whole-game complete',async t=>{
  const f=fixture(t,{total:6,from:3,initial:2,pageSize:1});
  let p=f.start.operationProgress;assert.equal(p.completedUnits,2);assert.equal(p.remainingUnits,null);
  assert.equal(p.lastProgressAt,null);assert.equal(p.etaSeconds,null);
  p=(await f.commit(await f.next(),1000)).operationProgress;
  assert.equal(p.completedUnits,3);assert.equal(p.remainingUnits,1);assert.equal(p.etaSeconds,null);
  const end=await f.commit(await f.next(),1000),final=end.operationProgress;
  assert.equal(end.status,'partial');assert.equal(final.phase,'interrupted');
  assert.equal(final.completedUnits,4);assert.equal(final.totalUnits,6);assert.equal(final.remainingUnits,0);assert.equal(final.etaSeconds,null);
});

test('verified partial-start jobs never announce a full-game ETA, even with abundant stable wall intervals',async t=>{
  const f=fixture(t,{total:12,from:3,initial:2,pageSize:1});
  assert.equal(f.start.operationProgress.fullCoveragePossible,null);
  let result;
  for(let i=0;i<4;i++)result=await f.commit(await f.next(i?3000:0));
  const p=result.operationProgress;
  assert.equal(p.completedUnits,6);assert.equal(p.remainingUnits,4);assert.equal(p.unreviewedPrefixUnits,2);
  assert.equal(p.fullCoveragePossible,false);assert.equal(p.measuredWallIntervalCount,3);
  assert.equal(p.etaSeconds,null);assert.equal(p.etaBasis,'earlier-plies-unreviewed; only-tail-processing-estimate');
  assert.equal(p.remainingProcessingSeconds,4);assert.match(result.summary,/2 earlier half-moves remain unreviewed/);
});

test('exhausted retries distinguish a stalled checkpoint from active execution; automatic timeout pauses as interrupted',async t=>{
  const f=fixture(t,{total:4,pageSize:1});
  let r;
  for(let i=0;i<3;i++)r=await f.fail(await f.next(),100);
  assert.equal(r.status,'failed');assert.equal(r.operationProgress.phase,'stalled');assert.equal(r.canResume,true);assert.equal(r.operationProgress.completedUnits,0);
  assert.equal(r.operationProgress.observedRatePerSecond,null);assert.equal(r.operationProgress.etaSeconds,null);
  const resumed=f.control('resume');assert.equal(resumed.operationProgress.phase,'queued');
  f.advance(60*60_000+1);
  r=f.read();assert.equal(r.status,'paused');assert.equal(r.operationProgress.phase,'interrupted');assert.equal(r.canResume,true);
});

test('wall ETA disappears when the current commit interval outlasts the observed recent pace',async t=>{
  const f=fixture(t);await fourPages(f);
  assert.equal(f.read().operationProgress.etaSeconds,16);
  // Do not poll long enough for an admission denial. Even without a
  // competitor, an unexpectedly long elapsed interval invalidates the ETA.
  f.advance(4000);
  const p=f.read().operationProgress;
  assert.equal(p.phase,'queued');assert.equal(p.completedUnits,8);assert.equal(p.etaSeconds,null);
  assert.equal(p.etaBasis,'current-interval-exceeds-observed-pace');assert.equal(p.remainingProcessingSeconds,4);
});

test('actual HTTP MCP preserves progress schema, conversational guidance and controls when no engine evidence is available',async t=>{
  const extension=createOvernightConsumerExtension({learningSecret:'isolated unavailable-engine progress test'});
  const server=createConsumerHttp({enginePath:'/nonexistent/openchess-no-engine',extension,reviewNodes:8000,reviewsPerMinute:60});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const client=new Client({name:'review-progress-no-engine',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(()=>client.close());
  const call=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r));return r;};
  const first=await call('start_chess_game_review',{pgn,permitted:true,pageSize:1,verifySpecialMoves:false});
  const job=first.structuredContent,token=job.reviewJobToken,p=job.operationProgress;
  assert.equal(p.phase,'queued');assert.equal(p.completedUnits,0);assert.equal(p.etaSeconds,null);
  assert.match(first.content[0].text,/No reliable completion estimate yet/);
  const paused=await call('control_chess_game_review',{reviewJobToken:token,action:'pause'});
  assert.equal(paused.structuredContent.operationProgress.phase,'paused');assert.equal(paused.structuredContent.operationProgress.lastProgressAt,null);
  const resumed=await call('control_chess_game_review',{reviewJobToken:token,action:'resume'});
  assert.equal(resumed.structuredContent.operationProgress.phase,'queued');
  const status=await call('get_chess_game_review_status',{reviewJobToken:token});
  assert.equal(status.structuredContent.operationProgress.completedUnits,0);assert.equal(status.structuredContent.operationProgress.etaSeconds,null);
  const cancelled=await call('control_chess_game_review',{reviewJobToken:token,action:'cancel'});
  assert.equal(cancelled.structuredContent.operationProgress.phase,'cancelled');assert.equal(cancelled.structuredContent.operationProgress.observedRatePerSecond,null);
});

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
test('native HTTP MCP communicates verified advancing review checkpoints, dynamic duration and conversation-first progress',{skip:!enginePath,timeout:80_000},async t=>{
  const extension=createOvernightConsumerExtension({learningSecret:'isolated native progress test; no personal data'});
  const server=createConsumerHttp({enginePath,extension,reviewNodes:8000,reviewsPerMinute:60});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const client=new Client({name:'native-review-progress-test',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(()=>client.close());
  const call=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r));return r;};
  const r=await call('start_chess_game_review',{pgn,permitted:true,pageSize:2,verifySpecialMoves:false});
  let job=r.structuredContent,p=job.operationProgress;
  const token=job.reviewJobToken;
  assert.equal(p.phase,'queued');assert.equal(p.completedUnits,0);assert.equal(p.etaSeconds,null);
  let last=0,measured=false,estimated=false,withheld=false,partialFinding=false;
  const deadline=Date.now()+70_000;
  while(Date.now()<deadline&&job.status!=='complete'){
    // Follow the real controller polling guidance; the public gateway
    // shares a 30/min light-operation budget, not a busy polling loop.
    await wait(Math.max(3000,(job.pollAfterSeconds??5)*1000));
    const response=await call('get_chess_game_review_status',{reviewJobToken:token});
    job=response.structuredContent;p=job.operationProgress;
    assert.ok(p.completedUnits>=last);assert.equal(p.completedUnits,job.reviewCoverage.reviewedPlies);assert.equal(p.totalUnits,14);
    last=p.completedUnits;assert.ok(job.status!=='failed',JSON.stringify(job));
    if(p.completedUnits>0&&p.completedUnits<14&&job.review?.moveEvidence?.length)partialFinding=true;
    if(p.completedUnits>0&&p.observedRatePerSecond>0)measured=true;
    if(p.completedUnits>0&&p.completedUnits<14&&p.etaSeconds===null){
      assert.equal(typeof p.etaBasis,'string');assert.ok(p.etaBasis.length>0);withheld=true;
    }
    if(p.etaSeconds!==null&&p.etaSeconds>0&&p.completedUnits<12){
      estimated=true;assert.ok(p.measuredWallIntervalCount>=3);assert.match(response.content[0].text,/recent measured pace/);
    }
  }
  assert.equal(job.status,'complete');assert.equal(p.completedUnits,14);assert.equal(p.etaSeconds,0);assert.ok(job.continuation);
  assert.ok(measured&&partialFinding);
  // Actual CI hosts have variable speed and the observed interval may be
  // missed between polite status polls. Forcing a non-null guess would
  // contradict the estimator. Controlled-clock tests above require a real
  // conditional ETA exactly when the qualified measured intervals hold.
  assert.ok(estimated||withheld,'native progress provides an evidence-backed estimate or an explicit reason to withhold it');
});
