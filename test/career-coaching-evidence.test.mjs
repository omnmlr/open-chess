import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {terminalFlagBand,flagSummary,longThinkContext,practicalDeterioration} from '../src/career-coaching-evidence.mjs';
import {normalizeCareerPgns,normalizeCareerEntries} from '../src/career-history.mjs';
import {analyzeCareerGames,readCareerEngineEvidence} from '../src/career-engine.mjs';
import {buildCareerReport} from '../src/career.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {makeArchiveEnginePage,attachArchiveEngineObservations} from '../src/archive-engine-progress.mjs';
import {archiveFilters,pgnCareerFilters,comparisonFilter} from '../src/career-tool-contract.mjs';
import {buildPlayerSkillProfile} from '../src/player-intelligence.mjs';

const sf=process.env.OPENCHESS_TEST_STOCKFISH??process.env.OPENCHESS_STOCKFISH??'/usr/games/stockfish';
const pgn=(i,white,black,result,moves,termination='Time forfeit')=>`[Event "Independent original fixture"]
[White "${white}"]
[Black "${black}"]
[UTCDate "2026.12.0${i}"]
[TimeControl "300+0"]
[Termination "${termination}"]
[Result "${result}"]

${moves} ${result}`;
const fixtures=[
 pgn(1,'Learner','Opponent1','0-1','1.e4 e5 2.Qh5 Nc6 3.Qxf7+ Kxf7'),
 pgn(2,'Learner','Opponent2','0-1','1.e4 e5'),
 pgn(3,'Opponent3','Learner','1-0','1.f3 e5 2.g4'),
 // Terminal side is the opponent, so there is no valid exact flag-turn
 // classification for the selected loser from the recorded board.
 pgn(4,'Learner','Opponent4','0-1','1.d4'),
];
const full=fixtures.join('\n\n');
test('terminal context counts unknown separately and never equates a prior favorable root with terminal favorability',()=>{
 assert.deepEqual([terminalFlagBand(-400,null),terminalFlagBand(30,null),terminalFlagBand(500,null),terminalFlagBand(null,-2),terminalFlagBand(null,2),terminalFlagBand(null,null)],['alreadyLosing','competitive','favorable','alreadyLosing','favorable','uncertain']);
 const {meaning,optionalDiagnostic,...counts}=flagSummary(10,{alreadyLosing:6,competitive:2,favorable:1});
 assert.equal(optionalDiagnostic.measuredGames,3);assert.equal(optionalDiagnostic.title,'Review competitive/favorable flagged endings');
 assert.equal(flagSummary(10,{alreadyLosing:9,favorable:1}).optionalDiagnostic,undefined);
 assert.deepEqual(counts,{total:10,measured:9,alreadyLosing:6,competitive:2,favorable:1,uncertain:1});
 const initial=buildCareerReport({games:normalizeCareerPgns(full).games,player:'Learner'});
 assert.equal(initial.overall.engine.terminalFlagContext.uncertain,4);
 assert.equal(initial.overall.engine.terminalFlagContext.favorable,0);
 assert.ok(!initial.trainingPlan.some(x=>x.title==='Clock discipline'));
 assert.ok(!buildPlayerSkillProfile({careerReport:initial}).recurringMistakes.some(x=>x.id==='flagged-losses'));
});
test('long thinking neither ranks a slow decision as an error nor asserts inner difficulty; recognize safe outcomes',()=>{
 const good=longThinkContext({bestCp:450,playedCp:210,cpLoss:240,legalMoves:23});
 assert.equal(good.outcome,'favorable-estimate-retained');assert.equal(good.demonstratedStrength,null);
 assert.ok(longThinkContext({bestCp:450,playedCp:410,cpLoss:40,expectedScoreLoss:.01}).demonstratedStrength);
 assert.equal(longThinkContext({bestMate:3,playedCp:400}).demonstratedStrength,null);
 assert.equal(good.assessment,'insufficient-evidence-to-judge-time-allocation');
 const bad=longThinkContext({bestCp:130,playedCp:-240,cpLoss:370});
 assert.equal(bad.outcome,'crossed-to-large-disadvantage');assert.equal(bad.demonstratedStrength,null);
 assert.equal(longThinkContext({legalMoves:1}).assessment,'insufficient-evidence-to-judge-time-allocation');
 assert.equal(longThinkContext({bestMate:1,playedMate:2}).outcome,'winning-mate-retained');
 assert.equal(longThinkContext({bestCp:-700,playedCp:-900,expectedScoreLoss:0}).demonstratedStrength,null);
 assert.equal(practicalDeterioration({bestCp:201,playedCp:199,cpLoss:2,expectedScoreLoss:0}),false);
 assert.equal(practicalDeterioration({bestCp:-199,playedCp:-200,cpLoss:1}),false);
 assert.equal(practicalDeterioration({bestCp:350,playedCp:20,cpLoss:330}),true);
 assert.equal(practicalDeterioration({bestCp:900,playedCp:300,cpLoss:600}),false);

});
test('actual pinned engine classifies terminal mover perspectives and reserves terminal slots under the page cap',{skip:!existsSync(sf)},async()=>{
 const a=createCareerArchive(),job=a.startLocal({player:'Learner',permitted:true}).jobToken;
 try{
   a.appendPgn(job,full);a.finishLocal(job);
   const page=a.page(job,{limit:4}),{games}=normalizeCareerEntries(page.entries);
   assert.equal(games.length,4);
   const r=await analyzeCareerGames({games,player:'Learner',enginePath:sf,nodes:12000,maxGames:4,maxMoves:4,perGameMoves:3,timeoutMs:30000});
   assert.equal(r.attemptedPositions,4);assert.equal(r.plannedFinalPositions,3);assert.equal(r.attemptedFinalPositions,3);
   assert.equal(r.measuredFinalPositions,3);assert.equal(r.measuredMoves,1);
   const read=readCareerEngineEvidence(r,{games,player:'Learner'});
   assert.ok([...read.values()].flat().filter(x=>x.finalPosition).every(x=>x.fen));
   const report=buildCareerReport({games,player:'Learner',engineEvidence:r});
   const {total,measured,alreadyLosing,competitive,favorable,uncertain}=report.overall.engine.terminalFlagContext;
   assert.deepEqual({total,measured,alreadyLosing,competitive,favorable,uncertain},{total:4,measured:3,alreadyLosing:1,competitive:1,favorable:1,uncertain:1});
   const durable=makeArchiveEnginePage({games,player:'Learner',receipt:r,nextCursor:page.nextCursor});
   assert.equal(durable.advance,true);
   const progress=a.recordEnginePage(job,{page:durable});
   assert.equal(progress.finishedPageScan,true);
   const hydrated=attachArchiveEngineObservations(a.report(job),progress);
   const c=hydrated.overall.engine.terminalFlagContext;
   assert.equal(c.alreadyLosing,1);assert.equal(c.favorable,1);assert.equal(c.uncertain,1);assert.equal(c.optionalDiagnostic.measuredGames,2);
   assert.ok(buildPlayerSkillProfile({careerReport:hydrated}).optionalDiagnostics.some(x=>x.measuredGames===2));
   const investigated=a.investigate(job,{focus:'clock'});
   assert.equal(investigated.overall.terminalFlagContext.alreadyLosing,1);
   assert.equal(investigated.overall.terminalFlagContext.favorable,1);
   assert.ok(investigated.overall.terminalFlagContext.examples.every(e=>e.positionFen&&e.linkScope.includes('whole-game')));
   assert.ok(!investigated.practiceSuggestions.some(s=>s.id==='clock-discipline'));
 }finally{await a.close();}
});

