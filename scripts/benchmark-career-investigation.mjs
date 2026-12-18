#!/usr/bin/env node
/** Reproducible synthetic provider exercise. No actual external accounts or
 * fabricated real-world performance claims. --public adds a bounded live
 * read of the public, previously small Lichess test account. */
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createCareerArchive} from '../src/career-archive.mjs';
import {normalizeCareerEntries} from '../src/career-history.mjs';
import {analyzeCareerGames} from '../src/career-engine.mjs';
import {makeArchiveEnginePage} from '../src/archive-engine-progress.mjs';

const base=Date.UTC(2020,0,1),hour=3_600_000,N=20500;
const controls=[['blitz','300+0',300],['rapid','600+0',600],['bullet','60+0',60],['classical','1800+0',1800]];
const openingNames=['Italian Game','Scotch Game','Four Knights Game','Ruy Lopez','Vienna Game','Philidor Defense','King’s Gambit','Petroff Defense'];
const gameData=i=>{
  const [speed,control,seconds]=controls[i%4],white=i%3!==0,opening=openingNames[Math.floor(i/4)%openingNames.length],result=['1-0','0-1','1/2-1/2'][Math.floor(i/2)%3];
  const at=base+i*hour,playerRating=1400+i%400,opponentRating=playerRating+(i%5-2)*100;
  // Every generated own side has two observed pre-move remaining clocks:
  // 55/59 and 40 (both below 60), or 60 and 40 (one below 60).
  const cA=i%7===0?60:55+i%5,cB=40,cC=20;
  const format=s=>`0:${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
  const pgn=`[Event "Synthetic benchmark"]
[White "${white?'Learner':'Opponent'+i}"]
[Black "${white?'Opponent'+i:'Learner'}"]
[Date "${new Date(at).toISOString().slice(0,10).replaceAll('-','.')}"]
[Round "${i}"]
[WhiteElo "${white?playerRating:opponentRating}"]
[BlackElo "${white?opponentRating:playerRating}"]
[Result "${result}"]
[TimeControl "${control}"]
[Opening "${opening}"]
[Termination "${i%11===0?'Time forfeit':'Normal'}"]

1. e4 { [%clk ${format(cA)}] } e5 { [%clk ${format(cA)}] } 2. Nf3 { [%clk ${format(cB)}] } Nc6 { [%clk ${format(cB)}] } 3. Bc4 { [%clk ${format(cC)}] } Nf6 { [%clk ${format(cC)}] } ${result}`;
  return {id:i.toString(36).padStart(8,'0'),variant:'standard',status:'resign',createdAt:at,speed,rated:true,pgn,
    ledger:{speed,opening,white,win:result===(white?'1-0':'0-1'),draw:result==='1/2-1/2',loss:result===(white?'0-1':'1-0'),clockBelow:cA<60?2:1,
      flag:i%11===0&&result===(white?'0-1':'1-0'),playerRating,opponentRating,at}};
};
const expected=(n,filter=()=>true)=>{
  const rows=Array.from({length:n},(_,i)=>gameData(i+1).ledger).filter(filter);
  return {games:rows.length,wins:rows.filter(r=>r.win).length,draws:rows.filter(r=>r.draw).length,losses:rows.filter(r=>r.loss).length,
    ownMoves:3*rows.length,observedRemainingMoves:2*rows.length,belowThresholdMoves:rows.reduce((sum,r)=>sum+r.clockBelow,0),explicitTimeForfeitLosses:rows.filter(r=>r.flag).length};
};
const check=(report,e)=>{
  for(const k of ['games','wins','draws','losses','ownMoves','explicitTimeForfeitLosses'])assert.equal(report.overall[k],e[k],k);
  for(const k of ['observedRemainingMoves','belowThresholdMoves'])assert.equal(report.overall.clock[k],e[k],k);
};
const dir=mkdtempSync(join(tmpdir(),'oc-investigation-volume-')),path=join(dir,'career.sqlite');
let total=N,requests=0,blocked=false,hold=true,clock=base+(N+1)*hour+1000;
const fetchImpl=async(url,opts)=>{
  assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');assert.match(url,/^https:\/\/lichess.org\/api\/games\/user\/learner\?/);
  requests++;
  if(hold&&requests===7){blocked=true;return new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(new Error('controlled interruption')),{once:true}));}
  const q=new URL(url).searchParams,lower=q.has('since')?Number(q.get('since')):0,upper=Number(q.get('until')),limit=Number(q.get('max'));
  const min=Math.max(1,Math.floor((lower-base)/hour)+1),max=Math.min(total,Math.ceil((upper-base)/hour)-1);
  const rows=[];for(let i=max;i>=min&&rows.length<limit;i--){const {ledger,...game}=gameData(i);rows.push(JSON.stringify(game));}
  return new Response(rows.join('\n')+'\n',{headers:{'content-type':'application/x-ndjson'}});
};
function verifyResult(report,expectedLedger){check(report,expectedLedger);assert.equal(report.archiveCoverage.complete,true);}
let archive=createCareerArchive({path,fetchImpl,now:()=>clock}),started=performance.now();
try{
  const token=archive.start({platform:'lichess',username:'Learner',permitted:true}).jobToken;
  while(!blocked&&archive.busy)await new Promise(r=>setTimeout(r,10));
  assert.equal(blocked,true);const partial=archive.status(token),partialQuery=archive.investigate(token,{focus:'clock'});
  assert.equal(partial.status,'running');assert.equal(partial.progress.hasPartialStatistics,true);assert.equal(partial.progress.work.totalKnown,false);
  assert.equal(partial.imported,595);assert.equal(partialQuery.overall.games,595);assert.equal(partialQuery.archiveCoverage.complete,false);
  archive.cancel(token);await archive.waitForIdle();await archive.close();hold=false;
  archive=createCareerArchive({path,fetchImpl,now:()=>clock});
  assert.equal(archive.status(token).status,'paused');assert.equal(archive.status(token).imported,partial.imported);
  archive.resume(token);await archive.waitForIdle();const complete=archive.status(token);
  assert.equal(complete.complete,true);assert.equal(complete.imported,N);
  const importMs=Math.round(performance.now()-started),queryTimes=[];
  for(const [name,options,filter] of [
    ['all',{focus:'clock'},()=>true],
    ['blitz',{focus:'clock',filters:{timeClasses:['blitz']}},g=>g.speed==='blitz'],
    ['specific opening',{focus:'openings',filters:{opening:'Italian Game',color:'white'}},g=>g.opening==='Italian Game'&&g.white],
    ['arbitrary period/opposition',{focus:'progress',filters:{from:base+3100*hour,through:base+15100*hour,relativeOpponentRatingMin:100}},g=>g.at>=base+3100*hour&&g.at<=base+15100*hour&&g.opponentRating-g.playerRating>=100],
  ]){
    const start=performance.now(),r=archive.investigate(token,options);queryTimes.push({name,elapsedMs:Math.round(performance.now()-start),bytes:Buffer.byteLength(JSON.stringify(r)),games:r.overall.games});
    verifyResult(r,expected(N,filter));
  }
  let page=archive.investigate(token,{focus:'openings',limit:5}),seen=new Set(),sum=0,pages=0;
  for(;;){
    for(const g of page.groupPage.groups){assert.ok(!seen.has(g.groupId));seen.add(g.groupId);sum+=g.results.games;}
    pages++;if(!page.groupPage.hasMore)break;
    page=archive.investigate(token,{focus:'openings',limit:5,offset:page.groupPage.nextOffset});
  }
  assert.equal(sum,N);assert.equal(seen.size,page.groupPage.totalGroups);
  const requestsBeforeRefresh=requests;total+=17;clock=base+(total+1)*hour+1000;
  archive.refresh(token);await archive.waitForIdle();const refreshed=archive.status(token);
  assert.equal(refreshed.imported,total);verifyResult(archive.investigate(token,{focus:'clock'}),expected(total));
  console.log(JSON.stringify({kind:'synthetic-benchmark-not-real-player',historicalGames:N,interruptedAt:partial.imported,interruptedProviderRequest:7,reopenedAndResumed:true,
    importMs,completeProviderRequests:requestsBeforeRefresh,duplicateObservations:complete.duplicateObservations,queries:queryTimes,openingGroupPages:pages,openingGroups:seen.size,
    groupPaginationTotal:sum,incrementallyRefreshedGames:total,refreshRequests:requests-requestsBeforeRefresh,databaseBytes:statSync(path).size,rssBytes:process.memoryUsage().rss},null,2));
  archive.delete(token);assert.throws(()=>archive.investigate(token),/unavailable/);
}finally{await archive?.close();rmSync(dir,{recursive:true,force:true});}

if(process.argv.includes('--public')){
  const small=createCareerArchive({fetchImpl:(...args)=>{if(++publicRequests>2)throw Error('Bounded public qualification intentionally capped at two requests.');return fetch(...args);}});
  let token,publicRequests=0;
  try{
    token=small.start({platform:'lichess',username:'lichessbot',permitted:true}).jobToken;await small.waitForIdle();
    const status=small.status(token),r=small.investigate(token,{focus:'clock'});
    const publicResult={kind:'live-public-provider',provider:'Lichess',status:status.status,complete:status.complete,committed:status.imported,requests:publicRequests,summary:status.summary,
      exactStats:r.overall,engineMeasured:null};
    if(status.complete&&status.imported>0&&process.env.OPENCHESS_TEST_STOCKFISH){
      const page=small.page(token,{limit:4}),games=normalizeCareerEntries(page.entries).games;
      const receipt=await analyzeCareerGames({games,player:page.player,enginePath:process.env.OPENCHESS_TEST_STOCKFISH,nodes:4000,maxGames:4,maxMoves:12,perGameMoves:3,timeoutMs:25000});
      const progress=small.recordEnginePage(token,{page:makeArchiveEnginePage({games,player:page.player,receipt,nextCursor:page.nextCursor})});
      const report=small.investigate(token,{focus:'mistakes'});
      publicResult.engineMeasured={games:progress.measuredGames,decisions:receipt.measuredMoves,engine:receipt.engine,profiles:report.engine.profileCount};
    }
    console.log(JSON.stringify(publicResult,null,2));
  }finally{if(token){if(small.busy){small.cancel(token);await small.waitForIdle();}small.delete(token);}await small.close();}
}
