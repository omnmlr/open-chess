import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,chmodSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {normalizeCareerEntries,careerGameKey} from '../src/career-history.mjs';
import {analyzeCareerGames} from '../src/career-engine.mjs';
import {makeArchiveEnginePage,attachArchiveEngineObservations} from '../src/archive-engine-progress.mjs';
import {Chess} from 'chess.js';
import {buildPlayerSkillProfile,compareCareerReports} from '../src/player-intelligence.mjs';

const BASE=Date.UTC(2026,0,1);
function pgn(i,opts={}){
  const {color='white',result='1-0',tc='300+0',opening='Italian Game',date='2026.01.01',clockA='0:04:50',clockB='0:01:00',clockC='0:00:50',termination='Normal',moves}=opts;
  return `[Event "Controlled fixture"]
[White "${color==='white'?'Learner':'Opponent'+i}"]
[Black "${color==='white'?'Opponent'+i:'Learner'}"]
[Date "${date}"]
[Round "${i}"]
[WhiteElo "1500"]
[BlackElo "1600"]
[Result "${result}"]
[TimeControl "${tc}"]
[Opening "${opening}"]
[Termination "${termination}"]

${moves??`1. e4 { [%clk ${clockA}] } e5 { [%clk ${clockA}] } 2. Nf3 { [%clk ${clockB}] } Nc6 { [%clk ${clockB}] } 3. Bc4 { [%clk ${clockC}] } Nf6 { [%clk ${clockC}] }`} ${result}
`;
}
const stockfish=process.env.OPENCHESS_TEST_STOCKFISH??process.env.OPENCHESS_STOCKFISH??'/usr/games/stockfish';
function localDir(t,label){const dir=mkdtempSync(join(tmpdir(),label));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;}

test('targeted career evidence is exact, group-paginated, phase-scoped and strict about clock threshold',async()=>{
  const a=createCareerArchive(),token=a.startLocal({player:'Learner',permitted:true}).jobToken;
  try{
    const games=[pgn(1),pgn(2,{result:'0-1',clockB:'0:00:59',termination:'Time forfeit'}),pgn(3,{result:'1/2-1/2',opening:'Scotch Game',clockB:'0:00:59'}),
      pgn(4,{color:'black',result:'1-0',opening:'Scotch Game',clockB:'0:00:59'}),pgn(5,{tc:'600+0',date:'2026.02.01',clockB:'0:00:59'}),pgn(6,{tc:'600+0',date:'2026.02.01',moves:'1.e4 e5 2.Nf3 Nc6'})].join('\n');
    a.appendPgn(token,games);
    const partial=a.investigate(token,{focus:'clock',limit:1});
    assert.equal(partial.archiveCoverage.complete,false);
    assert.match(partial.archiveCoverage.summary,/6 completed games committed/);
    assert.equal(partial.overall.games,6);assert.equal(partial.overall.wins,3);assert.equal(partial.overall.draws,1);assert.equal(partial.overall.losses,2);
    assert.equal(partial.overall.clock.observedRemainingMoves,10);assert.equal(partial.overall.clock.belowThresholdMoves,4);
    assert.equal(partial.overall.clock.notBelowThresholdMoves,6);assert.equal(partial.overall.explicitTimeForfeitLosses,1);
    assert.equal(partial.groupPage.returnedGroups,1);assert.equal(partial.groupPage.totalGroups,2);assert.equal(partial.groupPage.nextOffset,1);
    const second=a.investigate(token,{focus:'clock',limit:1,offset:1});
    assert.equal(second.overall.games,6);assert.notEqual(second.groupPage.groups[0].groupId,partial.groupPage.groups[0].groupId);assert.equal(second.groupPage.hasMore,false);
    // Exactly 60 seconds is not less than one minute. No clock means unknown.
    const strict=a.investigate(token,{clockThresholdSeconds:59,filters:{timeClasses:['blitz']}});
    assert.equal(strict.overall.games,4);assert.equal(strict.overall.clock.belowThresholdMoves,0);assert.equal(strict.overall.clock.observedRemainingMoves,8);
    const phase=a.investigate(token,{focus:'endgame'});assert.equal(phase.phase,'endgame');assert.equal(phase.overall.games,6);assert.equal(phase.overall.clock.observedRemainingMoves,0);assert.equal(phase.overall.clock.totalOwnMoves,null);
    const openings=a.investigate(token,{focus:'openings',sort:'low-score',minimumGames:2});
    assert.equal(openings.groupPage.totalGroups,4);assert.equal(openings.groupPage.groupsMeetingMinimum,2);assert.equal(openings.groupPage.gamesBelowMinimum,2);
    assert.equal(openings.groupPage.groups[0].results.games,2);
    for(const g of openings.groupPage.groups){assert.equal(g.color,'white');assert.equal(g.opponentRelativeReference,undefined);}
    assert.throws(()=>a.investigate(token,{groupBy:'opening_key; DROP TABLE career_archive_games'}));
    assert.throws(()=>a.investigate(token,{clockThresholdSeconds:0}));
    assert.throws(()=>a.investigate(token,{filters:{from:BASE+1,through:BASE}}));
    a.finishLocal(token);
    const progress=a.investigate(token,{focus:'progress'});assert.equal(progress.archiveCoverage.complete,true);assert.equal(progress.groupPage.groups[0].bucket,'2026-02');
    assert.equal(progress.engine.measuredGames,0);assert.equal(progress.engine.profiles.length,0);
    assert.ok(progress.practiceSuggestions.some(x=>x.id==='measure-first'));
    assert.ok(!JSON.stringify(progress).includes('[White'));
    assert.throws(()=>a.investigate('x'.repeat(43),{}),/unavailable/);
  }finally{await a.close();}
});

