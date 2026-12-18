/** Independent controlled LOCAL PGN scale qualification. No provider fetch,
 * no engine search, no genuine player data or paid resources.
 * Run: nice -n 10 node research/game-review/benchmark-career-20k.mjs /tmp/new-work-dir /tmp/result.json
 */
import assert from 'node:assert/strict';
import {mkdirSync,openSync,closeSync,writeSync,writeFileSync,readFileSync,statSync,readdirSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {createCareerArchive} from '../../src/career-archive.mjs';
import {appendCareerPgnFile} from '../../src/career-archive-pgn.mjs';
import {createPublicHistoryServer,createPublicHistoryJobClient} from '../../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../../src/consumer-overnight.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {buildCareerReport} from '../../src/career.mjs';
import {framePgn,parseFrame} from '../../src/history.mjs';
const N=20_000,CHECKPOINT=10_000,OVERLAP=100,PLAYER='AuthoredScalePlayer',BASE=Date.UTC(2022,0,1),STEP=7200000;
const templates=[
 {name:'Italian Game',eco:'C50',moves:'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6'},
 {name:'Sicilian Defense',eco:'B20',moves:'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6'},
 {name:'Queen’s Gambit Declined',eco:'D30',moves:'d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7'},
 {name:'Réti Opening',eco:'A05',moves:'Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7'},
 {name:'Ruy Lopez',eco:'C65',moves:'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7 c4 c6 Nc3 Bb7'},
 {fen:'7k/r7/8/8/8/8/R7/7K w - - 0 1',moves:'Rb2 Rb7 Rc2 Rc7 Rd2 Rd7 Re2 Re7'}
].map(x=>({...x,line:x.moves.split(' ')}));
const pools=[{name:'bullet',base:60,inc:0,think:1},{name:'blitz',base:180,inc:2,think:6},{name:'rapid',base:600,inc:0,think:17},{name:'classical',base:1800,inc:0,think:31}];
const date=x=>new Date(x).toISOString();
const fmt=x=>Math.floor(x/3600)+':'+String(Math.floor((x%3600)/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0');
const round=x=>Math.round(x*100)/100;
function facts(i){
 const pool=pools[i%4],t=templates[Math.floor(i/4)%6],color=Math.floor(i/24)%2?'black':'white',at=BASE+i*STEP;
 const rating=1000+i*17%900,opponentRating=rating+(i%9-4)*80,outcome=i%7<4?'win':i%7===4?'draw':'loss',flagged=outcome==='loss'&&color==='white'&&i%8===0;
 const result=outcome==='draw'?'1/2-1/2':(outcome==='win')===(color==='white')?'1-0':'0-1';
 const think=pool.think+i%(pool.name==='bullet'?3:5);
 return {i,t,pool,color,at,rating,opponentRating,relativeRating:opponentRating-rating,outcome,flagged,result,think,ownMoves:t.line.length/2};
}
function pgn(i){
 const x=facts(i),white=x.color==='white',d=date(x.at),other='AuthoredOpponent'+String(i).padStart(5,'0'),clock=[x.pool.base,x.pool.base];
 const tags={Event:'Authored scale fixture (not provider data)',Round:String(i+1),UTCDate:d.slice(0,10).replaceAll('-','.'),UTCTime:d.slice(11,19),White:white?PLAYER:other,Black:white?other:PLAYER,WhiteElo:String(white?x.rating:x.opponentRating),BlackElo:String(white?x.opponentRating:x.rating),Result:x.result,TimeControl:x.pool.base+'+'+x.pool.inc,Termination:x.flagged?'Time forfeit':'Normal',
 ...(x.t.name?{Opening:x.t.name,ECO:x.t.eco}:{}),...(x.t.fen?{SetUp:'1',FEN:x.t.fen}:{})};
 const line=x.t.line.map((move,j)=>{const side=j%2;clock[side]+=x.pool.inc-x.think-(side===(white?0:1)?0:1);assert.ok(clock[side]>=0);
  return (side===0?Math.floor(j/2)+1+'. ':'')+move+' {[%clk '+fmt(clock[side])+']}';}).join(' ');
 return Object.entries(tags).map(([k,v])=>'['+k+' "'+v+'"]').join('\n')+'\n\n'+line+' '+x.result+'\n\n';
}
function matches(x,f){return (f.from===undefined||x.at>=f.from)&&(f.through===undefined||x.at<=f.through)&&(!f.color||x.color===f.color)&&(!f.timeClasses||f.timeClasses.includes(x.pool.name))&&(!f.opening||f.opening===x.t.eco||f.opening===x.t.name)&&(!f.source||f.source==='pgn')&&(f.rated===undefined||f.rated===null)&&(f.opponentRatingMin===undefined||x.opponentRating>=f.opponentRatingMin)&&(f.opponentRatingMax===undefined||x.opponentRating<=f.opponentRatingMax)&&(f.relativeOpponentRatingMin===undefined||x.relativeRating>=f.relativeOpponentRatingMin)&&(f.relativeOpponentRatingMax===undefined||x.relativeRating<=f.relativeOpponentRatingMax);}
function expected(n,f={},phase){
 const rows=Array.from({length:n},(_,i)=>facts(i)).filter(x=>matches(x,f));
 const times=rows.flatMap(x=>{const count=!phase?x.ownMoves-1:phase==='endgame'?(x.t.fen?x.ownMoves-1:0):phase==='opening'?(x.t.fen?0:Math.min(x.ownMoves,10)-1):x.t.fen?0:Math.max(0,x.ownMoves-10);return Array(count).fill(x.think);}).sort((a,b)=>a-b);
 const wins=rows.filter(x=>x.outcome==='win').length,draws=rows.filter(x=>x.outcome==='draw').length,losses=rows.length-wins-draws;
 return {games:rows.length,wins,draws,losses,moves:rows.reduce((a,x)=>a+x.ownMoves,0),flags:rows.filter(x=>x.flagged).length,clockMoves:times.length,median:times.length?(times[Math.floor((times.length-1)/2)]+times[Math.floor(times.length/2)])/2:null,score:rows.length?100*(wins+draws/2)/rows.length:null};
}
function reportCheck(r,e,complete){
 assert.equal(r.archiveCoverage.complete,complete);assert.equal(r.overall.games,e.games);
 for(const k of ['wins','draws','losses','moves'])assert.equal(r.overall[k],e[k],k);
 assert.equal(r.wrapped.games,e.games);assert.equal(r.overall.clock.moves,e.clockMoves);assert.equal(r.overall.clock.medianSeconds,e.median);
 assert.equal(r.overall.clock.flaggedLosses,e.flags);assert.equal(r.coverage.engineGames,0);assert.equal(r.coverage.engineMoves,0);
 assert.ok(Math.abs(r.overall.scorePercentage-e.score)<=.11);
}
const FILTERS={
 left:{from:Date.UTC(2023,0,1),through:Date.UTC(2023,11,31,23,59,59),timeClasses:['rapid'],color:'white',opening:'B20',relativeOpponentRatingMin:0},
 right:{from:Date.UTC(2024,0,1),through:Date.UTC(2025,11,31,23,59,59),timeClasses:['blitz'],color:'black',opening:'D30',opponentRatingMax:1500},
 month:{from:Date.UTC(2025,5,1),through:Date.UTC(2025,5,30,23,59,59),source:'pgn',rated:null},
};
function timed(fn){const t=performance.now();return {value:fn(),wallMs:performance.now()-t};}
const bytes=x=>Buffer.byteLength(JSON.stringify(x));
const sha=b=>createHash('sha256').update(b).digest('hex');
const usage=()=>process.resourceUsage();
const resourceDelta=(a,b)=>({userCpuSeconds:(b.userCPUTime-a.userCPUTime)/1e6,systemCpuSeconds:(b.systemCPUTime-a.systemCPUTime)/1e6,processPeakRssKiB:b.maxRSS});
function dirBytes(dir){let n=0;for(const f of readdirSync(dir,{withFileTypes:true})){const path=join(dir,f.name);n+=f.isDirectory()?dirBytes(path):statSync(path).size;}return n;}
const archivePath=d=>join(d,'career.sqlite'),never=()=>{throw Error('Unexpected provider or engine activity in controlled local acceptance.');};
function arch(dir){return createCareerArchive({path:archivePath(dir),maxBytes:128*1024*1024,maxJobs:2,fetchImpl:never});}
async function doImport(a,token,file,dir){
 const timings=[];let peakFile=0,peakRSS=0;
 const wrapper={appendPgn(tok,text){const t=performance.now(),r=a.appendPgn(tok,text),wallMs=performance.now()-t;
  peakFile=Math.max(peakFile,dirBytes(dir));peakRSS=Math.max(peakRSS,Math.round(process.memoryUsage().rss/1024));
  assert.ok(peakFile<200_000_000,'Controlled scratch exceeded 200MB');
  timings.push(wallMs);return r;},status:a.status};
 const begin=performance.now(),u0=usage(),result=await appendCareerPgnFile(wrapper,token,file),u1=usage(),elapsed=performance.now()-begin;
 const ts=[...timings].sort((a,b)=>a-b),q=p=>ts[Math.floor(p*(ts.length-1))];
 return {result,elapsed,resources:resourceDelta(u0,u1),batchCount:timings.length,batchMedianMs:q(.5),batchP95Ms:q(.95),maxBatchWallMs:ts.at(-1),sampledScratchBytesPeak:peakFile,sampledRSSKiB:peakRSS};
}
function strippedImport(x){const {result,...other}=x;return {...other,committedSegments:result.committedSegments,committedGames:result.imported,observations:result.providerRecordsSeen,duplicates:result.duplicateObservations,rejected:result.rejectedObservations,complete:result.complete};}
async function first(dir){
 const a=arch(dir),state=a.startLocal({player:PLAYER,permitted:true});const token=state.jobToken;
 writeFileSync(join(dir,'private-token'),token,{mode:0o600,flag:'wx'});
 const imp=await doImport(a,token,join(dir,'first.pgn'),dir);
 const e=expected(CHECKPOINT),part=timed(()=>a.report(token));reportCheck(part.value,e,false);
 assert.equal(imp.result.imported,CHECKPOINT);assert.equal(imp.result.rejectedObservations,0);assert.equal(imp.result.duplicateObservations,0);assert.match(imp.result.summary,/not been marked finished/);
 const rec={phase:'first-committed-import',import:strippedImport(imp),expected:e,partialReportMs:part.wallMs,partialReportBytes:bytes(part.value),dbBytes:statSync(archivePath(dir)).size,progress:imp.result.progress,source:'authored local fixture'};
 writeFileSync(join(dir,'phase1.json'),JSON.stringify(rec,null,2),{flag:'wx'});console.log(JSON.stringify({committed:CHECKPOINT,wallMs:imp.elapsed,dbBytes:rec.dbBytes,rssKiB:imp.resources.processPeakRssKiB,partial:true}));
 // Crash AFTER a validated committed checkpoint, not midtransaction. No
 // graceful close: actual OS process termination releases writer lock.
 process.kill(process.pid,'SIGKILL');
}
function validateComparison(result,l,r){
 assert.equal(result.kind,'career-comparison');assert.equal(result.left.games,l.games);assert.equal(result.right.games,r.games);
 const get=k=>result.metrics.find(m=>m.id===k);
 for(const [k,x,y] of [['score',l.score,r.score],['wins',100*l.wins/l.games,100*r.wins/r.games],['move-time',l.median,r.median]]){
  const m=get(k);assert.ok(m);assert.ok(Math.abs(m.left-x)<=.11&&Math.abs(m.right-y)<=.11,k);
  const ns=k==='move-time'?[l.clockMoves,r.clockMoves]:[l.games,r.games];assert.deepEqual([m.leftN,m.rightN],ns);
 }
 assert.equal(result.archiveCoverage.left.complete,true);assert.equal(result.archiveCoverage.right.complete,true);
}
async function consumer(dir,a,token,l,r){
 let providerAttempts=0;
 const unused=()=>{providerAttempts++;return never();};
 const helper=createPublicHistoryServer({careerArchive:a,fetchCareerHistory:unused,buildCareerReport:unused});
 const socket=join(dir,'helper.sock');const listen=(server,...args)=>new Promise((r,j)=>{server.once('error',j);server.listen(...args,()=>{server.removeListener('error',j);r();});});
 const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});let transport='private Unix socket',jobs;
 if(socket.length<=100){try{await listen(helper,socket);jobs=createPublicHistoryJobClient({socketPath:socket,allowArchive:true});}catch(e){if(!['EPERM','EACCES','ENOTSUP'].includes(e.code))throw e;}}
 if(!jobs){
  transport='controlled loopback HTTP private-helper fallback (Unix unavailable)';
  await listen(helper,0,'127.0.0.1');
  const ask=action=>async(args,ctx)=>{const res=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args),signal:ctx?.signal});assert.equal(res.status,200);return res.json();};
  jobs={start:unused,status:unused,cancel:unused,archiveStart:unused,archiveResume:unused,archiveRefresh:unused,archiveCancel:unused,archiveDelete:unused,archiveStatus:ask('status'),archiveReport:ask('report'),archiveInvestigate:ask('investigate')};
 }
 const t0=performance.now(),service=createConsumerHttp({extension:createOvernightConsumerExtension({publicHistoryJobs:jobs}),requestsPerMinute:100}),client=new Client({name:'controlled-local-career-scale',version:'1'});
 try{
  await listen(service,0,'127.0.0.1');await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+service.address().port+'/mcp')));
  const listed=(await client.listTools()).tools;for(const name of ['get_full_chess_history_status','analyze_full_chess_history','compare_full_chess_history','investigate_full_chess_history','get_full_history_skill_profile']){
   const t=listed.find(x=>x.name===name);assert.ok(t,name);assert.equal(t._meta?.ui?.resourceUri,undefined);assert.equal(t._meta?.['openai/outputTemplate'],undefined);}
  const calls=[];
  const call=async(name,args,check)=>{const start=performance.now(),ret=await client.callTool({name,arguments:args}),ms=performance.now()-start;
   assert.ok(!ret.isError,JSON.stringify(ret));assert.ok(ret.structuredContent);assert.ok(bytes(ret.structuredContent)<=96*1024);check(ret.structuredContent,ret);
   calls.push({name,wallMs:ms,structuredBytes:bytes(ret.structuredContent),totalReturnBytes:bytes(ret),textChars:ret.content?.[0]?.text?.length??null});return ret.structuredContent;};
  const statusCall=()=>call('get_full_chess_history_status',{jobToken:token},x=>{assert.equal(x.imported,N);assert.equal(x.complete,true);assert.equal(x.source,'pgn');});
  const allCall=()=>call('analyze_full_chess_history',{jobToken:token},(x,h)=>{reportCheck(x,expected(N),true);assert.match(h.content[0].text,/20000 eligible completed games/);});
  const cmpCall=()=>call('compare_full_chess_history',{jobToken:token,left:FILTERS.left,right:FILTERS.right,leftLabel:'2023 rapid as White, Sicilian',rightLabel:'2024–25 blitz as Black, QGD'},(x)=>validateComparison(x,l,r));
  await statusCall();await allCall();await cmpCall();
  // Two repeat pairs for a meaningful observed warm range; no new games/engine.
  await allCall();await cmpCall();await allCall();await cmpCall();
  const phaseL=expected(N,{opening:'C65',timeClasses:['rapid']},'middle'),phaseR=expected(N,{opening:'C65',timeClasses:['blitz']},'middle');
  await call('compare_full_chess_history',{jobToken:token,left:{opening:'C65',timeClasses:['rapid']},right:{opening:'C65',timeClasses:['blitz']},phase:'middle'},x=>{
   validateComparison(x,phaseL,phaseR);assert.equal(x.phase,'middle');});
  await call('analyze_full_chess_history',{jobToken:token,filters:FILTERS.month},x=>reportCheck(x,expected(N,FILTERS.month),true));
  await call('investigate_full_chess_history',{jobToken:token,focus:'openings',groupBy:'opening',filters:{timeClasses:['rapid']},limit:12},x=>{
   assert.equal(x.kind,'career-investigation');assert.equal(x.overall.games,expected(N,{timeClasses:['rapid']}).games);assert.equal(x.archiveCoverage.complete,true);assert.ok(!x.engine.available);assert.ok(x.groupPage.groups.length);});
  await call('get_full_history_skill_profile',{jobToken:token},x=>{assert.equal(x.kind,'player-skill-profile');assert.equal(x.coverage.careerGames,N);assert.ok(x.dimensions.every(d=>d.assessment.estimatePct===null));});
  assert.equal(providerAttempts,0);return {transport,setupMs:performance.now()-t0-calls.reduce((a,c)=>a+c.wallMs,0),calls,providerAttempts,ordinaryAnalyticalToolsWithoutAutomaticGraphics:5,phaseComparison:{left:phaseL,right:phaseR}};
 }finally{await client.close();if(service.listening)await close(service);if(helper.listening)await close(helper);}
}
async function second(dir){
 const open=performance.now(),a=arch(dir),token=readFileSync(join(dir,'private-token'),'utf8'),state=a.status(token),reopenMs=performance.now()-open;
 assert.equal(state.imported,CHECKPOINT);assert.equal(state.complete,false);assert.equal(state.status,'importing');
 const partial=timed(()=>a.report(token));reportCheck(partial.value,expected(CHECKPOINT),false);
 const imp=await doImport(a,token,join(dir,'second.pgn'),dir);
 assert.equal(imp.result.imported,N);assert.equal(imp.result.duplicateObservations,OVERLAP);assert.equal(imp.result.providerRecordsSeen,N+OVERLAP);assert.equal(imp.result.rejectedObservations,0);
 assert.equal(imp.result.complete,false);const finish=a.finishLocal(token);assert.equal(finish.complete,true);
 const overall=timed(()=>a.report(token)),e=expected(N);reportCheck(overall.value,e,true);
 const left=expected(N,FILTERS.left),right=expected(N,FILTERS.right);assert.ok(left.games>0&&right.games>0);
 const dl=timed(()=>a.report(token,FILTERS.left)),dr=timed(()=>a.report(token,FILTERS.right));reportCheck(dl.value,left,true);reportCheck(dr.value,right,true);
 const pagesBegin=performance.now(),seen=new Set();let cursor=null,pages=0,maxPageBytes=0,previous=Infinity;
 do{
  const p=a.page(token,{limit:100,cursor});pages++;maxPageBytes=Math.max(maxPageBytes,bytes(p));assert.ok(p.entries.length<=100&&bytes(p)<3*1024*1024);
  for(const row of p.entries){const round=Number(/^\[Round "(\d+)"\]/m.exec(row.pgn)?.[1])-1;assert.ok(round>=0&&round<N&&!seen.has(round));seen.add(round);assert.equal(row.source,'pgn');assert.equal(row.playedAt,facts(round).at);assert.ok(row.playedAt<=previous);previous=row.playedAt;}
  cursor=p.nextCursor;
 }while(cursor);
 assert.equal(seen.size,N);assert.equal(pages,N/100);
 const evidenceTraversalMs=performance.now()-pagesBegin;
 const dbBytes=statSync(archivePath(dir)).size;const measurements=await consumer(dir,a,token,left,right);
 // helper closes archive during close, no additional raw calls afterward.
 await a.close();
 const result={kind:'authored-local-career-20k-qualification',complete:true,source:'20,000 deterministic legally replayed LOCAL completed PGNs authored solely for scale; no public provider or real player',reopenedAfterSigkill:{committedBefore:state.imported,completeBefore:state.complete,statusBefore:state.status,reopenMs,partialReportMs:partial.wallMs},secondImport:strippedImport(imp),final:{games:finish.imported,observations:finish.providerRecordsSeen,duplicates:finish.duplicateObservations,rejected:finish.rejectedObservations,complete:finish.complete,dbBytes},expected:e,actual:{games:overall.value.overall.games,wins:overall.value.overall.wins,draws:overall.value.overall.draws,losses:overall.value.overall.losses,moves:overall.value.overall.moves,clockMoves:overall.value.overall.clock.moves,median:overall.value.overall.clock.medianSeconds,flags:overall.value.overall.clock.flaggedLosses},
 directReport:{overallMs:overall.wallMs,overallBytes:bytes(overall.value),leftMs:dl.wallMs,rightMs:dr.wallMs,left,right,filters:FILTERS},privateEvidenceTraversal:{pages,distinctGames:seen.size,maxPageBytes,wallMs:evidenceTraversalMs},consumer:measurements,secondProcessPeakRSSKiB:usage().maxRSS,scratchBytesAfter:dirBytes(dir)};
 writeFileSync(join(dir,'phase2.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify({committed:N,duplicates:OVERLAP,dbBytes,wallMs:imp.elapsed,mcpCalls:measurements.calls.length,complete:true}));
}
const mode=process.argv[2];
if(mode==='--fixture-check'){for(let i=0;i<360;i++){const g=parseFrame(framePgn(pgn(i))[0]);assert.equal(g.plies.length,facts(i).t.line.length);assert.equal(g.complete,true);assert.equal(g.result,facts(i).result);}console.log('360 legal authored fixture variants verified');}
else if(mode==='--first')await first(process.argv[3]);
else if(mode==='--second')await second(process.argv[3]);
else {
 const dir=resolve(mode??'/tmp/oc-archive-20k'),output=resolve(process.argv[3]??'/tmp/oc-archive-20k-result.json');mkdirSync(dir,{mode:0o700});
 // Independently verify each template using the product legal parser before
 // generating the scale cohort; all possible 6×4×2 color/clock shapes sampled.
 for(let i=0;i<48;i++){const g=parseFrame(framePgn(pgn(i))[0]);assert.equal(g.plies.length,facts(i).t.line.length);assert.equal(g.complete,true);}
 for(const [name,from,to] of [['first',0,CHECKPOINT],['second',CHECKPOINT-OVERLAP,N]]){
  const f=openSync(join(dir,name+'.pgn'),'wx',0o600);try{for(let start=from;start<to;start+=100){let chunk='';for(let i=start;i<Math.min(to,start+100);i++)chunk+=pgn(i);writeSync(f,chunk);}}finally{closeSync(f);}
 }
 const files=['first','second'].map(x=>{const b=readFileSync(join(dir,x+'.pgn'));return {label:x,bytes:b.length,sha256:sha(b)};});
 const script=fileURLToPath(import.meta.url),begin=performance.now();
 const one=spawnSync(process.execPath,[script,'--first',dir],{stdio:'inherit',timeout:600_000});assert.equal(one.signal,'SIGKILL');assert.ok(!one.error);
 const two=spawnSync(process.execPath,[script,'--second',dir],{stdio:'inherit',timeout:600_000});assert.equal(two.status,0,String(two.error??two.signal));
 const f=JSON.parse(readFileSync(join(dir,'phase1.json'),'utf8')),s=JSON.parse(readFileSync(join(dir,'phase2.json'),'utf8'));
 const receipt={...s,fixtureManifest:{games:N,checkpoint:CHECKPOINT,duplicateOverlap:OVERLAP,files,baseUtc:date(BASE),dateStepMs:STEP,templatePlies:templates.map(t=>t.line.length),timeClasses:pools.map(p=>p.name)},firstProcessActuallyKilledAfterCommit:true,firstPhase:f,totalWallMs:performance.now()-begin,node:process.version,arch:process.arch,scriptSha256:sha(readFileSync(script)),qualification:'Controlled local-file and local MCP transport only; not a real-provider sync, real-player analysis, device or production hosting qualification.'};
 writeFileSync(output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({output,totalWallMs:receipt.totalWallMs,dbBytes:s.final.dbBytes}));
}
