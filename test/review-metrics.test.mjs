import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreMoveQuality, summarizeMoveQuality, MOVE_QUALITY_CATEGORIES} from '../src/review-metrics.mjs';

function line(uci, points, {side='white', bound='exact', kind='cp', cp=10} = {}) {
  // All examples have integer half-per-mille WDL, with odd increments carried by draw.
  const units = Math.round(points * 2000);
  const draw = units % 2;
  const win = (units - draw)/2;
  return {uci, score:{kind,value:cp,bound,perspective:side},
    wdl:{win,draw,loss:1000-win-draw,units:'per-mille',perspective:side}};
}
function review(loss, {ply=1,side='white',preferred=false,bestPoints=.85,legalMoveCount=20}={}) {
  const uci=preferred?'e2e4':'d2d4';
  const best=line('e2e4',bestPoints,{cp:100,side});
  const played=preferred?{...best}:line(uci,bestPoints-loss,{cp:0,side});
  return {ply,side,uci,best,played,legalMoveCount,
    comparison:{status:preferred?'same-returned-move':'exact-estimates'}};
}
const compact = row => ({ply:row.ply,side:row.side,...scoreMoveQuality(row)});
test('precise thresholds are determined in half-per-mille expected score, not cp', () => {
  const cases = [[0,'excellent'],[.02,'excellent'],[.0205,'good'],[.05,'good'],
    [.0505,'inaccuracy'],[.10,'inaccuracy'],[.1005,'mistake'],[.20,'mistake'],[.2005,'blunder']];
  for(const [loss,category] of cases) {
    const q=scoreMoveQuality(review(loss));
    assert.equal(q.category,category);
    assert.equal(q.expectedScoreLoss,loss);
    assert.equal(q.accuracyEligible,true);
  }
  assert.equal(scoreMoveQuality(review(0,{preferred:true})).category,'best');
  // In a very decided position a large raw cp loss does not necessarily
  // constitute a consequential expected-score blunder.
  const row=review(.001,{bestPoints:.999});
  row.best.score.value=1800; row.played.score.value=450;
  assert.equal(scoreMoveQuality(row).category,'excellent');
});
test('missing, bounded, wrong POV and unstable ordering do not fabricate accuracy', () => {
  const rows=[
    {...review(.15),comparison:{status:'bounded'}},
    {...review(.1),best:{...review(.1).best,wdl:null}},
    {...review(.1),played:{...review(.1).played,wdl:{...review(.1).played.wdl,loss:-1}}},
    {...review(.1),played:{...review(.1).played,wdl:{...review(.1).played.wdl,perspective:'black'}}},
    {...review(.1),best:{...review(.1).best,score:{...review(.1).best.score,bound:'lowerbound'}}},
    {...review(.1),played:line('d2d4',.9,{cp:0})},
    {...review(.1),played:line('d2d4',.75,{cp:101})},
    {...review(.1),comparison:{status:'same-returned-move'}},
    {...review(0,{preferred:true}),played:line('e2e4',.84,{cp:100})},
  ];
  for(const row of rows){
    const q=scoreMoveQuality(row);
    assert.equal(q.category,'unclassified');
    assert.equal(q.expectedScoreLoss,null);
    assert.equal(q.moveAccuracy,null);
    assert.equal(q.accuracyEligible,false);
  }
  const unknown=review(.05);delete unknown.legalMoveCount;
  assert.equal(scoreMoveQuality(unknown).status,'classified-choice-count-unknown');
  assert.equal(scoreMoveQuality(unknown).accuracyEligible,false);
});
test('a forced legal move is a no-choice observation; black POV remains mover-relative', () => {
  const forced=scoreMoveQuality(review(0,{preferred:true,legalMoveCount:1}));
  assert.equal(forced.category,'forced');
  assert.equal(forced.accuracyEligible,false);
  assert.equal(forced.moveAccuracy,null);
  const black=scoreMoveQuality(review(.205,{ply:2,side:'black'}));
  assert.equal(black.category,'blunder');
  assert.equal(black.expectedScoreLoss,.205);
});
test('missed mate-in-one is an evidence flag; a harmless delayed mate is not a miss', () => {
  const row=review(.002,{bestPoints:1});row.tactical={kind:'missed-mate-in-one',legalMates:[{uci:'e2e4'}]};
  const q=scoreMoveQuality(row);
  assert.equal(q.category,'excellent');
  assert.ok(q.flags.includes('missed-mate-in-one'));
  const worse=review(.4,{bestPoints:1});worse.tactical=row.tactical;
  const loss=scoreMoveQuality(worse);
  assert.equal(loss.category,'miss');
  assert.equal(loss.evidence.underlyingCategory,'blunder');
});
test('great and brilliant require uniquely justified choice, independent confirmation and sacrifice evidence', () => {
  const row=review(0,{preferred:true,bestPoints:.75,legalMoveCount:3});
  const verified={alternatives:[line('d2d4',.55),line('g1f3',.54)],
    alternativesComplete:true,independentConfirmation:true,legalMoves:['e2e4','d2d4','g1f3']};
  assert.equal(scoreMoveQuality(row).category,'best');
  for(const options of [{...verified,alternativesComplete:false},{...verified,independentConfirmation:false},
    {...verified,alternatives:[verified.alternatives[0]]},
    {...verified,legalMoves:['e2e4','d2d4','f2f4']},
    {...verified,alternatives:[...verified.alternatives,verified.alternatives[0]]},
    {...verified,alternatives:[line('d2d4',.7),line('g1f3',.5)]},
    {...verified,alternatives:[line('d2d4',.8),line('g1f3',.5)]}]){
    assert.equal(scoreMoveQuality(row,options).category,'best');
  }
  assert.equal(scoreMoveQuality(row,verified).category,'great');
  const sacrifice={voluntary:true,opponentAcceptsInVerifiedLine:true,materialOfferedCp:300,
    reference:'Independent legal line verified by reviewer'};
  assert.equal(scoreMoveQuality(row,{...verified,sacrificeEvidence:{...sacrifice,voluntary:false}}).category,'great');
  assert.equal(scoreMoveQuality(row,{...verified,sacrificeEvidence:sacrifice}).category,'brilliant');
  // A deterministic complete legal scan can prove that just one move avoids
  // immediate mate, even without expensive forced-searching every choice.
  const proof={kind:'unique-avoid-mate-in-one',uniqueMove:'e2e4',alternativesCount:2,proof:'Two alternatives permit an immediate legal mate.'};
  assert.equal(scoreMoveQuality(row,{forcedTacticalProof:proof,independentConfirmation:true,legalMoves:verified.legalMoves}).category,'great');
  assert.equal(scoreMoveQuality(row,{forcedTacticalProof:{...proof,uniqueMove:'d2d4'},independentConfirmation:true,legalMoves:verified.legalMoves}).category,'best');
});
test('white/black accuracy uses RMS loss and excludes forced/unscorable/unknown/missing decisions', () => {
  const rows=[
    compact(review(0,{ply:1,preferred:true})),
    compact(review(.4,{ply:2,side:'black'})),
    compact(review(.4,{ply:3})),
    compact(review(0,{ply:4,side:'black',preferred:true,legalMoveCount:1})),
    {ply:6,side:'black',category:'unclassified',expectedScoreLoss:null,accuracyEligible:false},
  ];
  const out=summarizeMoveQuality(rows,{totalPlies:8});
  assert.equal(out.coverage.complete,false);
  assert.equal(out.coverage.missingPlies,3);
  const white=out.sides.white,black=out.sides.black;
  assert.equal(white.accuracyRms,71.72);
  assert.equal(white.meanExpectedScorePreserved,80);
  assert.equal(white.eligibleScoredPlies,2);
  assert.equal(white.notAnalyzedPlies,2);
  assert.equal(black.eligibleScoredPlies,1);
  assert.equal(black.forcedPlies,1);
  assert.equal(black.unclassifiedPlies,1);
  assert.equal(black.accuracyRms,60);
  assert.equal(black.sampleBased,true);
  assert.equal(white.gameRating.estimate,null);
  assert.equal(white.gameRating.status,'unavailable');
  assert.equal(Object.keys(white.categories).length,MOVE_QUALITY_CATEGORIES.length);
});
test('aggregation rejects duplicate, wrong-side, impossible and malformed receipts', () => {
  const row=compact(review(.04));
  for (const rows of [[row,row],[{...row,side:'black'}],[{...row,ply:5}],
    [{...row,expectedScoreLoss:NaN}],[{...row,category:'forced'}],
    [{...row,accuracyEligible:'true'}]]) {
    assert.throws(()=>summarizeMoveQuality(rows,{totalPlies:4}),TypeError);
  }
  const black=compact(review(.04,{side:'black'}));
  const out=summarizeMoveQuality([black],{totalPlies:1,startTurn:'black'});
  assert.equal(out.coverage.complete,true);
  assert.equal(out.sides.black.totalPlies,1);
  assert.equal(out.sides.white.totalPlies,0);
  assert.equal(out.sides.white.accuracyRms,null);
});