test('provider-rated opponent reference and unknown ratings are separated from anonymous PGN',async()=>{
  const a=createCareerArchive(),token=a.startLocal({player:'Learner',permitted:true,sourceKind:'local-store'}).jobToken;
  try{
    const entries=[
      {source:'lichess',sourceId:'aaaa0000',playedAt:BASE+1000,timeClass:'blitz',rated:true,pgn:pgn(1)},
      {source:'lichess',sourceId:'aaaa0001',playedAt:BASE+2000,timeClass:'blitz',rated:true,pgn:pgn(2,{result:'0-1'})},
      {source:'lichess',sourceId:'aaaa0002',playedAt:BASE+3000,timeClass:'rapid',rated:false,pgn:pgn(3)},
      {source:'pgn',pgn:pgn(4).replace('[WhiteElo "1500"]','')},
    ];
    const games=normalizeCareerEntries(entries).games;assert.equal(games.length,4);
    a.appendGames(token,games,{expectedCursor:0,nextCursor:4});a.finishLocal(token);
    const r=a.investigate(token,{focus:'opponents'});
    assert.equal(r.groupPage.groups.length,3);
    const rated=r.groupPage.groups.find(x=>x.pool.rated===true),casual=r.groupPage.groups.find(x=>x.pool.rated===false),unknown=r.groupPage.groups.find(x=>x.pool.source==='pgn');
    assert.equal(rated.bucket,'100-to-199-higher');assert.equal(rated.opponentRelativeReference.games,2);
    assert.equal(rated.opponentRelativeReference.observedScorePercentage,50);assert.equal(rated.opponentRelativeReference.expectedScorePercentage,36);
    assert.equal(casual.opponentRelativeReference,undefined);assert.equal(unknown.bucket,null);assert.equal(unknown.opponentRelativeReference,undefined);
  }finally{await a.close();}
});

test('complementary duplicate PGNs enrich absent metadata but never double count or resolve actual conflicts',async()=>{
  const a=createCareerArchive(),token=a.startLocal({player:'Learner',permitted:true}).jobToken;
  try{
    const full=pgn(1),sparse=full.replace(/\[WhiteElo "1500"\]\n/,'').replace(/\[%clk [^\]]+\]/g,'');
    a.appendPgn(token,sparse);assert.equal(a.investigate(token,{focus:'clock'}).overall.clock.observedRemainingMoves,0);
    a.appendPgn(token,full);
    const filled=a.investigate(token,{focus:'clock'});assert.equal(filled.overall.games,1);assert.equal(filled.overall.clock.observedRemainingMoves,2);
    assert.equal(filled.groupPage.groups[0].recordedPreGameRating.mean,1500);assert.equal(filled.archiveCoverage.duplicateObservations,1);
    a.appendPgn(token,sparse);assert.equal(a.investigate(token,{focus:'clock'}).overall.clock.observedRemainingMoves,2);
    a.appendPgn(token,full.replace('[WhiteElo "1500"]','[WhiteElo "1999"]'));
    const conflicted=a.investigate(token,{focus:'clock'});assert.equal(conflicted.overall.games,1);assert.equal(conflicted.archiveCoverage.pgnMetadataConflicts,1);
    assert.equal(conflicted.overall.clock.observedRemainingMoves,0);assert.ok(!conflicted.groupPage.groups[0].recordedPreGameRating);
    a.appendPgn(token,full);assert.equal(a.investigate(token,{focus:'clock'}).overall.clock.observedRemainingMoves,0);
  }finally{await a.close();}
});

