import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, lstatSync, openSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Chess, DEFAULT_POSITION } from 'chess.js'
import {checkedBoard as checkedStandardBoard,pushUci} from './rules.mjs'

const APPLICATION_ID = 1329808200
const ACTIONS = new Set(['move', 'resign', 'offer-draw', 'accept-draw', 'decline-draw', 'claim-draw'])
const ASSISTANCE = new Set(['human-training', 'unassisted', 'legality-assisted', 'engine-assisted', 'openchess-assisted'])
const MILLIS = 1000
const clockField = color => color === 'w' ? 'white_ms' : 'black_ms'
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

function checkedBoard(fen) {
  try{return checkedStandardBoard(fen);}
  catch(error){refuse('INVALID_POSITION',error.message);}
}

function play(board, move) {
  if (typeof move !== 'string' || move.length > 12) refuse('ILLEGAL_MOVE', 'Enter one legal SAN or UCI move.')
  try {
    const uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)
    const played = uci
      ? pushUci(board,move)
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

function clockConfig(timeControl) {
  if (timeControl === undefined || timeControl === null) return null
  if (typeof timeControl !== 'object' || Array.isArray(timeControl) ||
      Object.keys(timeControl).some(k => k !== 'initialSeconds' && k !== 'incrementSeconds')) {
    refuse('INVALID_CLOCK', 'Provide initialSeconds and optional incrementSeconds.')
  }
  const { initialSeconds, incrementSeconds = 0 } = timeControl
  if (!Number.isSafeInteger(initialSeconds) || initialSeconds < 1 || initialSeconds > 10800 ||
      !Number.isSafeInteger(incrementSeconds) || incrementSeconds < 0 || incrementSeconds > 300) {
    refuse('INVALID_CLOCK', 'Use 1 to 10800 initial seconds and 0 to 300 increment seconds.')
  }
  return { initialMs: initialSeconds * MILLIS, incrementMs: incrementSeconds * MILLIS }
}

function clockTime(now) {
  const time = now === undefined ? Date.now() : now
  if (!Number.isSafeInteger(time) || time < 0) refuse('INVALID_CLOCK', 'Expected a nonnegative server-local epoch millisecond time.')
  return time
}

function advanceClock(row, board, now) {
  if (!row.clock) return null
  const active = row.result === '*'
  const time = clockTime(now)
  const effectiveTime = active ? Math.max(row.clock.last_seen, time) : row.clock.last_seen
  const running = active ? board.turn() : null
  const white = Math.max(0, row.clock.white_ms - (running === 'w' ? effectiveTime - row.clock.turn_started : 0))
  const black = Math.max(0, row.clock.black_ms - (running === 'b' ? effectiveTime - row.clock.turn_started : 0))
  return {
    time, effectiveTime, rollback: active && time < row.clock.last_seen,
    running, flagged: running && (running === 'w' ? white : black) === 0 ? running : null,
    white, black,
  }
}

function clockView(row, board, now) {
  const state = advanceClock(row, board, now)
  if (!state) return null
  return {
    initialSeconds: row.clock.initial_ms / MILLIS, incrementSeconds: row.clock.increment_ms / MILLIS,
    remainingMs: { white: state.white, black: state.black }, running: state.running ? colorName(state.running) : null,
    status: state.rollback ? 'clock-rollback' : state.running ? 'running' : 'stopped',
    asOfEpochMs: state.effectiveTime,
    flagPolicy: 'local-material-only', clockAuthority: 'host-wall-clock',
  }
}

function asView(row, board, occurrences, now) {
  const active = row.result === '*'
  const disclose = row.assistance !== 'unassisted'
  board.setHeader('Event', 'OpenChess local practice match')
  board.setHeader('Result', row.result)
  if (row.clock) board.setHeader('TimeControl', (row.clock.initial_ms / MILLIS) + '+' + (row.clock.increment_ms / MILLIS))
  return {
    sequence: row.sequence,
    fen: board.fen(),
    pgn: board.pgn(),
    turn: active ? colorName(board.turn()) : null,
    status: active ? 'active' : 'finished',
    result: row.result,
    reason: row.reason,
    pendingDraw: row.draw_offer ? colorName(row.draw_offer) : null,
    assistance: row.assistance ?? null,
    legalMovesDisclosed: disclose,
    legalMoves: active && disclose ? board.moves() : [],
    claimableDraw: active && disclose ? claimReason(board, occurrences.get(repetitionKey(board)) ?? 0) : null,
    clock: clockView(row, board, now),
  }
}
function load(db) {
  const version = db.prepare('PRAGMA user_version').get().user_version
  if (db.prepare('PRAGMA application_id').get().application_id !== APPLICATION_ID ||
      (version !== 1 && version !== 2)) {
    refuse('MATCH_FORMAT', 'This file is not a supported OpenChess match database.')
  }
  const row = db.prepare('SELECT * FROM match WHERE id = 1').get()
  if (!row) refuse('MATCH_NOT_FOUND', 'The match was not initialized.')
  if (version === 1) return row
  const config = db.prepare('SELECT * FROM match_settings WHERE id = 1').get()
  if (!config) refuse('MATCH_FORMAT', 'Match settings not found.')
  row.assistance = config.assistance
  row.clock = config.initial_ms === null ? null : config
  return row
}

function savedClock(db, clock) {
  if (!clock) return
  db.prepare('UPDATE match_settings SET white_ms = ?, black_ms = ?, turn_started = ?, last_seen = ? WHERE id = 1')
    .run(clock.white_ms, clock.black_ms, clock.turn_started, clock.last_seen)
}

function savedMatch(db, row, moves) {
  db.prepare('UPDATE match SET sequence = ?, moves = ?, result = ?, reason = ?, draw_offer = ? WHERE id = 1')
    .run(row.sequence, JSON.stringify(moves), row.result, row.reason, row.draw_offer)
  savedClock(db, row.clock)
}

function settleFlag(db, row, moves, board, state) {
  // We can prove the remaining bare king can't deliver a legal checkmate.
  // Other material configurations use this stated local policy. Full FIDE
  // arbiter reachability/adjudication is outside a small rules toolkit.
  const opponent = other(state.flagged)
  const nonKing = board.board().flat().some(p => p?.color === opponent && p.type !== 'k')
  row.result = nonKing ? wonBy(opponent) : '1/2-1/2'
  row.reason = nonKing ? 'flag-fall' : 'flag-fall-bare-king-draw'
  row.draw_offer = null
  row.clock.white_ms = state.white
  row.clock.black_ms = state.black
  row.clock.last_seen = state.time
  row.sequence += 1
  savedMatch(db, row, moves)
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

export function createMatch({ path, fen = DEFAULT_POSITION, timeControl, assistance = 'human-training', now }) {
  const board = checkedBoard(fen)
  const config = clockConfig(timeControl)
  if (config && now !== undefined) clockTime(now)
  if (!ASSISTANCE.has(assistance)) refuse('INVALID_ASSISTANCE', 'Choose a supported declared assistance condition.')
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
      const time = config ? clockTime(now) : null
      db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = 2;
        CREATE TABLE match (
          id INTEGER PRIMARY KEY CHECK (id = 1), sequence INTEGER NOT NULL, start TEXT NOT NULL,
          moves TEXT NOT NULL, white_hash BLOB NOT NULL CHECK (length(white_hash) = 32),
          black_hash BLOB NOT NULL CHECK (length(black_hash) = 32),
          result TEXT NOT NULL CHECK(result IN ('*', '1-0', '0-1', '1/2-1/2')),
          reason TEXT, draw_offer TEXT CHECK (draw_offer IN ('w','b'))
        ) STRICT;
        CREATE TABLE match_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1), assistance TEXT NOT NULL,
          initial_ms INTEGER, increment_ms INTEGER, white_ms INTEGER, black_ms INTEGER,
          turn_started INTEGER, last_seen INTEGER,
          CHECK ((
            initial_ms IS NULL AND increment_ms IS NULL AND white_ms IS NULL AND black_ms IS NULL
            AND turn_started IS NULL AND last_seen IS NULL
          ) OR (
            initial_ms BETWEEN 1000 AND 10800000 AND increment_ms BETWEEN 0 AND 300000
            AND white_ms >= 0 AND black_ms >= 0 AND turn_started >= 0 AND last_seen >= turn_started
            AND initial_ms IS NOT NULL AND increment_ms IS NOT NULL AND white_ms IS NOT NULL AND black_ms IS NOT NULL
            AND turn_started IS NOT NULL AND last_seen IS NOT NULL
          ))
        ) STRICT;`)
      db.prepare('INSERT INTO match VALUES (1, 0, ?, ?, ?, ?, ?, ?, NULL)').run(start, '[]', hash(seats.white), hash(seats.black), result, reason)
      db.prepare('INSERT INTO match_settings VALUES (1, ?, ?, ?, ?, ?, ?, ?)')
        .run(assistance, config?.initialMs ?? null, config?.incrementMs ?? null,
          config?.initialMs ?? null, config?.initialMs ?? null, time, time)
      return load(db)
    })
    return { view: asView(row, board, new Map([[repetitionKey(board), 1]]), row.clock?.last_seen), seats }
  } finally { db.close() }
}

export function viewMatch({ path, now }) {
  const db = persisted(path, true)
  try {
    const row = load(db)
    if (!row.clock || row.result !== '*') {
      const { board, occurrences } = replay(row.start, JSON.parse(row.moves))
      return asView(row, board, occurrences, now)
    }
  } finally { db.close() }
  // Only active timed views are stateful. Re-read under the same write lock
  // used by submissions, so no timer settlement races with a legal move.
  const writer = persisted(path, false)
  try {
    return transaction(writer, () => {
      const row = load(writer)
      const moves = JSON.parse(row.moves)
      const { board, occurrences } = replay(row.start, moves)
      const state = advanceClock(row, board, now)
      if (state?.running && !state.rollback) {
        if (state.flagged) settleFlag(writer, row, moves, board, state)
        else if (state.time > row.clock.last_seen) {
          row.clock.last_seen = state.time
          savedClock(writer, row.clock)
        }
      }
      return asView(row, board, occurrences, state?.time)
    })
  } finally { writer.close() }
}

export function submitMatch({ path, seat, expectedSequence, move, action = 'move', offerDraw = false, now }) {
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
      const state = advanceClock(row, board, now)
      if (state?.rollback) refuse('CLOCK_ROLLBACK', 'The server clock moved backward. Wait until it reaches the last recorded time.')
      if (state?.flagged) {
        settleFlag(db, row, moves, board, state)
        return asView(row, board, occurrences, state.time)
      }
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
      if (row.clock && state) {
        if (action === 'move' || row.result !== '*') {
          row.clock.white_ms = state.white
          row.clock.black_ms = state.black
          if (action === 'move' && row.result === '*') {
            const key = clockField(actor)
            row.clock[key] += row.clock.increment_ms
            if (!Number.isSafeInteger(row.clock[key])) refuse('INVALID_CLOCK', 'Clock capacity exceeded.')
          }
          row.clock.turn_started = state.time
        }
        row.clock.last_seen = state.time
      }
      row.sequence += 1
      savedMatch(db, row, moves)
      return asView(row, board, occurrences, state?.time)
    })
  } finally { db.close() }
}
