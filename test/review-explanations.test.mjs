import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_POSITION} from 'chess.js';
import {explainReviewChoices,explainReviewChoicesBatch,summarizeAdvantageHandling,fitReviewExplanationBudget} from '../src/review-explanations.mjs';

const trace=(fen,playedLine,bestLine,quality)=>explainReviewChoices({fen,playedLine,bestLine,quality});
const find=(result,kind)=>result.played.events.find(e=>e.kind===kind);

test('a real legal fork connects both threatened squares to the actual identified queen captured later',()=>{
  const r=trace('8/4k3/3q4/8/8/4N3/8/K7 w - - 0 1',['e3f5','e7d7','f5d6']);
  const motif=find(r,'fork-geometry');
  assert.deepEqual(motif.targets.map(p=>p.square).sort(),['d6','e7']);
  assert.equal(motif.shownTargetCapture.san,'Nxd6');assert.equal(motif.shownTargetCapture.actorMaterialChangeSinceRootCp,900);
  assert.equal(motif.shownTargetCapture.immediateLegalRecaptureCount,0); // Automatic dead-position draw: no further legal play.
  assert.equal(r.played.terminal,'insufficient-material');
  assert.match(r.basis,/not forced profit/);
});

test('the opponent can execute a tactic after the recorded move; immediate recapture and negative root-relative material remain separate facts',()=>{
  const r=trace('k7/8/4n3/8/8/3Q4/P3K3/8 w - - 0 1',['a2a3','e6f4','e2d2','f4d3','d2d3']);
  const motif=find(r,'fork-geometry');
  assert.equal(motif.ply,2);assert.equal(motif.side,'black');assert.equal(motif.shownTargetCapture.san,'Nxd3');
  assert.equal(motif.shownTargetCapture.actorMaterialChangeSinceRootCp,900);
  assert.ok(motif.shownTargetCapture.recaptureExamples.includes('Kxd3'));
  assert.equal(r.played.nominalChangeCp,-600);
  assert.deepEqual(r.played.recaptureSequences,[{startPly:4,endPly:5,san:['Nxd3','Kxd3'],nominalChangeCp:-600}]);
});

test('skewer and pin facts show actual captures, but a recaptured pinning piece does not become a winning tactic',()=>{
  const skewer=trace('4q3/8/4k3/8/8/8/8/R6K w - - 0 1',['a1e1','e6f5','e1e8']);
  assert.equal(find(skewer,'king-skewer-geometry').shownTargetCapture.san,'Rxe8');
  const pin=trace('4k3/4n3/8/8/8/8/8/R6K w - - 0 1',['a1e1','e8d7','e1e7','d7e7']);
  assert.equal(find(pin,'absolute-pin-geometry').pinned.square,'e7');
  assert.ok(find(pin,'absolute-pin-geometry').shownTargetCapture.recaptureExamples.includes('Kxe7'));
  assert.equal(pin.played.nominalChangeCp,-200);
  assert.equal(pin.played.recaptureSequences[0].nominalChangeCp,-200);
  assert.doesNotMatch(JSON.stringify(pin),/winning tactic|forced gain/);
});

test('discovered attack geometry may expose the stationary attacker to capture rather than win a target',()=>{
  const result=trace('4k3/8/8/3q4/8/3N4/7K/3R4 w - - 0 1',['d3f4','d5d1']);
  const event=find(result,'discovered-attack-geometry');
  assert.deepEqual(event.attacker,{square:'d1',piece:'r'});assert.deepEqual(event.target,{square:'d5',piece:'q'});
  assert.equal(event.vacated,'d3');assert.equal(event.shownTargetCapture,undefined);
  assert.equal(result.played.nominalChangeCp,-500);assert.ok(result.played.forcingSteps.some(s=>s.san==='Qxd1'));
  const check=trace('4k3/8/8/8/8/8/4N3/4R2K w - - 0 1',['e2c3']);
  assert.deepEqual(find(check,'discovered-check').checkingSquares,['e1']);
});

