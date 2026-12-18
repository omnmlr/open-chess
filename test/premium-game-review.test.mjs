import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPremiumGameReviewer,lichessPositionUrl,PREMIUM_REVIEW_LIMITS} from '../src/premium-game-review.mjs';
import {createConsumerLearning} from '../src/consumer-learning.mjs';
import {parsePgn} from '../src/history.mjs';
import {probeThreePieceEndgame} from '../src/local-three-piece-tablebase.mjs';
import {DEFAULT_POSITION} from 'chess.js';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const REAL={skip:!enginePath&&'Set OPENCHESS_TEST_STOCKFISH to a verified native Stockfish executable'};
const secret='fixture-only durable premium review secret';
const pgn='[White "PRIVATE_HEADER_CANARY"]\n[Black "PRIVATE_HEADER_CANARY_2"]\n[TimeControl "300+3"]\n[Result "0-1"]\n\n1. f3 {[%clk 0:04:54] PRIVATE_COMMENT_CANARY} e5 {[%clk 0:05:00]} 2. g4 {[%clk 0:04:46]} Qh4# {[%clk 0:04:58]} 0-1';
const profile={enginePath,nodes:12000,timeoutMs:10000};
const replaceChar=s=>(s[0]==='A'?'B':'A')+s.slice(1);
function customGame(fen,result,san){
  return `[SetUp "1"]\n[FEN "${fen}"]\n[Result "${result}"]\n\n${san} ${result}`;
}

test('export starts without engine, validates game result, strips arbitrary headers, and reconstructs exact legal position URL',()=>{
  const reviewer=createPremiumGameReviewer({secret});
  assert.throws(()=>reviewer.exportGame({pgn}),{code:'not_permitted'});
  assert.throws(()=>reviewer.exportGame({permitted:true,pgn:pgn.replaceAll('0-1','*')}),{code:'unfinished_game'});
  assert.throws(()=>reviewer.exportGame({permitted:true,pgn:pgn+'\n'+pgn}),{code:'invalid_pgn'});
  const result=reviewer.exportGame({pgn,permitted:true,atPly:2});
  assert.equal(result.annotatedPlies,0);assert.equal(result.completeReview,false);
  assert.equal(result.lichess.publicImportUrl,'https://lichess.org/paste');
  assert.match(result.lichess.note,/creates a public record/);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_/);
  const input=parsePgn(pgn).games[0],output=parsePgn(result.pgn).games[0];
  assert.deepEqual(output.plies,input.plies);assert.equal(output.result,input.result);
  assert.equal(result.selectedPosition.fen,input.plies[1].after);
  assert.equal(result.selectedPosition.history.startFen,input.startFen);
  assert.deepEqual(result.selectedPosition.history.moves,['f2f3','e7e5']);
  assert.equal(result.selectedPosition.lichessUrl,lichessPositionUrl(input.plies[1].after));
  assert.equal(lichessPositionUrl(DEFAULT_POSITION),'https://lichess.org/analysis/standard/'+DEFAULT_POSITION.replaceAll(' ','_'));
  assert.throws(()=>lichessPositionUrl(DEFAULT_POSITION+'?evil'),/FEN/);
});

test('fair-play permission, illegal game and damaged review token fail before engine invocation',async()=>{
  let called=false;
  const reviewer=createPremiumGameReviewer({secret,reviewPage:async()=>{called=true;throw Error();}});
  await assert.rejects(reviewer.reviewPage({pgn,permitted:false}),{code:'not_permitted'});
  await assert.rejects(reviewer.reviewPage({pgn:'1. e5 1-0',permitted:true}),{code:'invalid_pgn'});
  await assert.rejects(reviewer.reviewPage({continuation:'x'.repeat(100),permitted:true}),{code:'invalid_review_continuation'});
  await assert.rejects(reviewer.reviewPage({continuation:'x'.repeat(PREMIUM_REVIEW_LIMITS.continuationChars+1),permitted:true}),{code:'invalid_review_continuation'});
  assert.equal(called,false);
});

