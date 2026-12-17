import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Chess} from 'chess.js';
import {normalizeTournamentPlan} from '../src/tournament-cli.mjs';

const schema='openchess-local-tournament-plan-v1';
const legal=(id)=>({id,kind:'seeded-legal'});
const baseline={schema,maxPlies:4,participants:[legal('a'),legal('b')]};
const executable=process.env.OPENCHESS_TEST_STOCKFISH;
const cli=(args,env={})=>spawnSync(process.execPath,['bin/openchess.mjs','tournament',...args],
  {env:{...process.env,...env},encoding:'utf8',timeout:40000});
async function localPlan(t,plan) {
  const dir=await mkdtemp(join(tmpdir(),'openchess-tourney-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'plan.json');await writeFile(path,JSON.stringify(plan));return path;
}
function replay(report) {
  for(const game of report.games){
    const board=new Chess(game.fen);
    for(const {move} of game.moves)board.move(move);
    const pg=new Chess();pg.loadPgn(game.pgn);
    assert.equal(pg.fen(),board.fen());
  }
}
test('strict plan and nominal combined compute guard cannot select executables, hide assistance or dispatch arbitrary tooling',()=>{
  for(const invalid of [
    {...baseline,unknown:true},{...baseline,participants:[legal('a'),{...legal('b'),enginePath:'/bin/sh'}]},
    {...baseline,participants:[legal('a'),{id:'b',kind:'exec'}]},
    {...baseline,participants:[legal('a'),{...legal('b'),assistance:'unassisted'}]},
    {...baseline,participants:[legal('a'),legal('a')]},
    {...baseline,maxPlies:256,participants:['a','b','c','d','e','f'].map(id=>({id,kind:'stockfish',nodes:2000000}))},
  ])assert.throws(()=>normalizeTournamentPlan(invalid));
});
test('owner CLI creates a deterministic color swap, legal PGNs, and no scored draws at ply cutoff',async(t)=>{
  const p=await localPlan(t,baseline);
  const first=cli(['--plan',p]),second=cli(['--plan',p]);
  assert.equal(first.status,0,first.stderr);assert.equal(second.status,0,second.stderr);
  const a=JSON.parse(first.stdout),b=JSON.parse(second.stdout);
  assert.equal(a.planDigest,b.planDigest);assert.equal(a.digest,b.digest);
  assert.deepEqual(a.games.map(g=>g.moves.map(m=>m.move)),b.games.map(g=>g.moves.map(m=>m.move)));
  assert.deepEqual(a.games.map(g=>g.white+g.black).sort(),['ab','ba']);
  assert.ok(a.games.every(g=>g.reason==='ply-limit'&&g.result==='*'&&g.moves.length===4));
  assert.ok(a.manifest.participants.every(x=>x.assistance==='legality-assisted'));
  assert.deepEqual(a.searchReceipts,[]);replay(a);
});
test('bad flags, non-regular and oversized input, untrusted relative or missing executable fail closed',async(t)=>{
  assert.notEqual(cli(['--plan','-']).status,0);
  const path=await localPlan(t,{...baseline,participants:[legal('a'),{id:'b',kind:'stockfish',nodes:1000}]});
  for(const engine of ['/no-such-engine','relative'])assert.notEqual(cli(['--plan',path],{OPENCHESS_STOCKFISH:engine}).status,0);
  await writeFile(path,Buffer.alloc(17000,32));
  assert.notEqual(cli(['--plan',path]).status,0);
});
test('real Stockfish starter plan has per-ply resource receipts, binary fingerprint and legal mirrored games',
  {skip:!executable},async()=>{
    const child=cli(['--plan','examples/tournament-stockfish.json'],{OPENCHESS_STOCKFISH:executable});
    assert.equal(child.status,0,child.stderr);
    const report=JSON.parse(child.stdout);replay(report);
    assert.deepEqual(report.games.map(g=>g.white).sort(),['stockfish_1k','stockfish_5k']);
    assert.equal(report.searchReceipts.length,12);
    assert.match(report.runtime.stockfish.sha256,/^[0-9a-f]{64}$/);
    assert(!child.stdout.includes(executable));
    assert.ok(report.searchReceipts.every(s=>s.reportedNodes>0&&s.depth>0&&
      s.requestedNodes===(s.player==='stockfish_1k'?1000:5000)&&s.engine.includes('Stockfish')));
    assert.ok(report.manifest.participants.every(p=>p.assistance==='engine-assisted'));
    assert.equal(typeof await readFile('examples/tournament-stockfish.json','utf8'),'string');
  });
