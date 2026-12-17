import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Chess} from 'chess.js';
import {initRepertoire, rememberLine, listRepertoire, deleteRepertoireLine, exportRepertoire, eraseRepertoire} from '../src/repertoire.mjs';

const pathA=['g1f3','d7d5','g2g3','g8f6'];
const pathB=['g2g3','d7d5','g1f3','g8f6'];
const put = (db, name, side, moves, note) => rememberLine(db,{name,side,moves,note});
function local(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  initRepertoire(db);
  return db;
}

test('transposed paths retain separate original lines and next moves before display cap',t=>{
  const db=local(t);
  const a=put(db,'A','white',[...pathA,'f1g2'],'premature?\nReview opponent plans.');
  const b=put(db,'B','white',[...pathB,'c2c4'],'pressure d5');
  put(db,'C','black',[...pathA,'f1g2'],'expected White');
  const got=listRepertoire(db,{side:'white',moves:pathB,limit:1});
  assert.equal(got.truncated,true);
  assert.deepEqual(got.matches,[{id:a.id,name:'A',side:'white',fen:a.fen,moves:a.moves,note:a.note,ply:4,nextMove:'f1g2'}]);
  assert.deepEqual(got.alternatives,[{move:'c2c4',lines:1},{move:'f1g2',lines:1}]);
  assert.deepEqual(listRepertoire(db,{side:'white',moves:pathA}).matches.map(r=>r.id),[a.id,b.id]);
  const other=listRepertoire(db,{side:'black',moves:pathA});
  assert.deepEqual(other.alternatives,[]);
  assert.equal(other.matches[0].nextMove,'f1g2');
});

test('canonical keys ignore clocks, but retain castling and effective en passant',t=>{
  const db=local(t);
  const fen='4k3/8/8/3pP3/8/8/8/4K2R w K d6 0 2';
  const a=rememberLine(db,{name:'Capture', side:'white', fen, moves:['e5d6']});
  const b=rememberLine(db,{name:'Castle', side:'white', fen:fen.replace('d6 0','- 0'), moves:['e1g1']});
  const c=rememberLine(db,{name:'No castle', side:'white', fen:fen.replace('K d6','- -'), moves:['h1h7']});
  assert.deepEqual(listRepertoire(db,{fen:fen.replace('0 2','0 22')}).matches.map(x=>x.id),[a.id]);
  assert.deepEqual(listRepertoire(db,{fen:b.fen.replace('0 2','44 22')}).matches.map(x=>x.id),[b.id]);
  assert.deepEqual(listRepertoire(db,{fen:c.fen}).matches.map(x=>x.id),[c.id]);
});

test('retain separate notes and names; exact repeat idempotent; deletion, export and erase atomic',t=>{
  const db=local(t);
  const a=put(db,'A','white',pathA,'one'),b=put(db,'A','white',pathA,'two');
  assert.notEqual(a.id,b.id);
  assert.equal(put(db,'A','white',pathA,'one').inserted,false);
  assert.deepEqual(new Set(exportRepertoire(db).map(m=>m.note)),new Set(['one','two']));
  assert.equal(listRepertoire(db,{moves:pathA}).matches[0].nextMove,null);
  assert.equal(deleteRepertoireLine(db,a.id).deleted,true);
  assert.equal(deleteRepertoireLine(db,a.id).deleted,false);
  db.exec('BEGIN IMMEDIATE');
  assert.equal(eraseRepertoire(db).deleted,1);
  assert.equal(exportRepertoire(db).length,0);
  db.exec('ROLLBACK');
  assert.equal(exportRepertoire(db).length,1);
  assert.equal(listRepertoire(db,{moves:pathB}).matches[0].id,b.id);
});

test('bound inputs, require legal UCI, and reject spurious promotion/castling',t=>{
  const db=local(t);
  assert.throws(()=>put(db,'x','black',['e2e4q']),/Illegal repertoire move/);
  assert.throws(()=>put(db,'x','w',['e2e4']),/side/);
  assert.throws(()=>put(db,'x','white',[]),/requires at least/);
  assert.throws(()=>put(db,'x','white',['e4']),/Invalid repertoire move/);
  assert.throws(()=>put(db,'x','white',['e1g1']),/Illegal repertoire move/);
  assert.throws(()=>listRepertoire(db,{limit:0}),/limit/);
  assert.throws(()=>listRepertoire(db,{moves:null}),/move list/);
  assert.throws(()=>put(db,'😀'.repeat(65),'white',['e2e4']),/name/);
  assert.throws(()=>put(db,'x','white',['e2e4'],'a'.repeat(8193)),/note/);
  assert.throws(()=>deleteRepertoireLine(db,"'; DELETE FROM repertoire_lines;"),/line ID/);
  assert.deepEqual(exportRepertoire(db),[]);
});

test('query planner uses canonical lookup index; counts distinct lines without truncating search',t=>{
  const db=local(t);
  for(let i=0;i<36;i++) put(db,'Line '+i,'white',pathA);
  const query=db.prepare('EXPLAIN QUERY PLAN SELECT line_id FROM repertoire_positions WHERE position_key=?').all('test');
  assert.match(query.map(x=>x.detail).join(' '),/repertoire_positions_key/);
  const b=new Chess(); for(const m of pathB)b.move(m);
  const r=listRepertoire(db,{fen:b.fen(),limit:2});
  assert.equal(r.matches.length,2); assert.equal(r.truncated,true);
});

test('insertion fails atomically when occurrence index write fails',t=>{
  const db=local(t);
  db.exec("CREATE TRIGGER force_error BEFORE INSERT ON repertoire_positions WHEN NEW.ply=2 BEGIN SELECT RAISE(ABORT,'fault injection'); END");
  assert.throws(()=>put(db,'x','white',pathA),/fault injection/);
  assert.equal(exportRepertoire(db).length,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM repertoire_positions').get().n,0);
});
