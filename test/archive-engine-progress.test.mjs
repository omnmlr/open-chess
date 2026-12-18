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

test('focused engine scans honor pre-move clock bands, progress across empty pages, and resume independently',{skip:!process.env.OPENCHESS_TEST_STOCKFISH},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-engine-focus-')),path=join(dir,'q.sqlite');let archive;
  try{
    archive=createCareerArchive({path});const {jobToken}=archive.startLocal({player:'Learner',permitted:true});
    const fixture=(i,b)=>`[Event "Controlled synthetic fixture"]\n[Date "2026.01.0${i}"]\n[White "Learner"]\n[Black "Opponent${i}"]\n[Result "1-0"]\n[TimeControl "600+0"]\n\n1. e4 {[%clk 0:05:00]} e5 2. Nf3 {[%clk 0:${b}]} Nc6 3. Bc4 {[%clk 0:00:10]} Nf6 1-0\n`;
    archive.appendPgn(jobToken,Array.from({length:5},(_,i)=>fixture(i+1,i===0?'00:55':'01:00')).join('\n'));archive.finishLocal(jobToken);
    const filter={timeClasses:['rapid']},low={clockBand:'below',clockThresholdSeconds:60},high={clockBand:'at-or-above'},none={phase:'endgame'};
    async function sample(focus,enginePath=process.env.OPENCHESS_TEST_STOCKFISH){
      const p=archive.engineProgress(jobToken,filter,focus),page=archive.page(jobToken,{filters:filter,cursor:p.nextCursor,limit:4}),gs=normalizeCareerEntries(page.entries).games;
      const receipt=await analyzeCareerGames({games:gs,player:page.player,positionFocus:focus,nodes:4000,maxMoves:12,maxGames:4,perGameMoves:3,timeoutMs:20000,enginePath});
      const measured=makeArchiveEnginePage({games:gs,player:page.player,receipt,cursor:p.nextCursor,nextCursor:page.nextCursor});
      return {gs,receipt,measured,apply:()=>archive.recordEnginePage(jobToken,{filters:filter,positionFocus:focus,page:measured})};
    }
    // Four exact-60s games contain no <60s decision; no engine launched.
    const first=await sample(low,'not-an-engine');
    assert.equal(first.receipt.stopReason,'no-matching-positions');assert.equal(first.receipt.searches,0);assert.equal(first.receipt.measuredMoves,0);
    assert.equal(first.measured.advance,true);
    assert.throws(()=>archive.recordEnginePage(jobToken,{filters:filter,positionFocus:low,page:{...first.measured,nextCursor:null}}),/cursor/);
    assert.throws(()=>archive.recordEnginePage(jobToken,{filters:filter,positionFocus:high,page:first.measured}),/focus/);
    const partial=first.apply();assert.equal(partial.completedPages,1);assert.equal(partial.completedScannedGames,4);assert.equal(partial.matchingDecisionsSeen,0);
    assert.equal(partial.measuredGames,0);assert.equal(partial.finishedPageScan,false);assert.throws(first.apply,/checkpoint/);
    await archive.close();archive=createCareerArchive({path});
    const reopened=archive.engineProgress(jobToken,filter,{clockThresholdSeconds:60,clockBand:'below'});
    assert.deepEqual(reopened.nextCursor,partial.nextCursor);
    const last=await sample(low);assert.equal(last.receipt.eligibleDecisionPositions,1);assert.equal(last.receipt.measuredMoves,1);
    assert.equal(last.measured.rows[0].ply,5);assert.equal(last.measured.rows[0].final,false);
    const done=last.apply();assert.equal(done.completedScannedGames,5);assert.equal(done.matchingGamesSeen,1);assert.equal(done.matchingDecisionsSeen,1);assert.equal(done.sampledDecisionsInScan,1);assert.equal(done.finishedPageScan,true);
    assert.equal(done.groups[0].moves,1);
    // Existing broad observations can be read/focused, but never imply that a
    // new focused scan has traversed these games.
    let broad=archive.engineProgress(jobToken,filter);assert.equal(broad.completedPages,0);assert.equal(broad.measuredGames,1);
    const selected=await sample(high);assert.equal(selected.receipt.eligibleDecisionPositions,8);assert.equal(selected.receipt.measuredMoves,8);
    assert.ok(selected.measured.rows.every(r=>r.ply===3||r.ply===5));assert.equal(selected.apply().completedScannedGames,4);
    assert.equal(archive.engineProgress(jobToken,filter,low).groups[0].moves,1);
    const unknown=await sample({clockBand:'unknown'});assert.equal(unknown.receipt.measuredMoves,4);
    assert.ok(unknown.measured.rows.every(r=>r.ply===1));unknown.apply();
    const empty1=await sample(none,'not-an-engine');assert.equal(empty1.receipt.searches,0);assert.equal(empty1.apply().completedScannedGames,4);
    const empty2=await sample(none,'not-an-engine'),emptyDone=empty2.apply();
    assert.equal(emptyDone.finishedPageScan,true);assert.equal(emptyDone.completedScannedGames,5);assert.equal(emptyDone.measuredGames,0);assert.match(emptyDone.summary,/no matching positions/);
    // Exact full-history statistical evidence is untouched by these scans.
    assert.equal(archive.report(jobToken,filter).overall.games,5);
    assert.throws(()=>archive.engineProgress(jobToken,filter,{clockBand:'unknown',clockThresholdSeconds:60}),/threshold/);
  }finally{await archive?.close();rmSync(dir,{recursive:true,force:true});}
});
