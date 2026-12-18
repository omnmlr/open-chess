import test from 'node:test';
import assert from 'node:assert/strict';
import {createPremiumReviewJobs} from '../src/premium-review-jobs.mjs';
import {createPremiumGameReviewer} from '../src/premium-game-review.mjs';
const pgn='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function pageReceipt({before=0,delta,total,from=1,nodes,tag='fixture',rows,criticalMoments=[]}){
 const reviewed=before+delta,through=from+reviewed-1,done=through===total,complete=done&&from===1;
 return {kind:'premium-game-review-page',gameFingerprint:tag,continuation:`${tag}:${reviewed}`,nextPly:done?null:through+1,complete,
  reviewCoverage:{totalPlies:total,reviewedPlies:reviewed,reviewedFromPly:from,reviewedThroughPly:through,complete,nodesPerSearch:nodes,specialVerification:'disabled'},
  moveEvidence:rows??Array.from({length:delta},(_,i)=>({ply:from+before+i,san:`ply-${from+before+i}`})),criticalMoments};
}
const failure=()=>Object.assign(Error('injected bounded page failure'),{code:'timeout'});
async function until(read,pred,timeout=8000){
 const end=Date.now()+timeout;
 while(Date.now()<end){const r=read();if(pred(r))return r;await wait(10);}
 throw Error('Review did not reach expected state');
}
test('background waits for shared budget, pauses/resumes, and finishes genuine review with retained individual move',{skip:!process.env.OPENCHESS_TEST_STOCKFISH},async t=>{
 const reviewer=createPremiumGameReviewer({secret:'local test only, sufficiently long'});
 const q=createPremiumReviewJobs({reviewer,pollMs:20});t.after(()=>q.close());
 let enabled=false,active=0,peak=0,admitted=0;
 const acquire=()=>{if(!enabled||active)return null;active++;peak=Math.max(peak,active);admitted++;return()=>{active--;};};
 const start=q.start({pgn,permitted:true,pageSize:2}, {enginePath:process.env.OPENCHESS_TEST_STOCKFISH,nodes:6000,timeoutMs:9000},acquire);
 const token=start.reviewJobToken,read=()=>q.status({reviewJobToken:token});
 const waiting=await until(read,x=>x.status==='waiting-engine');assert.equal(admitted,0);
 assert.equal(waiting.currentPageSize,2);assert.equal(waiting.recovery.totalPageFailures,0);
 assert.equal(q.control({reviewJobToken:token,action:'pause'}).status,'paused');
 enabled=true;await wait(50);assert.equal(admitted,0);
 q.control({reviewJobToken:token,action:'resume'});
 const final=await until(read,x=>x.status==='complete'||x.status==='failed');
 assert.equal(final.status,'complete',JSON.stringify(final));assert.equal(final.reviewCoverage.reviewedPlies,4);
 assert.equal(final.retainedMoveDetails,4);const detail=q.detail({reviewJobToken:token,ply:3}).move;assert.equal(detail.san,'g4');
 assert.ok(detail.explanationEvidence.played.san.length>=1);assert.equal(detail.explanationAt,undefined);assert.equal(peak,1);assert.equal(admitted,2);
 const resume=final.continuation;assert.ok(resume);assert.ok(reviewer.exportGame({continuation:resume,permitted:true}).completeReview);
 assert.equal(q.control({reviewJobToken:token,action:'cancel'}).status,'cancelled');assert.equal(q.detail({reviewJobToken:token,ply:3}).available,false);
});
test('queue validates completed game prior to engine and refuses unauthorized or guessed token',t=>{
 const q=createPremiumReviewJobs({reviewer:createPremiumGameReviewer(),pollMs:10});t.after(()=>q.close());
 assert.equal(q.start({pgn,permitted:false},{},()=>null).status,'unavailable');
 assert.throws(()=>q.start({pgn:'1. e4 *',permitted:true},{},()=>null));
 assert.equal(q.status({reviewJobToken:'x'.repeat(43)}).status,'unavailable');
});