test('literal flag-loss archive filter pages newest five losses despite interleaved wins, excludes them from ordinary local PGN/compare filters',async()=>{
 const flags=fixtures.concat([pgn(5,'Learner','Opponent5','0-1','1.c4 e5')]);
 const games=flags.concat([
   pgn(6,'Learner','WinOnTime','1-0','1.Nf3 d5'),pgn(7,'Learner','NormalLoss','0-1','1.g3 d5','Normal'),
   pgn(8,'Learner','Draw','1/2-1/2','1.b3 e5','Normal')]);
 const a=createCareerArchive(),token=a.startLocal({player:'Learner',permitted:true}).jobToken;
 try{
  a.appendPgn(token,games.join('\n\n'));a.finishLocal(token);
  assert.ok(archiveFilters.safeParse({timeForfeitLoss:true}).success);
  assert.ok(!archiveFilters.safeParse({timeForfeitLoss:false}).success);
  assert.ok(!archiveFilters.safeParse({timeForfeitLoss:'true'}).success);
  assert.ok(!pgnCareerFilters.safeParse({timeForfeitLoss:true}).success);
  assert.ok(!comparisonFilter.safeParse({timeForfeitLoss:true}).success);
  const filters={timeForfeitLoss:true},report=a.report(token,filters);
  assert.equal(report.overall.games,5);assert.equal(report.overall.losses,5);assert.equal(report.overall.clock.flaggedLosses,5);
  assert.equal(a.report(token).overall.games,8);
  assert.equal(a.investigate(token,{filters,focus:'clock'}).overall.explicitTimeForfeitLosses,5);
  assert.ok(!a.investigate(token,{filters,focus:'clock'}).practiceSuggestions.some(x=>x.id==='clock-discipline'));
  const page=a.page(token,{filters,limit:4}),second=a.page(token,{filters,limit:4,cursor:page.nextCursor});
  assert.equal(page.entries.length,4);assert.equal(second.entries.length,1);assert.equal(second.nextCursor,null);
  assert.deepEqual(page.entries.map(x=>new Date(x.playedAt).getUTCDate()),[5,4,3,2]);
  assert.equal(a.engineProgress(token,filters).selectedGames,5);
  assert.equal(a.engineProgress(token).selectedGames,8);
  assert.throws(()=>a.report(token,{timeForfeitLoss:false}),/literal true/);
 }finally{await a.close();}
});

