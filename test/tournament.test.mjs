import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { runTournament } from '../src/tournament.mjs';

const fool = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
const participants = (chooseMove) => ['alpha', 'beta'].map((id) => ({
  id, assistance: 'unassisted', chooseMove, conditions: { model: 'scripted control' },
}));

test('mirrored games end in real mate; both PGNs can be replayed and assignment is deterministic', async () => {
  const called = [];
  const options = { seed: 55, participants: participants((position) => {
    assert.equal(position.legalMoves, undefined);
    assert.equal(Object.keys(position).sort().join(','), 'fen,gameId,history,initialFen,player,side');
    called.push(position.gameId);
    return fool[position.history.length];
  }) };
  const results = await runTournament(options);
  const rerun = await runTournament({ ...options, participants: options.participants.reverse() });
  assert.equal(results.digest, rerun.digest);
  assert.deepEqual(results.manifest, rerun.manifest);
  assert.equal(new Set(called).size, 2);
  for (const game of results.games) {
    assert.equal(game.reason, 'checkmate');
    assert.equal(game.result, '0-1');
    assert.equal(game.status, 'board-finished');
    const board = new Chess();
    board.loadPgn(game.pgn);
    assert.equal(board.isCheckmate(), true);
    assert.equal(board.getHeaders().Result, game.result);
  }
  assert.deepEqual(results.standings.map(({ id, wins, losses }) => [id, wins, losses]),
    [['alpha', 1, 1], ['beta', 1, 1]]);
});

test('tracked assistance gates legal lists, and a ply cutoff is neither a scored tie nor an official draw', async () => {
  const [a, b] = participants(({ legalMoves }) => legalMoves[0]);
  a.assistance = 'legality-assisted';
  b.chooseMove = ({ legalMoves }) => {
    assert.equal(legalMoves, undefined);
    return 'e2e4';
  };
  const report = await runTournament({ participants: [a, b], maxPlies: 1 });
  assert.equal(report.games.length, 2);
  assert.ok(report.games.every(({ reason, result }) => reason === 'ply-limit' && result === '*'));
  assert.ok(report.standings.every(({ points, draws, unfinished }) => points === 0 && draws === 0 && unfinished === 2));
});

test('only automatic fivefold ends a repeated game; claimable threefold is not scored automatically', async () => {
  const loop = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  const report = await runTournament({ participants: participants(({ history }) => loop[history.length % 4]) });
  assert.ok(report.games.every(({ reason, result, moves }) =>
    reason === 'fivefold-repetition' && result === '1/2-1/2' && moves.length === 16));
});

test('75-move automatic draw and checkmate on that ply are distinguished', async () => {
  const start = '6k1/5ppp/8/8/8/8/8/R5K1 w - - 149 76';
  const draw = await runTournament({ starts: [start], participants: participants(() => 'a1a2') });
  assert.ok(draw.games.every(({ reason, result }) => reason === '75-move-rule' && result === '1/2-1/2'));
  const mate = await runTournament({ starts: [start], participants: participants(() => 'a1a8') });
  assert.ok(mate.games.every(({ reason, result }) => reason === 'checkmate' && result === '1-0'));
});

test('illegal outputs forfeit instead of receiving a corrected move, fallback or retry', async () => {
  let calls = 0;
  const result = await runTournament({ participants: participants(() => { calls++; return 'a1a8'; }) });
  assert.equal(calls, 2);
  assert.ok(result.games.every(({ reason, moves, status }) =>
    reason === 'illegal-move' && moves.length === 0 && status === 'protocol-forfeit'));
});

test('one adapter timeout marks a protocol forfeit and stops future starts', async () => {
  const result = await runTournament({
    participants: participants(() => new Promise(() => {})), timeoutMs: 20,
  });
  assert.equal(result.stopped, 'adapter-timeout');
  assert.equal(result.games[0].reason, 'turn-timeout');
  assert.equal(result.games[1].status, 'not-started');
  assert.equal(result.games[1].pgn, null);
});

test('invalid limits, duplicate names and illegal/terminal setups are refused before launching', async () => {
  const both = participants(() => { throw new Error('must not invoke'); });
  await assert.rejects(runTournament({ participants: [both[0], both[0]] }), /Duplicate/);
  await assert.rejects(runTournament({ participants: both, starts: ['8/8/8/8/8/8/4k3/4K3 w - - 0 1'] }), /impossible/);
  await assert.rejects(runTournament({ participants: both, starts: ['8/8/8/8/8/8/4k3/R5K1 w K - 0 1'] }), /castling/);
  await assert.rejects(runTournament({ participants: both, starts: ['8/8/8/8/8/8/4k3/6K1 w - - 0 1'] }), /terminal/);
});
