#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {readFileSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {normalizeCareerPgns,fetchCareerHistory,CAREER_HISTORY_LIMITS} from '../src/career-history.mjs';
import {buildCareerReport} from '../src/career.mjs';
import {analyzeCareerGames} from '../src/career-engine.mjs';

const {values:opts}=parseArgs({options:{pgn:{type:'string'},player:{type:'string'},platform:{type:'string'},'per-pool':{type:'string'},'latest':{type:'string'},'since-ms':{type:'string'},'through-ms':{type:'string'},engine:{type:'boolean'},nodes:{type:'string'}},strict:true});
if(opts.pgn&&opts.platform)throw Error('Choose one explicitly local PGN or public provider. Default is synthetic.');
if(opts.latest!==undefined&&opts['per-pool']!==undefined)throw Error('Choose latest or per-pool, not both.');
if(opts.latest!==undefined&&!opts.platform)throw Error('--latest is for an explicit public provider import.');
const integer=(value,def)=>value===undefined?def:Number(value);
const date=(value)=>value===undefined?undefined:Number(value);
const synthetic=()=>Array.from({length:400},(_,i)=>{
  const control=i%2?'300+3':'600+0',d=new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10).replaceAll('-','.');
  return `[White "Synthetic Alice"]\n[Black "Synthetic opponent ${i}"]\n[UTCDate "${d}"]\n[UTCTime "12:30:00"]\n[WhiteElo "1500"]\n[BlackElo "1550"]\n[TimeControl "${control}"]\n[Opening "Ruy Lopez"]\n[ECO "C60"]\n[Result "1-0"]\n\n`+
    '1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 5.O-O Be7 6.Re1 b5 7.Bb3 d6 8.c3 O-O 9.h3 Nb8 10.d4 Nbd7 1-0';
}).join('\n\n');
const start=performance.now();let parsed,source,player;
if(opts.platform){
  if(!opts.player)throw Error('An explicit public username is required. No private authentication is used.');
  source='public-completed-api';player=opts.player;
  parsed=await fetchCareerHistory({platform:opts.platform,username:player,...(opts.latest!==undefined?{latestLimit:integer(opts.latest)}:{perPoolLimit:integer(opts['per-pool'],5)}),since:date(opts['since-ms']),through:date(opts['through-ms']),signal:AbortSignal.timeout(60_000)});
}else if(opts.pgn){
  if(!opts.player)throw Error('Provide the player name exactly as recorded in the local PGN.');
  const path=resolve(opts.pgn);if(statSync(path).size>CAREER_HISTORY_LIMITS.pgnBytes)throw Error('Split the local PGN into batches of at most 2 MiB.');
  source='caller-supplied-local-pgn';player=opts.player;parsed=normalizeCareerPgns(readFileSync(path,'utf8'));
}else{
  source='synthetic-400-games';player='Synthetic Alice';parsed=normalizeCareerPgns(synthetic());
}
const loaded=performance.now();
const engineEvidence=opts.engine?await analyzeCareerGames({games:parsed.games,player,nodes:integer(opts.nodes,6000),maxGames:4,maxMoves:24,perGameMoves:6,timeoutMs:60_000}):undefined;
const beforeReport=performance.now(),r=buildCareerReport({games:parsed.games,player,engineEvidence});
const usage=process.resourceUsage();
console.log(JSON.stringify({source,node:process.version,resources:{maxRSSKiB:usage.maxRSS,userCPUms:Math.round(usage.userCPUTime/1000),systemCPUms:Math.round(usage.systemCPUTime/1000)},input:{normalized:parsed.games.length,rejected:parsed.rejected.length,providerCoverage:parsed.coverage},
  timing:{importAndReplayMs:Math.round(loaded-start),engineMs:engineEvidence?.elapsedMs??null,reportMs:Math.round(performance.now()-beforeReport)},
  coverage:r.coverage,reportBytes:Buffer.byteLength(JSON.stringify(r)),pools:r.pools.map(p=>({source:p.source,timeClass:p.timeClass,rated:p.rated,games:p.games,
    wins:p.wins,draws:p.draws,losses:p.losses,ownMoves:p.moves,clockIntervals:p.clock.moves,estimatedThinkingSeconds:p.clock.estimatedThinkingSeconds,flaggedLosses:p.clock.flaggedLosses,
    estimatedClockTroubleGames:p.clock.timeTroubleGames,engineMoves:p.engine.moves,exactComparableMoves:p.engine.comparableMoves,medianCpLoss:p.engine.medianCpLoss,meanExpectedScoreLoss:p.engine.meanExpectedScoreLoss})),
  matchedPairs:r.rapidVsBlitz.map(x=>x.matched.pairs),drills:r.trainingDrills.length},null,2));
