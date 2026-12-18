#!/usr/bin/env node
// Controlled synthetic legal-game workload; never uses a real account or credentials.
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {availableParallelism,platform,arch} from 'node:os';
import {DEFAULT_POSITION} from 'chess.js';
import {createReplay,toUci} from '../src/rules.mjs';
import {openAccountStore} from '../src/account-store.mjs';

const n=process.argv[2]===undefined?100:Number(process.argv[2]);
if(process.argv.length>3||!Number.isInteger(n)||n<2||n>200)throw new TypeError('Usage: node scripts/benchmark-account-store.mjs [2..200 games]');
let seed=20261217;
const random=limit=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed%limit;};
const clock=s=>[Math.floor(s/3600),Math.floor(s%3600/60).toString().padStart(2,'0'),(s%60).toString().padStart(2,'0')].join(':');
function game(i){
  const rapid=i%2===0,base=rapid?600:180;
  const replay=createReplay(DEFAULT_POSITION),parts=[],clocks={w:base,b:base};
  let plies=0;
  for(let j=0;j<80&&!replay.terminal();j++){
    const legal=replay.board.moves({verbose:true});
    if(!legal.length)break;
    const m=replay.play(toUci(legal[random(legal.length)]));
    if(m.color==='w')parts.push((Math.floor(j/2)+1)+'.');
    clocks[m.color]=Math.max(1,clocks[m.color]-(rapid?2+random(11):1+random(4)));
    parts.push(m.san,'{[%clk '+clock(clocks[m.color])+']}');plies++;
  }
  const terminal=replay.terminal();
  const result=terminal==='checkmate'?(replay.board.turn()==='w'?'0-1':'1-0'):terminal?'1/2-1/2':i%4===0?'1-0':i%4===1?'0-1':'1/2-1/2';
  const headers={Event:'Synthetic local resource benchmark',White:'FixturePlayer',Black:'Synthetic opponent '+i,
    Date:'2026.09.'+String(i%28+1).padStart(2,'0'),Round:String(i+1),Result:result,TimeControl:base+'+0',Termination:'Normal'};
  return {plies,pgn:Object.entries(headers).map(([k,v])=>'['+k+' "'+v+'"]').join('\n')+'\n\n'+parts.join(' ')+' '+result};
}
const games=Array.from({length:n},(_,i)=>game(i));
const dir=mkdtempSync(join(tmpdir(),'openchess-bench-account-')),dbPath=join(dir,'accounts.sqlite');
const store=openAccountStore(dbPath);
try{
  const owner=store.createLocalAccount({chessComUsername:'FixturePlayer'});
  const profile=store.authenticateLocal(store.issueLocalSession(owner).token);
  const rssStart=process.memoryUsage().rss;
  const cpuStart=process.cpuUsage(),started=performance.now();
  const batches=[];let batch=[],bytes=0;
  for(const g of games){
    const size=Buffer.byteLength(g.pgn)+2;
    if(batch.length&&(batch.length===20||bytes+size>48*1024)){batches.push(batch.join('\n\n'));batch=[];bytes=0;}
    batch.push(g.pgn);bytes+=size;
  }
  if(batch.length)batches.push(batch.join('\n\n'));
  let inserted=0;
  for(const pgn of batches){const r=profile.saveCompletedGames(pgn);if(r.rejected.length)throw Error('Unexpected invalid generated game.');inserted+=r.inserted;}
  const importWallMs=performance.now()-started,importCPU=process.cpuUsage(cpuStart);
  if(inserted!==n)throw Error('Unexpected game deduplication.');
  const reportTimes=[];let reportCpu=0,report;
  for(let i=0;i<6;i++){
    const begin=performance.now(),cpu=process.cpuUsage();
    report=profile.careerReport({limit:n,timeClasses:['rapid','blitz'],balanced:true});
    reportTimes.push(performance.now()-begin);
    const elapsed=process.cpuUsage(cpu);reportCpu+=(elapsed.user+elapsed.system)/1000;
  }
  const warm=reportTimes.slice(1).sort((a,b)=>a-b),round=x=>Number(x.toFixed(2));
  console.log(JSON.stringify({kind:'synthetic-controlled-local-account-workload',
    runtime:{node:process.version,platform:platform(),arch:arch(),logicalParallelism:availableParallelism()},
    work:{games:n,plies:games.reduce((a,g)=>a+g.plies,0),importBatches:batches.length,pgnBytes:games.reduce((a,g)=>a+Buffer.byteLength(g.pgn),0),balancedTimeClasses:['blitz','rapid']},
    import:{wallMs:round(importWallMs),cpuMs:round((importCPU.user+importCPU.system)/1000),dbBytes:statSync(dbPath).size},
    report:{coldMs:round(reportTimes[0]),warmMs:warm.map(round),warmMedianMs:round(warm[2]),meanCpuMs:round(reportCpu/6),
      eligibleGames:report.coverage.eligibleGames,clockMoves:report.coverage.clockMoves,engineMoves:report.coverage.engineMoves,jsonBytes:Buffer.byteLength(JSON.stringify(report))},
    peakRssBytes:process.resourceUsage().maxRSS*1024,rssDeltaBytes:process.memoryUsage().rss-rssStart,
    limitations:'Generated legal moves and synthetic clocks, not observed player performance; no Stockfish, external OAuth latency, concurrent clients or hosted capacity. Local shared-host conditions may differ.'},null,2));
}finally{store.close();rmSync(dir,{recursive:true,force:true});}