test('false positive controls: a pinned knight fork is geometry, and a new occupant is not the original target',()=>{
  // Ne4 is a legal blocking response; once on e4 the knight is absolutely
  // pinned by e8 rook. It attacks d6 and f6 geometrically, not as legal captures.
  const pinned='k3r3/8/3q1r2/8/8/2N5/8/4K3 w - - 0 1';
  const r=trace(pinned,['c3e4']);assert.ok(find(r,'fork-geometry'));assert.equal(find(r,'fork-geometry').shownTargetCapture,undefined);
  assert.throws(()=>trace(pinned,['c3e4','f6f7','e4d6']));
  const swapped=trace('k7/2b5/3q3r/8/8/4N3/8/K7 w - - 0 1',['e3f5','d6c6','a1a2','c7d6','f5d6']);
  assert.deepEqual(find(swapped,'fork-geometry').targets.map(p=>p.square).sort(),['d6','h6']);
  assert.equal(find(swapped,'fork-geometry').shownTargetCapture,undefined);
  assert.equal(swapped.played.forcingSteps.at(-1).captured,'b');
});

test('line comparison uses identical horizons, exact scored loss and no fictitious policy/intent',()=>{
  const fen='k7/8/4n3/8/8/3Q4/P3K3/8 w - - 0 1';
  const p=['a2a3','e6f4','e2d2','f4d3','d2d3'],b=['e2d1'];
  let r=trace(fen,p,b,{accuracyEligible:true,expectedScoreLoss:.5});
  assert.equal(r.comparison.matchedPlies,1);assert.equal(r.comparison.nominalDifferenceCp,0);assert.equal(r.comparison.materialContrast,undefined);assert.equal(r.comparison.tacticalContrast,undefined);
  assert.equal(r.comparison.expectedScoreLoss,.5);
  r=trace(fen,p,['e2d1','e6c7','d3d8','a8a7','d8e7'],{accuracyEligible:false,expectedScoreLoss:.5});
  assert.equal(r.comparison.expectedScoreLoss,null);assert.equal(r.comparison.materialContrast,undefined);assert.equal(r.comparison.tacticalContrast,undefined);
  assert.ok(r.comparison.nominalDifferenceCp>=600);
  r=trace(fen,p,p.slice(0,1));assert.equal(r.alternative,null);assert.equal(r.comparison,null);
});

test('king pressure uses exact square changes and names newly attacking pieces; pawn shields are measured not rated',()=>{
  const r=explainReviewChoices({fen:DEFAULT_POSITION,moves:['f2f3','e7e5'],playedLine:['g2g4','d8h4'],bestLine:['g2g3']});
  const shield=r.played.firstMoveGeometryChanges.find(x=>x.kind==='king-front-pawns'&&x.side==='white');
  assert.equal(shield,undefined); // g pawn is not adjacent to king on e1
  assert.equal(r.played.terminal,'checkmate');
  const c=r.played.events.find(x=>x.kind==='checkmate');assert.equal(c.side,'black');
  const kingPressure=trace('8/4k3/3q4/8/8/4N3/8/K7 w - - 0 1',['e3f5']);
  const ring=kingPressure.played.firstMoveGeometryChanges.find(x=>x.kind==='king-ring');
  assert.deepEqual(ring.newlyAttackedExamples,[{square:'d6',from:['f5']}]);
  const move=trace(DEFAULT_POSITION,['f2f3']);
  assert.deepEqual(move.played.firstMoveGeometryChanges.find(x=>x.kind==='king-front-pawns').before,['d2','e2','f2']);
  assert.deepEqual(move.played.firstMoveGeometryChanges.find(x=>x.kind==='king-front-pawns').after,['d2','e2']);
});

test('advantage handling counts only exact comparable scored nonforced opportunities, distinguishes maintenance from relinquishment',()=>{
  const row=(ply,side,bestScore,playedScore,accuracyEligible=true)=>({ply,side,bestScore,playedScore,accuracyEligible});
  const r=summarizeAdvantageHandling([row(1,'white',.9,.88),row(2,'black',.6,.4),row(3,'white',.8,.50),row(4,'black',.82,.7),row(5,'white',.9,.3,false),row(6,'black',null,null),row(7,'white',.60,.10)],{totalPlies:12,result:'0-1'});
  assert.equal(r.reviewedPlies,7);assert.equal(r.totalPlies,12);assert.equal(r.completedGameResult,'0-1');
  assert.deepEqual(r.sides.white,{reviewed:4,exactComparable:3,advantageChoices:2,preserved:1,reduced:0,relinquished:1,relinquishedExamples:[{ply:3,best:.8,played:.5}],gaveOpponentAdvantage:1,gaveOpponentAdvantageExamples:[{ply:7,best:.6,played:.1}]});
  assert.equal(r.sides.black.advantageChoices,1);assert.equal(r.sides.black.reduced,1);assert.equal(r.sides.black.relinquished,0);
});


