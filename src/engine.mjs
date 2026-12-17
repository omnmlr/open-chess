import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { Chess, DEFAULT_POSITION } from 'chess.js';

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const SAFE_FEN = /^[prnbqkPRNBQK1-8/]+ [wb] (-|[KQkq]{1,4}) (-|[a-h][36]) [0-9]{1,4} [1-9][0-9]{0,5}$/;

export function boundedInteger(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new TypeError(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function checkedPosition(fen = DEFAULT_POSITION, moves = []) {
  if (typeof fen !== 'string' || fen.length > 110 || !SAFE_FEN.test(fen)) {
    throw new TypeError('Provide a complete standard-chess FEN (six fields)');
  }
  const board = new Chess(fen);
  const rights = fen.split(' ')[2];
  const rookSquares = { K: 'h1', Q: 'a1', k: 'h8', q: 'a8' };
  if (rights !== '-' && !/^K?Q?k?q?$/.test(rights)) throw new TypeError('FEN castling rights must be canonical');
  for (const right of rights === '-' ? [] : rights) {
    const color = right === right.toUpperCase() ? 'w' : 'b';
    const rook = board.get(rookSquares[right]);
    const king = board.get(color === 'w' ? 'e1' : 'e8');
    if (rook?.type !== 'r' || rook.color !== color || king?.type !== 'k' || king.color !== color) {
      throw new TypeError('FEN castling rights require matching starting-square king and rook');
    }
  }
  const opponent = board.turn() === 'w' ? 'b' : 'w';
  const pieces = board.board().flat().filter(Boolean);
  const waitingKing = pieces.find(piece => piece.type === 'k' && piece.color === opponent);
  if (!waitingKing || board.isAttacked(waitingKing.square, board.turn())) {
    throw new TypeError('FEN side not to move cannot be in check');
  }
  for (const color of ['w', 'b']) {
    const side = pieces.filter(piece => piece.color === color);
    if (side.length > 16 || side.filter(piece => piece.type === 'p').length > 8) {
      throw new TypeError('FEN has too many pieces of one color');
    }
  }
  if (!Array.isArray(moves) || moves.length > 1024) throw new TypeError('Use at most 1024 UCI moves');
  const start = board.fen();
  for (const move of moves) pushUci(board, move);
  return { start, board, moves: [...moves] };
}

export function pushUci(board, move) {
  if (typeof move !== 'string' || !UCI.test(move)) throw new TypeError('Expected coordinate UCI move');
  const played = board.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
  if (toUci(played) !== move) {
    board.undo();
    throw new TypeError('UCI move must include promotion only for a promotion');
  }
  return played;
}

export function toUci(move) {
  return move.from + move.to + (move.promotion ?? '');
}

function parseInfo(line, perspective) {
  if (!line.startsWith('info ') || line.startsWith('info string ')) return null;
  const depth = line.match(/(?:^| )depth (\d+)(?: |$)/);
  const nodes = line.match(/(?:^| )nodes (\d+)(?: |$)/);
  const rank = line.match(/(?:^| )multipv (\d+)(?: |$)/);
  const score = line.match(/(?:^| )score (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?(?: |$)/);
  const pv = line.match(/(?:^| )pv (.+)$/);
  if (!depth || !nodes || !score || !pv) return null;
  const wdl = line.match(/(?:^| )wdl (\d+) (\d+) (\d+)(?: |$)/)?.slice(1).map(Number);
  const result = {
    depth: Number(depth[1]), nodes: Number(nodes[1]), rank: Number(rank?.[1] ?? 1),
    score: { kind: score[1], value: Number(score[2]), perspective, bound: score[3] ?? 'exact' },
    wdl: wdl?.reduce((a, b) => a + b) === 1000
      ? { win: wdl[0], draw: wdl[1], loss: wdl[2], units: 'per-mille', perspective } : null,
    pv: pv[1].split(/ +/),
  };
  if (![result.depth, result.nodes, result.rank, result.score.value].every(Number.isSafeInteger)) {
    throw new Error('Stockfish returned an invalid numeric field');
  }
  return result;
}

function verifiedLine(row, position) {
  const board = new Chess(position.start);
  for (const move of position.moves) pushUci(board, move);
  if (row.pv.length > 256) throw new Error('Stockfish PV outside supported bounds');
  const san = row.pv.map(move => pushUci(board, move).san);
  return { ...row, san };
}

let active = 0;
function runEngine({ executable, position, nodes, multiPv, rootMove }) {
  if (active >= 2) throw new Error('Stockfish analysis busy, please retry after a current analysis ends');
  ++active;
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(executable, [], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch (error) {
      --active;
      reject(error);
      return;
    }
    let stage = 'uci';
    let finished = false;
    let buffer = '';
    let outputBytes = 0;
    let engineName;
    let final;
    const options = new Set();
    const rows = new Map();
    const timer = setTimeout(() => fail(new Error('Stockfish timed out within its hard wall-clock limit')), 8000);
    const send = (command) => child.stdin.write(command + '\n');
    function fail(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      reject(error);
    }
    child.once('error', error => fail(error.code === 'ENOENT'
      ? new Error('Stockfish not found. Install it separately and set OPENCHESS_STOCKFISH to its absolute path.')
      : new Error(`Stockfish process failed: ${error.code ?? 'launch error'}`)));
    child.stdin.on('error', () => fail(new Error('Stockfish input pipe closed unexpectedly')));
    child.once('close', () => {
      --active;
      if (finished) return;
      if (stage !== 'quit') {
        fail(new Error('Stockfish exited before returning a complete analysis'));
        return;
      }
      finished = true;
      clearTimeout(timer);
      resolve(final);
    });
    function onLine(line) {
      if (line.startsWith('info string CRITICAL ERROR')) throw new Error('Stockfish rejected the position or command');
      if (stage === 'uci') {
        if (line.startsWith('id name ')) engineName = line.slice(8).slice(0, 128);
        const option = /^option name (.+) type \w/.exec(line)?.[1];
        if (option) options.add(option);
        if (line === 'uciok') {
          if (!engineName || !['Threads', 'Hash', 'MultiPV'].every(value => options.has(value))) {
            throw new Error('Executable did not identify as a compatible Stockfish UCI engine');
          }
          send('setoption name Threads value 1');
          send('setoption name Hash value 16');
          send(`setoption name MultiPV value ${multiPv}`);
          if (options.has('UCI_ShowWDL')) send('setoption name UCI_ShowWDL value true');
          stage = 'ready';
          send('isready');
        }
      } else if (stage === 'ready' && line === 'readyok') {
        stage = 'search';
        send(`position fen ${position.start}${position.moves.length ? ' moves ' + position.moves.join(' ') : ''}`);
        send(`go nodes ${nodes}${rootMove ? ' searchmoves ' + rootMove : ''}`);
      } else if (stage === 'search') {
        const row = parseInfo(line, position.board.turn() === 'w' ? 'white' : 'black');
        if (row && row.rank >= 1 && row.rank <= multiPv) rows.set(row.rank, row);
        const bestmove = /^bestmove (\S+)(?: |$)/.exec(line)?.[1];
        if (bestmove) {
          const best = pushUci(position.board, bestmove);
          position.board.undo();
          if (rootMove && rootMove !== bestmove) throw new Error('Stockfish returned a move outside searchmoves');
          const lines = [];
          for (const lineRow of [...rows.values()].sort((a, b) => a.rank - b.rank)) {
            if (rootMove && lineRow.pv[0] !== rootMove) throw new Error('Stockfish PV violated searchmoves');
            lines.push(verifiedLine(lineRow, position));
          }
          if (!lines.some(lineRow => lineRow.rank === 1 && lineRow.pv[0] === bestmove)) {
            throw new Error('Stockfish best move has no matching primary scored PV; retry with more nodes');
          }
          final = {
            fen: position.board.fen(), bestMove: bestmove, bestSan: best.san, lines,
            engine: { name: engineName, limit: { nodes }, threads: 1, hashMiB: 16, multiPv, rootMove: rootMove ?? null, freshProcess: true },
          };
          stage = 'quit';
          child.stdin.end('quit\n');
        }
      }
    }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (finished) return;
      try {
        outputBytes += Buffer.byteLength(chunk);
        if (outputBytes > 1024 * 1024) throw new Error('Stockfish output exceeded 1 MiB');
        buffer += chunk;
        let i;
        while ((i = buffer.indexOf('\n')) !== -1) {
          if (i > 16384) throw new Error('Stockfish output line exceeded 16 KiB');
          const line = buffer.slice(0, i).trim();
          buffer = buffer.slice(i + 1);
          onLine(line);
        }
        if (buffer.length > 16384) throw new Error('Stockfish output line exceeded 16 KiB');
      } catch (error) { fail(error); }
    });
    send('uci');
  });
}

