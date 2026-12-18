import test from 'node:test';
import assert from 'node:assert/strict';
import {createCareerBackgroundJobs} from '../src/career-background-jobs.mjs';
const token='z'.repeat(43);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const eventually=async(fn,predicate,limit=1000)=>{const end=Date.now()+limit;do{const value=await fn();if(predicate(value))return value;await wait(5);}while(Date.now()<end);throw Error('Timed out waiting for controlled background state');};
const progress=()=>({kind:'career-engine-progress',ready:true,archiveRevision:1,archiveSnapshot:100,selectedGames:20,completedPages:0,completedScannedGames:0,matchingGamesSeen:0,matchingDecisionsSeen:0,sampledDecisionsInScan:0,measuredGames:0,uniqueMeasuredDecisions:0,finishedPageScan:false,nextCursor:null});
const scope={jobToken:token,maxPages:3,maxGames:12};
test('waiting, pause/resume/stop and bounded expiry never invent a page or acquire manual conflict',async()=>{
 let clock=1,acquireCalls=0;
 const q=createCareerBackgroundJobs({now:()=>clock,pollMs:10}),read=async()=>progress(),sample=async()=>assert.fail('No engine slot was granted.');
 const ctx={acquireBackgroundEngine:()=>{acquireCalls++;return null;}};
 try{
  const started=await q.start(scope,ctx,{read,sample}),key={careerAnalysisJobToken:started.careerAnalysisJobToken};
  assert.equal((await q.start({...scope,filters:{timeClasses:['blitz']}},ctx,{read,sample})).status,'unavailable');
  assert.equal(q.acquireManual(token),null);
  const waiting=await eventually(()=>q.status(key),r=>r.status==='waiting-engine');assert.equal(waiting.progress.completedPages,0);assert.equal(waiting.budget.attemptedPages,0);
  assert.equal(q.control({...key,action:'pause'}).status,'paused');assert.equal(q.control({...key,action:'resume'}).status,'queued');
  assert.equal(q.control({...key,action:'stop'}).status,'stopped');assert.equal(q.status(key).progress.measuredGames,0);
  const release=q.acquireManual(token);assert.equal(typeof release,'function');assert.equal((await q.start(scope,ctx,{read,sample})).status,'unavailable');release();
  const next=await q.start(scope,ctx,{read,sample}),nextKey={careerAnalysisJobToken:next.careerAnalysisJobToken};
  clock+=5*60_000+1;
  const expired=await eventually(()=>q.status(nextKey),r=>r.status==='partial');assert.equal(expired.budget.attemptedPages,0);assert.equal(expired.progress.measuredGames,0);assert.ok(acquireCalls>0);
 }finally{q.close();}
});
test('ambiguous atomic commit response is reconciled once; no automatic duplicate page retry',async()=>{
 const q=createCareerBackgroundJobs({pollMs:10});let p=progress(),attempts=0,released=0;
 try{
  const started=await q.start(scope,{acquireBackgroundEngine:()=>()=>{released++;}},{
   read:async()=>structuredClone(p),sample:async(_s,_ctx,opt)=>{
    attempts++;opt.beforeCommit();p={...p,completedPages:1,completedScannedGames:4,matchingGamesSeen:4,matchingDecisionsSeen:10,sampledDecisionsInScan:3,measuredGames:3,uniqueMeasuredDecisions:3,nextCursor:{at:10,id:'g4'}};
    throw Error('Injected lost response after atomic helper commit');
   }
  });
  const end=await eventually(()=>q.status({careerAnalysisJobToken:started.careerAnalysisJobToken}),r=>r.status==='partial');
  assert.equal(end.progress.completedPages,1);assert.equal(end.progress.measuredGames,3);assert.equal(end.progressCurrent,true);assert.equal(end.budget.attemptedPages,1);
  await wait(30);assert.equal(attempts,1);assert.equal(released,1);
 }finally{q.close();}
});

test('manual page releases an expired paused reservation without a status/start poll',async()=>{
 let clock=1;
 const q=createCareerBackgroundJobs({now:()=>clock,pollMs:10}),ctx={acquireBackgroundEngine:()=>null};
 const read=async()=>progress(),sample=async()=>assert.fail('No engine slot was granted.');
 try{
  const started=await q.start(scope,ctx,{read,sample}),key={careerAnalysisJobToken:started.careerAnalysisJobToken};
  assert.equal(q.control({...key,action:'pause'}).status,'paused');
  // Let the original scheduled tick exit while the paused job is still valid.
  await wait(25);
  assert.equal(q.acquireManual(token),null);
  clock+=5*60_000+1;
  const release=q.acquireManual(token);assert.equal(typeof release,'function');release();
  assert.equal(q.status(key).status,'partial');
 }finally{q.close();}
});
