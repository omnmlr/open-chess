import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {listTeachingGames,getTeachingGame} from '../src/teaching-games.mjs';
import {framePgn,parseFrame} from '../src/history.mjs';
import {pushUci} from '../src/rules.mjs';

const expected=[
  ['opera-1858',33,'1-0','Rd8#','checkmate'],
  ['reti-tartakower-1910',21,'1-0','Bd8#','checkmate'],
  ['rotlewi-rubinstein-1907',50,'0-1','Rh3','reported-win'],
  ['marshall-capablanca-1918',78,'0-1','Kxf4','reported-resignation'],
];

test('historical teaching catalog returns four attributed scores and no bulky replay data until selected',()=>{
  const library=listTeachingGames();
  assert.equal(library.total,4);
  assert.deepEqual(library.items.map(x=>x.game.id),expected.map(x=>x[0]));
  for(const item of library.items){
    assert.match(item.source.url,/^https:\/\//);
    assert.ok(item.source.title&&item.source.author&&item.source.edition&&item.source.locator);
    assert.match(item.source.rights,/factual move score/);
    assert.equal(item.highlightCount,2);
    assert.ok(!Object.hasOwn(item,'positions')&&!Object.hasOwn(item,'pgn'));
  }
  assert.equal(listTeachingGames({query:'Reti Tartakower'}).items[0].game.id,expected[1][0]);
  assert.equal(listTeachingGames({query:'Łódź'}).items[0].game.id,expected[2][0]);
  assert.equal(listTeachingGames({query:'passed pawn'}).total,1);
  assert.equal(listTeachingGames({theme:'endgame'}).items[0].game.id,expected[3][0]);
  assert.equal(listTeachingGames({difficulty:'beginner'}).total,2);
  assert.equal(listTeachingGames({limit:1}).items.length,1);
  assert.equal(listTeachingGames({query:'no such source'}).total,0);
  for(const bad of [{limit:6},{query:'a'.repeat(81)},{theme:'whatever'},{other:'x'}])assert.throws(()=>listTeachingGames(bad));
  assert.throws(()=>getTeachingGame({id:'../../etc/passwd'}));
});

test('all 182 factual historical plies replay legally from initial setup and PGN reproduces full result',()=>{
  for(const [id,plies,result,last,endReason] of expected){
    const detail=getTeachingGame({id});
    assert.equal(detail.kind,'teaching-game');
    assert.equal(detail.game.plies,plies);
    assert.equal(detail.game.result,result);
    assert.equal(detail.game.endReason,endReason);
    assert.equal(detail.positions.length,plies+1);
    assert.equal(detail.positions.at(-1).san,last);
    const b=new Chess();
    assert.equal(detail.positions[0].fen,b.fen());
    for(const [i,p] of detail.positions.slice(1).entries()){
      const played=pushUci(b,p.uci);
      assert.equal(p.ply,i+1);
      assert.equal(p.san,played.san);
      assert.equal(p.fen,b.fen());
      assert.equal(p.turn,b.turn()==='w'?'white':'black');
    }
    assert.equal(b.isCheckmate(),endReason==='checkmate');
    // Public PGN parser also accepts the constructed score and outcome.
    const frames=framePgn(detail.pgn);
    assert.equal(frames.length,1);
    const parsed=parseFrame(frames[0]);
    assert.equal(parsed.complete,true);assert.equal(parsed.result,result);
    assert.equal(parsed.plies.length,plies);
    for(const h of detail.highlights){
      assert.ok(Number.isSafeInteger(h.ply)&&h.ply<plies&&h.title&&h.question&&h.explanation);
      assert.ok(h.evidence.kind);
    }
  }
});

test('exact historical mating examples prove every defensive reply; strategic examples do not overclaim',()=>{
  const opera=getTeachingGame({id:'opera-1858'});
  const sacrifice=opera.highlights[1];
  assert.equal(sacrifice.ply,30);
  assert.equal(sacrifice.evidence.kind,'exhaustive-forced-mate');
  assert.deepEqual(sacrifice.evidence.acceptedMoves,[{uci:'b3b8',san:'Qb8+',mateIn:2}]);
  const reti=getTeachingGame({id:'reti-tartakower-1910'}).highlights[1].evidence;
  assert.deepEqual(reti.checkers,['d1','g5']);
  assert.deepEqual(reti.replies,[{reply:'Ke8',immediateMates:['Rd8#']},{reply:'Kc7',immediateMates:['Bd8#']}]);
  const rotlewi=getTeachingGame({id:'rotlewi-rubinstein-1907'});
  assert.equal(rotlewi.highlights[0].evidence.kind,'observed-replay');
  assert.equal(rotlewi.highlights[0].evidence.moves[1].capture,'q');
  assert.equal(rotlewi.highlights[1].evidence.actualMate,false);
  assert.match(rotlewi.highlights[1].explanation,/not a checkmate actually played/);
  const ending=getTeachingGame({id:'marshall-capablanca-1918'});
  assert.deepEqual(ending.highlights[0].evidence.rookAttacksWhitePawns,['b2','f2']);
  assert.equal(ending.highlights[0].evidence.beforeMaterial.white.p,6);
  assert.equal(ending.highlights[0].evidence.beforeMaterial.black.p,5);
  assert.equal(ending.highlights[1].evidence.squaresToPromotion,1);
  assert.ok(!ending.highlights.some(h=>Object.hasOwn(h.evidence,'acceptedMoves')));
});

test('catalog cache and original historical evidence cannot be mutated by a consumer response',()=>{
  const list=listTeachingGames();
  list.items[0].game.themes.push('fake');
  list.items[0].source.title='fake';
  const detail=getTeachingGame({id:'opera-1858'});
  detail.positions[0].fen='bad';detail.highlights[1].evidence.acceptedMoves.length=0;
  assert.ok(!listTeachingGames().items[0].game.themes.includes('fake'));
  const clean=getTeachingGame({id:'opera-1858'});
  assert.equal(clean.positions[0].fen,new Chess().fen());
  assert.equal(clean.highlights[1].evidence.acceptedMoves.length,1);
});
