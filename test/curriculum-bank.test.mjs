import {test} from 'node:test';
import assert from 'node:assert/strict';
import {curriculumCatalog} from '../src/curriculum-bank.mjs';
import {checkedBoard,pushUci,toUci} from '../src/rules.mjs';

const all=()=>[...curriculumCatalog(),...curriculumCatalog({track:'assessment'})];
const get=id=>all().find(x=>x.id===id);

test('both curriculum tracks cover all audiences without sharing position, family, provenance group or item id',()=>{
  for(const track of ['practice','assessment']){
    for(const audience of ['beginner','intermediate','advanced'])assert.ok(curriculumCatalog({track,audience}).length>=2);
  }
  const rows=all();
  for(const field of ['id','fen','familyId','sourceGroup'])assert.equal(new Set(rows.map(x=>x[field])).size,rows.length);
  for(const x of rows){
    assert.equal(x.family,x.familyId);
    assert.equal(Number.isInteger(x.difficulty),true);
    if(x.track==='assessment')assert.equal(x.kind,'diagnostic');
    assert.ok(x.prerequisites.every(k=>rows.some(r=>r.skill===k)));
  }
});

test('all exercises have a strict subset of canonical legal moves and match pinned answer evidence',()=>{
  for(const x of all()){
    const legal=checkedBoard(x.fen).moves({verbose:true}).map(toUci);
    assert.ok(x.solutions.length&&x.solutions.length<legal.length);
    assert.ok(x.solutions.every(m=>legal.includes(m)));
  }
  assert.deepEqual(get('oc2-castle-1').solutions,['e1g1']);
  assert.deepEqual(get('oc2-ep-2').solutions,['d4e3','f4e3']);
  assert.deepEqual(get('oc2-underpromotion-1').solutions,['b7a8n','b7b8n']);
  assert.deepEqual(get('oc2-defense-1').solutions,['a7b8']);
  assert.deepEqual(get('oc2-defense-2').solutions,['e5e4','e5f4','f5f6']);
});

test('beginner mate contrasts real checkmate with a real stalemate',()=>{
  const x=get('oc2-mate-contrast-1'), board=checkedBoard(x.fen);
  assert.equal(board.moves({verbose:true}).some(m=>{
    pushUci(board,toUci(m));const result=board.isStalemate();board.undo();return result;
  }),true);
  for(const m of x.solutions){
    pushUci(board,m);assert.equal(board.isCheckmate(),true);board.undo();
  }
});

test('CC0 setup move, all mate-two alternatives and immediate defense proof are reproducible',()=>{
  const cc=get('oc2-mate-two-1'), start=checkedBoard(cc.provenance.initialFen);
  pushUci(start,cc.provenance.setupUci);
  assert.equal(start.fen(),cc.fen);
  assert.deepEqual(cc.solutions,['a2e6']);
  assert.deepEqual(get('oc2-mate-two-2').solutions,['d1c1','d1c2']);
  const x=get('oc2-defense-1'), a=checkedBoard(x.fen);
  for(const {move,reply} of x.proof.refutations){pushUci(a,move);pushUci(a,reply);assert.equal(a.isCheckmate(),true);}
  const b=checkedBoard(x.fen);
  pushUci(b,x.solutions[0]);
  assert.ok(b.moves({verbose:true}).every(m=>!m.san.endsWith('#')));
});

test('tablebase snapshots cover every legal move and accept every WDL-preserving alternative',()=>{
  const rows=all().filter(x=>x.proof.status==='pinned-syzygy-wdl-snapshot');
  assert.equal(rows.length,13);
  for(const x of rows){
    assert.equal(x.proof.perspective,'root-side-to-move');
    assert.equal(x.proof.rootHalfmoveClock,0);
    const legal=checkedBoard(x.fen).moves({verbose:true}).map(toUci).sort();
    assert.deepEqual(Object.keys(x.proof.moveWdl5).sort(),legal);
    assert.deepEqual(legal.filter(m=>x.proof.moveWdl5[m]===x.proof.rootWdl5),x.solutions);
  }
  assert.deepEqual(get('oc2-rook-win-1').solutions,['h2h3','h8h5']);
  assert.deepEqual(get('oc2-rook-draw-2').solutions,['f2f4']);
  assert.deepEqual(get('oc2-pawn-win-1').solutions,['f6e5','f6f5','f6g5','g2g4']);
});

test('changing one returned key does not mutate later deliveries',()=>{
  const first=get('oc2-pawn-win-1');
  first.solutions.length=0;
  first.proof.moveWdl5.g2g4=5;
  first.provenance.type='fake';
  assert.ok(get('oc2-pawn-win-1').solutions.length);
  assert.equal(get('oc2-pawn-win-1').proof.moveWdl5.g2g4,2);
  assert.equal(get('oc2-pawn-win-1').provenance.type,'original-position');
  assert.throws(()=>curriculumCatalog({track:'secret'}),/Unknown/);
});
