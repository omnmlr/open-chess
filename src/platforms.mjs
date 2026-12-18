import { Chess } from 'chess.js';
import {pushUci} from './rules.mjs';

const LICHESS = 'https://lichess.org';
const CHESSCOM = 'https://api.chess.com';
const USER_AGENT = 'OpenChess (https://github.com/omnmlr/open-chess)';
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PGN_CHARS = 64 * 1024;
const MAX_ARCHIVES = 6;
const SINCE_MIN = 1356998400070;
const USERNAME = /^[a-zA-Z0-9_-]{1,32}$/u;
const LICHESS_CLASSES = new Set(['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence']);
const TIME_CLASSES = new Set([...LICHESS_CLASSES, 'daily']);
const LICHESS_FINISHED = new Set(['mate', 'resign', 'stalemate', 'timeout', 'draw', 'outoftime', 'insufficientMaterialClaim']);
const busy = new Set();
const retryAt = new Map();

export class HistoryError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'HistoryError';
  }
}

/** Both quick samples and full archives share process-level provider
 * admission and cooldown. Durable archive helpers additionally save the
 * Retry-After interval in SQLite across process lifetimes. */
export function historyRetryDelay(platform){return Math.max(0,(retryAt.get(platform)??0)-Date.now());}
export function noteHistoryRateLimit(platform,delay){
  const wait=Math.max(60_000,Number.isFinite(delay)?Math.ceil(delay):0);
  retryAt.set(platform,Math.max(retryAt.get(platform)??0,Date.now()+wait));
  return wait;
}
export function acquireHistoryProvider(platform){
  if(busy.has(platform))throw new HistoryError('A history request is already in progress for this platform.');
  busy.add(platform);return ()=>busy.delete(platform);
}

async function getText(url, accept, fetchImpl, signal, key) {
  const remaining=historyRetryDelay(key);
  if(remaining>0){const error=new HistoryError('The provider rate-limited this process; retry after '+Math.ceil(remaining/1000)+' seconds.');error.retryDelayMs=remaining;throw error;}
  signal.throwIfAborted();
  const response = await fetchImpl(url, {
    method: 'GET',
    redirect: 'error',
    credentials: 'omit',
    signal,
    headers: { 'User-Agent': USER_AGENT, Accept: accept },
  });
  const close = () => { void response.body?.cancel().catch(() => {}); };
  if (response.status === 429) {
    const retryAfter = response.headers.get('retry-after');
    const seconds = retryAfter && /^[0-9]{1,10}$/u.test(retryAfter) ? Number(retryAfter) : NaN;
    const serverDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter ?? '') - Date.now();
    const waitMs=noteHistoryRateLimit(key,serverDelay);
    close();
    const error=new HistoryError('The provider rate-limited public history. Retry after '+Math.ceil(waitMs/1000)+' seconds.');
    error.retryDelayMs=waitMs;throw error;
  }
  if (!response.ok || response.redirected || (response.url && response.url !== url)) {
    close();
    throw new HistoryError('Public history request failed (HTTP ' + response.status + ' or unexpected redirect).');
  }
  const type = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
  if (!type || (type !== accept && !(accept === 'application/json' && type === 'application/ld+json'))) {
    close();
    throw new HistoryError('The provider did not return the requested history format.');
  }
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    close();
    throw new HistoryError('The provider response exceeded the history size limit.');
  }
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw new HistoryError('The provider response exceeded the history size limit.');
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join('');
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function acceptablePgn(pgn) {
  // The core's PGN parser still performs full legality/content validation.
  if (typeof pgn !== 'string' || pgn.length === 0 || pgn.length > MAX_PGN_CHARS) return false;
  return /^\[Result\s+"(?:1-0|0-1|1\/2-1\/2)"\][ \t]*\r?$/mu.test(pgn);
}