test('real Stockfish career evidence survives reopening, joins pre-move clocks, abstains on missing old facts, keeps profiles separate',{skip:!existsSync(stockfish)},async t=>{
  const path=join(localDir(t,'oc-investigate-engine-'),'history.sqlite');let a=createCareerArchive({path});
  try{
    const token=a.startLocal({player:'Learner',permitted:true}).jobToken;
    // Black ignores the exact Qh4 mating opportunity, then loses.
    const missed=pgn(1,{color:'black',result:'1-0',moves:'1. f3 {[%clk 0:04:50]} e5 {[%clk 0:00:40]} 2. g4 {[%clk 0:04:48]} Nc6 {[%clk 0:00:20]}'});
    const defense=pgn(2,{result:'0-1',moves:'1. f3 {[%clk 0:04:50]} e5 {[%clk 0:04:50]} 2. g4 {[%clk 0:00:50]} Qh4#'});
    const flagged=pgn(3,{color:'black',result:'1-0',termination:'Time forfeit',moves:'1. f3 e5 2. g4'});
    a.appendPgn(token,[missed,defense,flagged].join('\n'));a.finishLocal(token);
    const initial=a.investigate(token,{focus:'mistakes'});assert.equal(initial.engine.measuredGames,0);
    async function measure(filters,nodes){const page=a.page(token,{filters,limit:4}),games=normalizeCareerEntries(page.entries).games;
      const receipt=await analyzeCareerGames({games,player:page.player,enginePath:stockfish,nodes,maxGames:4,maxMoves:12,perGameMoves:3,timeoutMs:25000});
      assert.ok(receipt.measuredMoves>=5);return a.recordEnginePage(token,{filters,page:makeArchiveEnginePage({games,player:page.player,receipt,nextCursor:page.nextCursor})});}
    const progress=await measure({},4000);
    assert.equal(progress.measuredGames,3);assert.ok(progress.groups[0].rootEvaluationPositions>0);assert.equal(progress.groups[0].enrichedPositions,6);
    const r=a.investigate(token,{focus:'clock'}),m=r.engine.profiles[0];
    assert.equal(r.engine.measuredGames,3);assert.equal(m.firstMissedMateInOne.games,1);assert.equal(m.firstMissedMateInOne.missed,1);
    assert.equal(m.flaggedFinalPositionsMeasured,1);assert.equal(m.flaggedWithFinalAdvantage,1);assert.equal(m.failedImmediateMateDefense.games,1);
    assert.equal(m.favorableEstimatedPosition.losses,1);
    const unknownBand=a.investigate(token,{focus:'mistakes',clockBand:'unknown'});
    assert.equal(unknownBand.engine.profiles[0].finalPositions,0);assert.equal(unknownBand.engine.profiles[0].flaggedFinalPositionsMeasured,null);
    assert.equal(unknownBand.decisionScope.measuredUniqueDecisions,m.clockBuckets.unknown.moves);
    assert.ok(unknownBand.engine.profiles.every(p=>p.examples.every(x=>x.remainingSeconds===null)));
    assert.equal(m.clockBuckets.below.moves,1);assert.ok(m.clockBuckets.unknown.moves>0);assert.equal(m.examples[0].kind,'missed-immediate-mate');
    assert.ok(m.conversionExamples.some(x=>x.rootEstimate.kind==='mate'&&x.rootEstimate.value>0));
    for(const example of [...m.examples,...m.conversionExamples]){
      assert.ok(new Chess(example.positionFen).moves().includes(example.played));assert.equal(example.practice.answerHidden,true);
      assert.equal(example.bestUci,undefined);assert.equal(example.solutions,undefined);
    }
    const attached=attachArchiveEngineObservations(a.report(token),progress);
    assert.equal(attached.overall.engine.meanExpectedScoreLoss,progress.groups[0].meanExpectedScoreLossPoints);
    assert.equal(attached.overall.engine.mateInOne.missed,1);
    assert.equal(attached.overall.engine.flaggedWithFinalPositionAdvantage,1);
    assert.equal(attached.overall.engine.winningPositionOutcomes.losses,1);
    assert.equal(attached.overall.engine.evidenceStatus,'measured-sample');
    assert.equal(attached.wrapped.engineHighlights.sampleOnly,true);
    assert.equal(attached.wrapped.engineHighlights.winningPositionOutcomes.losses,1);
    const profile=buildPlayerSkillProfile({careerReport:attached});
    assert.ok(profile.dimensions.find(d=>d.id==='tactical-awareness').gameObservations.some(o=>o.value===0&&o.sampleSize===1));
    assert.ok(profile.dimensions.find(d=>d.id==='advantage-conversion').gameObservations.length);
    assert.ok(profile.isolatedExamples.some(x=>x.id==='missed-mate-in-one'&&x.count===1&&x.denominator===1));
    assert.ok(!profile.recurringMistakes.some(x=>x.id==='missed-mate-in-one'));
    assert.ok(attached.trainingPlan.some(x=>x.title==='Immediate mating patterns'));
    const matched=compareCareerReports({leftReport:attached,rightReport:attached});
    assert.equal(matched.engineScope.compatibleSearchProfiles,true);
    assert.equal(matched.metrics.find(x=>x.id==='mate-in-one').delta,0);
    // Test comparison suppression with a separate same archive scope whose
    // measured budget differs (migrated rows remain a genuine older budget).

    await a.close();
    // Simulate pre-upgrade ledger shape on the test database only.
    const old=new DatabaseSync(path);
    for(const col of ['scanned_games','matching_games','matching_decisions','sampled_decisions'])old.exec('ALTER TABLE career_archive_engine_checkpoints DROP COLUMN '+col);
    for(const col of ['evidence_version','best_cp','best_mate','best_expected','played_cp','played_mate','played_expected','best_uci','motifs_json','immediate_defense_failure'])old.exec('ALTER TABLE career_archive_engine_positions DROP COLUMN '+col);
    old.close();chmodSync(path,0o600);
    a=createCareerArchive({path});
    const legacy=a.investigate(token,{focus:'mistakes'}),oldEvidence=legacy.engine.profiles[0];
    const legacyProgress=a.engineProgress(token);
    assert.equal(legacyProgress.finishedPageScan,true);assert.equal(legacyProgress.completedPages,1);
    assert.equal(legacyProgress.completedScannedGames,null);assert.equal(legacyProgress.matchingDecisionsSeen,null);
    const stale=attachArchiveEngineObservations(a.report(token),{...legacyProgress,archiveSnapshot:legacyProgress.archiveSnapshot+1});
    assert.equal(stale.engineProgress.attachmentStatus,'archive-incomplete-or-changed');assert.equal(stale.overall.engine.games,0);

    assert.equal(legacy.engine.measuredGames,3);assert.equal(oldEvidence.rootEvaluationMoves,0);assert.equal(oldEvidence.flaggedFinalPositionsMeasured,0);
    assert.equal(oldEvidence.firstMissedMateInOne.missed,1);assert.equal(oldEvidence.favorableEstimatedPosition.games,0);
    await measure({timeClasses:['blitz']},8000);
    const mixed=a.investigate(token,{focus:'mistakes'});assert.equal(mixed.engine.profileCount,2);
    assert.equal(mixed.engine.measuredGames,3);assert.equal(mixed.engine.profiles[0].moves+mixed.engine.profiles[1].moves,10);
    assert.ok(mixed.engine.profiles.find(x=>x.requestedNodesPerSearch===8000).rootEvaluationMoves>0);
    const afterMixed=attachArchiveEngineObservations(a.report(token),a.engineProgress(token));
    assert.equal(afterMixed.overall.engine.games,3);
    assert.equal(afterMixed.overall.engine.moves,5); // counted once per decision, across budgets
    assert.equal(afterMixed.overall.engine.comparableMoves,null); // unlike profiles are not averaged
    assert.equal(afterMixed.overall.engine.evidenceStatus,'mixed-engine-profiles');
    assert.equal(afterMixed.engineProgress.observations,null);

    await a.close();a=createCareerArchive({path});
    assert.equal(a.investigate(token).engine.profileCount,2);a.delete(token);assert.throws(()=>a.investigate(token),/unavailable/);
  }finally{await a?.close();}
});