test('one identical returned choice has zero deviation even with bounded or absent absolute WDL', () => {
  const row=review(0,{preferred:true});
  row.best.score.bound='lowerbound';row.played.score={...row.best.score};
  const q=scoreMoveQuality(row);
  assert.equal(q.category,'best');
  assert.equal(q.status,'same-returned-choice-no-exact-wdl');
  assert.equal(q.expectedScoreLoss,0);
  assert.deepEqual(q.expectedScore,{best:null,played:null});
  assert.equal(q.accuracyEligible,true);
  const report=summarizeMoveQuality([{ply:1,side:'white',quality:q}],{totalPlies:1});
  assert.equal(report.sides.white.accuracyRms,100);
  assert.equal(report.sides.white.exactAbsoluteWdlScoredPlies,0);
  assert.equal(report.sides.white.sameReturnedChoiceWithoutExactWdlPlies,1);
  const noWdl={...row,best:{...row.best,wdl:null},played:{...row.played,wdl:null}};
  assert.equal(scoreMoveQuality(noWdl).category,'best');
  for(const corrupt of [
    {...row,played:{...row.played,score:{...row.played.score,value:row.played.score.value+1}}},
    {...row,played:{...row.played,wdl:{...row.played.wdl,draw:-1}}},
    {...row,played:{...row.played,wdl:null}},
    {...row,comparison:{status:'bounded'}},
    {...row,best:{...row.best,depth:8},played:{...row.played,depth:7}}
  ]) {
    assert.equal(scoreMoveQuality(corrupt).category,'unclassified');
    assert.equal(scoreMoveQuality(corrupt).expectedScoreLoss,null);
  }
});

