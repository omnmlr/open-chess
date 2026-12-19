/** Synthetic archive benchmark. No network, credentials, personal archive or Stockfish input. */
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';

const path=mkdtempSync(join(tmpdir(),'oc-opponents-benchmark-')), dbPath=join(path,'career.sqlite');
const gameCount=20_000,uniqueNames=7_000;
const off=()=>{throw new Error('Provider work not allowed in synthetic benchmark.');};
let archive,server;
try {
 archive=createCareerArchive({path:dbPath,fetchImpl:off});
 const {jobToken}=archive.startLocal({player:'benchmark-owner',sourceKind:'pgn',permitted:true});
 archive.finishLocal(jobToken);await archive.close();archive=null;
 const raw=new DatabaseSync(dbPath),job=raw.prepare('SELECT id FROM career_archive_jobs').get().id;
 const insert=raw.prepare(`INSERT INTO career_archive_games(job,gkey,canonical,source,source_id,played_at,time_class,rated,color,outcome,rating,opponent_rating,relative_rating,half_moves,own_moves,flagged,pgn,digest,opponent_name,opponent_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
 const base=Date.UTC(2021,1,1);
 raw.exec('BEGIN IMMEDIATE');
 for(let n=0;n<gameCount;n++){
  const id='synthetic-'+n,opponent=n===gameCount-1?'zz-fixturetarget': (n%uniqueNames<1000?'fixtuer-name-':'fixture-name-')+String(n%uniqueNames).padStart(5,'0');
  const legacy=n<1024, pgn='[White "benchmark-owner"]\n[Black "'+opponent+'"]\n\n1. d4 d5 1-0';
  insert.run(job,id,id,'pgn',null,base+n*10,'rapid',null,'white','win',1200,1300,100,2,1,0,pgn,'fake-synthetic-digest',legacy?null:opponent,legacy?null:opponent);
 }
 raw.exec('COMMIT');raw.close();
 archive=createCareerArchive({path:dbPath,fetchImpl:off});
 const mem0=process.memoryUsage().rss, cpu0=process.cpuUsage();
 function time(fn){const t=performance.now(),r=fn();return {r,ms:performance.now()-t};}
 const old=time(()=>archive.opponents(jobToken,{query:'zz-fixturetarget'}));
 assert.equal(old.r.identityStatus,'partial');assert.equal(old.r.coverage.backfilledThisCall,512);assert.equal(old.r.coverage.pendingGames,512);
 const resolve=time(()=>archive.opponents(jobToken,{query:'zz-fixturetarget'}));
 assert.equal(resolve.r.identityStatus,'exact-in-archive');assert.equal(resolve.r.coverage.pendingGames,0);assert.equal(resolve.r.coverage.searchTruncated,true);
 const last=archive.opponents(jobToken,{query:'fixture-name-',offset:5975,limit:25});
 assert.equal(last.candidates.length,25);assert.equal(last.nextOffset,null);assert.equal(last.coverage.pagingTruncated,true);
 const end=archive.opponents(jobToken,{query:'fixture-name-',offset:6000,limit:25});
 assert.equal(end.candidates.length,0);assert.equal(end.nextOffset,null);assert.equal(end.coverage.searchTruncated,true);
 const exact=[],fuzzy=[],status=[];
 for(let i=0;i<15;i++){
  exact.push(time(()=>archive.opponentGames(jobToken,{opponent:'zz-fixturetarget'})).ms);
  fuzzy.push(time(()=>archive.opponents(jobToken,{query:'fixtuer-name-03555'})).ms);
  status.push(time(()=>archive.status(jobToken)).ms);
 }
 function stats(samples){const s=samples.slice().sort((a,b)=>a-b);return {p50:+s[Math.floor(s.length*.5)].toFixed(2),p95:+s[Math.ceil(s.length*.95)-1].toFixed(2),max:+s.at(-1).toFixed(2)};}
 server=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:off,buildCareerReport:()=>({})});
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
 const addr='http://127.0.0.1:'+server.address().port+'/career/archive/';
 async function request(method,args){const a=performance.now();const r=await fetch(addr+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jobToken,...args})});assert.equal(r.status,200);await r.json();return performance.now()-a;}
 const mixed={fuzzy:[],status:[],games:[]};
 for(let i=0;i<10;i++){
  const row=await Promise.all([request('opponents',{query:'fixtuer-name-03555'}),request('status',{}),request('opponentGames',{opponent:'zz-fixturetarget'})]);
  ['fuzzy','status','games'].forEach((k,j)=>mixed[k].push(row[j]));
 }
 const cpu=process.cpuUsage(cpu0);
 console.log(JSON.stringify({scenario:'synthetic 20k completed records; local runner; mixed same-job loopback not AWS qualification',games:gameCount,uniqueNames:uniqueNames+1,
  legacyFirstBatchMs:+old.ms.toFixed(2),legacySecondBatchMs:+resolve.ms.toFixed(2),fuzzyCapReported:resolve.r.coverage.searchTruncated,
  directP95Ms:{fuzzy:stats(fuzzy),status:stats(status),games:stats(exact)},mixedLoopbackMs:Object.fromEntries(Object.entries(mixed).map(([k,v])=>[k,stats(v)])),
  rssStartBytes:mem0,rssEndBytes:process.memoryUsage().rss,maxRssKb:process.resourceUsage().maxRSS,cpuUserMs:cpu.user/1000,cpuSystemMs:cpu.system/1000},null,2));
} finally {
 if(server)await new Promise(r=>server.close(r));
 if(archive)await archive.close();
 rmSync(path,{recursive:true,force:true});
}