test('real premium review continues across key-preserving restart, exposes exact g4 mate error, and reports both sides and clocks',REAL,async()=>{
  let now=1_700_000_000_000;
  const first=await createPremiumGameReviewer({secret,now:()=>now}).reviewPage({pgn,permitted:true,pageSize:2},profile);
  assert.equal(first.nextPly,3);assert.equal(first.complete,false);assert.equal(first.quality.coverage.analyzedPlies,2);
  assert.equal(first.quality.sides.white.analyzedPlies,1);assert.equal(first.quality.sides.black.analyzedPlies,1);
  assert.doesNotMatch(JSON.stringify(first),/PRIVATE_/);
  assert.ok(first.continuation.length<PREMIUM_REVIEW_LIMITS.continuationChars);
  assert.ok(first.opening.searchedPrefixPlies<=32);
  assert.ok(first.evaluationGraph.points.length>0);
  const recovered=createPremiumGameReviewer({secret,now:()=>now});
  await assert.rejects(recovered.reviewPage({continuation:first.continuation,fromPly:2,permitted:true},profile),{code:'review_cursor_mismatch'});
  await assert.rejects(recovered.reviewPage({continuation:first.continuation,pgn:pgn.replace('0:04:54','0:04:50'),permitted:true},profile),{code:'different_game'});
  await assert.rejects(recovered.reviewPage({continuation:first.continuation,permitted:true},{...profile,nodes:14000}),{code:'review_profile_changed'});
  await assert.rejects(recovered.reviewPage({continuation:replaceChar(first.continuation),permitted:true},profile),{code:'invalid_review_continuation'});
  await assert.rejects(createPremiumGameReviewer().reviewPage({continuation:first.continuation,permitted:true},profile),{code:'invalid_review_continuation'});
  const full=await recovered.reviewPage({continuation:first.continuation,permitted:true,pageSize:2},profile);
  assert.equal(full.complete,true);assert.equal(full.nextPly,null);assert.equal(first.gameFingerprint,full.gameFingerprint);
  assert.equal(full.quality.coverage.analyzedPlies,4);assert.equal(full.quality.coverage.missingPlies,0);
  assert.equal(full.quality.sides.white.totalPlies,2);assert.equal(full.quality.sides.black.totalPlies,2);
  const critical=full.moveEvidence.find(x=>x.san==='g4');
  assert.equal(critical.tactical.kind,'played-move-allows-immediate-mate');
  assert.equal(critical.tactical.opponentMates[0].san,'Qh4#');
  assert.ok(full.criticalMoments.some(x=>x.san==='g4'&&x.position.fen===critical.position.fen));
  assert.equal(full.clocks.sides.white.elapsedObservations,1);
  assert.equal(full.clocks.sides.white.estimatedElapsedSeconds,11);
  assert.equal(full.clocks.sides.black.estimatedElapsedSeconds,5);
  assert.equal(full.quality.sides.white.gameRating.estimate,null);
  assert.equal(full.quality.sides.black.gameRating.estimate,null);
  assert.doesNotMatch(JSON.stringify(full),/PRIVATE_/);
  if(/Stockfish 19\b/.test(full.engine)){
    assert.equal(critical.quality.category,'blunder');
    assert.ok(critical.quality.expectedScoreLoss>.2);
    assert.equal(full.quality.sides.white.eligibleScoredPlies,2);
    assert.equal(full.quality.sides.black.eligibleScoredPlies,2);
  }
  const out=recovered.exportGame({continuation:full.continuation,permitted:true,atPly:2});
  assert.equal(out.annotatedPlies,4);assert.equal(out.completeReview,true);
  assert.match(out.pgn,/OpenChess .*played move allows immediate mate/);
  assert.doesNotMatch(out.pgn,/PRIVATE_/);
  assert.deepEqual(parsePgn(out.pgn).games[0].plies,parsePgn(pgn).games[0].plies);
  const done=await recovered.reviewPage({continuation:full.continuation,permitted:true},{...profile,enginePath:'/definitely-not-stockfish'});
  assert.equal(done.complete,true);assert.equal(done.moveEvidence.length,0);
  now+=PREMIUM_REVIEW_LIMITS.tokenTtlMs+1;
  assert.throws(()=>recovered.exportGame({continuation:full.continuation,permitted:true}),{code:'invalid_review_continuation'});
});