test('cancel frees an active or paused slot immediately; completed results are reclaimable',async t=>{
 const reviewer={exportGame:()=>({pgn,totalPlies:1,annotatedPlies:0}),reviewPage:async()=>pageReceipt({total:1,delta:1})};
 const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>q.close());
 const start=()=>q.start({pgn,permitted:true},{},()=>()=>{});
 let ids=[];for(let i=0;i<3;i++)ids.push(start().reviewJobToken);assert.ok(ids.every(Boolean));
 for(const reviewJobToken of ids)await until(()=>q.status({reviewJobToken}),x=>x.status==='complete');
 const fresh=start();assert.ok(fresh.reviewJobToken,'terminal job must not block a new review');
 q.control({reviewJobToken:fresh.reviewJobToken,action:'cancel'});
 const again=start();assert.ok(again.reviewJobToken,'cancelled job must free memory slot immediately');
});


test('retained critical detail resolves its aggregate reference and obeys byte cap even after top moments change',async t=>{
 // Trusted reviewer fixture for queue retention only, not native chess evidence.
 let page=0;const reviewer={exportGame:()=>({pgn,totalPlies:4,annotatedPlies:0}),reviewPage:async()=>{
  page++;const bytes=page===4?1_600_000:800_000;
  const explanationEvidence={source:'retention-fixture',large:'x'.repeat(bytes),pivot:page};
  return pageReceipt({before:page-1,delta:1,total:4,rows:[{ply:page,explanationAt:'criticalMoments (same ply)'}],criticalMoments:[{ply:page,explanationEvidence}]});
 }};
 const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>q.close());
 const {reviewJobToken}=q.start({pgn,permitted:true},{},()=>()=>{});
 const final=await until(()=>q.status({reviewJobToken}),x=>x.status==='complete');
 assert.equal(final.retainedMoveDetails,1);assert.equal(q.detail({reviewJobToken,ply:1}).available,false);
 assert.equal(q.detail({reviewJobToken,ply:2}).available,false);assert.equal(q.detail({reviewJobToken,ply:4}).available,false);
 const retained=q.detail({reviewJobToken,ply:3});assert.equal(retained.available,true);
 assert.equal(retained.move.explanationEvidence.pivot,3);assert.equal(retained.move.explanationAt,undefined);
 assert.ok(Buffer.byteLength(JSON.stringify(retained.move))<1_500_000);
});


test('adaptive recovery shrinks 8→4→2→1 from a committed checkpoint without duplicate plies or changed search settings',async t=>{
 const total=11,calls=[];let releases=0,active=0;
 const reviewer={exportGame:()=>({pgn,totalPlies:total,annotatedPlies:0}),reviewPage:async(input,runtime)=>{
  const before=input.continuation?Number(input.continuation.split(':').at(-1)):0;
  calls.push({before,size:input.pageSize,nodes:runtime.nodes,timeoutMs:runtime.timeoutMs,backgroundPage:runtime.backgroundPage,continuation:input.continuation});
  assert.equal(active,1);if(before===8&&input.pageSize>1)throw failure();
  return pageReceipt({before,delta:Math.min(input.pageSize,total-before),total,nodes:runtime.nodes});
 }};
 const q=createPremiumReviewJobs({reviewer,pollMs:25});t.after(()=>q.close());
 const acquire=()=>{active++;return()=>{active--;releases++;};};
 const {reviewJobToken}=q.start({pgn,permitted:true,pageSize:8,verifySpecialMoves:false},{nodes:12000,timeoutMs:9000},acquire);
 const read=()=>q.status({reviewJobToken});
 const shrinking=await until(read,r=>r.status==='waiting-engine'&&r.currentPageSize===4);
 assert.equal(shrinking.reviewCoverage.reviewedPlies,8);assert.equal(shrinking.continuation,'fixture:8');
 assert.equal(shrinking.retainedMoveDetails,8);assert.match(shrinking.reason,/Reducing from 8 to 4/);
 assert.deepEqual(shrinking.recovery.lastReduction,{fromPageSize:8,toPageSize:4,checkpointReviewedPlies:8});
 assert.equal(q.detail({reviewJobToken,ply:8}).available,true);assert.equal(q.detail({reviewJobToken,ply:9}).available,false);
 const final=await until(read,r=>r.status==='complete'||r.status==='failed');
 assert.equal(final.status,'complete');assert.equal(final.currentPageSize,1);assert.equal(final.requestedPageSize,8);
 assert.equal(final.recovery.pageSizeReductions,3);assert.equal(final.recovery.totalPageFailures,3);assert.equal(final.recovery.consecutiveFailures,0);
 assert.deepEqual(calls.map(c=>[c.before,c.size]),[[0,8],[8,8],[8,4],[8,2],[8,1],[9,1],[10,1]]);
 assert.ok(calls.every(c=>c.nodes===12000&&c.timeoutMs===9000&&c.backgroundPage===true));
 assert.ok(calls.slice(1,5).every(c=>c.continuation==='fixture:8'));
 assert.equal(final.reviewCoverage.reviewedPlies,total);assert.equal(final.retainedMoveDetails,total);assert.equal(releases,calls.length);assert.equal(active,0);
 for(let ply=1;ply<=total;ply++)assert.equal(q.detail({reviewJobToken,ply}).move.ply,ply);
});

