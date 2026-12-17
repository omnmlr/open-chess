import {test} from 'node:test';
import assert from 'node:assert/strict';
import {curriculumCatalog} from '../src/curriculum-bank.mjs';
import {checkedBoard,pushUci,toUci} from '../src/rules.mjs';
import {startPractice,checkPractice,ConsumerPracticeError} from '../src/consumer-practice.mjs';

const code=target=>e=>e instanceof ConsumerPracticeError&&e.code===target;
const keys=['difficulty','exerciseId','goal','positions','summary'];
const answerFree=x=>assert.deepEqual(Object.keys(x).sort(),keys);

test('stateless difficulty choice and widget payload show only the exercise and plain goal',()=>{
  const begin=startPractice();
  answerFree(begin);
  assert.equal(begin.difficulty,'beginner');
  assert.equal(begin.positions.length,1);
  assert.deepEqual(Object.keys(begin.positions[0]).sort(),['fen','ply','turn']);
  assert.equal(begin.positions[0].ply,0);
  assert.match(begin.exerciseId,/^[a-f0-9]{32}$/);
  assert.match(begin.summary,/White to move/);
  checkedBoard(begin.positions[0].fen);
  const next=startPractice({previousExerciseId:begin.exerciseId});
  assert.notEqual(next.exerciseId,begin.exerciseId);
  assert.throws(()=>startPractice({difficulty:'beginner',skill:'endgame'}),code('no_matching_exercise'));
  assert.throws(()=>startPractice({difficulty:'learn'}),code('invalid_practice_options'));
  assert.throws(()=>startPractice({skill:'<img>'}),code('invalid_practice_options'));
});
test('known exact mate accepts every proven alternative and never returns solution keys',()=>{
  const item=startPractice({difficulty:'beginner',skill:'mate'});
  assert.equal(startPractice({difficulty:'beginner',skill:'mate'}).exerciseId,item.exerciseId);
  assert.equal(startPractice({difficulty:'beginner',skill:'mate',previousExerciseId:item.exerciseId}).repeated,true);
  const fixture=curriculumCatalog({track:'practice',audience:'beginner'}).find(x=>x.fen===item.positions[0].fen);
  for(const move of fixture.solutions){
    const verdict=checkPractice({exerciseId:item.exerciseId,move});
    assert.equal(verdict.correct,true);
    assert.deepEqual(Object.keys(verdict).sort(),['correct','exerciseId','feedback','move','playedSan']);
    assert.match(verdict.playedSan,/#$/);
  }
  const wrong=checkedBoard(fixture.fen).moves({verbose:true}).map(toUci).find(m=>!fixture.solutions.includes(m));
  const verdict=checkPractice({exerciseId:item.exerciseId,move:wrong});
  assert.equal(verdict.correct,false);
  for(const answer of fixture.solutions)assert.ok(!JSON.stringify(verdict).includes(answer));
});
test('advanced exact WDL result uses catalog outcomes independently of engine availability',()=>{
  const item=startPractice({difficulty:'advanced',skill:'endgame'});
  answerFree(item);
  const fixture=curriculumCatalog({track:'practice',audience:'advanced'}).find(x=>x.fen===item.positions[0].fen);
  assert.equal(fixture.proof.status,'pinned-syzygy-wdl-snapshot');
  for(const [move,wdl] of Object.entries(fixture.proof.moveWdl5)){
    assert.equal(checkPractice({exerciseId:item.exerciseId,move}).correct,wdl===fixture.proof.rootWdl5);
  }
});
test('bounds input lengths, forbids SAN and rejects illegal moves before grading',()=>{
  const x=startPractice({difficulty:'beginner',skill:'mate'});
  assert.throws(()=>checkPractice({exerciseId:'x'.repeat(10000),move:'e2e4'}),code('invalid_exercise_id'));
  assert.throws(()=>checkPractice({exerciseId:'0'.repeat(32),move:'e2e4'}),code('unknown_exercise'));
  assert.throws(()=>checkPractice({exerciseId:x.exerciseId,move:'Qg7#'}),code('invalid_move'));
  assert.throws(()=>checkPractice({exerciseId:x.exerciseId,move:'g6g6'}),code('illegal_move'));
  const b=checkedBoard(x.positions[0].fen);
  assert.throws(()=>pushUci(b,'g6g6'));
});
