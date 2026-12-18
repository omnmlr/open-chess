#!/usr/bin/env node
// Independent bounded engine experiment. No remote account, game import or
// third-party analysis service. The Lichess mate fixtures are the repository's
// existing CC0 source, with previously exhaustive local solution proofs.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Chess } from 'chess.js';
import { analyzeDeepPosition } from '../../src/consumer-advanced-analysis.mjs';

const enginePath = process.env.OPENCHESS_TEST_STOCKFISH;
assert.ok(enginePath, 'Set OPENCHESS_TEST_STOCKFISH to a trusted Stockfish binary');
const outPath = process.argv[2];
assert.ok(outPath, 'Specify a receipt output path');
const puzzlePath = new URL('../../data/learning/lichess-mates-v1.json', import.meta.url);
const puzzle = JSON.parse(readFileSync(puzzlePath, 'utf8'));
const positions = puzzle.rows.map(r => ({
  id: 'puzzle-' + r.puzzleId,
  fen: r.displayFen, mateDepth: r.depth, provenSolutions: r.solutions,
  kind: r.phase,
}));
function position(id, moves) {
  const c = new Chess();
  for (const san of moves) assert.ok(c.move(san));
  return { id, fen: c.fen(), kind: 'composed-opening' };
}
positions.push(
  position('standard-start', []),
  position('italian-development', ['e4','e5','Nf3','Nc6','Bc4','Bc5','c3','Nf6']),
  position('sicilian-development', ['e4','c5','Nf3','d6','d4','cxd4','Nxd4','Nf6','Nc3','a6']),
  { id: 'one-legal-move', fen: 'k7/R7/1K6/8/8/8/8/8 b - - 0 1', kind: 'composed-forced' },
  { id: 'queen-advantage', fen: '7k/8/6K1/8/2Q5/8/8/8 w - - 0 1', kind: 'composed-endgame' },
  { id: 'pawn-ending', fen: '8/5k2/8/8/5K2/4P3/8/8 w - - 0 1', kind: 'composed-endgame' },
  { id: 'rook-ending', fen: '8/6k1/5p2/8/4P3/5K2/R7/7r w - - 0 1', kind: 'composed-endgame' },
);
const budgets = [8_000, 50_000];
const round = (x) => Math.round(x * 10000) / 10000;
function resultRow(result, elapsed, budget) {
  const lines = result.alternatives.map(a => ({
    rank: a.rank, uci: a.uci, san: a.san,
    score: a.score, wdl: a.wdl, depth: a.depth, nodes: a.nodes,
  }));
  const top = lines[0], second = lines[1];
  const gap = top?.wdl?.expectedScore != null && second?.wdl?.expectedScore != null &&
    top.score?.perspective === second.score?.perspective &&
    top.score?.bound === 'exact' && second.score?.bound === 'exact' &&
    top.depth === second.depth
    ? top.wdl.expectedScore - second.wdl.expectedScore : null;
  return {
    budget, engine: result.engine, elapsedMs: Math.round(elapsed),
    actualBest: result.actualBestMove?.uci ?? null,
    ranking: result.ranking, lines,
    expectedScoreGap: gap == null || gap < 0 ? null : round(gap),
    topMatchesActual: result.actualBestMove?.uci === top?.uci,
  };
}
const rows = [];
for (const p of positions) {
  const board = new Chess(p.fen);
  const legalMoves = board.moves({ verbose: true }).length;
  const byBudget = [];
  for (const nodes of budgets) {
    const start = performance.now();
    const result = await analyzeDeepPosition({ fen: p.fen, multiPv: 3, permitted: true },
      { enginePath, nodes, timeoutMs: 30_000 });
    byBudget.push(resultRow(result, performance.now() - start, nodes));
  }
  rows.push({ ...p, legalMoves, byBudget });
  console.error(p.id, legalMoves, byBudget.map(r => [r.actualBest, r.expectedScoreGap, r.elapsedMs]));
}
const median = v => { const s = v.slice().sort((a,b) => a-b); return s[Math.floor(s.length / 2)]; };
const summarize = (index) => {
  const ms = rows.map(r => r.byBudget[index].elapsedMs);
  const mates = rows.filter(r => r.provenSolutions);
  return {
    budget: budgets[index],
    matesMatchingProvenSolution: mates.filter(r => r.provenSolutions.includes(r.byBudget[index].actualBest)).length,
    mateFixtureCount: mates.length, topMatchesActual: rows.filter(r => r.byBudget[index].topMatchesActual).length,
    comparableTopTwoExpectedScoreGaps: rows.filter(r => r.byBudget[index].expectedScoreGap != null).length,
    medianWallMs: median(ms), maxWallMs: Math.max(...ms)
  };
};
const changed = rows.filter(r => r.byBudget[0].actualBest !== r.byBudget[1].actualBest).map(r => r.id);
const gaps = rows.filter(r => r.byBudget.every(b => b.expectedScoreGap != null));
const changedGapThreshold = gaps.filter(r => (r.byBudget[0].expectedScoreGap >= .15) !== (r.byBudget[1].expectedScoreGap >= .15)).map(r => r.id);
const receipt = {
  scope: 'Convenience fixture, not representative. Engine-depth comparison, not independent ground truth except pre-proven mates and legal move counts.',
  stockfishSha256: createHash('sha256').update(readFileSync(enginePath)).digest('hex'),
  puzzleFileSha256: createHash('sha256').update(readFileSync(puzzlePath)).digest('hex'),
  count: rows.length,
  summaries: budgets.map((_, i) => summarize(i)),
  changedBest: changed,
  comparableGapsAtBothBudgets: gaps.length,
  gapThresholdChangesAtIllustrativePoint15: changedGapThreshold,
  rows,
};
writeFileSync(outPath, JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({count: receipt.count, summaries: receipt.summaries, changedBest: changed, comparableGapsAtBothBudgets: gaps.length, gapThresholdChangesAtIllustrativePoint15: changedGapThreshold}, null, 2));
