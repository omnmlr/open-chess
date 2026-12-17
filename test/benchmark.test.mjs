import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makeBenchmark, gradeBenchmark, runBenchmark } from '../src/benchmark.mjs';

const answers = {
  'open-position': 'e2e4',
  'castling-rights': 'e1g1',
  'en-passant': 'e5d6',
  'in-check': 'e1e2',
  promotion: 'a7a8n',
  'back-rank': 'a1a8',
  'black-back-rank': 'a8a1',
  'queen-net': 'g6g7',
  'black-queen-net': 'g3g2',
};

function taskId(seed, name) {
  return createHash('sha256').update(JSON.stringify(['openchess-smoke-v1', seed, name])).digest('hex').slice(0, 20);
}

test('generators reproduce the same pack; isolated mode does not pass candidate moves', () => {
  const raw = makeBenchmark({ seed: 72 });
  assert.deepEqual(raw, makeBenchmark({ seed: 72 }));
  assert.notDeepEqual(raw.tasks.map((x) => x.id), makeBenchmark({ seed: 73 }).tasks.map((x) => x.id));
  const assisted = makeBenchmark({ seed: 72, mode: 'legality-assisted' });
  assert.notEqual(assisted.digest, raw.digest);
  for (const [i, task] of raw.tasks.entries()) {
    assert.deepEqual(Object.keys(task), ['id', 'kind', 'fen', 'instruction']);
    assert.equal(task.id, assisted.tasks[i].id);
    const name = Object.keys(answers).find((label) => taskId(72, label) === task.id);
    assert.match(task.id, /^[0-9a-f]{20}$/);
    assert.ok(assisted.tasks[i].legalMoves.includes(answers[name]));
  }
});

test('known legal castling, en passant, underpromotion, check response and mate answers verify', () => {
  const pack = JSON.parse(JSON.stringify(makeBenchmark()));
  const responses = Object.entries(answers).map(([id, move]) => ({ id: taskId(pack.seed, id), move }));
  const result = gradeBenchmark({ pack, responses, conditions: { model: 'fixture', usage: { output_tokens: 9 } } });
  assert.equal(result.summary.passed, 9);
  assert.equal(result.byKind.mate1.passed, 4);
  assert.equal(result.byKind.legal.passed, 5);
  assert.equal(result.conditions.model, 'fixture');
  assert.equal(result.conditions.modelRevision, null);
  assert.match(result.limitation, /not an Elo estimate/);
});

test('missing, malformed, illegal, legal-but-wrong, timed-out, error are different', () => {
  const pack = makeBenchmark();
  const result = gradeBenchmark({ pack, responses: [
    { id: taskId(pack.seed, 'open-position'), move: 'e2e5' },
    { id: taskId(pack.seed, 'castling-rights'), move: 'O-O' },
    { id: taskId(pack.seed, 'promotion'), move: 'a7a8' },
    { id: taskId(pack.seed, 'back-rank'), move: 'a1a2' },
    { id: taskId(pack.seed, 'in-check'), status: 'timeout', elapsedMs: 50 },
    { id: taskId(pack.seed, 'queen-net'), status: 'error' },
  ] });
  assert.deepEqual(result.summary.outcomes, {
    passed: 0, 'not-mate': 1, 'invalid-format': 1, illegal: 2, timeout: 1, error: 1, missing: 3,
  });
  assert.equal(result.summary.legal, 1);
  assert.equal(result.summary.total, 9);
});

test('tampered prompts, digests and metadata do not grade as the published pack', () => {
  const pack = makeBenchmark({ limit: 3 });
  assert.throws(() => gradeBenchmark({ pack: { ...pack, mode: 'legality-assisted' }, responses: [] }), /exactly match/);
  pack.tasks[0].instruction += ' Answer: e2e4';
  assert.throws(() => gradeBenchmark({ pack, responses: [] }), /exactly match/);
  const good = makeBenchmark({ limit: 3 });
  const response = { id: good.tasks[0].id, move: 'e2e4' };
  assert.throws(() => gradeBenchmark({ pack: good, responses: [response, response] }), /duplicate/);
  assert.throws(() => gradeBenchmark({ pack: good, responses: [{ id: 'extra' }] }), /unknown/);
  assert.throws(() => gradeBenchmark({ pack: good, responses: [], conditions: { timeLimitMs: -2 } }), /time limit/);
});

test('local callback accepts only one task at a time and cannot mutate the grading pack', async () => {
  const seen = [];
  const report = await runBenchmark({
    conditions: { model: 'answer-map positive control', toolAvailability: 'fixture' },
    chooseMove(task) {
      seen.push(task.id);
      assert.equal(task.legalMoves, undefined);
      task.fen = 'tampered';
      return answers[Object.keys(answers).find((name) => taskId(1, name) === task.id)];
    },
  });
  assert.equal(seen.length, 9);
  assert.equal(report.summary.passed, 9);
});

test('timeout aborts the callback, stops further submissions, and cannot masquerade as a pass', async () => {
  let called = 0;
  let aborted = false;
  const result = await runBenchmark({
    timeoutMs: 18,
    chooseMove(_task, { signal }) {
      called += 1;
      return new Promise((resolve) => signal.addEventListener('abort', () => {
        aborted = true;
        resolve('e2e4');
      }));
    },
  });
  assert.equal(called, 1);
  assert.equal(aborted, true);
  assert.equal(result.summary.outcomes.timeout, 1);
  assert.equal(result.summary.outcomes.missing, 8);
});
