#!/usr/bin/env node
// Full account persistence capacity, deterministic synthetic games. No provider,
// engine, private user history or credentials. The per-game input remains legal.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {openAccountStore} from '../src/account-store.mjs';

const total=process.argv[2]===undefined?20_000:Number(process.argv[2]);
if(!Number.isInteger(total)||total<4||total>100_000||total%4)throw new Error('Use a positive multiple of four (4–100,000).');
const dir=mkdtempSync(join(tmpdir(),'openchess-account-full-')),path=join(dir,'profiles.sqlite');
let store=openAccountStore(path);
const username='FixturePlayer',games=i=>{
  const rapid=i%2===0,white=i%4<2,base=rapid?600:180;
  const date=new Date(Date.UTC(2020,0,1)+i*3_600_000).toISOString();
  const headers={White:white?username:'Other',Black:white?'Other':username,Result:white?'1-0':'0-1',UTCDate:date.slice(0,10).replaceAll('-','.'),
    UTCTime:date.slice(11,19),Round:String(i+1),TimeControl:base+'+0',Opening:'Ruy Lopez',ECO:'C60',WhiteElo:white?'1500':'1450',BlackElo:white?'1650':'1400'};
  const clock=s=>Math.floor(s/60).toString().padStart(2,'0')+':'+(s%60).toString().padStart(2,'0');
  return Object.entries(headers).map(([k,v])=>'['+k+' "'+v+'"]').join('\n')+'\n\n1. e4 {[%clk 0:'+clock(base-3)+']} e5 {[%clk 0:'+clock(base-4)+']} 2. Nf3 {[%clk 0:'+clock(base-9)+']} Nc6 {[%clk 0:'+clock(base-11)+']} '+headers.Result;
};
try{
  const id=store.createLocalAccount({chessComUsername:username}),token=store.issueLocalSession(id).token;
  let player=store.authenticateLocal(token),inserted=0,start=performance.now();
  for(let i=0;i<total;i+=20){
    const batch=Array.from({length:Math.min(20,total-i)},(_,j)=>games(i+j)).join('\n\n');
    const saved=player.saveCompletedGames(batch);
    assert.equal(saved.rejected.length,0);inserted+=saved.inserted;
  }
  const importWallMs=performance.now()-start;
  assert.equal(inserted,total);
  assert.equal(player.saveCompletedGame(games(0)).duplicate,true);
  const other=store.createLocalAccount({chessComUsername:username}),otherToken=store.issueLocalSession(other).token;
  assert.equal(store.authenticateLocal(otherToken).careerTotals({}).overall.games,0);
  store.close();store=openAccountStore(path);player=store.authenticateLocal(token);
  assert.equal(player.getProfile().counts.games,total);
  start=performance.now();const full=player.careerTotals({});const fullWallMs=performance.now()-start;
  assert.equal(full.overall.games,total);assert.equal(full.overall.wins,total);assert.equal(full.overall.moves,total*2);
  assert.equal(full.overall.clockMoves,total);
  assert.equal(full.overall.estimatedThinkingSeconds,total/2*(6+7));
  assert.equal(full.colors.white.games,total/2);
  assert.equal(full.pools.find(p=>p.timeClass==='rapid').games,total/2);
  start=performance.now();const compare=player.compareCareer({left:{timeClasses:['rapid']},right:{timeClasses:['blitz']}});const compareWallMs=performance.now()-start;
  assert.equal(compare.left.overall.games,total/2);assert.equal(compare.right.overall.games,total/2);
  start=performance.now();const rich=player.careerReport({limit:100});const richWallMs=performance.now()-start;
  assert.equal(rich.fullArchive.overall.games,total);assert.equal(rich.coverage.eligibleGames,Math.min(100,total));
  let bytes=0,records=0;start=performance.now();player.writeProfileExport(chunk=>{bytes+=Buffer.byteLength(chunk);if(chunk.startsWith('{"kind":')||chunk.startsWith(',{"kind":'))records++;});const exportWallMs=performance.now()-start;
  assert.equal(records,total);assert.equal(player.listGames({limit:50}).entries.length,Math.min(50,total));
  console.log(JSON.stringify({kind:'synthetic-full-history-account-store',total,halfMoves:total*4,dbBytes:statSync(path).size,
    importWallMs,fullWallMs,compareWallMs,richWallMs,richDetailGames:rich.coverage.eligibleGames,fullGames:full.overall.games,clockMoves:full.overall.clockMoves,
    exportWallMs,exportBytes:bytes,exportRecords:records,peakRssBytes:process.resourceUsage().maxRSS*1024,correctness:'exact counts, duplicate no-op, restart, cross-account isolation, full filters, bounded detail and streaming owner export passed'},null,2));
}finally{store.close();rmSync(dir,{recursive:true,force:true});}