function addGame(games, seen, { pgn, source, sourceId, playedAt, timeClass, rated }) {
  if (!acceptablePgn(pgn) || (sourceId && seen.has(sourceId))) return;
  if (sourceId) seen.add(sourceId);
  games.push({
    pgn,
    source,
    ...(sourceId ? { sourceId } : {}),
    ...(Number.isSafeInteger(playedAt) && playedAt >= 0 ? { playedAt } : {}),
    ...(TIME_CLASSES.has(timeClass) ? { timeClass } : {}),
    ...(typeof rated === 'boolean' ? { rated } : {}),
  });
}

async function lichessHistory({ username, limit, since, through, timeClasses, perTimeClassLimit, get }) {
  // A perfType-filtered export was observed to order by lastMoveAt, not
  // creation time. Request a bounded unfiltered prefix and validate dates
  // before any local exclusions. No extra requests/backfilling to hide an
  // underfilled standard or per-class sample.
  const params = new URLSearchParams({
    max: String(limit), pgnInJson: 'true', ongoing: 'false', finished: 'true',
    clocks: 'true', opening: 'true', sort: 'dateDesc',
  });
  if (since !== undefined && since-1 >= SINCE_MIN) params.set('since', String(since-1));
  if (through !== undefined) params.set('until', String(through+1));
  const ndjson = await get(LICHESS + '/api/games/user/' + username + '?' + params, 'application/x-ndjson');
  const games = [], seen = new Set(), counts = new Map();
  let rawRecords=0,previous=null,quotaExclusions=0;
  for (const line of ndjson.split('\n')) {
    if (!line.trim()) continue;
    const game = JSON.parse(line);
    if (!game || typeof game !== 'object' || Array.isArray(game)) throw new HistoryError('The Lichess history was malformed.');
    if(++rawRecords>limit||!Number.isSafeInteger(game.createdAt)||game.createdAt<0||game.createdAt>Date.UTC(9999,11,31)||
      previous!==null&&game.createdAt>previous||through!==undefined&&game.createdAt>through+1)
      throw new HistoryError('Unexpected Lichess raw count or creation-date order; the bounded sample could not be verified.');
    previous=game.createdAt;
    const timeClass=game.speed??game.perf;
    if (game.variant !== 'standard' || !LICHESS_FINISHED.has(game.status)||!LICHESS_CLASSES.has(timeClass)) continue;
    if (since !== undefined && game.createdAt < since) continue;
    if (through !== undefined && game.createdAt > through) continue;
    if (timeClasses && !timeClasses.includes(timeClass)) continue;
    if (perTimeClassLimit && (counts.get(timeClass)??0)>=perTimeClassLimit){quotaExclusions++;continue;}
    if(typeof game.id!=='string'||!(/^[a-zA-Z0-9]{8}$/u.test(game.id)))continue;
    const before=games.length;
    addGame(games, seen, {
      pgn: game.pgn, source: 'lichess', sourceId: game.id, playedAt: game.createdAt,
      timeClass, rated: game.rated,
    });
    if(games.length>before)counts.set(timeClass,(counts.get(timeClass)??0)+1);
  }
  return {entries:games,sourceCoverage:{kind:'unfiltered-creation-date-prefix',rawLimit:limit,rawRecords,
    excludedBeforeReplay:rawRecords-games.length,quotaExclusions,returnedShortPage:rawRecords<limit,
    admittedBeforeReplay:games.length,meaning:'Locally selected completed standard games from the returned creation-date-ordered prefix only. No extra pages or backfilling; not a whole-history guarantee.'}};
}

function chesscomId(value) {
  if (typeof value !== 'string') return null;
  const match = /^https:\/\/www\.chess\.com\/(?:game\/(live|daily)|(live|daily)\/game)\/(\d{1,20})\/?$/u.exec(value);
  return match ? (match[1] ?? match[2]) + '/' + match[3] : null;
}