test('real page from a middle ply is never misrepresented as a complete game',REAL,async()=>{
  const r=await createPremiumGameReviewer().reviewPage({pgn,fromPly:3,pageSize:2,permitted:true},profile);
  assert.equal(r.nextPly,null);assert.equal(r.complete,false);assert.equal(r.quality.coverage.complete,false);
  assert.equal(r.quality.coverage.missingPlies,2);
  assert.equal(r.reviewCoverage.reviewedFromPly,3);
});

test('real bounded special verification distinguishes an exact tablebase-supported great choice from ordinary best',REAL,async()=>{
  // Composed KPK study, not a source player's game. At clock zero the local
  // independently verified Syzygy pack identifies one drawing move among five.
  const fen='8/5P2/7k/8/8/6K1/8/8 b - - 0 1';
  const table=probeThreePieceEndgame({fen,permitted:true});
  assert.equal(table.wdl5AtZero,0);assert.equal(table.moves.length,5);assert.deepEqual(table.referencePreservingMoves,['h6g7']);
  const game=customGame(fen,'1/2-1/2','1... Kg7');
  const reviewer=createPremiumGameReviewer({secret});
  const review=await reviewer.reviewPage({pgn:game,permitted:true,pageSize:1},profile);
  const r=review.moveEvidence[0];
  assert.equal(r.side,'black');assert.equal(r.phase,'endgame');assert.equal(review.quality.sides.white.totalPlies,0);
  assert.equal(r.quality.legalMoveCount,5);
  if(/Stockfish 19\b/.test(review.engine)){
    assert.equal(r.quality.category,'great');assert.equal(r.quality.evidence.alternativesExamined,4);
    assert.equal(r.specialVerification.status,'higher-budget-recheck-confirmed');
    assert.ok(r.specialVerification.depthRecheck.gap>=.18);
  }
  const ordinary=await reviewer.reviewPage({pgn:game,permitted:true,pageSize:1,verifySpecialMoves:false},profile);
  assert.notEqual(ordinary.moveEvidence[0].quality.category,'great');
});

test('real Stockfish verifies a brilliant candidate on a sourced CC0 position using every legal root and higher-budget recheck',REAL,async()=>{
  // Lichess CC0 puzzle 00Cwz; legal supplied puzzle continuation ending in
  // checkmate is a reconstructed completed study, not a player-strength sample.
  const puzzle=JSON.parse(readFileSync(new URL('../data/learning/lichess-mates-v1.json',import.meta.url),'utf8')).rows.find(x=>x.puzzleId==='00Cwz');
  assert.deepEqual(puzzle.sourceMoves.slice(1),['b8b1','c1b1','a3c2']);
  const game=customGame(puzzle.displayFen,'0-1','34... Rb1+ 35. Rxb1 Nc2#');
  const reference=parsePgn(game).games[0];assert.equal(reference.plies.length,3);
  const review=await createPremiumGameReviewer({secret}).reviewPage({pgn:game,permitted:true,pageSize:1},{...profile,nodes:6000});
  const r=review.moveEvidence[0];
  assert.equal(r.san,'Rb1+');assert.equal(r.quality.legalMoveCount,37);
  if(/Stockfish 19\b/.test(review.engine)){
    assert.equal(r.quality.category,'brilliant');
    assert.equal(r.quality.evidence.alternativesExamined,36);
    assert.equal(r.quality.evidence.sacrifice.materialOfferedCp,500);
    assert.equal(r.specialVerification.alternatives.length,37);
    assert.equal(r.specialVerification.status,'higher-budget-recheck-confirmed');
    assert.ok(r.specialVerification.depthRecheck.gap>=.18);
  }
  const size=Buffer.byteLength(JSON.stringify(review));assert.ok(size<96*1024);
});


