import assert from 'node:assert/strict';
import { createCareerArchive } from '../../src/career-archive.mjs';

const good = '[White "fixture"]\n[Black "opponent"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
let rows = [], sequence = 0;
const make = (overrides = {}) => ({
  rules: 'chess',
  url: 'https://www.chess.com/game/live/9876500000000000000' + (++sequence),
  end_time: 1704110400,
  time_class: 'rapid',
  rated: true,
  pgn: good,
  ...overrides
});
const base = 'https://api.chess.com/pub/player/fixture/games';
const archive = createCareerArchive({
  now: () => Date.UTC(2026, 0, 1),
  fetchImpl: async (url, options) => {
    assert.equal(options.credentials, 'omit');
    if (url === base + '/archives') return Response.json({ archives: [base + '/2024/01'] });
    assert.equal(url, base + '/2024/01');
    return Response.json({ games: rows });
  }
});
const cases = [
  ['valid', [make()], [1, 0, 0, 1]],
  ['same-record-twice', (r => [r, r])(make()), [2, 0, 1, 1]],
  ['same-id-changed-digest', (r => [r, { ...r, rated: false }])(make()), [2, 0, 0, 1]],
  ['nonstandard-provider', [make({ rules: 'crazyhouse' })], [1, 1, 0, 0]],
  ['bad-locator', [make({ url: 'bad' })], [1, 1, 0, 0]],
  ['missing-completed-marker', [make({ pgn: good.replace('[Result "0-1"]', '[Result "*"]') })], [1, 1, 0, 0]],
  ['invalid-pgn', [make({ pgn: good.replace('f3', 'Bxg8') })], [1, 1, 0, 0]],
  ['nonmatching-player', [make({ pgn: good.replace('fixture', 'other') })], [1, 1, 0, 0]],
  ['unknown-time-class-and-no-rated', [make({ time_class: 'experimental', rated: null })], [1, 0, 0, 1]]
];
try {
  const observed = [];
  for (const [example, observations, expected] of cases) {
    rows = observations;
    const job = archive.start({ platform: 'chess.com', username: 'fixture', permitted: true });
    await archive.waitForIdle();
    const { complete, providerRecordsSeen, rejectedObservations, duplicateObservations, imported } = archive.status(job.jobToken);
    assert.equal(complete, true, example);
    assert.deepEqual([providerRecordsSeen, rejectedObservations, duplicateObservations, imported], expected, example);
    observed.push({ example, providerRecordsSeen, rejectedObservations, duplicateObservations, imported });
    archive.delete(job.jobToken);
  }
  console.log(JSON.stringify({ source: 'synthetic-offline-chesscom-month', observed }, null, 2));
} finally {
  await archive.close();
}
