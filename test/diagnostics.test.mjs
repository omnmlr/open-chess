import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import { scanDirectTactics } from '../src/diagnostics.mjs';

const backRank = '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1';
const manyMates = '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1';
const defender = '8/K5r1/2R4P/1k6/8/4q3/8/8 w - - 0 1';

function independentMateAfter(fen, ...moves) {
  const board = new Chess(fen);
  for (const move of moves) board.move(move);
  return board.isCheck() && board.moves().length === 0;
}

test('exact rook mate against a pawn cage is a back-rank opportunity', () => {
  const expected = { motif: 'back-rank-mate-in-one', missed: true, severity: 1, solutions: ['a1a8'] };
  assert.deepEqual(scanDirectTactics({ fen: backRank, played: 'a1a2' }).findings, [expected]);
  assert.deepEqual(scanDirectTactics({ fen: backRank, played: 'a1a8' }).findings, [{ ...expected, missed: false }]);
  assert.equal(independentMateAfter(backRank, 'Ra8#'), true);
});

test('queen mates without a pawn cage are not labeled back-rank; all alternatives count', () => {
  const result = scanDirectTactics({ fen: manyMates, played: 'f7g7' });
  assert.equal(result.findings[0].motif, 'mate-in-one');
  assert.equal(result.findings[0].missed, false);
  assert.ok(result.findings[0].solutions.includes('f7f8'));
  const board = new Chess(manyMates);
  assert.deepEqual(result.findings[0].solutions,
    board.moves().filter(san => independentMateAfter(manyMates, san)).map(san => {
      const m = new Chess(manyMates).move(san);
      return m.from + m.to + (m.promotion ?? '');
    }).sort());
});

test('defensive opportunity labels exact avoidable mate, not all evasions', () => {
  const miss = scanDirectTactics({ fen: defender, played: 'a7a8' }).findings[0];
  const success = scanDirectTactics({ fen: defender, played: 'a7b8' }).findings[0];
  assert.equal(miss.motif, 'check-evasion-concedes-mate');
  assert.equal(miss.missed, true); assert.equal(success.missed, false);
  assert.deepEqual(miss.solutions, ['a7b8']); assert.deepEqual(success.solutions, ['a7b8']);
  assert.deepEqual(miss.refutations, [{ move: 'a7a8', reply: 'e3a7' }]);
  assert.equal(independentMateAfter(defender, 'Ka8', 'Qa7#'), true);
  const b = new Chess(defender); b.move('Kb8');
  assert.ok(b.moves().every(reply => !independentMateAfter(defender, 'Kb8', reply)));
});

test('no graded evidence when every legal option loses to immediate mate', () => {
  const forced = defender.replace('1k6/8/', '1k2b3/8/');
  const result = scanDirectTactics({ fen: forced, played: 'a7a8' });
  assert.equal(independentMateAfter(forced, 'Ka8', 'Qa7#'), true);
  assert.deepEqual(result.findings, []);
});

test('incomplete bounded searches abstain instead of emitting partial solutions', () => {
  const mated = scanDirectTactics({ fen: manyMates, played: 'f7g7', maxNodes: 1 });
  assert.equal(mated.nodes, 1); assert.deepEqual(mated.findings, []);
  assert.deepEqual(mated.abstained, [{ scope: 'immediate-mate', reason: 'node-budget' }]);
  const evasion = scanDirectTactics({ fen: defender, played: 'a7a8', maxNodes: 1 });
  assert.equal(evasion.nodes, 1); assert.deepEqual(evasion.findings, []);
  assert.deepEqual(evasion.abstained, [{ scope: 'check-evasion', reason: 'node-budget' }]);
});

test('rejects illegal moves rather than calling them misses', () => {
  assert.throws(() => scanDirectTactics({ fen: defender, played: 'a7a1' }), /not legal/);
  assert.throws(() => scanDirectTactics({ fen: defender, played: 'a7a8', maxNodes: 0 }), /maxNodes/);
});
