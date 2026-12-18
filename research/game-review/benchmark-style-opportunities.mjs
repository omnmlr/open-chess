// Reuses the frozen prior CC0 Lichess rating study's TRAIN split only.
// No network, raw PGN/handles in output, model fit, or active holdout reuse.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {framePgn,parseFrame} from '../../src/history.mjs';
import {createCareerArchive,careerRecordPgn} from '../../src/career-archive.mjs';
import {inspectStyleGame,summarizeStyleEvidence,STYLE_LIMITS} from '../../src/career-style-evidence.mjs';

const {values:args}=parseArgs({options:{selection:{type:'string'},'raw-dir':{type:'string'}}});
assert.ok(args.selection&&args['raw-dir'],'Supply the frozen prior selection manifest and its previously downloaded raw-prefix directory.');
const sha=x=>createHash('sha256').update(x).digest('hex');
const manifestText=await readFile(args.selection,'utf8'),manifest=JSON.parse(manifestText);
assert.equal(manifest.selectionHash,'b99724af9e67b0d5b163f8a73fbdd5bafffed4e1ee9776ceeb1da346cf5d7890','Use exactly the completed prior pilot, not the active broader study.');
const train=manifest.selection.filter(x=>x.split==='train');assert.equal(train.length,191);
const months=new Map(),sourceDigests={};
for(const month of new Set(train.map(x=>x.month))){
  const raw=await readFile(join(args['raw-dir'],`${month}.raw.pgn`));assert.ok(raw.length<=8*1024*1024);
  sourceDigests[month]=sha(raw);months.set(month,framePgn(raw.toString('utf8')));
}
const ms=x=>Math.round(x*100)/100;
const pools=['blitz','rapid'],chosen=pools.flatMap(pool=>train.filter(x=>x.pool===pool).sort((a,b)=>a.key.localeCompare(b.key)).slice(0,24));
assert.equal(chosen.length,48);
const started=performance.now(),samples=[],games=[];
for(const row of chosen){
  const game=parseFrame(months.get(row.month)[row.sourceFrame],'lichess');
  assert.ok(game.complete);assert.equal(game.plies.length,row.plies);assert.deepEqual([Number(game.headers.WhiteElo),Number(game.headers.BlackElo)],row.ratings);
  games.push({game,key:row.key,pool:row.pool});
  for(const [color,relativeRating] of [['white',row.ratings[1]-row.ratings[0]],['black',row.ratings[0]-row.ratings[1]]]){
    samples.push(inspectStyleGame(game,{source:'lichess',timeClass:row.pool,rated:true,color,relativeRating}));
  }
}
const sampleProcessingWallMs=ms(performance.now()-started);
const phases=['opening','middle','endgame'];
const phaseTable=pools.flatMap(pool=>phases.map(phase=>{
  const reduced=samples.filter(s=>s.context.timeClass===pool).map(s=>({...s,roots:s.roots.filter(r=>r.phase===phase)}));
  const x=summarizeStyleEvidence(reduced).overall;
  return {pool,phase,gameSides:x.games,sampledRoots:x.positions,metrics:Object.fromEntries(Object.entries(x.metrics).map(([metric,m])=>[metric,{
    rawChosen:m.recordedChosen,applicablePositions:m.applicablePositions,rawChosenPercentage:m.applicablePositions?ms(100*m.recordedChosen/m.applicablePositions):null,
    optionalChosen:m.optionalChosen,optionalPositions:m.optionalPositions,optionalChoicePercentage:m.optionalChoicePercentage,
    unavailablePositions:m.unavailablePositions,mandatoryPositions:m.mandatoryPositions,meanQualifyingLegalAlternativeSharePercentage:m.meanQualifyingLegalAlternativeSharePercentage
  }]))};
}));

// Actual synchronous archive-query workload with a deliberately composite,
// anonymized 24-game PGN subject, NOT one real person's career. Reuse the
// legal games, clock comments and ratings; names and irrelevant metadata are
// replaced in the local transient benchmark. Its source is honestly PGN.
const archive=createCareerArchive(),jobToken=archive.startLocal({player:'ReplaySubject',permitted:true}).jobToken;
const selected=games.filter((_,i)=>i%2===0).slice(0,STYLE_LIMITS.games);
const text=selected.map(({game},i)=>careerRecordPgn({...game,source:'pgn',headers:{White:'ReplaySubject',Black:`CompositeOpponent${i}`,Round:String(i+1),Date:game.headers.Date,UTCDate:game.headers.UTCDate,UTCTime:game.headers.UTCTime,TimeControl:game.headers.TimeControl,WhiteElo:game.headers.WhiteElo,BlackElo:game.headers.BlackElo,Result:game.result}})).join('\n');
const runs=[];
try{
  archive.appendPgn(jobToken,text);archive.finishLocal(jobToken);
  for(let trial=0;trial<4;trial++)for(const focus of trial%2?['style','overview']:['overview','style']){
    const before=process.cpuUsage(),t=performance.now(),r=archive.investigate(jobToken,{focus});
    const wallMs=ms(performance.now()-t),cpu=process.cpuUsage(before);
    assert.equal(r.overall.games,selected.length);
    runs.push({trial:trial+1,focus,wallMs,nodeCpuMs:ms((cpu.user+cpu.system)/1000),responseBytes:Buffer.byteLength(JSON.stringify(r)),selectedGames:r.overall.games,
      ...(r.styleEvidence?{coverage:r.styleEvidence.coverage}: {})});
  }
}finally{archive.close();}
const median=xs=>{const a=[...xs].sort((x,y)=>x-y),n=a.length,m=Math.floor(n/2);return ms(n%2?a[m]:(a[m-1]+a[m])/2);};
const timing=Object.fromEntries(['overview','style'].map(focus=>{const x=runs.filter(r=>r.focus===focus);return [focus,{medianWallMs:median(x.map(y=>y.wallMs)),medianNodeCpuMs:median(x.map(y=>y.nodeCpuMs)),wallRangeMs:[Math.min(...x.map(y=>y.wallMs)),Math.max(...x.map(y=>y.wallMs))]}];}));
console.log(JSON.stringify({scope:'Exploratory selected CC0 prior pilot train split only; 24 games per pool, both game sides, distinct source players; not representative human baselines, not a self-reported individual career. No active holdout or new network.',
  sourceManifestSha256:sha(manifestText),sourceSelectionHash:manifest.selectionHash,sourceRawPrefixSha256:sourceDigests,
  selectedGameKeysSha256:sha(JSON.stringify(chosen.map(x=>x.key))),selectedGames:chosen.length,gameSides:samples.length,
  sampleProcessingWallMs,phaseTable,compositePrivateArchive:{scope:'Anonymized composite legal replay workload only; all temporary PGN-source counts, never a real player. No Stockfish/provider call.',timing,runs}},null,2));