test('review-to-practice rejects fabricated answer keys and serialized capabilities',()=>{
  const reviewer=createPremiumGameReviewer({secret}),learning=createConsumerLearning();
  assert.throws(()=>reviewer.createPracticeReceipt({pgn,permitted:false,ply:3}),{code:'not_permitted'});
  assert.throws(()=>reviewer.createPracticeReceipt({pgn,permitted:true,ply:3}),{code:'invalid_review_continuation'});
  assert.throws(()=>learning.startReviewPractice({reviewReceipt:{}}),{code:'invalid_review_practice_receipt'});
  assert.throws(()=>learning.startReviewPractice({reviewReceipt:{},solutions:['g2g3']}),{code:'INVALID_LEARNING_REQUEST'});
});

test('real review proves a defense and starts hidden familiar practice from a key-preserving restart',REAL,async()=>{
  const first=await createPremiumGameReviewer({secret}).reviewPage({pgn,permitted:true,pageSize:4},profile);
  const reviewer=createPremiumGameReviewer({secret}),learning=createConsumerLearning({secret});
  assert.throws(()=>reviewer.createPracticeReceipt({continuation:first.continuation,permitted:true,ply:2}),{code:'no_review_practice'});
  assert.throws(()=>reviewer.createPracticeReceipt({continuation:first.continuation,permitted:false,ply:3}),{code:'not_permitted'});
  assert.throws(()=>reviewer.createPracticeReceipt({continuation:replaceChar(first.continuation),permitted:true,ply:3}),{code:'invalid_review_continuation'});
  const receipt=reviewer.createPracticeReceipt({continuation:first.continuation,permitted:true,ply:3});
  assert.deepEqual(receipt,{});
  assert.throws(()=>learning.startReviewPractice({reviewReceipt:JSON.parse(JSON.stringify(receipt))}),{code:'invalid_review_practice_receipt'});
  let s=learning.startReviewPractice({reviewReceipt:receipt,minutes:5,timedSeconds:30});
  assert.equal(s.kind,'learning-step');assert.equal(s.personalPractice.familiar,true);assert.equal(s.personalPractice.ply,3);
  assert.equal(s.personalPracticeCoverage.gradableDrills,1);assert.match(s.personalPracticeCoverage.scope,/familiar practice/);
  assert.match(s.goal,/opponent has no immediate checkmate/);
  assert.doesNotMatch(JSON.stringify({...s,session:'[sealed]'}),/solutions|PRIVATE_/);
  s=learning.act({session:s.session,action:'move',move:'g2g4'});
  assert.equal(s.feedback.correct,false);assert.equal(s.feedback.legal,true);
  s=learning.act({session:s.session,action:'move',move:'g2g3'});
  assert.equal(s.feedback.correct,true);assert.match(s.feedback.message,/familiar completed-game position/);
  assert.equal(s.evidence.familiarCompletions,1);assert.equal(s.evidence.personalPracticeCompletions,1);
  assert.equal(s.evidence.independentFirstAttempts,0);assert.equal(s.evidence.assessmentFirstAttempts,0);
  const restored=createConsumerLearning({secret});
  assert.equal(restored.getEvidence({session:s.session}).personalPracticeCompletions,1);
});

test('real missed mating opportunity becomes a privately graded exercise with every legal mate accepted',REAL,async()=>{
  const missed=pgn.replace('Qh4#','Nc6');
  const reviewer=createPremiumGameReviewer({secret});
  const pages=await reviewer.reviewPage({pgn:missed,permitted:true,pageSize:3},profile);
  assert.throws(()=>reviewer.createPracticeReceipt({continuation:pages.continuation,permitted:true,ply:4}),{code:'no_review_practice'});
  const complete=await reviewer.reviewPage({continuation:pages.continuation,permitted:true},profile);
  assert.equal(complete.moveEvidence[0].tactical.kind,'missed-mate-in-one');
  const receipt=reviewer.createPracticeReceipt({continuation:complete.continuation,permitted:true,ply:4});
  const learning=createConsumerLearning({secret});
  let s=learning.startReviewPractice({reviewReceipt:receipt});
  assert.equal(s.personalPractice.ply,4);assert.match(s.goal,/checkmates the opponent/);
  assert.doesNotMatch(JSON.stringify({...s,session:'[sealed]'}),/Qh4|d8h4|solutions/);
  s=learning.act({session:s.session,action:'move',move:'b8c6'});assert.equal(s.feedback.correct,false);
  s=learning.act({session:s.session,action:'move',move:'d8h4'});
  assert.equal(s.feedback.correct,true);assert.equal(s.evidence.familiarCompletions,1);
  assert.equal(s.evidence.assessmentFirstAttempts,0);
});


