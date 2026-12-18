import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {archivePlayedTime,initArchiveIndex,upsertArchiveGame,queryArchiveIds,explainArchiveQuery,iterateArchiveIds,localArchiveSnapshot,localArchivePage}
  from '../src/archive-index.mjs';

function base(db) {
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE games(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
    CREATE TABLE sources(source TEXT NOT NULL,external_id TEXT NOT NULL,
      game TEXT NOT NULL REFERENCES games ON DELETE CASCADE,
      PRIMARY KEY(source,external_id));
  `);
}
function init(db) {
  db.exec('BEGIN');
  try { initArchiveIndex(db); db.exec('COMMIT'); }
  catch (x) { db.exec('ROLLBACK'); throw x; }
}
function make(id,opts={}) {
  const {headers={},...rest}=opts;
  return {id,source:'pgn',result:'1-0',complete:true,plies:[{san:'e4'}],
    headers:{White:'Other',Black:'Other B',...headers},...rest};
}

test('legacy 10,001 rows backfill in bounded batches; old import remains newest by actual date and searchable after cap', () => {
  const dir=mkdtempSync(join(tmpdir(),'oc-archive-')); const file=join(dir,'old.sqlite');
  let db;
  try {
    db=new DatabaseSync(file); base(db); db.exec('BEGIN');
    const insert=db.prepare('INSERT INTO games VALUES (?,?)');
    const target=make('legacy-target',{playedAt:1_800_000_000_000,
      headers:{White:'  Ána  ', Opening:'Sicilian Defense',TimeControl:'600+5'}});
    insert.run(target.id,JSON.stringify(target));
    for(let i=0;i<10000;++i) {
      const g=make('later-import-'+i,{playedAt:1_700_000_000_000+i,headers:{TimeControl:'60+0'}});
      insert.run(g.id,JSON.stringify(g));
    }
    db.exec('COMMIT'); db.close(); db=new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys=ON'); init(db); init(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM openchess_archive_game_v1').get().n,10001);
    assert.deepEqual(queryArchiveIds(db,{limit:2}),['legacy-target','later-import-9999']);
    assert.deepEqual(queryArchiveIds(db,{player:'áNA',limit:1}),['legacy-target']);
    assert.deepEqual(queryArchiveIds(db,{opening:'CiLiAn',timeControl:'600+5',limit:1}),['legacy-target']);
    assert.deepEqual(queryArchiveIds(db,{player:'áNA',throughEpoch:target.playedAt-1,limit:1}),[]);
    assert.deepEqual(queryArchiveIds(db,{fromEpoch:target.playedAt,throughEpoch:target.playedAt,limit:1}),['legacy-target']);
    assert.ok(explainArchiveQuery(db,{limit:20}).some(s=>s.includes('openchess_archive_date_v1')));
    assert.ok(explainArchiveQuery(db,{player:'ána',limit:20}).some(s=>s.includes('openchess_archive_white_date_v1')));
    assert.equal(db.prepare('SELECT payload FROM games WHERE id=?').get(target.id).payload,JSON.stringify(target));
  } finally { db?.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('new projected import updates metadata, slices and provenance; FK erase removes projections', () => {
  const db=new DatabaseSync(':memory:');
  try {
    base(db); init(db);
    const insert=db.prepare('INSERT INTO games VALUES (?,?)');
    const payloads=[
      make('draw',{result:'1/2-1/2',playedAt:300,headers:{Black:'Me'}}),
      make('win',{playedAt:200,headers:{White:'Me', Black:'You'}}),
      make('loss',{playedAt:200,headers:{Black:'Me',White:'You'}}),
      make('unknown',{rated:false,complete:false,result:'*',headers:{White:'Me', Opening:'French'}})
    ];
    for (const g of payloads) { insert.run(g.id,JSON.stringify(g)); upsertArchiveGame(db,g); }
    db.prepare('INSERT INTO sources VALUES (?,?,?)').run('chess.com','provenance-alias','win');
    assert.deepEqual(queryArchiveIds(db,{player:'Me'}),['draw','loss','win','unknown']);
    assert.deepEqual(queryArchiveIds(db,{player:'Me',result:'win'}),['win']);
    assert.deepEqual(queryArchiveIds(db,{player:'Me',result:'loss'}),['loss']);
    assert.deepEqual(queryArchiveIds(db,{player:'Me',result:'draw'}),['draw']);
    assert.deepEqual(queryArchiveIds(db,{player:'Me',rated:null}),['draw','loss','win']);
    assert.deepEqual(queryArchiveIds(db,{complete:false,rated:false,opening:'french'}),['unknown']);
    assert.deepEqual(queryArchiveIds(db,{source:'chess.com'}),['win']);
    const g={...payloads[1],source:'lichess',playedAt:600,rated:true,timeClass:'rapid'};
    db.prepare('UPDATE games SET payload=? WHERE id=?').run(JSON.stringify(g),g.id);
    upsertArchiveGame(db,g);
    assert.deepEqual(queryArchiveIds(db,{player:'me',source:'lichess',rated:true,timeControl:'rapid'}),['win']);
    assert.deepEqual(queryArchiveIds(db,{player:'me',limit:1}),['win']);
    assert.deepEqual(queryArchiveIds(db,{player:"Me' OR 1=1 --"}),[]);
    assert.throws(()=>queryArchiveIds(db,{limit:10001}),/limit/);
    db.exec('DELETE FROM games');
    assert.deepEqual(queryArchiveIds(db),[]);
  } finally {db.close();}
});

test('archive dates preserve UTC first, pre-epoch historical dates, and unknown suspicious metadata', () => {
  assert.equal(archivePlayedTime({headers:{UTCDate:'2025.03.06',UTCTime:'04:05:06',Date:'2024.03.06'}}),
    Date.UTC(2025,2,6,4,5,6));
  assert.equal(archivePlayedTime({headers:{Date:'1858.01.01'}}),Date.UTC(1858,0,1));
  assert.equal(archivePlayedTime({headers:{Date:'2025.02.29'}}),null);
  assert.equal(archivePlayedTime({playedAt:Number.MAX_SAFE_INTEGER,headers:{Date:'????.??.??'}}),null);
});

test('complete local archive pages traverse 20,001 records without missing or duplicating matches',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    base(db);init(db);db.exec('BEGIN');
    const put=db.prepare('INSERT INTO games VALUES (?,?)');
    for(let i=0;i<20001;i++){
      const row=make('row-'+i,{playedAt:1700000000000+i,headers:{White:i%3===0?'Player':'Different',Black:'Opponent'}});
      put.run(row.id,JSON.stringify(row));upsertArchiveGame(db,row);
    }
    db.exec('COMMIT');
    let cursor=0,complete=false,count=0;const seen=new Set(),upper=localArchiveSnapshot(db);
    const extra=make('new-after-checkpoint',{headers:{White:'Player',Black:'Opponent'}});
    put.run(extra.id,JSON.stringify(extra));upsertArchiveGame(db,extra);
    while(!complete){
      const page=localArchivePage(db,{player:'Player',complete:true},cursor,upper,87);
      assert.ok(page.records.length<=87);assert.ok(page.nextCursor>cursor);
      for(const record of page.records){assert.ok(!seen.has(record.id));seen.add(record.id);count++;}
      cursor=page.nextCursor;complete=page.complete;
    }
    assert.equal(count,6667);assert.equal(cursor,upper);assert.ok(!seen.has(extra.id));
    const later=localArchivePage(db,{player:'Player'},upper,localArchiveSnapshot(db),50);
    assert.deepEqual(later.records.map(x=>x.id),[extra.id]);
    assert.equal(Array.from(iterateArchiveIds(db)).length,20002);
    assert.throws(()=>localArchivePage(db,{},2,1),/cursor/);
  }finally{db.close();}
});
