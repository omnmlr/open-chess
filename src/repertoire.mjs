import {createHash} from 'node:crypto';
import {DEFAULT_POSITION} from 'chess.js';
import {createReplay} from './rules.mjs';

const LIMIT = 25;
const MAX_LIMIT = 200;
const MOVE_LIMIT = 300;
const SIDE = new Set(['white', 'black']);
const KEY = /^[a-f0-9]{64}$/u;
const turnName = turn => turn === 'w' ? 'white' : 'black';
const hash = value => createHash('sha256').update(value).digest('hex');

function lookingForSide(side, required = false) {
  if (side === undefined && !required) return null;
  if (!SIDE.has(side)) throw new TypeError('side must be white or black');
  return side;
}
function shortText(value, key, max, multiline) {
  const controls = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u : /[\u0000-\u001f\u007f]/u;
  if (typeof value !== 'string' || Buffer.byteLength(value) > max || controls.test(value)) throw new TypeError('Invalid repertoire ' + key);
  return value;
}
const keyOf = board => board.fen().split(' ').slice(0, 4).join(' ');

function walk(fen, moves) {
  if (!Array.isArray(moves) || moves.length > MOVE_LIMIT) throw new RangeError('Repertoire move list is bounded to 300 plies');
  const replay = createReplay(fen), board=replay.board;
  const positions = [];
  for (let i = 0; i <= moves.length; i++) {
    const move = i === moves.length ? null : moves[i];
    if (i < moves.length && (typeof move !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/u.test(move))) {
      throw new TypeError('Invalid repertoire move at ply ' + (i + 1));
    }
    positions.push({ply: i, position: keyOf(board), nextMove: move, terminal:replay.terminal(), turn: turnName(board.turn())});
    if (move) {
      try {replay.play(move);}
      catch(error) {throw new TypeError('Illegal repertoire move at ply ' + (i + 1) + ': ' + error.message);}
    }
  }
  return positions;
}

export function initRepertoire(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS repertoire_lines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('white','black')),
      start_fen TEXT NOT NULL,
      moves TEXT NOT NULL,
      note TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS repertoire_lines_side_name ON repertoire_lines(side,name,id);
    CREATE TABLE IF NOT EXISTS repertoire_positions (
      line_id TEXT NOT NULL REFERENCES repertoire_lines(id) ON DELETE CASCADE,
      ply INTEGER NOT NULL CHECK(ply >= 0),
      position_key TEXT NOT NULL,
      next_move TEXT,
      turn TEXT NOT NULL CHECK(turn IN ('white','black')),
      PRIMARY KEY(line_id,ply)
    );
    CREATE INDEX IF NOT EXISTS repertoire_positions_key ON repertoire_positions(position_key,line_id,ply);
  `);
}
function atomic(db, mutate) {
  db.exec('SAVEPOINT openchess_repertoire');
  try {
    const result = mutate();
    db.exec('RELEASE openchess_repertoire');
    return result;
  } catch (error) {
    db.exec('ROLLBACK TO openchess_repertoire; RELEASE openchess_repertoire');
    throw error;
  }
}

function unpack(r) {
  return {id:r.id, name:r.name, side:r.side, fen:r.start_fen, moves:JSON.parse(r.moves), note:r.note};
}

export function rememberLine(db, {name, side, fen = DEFAULT_POSITION, moves, note = ''} = {}) {
  name = shortText(name, 'name', 256, false);
  if (!name.trim()) throw new TypeError('Repertoire name cannot be blank');
  side = lookingForSide(side, true);
  fen = shortText(fen, 'FEN', 160, false);
  note = shortText(note, 'note', 8192, true);
  if (!Array.isArray(moves) || moves.length === 0) throw new RangeError('A repertoire line requires at least one move');
  const positions = walk(fen, moves);
  const id = hash(JSON.stringify([name, side, fen, moves, note]));
  return atomic(db, () => {
    const insert = db.prepare(`INSERT INTO repertoire_lines(id,name,side,start_fen,moves,note) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
      .run(id, name, side, fen, JSON.stringify(moves), note).changes;
    if (insert) {
      const add = db.prepare('INSERT INTO repertoire_positions(line_id,ply,position_key,next_move,turn) VALUES(?,?,?,?,?)');
      for (const p of positions) add.run(id,p.ply,p.position,p.nextMove,p.turn);
    }
    return {id,name,side,fen,moves:[...moves],note,inserted:insert === 1};
  });
}

export function listRepertoire(db, {side, fen, moves, limit = LIMIT} = {}) {
  side = lookingForSide(side);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new RangeError('Repertoire limit must be from 1 to 200');
  const bySide = side === null ? [] : [side];
  if (fen === undefined && moves === undefined) {
    const lines = db.prepare(`
      SELECT * FROM repertoire_lines ${side === null ? '' : 'WHERE side = ?'}
      ORDER BY name,id LIMIT ?
    `).all(...bySide, limit + 1);
    return {position:null, lines:lines.slice(0,limit).map(unpack), truncated:lines.length > limit};
  }
  const state = walk(fen === undefined ? DEFAULT_POSITION : shortText(fen, 'FEN', 160, false), moves === undefined ? [] : moves).at(-1);
  const where = `p.position_key = ? ${side === null ? '' : 'AND l.side = ?'}`;
  const rows = db.prepare(`
    SELECT l.*,p.ply,p.next_move FROM repertoire_positions p
      JOIN repertoire_lines l ON l.id=p.line_id
      WHERE ${where}
      ORDER BY l.name,l.id,p.ply LIMIT ?
  `).all(state.position, ...bySide, limit + 1);
  // Summarize all playable next moves for the repertoire owner's turn,
  // independently of the display cap on occurrences. Terminal rows are not moves.
  const alternatives = state.terminal?[]:db.prepare(`
    SELECT p.next_move as move, COUNT(DISTINCT l.id) as lines
      FROM repertoire_positions p JOIN repertoire_lines l ON l.id=p.line_id
      WHERE ${where} AND p.next_move IS NOT NULL AND l.side = p.turn
      GROUP BY p.next_move ORDER BY p.next_move
  `).all(state.position,...bySide).map(({move,lines})=>({move,lines}));
  return {
    position:state.position,turn:state.turn,terminal:state.terminal,
    matches:rows.slice(0,limit).map(r=>({...unpack(r),ply:r.ply,nextMove:state.terminal?null:r.next_move})),
    alternatives,truncated:rows.length > limit
  };
}

export function deleteRepertoireLine(db, id) {
  if (typeof id !== 'string' || !KEY.test(id)) throw new TypeError('Invalid repertoire line ID');
  return atomic(db, () => {
    db.prepare('DELETE FROM repertoire_positions WHERE line_id = ?').run(id);
    return {deleted:db.prepare('DELETE FROM repertoire_lines WHERE id = ?').run(id).changes === 1};
  });
}

export function exportRepertoire(db) {
  return db.prepare('SELECT * FROM repertoire_lines ORDER BY name,id').all().map(unpack);
}
export function eraseRepertoire(db) {
  return atomic(db, () => {
    db.exec('DELETE FROM repertoire_positions');
    return {deleted:db.prepare('DELETE FROM repertoire_lines').run().changes};
  });
}