async function chesscomHistory({ username, limit, since, through, timeClasses, perTimeClassLimit, get }) {
  const base = CHESSCOM + '/pub/player/' + username + '/games';
  const archiveList = JSON.parse(await get(base + '/archives', 'application/json'));
  if (!Array.isArray(archiveList?.archives)) throw new HistoryError('The Chess.com archive list was malformed.');
  const months = new Set();
  const sinceMonth = since !== undefined ? new Date(since).toISOString().slice(0, 7).replace('-', '/') : undefined;
  const throughMonth = through !== undefined ? new Date(through).toISOString().slice(0, 7).replace('-', '/') : undefined;
  for (const url of archiveList.archives) {
    if (typeof url !== 'string' || !url.startsWith(base + '/')) continue;
    const month = url.slice(base.length + 1);
    if (!/^\d{4}\/(?:0[1-9]|1[0-2])$/u.test(month) || (sinceMonth && month < sinceMonth) || (throughMonth && month > throughMonth)) continue;
    months.add(month);
  }
  if (archiveList.archives.length && months.size === 0 && since === undefined && through === undefined) {
    throw new HistoryError('No usable Chess.com archive paths were returned.');
  }
  const games = [];
  const seen = new Set();
  const counts = new Map();
  for (const month of [...months].sort().reverse().slice(0, MAX_ARCHIVES)) {
    const archive = JSON.parse(await get(base + '/' + month, 'application/json'));
    if (!Array.isArray(archive?.games)) throw new HistoryError('A Chess.com monthly archive was malformed.');
    const eligible = archive.games.filter((g) => g && g.rules === 'chess' && Number.isInteger(g.end_time) && Number.isSafeInteger(g.end_time * 1000) && g.end_time >= 0);
    // Ties preserve the service's order within that same end timestamp.
    eligible.sort((a, b) => b.end_time - a.end_time);
    for (const game of eligible) {
      const playedAt = game.end_time * 1000;
      if (since !== undefined && playedAt < since) continue;
      if (through !== undefined && playedAt > through) continue;
      if (timeClasses && !timeClasses.includes(game.time_class)) continue;
      if (perTimeClassLimit && (counts.get(game.time_class)??0)>=perTimeClassLimit) continue;
      const before = games.length;
      addGame(games, seen, {
        pgn: game.pgn, source: 'chess.com', sourceId: chesscomId(game.url), playedAt,
        timeClass: game.time_class, rated: game.rated,
      });
      if (games.length > before) counts.set(game.time_class, (counts.get(game.time_class)??0)+1);
      if (games.length >= limit || (perTimeClassLimit && timeClasses.every(x=>(counts.get(x)??0)>=perTimeClassLimit))) return games;
    }
  }
  return games;
}

