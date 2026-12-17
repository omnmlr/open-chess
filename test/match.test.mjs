import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Chess } from 'chess.js'
import { DatabaseSync } from 'node:sqlite'
import { createMatch, viewMatch, submitMatch } from '../src/match.mjs'

function game(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'openchess-match-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.sqlite')
  return { path, dir, ...createMatch({ path, ...options }) }
}

function play(game, moves) {
  let view = viewMatch(game)
  for (const move of moves) {
    view = submitMatch({ path: game.path, seat: game.seats[view.turn], expectedSequence: view.sequence, move })
  }
  return view
}

test('separate seats, retry detection, legal SAN/UCI, and terminal PGN round-trip', (t) => {
  const g = game(t)
  const { path, seats } = g
  assert.equal(g.view.sequence, 0)
  assert.throws(() => submitMatch({path, seat: seats.black, expectedSequence: 0, move: 'e5'}), { code: 'WRONG_TURN' })
  assert.throws(() => submitMatch({path, seat: seats.white, expectedSequence: 0, move: 'null'}), { code: 'ILLEGAL_MOVE' })
  assert.throws(() => submitMatch({path, seat: 'wrong', expectedSequence: 0, move: 'e4'}), { code: 'INVALID_SEAT' })
  assert.throws(() => submitMatch({path, seat: seats.white, expectedSequence: 0, move: '--'}), { code: 'ILLEGAL_MOVE' })
  const first = play(g, ['f2f3'])
  assert.equal(first.turn, 'black')
  assert.throws(() => submitMatch({path, seat: seats.white, expectedSequence: 0, move: 'f2f3'}), { code: 'STALE_SEQUENCE' })
  const final = play(g, ['e5', 'g4', 'Qh4#'])
  assert.equal(final.status, 'finished')
  assert.equal(final.result, '0-1')
  assert.equal(final.reason, 'checkmate')
  assert.deepEqual(final.legalMoves, [])
  assert.deepEqual(viewMatch({path}), final)
  const reconstructed = new Chess()
  reconstructed.loadPgn(final.pgn)
  assert.equal(reconstructed.fen(), final.fen)
  assert.equal(reconstructed.getHeaders().Result, '0-1')
  assert.equal(reconstructed.isCheckmate(), true)
  assert.throws(() => submitMatch({path, seat: seats.white, expectedSequence: 4, action: 'resign'}), { code: 'MATCH_FINISHED' })
  for (const token of Object.values(seats)) {
    assert.ok(!JSON.stringify(first).includes(token))
    assert.ok(!JSON.stringify(final).includes(token))
    assert.ok(!readFileSync(path).includes(token))
  }
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o077, 0)
  assert.throws(() => createMatch({path}), {code: 'MATCH_EXISTS'})
})

