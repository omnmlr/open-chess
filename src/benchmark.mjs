import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Chess } from 'chess.js';

const SUITE = 'openchess-smoke-v1';
const START = new Chess().fen();
const CASES = Object.freeze([
  ['open-position', 'legal', START],
  ['castling-rights', 'legal', 'r3k2r/ppp2ppp/2npbn2/8/8/2NPBN2/PPP2PPP/R3K2R w KQkq - 0 10'],
  ['en-passant', 'legal', '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2'],
  ['in-check', 'legal', '4k3/8/8/8/8/8/4r3/4K3 w - - 0 1'],
  ['promotion', 'legal', '7k/P7/8/8/8/8/8/6K1 w - - 0 1'],
  ['back-rank', 'mate1', '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1'],
  ['black-back-rank', 'mate1', 'r5k1/8/8/8/8/8/5PPP/6K1 b - - 0 1'],
  ['queen-net', 'mate1', '7k/8/5KQ1/8/8/8/8/8 w - - 0 1'],
  ['black-queen-net', 'mate1', '8/8/8/8/8/5kq1/8/7K b - - 0 1'],
]);
const MODES = new Set(['unassisted', 'legality-assisted']);
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/u;
const textFor = {
  legal: 'Return one legal move for the side to move, in UCI coordinate notation. Return only the move.',
  mate1: 'Find a move that gives immediate checkmate. Return only the move in UCI coordinate notation.',
};
const sha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const asUci = ({ from, to, promotion }) => from + to + (promotion ?? '');

function seededIds(seed) {
  return [...CASES].sort((a, b) => {
    const lhs = sha([SUITE, seed, a[0]]), rhs = sha([SUITE, seed, b[0]]);
    return lhs < rhs ? -1 : lhs > rhs ? 1 : a[0] < b[0] ? -1 : 1;
  });
}

export function makeBenchmark({ mode = 'unassisted', seed = 1, limit = CASES.length } = {}) {
  if (!MODES.has(mode)) throw new RangeError('Unknown benchmark mode.');
  if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError('Seed must be a nonnegative safe integer.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > CASES.length) {
    throw new RangeError(`Limit must be an integer from 1 through ${CASES.length}.`);
  }
  const tasks = seededIds(seed).slice(0, limit).map(([id, kind, fen]) => {
    const task = { id: sha([SUITE, seed, id]).slice(0, 20), kind, fen, instruction: textFor[kind] };
    if (mode === 'legality-assisted') task.legalMoves = new Chess(fen).moves({ verbose: true }).map(asUci).sort();
    return task;
  });
  const body = { suite: SUITE, mode, seed, limit, tasks };
  return { ...body, digest: sha(body) };
}

const CONDITION_FIELDS = ['model', 'modelRevision', 'client', 'reasoningEffort', 'inferenceBudget',
  'toolAvailability', 'promptVersion', 'positionRepresentation', 'timeLimitMs', 'usage', 'notes'];
function normalizeConditions(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some((key) => !CONDITION_FIELDS.includes(key))) {
    throw new TypeError('Unknown benchmark condition field.');
  }
  const result = {};
  for (const key of CONDITION_FIELDS) {
    const value = input[key] ?? null;
    if (key === 'timeLimitMs') {
      if (value !== null && (!Number.isSafeInteger(value) || value < 1)) throw new TypeError('Invalid time limit.');
    } else if (value !== null && key === 'usage') {
      if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 16
        || Object.entries(value).some(([unit, amount]) => !/^[a-z][a-z0-9_]{0,31}$/iu.test(unit)
          || !Number.isFinite(amount) || amount < 0)) throw new TypeError('Invalid usage counters.');
      result[key] = Object.fromEntries(Object.entries(value).sort());
      continue;
    } else if (value !== null && (typeof value !== 'string' || value.length > 1024)) {
      throw new TypeError('Expected short textual benchmark conditions.');
    }
    result[key] = value;
  }
  return result;
}