test('all failures exhaust exactly the bounded minimum-page attempts; explicit resume retains size and resets that checkpoint budget',async t=>{
 const sizes=[],inputs=[];let fail=true;
 const reviewer={exportGame:()=>({pgn,totalPlies:1,annotatedPlies:0}),reviewPage:async(input,runtime)=>{
  sizes.push(input.pageSize);inputs.push(input);if(fail)throw failure();
  return pageReceipt({delta:1,total:1,nodes:runtime.nodes});
 }};
 const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>q.close());
 const {reviewJobToken}=q.start({pgn,permitted:true,pageSize:8},{nodes:6000},()=>()=>{});
 const read=()=>q.status({reviewJobToken});
 const stalled=await until(read,r=>r.status==='failed');
 assert.deepEqual(sizes,[8,4,2,1,1,1]);assert.ok(inputs.every(x=>x.pgn===pgn&&!x.continuation));
 assert.equal(stalled.recovery.pageSizeReductions,3);assert.equal(stalled.recovery.minimumPageFailures,3);assert.equal(stalled.recovery.totalPageFailures,6);
 assert.equal(stalled.reviewCoverage.reviewedPlies,0);assert.equal(stalled.retainedMoveDetails,0);assert.equal(stalled.canResume,true);
 assert.equal(stalled.continuation,undefined);assert.match(stalled.reason,/one-move page after 3 attempts/);
 await wait(80);assert.equal(sizes.length,6); // no automatic polling loop after failure
 fail=false;const resumed=q.control({reviewJobToken,action:'resume'});assert.equal(resumed.currentPageSize,1);
 assert.equal(resumed.recovery.minimumPageFailures,0);
 const final=await until(read,r=>r.status==='complete');assert.equal(final.reviewCoverage.reviewedPlies,1);
 assert.deepEqual(sizes,[8,4,2,1,1,1,1]);assert.equal(final.recovery.totalPageFailures,6);
});

test('new background job starting at a prior sealed checkpoint retries only the missing move, never restarts the PGN',async t=>{
 const initial='fixture:3',calls=[];
 const reviewer={exportGame:({continuation})=>{assert.equal(continuation,initial);return {pgn,totalPlies:4,annotatedPlies:3}},reviewPage:async(input,runtime)=>{
  calls.push(input);assert.equal(input.continuation,initial);assert.equal(input.pgn,undefined);if(input.pageSize>1)throw failure();
  return pageReceipt({before:3,delta:1,total:4,nodes:runtime.nodes});
 }};
 const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>q.close());
 const started=q.start({continuation:initial,permitted:true},{nodes:6000},()=>()=>{});
 assert.equal(started.currentPageSize,4);assert.equal(started.requestedPageSize,4);assert.equal(started.reviewCoverage.reviewedPlies,3);
 const result=await until(()=>q.status({reviewJobToken:started.reviewJobToken}),r=>r.status==='complete');
 assert.deepEqual(calls.map(x=>x.pageSize),[4,2,1]);assert.equal(result.reviewCoverage.reviewedPlies,4);
 assert.equal(result.retainedMoveDetails,1);assert.equal(q.detail({reviewJobToken:started.reviewJobToken,ply:4}).move.ply,4);
 assert.equal(q.detail({reviewJobToken:started.reviewJobToken,ply:3}).available,false);
});

