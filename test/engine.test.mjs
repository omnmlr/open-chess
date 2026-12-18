import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Chess, DEFAULT_POSITION } from 'chess.js';
import { analyzePosition, analyzePlayed, analyzeCandidates, checkedPosition } from '../src/engine.mjs';
import { exactMate } from '../src/puzzles.mjs';
import {createReplay} from '../src/rules.mjs';

const multipleMate = '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1';
const stalemate = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
const fromLichess = 'q3k1nr/1pp1nQpp/3p4/1P2p3/4P3/B1PP1b2/B5PP/5K2 b k - 0 17';

test('validated inputs prevent illegal positions and UCI command injection', async () => {
  await assert.rejects(analyzePosition({ fen: DEFAULT_POSITION + '\nquit' }), /full|complete/);
  await assert.rejects(analyzePosition({ moves: ['e2e5'] }), /Invalid move/);
  await assert.rejects(analyzePlayed({ played: 'e2e4q' }), /promotion|Invalid move/);
  await assert.rejects(analyzePosition({ fen: '7k/8/8/8/8/8/Q7/K7 w K - 0 1' }), /castling/i);
  await assert.rejects(analyzePosition({ fen: '7k/8/8/8/8/8/Q7/K7 w - - 0 1', nodes: 2.5 }), /integer/);
  await assert.rejects(analyzePosition({ enginePath: './not-approved' }), /absolute/);
  await assert.rejects(analyzePosition({ enginePath: '/openchess-no-engine-test' }), /not found/);
  assert.throws(() => checkedPosition('7k/8/8/8/8/8/7Q/K7 w - - 0 1'), /not to move/);
});

test('terminal positions do not start an engine', async () => {
  const result = await analyzePosition({ fen: stalemate, enginePath: '/openchess-no-engine-test' });
  assert.equal(result.terminal, 'stalemate');
  assert.equal(result.engine, null);
  const fourCycles = Array(4).fill(['g1f3', 'g8f6', 'f3g1', 'f6g8']).flat();
  const repeats = await analyzePosition({ moves: fourCycles, enginePath: '/openchess-no-engine-test' });
  assert.equal(repeats.terminal, 'fivefold-repetition');
});

test('exact mate-in-one includes every legal mating move and excludes stalemates', () => {
  const result = exactMate({ fen: multipleMate, maxMoves: 1 });
  assert.equal(result.status, 'proven');
  assert.deepEqual(result.solutions.map(sol => sol.san), ['Qe8#', 'Qf8#', 'Qg7#', 'Qh7#']);
  assert.equal(exactMate({ fen: stalemate }).status, 'no-mate-within-limit');
  assert.deepEqual(exactMate({ fen: multipleMate, budget: 1 }).solutions, []);
  assert.equal(exactMate({ fen: multipleMate, budget: 1 }).status, 'budget-exhausted');
});

test('CC0 Lichess example 00sHx proves mate-in-two against all defenses, not just its stored line', () => {
  const { board } = checkedPosition(fromLichess, ['e8d7']);
  const result = exactMate({ fen: board.fen() });
  assert.deepEqual(result.solutions, [{ uci: 'a2e6', san: 'Be6+', mateIn: 2 }]);
});

test('near the fifty-move rule, a legal defender claim prevents a purported forced mate', () => {
  const normal = exactMate({ fen: multipleMate });
  const high = exactMate({ fen: multipleMate.replace('0 1', '99 1') });
  assert.ok(normal.solutions.some(solution => solution.mateIn === 2));
  assert.ok(high.solutions.every(solution => solution.mateIn === 1));
});

