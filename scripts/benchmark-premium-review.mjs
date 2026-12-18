// Reproduce end-to-end native premium review on factual historical games at
// two search budgets. This is a small convenience sample, not a quality
// calibration, performance SLA or proof of historical player strength.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createPremiumGameReviewer} from '../src/premium-game-review.mjs';
import {getTeachingGame} from '../src/teaching-games.mjs';
import {parsePgn} from '../src/history.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
if(!enginePath?.startsWith('/'))throw new Error('Set OPENCHESS_TEST_STOCKFISH to an independently verified native Stockfish path.');
const ids=['opera-1858','reti-tartakower-1910','rotlewi-rubinstein-1907','marshall-capablanca-1918'];
const budgets=[6000,12000],runs=[];
for(const nodes of budgets){
  for(const id of ids){
    const game=getTeachingGame({id});const total=game.game.plies;
    const start=performance.now(),secret='historical-fixture-benchmark-key-no-user-data';
    let continuation=null,reviewed=0,pages=0,maxBytes=0,maxToken=0,requestedNodes=0,reportedNodes=0,milliseconds=[];
    let result;
    do{
      // A new service object models process restart with the same configured
      // key (native engine itself starts fresh per bounded request).
      const startPage=performance.now();
      result=await createPremiumGameReviewer({secret}).reviewPage(
        {...(continuation?{continuation}:{pgn:game.pgn}),permitted:true,pageSize:8},
        {nodes,enginePath,timeoutMs:10000});
      const pageMs=Math.round(performance.now()-startPage);milliseconds.push(pageMs);
      assert.equal(result.fromPly,reviewed+1);assert.ok(result.moveEvidence.length>0);
      reviewed+=result.moveEvidence.length;pages++;assert.ok(pages<=total);
      maxBytes=Math.max(maxBytes,Buffer.byteLength(JSON.stringify(result)));
      maxToken=Math.max(maxToken,result.continuation.length);
      for(const receipt of Object.values(result.resources??{}))if(receipt){
        requestedNodes+=receipt.requestedNodes??0;reportedNodes+=receipt.reportedNodes??0;
      }
      continuation=result.continuation;
    }while(result.nextPly!==null);
    assert.ok(result.complete);assert.equal(reviewed,total);assert.equal(result.quality.coverage.analyzedPlies,total);
    const exported=createPremiumGameReviewer({secret}).exportGame({continuation,permitted:true});
    const original=parsePgn(game.pgn).games[0],roundtrip=parsePgn(exported.pgn).games[0];
    assert.deepEqual(roundtrip.plies,original.plies);assert.equal(roundtrip.result,original.result);
    const sides=Object.fromEntries(['white','black'].map(c=>{
      const s=result.quality.sides[c];
      return [c,{total:s.totalPlies,scored:s.eligibleScoredPlies,exactAbsoluteWdl:s.exactAbsoluteWdlScoredPlies,
        sameReturnedNoExactWdl:s.sameReturnedChoiceWithoutExactWdlPlies,forced:s.forcedPlies,unclassified:s.unclassifiedPlies,
        accuracyRms:s.accuracyRms,categories:s.categories,gameRating:s.gameRating.status}];
    }));
    const sorted=[...milliseconds].sort((a,b)=>a-b);
    runs.push({id,source:{title:game.source.title,locator:game.source.locator,url:game.source.url},engine:result.engine,nodes,total,reviewed,pages,
      maxResultBytes:maxBytes,maxContinuationChars:maxToken,wallMs:Math.round(performance.now()-start),
      medianPageMs:sorted[Math.floor(sorted.length/2)],maxPageMs:sorted.at(-1),requestedNodes,reportedNodes,sides,
      criticalMoments:result.criticalMoments.map(({ply,san,kind,category,expectedScoreLoss})=>({ply,san,kind,category,expectedScoreLoss})),
      exportedLegalPlies:roundtrip.plies.length});
  }
}
console.log(JSON.stringify({schema:1,platform:process.platform,arch:process.arch,node:process.version,
  note:'Verified historical scores in teaching catalog; not open-world model calibration or consumer host qualification. Actual native engine, eight-move bounded requests, service recreated each page with same test key; process wall-time on this host only. Special labels have independent bounded rechecks. Child process memory not measured.',
  runs},null,2));