function executablePath(enginePath) {
  const path = enginePath ?? process.env.OPENCHESS_STOCKFISH;
  if (path !== undefined) {
    if (typeof path !== 'string' || !isAbsolute(path)) {
      throw new TypeError('Stockfish override must be an absolute configured path');
    }
    return path;
  }
  return existsSync('/usr/games/stockfish') ? '/usr/games/stockfish' : 'stockfish';
}

function terminal(board) {
  if (board.isCheckmate()) return 'checkmate';
  if (board.isStalemate()) return 'stalemate';
  if (board.isInsufficientMaterial()) return 'insufficient-material';
  const fen = board.fen();
  if (Number(fen.split(' ')[4]) >= 150) return 'seventy-five-moves';
  if (board.isThreefoldRepetition()) {
    const key = value => value.split(' ').slice(0, 4).join(' ');
    const current = key(fen);
    let repetitions = 1;
    for (const move of board.history({ verbose: true })) {
      if (key(move.before) === current && ++repetitions === 5) return 'fivefold-repetition';
    }
  }
  return null;
}

export async function analyzePosition({ fen, moves, nodes = 50000, multiPv = 3, enginePath } = {}) {
  boundedInteger(nodes, 'nodes', 1000, 2_000_000);
  boundedInteger(multiPv, 'multiPv', 1, 5);
  const position = checkedPosition(fen, moves);
  const status = terminal(position.board);
  if (status) return { fen: position.board.fen(), terminal: status, bestMove: null, bestSan: null, lines: [], engine: null };
  const count = position.board.moves().length;
  return runEngine({ executable: executablePath(enginePath), position, nodes, multiPv: Math.min(multiPv, count) });
}

