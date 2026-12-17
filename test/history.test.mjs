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
