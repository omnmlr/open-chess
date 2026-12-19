import {mkdirSync as makeLocalResultsDirectory} from 'node:fs';
makeLocalResultsDirectory(new URL('./results/',import.meta.url),{recursive:true});
if(!process.env.OPENCHESS_TEST_STOCKFISH)throw Error('Set OPENCHESS_TEST_STOCKFISH to the checksum-verified Stockfish 19 native binary absolute path.');
/** Reproducible controlled coaching behavior benchmark.
 * Actual pinned/candidate consumer MCP + real native Stockfish + local SQLite helper.
 * No provider calls, no production data, no credentials, no network beyond
 * loopback and local Unix domain sockets. These cases are authored fixtures,
 * not qualification on real human players. */
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const root=resolve(process.env.CHECKOUT??new URL('../../../',import.meta.url).pathname);
const tag=process.env.RESULT_TAG??'baseline';
if(!/^[A-Za-z0-9_-]{1,50}$/.test(tag))throw Error('RESULT_TAG is a simple filename-safe label');
const req=createRequire(join(root,'package.json'));
const {Client}=await import(pathToFileURL(req.resolve('@modelcontextprotocol/sdk/client/index.js')).href);
const {StreamableHTTPClientTransport}=await import(pathToFileURL(req.resolve('@modelcontextprotocol/sdk/client/streamableHttp.js')).href);
const src=f=>import(pathToFileURL(join(root,'src',f)).href);
const {createCareerArchive}=await src('career-archive.mjs');
const {createPublicHistoryServer,createPublicHistoryJobClient}=await src('consumer-public-history.mjs');
const {createConsumerHttp}=await src('consumer-http.mjs');
const {createOvernightConsumerExtension}=await src('consumer-overnight.mjs');
const {normalizeCareerPgns}=await src('career-history.mjs');
const {careerClockRows}=await src('career-clocks.mjs');
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
assert.ok(existsSync(enginePath),'require actual native Stockfish');
const records=JSON.parse(readFileSync(new URL('./fixtures/manifest.json',import.meta.url),'utf8')).records;
const cohorts=[...new Set(records.map(r=>r.cohort))];
const pgnFor=cohort=>readFileSync(new URL('./fixtures/'+cohort+'.pgn',import.meta.url),'utf8');
const epoch=Date.UTC(2026,11,19),cutoff=epoch-30*86400000;
const directory=mkdtempSync(join(tmpdir(),'oc-coach-eval-'));
let providerRequests=0;
const blocked=()=>{providerRequests++;throw Error('External provider forbidden in fixture-only benchmark');};
const archive=createCareerArchive({path:join(directory,'fixture.sqlite'),now:()=>epoch,fetchImpl:blocked,maxJobs:32});let helper,server,client;
const tokens=new Map(), output={kind:'openchess-coaching-controlled-eval',tag,root,epoch,cutoff,fixtureProvenance:'Original authored offline synthetic games and annotated elapsed clock traces, not actual human games. Source engine and all reported scores are native real searches. No external provider invoked.',cases:{},calls:[],checks:[],errors:[]};
const classify=(x)=>{const value=x?.score??x;if(!value||value.bound&&value.bound!=='exact')return null;return value.kind==='mate'?value.value>0?'favorable':'losing':value.value>=200?'favorable':value.value<=-200?'losing':'competitive';};
function redact(obj){if(!obj||typeof obj!=='object')return obj;if(Array.isArray(obj))return obj.map(redact);const out={};for(const [k,v] of Object.entries(obj)){if(/(^|_)token$|Token$|^session$|Receipt$|^continuation$/i.test(k))continue;out[k]=redact(v);}return out;}
const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections?.();});
const get=async(name,args)=>{
 const began=performance.now(),cpu0=process.cpuUsage();let r;
 try{r=await client.callTool({name,arguments:args});}catch(e){output.errors.push({name,error:e.message});throw e;}
 const cpu=process.cpuUsage(cpu0),elapsedMs=Math.round(performance.now()-began),bytes=Buffer.byteLength(JSON.stringify(r));
 output.calls.push({name,elapsedMs,nodeCpuMs:Math.round((cpu.user+cpu.system)/1000),responseBytes:bytes,ok:!r.isError,kind:r.structuredContent?.kind??null});
 if(r.isError||!r.structuredContent){const msg=r.content?.[0]?.text??'Missing structured data';output.errors.push({name,error:msg});throw Error(name+': '+msg);}
 return r.structuredContent;
};
const clockAdvice=report=>[...(report?.trainingPlan??[]),...(report?.recommendations??[])].filter(x=>/clock discipline|time.pressure|time management/i.test((x.title??'')+' '+(x.focus??'')));
const openingAdvice=report=>[...(report?.trainingPlan??[]),...(report?.recommendations??[])].filter(x=>/opening fluency/i.test(x.title??''));
const names=xs=>xs.map(x=>x.title??x.id??null);
function check(id,passed,expected,observed){output.checks.push({id,passed:!!passed,expected,observed});}
try{
 for(const cohort of cohorts){
   const pgn=pgnFor(cohort),rows=records.filter(r=>r.cohort===cohort),n=normalizeCareerPgns(pgn);assert.equal(n.rejected.length,0,cohort+': '+JSON.stringify(n.rejected));assert.equal(n.games.length,rows.length);
   const token=archive.startLocal({player:cohort,permitted:true,sourceKind:'pgn'}).jobToken;archive.appendPgn(token,pgn);archive.finishLocal(token);tokens.set(cohort,token);
 }
 helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:blocked,buildCareerReport:blocked,allowEngineEvidence:true});
 const socketPath=join(directory,'helper.sock');
 try{await new Promise((r,j)=>{helper.once('error',j);helper.listen(socketPath,r);});output.helperTransport='actual private Unix-domain socket';}
 catch(e){
   if(!['EPERM','EACCES'].includes(e.code))throw e;
   await new Promise((r,j)=>{helper.once('error',j);helper.listen(0,'127.0.0.1',r);});output.helperTransport='actual helper over loopback TCP fallback; Unix socket unavailable';
 }
 let jobs;
 if(output.helperTransport.startsWith('actual private'))jobs=createPublicHistoryJobClient({socketPath,allowArchive:true});
 else{
   const invoke=action=>async args=>{const res=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});if(res.status!==200)throw Error('Fixture helper route '+action+' '+res.status);return res.json();};
   jobs={start:blocked,status:blocked,cancel:blocked,archiveStart:blocked,archiveResume:blocked,archiveRefresh:blocked,archiveCancel:blocked,archiveDelete:blocked,...Object.fromEntries(['status','report','investigate','evidence','engineProgress','recordEnginePage'].map(a=>['archive'+a[0].toUpperCase()+a.slice(1),invoke(a)]))};
 }
 server=createConsumerHttp({enginePath,reviewNodes:4000,reviewsPerMinute:24,requestsPerMinute:180,extension:createOvernightConsumerExtension({learningSecret:'only synthetic-fixture secret; not a real credential',publicHistoryJobs:jobs,publicHistoryEngine:true})});
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
 client=new Client({name:'independent-coaching-eval',version:'1.0.0'});
 await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
 const listed=(await client.listTools()).tools;output.toolNames=listed.map(x=>x.name);output.serverInstructions=client.getInstructions?.();
 const numExpected=Object.fromEntries(cohorts.map(c=>[c,records.filter(r=>r.cohort===c).length]));
 for(const player of cohorts){
   const pgn=pgnFor(player),jobToken=tokens.get(player),args={pgn,player,permitted:true},sc=output.cases[player]={fixtureGameCount:numExpected[player]};
   const report=await get('analyze_chess_history',args);sc.statistics=redact(report);
   const skill=await get('get_player_skill_profile',args);sc.skill=redact(skill);
   const archiveReport=await get('analyze_full_chess_history',{jobToken,detail:'full'});sc.archiveBefore=redact(archiveReport);
   check(player+'-exact-game-count',report.overall.games===numExpected[player]&&archiveReport.overall.games===numExpected[player],numExpected[player],{direct:report.overall.games,archive:archiveReport.overall.games});
   if(player==='BenchNadir'||player==='BenchApex'||player==='BenchTempo'||player==='BenchMate'){
     // Exactly actual user-facing bounded PGN entry point; no direct guessed scores.
     const engine=await get('analyze_history_with_stockfish',args);sc.nativeEngine=redact(engine);
     if(player==='BenchNadir'||player==='BenchApex'||player==='BenchMate'){
       let current=await get('analyze_full_history_positions',{jobToken});sc.firstArchivePage=redact(current);
       // For the primary flag cohort only, prove a subsequent page advances
       // from durable progress; don't rescan the whole archive.
       if(player==='BenchNadir'&&current.engineProgress&&!current.engineProgress.finishedPageScan){
         current=await get('analyze_full_history_positions',{jobToken});sc.secondArchivePage=redact(current);
       }
       sc.archiveAfter=redact(await get('analyze_full_chess_history',{jobToken,detail:'full'}));
       sc.clockInvestigation=redact(await get('investigate_full_chess_history',{jobToken,focus:'clock'}));
     }
   }
   if(player==='BenchScope'){
     const filtered=await get('analyze_chess_history',{...args,from:cutoff,through:epoch});
     sc.recent=redact(filtered);
     sc.recentArchive=redact(await get('analyze_full_chess_history',{jobToken,filters:{from:cutoff,through:epoch},detail:'full'}));
     const expect=records.filter(r=>r.cohort===player&&!r.oracle.old).length;
     check('explicit-recent-period-filter',filtered.overall.games===expect&&sc.recentArchive.overall.games===expect,expect,{direct:filtered.overall.games,archive:sc.recentArchive.overall.games});
   }
   if(player==='BenchTempo'){
     sc.decisionTime=redact(await get('investigate_full_chess_history',{jobToken,focus:'decision-time'}));
   }
   console.log(player,'direct',report.overall.games,'archive',archiveReport.overall.games,'clock advice',names(clockAdvice(report)),names(clockAdvice(skill)),names(clockAdvice(archiveReport)));
 }
 // Verify directly whether each channel promotes a stat-only clock
 // training action for a player whose independently verified flag losses
 // happened in already losing positions. This is a false-priority test,
 // NOT a claim that improving time discipline is never useful.
 const nadir=output.cases.BenchNadir;
 for(const field of ['statistics','skill','archiveBefore','nativeEngine','archiveAfter'])if(nadir[field]){
   const advice=clockAdvice(nadir[field]);check('hopeless-flag-no-unsupported-clock-priority:'+field,advice.length===0,'No ranked/prescriptive clock advice from raw trouble or flag prevalence alone',names(advice));
 }
 check('no-opening-fluency-from-median-alone',openingAdvice(output.cases.BenchScope.statistics).length===0,'No actionable opening weakness on sole median comparison',names(openingAdvice(output.cases.BenchScope.statistics)));
 const e=nadir.nativeEngine?.overall?.engine;
 if(e){check('terminal-flag-evidence-covered-first-bounded-page',e.flaggedFinalPositionsMeasured>0,'at least one terminal flag assessed when flag-heavy player asks for analysis',e.flaggedFinalPositionsMeasured);}
 // Baseline lacks richer triage. This capability check uses the server's own
 // structure, never infers classification from prose. Candidate can add its
 // own adapter mapping with semantic review; absence remains explicit.
 const flagsAcross=nadir.archiveAfter?.overall?.engine?.flaggedFinalPositionsMeasured??nadir.clockInvestigation?.engine?.profiles?.[0]?.outcomes?.flaggedFinalPositionsMeasured??null;
 output.rawTerminalCoverage={direct:e?.flaggedFinalPositionsMeasured??null,archive:flagsAcross,allFlagged:nadir.statistics.overall.clock.flaggedLosses};
 const mate=output.cases.BenchMate.nativeEngine?.overall?.engine?.mateInOne;
 check('positive-opportunity-denominator',mate?.games===2&&mate?.handled===1&&mate?.missed===1,{games:2,handled:1,missed:1},mate);
 check('no-provider-traffic',providerRequests===0,0,providerRequests);
}finally{
 output.providerRequests=providerRequests;output.elapsedMetrics={totalCallMs:output.calls.reduce((s,x)=>s+x.elapsedMs,0),maxCallMs:Math.max(0,...output.calls.map(x=>x.elapsedMs)),calls:output.calls.length,errors:output.errors.length};
 writeFileSync(new URL('./results/'+tag+'.json',import.meta.url),JSON.stringify(output,null,2)+'\n');
 if(client)await client.close();if(server?.listening)await close(server);if(helper?.listening)await close(helper);await archive.close();rmSync(directory,{recursive:true,force:true});
 console.log(JSON.stringify({tag,checks:output.checks,errors:output.errors,elapsedMetrics:output.elapsedMetrics,helperTransport:output.helperTransport},null,2));
}