test('score-loss classes are monotonically ordered on every half-per-mille step, symmetric by mover', () => {
  const order=['excellent','good','inaccuracy','mistake','blunder'];
  let previous=-1;
  for(let units=0;units<=2000;units++){
    const loss=units/2000;
    const w=scoreMoveQuality(review(loss,{bestPoints:1}));
    const b=scoreMoveQuality(review(loss,{bestPoints:1,side:'black'}));
    const rank=order.indexOf(w.category);
    assert.ok(rank>=previous,JSON.stringify({units,rank,previous}));
    assert.equal(w.category,b.category);
    assert.equal(w.expectedScoreLoss,loss);
    assert.equal(b.expectedScoreLoss,loss);
    assert.equal(w.moveAccuracy,b.moveAccuracy);
    assert.ok(w.moveAccuracy>=0&&w.moveAccuracy<=100);
    previous=rank;
  }
});

test('unclassified reasons are finite and separate from forced, not analyzed, and scored plies', () => {
  const unstable={...review(.1,{ply:1}),comparison:{status:'unstable-search-order'}};
  const bounded={...review(.1,{ply:3}),comparison:{status:'bounded'}};
  const missing=review(.1,{ply:5}); missing.played.wdl=null;
  const forced=review(0,{ply:7,preferred:true,legalMoveCount:1});
  const old={ply:9,side:'white',category:'unclassified',accuracyEligible:false,expectedScoreLoss:null,status:'unresolved-search'};
  const unknown={...old,ply:11,status:'__proto__'};
  const sample=summarizeMoveQuality([unstable,bounded,missing,forced].map(compact)
    .concat(old,unknown,compact(review(.1,{ply:13}))),{totalPlies:15}).sides.white;
  assert.deepEqual(sample.unclassifiedReasons,{'unstable-search-order':1,'bounded-search':1,
    'missing-exact-wdl':1,'unresolved-search':1,other:1});
  assert.equal(sample.analyzedPlies,7); assert.equal(sample.totalPlies,8);
  assert.equal(sample.notAnalyzedPlies,1); assert.equal(sample.unclassifiedPlies,5);
  assert.equal(sample.forcedPlies,1); assert.equal(sample.eligibleScoredPlies,1);
  assert.equal(sample.accuracyCoverage.potentiallyEligibleChoices,7);
  assert.equal(sample.accuracyRms,90);
});
