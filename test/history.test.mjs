import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parsePgn} from '../src/history.mjs';
import {openStore,importHistory,exportPlayer,erasePlayer} from '../src/store.mjs';
const real=`[White "Légal"]
[Black "Saint Brie"]
[Date "1750.??.??"]
[Result "1-0"]

1.e4 e5 2.Nf3 d6 3.Bc4 Bg4 4.Nc3 g6 5.Nxe5 Bxd1 6.Bxf7+ Ke7 7.Nd5# 1-0`;
test('framing and legal reconstruction ignore comments and variations',()=>{
 const r=parsePgn(real.replace('2.Nf3','{ [Fake "header"] 0-1 } 2.Nf3 (2.Bc4 {example} d6)')+'\n\n1. f3 e5 2. g4 Qh4# 0-1');
 assert.equal(r.rejected.length,0);assert.equal(r.games.length,2);assert.equal(r.games[0].plies.at(-1).san,'Nd5#');
});
test('isolates a malformed game and retains unfinished records distinctly',()=>{
 const r=parsePgn('[White "Oops"]\n1. Qh5 1-0\n'+real+'\n\n1.e4 *');
 assert.equal(r.rejected.length,1);assert.equal(r.games.length,2);assert.equal(r.games[1].complete,false);
});
test('SQLite deduplicates provenance, survives reopening, exports and erases',()=>{
 const dir=mkdtempSync(join(tmpdir(),'oc-store-')); const path=join(dir,'player.sqlite');let db;
 try{
  db=openStore(path);
  assert.equal(importHistory(db,[{pgn:real}]).inserted,1);
  assert.equal(importHistory(db,[{pgn:real,source:'lichess',sourceId:'case1'}]).duplicates,1);
  db.close();db=openStore(path);
  const x=exportPlayer(db);assert.equal(x.games.length,1);assert.equal(x.sources[0].external_id,'case1');
  erasePlayer(db);assert.deepEqual(exportPlayer(db).games,[]);
 }finally{db?.close();rmSync(dir,{recursive:true,force:true});}
});

test('accepts multiple tag pairs on one line; rejects nulls and nonstandard invalid start states',()=>{
  assert.equal(parsePgn('[White "A"] [Black "B"]\n1. e4 e5 *').games.length,1);
  assert.equal(parsePgn('1. e4 -- *').games.length,0);
  assert.equal(parsePgn('[SetUp "1"][FEN "6k1/8/8/8/8/8/8/6KR w K - 0 1"]\n1. Rh2 *').games.length,0);
});

test('state guard rejects unrelated databases before writing or erasing',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const dir=mkdtempSync(join(tmpdir(),'oc-foreign-'));const path=join(dir,'other.sqlite');
  try{
    const x=new DatabaseSync(path);x.exec('CREATE TABLE unrelated(text TEXT);INSERT INTO unrelated VALUES (\'keep\')');x.close();
    assert.throws(()=>openStore(path),/not an OpenChess/);
    const y=new DatabaseSync(path);assert.equal(y.prepare('SELECT text FROM unrelated').get().text,'keep');y.close();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('refuses moves after automatic fivefold or 75-move draw but allows continuation after claimable threefold',()=>{
 const three='1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8';
 const five=three+' 5. Nf3 Nf6 6. Ng1 Ng8 7. Nf3 Nf6 8. Ng1 Ng8';
 assert.equal(parsePgn(three+' 5. e4 *').games[0].plies.length,9);
 assert.equal(parsePgn(five+' 1/2-1/2').games[0].plies.length,16);
 assert.equal(parsePgn(five+' 9. e4 1/2-1/2').games.length,0);
 assert.equal(parsePgn('[FEN "6k1/8/8/8/8/8/2K5/R7 w - - 149 1"]\n1. Ra2 Kf7 1-0').games.length,0);
});

test('a declared PGN result is incomplete without its actual movetext marker',()=>{
 const g=parsePgn('[Result "1-0"]\n\n1. e4 e5 2. Nf3').games[0];
 assert.equal(g.complete,false);assert.equal(g.result,'*');assert.equal(g.headers.Result,'1-0');
});

test('public source identity keeps unlike pools separate and enriches a matching generic PGN',()=>{
 const dir=mkdtempSync(join(tmpdir(),'oc-provenance-'));let db;
 try{
  db=openStore(join(dir,'player.sqlite'));importHistory(db,[{pgn:real}]);
  const a={pgn:real,source:'lichess',sourceId:'pub1',rated:false,timeClass:'blitz'};
  const b={pgn:real,source:'chess.com',sourceId:'pub1',rated:true,timeClass:'rapid'};
  const c={pgn:real,source:'lichess',sourceId:'pub2',rated:true,timeClass:'blitz'};
  assert.equal(importHistory(db,[a]).duplicates,1);
  assert.equal(importHistory(db,[b,c]).inserted,2);
  const {games}=exportPlayer(db);
  assert.equal(games.length,3);
  assert.equal(games.find(x=>x.source==='lichess'&&x.sourceId==='pub1').rated,false);
  assert.equal(games.find(x=>x.source==='chess.com').timeClass,'rapid');
 }finally{db?.close();rmSync(dir,{recursive:true,force:true});}
});
