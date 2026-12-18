import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { fetchHistory, buildStudyPgn } from '../src/platforms.mjs';

const PGN = '[Event "Finished"]\n[White "Alice"]\n[Black "Bob"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const RESP = {
  ndjson: (records) => new Response(records.map((row) => JSON.stringify(row)).join('\n') + '\n', {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
  }),
  json: (data) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/ld+json' } }),
};
const STARTED_AT = 1700000000000;
const LICHESS_GAME = {
  id: 'aB012CD3', pgn: PGN, variant: 'standard', status: 'mate',
  createdAt: STARTED_AT, speed: 'rapid', rated: false,
};
const CHESS_COM_BASE = 'https://api.chess.com/pub/player/alice/games';

test('Lichess uses public completed NDJSON and retains source, date, speed, and rating status', async () => {
  const rows = await fetchHistory({
    platform: 'lichess', username: 'Alice', limit: 7, since: STARTED_AT,
    fetchImpl: async (url, options) => {
      const target = new URL(url);
      assert.equal(target.origin, 'https://lichess.org');
      assert.equal(target.pathname, '/api/games/user/alice');
      assert.equal(target.searchParams.get('max'), '7');
      assert.equal(target.searchParams.get('since'), String(STARTED_AT-1));assert.equal(target.searchParams.has('perfType'),false);
      assert.equal(target.searchParams.get('ongoing'), 'false');
      assert.equal(target.searchParams.get('finished'), 'true');
      assert.equal(target.searchParams.get('pgnInJson'), 'true');
      assert.equal(options.headers.Accept, 'application/x-ndjson');
      assert.match(options.headers['User-Agent'], /OpenChess/u);
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.headers.Authorization, undefined);
      return RESP.ndjson([
        { ...LICHESS_GAME, status: 'started', id: 'started1' },
        { ...LICHESS_GAME, variant: 'chess960', id: 'variant1' },
        LICHESS_GAME,
        LICHESS_GAME,
        { ...LICHESS_GAME, pgn: PGN.replace('0-1', '*').replace('0-1', '*'), id: 'unknown1' },
        { ...LICHESS_GAME, createdAt: STARTED_AT - 1, id: 'older123' },
      ]);
    },
  });
  assert.deepEqual(rows, [
    { source: 'lichess', sourceId: 'aB012CD3', pgn: PGN, playedAt: STARTED_AT, timeClass: 'rapid', rated: false },
  ]);
});

test('bounded Lichess prefix rejects nonmonotonic excluded rows and provider overrun instead of sorting them',async()=>{
  const q={platform:'lichess',username:'alice',limit:2};
  await assert.rejects(fetchHistory({...q,fetchImpl:async()=>RESP.ndjson([{...LICHESS_GAME,createdAt:STARTED_AT-1},{...LICHESS_GAME,variant:'chess960'}])}),/creation-date order/);
  await assert.rejects(fetchHistory({...q,fetchImpl:async()=>RESP.ndjson([LICHESS_GAME,LICHESS_GAME,LICHESS_GAME])}),/raw count/);
});

test('Chess.com uses newest official archives only, deduplicates game URL forms, rejects variants', async () => {
  const requested = [];
  const game = (path, end) => ({
    url: 'https://www.chess.com/' + path,
    end_time: end,
    pgn: PGN,
    time_class: 'blitz',
    rated: true,
    rules: 'chess',
  });
  const rows = await fetchHistory({
    platform: 'chesscom', username: 'Alice', limit: 3, since: Date.UTC(2026, 1, 1),
    fetchImpl: async (url, options) => {
      requested.push(url);
      assert.equal(options.headers.Accept, 'application/json');
      assert.equal(options.headers.Authorization, undefined);
      if (url.endsWith('/archives')) return RESP.json({ archives: [
        CHESS_COM_BASE + '/2026/01',
        CHESS_COM_BASE + '/2026/03',
        'https://example.invalid/pub/player/alice/games/2026/04',
        CHESS_COM_BASE + '/../../2026/04',
        CHESS_COM_BASE + '/2026/02',
      ] });
      if (url.endsWith('/2026/03')) return RESP.json({ games: [
        game('game/live/123', Date.UTC(2026, 2, 2) / 1000),
        game('live/game/123', Date.UTC(2026, 2, 2) / 1000),
        { ...game('game/live/999', Date.UTC(2026, 2, 12) / 1000), rules: 'chess960' },
        game('game/live/124', Date.UTC(2026, 2, 10) / 1000),
      ] });
      if (url.endsWith('/2026/02')) return RESP.json({ games: [game('game/daily/123', Date.UTC(2026, 1, 5) / 1000)] });
      throw new Error('unexpected URL');
    },
  });
  assert.deepEqual(requested, [CHESS_COM_BASE + '/archives', CHESS_COM_BASE + '/2026/03', CHESS_COM_BASE + '/2026/02']);
  assert.deepEqual(rows.map(({ source, sourceId, timeClass }) => [source, sourceId, timeClass]), [
    ['chess.com', 'live/124', 'blitz'], ['chess.com', 'live/123', 'blitz'], ['chess.com', 'daily/123', 'blitz'],
  ]);
});

