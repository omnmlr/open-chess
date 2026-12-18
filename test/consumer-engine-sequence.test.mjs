import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {analyzePlayedPageBatch,analyzeSelectedMovesBatch,analyzePlayed} from '../src/engine.mjs';
import {reviewCompletedGamePage} from '../src/consumer-advanced-analysis.mjs';

const posix={skip:process.platform==='win32'&&'POSIX scripted fixture'};
async function fixture(t,{hangOn=0}={}){
  const dir=await mkdtemp(join(tmpdir(),'openchess-sequence-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const executable=join(dir,'scripted-engine');
  const source=`#!${process.execPath}
const fs=require('node:fs');let history=[],go=0;
const readline=require('node:readline').createInterface({input:process.stdin});
readline.on('line',command=>{
 fs.appendFileSync(__filename+'.log',process.pid+' '+command+'\\n');
 if(command==='uci')console.log('id name Scripted Fixture (not Stockfish)\\noption name Threads type spin default 1 min 1 max 8\\noption name Hash type spin default 16 min 1 max 1024\\noption name MultiPV type spin default 1 min 1 max 5\\nuciok');
 if(command==='isready')console.log('readyok');
 if(command.startsWith('position '))history=(command.split(' moves ')[1]||'').split(' ').filter(Boolean);
 if(command==='quit')readline.close();
 if(command.startsWith('go ')){
  go++;fs.writeFileSync(__filename+'.go',String(go));
  if(go===${hangOn}) {setInterval(()=>{},1000);return;}
  const forced=command.split(' searchmoves ')[1];
  const move=forced||['e2e4','e7e5','g1f3'][history.length];
  if(!move)process.exit(48);
  console.log('info depth 4 score cp '+(forced?'-25':'20')+' nodes 1000 pv '+move);
  console.log('bestmove '+move);
 }
});`;
  await writeFile(executable,source,{mode:0o700});
  return executable;
}
const moves=['e2e4','c7c5','g1f3'];
const pgn='1. e4 c5 2. Nf3 1-0';

test('one request-local process, full roots, reset before each search, fresh slot only after close',posix,async t=>{
  const enginePath=await fixture(t);
  const out=await analyzePlayedPageBatch({moves,fromPly:1,throughPly:3,nodes:1000,enginePath});
  assert.equal(out.stopError,null);assert.equal(out.resources.processes,1);assert.equal(out.resources.searches,4);
  assert.deepEqual(out.comparisons.map(r=>[r.ply,r.played,r.best.bestMove,r.forced.bestMove]),[
    [1,'e2e4','e2e4','e2e4'],[2,'c7c5','e7e5','c7c5'],[3,'g1f3','g1f3','g1f3']]);
  assert.equal(out.comparisons[0].best.engine.freshProcess,true);
  assert.equal(out.comparisons[1].best.engine.freshProcess,false);
  assert.equal(out.comparisons[1].forced.engine.resetBeforeSearch,'ucinewgame/isready');
  const entries=(await readFile(enginePath+'.log','utf8')).trim().split('\n');
  const pids=new Set(entries.map(x=>Number(x.split(' ')[0])));assert.equal(pids.size,1);
  assert.equal(entries.filter(x=>x.endsWith(' ucinewgame')).length,3);
  assert.equal(entries.filter(x=>x.endsWith(' isready')).length,4);
  assert.ok(entries.some(x=>x.endsWith('go nodes 1000 searchmoves c7c5')));
  assert.ok(entries.some(x=>x.endsWith(' moves e2e4 c7c5')));
  assert.equal(entries.at(-1).endsWith(' quit'),true);
  assert.throws(()=>process.kill([...pids][0],0),{code:'ESRCH'});
});
test('deadline kills partially active engine and returns only the contiguous verified comparison prefix',posix,async t=>{
  const enginePath=await fixture(t,{hangOn:3});
  // Second move has a completed best-search but its forced comparison times
  // out. That is not a completed row and must be retried at ply 2.
  const out=await reviewCompletedGamePage({pgn,permitted:true,pageSize:3},{enginePath,nodes:1000,timeoutMs:1200});
  assert.equal(out.stopReason,'timeout');assert.equal(out.pageComplete,false);assert.equal(out.nextPly,2);
  assert.deepEqual(out.moveEvidence.map(m=>m.ply),[1]);assert.deepEqual(out.positions.map(m=>m.ply),[0,1]);
  const log=await readFile(enginePath+'.log','utf8');assert.match(log,/searchmoves c7c5/);
  assert.throws(()=>process.kill(Number(log.split(' ')[0]),0),{code:'ESRCH'});
});
test('caller cancellation never returns a partial game response and a different engine call can acquire the slot',posix,async t=>{
  const enginePath=await fixture(t,{hangOn:2}),controller=new AbortController();
  const pending=reviewCompletedGamePage({pgn,permitted:true,pageSize:3},{enginePath,nodes:1000,timeoutMs:8000,signal:controller.signal});
  const rejected=assert.rejects(pending,{code:'cancelled'});
  for(let i=0;i<100;i++){
    try{if((await readFile(enginePath+'.go','utf8'))==='2')break;}catch(e){if(e.code!=='ENOENT')throw e;}
    await delay(20);
  }
  assert.equal(await readFile(enginePath+'.go','utf8'),'2');controller.abort();await rejected;
  const log=await readFile(enginePath+'.log','utf8');assert.throws(()=>process.kill(Number(log.split(' ')[0]),0),{code:'ESRCH'});
  const nextPath=await fixture(t);const again=await analyzePlayed({played:'e2e4',enginePath:nextPath,nodes:1000});
  assert.equal(again.best.bestMove,'e2e4');
});
const real=process.env.OPENCHESS_TEST_STOCKFISH;
test('native Stockfish reset sequence matches separate-process baseline on a small completed fixture',{skip:!real},async()=>{
  const moves=['e2e4','c7c5','g1f3'];const nodes=12000;
  const sequence=await analyzePlayedPageBatch({moves,throughPly:moves.length,enginePath:real,nodes,timeoutMs:30000});
  assert.equal(sequence.stopError,null);assert.equal(sequence.comparisons.length,moves.length);
  for(const row of sequence.comparisons){
    const fresh=await analyzePlayed({moves:moves.slice(0,row.ply-1),played:row.played,enginePath:real,nodes});
    assert.equal(row.best.bestMove,fresh.best.bestMove);
    assert.deepEqual(row.best.bestMoveEvidence.score,fresh.best.bestMoveEvidence.score);
    assert.deepEqual(row.forced.bestMoveEvidence.score,fresh.forced.bestMoveEvidence.score);
  }
});

test('sparse same-game sampling validates order and omits unrequested moves without claiming coverage',posix,async t=>{
  const enginePath=await fixture(t);
  const out=await analyzeSelectedMovesBatch({moves,selectedPlies:[1,3],nodes:1000,enginePath});
  assert.equal(out.stopError,null);
  assert.deepEqual(out.comparisons.map(r=>r.ply),[1,3]);
  assert.equal(out.resources.searches,2);
  const log=await readFile(enginePath+'.log','utf8');
  assert.ok(log.includes('moves e2e4 c7c5'));
  assert.ok(!log.includes('searchmoves c7c5'));
  for(const selectedPlies of [[],[0],[4],[1,1],[3,1],[1,2,3,4,5,6,7,8,9]])
    await assert.rejects(analyzeSelectedMovesBatch({moves,selectedPlies,enginePath:'/not-launched',nodes:1000}),/selectedPlies|ascending game plies/);
});

test('late selected root sends original full history and PV receipts stop at historical automatic repetition',posix,async t=>{
  const dir=await mkdtemp(join(tmpdir(),'openchess-sequence-history-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const enginePath=join(dir,'scripted-engine');
  const cycle=['g1f3','g8f6','f3g1','f6g8'],prefix=Array(3).fill(cycle).flat(),moves=[...prefix,...cycle];
  await writeFile(enginePath,`#!${process.execPath}
const fs=require('node:fs'),rl=require('node:readline').createInterface({input:process.stdin});
rl.on('line',s=>{
  if(s==='uci')console.log('id name Scripted Fixture (not Stockfish)\\noption name Threads type spin default 1 min 1 max 8\\noption name Hash type spin default 16 min 1 max 1024\\noption name MultiPV type spin default 1 min 1 max 5\\noption name UCI_ShowWDL type check default false\\nuciok');
  if(s==='isready')console.log('readyok');
  if(s.startsWith('position '))fs.writeFileSync(__filename+'.position',s);
  if(s.startsWith('go ')){
    for(const d of [5,6])console.log('info depth '+d+' score cp 0 wdl 0 1000 0 nodes 1000 pv g1f3 g8f6 f3g1 f6g8 g1f3');
    console.log('bestmove g1f3');
  }
  if(s==='quit')rl.close();
});`,{mode:0o700});
  const r=await analyzeSelectedMovesBatch({moves,selectedPlies:[13],nodes:1000,enginePath,retainExactEvidence:true});
  assert.equal(r.stopError,null);assert.equal(r.comparisons.length,1);
  assert.match(await readFile(enginePath+'.position','utf8'),new RegExp(' moves '+prefix.join(' ')+'$'));
  const best=r.comparisons[0].best;
  for(const line of [...best.lines,best.bestMoveEvidence,...best.bestMoveExactFrames]){
    assert.deepEqual(line.pv,cycle);assert.deepEqual(line.san,['Nf3','Nf6','Ng1','Ng8']);
    assert.equal(line.truncatedAtAutomaticTermination,'fivefold-repetition');assert.equal(line.omittedPlies,1);
  }
  // A requested early root never lets an unchecked invalid suffix through.
  await assert.rejects(analyzeSelectedMovesBatch({moves:[...moves,'a2a3'],selectedPlies:[1],nodes:1000,enginePath:'/not-launched'}),/automatic termination: fivefold-repetition/);
});

test('native late-page and sparse roots retain legal castling and en-passant played candidates',{skip:!real},async()=>{
  const castle=['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','e1g1'];
  const ep=['e2e4','a7a6','e4e5','d7d5','e5d6'];
  for(const [moves,san] of [[castle,'O-O'],[ep,'exd6']]){
    const result=await analyzeSelectedMovesBatch({moves,selectedPlies:[1,moves.length],nodes:1000,enginePath:real,timeoutMs:30000,retainExactEvidence:true});
    assert.equal(result.stopError,null);assert.equal(result.comparisons.length,2);
    const row=result.comparisons.at(-1);assert.equal(row.playedSan,san);assert.equal(row.forced.bestMove,moves.at(-1));
    assert.equal(row.forced.bestMoveEvidence.san[0],san);
  }
});
