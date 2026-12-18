#!/usr/bin/env node
/** Bounded actual provider/engine check. Only a named public completed-game
 * source; one official Lichess API request, max four returned games, no
 * authentication, no persistence, no claims about the player's ability.
 * Choose a public username explicitly. */
import assert from 'node:assert/strict';
import {fetchCareerHistory,normalizeCareerEntries} from '../src/career-history.mjs';
import {analyzeCareerGames} from '../src/career-engine.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {makeArchiveEnginePage} from '../src/archive-engine-progress.mjs';
const username=process.argv[2],enginePath=process.env.OPENCHESS_TEST_STOCKFISH??process.env.OPENCHESS_STOCKFISH;
if(!/^[A-Za-z0-9_-]{1,32}$/.test(username??'')||!enginePath)throw Error('Provide a public Lichess username argument and OPENCHESS_TEST_STOCKFISH path.');
const archive=createCareerArchive();let token,requests=0;
try{
  const data=await fetchCareerHistory({platform:'lichess',username,latestLimit:4,fetchImpl:(...args)=>{
    if(++requests>1)throw Error('One public source request maximum for this qualification.');
    return fetch(...args);
  }});
  assert.ok(data.games.length,'Provider returned no eligible completed games');
  token=archive.startLocal({player:username,permitted:true,sourceKind:'local-store'}).jobToken;
  archive.appendGames(token,data.games,{expectedCursor:0,nextCursor:data.games.length});archive.finishLocal(token);
  const page=archive.page(token,{limit:4}),games=normalizeCareerEntries(page.entries).games;
  const receipt=await analyzeCareerGames({games,player:page.player,nodes:4000,maxGames:4,perGameMoves:3,maxMoves:12,timeoutMs:25000,enginePath});
  const progress=archive.recordEnginePage(token,{page:makeArchiveEnginePage({games,player:page.player,receipt,nextCursor:page.nextCursor})});
  const report=archive.investigate(token,{focus:'clock'}),p=report.engine.profiles[0],examples=p?.patternExamples??[];
  console.log(JSON.stringify({source:'Lichess official public completed games API',requests,eligible:data.games.length,requested:data.coverage.requestedTotal,completeCareer:false,
    ownMoves:report.overall.ownMoves,observedClocks:report.overall.clock.observedRemainingMoves,engine:receipt.engine,nodes:receipt.requestedNodesPerSearch,
    measuredGames:progress.measuredGames,measuredDecisions:receipt.measuredMoves,patternCoverage:p?.patterns.coverage,chains:p?.patterns.exchanges,clockBands:p?.patterns.conversionUnderClock.buckets,
    patternExamplesReturned:examples.length,examplesHavePublicSourceLink:examples.length?examples.every(x=>x.reviewEvidence.completedSourceGameUrl?.startsWith('https://lichess.org/')):null,
    limitation:'Only this bounded public sample; no generalized player diagnosis. A missing example is not link qualification.'},null,2));
}finally{if(token)archive.delete(token);await archive.close();}
