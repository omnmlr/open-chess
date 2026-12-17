import { Chess } from 'chess.js';

const DAY = 86_400_000;
const INTERVAL_DAYS = [1, 3, 7, 14, 30];
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/u;
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function identifier(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) {
    throw new TypeError(name + ' must be a nonempty string of at most 256 characters');
  }
  return value;
}
function instant(value) {
  if (typeof value !== 'string' && typeof value !== 'number' && !(value instanceof Date)) {
    throw new TypeError('Time must be an ISO timestamp, epoch milliseconds, or Date');
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError('Invalid time');
  return date.getTime();
}
function list(value, name) {
  if (!Array.isArray(value)) throw new TypeError(name + ' must be an array');
  return value;
}

// One opportunity per game/motif: retain any miss and its highest severity.
export function assess(observations) {
  const groups = new Map();
  for (const row of list(observations, 'observations')) {
    const game = identifier(row.gameId, 'gameId');
    const motif = identifier(row.motif, 'motif');
    if (typeof row.missed !== 'boolean') throw new TypeError('missed must be boolean');
    if (!Number.isFinite(row.severity) || row.severity < 0 || row.severity > 1) {
      throw new RangeError('severity must be between 0 and 1');
    }
    if (!groups.has(motif)) groups.set(motif, new Map());
    const games = groups.get(motif);
    const prev = games.get(game);
    games.set(game, { missed: Boolean(prev?.missed || row.missed),
      severity: Math.max(prev?.severity ?? 0, row.missed ? row.severity : 0) });
  }
  const motifs = [];
  for (const [motif, games] of groups) {
    const values = [...games.values()];
    const misses = values.filter(v => v.missed).length;
    const estimatedMissRate = (misses + 1) / (games.size + 2);
    const severity = misses ? values.reduce((sum, v) => sum + v.severity, 0) / misses : 0;
    const evidence = games.size >= 5 && misses >= 2 ? 'repeated' : 'limited';
    motifs.push({ motif, games: games.size, misses, estimatedMissRate, severity,
      priority: evidence === 'repeated' ? estimatedMissRate * severity : 0, evidence });
  }
  motifs.sort((a, b) => b.priority - a.priority || cmp(a.motif, b.motif));
  return { motifs };
}

function prepare(item) {
  identifier(item?.id, 'item.id');
  identifier(item.motif, 'item.motif');
  if (item.gameId != null) identifier(item.gameId, 'item.gameId');
  if (typeof item.fen !== 'string' || item.fen.length > 128) throw new TypeError('Invalid exercise FEN');
  const board = new Chess(item.fen);
  const solutions = list(item.solutions, 'solutions');
  const legalMoves = new Set(board.moves({ verbose: true }).map(m => m.from + m.to + (m.promotion ?? '')));
  if (!solutions.length || solutions.some(move => typeof move !== 'string' || !UCI.test(move) || !legalMoves.has(move))) {
    throw new TypeError('Exercise must specify at least one legal UCI solution');
  }
  return { key: board.fen().split(' ').slice(0, 4).join(' '), legalMoves };
}

function history(attempts, cutoff) {
  return list(attempts, 'attempts')
    .map(a => ({ ...a, time: instant(a.occurredAt) }))
    .filter(a => a.time <= cutoff)
    .sort((a, b) => a.time - b.time);
}

function oldAttempts(item, key, records) {
  return records.filter(a => a.itemId === item.id || a.positionKey === key);
}

function dueTime(records) {
  let streak = 0;
  for (const record of records) {
    if (record.result === 'correct' && record.hintsUsed === 0) {
      streak = Math.min(INTERVAL_DAYS.length, streak + 1);
    } else streak = 0;
  }
  return records.at(-1).time + DAY * INTERVAL_DAYS[Math.max(0, streak - 1)];
}

export function nextExercise({ items, attempts = [], assessment, now = Date.now() }) {
  const cutoff = instant(now);
  const records = history(attempts, cutoff);
  const recent = records.at(-1);
  const rank = new Map((assessment?.motifs ?? []).map(m => [m.motif, m]));
  const seen = new Set();
  const due = [];
  const fresh = [];
  for (const item of list(items, 'items')) {
    if (seen.has(item.id)) throw new TypeError('Duplicate exercise id: ' + item.id);
    seen.add(item.id);
    const { key } = prepare(item);
    const old = oldAttempts(item, key, records);
    const motif = rank.get(item.motif);
    const priority = motif?.evidence === 'repeated' ? motif.priority : 0;
    const visible = { id: item.id, motif: item.motif, fen: item.fen, ...(item.gameId == null ? {} : { gameId: item.gameId }) };
    if (old.length) {
      const dueAt = dueTime(old);
      if (dueAt <= cutoff) due.push({ item: visible, mode: 'review', reason: 'Spaced review is due.', dueAt, priority });
    } else {
      const sameMotif = records.filter(a => a.motif === item.motif);
      const practiced = sameMotif.some(a => a.result === 'correct' && a.hintsUsed === 0);
      const mode = item.gameId == null && practiced ? 'transfer' : priority ? 'practice' : 'diagnostic';
      const reason = priority ? motif.misses + ' misses across ' + motif.games + ' eligible games.'
        : 'Not enough evidence for a recurring weakness; sample this skill.';
      fresh.push({ item: visible, mode, reason, dueAt: null, priority, exposure: sameMotif.length });
    }
  }
  due.sort((a, b) => a.dueAt - b.dueAt || b.priority - a.priority || cmp(a.item.id, b.item.id));
  fresh.sort((a, b) => b.priority - a.priority || a.exposure - b.exposure
    || Number(a.item.motif === recent?.motif) - Number(b.item.motif === recent?.motif) || cmp(a.item.id, b.item.id));
  // Interleave evidence gathering with backlog review instead of starving either.
  const chosen = due.length && recent?.mode !== 'review' ? due[0] : fresh[0] ?? due[0];
  if (!chosen) return null;
  return { item: chosen.item, mode: chosen.mode, reason: chosen.reason,
    dueAt: chosen.dueAt == null ? null : new Date(chosen.dueAt).toISOString() };
}

export function submitAttempt({ item, move, hintsUsed = 0, attempts = [], now = Date.now() }) {
  const cutoff = instant(now);
  if (!Number.isSafeInteger(hintsUsed) || hintsUsed < 0) throw new TypeError('hintsUsed must be a nonnegative integer');
  const { key, legalMoves } = prepare(item);
  if (typeof move !== 'string' || !UCI.test(move) || !legalMoves.has(move)) {
    throw new TypeError('Move is not legal UCI in this exercise position');
  }
  const records = history(attempts, cutoff);
  const previous = oldAttempts(item, key, records);
  const practiced = records.some(a => a.motif === item.motif && a.result === 'correct' && a.hintsUsed === 0);
  const mode = previous.length ? 'review' : item.gameId == null && practiced && hintsUsed === 0 ? 'transfer' : 'practice';
  const result = item.solutions.includes(move) ? 'correct' : 'incorrect';
  const event = { itemId: item.id, motif: item.motif, positionKey: key, move, result, mode, hintsUsed,
    occurredAt: new Date(cutoff).toISOString() };
  return { ...event, dueAt: new Date(dueTime([...previous, { ...event, time: cutoff }])).toISOString() };
}
