import test from 'node:test';
import assert from 'node:assert/strict';
import {createPremiumGameReviewer} from '../../src/premium-game-review.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const pg='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const secret='fixture reviewer admission baseline only';
const runtime={enginePath,nodes:6000,timeoutMs:10000};
const options={permitted:true,verifySpecialMoves:false,pageSize:2};

test('legacy reviewer resumes under same cap without extra search path',
  {skip: !enginePath && 'Set OPENCHESS_TEST_STOCKFISH to a verified native engine'}, async()=>{
    let specials=0;
    const review=()=>createPremiumGameReviewer({secret,confirmCandidates:async()=>{
      specials++;assert.fail('special search path must not dispatch');
    }});
    const first=await review().reviewPage({...options,pgn:pg},runtime);
    assert.equal(first.nextPly,3);
    await assert.rejects(review().reviewPage({...options,continuation:first.continuation},
      {...runtime,nodes:7000}),{code:'review_profile_changed'});
    const second=await review().reviewPage({...options,continuation:first.continuation},runtime);
    assert.equal(second.complete,true);
    assert.equal(first.gameFingerprint,second.gameFingerprint);
    for(const page of [first,second]){
      assert.equal(page.stopReason,null);
      assert.equal(page.resources.specialVerification,null);
      assert.equal(page.resources.higherBudgetSpecialRecheck,null);
      const {searches,requestedNodes}=page.resources.page;
      assert.ok(searches>0&&searches<=4);
      assert.ok(requestedNodes<=searches*6000);
      assert.deepEqual(Object.keys(page.resources).sort(),['higherBudgetSpecialRecheck','page','specialVerification']);
    }
    assert.equal(specials,0);
});