test('real missed fork exposes exact named targets and capture, preserving earlier turning-point lines across review restart',REAL,async()=>{
  // Hand-constructed control: K+N versus K+Q, no source player identity.
  const fen='8/4k3/3q4/8/8/4N3/8/K7 w - - 0 1';
  const game=customGame(fen,'0-1','1. Kb2 Qc6 2. Nc2');
  const first=await createPremiumGameReviewer({secret}).reviewPage({pgn:game,permitted:true,pageSize:1,verifySpecialMoves:false},profile);
  const pivot=first.criticalMoments.find(m=>m.ply===1),r=first.moveEvidence[0];
  if(/Stockfish 19\b/.test(first.engine)){
    assert.equal(r.quality.category,'blunder');assert.equal(pivot.category,'blunder');
    const evidence=pivot.explanationEvidence;
    assert.equal(evidence.alternative.san[0],'Nf5+');
    const fork=evidence.alternative.events.find(e=>e.kind==='fork-geometry');
    assert.deepEqual(fork.targets.map(p=>p.square).sort(),['d6','e7']);
    assert.equal(fork.shownTargetCapture.san,'Nxd6');assert.equal(fork.shownTargetCapture.captured,'q');
    assert.ok(evidence.comparison.expectedScoreLoss>=.20);
    assert.equal(evidence.comparison.tacticalContrast.alternativeMoverEvents[0].captureSan,'Nxd6');
    assert.equal(r.explanationAt,'criticalMoments (same ply)');
    assert.ok(Number.isSafeInteger(evidence.achievedSearchDepth.alternative));
    const resumed=await createPremiumGameReviewer({secret}).reviewPage({continuation:first.continuation,permitted:true,pageSize:2},profile);
    assert.equal(resumed.complete,true);assert.equal(resumed.advantageHandling.reviewedPlies,3);
    assert.deepEqual(resumed.criticalMoments.find(m=>m.ply===1).explanationEvidence,evidence);
    assert.ok(Buffer.byteLength(JSON.stringify(resumed))<96*1024);
  }
});

test('real opponent fork exposes material consequences, legal recapture and opponent opportunity from one recorded move',REAL,async()=>{
  const fen='k7/8/4n3/8/8/3Q4/P3K3/8 w - - 0 1';
  const game=customGame(fen,'0-1','1. a3 Nf4+ 2. Kf1 Nxd3');
  const first=await createPremiumGameReviewer({secret}).reviewPage({pgn:game,permitted:true,pageSize:1,verifySpecialMoves:false},profile);
  if(/Stockfish 19\b/.test(first.engine)){
    assert.equal(first.moveEvidence[0].quality.category,'blunder');
    const e=first.criticalMoments[0].explanationEvidence;
    const fork=e.played.events.find(f=>f.kind==='fork-geometry'&&f.side==='black');
    assert.equal(fork.ply,2);assert.equal(fork.shownTargetCapture.san,'Nxd3');
    assert.ok(fork.shownTargetCapture.recaptureExamples.includes('Kxd3'));
    assert.equal(e.played.recaptureSequences[0].nominalChangeCp,-600);
    assert.ok(e.comparison.nominalDifferenceCp>=100);
    assert.match(e.comparison.materialContrast,/nominal material/);
    assert.equal(e.comparison.tacticalContrast.playedOpponentEvents[0].captureSan,'Nxd3');
    assert.equal(first.advantageHandling.sides.white.advantageChoices,1);
    assert.equal(first.advantageHandling.sides.white.relinquished,1);
  }
});
