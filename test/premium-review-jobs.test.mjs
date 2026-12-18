import test from 'node:test';
import assert from 'node:assert/strict';
import {createPremiumReviewJobs} from '../src/premium-review-jobs.mjs';
import {createPremiumGameReviewer} from '../src/premium-game-review.mjs';
const pgn='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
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
 await until(read,x=>x.status==='waiting-engine');assert.equal(admitted,0);
 assert.equal(q.control({reviewJobToken:token,action:'pause'}).status,'paused');
 enabled=true;await wait(50);assert.equal(admitted,0);
 q.control({reviewJobToken:token,action:'resume'});
 const final=await until(read,x=>x.status==='complete'||x.status==='failed');
 assert.equal(final.status,'complete',JSON.stringify(final));assert.equal(final.reviewCoverage.reviewedPlies,4);
 assert.equal(final.retainedMoveDetails,4);assert.equal(q.detail({reviewJobToken:token,ply:3}).move.san,'g4');assert.equal(peak,1);assert.equal(admitted,2);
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
 const reviewer={exportGame:()=>({pgn,totalPlies:1,annotatedPlies:0}),reviewPage:async()=>({kind:'premium-game-review-page',continuation:'sealed-fixture',reviewCoverage:{totalPlies:1,reviewedPlies:1,complete:true},complete:true,nextPly:null,moveEvidence:[]})};
 const q=createPremiumReviewJobs({reviewer,pollMs:10});t.after(()=>q.close());
 const start=()=>q.start({pgn,permitted:true},{},()=>()=>{});
 let ids=[];for(let i=0;i<3;i++)ids.push(start().reviewJobToken);assert.ok(ids.every(Boolean));
 for(const reviewJobToken of ids)await until(()=>q.status({reviewJobToken}),x=>x.status==='complete');
 const fresh=start();assert.ok(fresh.reviewJobToken,'terminal job must not block a new review');
 q.control({reviewJobToken:fresh.reviewJobToken,action:'cancel'});
 const again=start();assert.ok(again.reviewJobToken,'cancelled job must free memory slot immediately');
});