/** Read recent completed publicly available games. No authentication or writes. */
export async function fetchHistory({ platform, username, limit = 30, since, through, timeClasses, perTimeClassLimit, includeSourceCoverage=false, signal:callerSignal, fetchImpl = globalThis.fetch } = {}) {
  if (platform === 'chesscom') platform = 'chess.com';
  if (platform !== 'lichess' && platform !== 'chess.com') throw new HistoryError('Use platform "lichess" or "chess.com".');
  if (typeof username !== 'string' || !USERNAME.test(username)) throw new HistoryError('Provide a platform username, not a URL.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new HistoryError('History limit must be 1 to 200 games.');
  if (since !== undefined && (!Number.isSafeInteger(since) || since < 0 || since > Date.UTC(9999, 11, 31))) {
    throw new HistoryError('History since must be a Unix timestamp in milliseconds.');
  }
  if (through !== undefined && (!Number.isSafeInteger(through) || through < 0 || through > Date.UTC(9999,11,31) || (since!==undefined && through<since))) {
    throw new HistoryError('History through must be a Unix timestamp not earlier than since.');
  }
  if (timeClasses!==undefined && (!Array.isArray(timeClasses)||!timeClasses.length||timeClasses.length>TIME_CLASSES.size||
    new Set(timeClasses).size!==timeClasses.length||timeClasses.some(x=>!TIME_CLASSES.has(x)||(platform==='lichess'&&x==='daily')||(platform==='chess.com'&&['ultraBullet','correspondence','classical'].includes(x))))) {
    throw new HistoryError('Use supported distinct provider time classes.');
  }
  if (perTimeClassLimit!==undefined && (!timeClasses||!Number.isSafeInteger(perTimeClassLimit)||perTimeClassLimit<1||perTimeClassLimit*timeClasses.length>limit)) throw new HistoryError('Per-class limits require a bounded time-class selection.');
  if(typeof includeSourceCoverage!=='boolean')throw new HistoryError('Invalid source coverage option.');
  if (typeof fetchImpl !== 'function') throw new HistoryError('History fetch transport is unavailable.');
  if(callerSignal!==undefined&&!(callerSignal instanceof AbortSignal))throw new HistoryError('Invalid history cancellation signal.');
  const wall = AbortSignal.timeout(30_000);
  const signal = callerSignal?AbortSignal.any([callerSignal,wall]):wall;
  const get = (url, accept) => getText(url, accept, fetchImpl, signal, platform);
  const release=acquireHistoryProvider(platform);
  try {
    const input = { username: username.toLowerCase(), limit, since, through, timeClasses, perTimeClassLimit, get };
    const result=platform==='lichess'?await lichessHistory(input):{entries:await chesscomHistory(input),sourceCoverage:null};
    return includeSourceCoverage?result:result.entries;
  } catch (error) {
    if (error instanceof HistoryError) throw error;
    if (signal.aborted) throw new HistoryError(callerSignal?.aborted?'Public history request cancelled.':'Public history request timed out. Retry later or import PGN.');
    throw new HistoryError('The public history could not be read. Retry later or import PGN.');
  } finally {
    release();
  }
}

function plainText(value, fallback, max) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string') throw new HistoryError('Study title and note must be plain text.');
  // Remove PGN delimiters and all control/format characters, including line breaks.
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"\\{}\[\]%]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, max) || fallback;
}

/** Create a local, reviewable PGN; the caller decides whether to share it. */
export function buildStudyPgn(exercises) {
  if (!Array.isArray(exercises) || exercises.length < 1 || exercises.length > 64) {
    throw new HistoryError('Provide 1 to 64 validated exercises for the study.');
  }
  return exercises.map((exercise, index) => {
    const { fen, solution, title, note } = exercise ?? {};
    if (typeof fen !== 'string' || fen.length > 160 || !/^[\w /-]+$/u.test(fen) ||
        !Array.isArray(solution) || solution.length < 1 || solution.length > 20) {
      throw new HistoryError('Exercise ' + (index + 1) + ' requires a FEN and 1 to 20 solution plies.');
    }
    let board;
    try {
      board = new Chess(fen);
    } catch {
      throw new HistoryError('Exercise ' + (index + 1) + ' has an invalid position.');
    }
    for (const [name, value] of Object.entries({
      Event: plainText(title, 'OpenChess exercise ' + (index + 1), 100),
      Site: '?', Date: '????.??.??', Round: '?', White: '?', Black: '?', Result: '*',
    })) board.setHeader(name, value);
    const startNote = plainText(note, '', 500);
    if (startNote) board.setComment(startNote);
    for (let ply = 0; ply < solution.length; ply++) {
      const move = solution[ply];
      if (typeof move !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/u.test(move)) {
        throw new HistoryError('Exercise ' + (index + 1) + ' has an invalid UCI move at ply ' + (ply + 1) + '.');
      }
      try {
        pushUci(board,move);
      } catch {
        throw new HistoryError('Exercise ' + (index + 1) + ' has an illegal move at ply ' + (ply + 1) + '.');
      }
    }
    return board.pgn({ maxWidth: 80, newline: '\n' }).trim();
  }).join('\n\n\n') + '\n';
}
