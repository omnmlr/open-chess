import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createReplay} from '../src/rules.mjs';
import {DEFAULT_POSITION} from 'chess.js';
import {prepareOpeningFromGames} from '../src/consumer-opening-preparation.mjs';
const moves='d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6'.split(' ');
const fixture=(white,black,date,pgn,result)=>`[Event "PRIVATE_EVENT"]\n[White "${white}"]\n[Black "${black}"]\n[Date "${date}"]\n[Result "${result}"]\n\n${pgn} ${result}`;
const a=fixture('Target','PRIVATE_A','2026.01.01','1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. Nf3 O-O {PRIVATE_COMMENT} 6. Be2','1-0');
const b=fixture('PRIVATE_B','Target','2026.01.02','1. c4 Nf6 2. Nc3 g6 3. d4 Bg7 4. e4 d6 5. f3 O-O','0-1');
const c=fixture('Target','PRIVATE_C','2026.01.03','1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. Nf3 O-O','1/2-1/2');
const unfinished=fixture('Target','PRIVATE_D','2026.01.04','1. d4 Nf6 2. c4 g6','*');
const invalid=fixture('Target','PRIVATE_X','2026.01.05','1. Qh5','1-0');
const endedAtRoot=fixture('PRIVATE_E','Target','2026.01.06','1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6','0-1');
const custom='[SetUp "1"]\n[FEN "7k/8/8/8/8/8/R7/K7 w - - 0 1"]\n[Result "1-0"]\n1. Rb2 1-0';
const pgn=[a,b,c,a,unfinished,invalid,endedAtRoot,custom].join('\n\n');

test('transposition-aware empirical preparation counts exact matches, not named-reference popularity',()=>{
  const r=prepareOpeningFromGames({pgn,moves,permitted:true});
  assert.equal(r.position.turn,'white');assert.equal(r.namedOpening.eco,'E70');
  assert.deepEqual(r.coverage,{inputRecords:8,invalidRecords:1,unfinishedRecords:1,nonstandardStarts:1,duplicateRecords:1,
    excludedByPlayer:0,eligibleGames:4,positionMatched:4,matchedWithoutContinuation:1,withContinuation:3,
    sameRecordedPath:3,differentRecordedPath:1,fenOnlyMatch:0,maxOpeningPlies:32,oneFirstVisitPerGame:true});
  assert.deepEqual(r.observedContinuations.map(x=>[x.san,x.games,x.frequency,x.outcomes.wins,x.outcomes.draws,x.outcomes.losses]),[
    ['Nf3',2,2/3,1,1,0],['f3',1,1/3,0,0,1]]);
  assert.equal(r.observedContinuations[1].examples[0].observedGameOutcome,'loss');
  assert.equal(r.observedContinuations[1].pathCounts.different,1);
  assert.ok(!JSON.stringify(r).includes('PRIVATE_'));assert.ok(!JSON.stringify(r).includes('Target'));
  for(const branch of r.observedContinuations){
    for(const example of branch.examples){
      const replay=createReplay(DEFAULT_POSITION);for(const m of moves)replay.play(m);
      for(const m of example.moves)assert.equal(replay.play(m.uci).san,m.san);
    }
  }
});
test('opponent preparation filters exact named participant and historical color/mover without echoing names',()=>{
  const own=prepareOpeningFromGames({pgn,moves,player:' target ',playerColor:'white',onTurn:'player',permitted:true});
  assert.equal(own.coverage.eligibleGames,2);assert.equal(own.coverage.withContinuation,2);assert.deepEqual(own.observedContinuations.map(x=>x.san),['Nf3']);
  const against=prepareOpeningFromGames({pgn,moves,player:'TARGET',playerColor:'black',onTurn:'opponent',permitted:true});
  assert.equal(against.coverage.eligibleGames,2);assert.equal(against.coverage.withContinuation,1);assert.deepEqual(against.observedContinuations.map(x=>x.san),['f3']);
  assert.equal(against.observedContinuations[0].outcomes.losses,1);
  assert.throws(()=>prepareOpeningFromGames({pgn,moves,onTurn:'player',permitted:true}),{code:'invalid_filter'});
});
test('FEN-only matches do not infer move order, castling matters, and horizon is explicit',()=>{
  const replay=createReplay(DEFAULT_POSITION);for(const m of moves)replay.play(m);
  const fen=replay.board.fen();
  const fenOnly=prepareOpeningFromGames({pgn,fen,permitted:true});
  assert.equal(fenOnly.coverage.fenOnlyMatch,4);assert.equal(fenOnly.coverage.differentRecordedPath,0);
  const changed=prepareOpeningFromGames({pgn,fen:fen.replace('KQkq','KQk'),permitted:true});
  assert.equal(changed.coverage.positionMatched,0);assert.deepEqual(changed.observedContinuations,[]);
  const horizon=prepareOpeningFromGames({pgn,moves,permitted:true,maxOpeningPlies:8});
  assert.equal(horizon.coverage.positionMatched,4);assert.equal(horizon.coverage.withContinuation,0);
  assert.equal(horizon.coverage.matchedWithoutContinuation,4);
});
test('repeated position contributes at most the first recorded visit, caps and fair-play checks fail closed',()=>{
  const pgn='1. Nf3 Nf6 2. Ng1 Ng8 3. e4 e5 1-0';
  const r=prepareOpeningFromGames({pgn,permitted:true});
  assert.equal(r.coverage.positionMatched,1);assert.equal(r.coverage.withContinuation,1);
  assert.equal(r.observedContinuations[0].uci,'g1f3');
  assert.throws(()=>prepareOpeningFromGames({pgn,moves:[],permitted:false}),{code:'not_permitted'});
  assert.throws(()=>prepareOpeningFromGames({pgn,moves:['e2e5'],permitted:true}),{code:'invalid_position'});
  assert.throws(()=>prepareOpeningFromGames({pgn:'x'.repeat(65537),permitted:true}),{code:'invalid_pgn'});
  assert.throws(()=>prepareOpeningFromGames({pgn:Array(101).fill(pgn).join('\n'),permitted:true}),{code:'too_many_games'});
});