export async function analyzePlayed({ fen, moves, played, nodes = 50000, enginePath } = {}) {
  boundedInteger(nodes, 'nodes', 1000, 2_000_000);
  const position = checkedPosition(fen, moves);
  if (terminal(position.board)) throw new Error('Position is already terminal');
  const playedMove = pushUci(position.board, played);
  position.board.undo();
  const executable = executablePath(enginePath);
  const best = await runEngine({ executable, position, nodes, multiPv: 1 });
  const forced = best.bestMove === played ? best
    : await runEngine({ executable, position, nodes, multiPv: 1, rootMove: played });
  const bestScore = best.lines[0].score, playedScore = forced.lines[0].score;
  const cpLoss = bestScore.kind === 'cp' && playedScore.kind === 'cp' &&
    bestScore.bound === 'exact' && playedScore.bound === 'exact' && bestScore.value >= playedScore.value
    ? bestScore.value - playedScore.value : null;
  const rawLowerBound = bestScore.kind === 'cp' && playedScore.kind === 'cp' &&
    bestScore.bound !== 'upperbound' && playedScore.bound !== 'lowerbound'
    ? bestScore.value - playedScore.value : null;
  const cpLossLowerBound = rawLowerBound !== null && rawLowerBound >= 0 ? rawLowerBound : null;
  return { fen: best.fen, played, playedSan: playedMove.san, best, forced, cpLoss, cpLossLowerBound };
}