test('private history helper rejects invalid scope, returns compact evidence and requires exact archive capability',async t=>{
  const a=createCareerArchive(),token=a.startLocal({player:'Learner',permitted:true}).jobToken;a.appendPgn(token,pgn(1));a.finishLocal(token);
  const game=normalizeCareerEntries(a.page(token).entries).games[0];
  // Synthetic trusted-ledger fixture only; verify no engine details or FEN
  // escape when the operator disables archive engine evidence.
  a.recordEnginePage(token,{page:{cursor:null,nextCursor:null,advance:false,engine:'fixture-only',nodes:4000,
    rows:[{key:careerGameKey(game),ply:1,phase:'opening',final:false,cpLoss:200,expectedLoss:.2,mateOpportunity:false,mateHandled:false,evidenceVersion:2,bestCp:200,playedCp:0}]}});
  assert.equal(a.investigate(token).engine.measuredGames,1);

  const server=createPublicHistoryServer({careerArchive:a,fetchCareerHistory:async()=>({games:[]}),buildCareerReport:()=>({})});
  try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});}
  catch(e){await a.close();if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback unavailable.');return;}throw e;}
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const ask=body=>fetch('http://127.0.0.1:'+server.address().port+'/career/archive/investigate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const good=await ask({jobToken:token,focus:'clock'});assert.equal(good.status,200);const value=await good.json();assert.equal(value.overall.games,1);
  assert.equal(value.kind,'career-investigation');assert.equal(value.engine.available,false);assert.equal(value.engine.measuredGames,null);assert.ok(!JSON.stringify(value).includes(token));assert.ok(!JSON.stringify(value).includes('[White'));assert.ok(!JSON.stringify(value).includes('positionFen'));
  assert.equal((await ask({jobToken:'x'.repeat(43)})).status,404);
  assert.equal((await ask({jobToken:token,focus:'engine',sql:'SELECT *'})).status,400);
  assert.equal((await ask({jobToken:token,pgn:pgn(2)})).status,400);
});

