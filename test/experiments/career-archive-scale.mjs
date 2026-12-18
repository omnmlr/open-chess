// Synthetic load/recovery benchmark. No network, engine, credentials or user data.
import {mkdtempSync,statSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {createCareerArchive} from '../../src/career-archive.mjs';
const n=Number(process.argv[2]??20000);
if(!Number.isSafeInteger(n)||n<101||n>100000)throw Error('Benchmark 101–100000 generated games; this is not the archive product limit.');
const base=Date.UTC(2020,0,1),clock=base+(n+10)*1000,dir=mkdtempSync(join(tmpdir(),'openchess-scale-')),path=join(dir,'archive.sqlite');
const game=i=>{const white=i%2===0?'alice':'bob',black=white==='alice'?'bob':'alice',result=i%5===0?'1/2-1/2':i%3===0?'0-1':'1-0';
  return {id:i.toString(36).padStart(8,'0'),variant:'standard',status:'resign',createdAt:base+i*1000,rated:true,perf:i%2?'rapid':'blitz',
    pgn:`[Event "Generated load fixture"]\n[White "${white}"]\n[Black "${black}"]\n[Round "${i}"]\n[Result "${result}"]\n[Opening "Italian Game"]\n[ECO "C50"]\n[WhiteElo "1500"]\n[BlackElo "1600"]\n[TimeControl "${i%2?'600':'300'}+0"]\n\n1. e4 { [%clk 0:04:55] } e5 { [%clk 0:04:54] } 2. Nf3 { [%clk 0:04:50] } Nc6 { [%clk 0:04:48] } ${result}`};};
let calls=0,peak=process.memoryUsage().rss,fail=true;
const fetchImpl=async(url)=>{
  calls++;if(calls===2&&fail)throw Error('Injected provider interruption');
  const p=new URL(url).searchParams,limit=+p.get('max'),upper=+p.get('until'),end=Math.min(n,Math.floor((upper-1-base)/1000)),rows=[];
  for(let i=end;i>=1&&rows.length<limit;i--)rows.push(game(i));
  peak=Math.max(peak,process.memoryUsage().rss);
  return new Response(rows.map(JSON.stringify).join('\n'),{headers:{'content-type':'application/x-ndjson'}});
};
let a;
try{
  const start=performance.now();a=createCareerArchive({path,fetchImpl,now:()=>clock});
  const token=a.start({platform:'lichess',username:'alice',permitted:true}).jobToken;await a.waitForIdle();
  assert.equal(a.status(token).status,'failed');assert.equal(a.status(token).imported,100);await a.close();fail=false;
  a=createCareerArchive({path,fetchImpl,now:()=>clock});a.resume(token);await a.waitForIdle();const syncMs=performance.now()-start;
  assert.equal(a.status(token).complete,true);assert.equal(a.status(token).imported,n);
  const t=performance.now(),r=a.report(token),reportMs=performance.now()-t;assert.equal(r.overall.games,n);assert.equal(r.wrapped.games,n);
  assert.equal(r.overall.clock.moves,n);assert.equal(r.overall.styleMeasurements.games,n);
  let wins=0,draws=0;for(let i=1;i<=n;i++){if(i%5===0)draws++;else if(i%3===0?i%2===1:i%2===0)wins++;}
  assert.equal(r.overall.wins,wins);assert.equal(r.overall.draws,draws);
  const filtered=a.report(token,{color:'white',timeClasses:['blitz'],from:base+1000,through:base+100000,opening:'C50',opponentRatingMin:1550,relativeOpponentRatingMin:50});
  assert.equal(filtered.overall.games,50);
  peak=Math.max(peak,process.memoryUsage().rss);
  console.log(JSON.stringify({scope:'generated legal four-ply completed games, mocked HTTP; NOT actual provider throughput or playing skill',games:n,providerCalls:calls,committedAtFailure:100,
    wins,draws,losses:n-wins-draws,clockMoves:r.overall.clock.moves,styleGames:r.overall.styleMeasurements.games,filteredGames:filtered.overall.games,
    synchronizationMs:Math.round(syncMs),fullReportMs:Math.round(reportMs),databaseBytes:statSync(path).size,reportBytes:Buffer.byteLength(JSON.stringify(r)),sampledPeakRssBytes:peak},null,2));
}finally{await a?.close();rmSync(dir,{recursive:true,force:true});}
