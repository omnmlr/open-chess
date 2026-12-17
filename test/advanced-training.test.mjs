import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advancedTrainingCatalog,positionalStudyCatalog,comparePositionalStudy} from '../src/advanced-training.mjs';
import {checkedBoard,pushUci,toUci} from '../src/rules.mjs';
import {curriculumCatalog} from '../src/curriculum-bank.mjs';
import { createTrainingAssignment } from '../src/training-evidence.mjs';

const bank=()=>[...advancedTrainingCatalog(),...advancedTrainingCatalog({track:'assessment'})];
const sample=id=>bank().find(x=>x.id.endsWith(id));
test('nine original, unique rook exercise roots cover conversion, quiet defense, active checks and material transition',()=>{
 const rows=bank();
 assert.equal(rows.length,9);
 assert.equal(advancedTrainingCatalog().length,4);
 assert.equal(advancedTrainingCatalog({track:'assessment'}).length,5);
 assert.equal(advancedTrainingCatalog({audience:'intermediate'}).length,0);
 const existing=[...curriculumCatalog(),...curriculumCatalog({track:'assessment'})].filter(x=>!x.id.startsWith('oc2-advanced-'));
 for(const field of ['id','fen','familyId','sourceGroup'])
   assert.equal(new Set([...existing,...rows].map(x=>x[field])).size,existing.length+rows.length);
 assert.deepEqual(sample('pawn-tempo-wins').solutions,['h6h7']);
 assert.deepEqual(sample('quiet-rook-holds').solutions,['h1h3','h1h4']);
 assert.deepEqual(sample('single-check-holds').solutions,['f7a7']);
 assert.deepEqual(sample('capture-holds').solutions,['d2d6']);
 assert.deepEqual(sample('counterplay-wins').solutions,['h7f7']);
 assert.deepEqual(sample('king-activity-wins').solutions,['a5b4','a5b6']);
});

test('every exact item lists every legal root move and every WDL-preserving alternative',()=>{
 for(const item of bank()){
   const b=checkedBoard(item.fen);
   assert.equal(b.board().flat().filter(Boolean).length,5);
   assert.equal(b.fen().split(' ')[4],'0');
   const legal=b.moves({verbose:true}).map(toUci).sort();
   assert.deepEqual(Object.keys(item.proof.moveWdl5).sort(),legal);
   assert.deepEqual(legal.filter(m=>item.proof.moveWdl5[m]===item.proof.rootWdl5),item.solutions);
   assert.ok(legal.length>item.solutions.length&&item.solutions.length>0);
 }
});

test('objective does not reveal the technical answer or WDL map to assessment participants',()=>{
 const item=sample('blocking-with-rook');
 const {view}=createTrainingAssignment({id:'selected-supplement-exercise',playerScope:'scope',mode:'assessment',item,now:1});
 assert.equal(view.goal,'hold-draw');
 assert.notEqual(view.goal,item.motif);
 assert.equal(Object.hasOwn(view,'solutions'),false);
 assert.equal(Object.hasOwn(view,'proof'),false);
 assert.equal(Object.hasOwn(view,'motif'),false);
});

test('five positional lab alternative moves replay from exact shared roots without a grading key',()=>{
 const studies=positionalStudyCatalog();
 assert.equal(studies.length,5);
 for(const study of studies){
   const b=checkedBoard(study.initialFen);
   for(const move of study.moves)pushUci(b,move);
   assert.equal(b.fen(),study.fen);
   for(const c of study.candidates){assert.equal(pushUci(b,c.uci).san,c.san);b.undo();}
   assert.equal(study.condition,'analysis-not-graded');
   assert.equal(Object.hasOwn(study,'solutions'),false);
 }
});

test('positional comparison refuses unspecified authorization and unknown IDs before process launch',async()=>{
 await assert.rejects(comparePositionalStudy({id:'oc2-pos-iqp'}),/permitted/);
 await assert.rejects(comparePositionalStudy({id:'unknown',permitted:true}),/Unknown/);
});

test('real Stockfish runs bounded comparisons across all five positional labs',{
 skip:!process.env.OPENCHESS_TEST_STOCKFISH,timeout:60_000,
},async()=>{
 for(const lab of positionalStudyCatalog()){
   const result=await comparePositionalStudy({id:lab.id,permitted:true,nodes:30_000,enginePath:process.env.OPENCHESS_TEST_STOCKFISH});
   assert.equal(result.study.condition,'analysis-not-graded');
   assert.equal(result.position.fen,lab.fen);
   assert.deepEqual(result.lines.map(x=>x.plies[0].uci),lab.candidates.map(x=>x.uci));
   for(const x of result.engineEvidence.full.candidates){
     assert.equal(x.analysis.engine.limit.nodes,30_000);
     assert.ok(x.analysis.bestMoveEvidence.depth>0);
     assert.ok(['exact','upperbound','lowerbound'].includes(x.analysis.bestMoveEvidence.score.bound));
   }
 }
});