test('filtered flag-loss engine cursor advances two pages, preserves wider scan checkpoint and exact denominator',{skip:!existsSync(sf)},async()=>{
 const games=fixtures.concat([
   pgn(5,'Learner','Opponent5','0-1','1.c4 e5'),
   pgn(6,'Learner','WinOnTime','1-0','1.Nf3 d5'),
   pgn(7,'Learner','NormalLoss','0-1','1.g3 d5','Normal')]);
 const a=createCareerArchive(),token=a.startLocal({player:'Learner',permitted:true}).jobToken;
 try{
   a.appendPgn(token,games.join('\n\n'));a.finishLocal(token);
   const filters={timeForfeitLoss:true};
   for(let i=0;i<2;i++){
     const before=a.engineProgress(token,filters);
     const page=a.page(token,{filters,limit:4,cursor:before.nextCursor}),{games:cohort}=normalizeCareerEntries(page.entries);
     const r=await analyzeCareerGames({games:cohort,player:'Learner',enginePath:sf,nodes:12000,maxGames:4,maxMoves:12,perGameMoves:3,timeoutMs:30000});
     assert.ok(r.attemptedPositions<=12);
     const ledger=makeArchiveEnginePage({games:cohort,player:'Learner',receipt:r,cursor:before.nextCursor,nextCursor:page.nextCursor});
     assert.equal(ledger.advance,true);
     const after=a.recordEnginePage(token,{filters,page:ledger});assert.equal(after.completedScannedGames,i===0?4:5);
   }
   const filtered=a.engineProgress(token,filters),all=a.engineProgress(token);
   assert.equal(filtered.finishedPageScan,true);assert.equal(filtered.selectedGames,5);assert.equal(filtered.completedPages,2);
   assert.equal(all.selectedGames,7);assert.equal(all.completedPages,0);assert.equal(all.finishedPageScan,false);
   const measured=a.investigate(token,{filters,focus:'clock'}).overall.terminalFlagContext;
   assert.equal(measured.total,5);assert.equal(measured.measured+measured.uncertain,5);assert.ok(measured.measured>=3);
 }finally{await a.close();}
});
