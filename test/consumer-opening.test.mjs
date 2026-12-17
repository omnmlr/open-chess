import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {exploreConsumerOpening} from '../src/consumer-opening.mjs';

test('consumer openings replay legally and keep provenance separate from evaluation',()=>{
  const opening=exploreConsumerOpening('Sicilian Defense');
  assert.match(opening.opening.name,/Sicilian Defense/);
  assert.equal(opening.positions[1].san,'e4');
  assert.equal(opening.positions[2].san,'c5');
  const board=new Chess();
  for(const row of opening.positions.slice(1)){
    assert.ok(board.move(row.san));
    assert.equal(board.fen(),row.fen);
    assert.equal(row.evaluation,undefined);
  }
  for(const item of opening.alternatives){assert.ok(board.move(item.san));board.undo();}
  assert.equal(opening.source.license,'CC0-1.0');
  assert.match(opening.summary,/not Stockfish recommendations/);
  assert.throws(()=>exploreConsumerOpening('THIS IS NOT A CHESS OPENING'),/No matching/);
});