test('local CLI exposes actual evidence-only investigation, not a presentation or provider-call command',t=>{
  const env={...process.env,OPENCHESS_DB:join(localDir(t,'oc-investigation-cli-'),'player.sqlite')},entry=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
  const run=(tool,args)=>{const r=spawnSync(process.execPath,[entry,tool,'-'],{env,input:JSON.stringify(args),encoding:'utf8',timeout:20000});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  const token=run('start_pgn_career_archive',{player:'Learner',permitted:true}).jobToken;
  run('append_pgn_career_archive',{jobToken:token,pgn:pgn(1),permitted:true});
  const r=run('investigate_full_chess_history',{jobToken:token,focus:'clock'});
  const above=run('investigate_full_chess_history',{jobToken:token,focus:'mistakes',clockBand:'at-or-above'});assert.equal(above.decisionScope.matchingArchiveDecisions,2);assert.equal(above.decisionScope.measuredUniqueDecisions,0);
  assert.equal(r.kind,'career-investigation');assert.equal(r.overall.games,1);assert.equal(r.archiveCoverage.complete,false);
  run('finish_pgn_career_archive',{jobToken:token});assert.equal(run('investigate_full_chess_history',{jobToken:token,focus:'clock'}).archiveCoverage.complete,true);
  // No matching endgame positions should complete the scan without launching
  // an engine, even in this separate real CLI process.
  const positionFocus={phase:'endgame'},progress=run('get_full_history_engine_progress',{jobToken:token,positionFocus});
  assert.equal(progress.completedPages,0);assert.equal(progress.finishedPageScan,false);
  const scanned=run('analyze_full_history_positions',{jobToken:token,positionFocus});
  assert.equal(scanned.engineProgress.completedScannedGames,1);assert.equal(scanned.engineProgress.matchingDecisionsSeen,0);
  assert.equal(run('get_full_history_engine_progress',{jobToken:token,positionFocus}).finishedPageScan,true);
  assert.equal(run('get_full_history_engine_progress',{jobToken:token}).completedPages,0);
});


test('wide group page with four synthetic measurement profiles stays transport-bounded without dropping results',async()=>{
  const a=createCareerArchive(),token=a.startLocal({player:'Learner',permitted:true}).jobToken;
  try{
    const entries=Array.from({length:30},(_,i)=>({source:'pgn',pgn:pgn(i,{opening:'Opening '+i+' '+('棋'.repeat(130)),result:'0-1'})}));
    a.appendPgn(token,entries.map(x=>x.pgn).join('\n'));a.finishLocal(token);
    const games=normalizeCareerEntries(entries).games;
    // Explicit fixture scores, NOT real Stockfish output. The transport-bound
    // behavior is measured over a deliberately maximal-looking response.
    for(let p=0;p<4;p++)for(let i=0;i<games.length;i+=15){
      const rows=games.slice(i,i+15).map(x=>({key:careerGameKey(x),ply:1,phase:'opening',final:false,cpLoss:200,expectedLoss:.2,mateOpportunity:false,mateHandled:false,
        evidenceVersion:2,bestCp:200,playedCp:0,bestUci:'e2e4',motifCandidates:['fork-geometry','discovered-check']}));
      a.recordEnginePage(token,{page:{cursor:null,nextCursor:null,advance:false,engine:'fixture-only-'+p+'x'.repeat(100),nodes:4000,rows}});
    }
    const r=a.investigate(token,{focus:'openings',limit:30});
    assert.equal(r.engine.measuredGames,30);assert.equal(r.engine.profiles.length,4);
    assert.equal(r.overall.games,30);assert.equal(r.groupPage.returnedGroups,30);assert.equal(r.groupPage.groups.reduce((n,g)=>n+g.results.games,0),30);
    assert.ok(Buffer.byteLength(JSON.stringify(r))<=85*1024);assert.ok(r.detailTrimmed);
    const scoped=a.investigate(token,{focus:'openings',limit:30,clockBand:'unknown',phase:'opening'});
    assert.equal(scoped.groupPage.returnedGroups,30);assert.equal(scoped.decisionScope.measuredUniqueDecisions,30);assert.equal(scoped.decisionScope.matchingArchiveDecisions,30);
    assert.ok(Buffer.byteLength(JSON.stringify(scoped))<=85*1024,Buffer.byteLength(JSON.stringify(scoped))+' bytes');assert.ok(scoped.engine.profiles.every(p=>Object.keys(p.clockBuckets).join()==='unknown'));
    const narrow=a.investigate(token,{focus:'openings',limit:4});
    assert.equal(narrow.groupPage.returnedGroups,4);assert.ok(narrow.engine.profiles.every(x=>x.visibleGroups.length===4));
  }finally{await a.close();}
});

test('full-history player comparisons reuse genuine matching samples without subtracting unlike search profiles',{skip:!existsSync(stockfish)},async()=>{
  const a=createCareerArchive(),token=a.startLocal({player:'Learner',permitted:true}).jobToken;
  try{
    a.appendPgn(token,[pgn(11),pgn(12),pgn(13,{color:'black'}),pgn(14,{color:'black'})].join('\n'));a.finishLocal(token);
    async function measured(color,nodes){
      const filters={color},page=a.page(token,{filters,limit:4}),games=normalizeCareerEntries(page.entries).games;
      const receipt=await analyzeCareerGames({games,player:page.player,enginePath:stockfish,nodes,maxGames:4,maxMoves:12,perGameMoves:3,timeoutMs:20000});
      assert.equal(receipt.measuredMoves,6);
      const progress=a.recordEnginePage(token,{filters,page:makeArchiveEnginePage({games,player:page.player,receipt,nextCursor:page.nextCursor})});
      return attachArchiveEngineObservations(a.report(token,filters),progress);
    }
    const left=await measured('white',4000),right=await measured('black',8000);
    assert.ok(left.overall.engine.comparableMoves>=1);assert.ok(right.overall.engine.comparableMoves>=1);
    const both=compareCareerReports({leftReport:left,rightReport:right,phase:'opening'});
    assert.equal(both.engineScope.compatibleSearchProfiles,false);
    const metric=both.metrics.find(x=>x.id==='engine-loss');
    assert.ok(Number.isFinite(metric.left)&&Number.isFinite(metric.right));assert.equal(metric.delta,null);assert.match(metric.meaning,/profiles differ/);
    assert.equal(both.engineScope.leftProfiles[0].nodes,4000);assert.equal(both.engineScope.rightProfiles[0].nodes,8000);
    // Non-engine statistical facts remain directly comparable.
    assert.ok(Number.isFinite(both.metrics.find(x=>x.id==='wins').delta));
    // Same recorded profile allows a descriptive phase comparison.
    const matched=compareCareerReports({leftReport:left,rightReport:left,phase:'opening'});
    assert.equal(matched.engineScope.compatibleSearchProfiles,true);assert.equal(matched.metrics.find(x=>x.id==='engine-loss').delta,0);
  }finally{await a.close();}
});