test('duplicate or non-contiguous returned page is rejected atomically as incompatible, not retried',async t=>{
 let calls=0;const reviewer={exportGame:()=>({pgn,totalPlies:4,annotatedPlies:0}),reviewPage:async(input,runtime)=>{
  calls++;if(calls===1)return pageReceipt({delta:2,total:4,nodes:runtime.nodes});
  return pageReceipt({before:2,delta:2,total:4,nodes:runtime.nodes,rows:[{ply:2},{ply:4}]});
 }};
 const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>q.close());
 const {reviewJobToken}=q.start({pgn,permitted:true,pageSize:2},{nodes:6000},()=>()=>{});
 const failed=await until(()=>q.status({reviewJobToken}),r=>r.status==='failed');
 assert.equal(failed.reviewCoverage.reviewedPlies,2);assert.equal(failed.continuation,'fixture:2');
 assert.equal(failed.retainedMoveDetails,2);assert.equal(failed.currentPageSize,2);assert.equal(failed.recovery.pageSizeReductions,0);
 assert.equal(failed.canResume,false);assert.equal(q.detail({reviewJobToken,ply:4}).available,false);
 assert.equal(q.control({reviewJobToken,action:'resume'}).status,'failed');await wait(60);assert.equal(calls,2);
});

test('pause during in-flight page discards late result without consuming attempt budget or lowering page size',async t=>{
 const calls=[];let finishFirst,entered=false;
 const reviewer={exportGame:()=>({pgn,totalPlies:2,annotatedPlies:0}),reviewPage:async(input,runtime)=>{
  calls.push({input,signal:runtime.signal});
  if(calls.length===1){entered=true;await new Promise(resolve=>{finishFirst=resolve;});}
  return pageReceipt({delta:2,total:2,nodes:runtime.nodes});
 }};
 const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>{finishFirst?.();q.close();});
 const {reviewJobToken}=q.start({pgn,permitted:true,pageSize:4},{nodes:6000},()=>()=>{});
 const read=()=>q.status({reviewJobToken});await until(()=>({entered}),x=>x.entered);
 assert.equal(q.control({reviewJobToken,action:'pause'}).status,'paused');assert.ok(calls[0].signal.aborted);
 finishFirst();await wait(30);const paused=read();assert.equal(paused.reviewCoverage.reviewedPlies,0);assert.equal(paused.currentPageSize,4);
 assert.equal(paused.recovery.totalPageFailures,0);assert.equal(paused.retainedMoveDetails,0);
 q.control({reviewJobToken,action:'resume'});const done=await until(read,r=>r.status==='complete');
 assert.deepEqual(calls.map(x=>x.input.pageSize),[4,4]);assert.equal(done.retainedMoveDetails,2);assert.equal(done.recovery.totalPageFailures,0);
});

test('real native 7-ply review recovers after an injected post-search pre-commit failure, retaining every move exactly once',{skip:!process.env.OPENCHESS_TEST_STOCKFISH},async t=>{
 const game='[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 1-0';
 const native=createPremiumGameReviewer({secret:'native adaptive review fixture key'}),calls=[],nativeReceipts=[];
 const reviewer={exportGame:native.exportGame,reviewPage:async(input,runtime)=>{
  calls.push({size:input.pageSize,continuation:input.continuation,nodes:runtime.nodes});
  const receipt=await native.reviewPage(input,runtime);nativeReceipts.push(receipt);
  // Controlled failure injection: the first actual native page completed,
  // but the queue never received/committed its receipt. Real recovery follows.
  if(calls.length===1)throw failure();return receipt;
 }};
 const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>q.close());
 const {reviewJobToken}=q.start({pgn:game,permitted:true,pageSize:8,verifySpecialMoves:false},{nodes:6000,enginePath:process.env.OPENCHESS_TEST_STOCKFISH,timeoutMs:9000},()=>()=>{});
 const final=await until(()=>q.status({reviewJobToken}),r=>r.status==='complete'||r.status==='failed',20_000);
 assert.equal(final.status,'complete',JSON.stringify(final));assert.equal(nativeReceipts[0].reviewCoverage.reviewedPlies,7);
 assert.deepEqual(calls.map(x=>x.size),[8,4,4]);assert.ok(calls.every(x=>x.nodes===6000));
 assert.equal(calls[0].continuation,undefined);assert.equal(calls[1].continuation,undefined);assert.equal(calls[2].continuation,nativeReceipts[1].continuation);
 assert.deepEqual(nativeReceipts.slice(1).flatMap(r=>r.moveEvidence.map(m=>m.ply)),[1,2,3,4,5,6,7]);
 assert.equal(final.reviewCoverage.reviewedPlies,7);assert.equal(final.retainedMoveDetails,7);
 assert.equal(final.recovery.totalPageFailures,1);assert.equal(final.recovery.pageSizeReductions,1);assert.equal(final.currentPageSize,4);
 assert.equal(final.reviewCoverage.nodesPerSearch,6000);assert.equal(native.exportGame({continuation:final.continuation,permitted:true}).annotatedPlies,7);
 for(let ply=1;ply<=7;ply++)assert.equal(q.detail({reviewJobToken,ply}).move.ply,ply);
});

