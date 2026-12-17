import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Chess, DEFAULT_POSITION } from 'chess.js';
import { analyzePosition, analyzePlayed, checkedPosition } from '../src/engine.mjs';
import { exactMate } from '../src/puzzles.mjs';

const multipleMate = '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1';
const stalemate = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
const fromLichess = 'q3k1nr/1pp1nQpp/3p4/1P2p3/4P3/B1PP1b2/B5PP/5K2 b k - 0 17';

test('validated inputs prevent illegal positions and UCI command injection', async () => {
  await assert.rejects(analyzePosition({ fen: DEFAULT_POSITION + '\nquit' }), /full|complete/);
  await assert.rejects(analyzePosition({ moves: ['e2e5'] }), /Invalid move/);
  await assert.rejects(analyzePlayed({ played: 'e2e4q' }), /promotion|Invalid move/);
  await assert.rejects(analyzePosition({ fen: '7k/8/8/8/8/8/Q7/K7 w K - 0 1' }), /castling/i);
  await assert.rejects(analyzePosition({ fen: '7k/8/8/8/8/8/Q7/K7 w - - 0 1', nodes: 2.5 }), /integer/);
  await assert.rejects(analyzePosition({ enginePath: './not-approved' }), /absolute/);
  await assert.rejects(analyzePosition({ enginePath: '/openchess-no-engine-test' }), /not found/);
  assert.throws(() => checkedPosition('7k/8/8/8/8/8/7Q/K7 w - - 0 1'), /not to move/);
});

test('terminal positions do not start an engine', async () => {
  const result = await analyzePosition({ fen: stalemate, enginePath: '/openchess-no-engine-test' });
  assert.equal(result.terminal, 'stalemate');
  assert.equal(result.engine, null);
  const fourCycles = Array(4).fill(['g1f3', 'g8f6', 'f3g1', 'f6g8']).flat();
  const repeats = await analyzePosition({ moves: fourCycles, enginePath: '/openchess-no-engine-test' });
  assert.equal(repeats.terminal, 'fivefold-repetition');
});

test('exact mate-in-one includes every legal mating move and excludes stalemates', () => {
  const result = exactMate({ fen: multipleMate, maxMoves: 1 });
  assert.equal(result.status, 'proven');
  assert.deepEqual(result.solutions.map(sol => sol.san), ['Qe8#', 'Qf8#', 'Qg7#', 'Qh7#']);
  assert.equal(exactMate({ fen: stalemate }).status, 'no-mate-within-limit');
  assert.deepEqual(exactMate({ fen: multipleMate, budget: 1 }).solutions, []);
  assert.equal(exactMate({ fen: multipleMate, budget: 1 }).status, 'budget-exhausted');
});

test('CC0 Lichess example 00sHx proves mate-in-two against all defenses, not just its stored line', () => {
  const { board } = checkedPosition(fromLichess, ['e8d7']);
  const result = exactMate({ fen: board.fen() });
  assert.deepEqual(result.solutions, [{ uci: 'a2e6', san: 'Be6+', mateIn: 2 }]);
});

test('near the fifty-move rule, a legal defender claim prevents a purported forced mate', () => {
  const normal = exactMate({ fen: multipleMate });
  const high = exactMate({ fen: multipleMate.replace('0 1', '99 1') });
  assert.ok(normal.solutions.some(solution => solution.mateIn === 2));
  assert.ok(high.solutions.every(solution => solution.mateIn === 1));
});

async function mock(t, search) {
  const temp = await mkdtemp(join(tmpdir(), 'openchess-uci-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const path = join(temp, 'stockfish-fixture');
  const src = `#!${process.execPath}
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', command => {
  if (command === 'uci') console.log('id name Scripted Fixture (not Stockfish)\\noption name Threads type spin default 1 min 1 max 8\\noption name Hash type spin default 16 min 1 max 1024\\noption name MultiPV type spin default 1 min 1 max 5\\nuciok');
  if (command === 'isready') console.log('readyok');
  if (command === 'quit') rl.close();
  if (command.startsWith('go ')) { ${search} }
});
`;
  await writeFile(path, src, { mode: 0o700 });
  return path;
}

test('scripted UCI protocol: verify command order, legal PV, typed score and root-only comparison', {
  skip: process.platform === 'win32' ? 'The scripted fixture uses a POSIX shebang' : false,
}, async t => {
  const path = await mock(t, `
  if (command !== 'go nodes 1000' && command !== 'go nodes 1000 searchmoves a2a3') process.exit(41);
  const forced = command.includes('searchmoves');
  const move = forced ? 'a2a3' : 'e2e4';
  console.log('info depth 6 multipv 1 score cp ' + (forced ? '-8' : '24') + ' wdl 24 950 26 nodes 1000 pv ' + move + ' e7e5');
  console.log('bestmove ' + move);
  `);
  const result = await analyzePlayed({ played: 'a2a3', nodes: 1000, enginePath: path });
  assert.equal(result.cpLoss, 32);
  assert.equal(result.cpLossLowerBound, 32);
  assert.deepEqual(result.best.lines[0].san, ['e4', 'e5']);
  assert.equal(result.forced.engine.rootMove, 'a2a3');
  assert.deepEqual(result.best.lines[0].score, { kind: 'cp', value: 24, perspective: 'white', bound: 'exact' });
});

test('scripted UCI protocol: refuse a bogus legal-looking variation', {
  skip: process.platform === 'win32' ? 'The scripted fixture uses a POSIX shebang' : false,
}, async t => {
  const path = await mock(t, `
  console.log('info depth 3 score mate 4 nodes 1000 pv e2e4 e7a8');
  console.log('bestmove e2e4');
  `);
  await assert.rejects(analyzePosition({ multiPv: 1, nodes: 1000, enginePath: path }), /Invalid move/);
});

const realPath = process.env.OPENCHESS_TEST_STOCKFISH;
test('real Stockfish: reproduce a known mate, a black-to-move opening, and a poor move comparison', {
  skip: !realPath && 'Set OPENCHESS_TEST_STOCKFISH to an independently installed real engine',
}, async () => {
  const mate = await analyzePosition({ enginePath: realPath, fen: multipleMate, multiPv: 1, nodes: 20000 });
  assert.match(mate.engine.name, /Stockfish/i);
  assert.equal(mate.lines[0].score.kind, 'mate');
  assert.equal(mate.lines[0].score.value, 1);
  assert.ok(exactMate({ fen: multipleMate, maxMoves: 1 }).solutions.some(solution => solution.uci === mate.bestMove));
  const black = await analyzePosition({ enginePath: realPath, moves: ['e2e4'], multiPv: 2, nodes: 40000 });
  assert.equal(black.lines[0].score.perspective, 'black');
  assert.ok(new Chess(black.fen).moves().includes(black.bestSan));
  const poor = await analyzePlayed({ enginePath: realPath, played: 'g2g4', nodes: 50000 });
  assert.ok(poor.cpLossLowerBound > 10, `expected evidence of a notable drop, got ${JSON.stringify(poor)}`);
  assert.equal(poor.forced.bestMove, 'g2g4');
});
