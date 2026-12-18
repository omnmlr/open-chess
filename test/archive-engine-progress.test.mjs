import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCareerArchive} from '../src/career-archive.mjs';
import {normalizeCareerEntries} from '../src/career-history.mjs';
import {analyzeCareerGames} from '../src/career-engine.mjs';
import {makeArchiveEnginePage} from '../src/archive-engine-progress.mjs';

const games=Array.from({length:5},(_,i)=>`[Event "Synthetic test"]\n[Date "2026.01.0${i+1}"]\n[White "Learner"]\n[Black "Opponent${i}"]\n[Result "1-0"]\n[TimeControl "600+0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0\n`).join('\n');

test('actual engine pages persist, resume after reopen, reject stale cursors and erase with archive',{skip:!process.env.OPENCHESS_TEST_STOCKFISH},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-engine-ledger-')),path=join(dir,'q.sqlite');let archive;
  try{
    archive=createCareerArchive({path});const {jobToken}=archive.startLocal({player:'Learner',permitted:true});
    archive.appendPgn(jobToken,games);archive.finishLocal(jobToken);
    const filters={timeClasses:['rapid']},initial=archive.engineProgress(jobToken,filters);
    assert.equal(initial.selectedGames,5);assert.equal(initial.measuredGames,0);assert.equal(initial.nextCursor,null);
    const empty=archive.engineProgress(jobToken,{timeClasses:['blitz']});assert.equal(empty.selectedGames,0);assert.equal(empty.finishedPageScan,true);assert.match(empty.summary,/No eligible/);
    const first=archive.page(jobToken,{filters,limit:4}),normalized=normalizeCareerEntries(first.entries).games;
    const result=await analyzeCareerGames({games:normalized,player:first.player,enginePath:process.env.OPENCHESS_TEST_STOCKFISH,nodes:4000,maxGames:4,maxMoves:12,perGameMoves:3,timeoutMs:15000});
    assert.ok(result.measuredMoves>=8);const measured=makeArchiveEnginePage({games:normalized,player:first.player,receipt:result,nextCursor:first.nextCursor});
    const advanced=archive.recordEnginePage(jobToken,{filters,page:measured});assert.equal(advanced.measuredGames,4);assert.equal(advanced.completedPages,1);
    assert.deepEqual(advanced.nextCursor,first.nextCursor);assert.throws(()=>archive.recordEnginePage(jobToken,{filters,page:measured}),/checkpoint/);
    assert.throws(()=>makeArchiveEnginePage({games:normalized,player:first.player,receipt:{...result}}),/actual current/);
    await archive.close();archive=createCareerArchive({path});
    const restored=archive.engineProgress(jobToken,filters);assert.equal(restored.measuredGames,4);assert.deepEqual(restored.nextCursor,first.nextCursor);
    const last=archive.page(jobToken,{filters,limit:4,cursor:restored.nextCursor}),remaining=normalizeCareerEntries(last.entries).games;
    const lastReceipt=await analyzeCareerGames({games:remaining,player:last.player,enginePath:process.env.OPENCHESS_TEST_STOCKFISH,nodes:4000,maxGames:4,maxMoves:12,perGameMoves:3,timeoutMs:15000});
    const done=archive.recordEnginePage(jobToken,{filters,page:makeArchiveEnginePage({games:remaining,player:last.player,receipt:lastReceipt,cursor:restored.nextCursor,nextCursor:last.nextCursor})});
    assert.equal(done.measuredGames,5);assert.equal(done.completedPages,2);assert.equal(done.finishedPageScan,true);
    assert.equal(done.groups.reduce((n,g)=>n+g.moves,0),10);assert.match(done.limitation,/not exhaustive/);
    archive.delete(jobToken);assert.throws(()=>archive.engineProgress(jobToken,filters),/unavailable/);
  }finally{await archive?.close();rmSync(dir,{recursive:true,force:true});}
});