test('bounded partial page with verified progress commits that progress and does not restart it',async t=>{
 const calls=[];const reviewer={exportGame:()=>({pgn,totalPlies:4,annotatedPlies:0}),reviewPage:async(input,runtime)=>{
  const before=input.continuation?Number(input.continuation.split(':').at(-1)):0;
  calls.push([before,input.pageSize]);return {...pageReceipt({before,delta:2,total:4,nodes:runtime.nodes}),stopReason:before===0?'timeout':null};
 }};
 const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>q.close());
 const {reviewJobToken}=q.start({pgn,permitted:true,pageSize:8},{nodes:6000},()=>()=>{});
 const final=await until(()=>q.status({reviewJobToken}),r=>r.status==='complete'||r.status==='failed');
 assert.equal(final.status,'complete');assert.deepEqual(calls,[[0,8],[2,8]]);
 assert.equal(final.currentPageSize,8);assert.equal(final.recovery.totalPageFailures,0);
 assert.equal(final.retainedMoveDetails,4);assert.equal(final.reviewCoverage.reviewedPlies,4);
});

test('complete or partial prior continuation can finish idempotently without duplicating its initial plies',async t=>{
 for(const [from,count,expect] of [[1,4,'complete'],[3,2,'partial']]){
  const reviewer={exportGame:()=>({pgn,totalPlies:4,annotatedPlies:count}),reviewPage:async(_,runtime)=>pageReceipt({before:count,delta:0,total:4,from,nodes:runtime.nodes})};
  const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>q.close());
  const {reviewJobToken}=q.start({continuation:'fixture:'+count,permitted:true},{nodes:6000},()=>()=>{});
  const final=await until(()=>q.status({reviewJobToken}),r=>['complete','partial','failed'].includes(r.status));
  assert.equal(final.status,expect);assert.equal(final.retainedMoveDetails,0);assert.equal(final.reviewCoverage.reviewedPlies,count);
  assert.equal(final.recovery.totalPageFailures,0);
 }
});


test('paused jobs expire twenty minutes after pause regardless of polling and saved continuation recovers after slot expiry',async t=>{
 let now=0,allowFirst=true,admissions=0;
 const reviewer={exportGame:({continuation})=>({pgn,totalPlies:2,annotatedPlies:continuation?Number(continuation.split(':').at(-1)):0}),
  reviewPage:async(input,runtime)=>{const before=input.continuation?Number(input.continuation.split(':').at(-1)):0;return pageReceipt({before,delta:1,total:2,nodes:runtime.nodes});}};
 const q=createPremiumReviewJobs({reviewer,now:()=>now,pollMs:10});t.after(()=>q.close());
 const acquire=()=>{if(!allowFirst||admissions)return null;admissions++;return()=>{};};
 const first=q.start({pgn,permitted:true,pageSize:1},{nodes:6000},acquire);
 const progressed=await until(()=>q.status({reviewJobToken:first.reviewJobToken}),r=>r.reviewCoverage.reviewedPlies===1);
 const saved=progressed.continuation;assert.equal(saved,'fixture:1');allowFirst=false;
 const never=()=>null;
 const others=[q.start({pgn,permitted:true},{nodes:6000},never),q.start({pgn,permitted:true},{nodes:6000},never)];
 const ids=[first,...others].map(j=>j.reviewJobToken);
 for(const id of ids){const paused=q.control({reviewJobToken:id,action:'pause'});assert.equal(paused.status,'paused');assert.equal(paused.pausedExpiresAt,new Date(20*60_000).toISOString());}
 assert.equal(q.status({reviewJobToken:others[0].reviewJobToken}).continuation,undefined);
 for(now of [5*60_000,10*60_000,19*60_000,20*60_000-1]){
  for(const id of ids){const polled=q.status({reviewJobToken:id});assert.equal(polled.status,'paused');assert.equal(polled.pausedExpiresAt,new Date(20*60_000).toISOString());}
  assert.equal(q.start({pgn,permitted:true},{nodes:6000},never).status,'unavailable');
 }
 now=20*60_000;for(const id of ids)assert.equal(q.status({reviewJobToken:id}).status,'unavailable');
 assert.equal(q.control({reviewJobToken:ids[1],action:'resume'}).status,'unavailable');
 // Paused input that never committed a page has no continuation. Resubmit
 // its PGN if desired; a previously saved authenticated continuation instead
 // starts directly at its missing half-move.
 const restarted=q.start({continuation:saved,permitted:true,pageSize:1},{nodes:6000},()=>()=>{});
 assert.equal(restarted.reviewCoverage.reviewedPlies,1);
 const done=await until(()=>q.status({reviewJobToken:restarted.reviewJobToken}),r=>r.status==='complete');
 assert.equal(done.reviewCoverage.reviewedPlies,2);assert.equal(done.retainedMoveDetails,1);
 assert.equal(q.detail({reviewJobToken:restarted.reviewJobToken,ply:2}).available,true);
});

