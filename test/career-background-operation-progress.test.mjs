import test from 'node:test';
import assert from 'node:assert/strict';
import {createCareerBackgroundJobs} from '../src/career-background-jobs.mjs';

const token='z'.repeat(43),base=Date.UTC(2026,11,18);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,tester){
  const deadline=Date.now()+2000;
  do{const x=fn();if(tester(x))return x;await wait(5);}while(Date.now()<deadline);
  assert.fail('Timed out waiting for controlled career background phase.');
}
const progress=(selectedGames=8,completedScannedGames=0)=>({kind:'career-engine-progress',ready:true,archiveRevision:1,archiveSnapshot:100,selectedGames,completedPages:0,completedScannedGames,matchingGamesSeen:0,matchingDecisionsSeen:0,sampledDecisionsInScan:0,measuredGames:0,uniqueMeasuredDecisions:0,finishedPageScan:false,nextCursor:null});
const scope={jobToken:token,maxPages:2,maxGames:8};
test('career operation measures committed active page throughput, excludes queue/pause and estimates only the active final page',async()=>{
  let clock=base,p=progress(),gate=true,attempt=0,releaseFirst,releaseSecond;
  const first=new Promise(r=>{releaseFirst=r;}),second=new Promise(r=>{releaseSecond=r;});
  const q=createCareerBackgroundJobs({now:()=>clock,pollMs:1});
  try{
    const started=await q.start(scope,{acquireBackgroundEngine:()=>gate?()=>{}:null},{
      read:async()=>structuredClone(p),sample:async(_scope,_ctx,opts)=>{
        attempt++;
        if(attempt===1){
          await first;clock+=4000;opts.beforeCommit();gate=false;
          p={...p,completedPages:1,completedScannedGames:4,measuredGames:2,uniqueMeasuredDecisions:3,nextCursor:{at:40,id:'g4'}};
        }else{
          await second;clock+=4000;opts.beforeCommit();
          p={...p,completedPages:2,completedScannedGames:8,measuredGames:3,uniqueMeasuredDecisions:5,finishedPageScan:true,nextCursor:null};
        }
        return {progress:structuredClone(p)};
      }
    });
    const key={careerAnalysisJobToken:started.careerAnalysisJobToken};
    assert.equal(started.operationProgress.phase,'queued');
    assert.equal(started.operationProgress.observedRatePerSecond,null);
    assert.equal(started.operationProgress.lastProgressAt,null);
    const running=await until(()=>q.status(key),x=>x.status==='running');
    assert.equal(running.operationProgress.etaSeconds,null);
    releaseFirst();
    const waiting=await until(()=>q.status(key),x=>x.status==='waiting-engine');
    assert.equal(waiting.operationProgress.phase,'waiting-engine');
    assert.equal(waiting.operationProgress.completedUnits,4);
    assert.equal(waiting.operationProgress.totalUnits,8);
    assert.equal(waiting.operationProgress.observedRatePerSecond,1);
    assert.equal(waiting.operationProgress.etaSeconds,null);
    assert.equal(waiting.operationProgress.remainingProcessingSeconds,4);
    assert.equal(waiting.operationProgress.lastProgressAt,new Date(base+4000).toISOString());
    clock+=60000;
    const later=q.status(key).operationProgress;
    assert.equal(later.elapsedSeconds,64);assert.equal(later.secondsSinceProgress,60);
    assert.equal(later.observedRatePerSecond,1);assert.equal(later.lastProgressAt,waiting.operationProgress.lastProgressAt);
    const pause=q.control({...key,action:'pause'}).operationProgress;
    assert.equal(pause.phase,'paused');assert.equal(pause.etaSeconds,null);assert.equal(pause.remainingProcessingSeconds,undefined);
    assert.equal(pause.lastProgressAt,waiting.operationProgress.lastProgressAt);
    clock+=10000;gate=true;q.control({...key,action:'resume'});
    const active=await until(()=>q.status(key),x=>x.status==='running'&&attempt===2);
    assert.equal(active.operationProgress.phase,'active');
    assert.equal(active.operationProgress.etaSeconds,4);
    assert.equal(active.operationProgress.observedRatePerSecond,1);
    clock+=12000;
    const stale=q.status(key).operationProgress;
    assert.equal(stale.etaSeconds,null);assert.equal(stale.completedUnits,4);
    assert.equal(stale.lastProgressAt,waiting.operationProgress.lastProgressAt);
    releaseSecond();
    const complete=await until(()=>q.status(key),x=>x.status==='complete');
    assert.equal(complete.operationProgress.completedUnits,8);
    assert.equal(complete.operationProgress.etaSeconds,0);
    assert.equal(complete.operationProgress.observedRatePerSecond,0.4);
    assert.equal(complete.operationProgress.elapsedSeconds,90);
  }finally{releaseFirst?.();releaseSecond?.();q.close();}
});
test('legacy count and uncertain progress never fabricate ETA/rate; reconciled commit may update last progress but not measured rate',async()=>{
  let clock=base,p=progress(20,null),attempts=0;
  const q=createCareerBackgroundJobs({now:()=>clock,pollMs:1});
  try{
    const started=await q.start(scope,{acquireBackgroundEngine:()=>()=>{}},{
      read:async()=>structuredClone(p),sample:async(_scope,_ctx,opts)=>{
        attempts++;clock+=5000;opts.beforeCommit();
        p={...p,completedPages:1,measuredGames:2,uniqueMeasuredDecisions:2,nextCursor:{at:10,id:'g4'}};
        throw Error('Injected lost atomic reply');
      }});
    const key={careerAnalysisJobToken:started.careerAnalysisJobToken};
    const partial=await until(()=>q.status(key),x=>x.status==='partial');
    assert.equal(partial.operationProgress.phase,'interrupted');
    assert.equal(partial.operationProgress.completedUnits,null);
    assert.equal(partial.operationProgress.totalUnits,20);
    assert.equal(partial.operationProgress.observedRatePerSecond,null);
    assert.equal(partial.operationProgress.etaSeconds,null);
    assert.equal(partial.operationProgress.lastProgressAt,new Date(base+5000).toISOString());
    assert.equal(partial.progress.measuredGames,2);assert.equal(partial.progressCurrent,true);
    assert.equal(attempts,1);
  }finally{q.close();}
});
test('known larger cohort cannot receive ETA within insufficient bounded session and no progress is stalled, not timeout progress',async()=>{
  let clock=base,p=progress(20),attempts=0;
  const q=createCareerBackgroundJobs({now:()=>clock,pollMs:1});
  try{
    const started=await q.start(scope,{acquireBackgroundEngine:()=>()=>{}},{
      read:async()=>structuredClone(p),sample:async(_s,_ctx,opts)=>{
        attempts++;clock+=4000;opts.beforeCommit();
        if(attempts===1)p={...p,completedPages:1,completedScannedGames:4,measuredGames:1,uniqueMeasuredDecisions:2,nextCursor:{at:10,id:'g4'}};
        return {progress:structuredClone(p)};
      }});
    const key={careerAnalysisJobToken:started.careerAnalysisJobToken};
    const partial=await until(()=>q.status(key),x=>x.status==='partial');
    assert.equal(partial.operationProgress.phase,'stalled');
    assert.equal(partial.operationProgress.completedUnits,4);
    assert.equal(partial.operationProgress.totalUnits,20);
    assert.equal(partial.operationProgress.etaSeconds,null);
    assert.equal(partial.operationProgress.observedRatePerSecond,1);
    assert.equal(partial.operationProgress.lastProgressAt,new Date(base+4000).toISOString());
    assert.equal(partial.operationProgress.elapsedSeconds,8);
  }finally{q.close();}
});
test('conditional wall estimate starts only after three consecutive commit intervals and resets on known shared-engine wait',async()=>{
  let clock=base,p=progress(24),attempts=0,gate=true;
  let settlePage,released=false;
  const q=createCareerBackgroundJobs({now:()=>clock,pollMs:10});
  try{
    const started=await q.start({jobToken:token,maxPages:6,maxGames:24},{acquireBackgroundEngine:()=>gate?()=>{}:null},{
      read:async()=>structuredClone(p),sample:async(_s,_ctx,opts)=>{
        attempts++;
        // Explicitly control each page's time and intervening scheduling
        // interval through the injected wall clock, not a synthetic ETA.
        if(attempts===5){await new Promise(r=>{settlePage=r;});released=true;}
        clock+=3000;opts.beforeCommit();
        p={...p,completedPages:attempts,completedScannedGames:attempts*4,measuredGames:attempts,uniqueMeasuredDecisions:attempts,
          nextCursor:{at:100-attempts,id:'g'+attempts}};
        if(attempts===5)gate=false;
        return {progress:structuredClone(p)};
      }});
    const key={careerAnalysisJobToken:started.careerAnalysisJobToken};
    const active=await until(()=>q.status(key),x=>x.status==='running'&&attempts===5);
    assert.equal(active.operationProgress.completedUnits,16);
    assert.equal(active.operationProgress.totalUnits,24);
    assert.equal(active.operationProgress.etaSeconds,6);
    assert.match(active.operationProgress.etaBasis,/consecutive completed commit intervals/);
    settlePage();
    const waiting=await until(()=>q.status(key),x=>x.status==='waiting-engine');
    assert.ok(released);assert.equal(waiting.operationProgress.etaSeconds,null);
    assert.equal(waiting.operationProgress.remainingProcessingSeconds,3);
  }finally{settlePage?.();q.close();}
});