test('batch explanations match standalone historical replay with no fabricated move or duplicate root',()=>{
  const moves=['f2f3','e7e5','g2g4','d8h4'];
  const first={ply:1,playedLine:moves.slice(0,2),bestLine:['e2e4']},third={ply:3,playedLine:moves.slice(2),bestLine:['g2g3']};
  const r=explainReviewChoicesBatch({fen:DEFAULT_POSITION,moves,requests:[third,first]});
  assert.deepEqual([...r.keys()],[1,3]);
  assert.deepEqual(r.get(3),explainReviewChoices({fen:DEFAULT_POSITION,moves:moves.slice(0,2),playedLine:third.playedLine,bestLine:third.bestLine}));
  assert.throws(()=>explainReviewChoicesBatch({fen:DEFAULT_POSITION,moves,requests:[third,third]}));
  assert.throws(()=>explainReviewChoicesBatch({fen:DEFAULT_POSITION,moves,requests:[{...third,playedLine:['g2g3']}]}));
});

test('relative pins and value skewers are labeled as geometry only, distinct from a king pin or check',()=>{
  const pin=trace('4q1k1/8/8/8/4n3/8/8/R6K w - - 0 1',['a1e1']);
  const rel=find(pin,'relative-pin-geometry');assert.equal(rel.front.square,'e4');assert.equal(rel.behind.square,'e8');
  assert.equal(rel.shownTargetCapture,undefined);assert.equal(find(pin,'absolute-pin-geometry'),undefined);
  const skewer=trace('4r1k1/8/8/8/4q3/8/7K/R7 w - - 0 1',['a1e1']);
  assert.equal(find(skewer,'value-skewer-geometry').front.piece,'q');assert.equal(find(skewer,'king-skewer-geometry'),undefined);
  const files=pin.played.firstMoveGeometryChanges.find(x=>x.kind==='rook-on-open-file'&&x.side==='white');
  assert.deepEqual(files.appeared,['e1']);assert.deepEqual(files.disappeared,['a1']);
});

test('legal castling, en passant and promotion preserve replay identities and material arithmetic',()=>{
  const castle=trace('4k3/8/8/8/8/8/8/4K2R w K - 0 1',['e1g1']);
  assert.equal(castle.played.san[0],'O-O');assert.equal(castle.played.nominalChangeCp,0);
  assert.equal(find(castle,'discovered-check'),undefined);
  const ep=trace('4k3/8/8/3pP3/8/8/8/R3K3 w - d6 0 1',['e5d6']);
  assert.equal(ep.played.san[0],'exd6');assert.equal(ep.played.forcingSteps[0].captured,'p');assert.equal(ep.played.nominalChangeCp,100);
  const promotion=trace('4k3/P7/8/8/8/8/8/4K3 w - - 0 1',['a7a8q']);
  assert.equal(promotion.played.forcingSteps[0].promotion,'q');assert.equal(promotion.played.nominalChangeCp,800);
});


test('transport budget retains top legal lines before optional geometry, with complete token and metrics untouched',()=>{
  const full=trace('8/4k3/3q4/8/8/4N3/8/K7 w - - 0 1',['e3f5','e7d7','f5d6']);
  // Artificial padding tests the response budget, not legal/evaluation evidence.
  full.largeOptional='x'.repeat(16_000);
  const result={continuation:'y'.repeat(24_000),quality:{coverage:{totalPlies:1000}},existing:'z'.repeat(35_000),
    criticalMoments:Array.from({length:8},(_,i)=>({ply:i+1,explanationEvidence:structuredClone(full)})),
    moveEvidence:Array.from({length:8},(_,i)=>({ply:i+9,explanationEvidence:structuredClone(full)}))};
  fitReviewExplanationBudget(result);
  assert.ok(Buffer.byteLength(JSON.stringify(result))<80*1024);
  assert.equal(result.continuation.length,24_000);assert.equal(result.quality.coverage.totalPlies,1000);
  assert.ok(result.explanationCoverage.limited);assert.equal(result.explanationCoverage.total,16);
  for(const m of result.criticalMoments)assert.deepEqual(m.explanationEvidence.played.san,['Nf5+','Kd7','Nxd6']);
  assert.ok(result.criticalMoments[0].explanationEvidence.played.events.some(x=>x.shownTargetCapture?.san==='Nxd6'));
});