test('refuses invalid usernames or limits without an HTTP request', async () => {
  const fetchImpl = async () => assert.fail('unexpected HTTP request');
  await assert.rejects(fetchHistory({ platform: 'lichess', username: '../study', fetchImpl }), /username/u);
  await assert.rejects(fetchHistory({ platform: 'lichess', username: 'alice', limit: 201, fetchImpl }), /limit/u);
  await assert.rejects(fetchHistory({ platform: 'lichess', username: 'alice', since: NaN, fetchImpl }), /timestamp/u);
});

test('rejects redirects and HTML, malformed streams, and oversized bodies', async () => {
  const query = { platform: 'lichess', username: 'alice' };
  await assert.rejects(fetchHistory({ ...query, fetchImpl: async () => new Response('', { status: 302, headers: { location: 'https://outside.invalid/' } }) }), /redirect/u);
  await assert.rejects(fetchHistory({ ...query, fetchImpl: async () => new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }) }), /format/u);
  await assert.rejects(fetchHistory({ ...query, fetchImpl: async () => new Response('{"cutoff"', { headers: { 'content-type': 'application/x-ndjson' } }) }), /could not be read/u);
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1)); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(fetchHistory({ ...query, fetchImpl: async () => new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } }) }), /size limit/u);
  assert.ok(cancelled);
});

test('refuses concurrent requests to the same provider; releases the slot after finish', async () => {
  let settle;
  const active = fetchHistory({ platform: 'lichess', username: 'alice', fetchImpl: () => new Promise((resolve) => { settle = resolve; }) });
  await assert.rejects(fetchHistory({ platform: 'lichess', username: 'bob', fetchImpl: () => assert.fail('unexpected call') }), /already in progress/u);
  settle(RESP.ndjson([]));
  assert.deepEqual(await active, []);
  assert.deepEqual(await fetchHistory({ platform: 'lichess', username: 'bob', fetchImpl: async () => RESP.ndjson([]) }), []);
});

test('returns on 429 without retry and respects at least the Lichess one-minute cooldown', async () => {
  await assert.rejects(fetchHistory({
    platform: 'lichess', username: 'alice',
    fetchImpl: async () => new Response('', { status: 429, headers: { 'retry-after': '1' } }),
  }), /after 60 seconds/u);
  await assert.rejects(fetchHistory({
    platform: 'lichess', username: 'alice', fetchImpl: () => assert.fail('unexpected retry'),
  }), /rate-limited/u);
});

test('study PGN round-trips as anonymous chapters with legal moves from original FENs', () => {
  const initial = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
  const tactical = 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 2';
  const pgn = buildStudyPgn([
    { fen: tactical, solution: ['d8h4'], title: 'Back-rank\n[White "Injected"]', note: 'Find mate. }{ 1. e4' },
    { fen: new Chess().fen(), solution: ['e2e4', 'e7e5'] },
  ]);
  const chapters = pgn.trim().split('\n\n\n');
  assert.equal(chapters.length, 2);
  assert.match(chapters[0], /\[White "\?"\]/u);
  assert.doesNotMatch(chapters[0], /\[White "Injected"\]/u);
  assert.match(chapters[0], /2\. \.\.\. Qh4#/u);
  const board = new Chess();
  board.loadPgn(chapters[0]);
  assert.match(board.fen(), new RegExp('^' + initial.split(' ').slice(0, 5).join(' ') + ' ', 'u'));
  assert.deepEqual(board.history(), ['Qh4#']);
  assert.throws(() => buildStudyPgn([{ fen: tactical, solution: ['d8d7'] }]), /illegal/u);
  assert.throws(() => buildStudyPgn([{ fen: 'garbage', solution: ['d8h4'] }]), /invalid position/u);
});
