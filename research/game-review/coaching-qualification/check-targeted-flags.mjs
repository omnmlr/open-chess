import {mkdirSync as makeLocalResultsDirectory} from 'node:fs';
makeLocalResultsDirectory(new URL('./results/',import.meta.url),{recursive:true});
if(!process.env.OPENCHESS_TEST_STOCKFISH)throw Error('Set OPENCHESS_TEST_STOCKFISH to the checksum-verified Stockfish 19 native binary absolute path.');
/** Added before final-candidate result, after core introduced targeted
 * timeForfeitLoss filter. Reuse frozen authored games; append one nonflag
 * copy with target alias changed to check denominator correctness. */
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
const root=resolve(process.env.CHECKOUT??new URL('../../../',import.meta.url).pathname),tag=process.env.RESULT_TAG??'baseline';
const req=createRequire(join(root,'package.json')),src=f=>import(pathToFileURL(join(root,'src',f)).href);
const {Client}=await import(pathToFileURL(req.resolve('@modelcontextprotocol/sdk/client/index.js')).href);
const {StreamableHTTPClientTransport}=await import(pathToFileURL(req.resolve('@modelcontextprotocol/sdk/client/streamableHttp.js')).href);
const {createCareerArchive}=await src('career-archive.mjs'),{createPublicHistoryServer,createPublicHistoryJobClient}=await src('consumer-public-history.mjs'),{createConsumerHttp}=await src('consumer-http.mjs'),{createOvernightConsumerExtension}=await src('consumer-overnight.mjs');
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const dir=mkdtempSync(join(tmpdir(),'oc-target-flags-'));let providerRequests=0;
const blocked=()=>{providerRequests++;throw Error('No provider requests for authored target flag test');};
const archive=createCareerArchive({path:join(dir,'synthetic.sqlite'),now:()=>Date.UTC(2026,11,19),fetchImpl:blocked});
const out={tag,checks:[],cases:{},providerRequests:null};let helper,server,client;const check=(id,passed,observed)=>out.checks.push({id,passed:!!passed,observed});const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections?.();});
try{
 const cohorts=['BenchNadir','BenchApex'],extra=readFileSync(new URL('./fixtures/M02.pgn',import.meta.url),'utf8'),tokens={};
 for(const player of cohorts){const pgn=readFileSync(new URL('./fixtures/'+player+'.pgn',import.meta.url),'utf8')+'\n'+extra.replaceAll('BenchMate',player),token=archive.startLocal({player,permitted:true,sourceKind:'pgn'}).jobToken;archive.appendPgn(token,pgn);archive.finishLocal(token);tokens[player]=token;}
 helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:blocked,buildCareerReport:blocked,allowEngineEvidence:true});
 let jobs,socket=join(dir,'helper.sock');
 try{await new Promise((r,j)=>{helper.once('error',j);helper.listen(socket,r);});jobs=createPublicHistoryJobClient({socketPath:socket,allowArchive:true});out.transport='Unix-domain';}
 catch(e){if(!['EPERM','EACCES'].includes(e.code))throw e;await new Promise((r,j)=>{helper.once('error',j);helper.listen(0,'127.0.0.1',r);});let invoke=action=>async args=>{const res=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});if(res.status!==200)throw Error('helper '+action+' '+res.status);return res.json();};jobs={start:blocked,status:blocked,cancel:blocked,archiveStart:blocked,archiveResume:blocked,archiveRefresh:blocked,archiveCancel:blocked,archiveDelete:blocked,...Object.fromEntries(['status','report','investigate','evidence','engineProgress','recordEnginePage'].map(a=>['archive'+a[0].toUpperCase()+a.slice(1),invoke(a)]))};out.transport='TCP loopback fallback';}
 server=createConsumerHttp({enginePath,reviewNodes:4000,reviewsPerMinute:20,requestsPerMinute:180,extension:createOvernightConsumerExtension({learningSecret:'synthetic target flag eval secret',publicHistoryJobs:jobs,publicHistoryEngine:true})});await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
 client=new Client({name:'targeted-flag-holdout',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
 const listed=(await client.listTools()).tools,flagsAdvertised=!!listed.find(t=>t.name==='analyze_full_history_positions')?.inputSchema?.properties?.filters?.properties?.timeForfeitLoss;
 check('flag-only scope advertised in actual tool schema',flagsAdvertised,flagsAdvertised);
 if(flagsAdvertised){
 const get=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r.content));return r.structuredContent;};
 for(const [i,player] of cohorts.entries()){
  const jobToken=tokens[player],filters={timeForfeitLoss:true},n=i?4:5;
  const pre=await get('analyze_full_chess_history',{jobToken,detail:'full'}),filtered=await get('analyze_full_chess_history',{jobToken,filters,detail:'full'});
  check(player+'-filter-excludes-nonflag',pre.overall.games===n+1&&filtered.overall.games===n&&filtered.overall.clock.flaggedLosses===n,{all:pre.overall.games,filtered:filtered.overall.games,flags:filtered.overall.clock.flaggedLosses});
  const first=await get('analyze_full_history_positions',{jobToken,filters});let current=first;
  if(first.engineProgress&&!first.engineProgress.finishedPageScan)current=await get('analyze_full_history_positions',{jobToken,filters});
  const after=await get('analyze_full_chess_history',{jobToken,filters,detail:'full'}),whole=await get('analyze_full_chess_history',{jobToken,detail:'full'});
  const profile=await get('get_full_history_skill_profile',{jobToken,filters}),q=await get('investigate_full_chess_history',{jobToken,filters,focus:'clock'});
  const context=after.overall.engine.terminalFlagContext,fullContext=whole.overall.engine.terminalFlagContext;
  const det=q.engine?.profiles?.[0]?.terminalFlagContext;
  out.cases[player]={filteredCount:after.overall.games,wholeCount:whole.overall.games,context,fullContext,profileOptionalDiagnostics:profile.optionalDiagnostics??[],investigationContext:det};
  check(player+'-all-terminal-flags-measured',context.measured===n&&context.total===n&&context.uncertain===0,{measured:context.measured,expected:n,uncertain:context.uncertain});
  check(player+'-bands-discriminate',i?context.favorable===2&&context.competitive===2&&context.alreadyLosing===0:context.alreadyLosing===n&&context.favorable===0&&context.competitive===0,{alreadyLosing:context.alreadyLosing,competitive:context.competitive,favorable:context.favorable});
  check(player+'-optional-diagnostic-threshold',i?Boolean(context.optionalDiagnostic)&&profile.optionalDiagnostics?.length===1&&Boolean(det?.optionalDiagnostic):context.optionalDiagnostic===undefined&&!profile.optionalDiagnostics?.length&&!det?.optionalDiagnostic,{report:context.optionalDiagnostic?.title??null,profile:profile.optionalDiagnostics?.length??0,investigation:det?.optionalDiagnostic?.title??null});
  check(player+'-restore-overall-denominator',whole.overall.games===n+1&&whole.overall.clock.flaggedLosses===n,{whole:whole.overall.games,flagged:whole.overall.clock.flaggedLosses});
 }
 }
}finally{out.providerRequests=providerRequests;check('no provider calls',providerRequests===0,providerRequests);writeFileSync(new URL('./results/targeted-flags-'+tag+'.json',import.meta.url),JSON.stringify(out,null,2)+'\n');if(client)await client.close();if(server?.listening)await close(server);if(helper?.listening)await close(helper);await archive.close();rmSync(dir,{recursive:true,force:true});console.log(JSON.stringify({tag,checks:out.checks},null,2));}
