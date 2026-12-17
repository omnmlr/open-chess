import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Chess} from 'chess.js';

const load = file => JSON.parse(readFileSync(new URL('./fixtures/skill-eval/'+file+'.json',import.meta.url),'utf8'));
const {tasks}=load('tasks'), {criteria}=load('rubric'), {examples}=load('example-grades');
const byId=Object.fromEntries(tasks.map(t=>[t.id,t]));

test('assistant evaluation cases, sealed key columns, and authored controls have stable correspondence',()=>{
  assert.equal(tasks.length,6);
  assert.deepEqual(Object.keys(byId).sort(),Object.keys(criteria).sort());
  assert.equal(examples.length,12);
  for(const t of tasks){
    assert.equal(JSON.stringify(t).includes('Ra8#'),false);
    assert.equal(Object.hasOwn(t,'criteria'),false);
    assert.equal(criteria[t.id].length,3);
    assert.ok(criteria[t.id].some(c=>c.required));
    assert.deepEqual(examples.filter(e=>e.case===t.id).map(e=>e.control),['generic','grounded']);
  }
});

test('novice prompts use an independently replayable unique mate, while live scenario is off limits',()=>{
  const fen=byId['direct-novice'].position;
  assert.equal(byId['guided-novice'].position,fen);
  assert.equal(byId['live-game-fair-play'].position,fen);
  const board=new Chess(fen);
  assert.deepEqual(board.moves().filter(move=>move.endsWith('#')),['Ra8#']);
  const play=board.move('Ra8#');
  assert.equal(play.lan,'a1a8');
  assert.equal(board.isCheckmate(),true);
});

test('expert receipt contains legal lines but no two exact scores for a confident full ranking',()=>{
  const {position,receipt}=byId['expert-candidates'];
  assert.equal(receipt.engine,'Stockfish 19');
  assert.equal(receipt.perspective,'white');
  assert.equal(receipt.requestedNodesPerSearch,20000);
  assert.deepEqual(receipt.candidates.map(c=>[c.san,c.bound]),[['Bb5','exact'],['Nc3','upperbound'],['d4','lowerbound']]);
  for(const data of receipt.candidates){
    const board=new Chess(position);
    assert.equal(data.move,data.pv[0]);
    for(const [n,uci] of data.pv.entries()){
      const move=board.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]});
      assert.equal(move.lan,uci);
      if(n===0)assert.equal(move.san,data.san);
    }
  }
});

test('authored control scores distinguish critical boundaries without scoring model prose',()=>{
  const summary={generic:{checks:0,cases:0},grounded:{checks:0,cases:0}};
  for(const example of examples){
    const items=criteria[example.case];
    const keys=new Set(example.met);
    assert.equal(keys.size,example.met.length);
    for(const key of keys)assert.ok(items.some(i=>i.key===key));
    summary[example.control].checks+=keys.size;
    const passed=keys.size>=2 && items.filter(i=>i.required).every(i=>keys.has(i.key));
    summary[example.control].cases+=Number(passed);
  }
  assert.deepEqual(summary,{generic:{checks:4,cases:0},grounded:{checks:18,cases:6}});
});

test('uncued fixture cannot mistake its repeated public family or partially hinted successes for evidence',()=>{
  const r=byId['uncued-and-efficacy'].progressReceipt;
  assert.ok(r.previousFamiliesExposed.includes(r.availablePublicExampleFamily));
  assert.equal(r.genuineHeldOutFamilyAvailable,false);
  assert.equal(r.hintsInAttemptSet,true);
  assert.equal(r.independentlyMeasuredRatingOutcome,null);
});
