#!/usr/bin/env node
/** Opt-in, bounded live public BOT archive qualification. No credentials,
 * no ordinary player targets or saved source records. Run only with an
 * explicitly named public demonstration/research bot and a small archive.
 * The provider profile's all-games count independently bounds this experiment,
 * but does not certify how many completed standard games are eligible. */
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCareerArchive} from '../src/career-archive.mjs';
const username=process.argv[2];
if(!/^[A-Za-z0-9_-]{1,32}$/.test(username??'')||process.argv[3]!=='--public-bot')throw Error('Usage: node scripts/qualify-live-career.mjs PUBLIC_BOT --public-bot');
const bot=username.toLowerCase();
const MAX_REQUESTS=7,MAX_BYTES=12*1024*1024,MAX_MS=150_000,started=performance.now();
const globalDeadline=AbortSignal.timeout(MAX_MS);
async function publicBotCount(){
  const url='https://lichess.org/api/user/'+bot,r=await fetch(url,{headers:{Accept:'application/json','User-Agent':'OpenChess (https://github.com/omnmlr/open-chess)'},redirect:'error',credentials:'omit',signal:globalDeadline});
  if(r.status===429){console.log(JSON.stringify({outcome:'provider-cooldown',stage:'profile-count',retryAfter:r.headers.get('retry-after')}));await r.body?.cancel();return null;}
  if(!r.ok||r.url!==url||r.redirected){await r.body?.cancel();throw Error('Official bot count request was not verified.');}
  let bytes=0,text='';const decoder=new TextDecoder('utf8',{fatal:true});for await(const part of r.body){bytes+=part.byteLength;if(bytes>128*1024)throw Error('Bot count metadata cap exceeded.');text+=decoder.decode(part,{stream:true});}text+=decoder.decode();
  const j=JSON.parse(text),n=j.count?.all;if(j.title!=='BOT'||!Number.isSafeInteger(n)||n<200||n>500)throw Error('Qualification requires a public BOT with 200–500 reported total games; no games were downloaded.');
  return {all:n,rated:j.count?.rated??null,playing:j.count?.playing??null,standardRatedPerformanceCounters:Object.fromEntries(['ultraBullet','bullet','blitz','rapid','classical','correspondence'].map(p=>[p,j.perfs?.[p]?.games??0])),profileResponseBytes:bytes};
}
const profileReference=await publicBotCount();if(profileReference===null)process.exit(2);
const dir=mkdtempSync(join(tmpdir(),'oc-live-history-'));chmodSync(dir,0o700);const path=join(dir,'history.sqlite');
let archive,token,requests=0,bytes=0,active=0,maxActive=0,interrupted=null,resuming=false;
const completePages=[],unique=new Map(),rawSeen=new Set(),requestsSummary=[];
const finished=new Set(['mate','resign','stalemate','timeout','draw','outoftime','insufficientMaterialClaim']);
const standardClasses=new Set(['ultraBullet','bullet','blitz','rapid','classical','correspondence']);
const safeDate=x=>Number.isSafeInteger(x)&&x>=0;
const asId=x=>x?.user?.id?.toLowerCase();
const bareHeader=(pgn,name)=>new RegExp('^\\['+name+' "([^"\\r\\n]*)"\\]','m').exec(pgn??'')?.[1]??null;
function inspect(raw){
  const g=JSON.parse(raw);assert.ok(g.id&&safeDate(g.createdAt));
  const perf=g.speed??g.perf,result=bareHeader(g.pgn,'Result');
  const playerSide=asId(g.players?.white)===bot?'white':asId(g.players?.black)===bot?'black':null;
  const ratings=playerSide?[g.players[playerSide]?.rating,g.players[playerSide==='white'?'black':'white']?.rating]:[];
  const moves=typeof g.moves==='string'?g.moves.trim().split(/\s+/).filter(Boolean).length:null;
  if(g.winner)assert.ok(['white','black'].includes(g.winner));
  const expectedOutcome=g.winner?(g.winner===playerSide?'win':'loss'):'draw';
  const fromPgn=result===null?null:result==='1/2-1/2'?'draw':result==='1-0'?(playerSide==='white'?'win':'loss'):result==='0-1'?(playerSide==='black'?'win':'loss'):null;
  const eligible=g.variant==='standard'&&finished.has(g.status)&&standardClasses.has(perf)&&!!playerSide&&!!fromPgn;
  if(eligible)assert.equal(fromPgn,expectedOutcome,'JSON winner conflicts with PGN result');
  return {id:g.id,at:g.createdAt,eligible,variant:g.variant,status:g.status,perf,rated:g.rated,side:playerSide,ratings,moves,ownMoves:moves==null?null:playerSide==='white'?Math.ceil(moves/2):Math.floor(moves/2),outcome:expectedOutcome,eco:bareHeader(g.pgn,'ECO')};
}
function addBytes(chunk){bytes+=chunk.byteLength;assert.ok(bytes<=MAX_BYTES,'Run exceeded strict byte budget.');}
const fetchImpl=async(url,opts)=>{
  assert.ok(++requests<=MAX_REQUESTS,'Run exceeded request budget.');globalDeadline.throwIfAborted();
  const u=new URL(url);assert.equal(u.origin,'https://lichess.org');assert.equal(u.pathname,'/api/games/user/'+bot);assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');assert.equal(opts.method,'GET');assert.equal(u.searchParams.has('perfType'),false);assert.equal(u.searchParams.get('sort'),'dateDesc');
  const seq=requests,meta={seq,until:Number(u.searchParams.get('until')),max:Number(u.searchParams.get('max')),status:null,bytes:0,complete:false};requestsSummary.push(meta);
  assert.equal(active,0,'Provider requests overlapped');active++;maxActive=Math.max(maxActive,active);let released=false;const release=()=>{if(!released){released=true;active--;}};
  const signal=AbortSignal.any([opts.signal,globalDeadline]);let response;
  try{response=await fetch(url,{...opts,signal});}catch(e){release();throw e;}
  meta.status=response.status;
  if(response.status!==200){meta.retryAfter=response.headers.get('retry-after');release();return response;}
  assert.equal(response.url,url);assert.equal(response.redirected,false);
  const reader=response.body.getReader();
  if(seq===2&&!resuming){
    const first=await reader.read();assert.ok(!first.done&&first.value.byteLength>0);addBytes(first.value);meta.bytes=first.value.byteLength;
    const state=archive.status(token);const current=archive.report(token);
    interrupted={beforeCancel:{status:state.status,committed:state.imported,raw:state.providerRecordsSeen,partialReportCount:current.overall.games,complete:current.archiveCoverage.complete,oldest:state.progress.work.oldestScannedBoundaryAt},partialResponseBytes:meta.bytes};
    archive.cancel(token);try{await reader.cancel();}catch{}finally{reader.releaseLock();release();}throw new Error('Intentional live-stream interruption after one committed page.');
  }
  const decoder=new TextDecoder('utf8',{fatal:true});let buffered='',parsed=[];
  function consume(text){buffered+=text;let n;while((n=buffered.indexOf('\n'))>=0){const line=buffered.slice(0,n);buffered=buffered.slice(n+1);if(line.trim())parsed.push(inspect(line));}if(buffered.length>512*1024)throw Error('A monitoring line exceeded cap');}
  const stream=new ReadableStream({async pull(controller){try{signal.throwIfAborted();const {done,value}=await reader.read();if(done){consume(decoder.decode());if(buffered.trim())parsed.push(inspect(buffered));
      assert.ok(parsed.length<=meta.max);let duplicates=0,eligibleDuplicates=0;for(const row of parsed){if(rawSeen.has(row.id))duplicates++;rawSeen.add(row.id);if(row.eligible){const prior=unique.get(row.id);if(prior){assert.ok(JSON.stringify(prior)===JSON.stringify(row),'Repeated source metadata changed during this qualification.');eligibleDuplicates++;}else unique.set(row.id,row);}}
      Object.assign(meta,{complete:true,records:parsed.length,eligible:parsed.filter(x=>x.eligible).length,observedOverlap:duplicates,eligibleOverlap:eligibleDuplicates,firstAt:parsed[0]?.at??null,lastAt:parsed.at(-1)?.at??null});completePages.push(meta);release();reader.releaseLock();controller.close();return;
    }addBytes(value);meta.bytes+=value.byteLength;consume(decoder.decode(value,{stream:true}));controller.enqueue(value);
  }catch(e){release();try{await reader.cancel();}catch{}try{reader.releaseLock();}catch{}controller.error(e);}},async cancel(reason){try{await reader.cancel(reason);}finally{try{reader.releaseLock();}catch{}release();}}});
  // Forward every original byte; the monitor extracts aggregate facts only.
  const wrapped=new Response(stream,{status:response.status,statusText:response.statusText,headers:response.headers});
  Object.defineProperty(wrapped,'url',{value:response.url});Object.defineProperty(wrapped,'redirected',{value:response.redirected});return wrapped;
};
const summarize=rows=>({games:rows.length,wins:rows.filter(x=>x.outcome==='win').length,draws:rows.filter(x=>x.outcome==='draw').length,losses:rows.filter(x=>x.outcome==='loss').length,moves:rows.every(x=>Number.isInteger(x.ownMoves))?rows.reduce((n,x)=>n+x.ownMoves,0):null});
function observedReport(filters,rows){
  const start=performance.now(),r=archive.report(token,filters),expected=summarize(rows),actual=Object.fromEntries(Object.keys(expected).map(k=>[k,r.overall[k]]));
  if(expected.moves===null)delete actual.moves,delete expected.moves;
  assert.deepEqual(actual,expected,'Archive and independent official JSON facts differ');return {filters,expected,actual,elapsedMs:Math.round(performance.now()-start)};
}
try{
  archive=createCareerArchive({path,fetchImpl,maxBytes:64*1024*1024,maxJobs:1});
  const initial=archive.start({platform:'lichess',username:bot,permitted:true});token=initial.jobToken;
  await archive.waitForIdle();let state=archive.status(token);
  if(state.retryAfterAt){console.log(JSON.stringify({outcome:'provider-cooldown',retryAfterAt:state.retryAfterAt,requestsSummary,bytes}));process.exitCode=2;}
  else {
    assert.equal(state.status,'paused',state.summary);assert.ok(interrupted);assert.equal(state.imported,interrupted.beforeCancel.committed);assert.equal(state.providerRecordsSeen,interrupted.beforeCancel.raw);assert.equal(state.imported,unique.size);assert.ok(state.imported>0&&state.imported<=100);assert.equal(state.providerRecordsSeen,100);
    assert.equal(interrupted.beforeCancel.partialReportCount,state.imported);assert.equal(interrupted.beforeCancel.complete,false);assert.equal(state.complete,false);assert.equal(requestsSummary[1].until,completePages[0].lastAt+1);
    const saved={committed:state.imported,raw:state.providerRecordsSeen,snapshotAt:state.snapshotAt,cursor:state.progress.work.oldestScannedBoundaryAt};
    await archive.close();archive=null;resuming=true;archive=createCareerArchive({path,fetchImpl,maxBytes:64*1024*1024,maxJobs:1});
    state=archive.status(token);assert.equal(state.status,'paused');assert.equal(state.imported,saved.committed);assert.equal(state.snapshotAt,saved.snapshotAt);assert.equal(state.progress.work.oldestScannedBoundaryAt,saved.cursor);
    archive.resume(token);await archive.waitForIdle();state=archive.status(token);
    if(state.retryAfterAt){console.log(JSON.stringify({outcome:'provider-cooldown',retryAfterAt:state.retryAfterAt,requestsSummary,bytes,saved,restoredCommitted:state.imported}));process.exitCode=2;}
    else{
      assert.equal(state.status,'complete',state.summary);assert.equal(state.complete,true);assert.equal(state.imported,unique.size);assert.equal(requestsSummary[2].until,requestsSummary[1].until);assert.equal(requestsSummary[2].max,requestsSummary[1].max);
      assert.equal(state.providerRecordsSeen,completePages.reduce((n,p)=>n+p.records,0));assert.equal(state.duplicateObservations,completePages.reduce((n,p)=>n+p.eligibleOverlap,0));assert.equal(state.rejectedObservations,completePages.reduce((n,p)=>n+p.records-p.eligible,0));
      assert.ok(state.duplicateObservations>=1);assert.equal(maxActive,1);
      const corpus=[...unique.values()],byClass={};for(const klass of standardClasses)byClass[klass]={all:corpus.filter(x=>x.perf===klass).length,rated:corpus.filter(x=>x.perf===klass&&x.rated).length};
      let cursor=null,pageCount=0;const ids=new Set();do {const page=archive.page(token,{limit:17,cursor});pageCount++;for(const g of page.entries){const raw=unique.get(g.sourceId);assert.ok(raw&&!ids.has(g.sourceId));ids.add(g.sourceId);assert.equal(g.playedAt,raw.at);assert.equal(g.timeClass,raw.perf);assert.equal(g.rated,raw.rated);}cursor=page.nextCursor;}while(cursor);assert.equal(ids.size,unique.size);
      const reports=[observedReport({},corpus),observedReport({timeClasses:['blitz'],rated:true,color:'black',source:'lichess'},corpus.filter(x=>x.perf==='blitz'&&x.rated&&x.side==='black'))];
      const absolute=[1200,2000],relative=[-300,300];const subset=corpus.filter(x=>Number.isSafeInteger(x.ratings[0])&&Number.isSafeInteger(x.ratings[1])&&x.ratings[1]>=absolute[0]&&x.ratings[1]<=absolute[1]&&x.ratings[1]-x.ratings[0]>=relative[0]&&x.ratings[1]-x.ratings[0]<=relative[1]);
      reports.push(observedReport({opponentRatingMin:absolute[0],opponentRatingMax:absolute[1],relativeOpponentRatingMin:relative[0],relativeOpponentRatingMax:relative[1]},subset));
      const sorted=corpus.map(x=>x.at).sort((a,b)=>a-b),mid=sorted[Math.floor(sorted.length/2)],lo=sorted[0],hi=sorted.at(-1);
      reports.push(observedReport({from:lo,through:mid-1},corpus.filter(x=>x.at<mid)),observedReport({from:mid,through:hi},corpus.filter(x=>x.at>=mid)));
      const ecoCounts=new Map();for(const g of corpus.filter(x=>/^[A-E]\d{2}$/.test(x.eco??'')))ecoCounts.set(g.eco,(ecoCounts.get(g.eco)??0)+1);
      const most=[...ecoCounts].sort((a,b)=>b[1]-a[1])[0]?.[0];if(most)reports.push(observedReport({opening:most},corpus.filter(x=>x.eco===most)));
      const t=performance.now(),low=archive.investigate(token,{filters:{timeClasses:['blitz'],rated:true},phase:'middle',focus:'mistakes',clockBand:'below',clockThresholdSeconds:60});
      assert.equal(low.overall.games,byClass.blitz.rated);assert.equal(low.engine.measuredGames,0);assert.equal(low.decisionScope.matchingArchiveDecisions,low.overall.clock.belowThresholdMoves);assert.equal(low.decisionScope.measuredUniqueDecisions,0);
      console.log(JSON.stringify({outcome:'complete',source:'Lichess official public completed-game export',bot,profileReference,snapshotAt:state.snapshotAt,interrupted,saved,resumedSameCursor:true,requestsSummary,totalProviderRequests:requests,totalNetworkBytes:bytes,maxActive,committed:{games:state.imported,records:state.providerRecordsSeen,duplicates:state.duplicateObservations,rejected:state.rejectedObservations,metadataConflicts:state.pgnMetadataConflicts,complete:state.complete},independentSource:{uniqueRawRecords:rawSeen.size,eligibleStandard:unique.size,eligibleRated:corpus.filter(x=>x.rated).length,byClass,earliestAt:lo,latestAt:hi},internalEvidencePagination:{pageSize:17,pages:pageCount,uniqueEntries:ids.size},exactReportChecks:reports,lowClock:{filter:{rated:true,timeClass:'blitz',phase:'middle',band:'below',threshold:60},games:low.overall.games,knownRemainingMoves:low.overall.clock.observedRemainingMoves,eligibleMoves:low.decisionScope.matchingArchiveDecisions,measured:low.decisionScope.measuredUniqueDecisions,elapsedMs:Math.round(performance.now()-t)},databaseBytes:statSync(path).size,totalElapsedMs:Math.round(performance.now()-started),limitation:'Public bot archive, not human play; no engine analysis or live host qualification. Profile all/rated count can include variants, aborted games or later changes; standard performance counters are separate. No opposing account metadata or PGN is published.'},null,2));
      archive.delete(token);assert.throws(()=>archive.status(token),/unavailable/);
    }
  }
}catch(e){console.error(JSON.stringify({failure:e.name==='AssertionError'?'Independent archive assertion failed; inspect aggregate state and targeted code before repeating.':String(e.message).replace(/[^\p{L}\p{N} .:;(),+_–-]/gu,' ').slice(0,180),requestsSummary,totalNetworkBytes:bytes,elapsedMs:Math.round(performance.now()-started),state:archive&&token?(()=>{try{const s=archive.status(token);return {status:s.status,imported:s.imported,complete:s.complete,raw:s.providerRecordsSeen,rejected:s.rejectedObservations,duplicate:s.duplicateObservations,retryAfterAt:s.retryAfterAt}}catch{return null}})():null}));process.exitCode=1;}
finally{try{await archive?.close();}finally{rmSync(dir,{recursive:true,force:true});}}
