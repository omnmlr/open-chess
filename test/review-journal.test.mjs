import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openStore,game,importHistory,exportPlayer,erasePlayer} from '../src/store.mjs';
import {saveReviewPage,reviewsForGame,conversionReview} from '../src/review-journal.mjs';

const pgn=`[Event "Independent synthetic analysis archive"]
[Date "2026.02.01"]
[White "Ari"]
[Black "Lin"]
[Result "0-1"]
[SetUp "1"]
[FEN "r5k1/5ppp/8/8/8/8/PPP2PPP/R2Q2K1 w - - 0 1"]

1. h3 0-1`;
const pool={player:'Ari',source:'pgn',timeControl:'unclassified',rated:null};
const tmp=t=>{const dir=mkdtempSync(join(tmpdir(),'oc-review-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;};

test('reports only eligible same-pool finite lower or exact engine evidence; retains immutable receipts',t=>{
  const db=openStore(join(tmp(t),'player.sqlite'));t.after(()=>db.close());
  importHistory(db,[{pgn}]);
  const id=db.prepare('SELECT id FROM games').get().id,g=game(db,id);
  const model=(bound,value=650,kind='cp',perspective='white')=>({
    engine:{name:'Controlled fixture',limit:{nodes:8000},threads:1,hashMiB:16,multiPv:1,rootMove:null,freshProcess:true},
    bestMove:'h2h3',bestMoveEvidence:{depth:8,pv:['h2h3'],score:{kind,bound,value,perspective}}
  });
  const add=best=>saveReviewPage(db,{game:g,rows:[{ply:1,analysis:{played:'h2h3',best,forced:model('exact',200)}}]});
  add(model('upperbound'));add(model('exact',3,'mate'));
  assert.equal(conversionReview(db,pool).candidates.length,0);
  add(model('lowerbound',300));add(model('exact',600));add(model('exact',600));
  assert.equal(reviewsForGame(db,id).length,4);
  assert.equal(conversionReview(db,pool).candidates.length,1);
  assert.equal(conversionReview(db,{...pool,rated:true}).candidates.length,0);
  assert.equal(conversionReview(db,{...pool,player:'Lin'}).candidates.length,0);
  assert.equal(conversionReview(db,{...pool,source:'lichess'}).candidates.length,0);
  assert.throws(()=>add(model('exact',600,'cp','black')),/perspective/);
  assert.equal(exportPlayer(db).reviews.length,4);
  erasePlayer(db);
  assert.equal(exportPlayer(db).reviews.length,0);
});

test('real engine writes only on explicit request, restores across processes, and forgets without losing the PGN',
  {skip:!process.env.OPENCHESS_TEST_STOCKFISH},t=>{
  const dir=tmp(t),dbPath=join(dir,'player.sqlite'),entry=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
  let id;
  const db=openStore(dbPath);
  try{importHistory(db,[{pgn}]);id=db.prepare('SELECT id FROM games').get().id;}finally{db.close();}
  const call=(op,arg)=>{
    const child=spawnSync(process.execPath,[entry,op,JSON.stringify(arg)],{
      env:{...process.env,OPENCHESS_DB:dbPath,OPENCHESS_STOCKFISH:process.env.OPENCHESS_TEST_STOCKFISH},
      timeout:15000,encoding:'utf8'
    });
    assert.equal(child.status,0,child.stderr);
    return JSON.parse(child.stdout);
  };
  const run={id,plies:[1],permitted:true,nodes:10000};
  assert.equal(call('analyze_game',run).recorded,null);
  assert.deepEqual(call('review_history',{id}),[]);
  assert.equal(call('analyze_game',{...run,saveLocal:true}).recorded.newReceipts,1);
  const history=call('review_history',{id});
  assert.equal(history.length,1);
  assert.equal(history[0].best.score.perspective,'white');
  assert.equal(history[0].best.engine.nodes,10000);
  const list=call('review_conversion',pool);
  assert.equal(list.candidates.length,1);
  assert.equal(list.candidates[0].result,'0-1');
  assert.equal(call('review_forget',{id,confirmDelete:true}).deleted,1);
  assert.deepEqual(call('review_history',{id}),[]);
  assert.equal(call('game',{id}).complete,true);
});
