import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Chess} from 'chess.js';
import {identifyOpening,lookupOpening,findOpenings} from '../src/openings.mjs';

const uci=move=>move.from+move.to+(move.promotion??'');
const seq=moves=>moves.split(' ');
const najdorf=seq('e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6');
test('finds an independently known ECO branch and exposes pinned source state',()=>{
  const out=identifyOpening({moves:najdorf});
  assert.equal(out.latest.primary.name,'Sicilian Defense: Najdorf Variation');
  assert.equal(out.latest.primary.eco,'B90');
  assert.equal(out.latest.ply,10);
  assert.equal(out.source.commit,'48a8c0e733facfdc9a3723fe882e51ec28014074');
  assert.equal(out.source.lines,3865);
});
test('recognizes transpositions by exact EPD, not by memorized move order',()=>{
  const original=identifyOpening({moves:seq('d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6')});
  const transposed=identifyOpening({moves:seq('c2c4 g8f6 b1c3 g7g6 d2d4 f8g7 e2e4 d7d6')});
  assert.equal(transposed.latest.epd,original.latest.epd);
  assert.deepEqual(transposed.latest.primary,original.latest.primary);
  assert.equal(transposed.latest.primary.eco,'E70');
});
test('reports the last named prefix, but not continuations from an off-book current position',()=>{
  const moves=seq('e2e4 a7a5 h2h4 a5a4');
  const result=identifyOpening({moves});
  assert.equal(result.latest.primary.name,'Ware Defense');
  assert.equal(result.latest.ply,2);
  assert.equal(lookupOpening({moves}).named,null);
  assert.deepEqual(lookupOpening({moves}).continuations,[]);
});
test('catalog preserves separate ECO records with the same name and all returned branches are legal',()=>{
  const result=findOpenings({query:'nAjDoRf',limit:2});
  assert.deepEqual(result.matches.map(item=>item.eco),['B90','B94']);
  assert.equal(result.matches[0].name,result.matches[1].name);
  assert.ok(result.omitted>0);
  for(const moves of [[],najdorf]){
    const report=lookupOpening({moves,limit:50});
    const b=new Chess(report.fen);
    assert.ok(report.continuations.length>0);
    for(const branch of report.continuations){
      assert.ok(b.moves({verbose:true}).some(m=>uci(m)===branch.uci&&m.san===branch.san));
      assert.ok(branch.namedLineCount>0);
    }
  }
});
test('EPD ignores counters and notional en passant but keeps a legally available capture',()=>{
  const nf=lookupOpening({moves:['e2e4']});
  const notional=nf.fen.replace(' - 0 1',' e3 0 17');
  assert.equal(lookupOpening({fen:notional}).epd,nf.epd);
  assert.equal(lookupOpening({moves:seq('e2e4 a7a6 e4e5 d7d5')}).epd.split(' ')[3],'d6');
  const castling=lookupOpening({moves:['e2e4']}).epd;
  assert.notEqual(castling,lookupOpening({fen:nf.fen.replace('KQkq','KQ')}).epd);
});
test('rejects malformed, illegal, oversized or ambiguous inputs',()=>{
  assert.throws(()=>identifyOpening({moves:['e2e5']}),/Invalid move/);
  assert.throws(()=>identifyOpening({moves:['e2e4q']}),/promotion/);
  assert.throws(()=>identifyOpening({moves:Array(257).fill('e2e4')}),/256/);
  assert.throws(()=>lookupOpening({fen:'6k1/8/8/8/8/8/8/R5K1 w K - 0 1'}),/Castling/);
  assert.throws(()=>lookupOpening({fen:''}),/FEN/);
  assert.throws(()=>lookupOpening({limit:0}),/Limit/);
  assert.throws(()=>findOpenings({query:'\nNajdorf'}),/plain/);
});