async function mock(t, search) {
  const temp = await mkdtemp(join(tmpdir(), 'openchess-uci-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const path = join(temp, 'stockfish-fixture');
  const src = `#!${process.execPath}
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', command => {
  if (command === 'uci') console.log('id name Scripted Fixture (not Stockfish)\\noption name Threads type spin default 1 min 1 max 8\\noption name Hash type spin default 16 min 1 max 1024\\noption name MultiPV type spin default 1 min 1 max 5\\nuciok');
  if (command === 'isready') console.log('readyok');
  if (command === 'quit') rl.close();
  if (command.startsWith('go ')) { ${search} }
});
`;
  await writeFile(path, src, { mode: 0o700 });
  return path;
}

test('scripted UCI protocol: verify command order, legal PV, typed score and root-only comparison', {
  skip: process.platform === 'win32' ? 'The scripted fixture uses a POSIX shebang' : false,
}, async t => {
  const path = await mock(t, `
  if (command !== 'go nodes 1000' && command !== 'go nodes 1000 searchmoves a2a3') process.exit(41);
  const forced = command.includes('searchmoves');
  const move = forced ? 'a2a3' : 'e2e4';
  console.log('info depth 6 multipv 1 score cp ' + (forced ? '-8' : '24') + ' wdl 24 950 26 nodes 1000 pv ' + move + ' e7e5');
  console.log('bestmove ' + move);
  `);
  const result = await analyzePlayed({ played: 'a2a3', nodes: 1000, enginePath: path });
  assert.equal(result.cpLoss, 32);
  assert.equal(result.cpLossLowerBound, 32);
  assert.deepEqual(result.best.lines[0].san, ['e4', 'e5']);
  assert.equal(result.forced.engine.rootMove, 'a2a3');
  assert.deepEqual(result.best.lines[0].score, { kind: 'cp', value: 24, perspective: 'white', bound: 'exact' });
});

test('scripted UCI protocol: refuse a bogus legal-looking variation', {
  skip: process.platform === 'win32' ? 'The scripted fixture uses a POSIX shebang' : false,
}, async t => {
  const path = await mock(t, `
  console.log('info depth 3 score mate 4 nodes 1000 pv e2e4 e7a8');
  console.log('bestmove e2e4');
  `);
  await assert.rejects(analyzePosition({ multiPv: 1, nodes: 1000, enginePath: path }), /Invalid move/);
});

const realPath = process.env.OPENCHESS_TEST_STOCKFISH;
test('real Stockfish: reproduce a known mate, a black-to-move opening, and a poor move comparison', {
  skip: !realPath && 'Set OPENCHESS_TEST_STOCKFISH to an independently installed real engine',
}, async () => {
  const mate = await analyzePosition({ enginePath: realPath, fen: multipleMate, multiPv: 1, nodes: 20000 });
  assert.match(mate.engine.name, /Stockfish/i);
  assert.equal(mate.lines[0].score.kind, 'mate');
  assert.equal(mate.lines[0].score.value, 1);
  assert.ok(exactMate({ fen: multipleMate, maxMoves: 1 }).solutions.some(solution => solution.uci === mate.bestMove));
  const black = await analyzePosition({ enginePath: realPath, moves: ['e2e4'], multiPv: 2, nodes: 40000 });
  assert.equal(black.lines[0].score.perspective, 'black');
  assert.ok(new Chess(black.fen).moves().includes(black.bestSan));
  const poor = await analyzePlayed({ enginePath: realPath, played: 'g2g4', nodes: 50000 });
  assert.ok(poor.cpLossLowerBound > 10, `expected evidence of a notable drop, got ${JSON.stringify(poor)}`);
  assert.equal(poor.forced.bestMove, 'g2g4');
});

test('replay refuses moves after an earlier automatic draw but not a claimable draw', () => {
  const fifty='7k/8/8/8/8/8/R7/K7 w - - 99 1';
  const seventyFive=fifty.replace('99','149');
  const history=['a2b2','h8g8'];
  assert.equal(checkedPosition(fifty,history).terminal(),null);
  assert.equal(checkedPosition(seventyFive,history.slice(0,1)).terminal(),'seventy-five-moves');
  assert.throws(()=>checkedPosition(seventyFive,history),/automatic termination: seventy-five-moves/);
  const cycles=n=>Array(n).fill(['g1f3','g8f6','f3g1','f6g8']).flat();
  assert.equal(checkedPosition(DEFAULT_POSITION,[...cycles(2),'a2a3']).terminal(),null);
  assert.throws(()=>checkedPosition(DEFAULT_POSITION,[...cycles(4),'a2a3']),/automatic termination: fivefold-repetition/);
});

test('verified replay forks preserve clocks, castling rights, legal en passant and exact independent repetition ledgers', () => {
  const original=createReplay(DEFAULT_POSITION);
  for(const m of Array(3).fill(['g1f3','g8f6','f3g1','f6g8']).flat())original.play(m);
  const fork=original.fork(),other=original.fork();
  assert.equal(fork.board.fen(),original.board.fen());assert.deepEqual(fork.repetitions,original.repetitions);
  for(const m of ['g1f3','g8f6','f3g1','f6g8'])fork.play(m);
  assert.equal(fork.terminal(),'fivefold-repetition');assert.throws(()=>fork.play('a2a3'),/automatic termination/);
  assert.equal(original.terminal(),null);assert.equal(other.terminal(),null);
  assert.deepEqual(other.repetitions,original.repetitions);assert.notDeepEqual(fork.repetitions,original.repetitions);
  const castle=createReplay('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 17 42');
  const after=castle.fork();assert.equal(after.play('e1g1').san,'O-O');
  assert.equal(after.board.fen().split(' ').slice(1).join(' '),'b kq - 18 42');
  assert.equal(after.fork().play('e8c8').san,'O-O-O');assert.equal(castle.board.fen().split(' ').slice(1).join(' '),'w KQkq - 17 42');
  const ep=createReplay(DEFAULT_POSITION);for(const m of ['e2e4','a7a6','e4e5','d7d5'])ep.play(m);
  const capture=ep.fork();assert.equal(capture.board.fen(),ep.board.fen());assert.equal(capture.board.fen().split(' ')[3],'d6');
  assert.equal(capture.play('e5d6').isEnPassant(),true);assert.equal(capture.board.get('d5'),undefined);assert.equal(ep.board.get('d5')?.type,'p');
  const fifty=createReplay('7k/8/8/8/8/8/R7/K7 w - - 149 99999');
  const last=fifty.fork();last.play('a2b2');assert.equal(last.terminal(),'seventy-five-moves');assert.equal(fifty.terminal(),null);
});

test('scripted mixed-depth frames do not masquerade as a coherent final ranking', {
  skip:process.platform==='win32'?'The scripted fixture uses a POSIX shebang':false
}, async t=>{
  const enginePath=await mock(t,`
    console.log('info depth 5 multipv 1 score cp 25 nodes 800 pv e2e4 e7e5');
    console.log('info depth 5 multipv 2 score cp 14 nodes 800 pv d2d4 d7d5');
    console.log('info depth 6 multipv 1 score cp 40 lowerbound nodes 1002 pv g1f3 d7d5');
    console.log('info depth 5 multipv 2 score cp 18 nodes 1002 pv c2c4 e7e5');
    console.log('bestmove g1f3');
  `);
  const r=await analyzePosition({enginePath,multiPv:2,nodes:1000});
  assert.deepEqual(r.ranking,{depth:5,count:2,complete:true,rootMove:'e2e4',hasBounds:false});
  assert.deepEqual(r.lines.map(x=>[x.depth,x.pv[0]]),[[5,'e2e4'],[5,'d2d4']]);
  assert.equal(r.bestMove,'g1f3');
  assert.equal(r.bestMoveEvidence.depth,6);
  assert.equal(r.bestMoveEvidence.score.bound,'lowerbound');
  assert.equal(r.resources.reportedNodes,1002);
  assert.equal(r.resources.requestedNodes,1000);
});

test('scripted candidate analysis reuses one exact best, records fresh root probes, and refuses bad inputs pre-spawn',{
  skip: process.platform==='win32'?'The scripted fixture uses a POSIX shebang':false
},async t=>{
  const enginePath=await mock(t,`
    const move=command.split(' searchmoves ')[1] || 'e2e4';
    console.log('info depth 4 score cp ' + (move==='e2e4'?'15':'-10 upperbound') + ' nodes 1001 pv '+move+' e7e5');
    console.log('bestmove '+move);
  `);
  const r=await analyzeCandidates({enginePath,candidates:['e2e4','d2d4','a2a3'],nodes:1000});
  assert.equal(r.perspective,'white');
  assert.deepEqual(r.candidates.map(v=>v.reusedBest),[true,false,false]);
  assert.equal(r.candidates[1].analysis.engine.rootMove,'d2d4');
  assert.equal(r.candidates[1].comparison.cpLoss,null);
  assert.equal(r.candidates[1].comparison.cpLossLowerBound,25);
  assert.equal(r.resources.searches,3);
  assert.equal(r.resources.requestedNodes,3000);
  assert.equal(r.resources.reportedNodes,3003);
  await assert.rejects(analyzeCandidates({enginePath:'/openchess-not-spawned',candidates:['e2e4','e2e4']}),/distinct/);
  await assert.rejects(analyzeCandidates({enginePath:'/openchess-not-spawned',candidates:['e2e4','e2e5']}),/Invalid move/);
  await assert.rejects(analyzeCandidates({enginePath:'/openchess-not-spawned',candidates:['e2e4','d2d4'],nodes:2_000_000}),/budget/);
});

test('cancellation during actual UCI search reaps process before returning capacity',{
  skip: process.platform==='win32'?'The scripted fixture uses a POSIX shebang':false
},async t=>{
  const enginePath=await mock(t,`
    require('node:fs').writeFileSync(__filename+'.pid',String(process.pid));
    setInterval(()=>{},1000);
  `);
  const controller=new AbortController();
  const work=analyzePosition({enginePath,signal:controller.signal});
  const cancelled=assert.rejects(work,{name:'AbortError',message:/cancelled/});
  let pid;
  for(let i=0;i<100;++i) {
    try { pid=Number(await readFile(enginePath+'.pid','utf8')); break; }
    catch(e) { if(e.code!=='ENOENT') throw e; await delay(10); }
  }
  assert.ok(pid,'fixture entered go before cancellation');
  const started=Date.now();
  controller.abort();
  await cancelled;
  assert.ok(Date.now()-started<1500);
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  await assert.rejects(analyzePosition({enginePath:'/openchess-not-spawned',signal:controller.signal}),{name:'AbortError'});
  const quick=await mock(t,`
    console.log('info depth 1 score cp 1 nodes 1000 pv e2e4');
    console.log('bestmove e2e4');
  `);
  const follow=await Promise.all(Array.from({length:2},()=>analyzePosition({enginePath:quick,multiPv:1,nodes:1000})));
  assert.ok(follow.every(r=>r.bestMove==='e2e4'));
});

test('real Stockfish low-node MultiPV returns coherent evidence at each completed reported depth',{
 skip:!realPath&&'Set OPENCHESS_TEST_STOCKFISH to an independently installed real engine',
},async()=>{
  for(const nodes of [1000,5000]) {
    const r=await analyzePosition({enginePath:realPath,nodes,multiPv:5});
    assert.equal(r.lines.length,5);
    assert.equal(new Set(r.lines.map(row=>row.depth)).size,1);
    assert.equal(new Set(r.lines.map(row=>row.pv[0])).size,5);
    assert.equal(r.ranking.depth,r.lines[0].depth);
    assert.equal(r.bestMoveEvidence.pv[0],r.bestMove);
    assert.equal(r.resources.requestedNodes,nodes);
    assert.ok(r.resources.reportedNodes>=r.lines[0].nodes);
  }
});

test('engine PV shows only the verified prefix when its search extends beyond automatic termination',{
 skip:process.platform==='win32'
},async t=>{
 const path=await mock(t,`
   console.log('info depth 3 score cp 5 nodes 1000 pv a2b2 h8g8');
   console.log('bestmove a2b2');
 `);
 const r=await analyzePosition({fen:'7k/8/8/8/8/8/R7/K7 w - - 149 1',multiPv:1,nodes:1000,enginePath:path});
 assert.deepEqual(r.lines[0].pv,['a2b2']);
 assert.equal(r.lines[0].truncatedAtAutomaticTermination,'seventy-five-moves');
 assert.equal(r.lines[0].omittedPlies,1);
});
