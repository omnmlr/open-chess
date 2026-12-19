import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { scoreMoveQuality } from '../../src/review-metrics.mjs';

const fixtureReceipt = (uci, side, legalMoveCount, extra = {}) => ({
  side, uci, legalMoveCount, best: null, played: null,
  comparison: { status: 'not-comparable' }, ...extra
});
const choices = [
  ['mate-played', fixtureReceipt('d8h4', 'black', 30)],
  ['stalemate-played', fixtureReceipt('g5g6', 'white', 20)],
  ['underpromotion-played', fixtureReceipt('e7e8n', 'white', 8)],
  ['historical-draw-played', fixtureReceipt('e3f5', 'white', 12)],
  ['terminal-draw-instead-of-available-mate', fixtureReceipt('g5g6', 'white', 20, {
    tactical: { kind: 'missed-mate-in-one', legalMates: [{ uci: 'g5g8' }] }
  })],
  ['single-legal-reply', fixtureReceipt('c3b2', 'white', 1)]
];
// Counts > 1 are synthetic branch controls, not position replay receipts.
// Only the one-legal-move rule is meant to depend on the exact count here.
const fakeSpecial = {
  legalMoves: ['g5g6', 'g5g8'], alternatives: [],
  alternativesComplete: false, independentConfirmation: false,
  sacrificeEvidence: { voluntary: true, opponentAcceptsInVerifiedLine: false, materialOfferedCp: 900 }
};
const gates = choices.map(([example, row]) => {
  const q = scoreMoveQuality(row, fakeSpecial);
  assert.equal(q.category, row.legalMoveCount === 1 ? 'forced' : 'unclassified');
  assert.equal(q.moveAccuracy, null);
  assert.equal(q.expectedScoreLoss, null);
  assert.equal(q.accuracyEligible, false);
  assert.equal(q.evidence, null);
  return { example, category: q.category, status: q.status, scored: q.accuracyEligible, flags: q.flags };
});
assert.deepEqual(gates[4].flags, ['missed-mate-in-one']);

const root = new URL('./evidence/', import.meta.url);
function heldout(path) {
  const bytes = readFileSync(new URL(path, root));
  const records = gunzipSync(bytes).toString('utf8').trim().split('\n').map(JSON.parse);
  const counters = { games: 0, finalSelected: 0, finalReceipts: 0, finalEligible: 0, category: {}, source: {},
    provedImmediateMateContext: [] };
  const count = (bucket, value) => bucket[value] = (bucket[value] ?? 0) + 1;
  for (const game of records.filter(row => row.split === 'test')) {
    counters.games++;
    if (game.selectedPlies.includes(game.plies)) counters.finalSelected++;
    const row = game.receipts.find(x => x.ply === game.plies);
    if (!row) continue;
    counters.finalReceipts++;
    if (row.accuracyEligible) counters.finalEligible++;
    count(counters.category, row.category);
    count(counters.source, row.qualitySource);
    if (row.qualitySource === 'proved-immediate-mate') counters.provedImmediateMateContext.push({
      category: row.category, relativeLoss: row.expectedScoreLoss, bestDepth: row.bestDepth,
      playedDepth: row.playedDepth, finalFrameCategory: row.finalQuality.category
    });
  }
  return { ledgerSHA256: createHash('sha256').update(bytes).digest('hex'), ...counters };
}
if (process.argv[2] === '--replay') {
  const { createReplay } = await import('../../src/rules.mjs');
  const { immediateTactics, reviewCompletedGamePage } = await import('../../src/consumer-advanced-analysis.mjs');
  const defaultStart = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const repeatingStart = '8/4k3/3q4/5N2/8/8/6PP/7K b - - 1 1';
  const cycle = ['e7d7', 'f5e3', 'd7e7', 'e3f5'];
  const stalemateStart = '7k/5K2/8/6Q1/8/8/8/8 w - - 0 1';
  const fixtures = [
    [defaultStart, ['f2f3', 'e7e5', 'g2g4', 'd8h4'], 'checkmate'],
    [stalemateStart, ['g5g6'], 'stalemate'],
    ['8/4P1k1/8/8/8/8/8/K7 w - - 0 1', ['e7e8n'], 'insufficient-material'],
    [repeatingStart, [...cycle, ...cycle, ...cycle, ...cycle], 'fivefold-repetition']
  ];
  for (const [fen, moves, reason] of fixtures) {
    const history = createReplay(fen);
    for (const move of moves.slice(0, -1)) {
      history.play(move);
      assert.equal(history.terminal(), null);
    }
    history.play(moves.at(-1));
    assert.equal(history.terminal(), reason);
    assert.throws(() => history.play(moves.at(-1)), /after automatic termination/);
  }
  const proof = immediateTactics(stalemateStart, [], 'g5g6', 'g5g8');
  assert.equal(proof.kind, 'missed-mate-in-one');
  assert.ok(proof.legalMates.some(x => x.uci === 'g5g8'));
  // No fake score/PV; a missing executable cannot support a scored review row.
  await assert.rejects(reviewCompletedGamePage({
    pgn: '[Result "0-1"]\\n\\n1. f3 e5 2. g4 Qh4# 0-1', fromPly: 4, pageSize: 1, permitted: true
  }, {enginePath: '/openchess-absent-terminal-audit-engine', nodes: 1000}), {code: 'unavailable'});
  console.error('Optional authored replay and no-executable check passed.');
}
console.log(JSON.stringify({ syntheticNoFrameGates: gates, heldout: {
  narrow: heldout('primary.jsonl.gz'), broad: heldout('broad/primary.jsonl.gz'),
  narrowDepthRepeat: heldout('depth-repeat.jsonl.gz')
}}, null, 2));
