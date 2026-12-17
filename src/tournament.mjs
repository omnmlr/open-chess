import { createHash } from 'node:crypto';
import { Chess } from 'chess.js';

const VERSION = 'openchess-local-round-robin-v1';
const FORMAT = 'fen-start-and-current/public-uci-history/v1';
const START = new Chess().fen();
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/u;
const SEAT = /^[a-z0-9][a-z0-9_-]{0,31}$/u;
const MODES = new Set(['unassisted', 'legality-assisted', 'engine-assisted']);
const META = ['model', 'modelRevision', 'client', 'reasoningEffort', 'inferenceBudget', 'toolAvailability',
  'adapterIdentity', 'notes'];
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const uci = ({ from, to, promotion }) => from + to + (promotion ?? '');

function integer(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer from ${min} through ${max}.`);
  }
  return value;
}

function boardOutcome(board, count) {
  if (board.isCheckmate()) return [board.turn() === 'w' ? '0-1' : '1-0', 'checkmate'];
  if (board.isStalemate()) return ['1/2-1/2', 'stalemate'];
  if (board.isInsufficientMaterial()) return ['1/2-1/2', 'insufficient-material'];
  if (count >= 5) return ['1/2-1/2', 'fivefold-repetition'];
  if (Number(board.fen().split(' ')[4]) >= 150) return ['1/2-1/2', '75-move-rule'];
  return null;
}

function positionKey(board) {
  return board.fen().split(' ').slice(0, 4).join(' ');
}

function normalizeOpening(fen) {
  if (typeof fen !== 'string' || fen.length > 160 || /[^a-zA-Z0-9 /-]/u.test(fen) || fen.split(' ').length !== 6) {
    throw new TypeError('Each starting position must be a complete standard chess FEN.');
  }
  const board = new Chess(fen);
  const previous = board.turn() === 'w' ? 'b' : 'w';
  if (board.findPiece({ type: 'p', color: 'w' }).length > 8
      || board.findPiece({ type: 'p', color: 'b' }).length > 8
      || board.isAttacked(board.findPiece({ type: 'k', color: previous })[0], board.turn())) {
    throw new TypeError('Starting position has impossible king or pawn placement.');
  }
  for (const [flag, king, rook, color] of [
    ['K', 'e1', 'h1', 'w'], ['Q', 'e1', 'a1', 'w'], ['k', 'e8', 'h8', 'b'], ['q', 'e8', 'a8', 'b'],
  ]) {
    if (fen.split(' ')[2].includes(flag) && (board.get(king)?.type !== 'k' || board.get(king)?.color !== color
        || board.get(rook)?.type !== 'r' || board.get(rook)?.color !== color)) {
      throw new TypeError('Starting position has invalid castling rights.');
    }
  }
  if (boardOutcome(board, 1)) throw new TypeError('Starting position is terminal.');
  return board.fen();
}

function participantMetadata(x) {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !SEAT.test(x.id)
      || !MODES.has(x.assistance) || typeof x.chooseMove !== 'function') {
    throw new TypeError('Each participant needs a lowercase ID, an assistance mode and an authorized chooseMove callback.');
  }
  const values = x.conditions ?? {};
  if (!values || typeof values !== 'object' || Array.isArray(values)
     || Object.keys(values).some((key) => !META.includes(key))) throw new TypeError('Unknown participant condition.');
  const conditions = {};
  for (const key of META) {
    const value = values[key] ?? null;
    if (value !== null && (typeof value !== 'string' || value.length > 512)) {
      throw new TypeError('Participant conditions must be short strings.');
    }
    conditions[key] = value;
  }
  return { id: x.id, assistance: x.assistance, conditions };
}

async function requestMove(callback, position, timeoutMs) {
  const signal = new AbortController();
  let timer;
  const started = performance.now();
  const timerResult = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve({ status: 'timeout' });
      signal.abort();
    }, timeoutMs);
  });
  try {
    const result = await Promise.race([
      timerResult,
      Promise.resolve().then(() => callback(position, { signal: signal.signal }))
        .then((move) => ({ status: 'submitted', move }), () => ({ status: 'adapter-error' })),
    ]);
    const elapsedMs = performance.now() - started;
    if (elapsedMs >= timeoutMs) {
      signal.abort();
      return { status: 'timeout', elapsedMs };
    }
    return { ...result, elapsedMs };
  } finally {
    clearTimeout(timer);
  }
}

function standingsFor(meta, games) {
  const standings = new Map(meta.map(({ id }) => [id, {
    id, points: 0, wins: 0, draws: 0, losses: 0, boardFinishes: 0,
    forfeits: 0, forfeitWins: 0, unfinished: 0, notStarted: 0,
  }]));
  for (const game of games) {
    const white = standings.get(game.white), black = standings.get(game.black);
    if (game.status === 'not-started') {
      white.notStarted++; black.notStarted++;
    } else if (game.result === '*') {
      white.unfinished++; black.unfinished++;
    } else {
      if (game.status === 'board-finished') {
        white.boardFinishes++; black.boardFinishes++;
      }
      if (game.result === '1/2-1/2') {
        white.draws++; black.draws++; white.points += 0.5; black.points += 0.5;
      } else {
        const [winner, loser] = game.result === '1-0' ? [white, black] : [black, white];
        winner.wins++; winner.points++; loser.losses++;
        if (game.status === 'protocol-forfeit') {
          loser.forfeits++; winner.forfeitWins++;
        }
      }
    }
  }
  return [...standings.values()].sort((a, b) => b.points - a.points || (a.id < b.id ? -1 : 1));
}

export async function runTournament({
  participants, seed = 1, starts = [START], maxPlies = 120, timeoutMs = 10_000, totalMaxMs = 120_000,
} = {}) {
  integer(seed, 'seed', 0, Number.MAX_SAFE_INTEGER);
  integer(maxPlies, 'maxPlies', 1, 512);
  integer(timeoutMs, 'timeoutMs', 1, 60_000);
  integer(totalMaxMs, 'totalMaxMs', 1, 900_000);
  if (!Array.isArray(participants) || participants.length < 2 || participants.length > 6) {
    throw new RangeError('Supply 2–6 participants.');
  }
  if (!Array.isArray(starts) || starts.length < 1 || starts.length > 4) throw new RangeError('Supply 1–4 starts.');
  const meta = participants.map(participantMetadata).sort((a, b) => a.id < b.id ? -1 : 1);
  const playerById = new Map(participants.map(({ id, assistance, chooseMove }) => [id, { id, assistance, chooseMove }]));
  if (playerById.size !== meta.length) throw new TypeError('Duplicate participant ID.');
  const openingFens = starts.map(normalizeOpening);
  if (new Set(openingFens).size !== openingFens.length) throw new TypeError('Duplicate starting position.');
  const pairings = [];
  for (let i = 0; i < meta.length; i++) {
    for (let j = i + 1; j < meta.length; j++) {
      for (const fen of openingFens) {
        for (const [white, black] of [[meta[i].id, meta[j].id], [meta[j].id, meta[i].id]]) {
          pairings.push({ id: digest([VERSION, seed, fen, white, black]), white, black, fen });
        }
      }
    }
  }
  pairings.sort((a, b) => a.id < b.id ? -1 : 1);
  const manifest = { version: VERSION, seed, participants: meta, starts: openingFens, pairings,
    maxPlies, timeoutMs, totalMaxMs, representation: FORMAT,
    moveRule: 'one UCI submission per turn; no hints, retries, fallbacks, or automatic draw claims' };
  const gameStart = performance.now();
  const games = [];
  let stopReason;
  for (const pair of pairings) {
    if (stopReason || performance.now() - gameStart >= totalMaxMs) {
      stopReason ??= 'tournament-budget';
      games.push({ ...pair, status: 'not-started', result: '*', reason: stopReason, moves: [], pgn: null });
      continue;
    }
    const board = new Chess(pair.fen);
    board.setHeader('Event', 'OpenChess local benchmark');
    board.setHeader('White', pair.white);
    board.setHeader('Black', pair.black);
    const counts = new Map([[positionKey(board), 1]]);
    const history = [];
    let result = '*', status = 'incomplete', reason = 'ply-limit';
    while (history.length < maxPlies) {
      const remaining = Math.floor(totalMaxMs - (performance.now() - gameStart));
      if (remaining <= 0) {
        stopReason = reason = 'tournament-budget';
        break;
      }
      const side = board.turn() === 'w' ? 'white' : 'black';
      const player = playerById.get(pair[side]);
      const candidates = board.moves({ verbose: true });
      const payload = { gameId: pair.id, player: player.id, side, initialFen: pair.fen,
        fen: board.fen(), history: history.map((row) => row.move) };
      if (player.assistance !== 'unassisted') payload.legalMoves = candidates.map(uci).sort();
      const response = await requestMove(player.chooseMove, payload, Math.min(timeoutMs, remaining));
      if (response.status === 'timeout') {
        if (remaining <= timeoutMs) {
          stopReason = reason = 'tournament-budget';
        } else {
          stopReason = 'adapter-timeout';
          status = 'protocol-forfeit';
          reason = 'turn-timeout';
          result = side === 'white' ? '0-1' : '1-0';
        }
        break;
      }
      const move = typeof response.move === 'string' && response.move.length <= 64 ? response.move.trim() : '';
      const match = UCI.test(move) ? candidates.find((candidate) => uci(candidate) === move) : undefined;
      if (response.status === 'adapter-error' || !match) {
        status = 'protocol-forfeit';
        reason = response.status === 'adapter-error' ? response.status : UCI.test(move) ? 'illegal-move' : 'invalid-format';
        result = side === 'white' ? '0-1' : '1-0';
        break;
      }
      board.move(match);
      history.push({ move, elapsedMs: response.elapsedMs });
      const key = positionKey(board);
      const repetitions = (counts.get(key) ?? 0) + 1;
      counts.set(key, repetitions);
      const terminal = boardOutcome(board, repetitions);
      if (terminal) {
        [result, reason] = terminal;
        status = 'board-finished';
        break;
      }
    }
    board.setHeader('Result', result);
    games.push({ ...pair, status, result, reason, moves: history, pgn: board.pgn() });
  }
  return { manifest, digest: digest(manifest), games, standings: standingsFor(meta, games),
    stopped: stopReason ?? null, limitation: 'Local declared conditions, not attestations or an Elo estimate.' };
}