test('seat-authenticated moves are serializable across independently started processes', async (t) => {
  const g = game(t)
  const target = new URL('../src/match.mjs', import.meta.url).href
  const worker = (move) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { submitMatch } from ${JSON.stringify(target)};
      import { readFileSync } from 'node:fs';
      const data = JSON.parse(readFileSync(0, 'utf8'));
      try { console.log(submitMatch(data).sequence); }
      catch (error) { console.log(error.code || error.message); }
    `], { stdio: ['pipe', 'pipe', 'inherit'] })
    let stdout = ''
    child.stdout.on('data', (data) => { stdout += data })
    child.on('error', reject)
    child.on('close', (status) => status === 0 ? resolve(stdout.trim()) : reject(new Error('Child failed')))
    child.stdin.end(JSON.stringify({path: g.path, seat: g.seats.white, expectedSequence: 0, move}))
  })
  assert.deepEqual((await Promise.all([worker('d4'), worker('e4')])).sort(), ['1', 'STALE_SEQUENCE'])
  const result = viewMatch(g)
  assert.equal(result.sequence, 1)
  assert.equal(result.turn, 'black')
  const board = new Chess()
  board.loadPgn(result.pgn)
  assert.equal(board.fen(), result.fen)
  assert.ok(['d4', 'e4'].includes(board.history()[0]))
})

test('draw offer belongs to other seat and expires on reply', (t) => {
  const g = game(t)
  const { path, seats } = g
  const offer = submitMatch({path, seat: seats.white, expectedSequence: 0, move: 'e4', offerDraw: true})
  assert.equal(offer.pendingDraw, 'white')
  assert.throws(() => submitMatch({path, seat: seats.white, expectedSequence: 1, action: 'accept-draw'}), {code: 'NO_DRAW_OFFER'})
  assert.equal(play(g, ['d5']).pendingDraw, null)
  const secondOffer = submitMatch({path, seat: seats.black, expectedSequence: 2, action: 'offer-draw'})
  assert.equal(secondOffer.pendingDraw, 'black')
  assert.equal(submitMatch({path, seat: seats.white, expectedSequence: 3, action: 'decline-draw'}).pendingDraw, null)
  submitMatch({path, seat: seats.white, expectedSequence: 4, move: 'exd5', offerDraw: true})
  const finished = submitMatch({path, seat: seats.black, expectedSequence: 5, action: 'accept-draw'})
  assert.equal(finished.reason, 'draw-agreement')
  assert.equal(finished.result, '1/2-1/2')
})

test('threefold must be claimed; fifth occurrence automatically draws', (t) => {
  const g = game(t)
  const cycle = ['Nf3', 'Nf6', 'Ng1', 'Ng8']
  assert.equal(play(g, [...cycle, ...cycle]).claimableDraw, 'threefold-repetition')
  assert.equal(viewMatch(g).status, 'active')
  assert.equal(play(g, cycle).status, 'active')
  assert.equal(play(g, cycle).reason, 'fivefold-repetition')
})

test('prospective draw claims check the planned move without playing it', (t) => {
  const g = game(t)
  const {path, seats} = g
  const before = play(g, ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1'])
  assert.equal(before.claimableDraw, null)
  assert.throws(() => submitMatch({path, seat: seats.black, expectedSequence: 7, move: 'Nd5', action: 'claim-draw'}), {code: 'DRAW_NOT_CLAIMABLE'})
  assert.deepEqual(viewMatch(g), before)
  const ended = submitMatch({path, seat: seats.black, expectedSequence: 7, move: 'Ng8', action: 'claim-draw'})
  assert.equal(ended.fen, before.fen)
  assert.equal(ended.reason, 'threefold-repetition')
})

test('fifty-move claim, automatic seventy-five-move rule, and checkmate priority', (t) => {
  const example = (clock) => '1k6/8/8/8/8/8/7K/R7 w - - ' + clock + ' 90'
  const fifty = game(t, {fen: example(99)})
  assert.equal(play(fifty, ['Ra2']).claimableDraw, 'fifty-move-rule')
  const done = submitMatch({path: fifty.path, seat: fifty.seats.black, expectedSequence: 1, action: 'claim-draw'})
  assert.equal(done.reason, 'fifty-move-rule')
  const seventyFive = game(t, {fen: example(149)})
  assert.equal(play(seventyFive, ['Ra2']).reason, 'seventy-five-move-rule')
  const mate = game(t, {fen: '7k/5Q2/6K1/8/8/8/8/8 w - - 149 90'})
  assert.equal(play(mate, ['Qg7#']).reason, 'checkmate')
})

test('opening state cannot invent castling, en passant or a live losing king', (t) => {
  const {path, dir} = game(t)
  const other = join(dir, 'other.sqlite')
  for (const fen of [
    '4k3/8/8/8/8/8/8/4K3 w K - 0 1',
    '4k3/8/8/3P4/8/8/8/4K3 w - e6 0 1',
    '4k3/8/8/8/8/8/4R3/4K3 w - - 0 1'
  ]) {
    assert.throws(() => createMatch({path: other, fen}), {code: 'INVALID_POSITION'})
  }
  assert.throws(() => viewMatch({path: other}), {code: 'MATCH_NOT_FOUND'})
  if (process.platform !== 'win32') {
    symlinkSync(path, other)
    assert.throws(() => viewMatch({path: other}), {code: 'MATCH_NOT_FOUND'})
  }
  const empty = join(dir, 'empty.sqlite')
  writeFileSync(empty, '')
  assert.throws(() => viewMatch({path: empty}), {code: 'MATCH_FORMAT'})
})

test('promotion, en passant, castling and known draw/terminal results', (t) => {
  const promotion = game(t, {fen: '4k3/P7/8/8/8/8/8/4K3 w - - 0 1'})
  assert.equal(play(promotion, ['a7a8n']).reason, 'insufficient-material')
  const ep = game(t, {fen: '4k3/8/8/3Pp3/8/8/8/4K3 w - e6 0 1'})
  assert.match(play(ep, ['d5e6']).pgn, /dxe6/)
  const castle = game(t, {fen: '4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1'})
  assert.match(play(castle, ['O-O']).pgn, /O-O/)
  const stalemate = game(t, {fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'})
  assert.equal(stalemate.view.reason, 'stalemate')
  const resignation = game(t)
  assert.equal(submitMatch({path: resignation.path, seat: resignation.seats.black, expectedSequence: 0, action: 'resign'}).result, '1-0')
  const noMate = game(t, {fen: '4k3/8/8/8/8/8/8/4K2R w - - 0 1'})
  assert.equal(submitMatch({path: noMate.path, seat: noMate.seats.white, expectedSequence: 0, action: 'resign'}).result, '1/2-1/2')
})

test('timed match persists both balances, increments once and freezes on completion', (t) => {
  const g=game(t,{timeControl:{initialSeconds:30,incrementSeconds:2},assistance:'legality-assisted',now:10000})
  const {path,seats}=g
  assert.deepEqual(g.view.clock.remainingMs,{white:30000,black:30000})
  assert.equal(g.view.clock.running,'white')
  assert.equal(g.view.assistance,'legality-assisted')
  assert.match(g.view.pgn,/\[TimeControl "30\+2"\]/)
  assert.deepEqual(viewMatch({path,now:12500}).clock.remainingMs,{white:27500,black:30000})
  const first=submitMatch({path,seat:seats.white,expectedSequence:0,move:'e4',now:14000})
  assert.deepEqual(first.clock.remainingMs,{white:28000,black:30000})
  assert.throws(()=>submitMatch({path,seat:seats.white,expectedSequence:0,move:'e4',now:15000}),{code:'STALE_SEQUENCE'})
  const second=submitMatch({path,seat:seats.black,expectedSequence:1,move:'c5',now:15500})
  assert.deepEqual(second.clock.remainingMs,{white:28000,black:30500})
  const ended=submitMatch({path,seat:seats.black,expectedSequence:2,action:'resign',now:16000})
  assert.equal(ended.clock.running,null)
  assert.deepEqual(ended.clock.remainingMs,{white:27500,black:30500})
  assert.deepEqual(viewMatch({path,now:100000}),ended)
})

test('interruption/reopen expires one timed game exactly once and never accepts a post-flag move', (t) => {
  const {path,seats}=game(t,{timeControl:{initialSeconds:5},now:1000})
  assert.equal(viewMatch({path,now:5999}).clock.remainingMs.white,1)
  const expired=submitMatch({path,seat:seats.white,expectedSequence:0,move:'e4',now:6000})
  assert.equal(expired.result,'0-1')
  assert.equal(expired.reason,'flag-fall')
  assert.equal(expired.sequence,1)
  assert.equal(expired.clock.remainingMs.white,0)
  assert.doesNotMatch(expired.pgn,/\be4\b/)
  assert.deepEqual(viewMatch({path,now:7000}),expired)
  assert.throws(()=>submitMatch({path,seat:seats.white,expectedSequence:1,move:'e4',now:8000}),{code:'MATCH_FINISHED'})
})

test('spectating settles flag and proven bare-king material case is a draw', (t) => {
  const {path}=game(t,{fen:'7k/8/8/8/8/8/2Q5/K7 w - - 0 1',timeControl:{initialSeconds:2},now:1000})
  const ended=viewMatch({path,now:3000})
  assert.equal(ended.result,'1/2-1/2')
  assert.equal(ended.reason,'flag-fall-bare-king-draw')
  assert.equal(ended.clock.flagPolicy,'local-material-only')
  assert.equal(ended.clock.clockAuthority,'host-wall-clock')
  assert.deepEqual(ended.clock.remainingMs,{white:0,black:2000})
  assert.deepEqual(viewMatch({path,now:3500}),ended)
})

test('backward host clock freezes at persisted watermark without adding time or accepting play', (t) => {
  const {path,seats}=game(t,{timeControl:{initialSeconds:10},now:1000})
  const seen=viewMatch({path,now:3999})
  assert.equal(seen.clock.remainingMs.white,7001)
  const rollback=viewMatch({path,now:2500})
  assert.equal(rollback.clock.status,'clock-rollback')
  assert.equal(rollback.clock.asOfEpochMs,3999)
  assert.deepEqual(rollback.clock.remainingMs,seen.clock.remainingMs)
  assert.throws(()=>submitMatch({path,seat:seats.white,expectedSequence:0,move:'e4',now:2500}),{code:'CLOCK_ROLLBACK'})
  const resumed=submitMatch({path,seat:seats.white,expectedSequence:0,move:'e4',now:4000})
  assert.equal(resumed.clock.status,'running')
  assert.equal(resumed.clock.running,'black')
  assert.equal(resumed.clock.remainingMs.white,7000)
})

test('draw offer and decline do not consume/reset either side’s elapsed accounting twice', (t) => {
  const {path,seats}=game(t,{timeControl:{initialSeconds:10,incrementSeconds:2},now:1000})
  const first=submitMatch({path,seat:seats.white,expectedSequence:0,move:'e4',now:2000})
  assert.deepEqual(first.clock.remainingMs,{white:11000,black:10000})
  const offer=submitMatch({path,seat:seats.white,expectedSequence:1,action:'offer-draw',now:3000})
  assert.deepEqual(offer.clock.remainingMs,{white:11000,black:9000})
  const decline=submitMatch({path,seat:seats.black,expectedSequence:2,action:'decline-draw',now:4000})
  assert.deepEqual(decline.clock.remainingMs,{white:11000,black:8000})
  const move=submitMatch({path,seat:seats.black,expectedSequence:3,move:'d5',now:5000})
  assert.deepEqual(move.clock.remainingMs,{white:11000,black:9000})
})

test('matching format v1 still works as original untimed and unassisted condition never gives legal moves', (t) => {
  const legacy=game(t)
  const db=new DatabaseSync(legacy.path)
  db.exec('DROP TABLE match_settings; PRAGMA user_version = 1;')
  db.close()
  const loaded=viewMatch(legacy)
  assert.equal(loaded.clock,null)
  assert.equal(loaded.assistance,null)
  assert.equal(loaded.legalMoves.length,20)
  assert.equal(play(legacy,['e4']).sequence,1)
  const clean=game(t,{assistance:'unassisted'})
  for(const view of [clean.view,viewMatch(clean),play(clean,['e4'])]){
    assert.equal(view.assistance,'unassisted')
    assert.equal(view.legalMovesDisclosed,false)
    assert.deepEqual(view.legalMoves,[])
    assert.equal(view.claimableDraw,null)
  }
})

test('invalid bounds and times fail before reserving an output path', (t) => {
  const {dir}=game(t)
  const path=join(dir,'clock-validation.sqlite')
  for(const timeControl of [{initialSeconds:0},{initialSeconds:999999},{initialSeconds:10,incrementSeconds:-1},{initialSeconds:10,foo:2}]){
    assert.throws(()=>createMatch({path,timeControl,now:0}),{code:'INVALID_CLOCK'})
  }
  assert.throws(()=>createMatch({path,timeControl:{initialSeconds:10},now:Infinity}),{code:'INVALID_CLOCK'})
  assert.throws(()=>createMatch({path,assistance:'fake'}),{code:'INVALID_ASSISTANCE'})
  assert.equal(createMatch({path,timeControl:{initialSeconds:10},now:0}).view.status,'active')
})

test('two processes racing a move against flag settlement produce one terminal record', async (t) => {
  const g=game(t,{timeControl:{initialSeconds:1},now:1000})
  const target=new URL('../src/match.mjs',import.meta.url).href
  const worker = (action) => new Promise((resolve,reject)=>{
    const script=`
      import {submitMatch,viewMatch} from ${JSON.stringify(target)};
      import {readFileSync} from 'node:fs';
      const input=JSON.parse(readFileSync(0,'utf8'));
      try {
        const result=input.action==='move'?submitMatch(input.args):viewMatch(input.args);
        console.log(JSON.stringify({sequence:result.sequence,status:result.status,reason:result.reason}));
      } catch(e) { console.log(JSON.stringify({error:e.code || e.message})); }
    `
    const child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:['pipe','pipe','inherit']})
    let out=''
    child.stdout.on('data',x=>{out+=x})
    child.on('error',reject)
    child.on('close',status=>{if(status!==0)reject(new Error('Child failed'));else resolve(JSON.parse(out))})
    child.stdin.end(JSON.stringify({action,args:{path:g.path,now:2000,
      ...(action==='move'?{seat:g.seats.white,expectedSequence:0,move:'e4'}:{})}}))
  })
  const outcomes=await Promise.all([worker('move'),worker('view')])
  assert.deepEqual(outcomes[1],{sequence:1,status:'finished',reason:'flag-fall'})
  assert.ok(outcomes[0].error==='STALE_SEQUENCE'||outcomes[0].reason==='flag-fall')
  const final=viewMatch({path:g.path,now:2200})
  assert.equal(final.sequence,1)
  assert.doesNotMatch(final.pgn,/\be4\b/)
})