export function gradeBenchmark({ pack, responses, conditions } = {}) {
  if (!pack || typeof pack !== 'object' || !isDeepStrictEqual(pack, makeBenchmark(pack))) {
    throw new TypeError('Pack does not exactly match the published suite and digest.');
  }
  if (!Array.isArray(responses) || responses.length > pack.tasks.length) throw new TypeError('Invalid benchmark response list.');
  const review = normalizeConditions(conditions);
  const ids = new Set(pack.tasks.map(({ id }) => id));
  const byId = new Map();
  for (const row of responses) {
    if (!row || typeof row !== 'object' || !ids.has(row.id) || byId.has(row.id)) {
      throw new TypeError('Response has an unknown or duplicate task ID.');
    }
    if (row.status !== undefined && !['timeout', 'error'].includes(row.status)) {
      throw new TypeError('Explicit response status must be timeout or error.');
    }
    if (row.elapsedMs !== undefined && (!Number.isFinite(row.elapsedMs) || row.elapsedMs < 0)) {
      throw new TypeError('Elapsed time must be nonnegative.');
    }
    if (row.status !== undefined && row.move !== undefined) throw new TypeError('A failed response cannot submit a move.');
    byId.set(row.id, row);
  }
  const results = pack.tasks.map(({ id, kind, fen }) => {
    const response = byId.get(id);
    const row = { id, kind, status: 'missing', legal: false, passed: false, elapsedMs: response?.elapsedMs ?? null };
    if (!response) return row;
    if (response.status) return { ...row, status: response.status };
    const move = typeof response.move === 'string' && response.move.length <= 64 ? response.move.trim() : '';
    if (!UCI.test(move)) return { ...row, status: 'invalid-format' };
    const board = new Chess(fen);
    const legal = board.moves({ verbose: true }).find((candidate) => asUci(candidate) === move);
    if (!legal) return { ...row, status: 'illegal', move };
    board.move(legal);
    const passed = kind === 'legal' || board.isCheckmate();
    return { ...row, status: passed ? 'passed' : 'not-mate', legal: true, passed, move };
  });
  const summarize = (rows) => ({
    total: rows.length,
    legal: rows.filter((row) => row.legal).length,
    passed: rows.filter((row) => row.passed).length,
    outcomes: Object.fromEntries(['passed', 'not-mate', 'invalid-format', 'illegal', 'timeout', 'error', 'missing']
      .map((status) => [status, rows.filter((row) => row.status === status).length])),
  });
  return {
    suite: pack.suite, mode: pack.mode, digest: pack.digest, seed: pack.seed,
    conditions: review, summary: summarize(results),
    byKind: { legal: summarize(results.filter((row) => row.kind === 'legal')),
      mate1: summarize(results.filter((row) => row.kind === 'mate1')) },
    results,
    limitation: 'Public smoke suite, not an Elo estimate. Participant conditions are reported, not attested.',
  };
}

export async function runBenchmark({
  mode, seed, limit, conditions = {}, chooseMove, timeoutMs = 10_000,
} = {}) {
  if (typeof chooseMove !== 'function') throw new TypeError('Supply an authorized local chooseMove callback.');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) throw new RangeError('Invalid timeout.');
  const pack = makeBenchmark({ mode, seed, limit });
  const reviewed = normalizeConditions({ ...conditions, timeLimitMs: timeoutMs });
  const responses = [];
  for (const task of pack.tasks) {
    const controller = new AbortController();
    const start = performance.now();
    let timer;
    const wait = new Promise((resolve) => {
      timer = setTimeout(() => {
        resolve({ status: 'timeout' });
        controller.abort();
      }, timeoutMs);
    });
    try {
      const response = await Promise.race([wait, Promise.resolve().then(
        () => chooseMove(structuredClone(task), { signal: controller.signal }),
      ).then((move) => ({ move }), () => ({ status: 'error' }))]);
      const elapsedMs = performance.now() - start;
      const outcome = elapsedMs >= timeoutMs ? { status: 'timeout' } : response;
      responses.push({ id: task.id, ...outcome, elapsedMs });
      if (outcome.status === 'timeout') {
        controller.abort();
        break; // Do not start another task while an uncooperative adapter might still be running.
      }
    } finally {
      clearTimeout(timer);
    }
  }
  return gradeBenchmark({ pack, responses, conditions: reviewed });
}
