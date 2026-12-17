import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, lstatSync, openSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Chess, DEFAULT_POSITION } from 'chess.js'

const APPLICATION_ID = 1329808200
const ACTIONS = new Set(['move', 'resign', 'offer-draw', 'accept-draw', 'decline-draw', 'claim-draw'])
const seatPattern = /^[A-Za-z0-9_-]{43}$/
const other = (color) => color === 'w' ? 'b' : 'w'
const colorName = (color) => color === 'w' ? 'white' : 'black'
const wonBy = (color) => color === 'w' ? '1-0' : '0-1'
const hash = (secret) => createHash('sha256').update(secret).digest()
const repetitionKey = (board) => board.fen().split(' ').slice(0, 4).join(' ')

export class MatchError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'MatchError'
    this.code = code
  }
}
function refuse(code, message) { throw new MatchError(code, message) }

function checkedPath(path) {
  if (typeof path !== 'string' || !path.trim() || path.includes('\0') || path === ':memory:' || path.startsWith('file:')) {
    refuse('MATCH_PATH', 'Choose a file path for the local match database.')
  }
  return resolve(path)
}
function connect(path, readOnly = false) {
  const db = new DatabaseSync(path, { readOnly })
  try {
    db.exec('PRAGMA busy_timeout = 3000; PRAGMA trusted_schema = OFF;')
    if (!readOnly) db.exec('PRAGMA synchronous = FULL;')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
function persisted(path, readOnly) {
  const filename = checkedPath(path)
  if (!lstatSync(filename, { throwIfNoEntry: false })?.isFile()) {
    refuse('MATCH_NOT_FOUND', 'No regular match database exists at this path.')
  }
  return connect(filename, readOnly)
}
function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = run()
    db.exec('COMMIT')
    return value
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function checkedBoard(fen) {
  if (typeof fen !== 'string' || fen.length > 160 || !/^\S+(?: \S+){3} (?:0|[1-9]\d{0,2}) [1-9]\d{0,4}$/.test(fen)) {
    refuse('INVALID_POSITION', 'Use a standard-chess FEN with six fields.')
  }
  let board
  try { board = new Chess(fen) } catch {
    refuse('INVALID_POSITION', 'The starting FEN is not a valid standard-chess position.')
  }
  const pieces = board.board().flat().filter(Boolean)
  const previous = other(board.turn())
  if (board.isAttacked(pieces.find((p) => p.type === 'k' && p.color === previous).square, board.turn())) {
    refuse('INVALID_POSITION', 'The side that just moved cannot be in check.')
  }
  for (const color of ['w', 'b']) {
    const army = pieces.filter((p) => p.color === color)
    if (army.length > 16 || army.filter((p) => p.type === 'p').length > 8) {
      refuse('INVALID_POSITION', 'A color has too many pieces or pawns.')
    }
  }
  const [, , castling, enPassant, halfmove] = fen.split(' ')
  for (const [flag, color, king, rook] of [['K', 'w', 'e1', 'h1'], ['Q', 'w', 'e1', 'a1'], ['k', 'b', 'e8', 'h8'], ['q', 'b', 'e8', 'a8']]) {
    if (castling.includes(flag) && (board.get(king)?.color !== color || board.get(king)?.type !== 'k' || board.get(rook)?.color !== color || board.get(rook)?.type !== 'r')) {
      refuse('INVALID_POSITION', 'Castling rights require the corresponding king and rook.')
    }
  }
  if (enPassant !== '-') {
    const file = enPassant[0]
    const whiteToMove = board.turn() === 'w'
    const advanced = board.get(file + (whiteToMove ? '5' : '4'))
    const origin = file + (whiteToMove ? '7' : '2')
    if (board.get(enPassant) || board.get(origin) || advanced?.color !== previous || advanced?.type !== 'p' || halfmove !== '0') {
      refuse('INVALID_POSITION', 'En passant requires an unobstructed just-completed pawn advance.')
    }
  }
  return board
}

function play(board, move) {
  if (typeof move !== 'string' || move.length > 12) refuse('ILLEGAL_MOVE', 'Enter one legal SAN or UCI move.')
  try {
    const uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)
    const played = uci
      ? board.move({ from: move.slice(0, 2), to: move.slice(2, 4), ...(move.length === 5 ? { promotion: move[4] } : {}) })
      : board.move(move, { strict: true })
    // chess.js accepts the analysis-only null move ('--') even in strict
    // mode. It is not a playable move and cannot be put into a match.
    if (played.from === played.to) throw new Error('Null move')
    return played
  } catch {
    refuse('ILLEGAL_MOVE', 'That move is not legal in the current position.')
  }
}

function replay(fen, moves) {
  const board = new Chess(fen)
  const occurrences = new Map([[repetitionKey(board), 1]])
  for (const move of moves) {
    play(board, move)
    const key = repetitionKey(board)
    occurrences.set(key, (occurrences.get(key) ?? 0) + 1)
  }
  return { board, occurrences }
}
function automaticResult(board, repeats) {
  if (board.isCheckmate()) return [wonBy(other(board.turn())), 'checkmate']
  if (board.isStalemate()) return ['1/2-1/2', 'stalemate']
  if (board.isInsufficientMaterial()) return ['1/2-1/2', 'insufficient-material']
  if (repeats >= 5) return ['1/2-1/2', 'fivefold-repetition']
  if (Number(board.fen().split(' ')[4]) >= 150) return ['1/2-1/2', 'seventy-five-move-rule']
  return ['*', null]
}
function claimReason(board, repeats) {
  if (repeats >= 3) return 'threefold-repetition'
  if (board.isDrawByFiftyMoves()) return 'fifty-move-rule'
  return null
}

function asView(row, board, occurrences) {
  const active = row.result === '*'
  board.setHeader('Event', 'OpenChess local practice match')
  board.setHeader('Result', row.result)
  return {
    sequence: row.sequence,
    fen: board.fen(),
    pgn: board.pgn(),
    turn: active ? colorName(board.turn()) : null,
    status: active ? 'active' : 'finished',
    result: row.result,
    reason: row.reason,
    pendingDraw: row.draw_offer ? colorName(row.draw_offer) : null,
    legalMoves: active ? board.moves() : [],
    claimableDraw: active ? claimReason(board, occurrences.get(repetitionKey(board)) ?? 0) : null,
  }
}
function load(db) {
  if (db.prepare('PRAGMA application_id').get().application_id !== APPLICATION_ID ||
      db.prepare('PRAGMA user_version').get().user_version !== 1) {
    refuse('MATCH_FORMAT', 'This file is not a supported OpenChess match database.')
  }
  const row = db.prepare('SELECT * FROM match WHERE id = 1').get()
  if (!row) refuse('MATCH_NOT_FOUND', 'The match was not initialized.')
  return row
}
function identify(row, seat) {
  if (typeof seat === 'string' && seatPattern.test(seat)) {
    const digest = hash(seat)
    for (const [color, key] of [['w', 'white_hash'], ['b', 'black_hash']]) {
      if (timingSafeEqual(digest, row[key])) return color
    }
  }
  refuse('INVALID_SEAT', 'A valid private seat for this match is required.')
}

export function createMatch({ path, fen = DEFAULT_POSITION }) {
  const board = checkedBoard(fen)
  const filename = checkedPath(path)
  let descriptor
  try { descriptor = openSync(filename, 'wx', 0o600) } catch (error) {
    if (error.code === 'EEXIST') refuse('MATCH_EXISTS', 'A file already exists. Choose a new path to create a match.')
    throw error
  }
  closeSync(descriptor)
  const db = connect(filename)
  try {
    const seats = { white: randomBytes(32).toString('base64url'), black: randomBytes(32).toString('base64url') }
    const start = board.fen({ forceEnpassantSquare: true })
    const [result, reason] = automaticResult(board, 1)
    const row = transaction(db, () => {
      db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = 1;
        CREATE TABLE match (
          id INTEGER PRIMARY KEY CHECK (id = 1), sequence INTEGER NOT NULL, start TEXT NOT NULL,
          moves TEXT NOT NULL, white_hash BLOB NOT NULL CHECK (length(white_hash) = 32),
          black_hash BLOB NOT NULL CHECK (length(black_hash) = 32),
          result TEXT NOT NULL CHECK(result IN ('*', '1-0', '0-1', '1/2-1/2')),
          reason TEXT, draw_offer TEXT CHECK (draw_offer IN ('w','b'))
        ) STRICT;`)
      db.prepare('INSERT INTO match VALUES (1, 0, ?, ?, ?, ?, ?, ?, NULL)').run(start, '[]', hash(seats.white), hash(seats.black), result, reason)
      return load(db)
    })
    return { view: asView(row, board, new Map([[repetitionKey(board), 1]])), seats }
  } finally { db.close() }
}

export function viewMatch({ path }) {
  const db = persisted(path, true)
  try {
    const row = load(db)
    const { board, occurrences } = replay(row.start, JSON.parse(row.moves))
    return asView(row, board, occurrences)
  } finally { db.close() }
}

export function submitMatch({ path, seat, expectedSequence, move, action = 'move', offerDraw = false }) {
  if (!Number.isSafeInteger(expectedSequence) || expectedSequence < 0) {
    refuse('INVALID_SEQUENCE', 'Use the nonnegative sequence from the latest match view.')
  }
  if (!ACTIONS.has(action) || typeof offerDraw !== 'boolean' ||
      (offerDraw && action !== 'move') || (move !== undefined && !['move', 'claim-draw'].includes(action))) {
    refuse('INVALID_ACTION', 'Choose a supported action and only pass fields applicable to that action.')
  }
  const db = persisted(path, false)
  try {
    return transaction(db, () => {
      const row = load(db)
      const actor = identify(row, seat)
      if (row.sequence !== expectedSequence) {
        refuse('STALE_SEQUENCE', 'The match has changed. Fetch its latest view before retrying.')
      }
      if (row.result !== '*') refuse('MATCH_FINISHED', 'This match has already ended.')
      const moves = JSON.parse(row.moves)
      const { board, occurrences } = replay(row.start, moves)
      const mustBeOnMove = () => {
        if (board.turn() !== actor) refuse('WRONG_TURN', 'Wait for your turn.')
      }
      if (action === 'move') {
        mustBeOnMove()
        moves.push(play(board, move).lan)
        const key = repetitionKey(board)
        occurrences.set(key, (occurrences.get(key) ?? 0) + 1)
        ;[row.result, row.reason] = automaticResult(board, occurrences.get(key))
        row.draw_offer = offerDraw && row.result === '*' ? actor : null
      } else if (action === 'resign') {
        const opponent = other(actor)
        const canPossiblyMate = board.board().flat().some((p) => p?.color === opponent && p.type !== 'k')
        row.result = canPossiblyMate ? wonBy(opponent) : '1/2-1/2'
        row.reason = canPossiblyMate ? 'resignation' : 'resignation-no-possible-mate'
      } else if (action === 'claim-draw') {
        mustBeOnMove()
        // A prospective claim checks the announced move without playing it.
        if (move !== undefined) play(board, move)
        const key = repetitionKey(board)
        const claimed = claimReason(board, (occurrences.get(key) ?? 0) + (move === undefined ? 0 : 1))
        if (move !== undefined) board.undo()
        if (!claimed) refuse('DRAW_NOT_CLAIMABLE', 'Neither threefold repetition nor the fifty-move rule supports this claim.')
        row.result = '1/2-1/2'
        row.reason = claimed
      } else if (action === 'offer-draw') {
        if (board.turn() === actor || !moves.length) {
          refuse('DRAW_OFFER_TIMING', 'Offer with your move, or immediately afterward before the opponent moves.')
        }
        if (row.draw_offer) refuse('DRAW_ALREADY_OFFERED', 'A draw offer is already pending.')
        row.draw_offer = actor
      } else {
        if (row.draw_offer !== other(actor)) refuse('NO_DRAW_OFFER', 'There is no opposing draw offer to answer.')
        row.draw_offer = null
        if (action === 'accept-draw') {
          row.result = '1/2-1/2'
          row.reason = 'draw-agreement'
        }
      }
      if (row.result !== '*') row.draw_offer = null
      row.sequence += 1
      db.prepare('UPDATE match SET sequence = ?, moves = ?, result = ?, reason = ?, draw_offer = ? WHERE id = 1')
        .run(row.sequence, JSON.stringify(moves), row.result, row.reason, row.draw_offer)
      return asView(row, board, occurrences)
    })
  } finally { db.close() }
}