test('a deliberate resume followed by a new pause starts a new absolute pause window, repeated pause does not',t=>{
 let now=0;const reviewer={exportGame:()=>({pgn,totalPlies:1,annotatedPlies:0}),reviewPage:async()=>{throw Error('not admitted');}};
 const q=createPremiumReviewJobs({reviewer,now:()=>now,pollMs:10});t.after(()=>q.close());
 const {reviewJobToken}=q.start({pgn,permitted:true},{},()=>null);
 q.control({reviewJobToken,action:'pause'});now=10*60_000;
 assert.equal(q.control({reviewJobToken,action:'pause'}).pausedExpiresAt,new Date(20*60_000).toISOString());
 assert.equal(q.control({reviewJobToken,action:'resume'}).status,'queued');
 assert.equal(q.control({reviewJobToken,action:'pause'}).pausedExpiresAt,new Date(30*60_000).toISOString());
 now=20*60_000;assert.equal(q.status({reviewJobToken}).status,'paused');
 now=30*60_000;assert.equal(q.status({reviewJobToken}).status,'unavailable');
});

test('native background singleton does not trigger foreground all-root enhancement for an ordinary best choice',{skip:!process.env.OPENCHESS_TEST_STOCKFISH},async()=>{
 const runtime={enginePath:process.env.OPENCHESS_TEST_STOCKFISH,nodes:12000,timeoutMs:10000};
 const seed=await createPremiumGameReviewer().reviewPage({pgn:'[Result "1-0"]\n\n1. e4 1-0',permitted:true,verifySpecialMoves:false,pageSize:1},runtime);
 if(!/Stockfish 19\b/.test(seed.engine))return;
 const game=`[Result "1-0"]\n\n1. ${seed.moveEvidence[0].best.san} 1-0`;
 const calls=[],reviewer=createPremiumGameReviewer({confirmCandidates:async x=>{calls.push(x.candidates.length);throw Error('controlled confirmation stop');}});
 const direct=await reviewer.reviewPage({pgn:game,permitted:true,pageSize:1},runtime);
 assert.equal(direct.moveEvidence[0].quality.category,'best');assert.deepEqual(calls,[20]);
 const background=await reviewer.reviewPage({pgn:game,permitted:true,pageSize:1},{...runtime,backgroundPage:true});
 assert.deepEqual(calls,[20]);assert.equal(background.moveEvidence[0].quality.category,'best');
 assert.equal(background.reviewCoverage.nodesPerSearch,direct.reviewCoverage.nodesPerSearch);
 assert.equal(background.reviewCoverage.specialVerification,direct.reviewCoverage.specialVerification);
});

test('absolute pause TTL also begins when a bounded background run automatically pauses',t=>{
 let now=0;const reviewer={exportGame:()=>({pgn,totalPlies:1,annotatedPlies:0}),reviewPage:async()=>{throw Error('not admitted');}};
 const q=createPremiumReviewJobs({reviewer,now:()=>now,pollMs:10});t.after(()=>q.close());
 const {reviewJobToken}=q.start({pgn,permitted:true},{},()=>null);
 now=60*60_000+1;const paused=q.status({reviewJobToken});assert.equal(paused.status,'paused');
 assert.equal(paused.pausedExpiresAt,new Date(now+20*60_000).toISOString());assert.match(paused.reason,/bounded background session ended/);
 now+=19*60_000;assert.equal(q.status({reviewJobToken}).status,'paused');
 now+=60_000;assert.equal(q.status({reviewJobToken}).status,'unavailable');
});
