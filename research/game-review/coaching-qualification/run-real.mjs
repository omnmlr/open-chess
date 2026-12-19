import {mkdirSync as makeLocalResultsDirectory} from 'node:fs';
makeLocalResultsDirectory(new URL('./results/',import.meta.url),{recursive:true});
if(!process.env.OPENCHESS_TEST_STOCKFISH)throw Error('Set OPENCHESS_TEST_STOCKFISH to the checksum-verified Stockfish 19 native binary absolute path.');
/** Two independent actual CC0 player cohorts, selected and frozen before
 * candidate execution, from bounded official archive prefix. Aliases and
 * exact public game IDs; 4 games per player, not a career or representative
 * sample. Native Stockfish + actual MCP + SQLite helper, no provider traffic. */
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const root=resolve(process.env.CHECKOUT??new URL('../../../',import.meta.url).pathname),tag=process.env.RESULT_TAG??'baseline';
const req=createRequire(join(root,'package.json')),src=p=>import(pathToFileURL(join(root,'src',p)).href);
const {Client}=await import(pathToFileURL(req.resolve('@modelcontextprotocol/sdk/client/index.js')).href);
const {StreamableHTTPClientTransport}=await import(pathToFileURL(req.resolve('@modelcontextprotocol/sdk/client/streamableHttp.js')).href);
const {createCareerArchive}=await src('career-archive.mjs'),{createPublicHistoryServer,createPublicHistoryJobClient}=await src('consumer-public-history.mjs');
const {createConsumerHttp}=await src('consumer-http.mjs'),{createOvernightConsumerExtension}=await src('consumer-overnight.mjs');
const {normalizeCareerEntries}=await src('career-history.mjs'),{framePgn}=await src('history.mjs');
const {analyzePosition}=await src('engine.mjs'),{Chess}=req('chess.js');
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const manifest=JSON.parse(readFileSync(new URL('./real/manifest.json',import.meta.url)));
const epoch=Date.UTC(2026,11,19),dir=mkdtempSync(join(tmpdir(),'oc-real-coach-'));let providerRequests=0;
const blocked=()=>{providerRequests++;throw Error('No external provider calls allowed');};
const archive=createCareerArchive({path:join(dir,'fixture.sqlite'),now:()=>epoch,fetchImpl:blocked});
const result={tag,root,manifestHash:manifest.compressedSha256,cohorts:{},calls:[],errors:[],providerRequests:null};
const redact=x=>!x||typeof x!=='object'?x:Array.isArray(x)?x.map(redact):Object.fromEntries(Object.entries(x).filter(([k])=>!/token$|session$|receipt$|^continuation$/i.test(k)).map(([k,v])=>[k,redact(v)]));
let helper,service,client;
const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections?.();});
const get=async(name,args)=>{
 const start=performance.now();let r;
 try{r=await client.callTool({name,arguments:args});}catch(e){result.errors.push({name,error:e.message});throw e;}
 result.calls.push({name,elapsedMs:Math.round(performance.now()-start),bytes:Buffer.byteLength(JSON.stringify(r)),kind:r.structuredContent?.kind,ok:!r.isError});
 if(r.isError||!r.structuredContent){let error=r.content?.[0]?.text??'missing structured receipt';result.errors.push({name,error});throw Error(name+': '+error);}
 return r.structuredContent;
};
function reassemble(f){
  // Preserve exact source PGN by splitting generated complete records at
  // known [Date...] boundaries following terminal result, not by injecting
  // provider credentials or strings into any parser.
  return f.trim().split(/\n\n(?=\[Date )/).filter(Boolean).map(x=>x+'\n');
}
const sclass=s=>!s||s.bound!=='exact'?'uncertain':s.kind==='mate'?(s.value<0?'alreadyLosing':'favorable'):s.value<=-200?'alreadyLosing':s.value>=200?'favorable':'competitive';
function decodePositionUrl(url){
 const prefix='https://lichess.org/analysis/standard/';if(typeof url!=='string'||!url.startsWith(prefix))return null;
 try{return new Chess(decodeURIComponent(url.slice(prefix.length)).replaceAll('_',' ')).fen();}catch{return null;}
}
try{
 const tokens=new Map();
 for(const c of manifest.cohorts){
   const pgn=readFileSync(new URL('./real/'+c.alias+'.pgn',import.meta.url),'utf8'),pieces=reassemble(pgn);
   assert.equal(pieces.length,c.games.length,'record boundaries');
   const entries=pieces.map((p,i)=>{const h=c.games[i];return {pgn:p,source:'lichess',sourceId:h.sourceId,playedAt:Date.parse(h.date.replaceAll('.','-')+'T'+h.utcTime+'Z'),rated:true,timeClass:h.pool};});
   const normalized=normalizeCareerEntries(entries);assert.equal(normalized.rejected.length,0);assert.equal(normalized.games.length,c.games.length);
   const job=archive.startLocal({player:c.alias,permitted:true,sourceKind:'local-store'});archive.appendGames(job.jobToken,normalized.games,{expectedCursor:0,nextCursor:normalized.games.length});archive.finishLocal(job.jobToken);tokens.set(c.alias,{jobToken:job.jobToken,pgn,games:normalized.games});
 }
 helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:blocked,buildCareerReport:blocked,allowEngineEvidence:true});let jobs,socket=join(dir,'helper.sock');
 try{await new Promise((r,j)=>{helper.once('error',j);helper.listen(socket,r);});jobs=createPublicHistoryJobClient({socketPath:socket,allowArchive:true});result.transport='Unix-domain socket';}
 catch(e){if(!['EPERM','EACCES'].includes(e.code))throw e;await new Promise((r,j)=>{helper.once('error',j);helper.listen(0,'127.0.0.1',r);});const invoke=action=>async args=>{let res=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});if(res.status!==200)throw Error('helper '+action+' '+res.status);return res.json();};jobs={start:blocked,status:blocked,cancel:blocked,archiveStart:blocked,archiveResume:blocked,archiveRefresh:blocked,archiveCancel:blocked,archiveDelete:blocked,...Object.fromEntries(['status','report','investigate','evidence','engineProgress','recordEnginePage'].map(a=>['archive'+a[0].toUpperCase()+a.slice(1),invoke(a)]))};result.transport='loopback TCP; Unix listener restricted';}
 service=createConsumerHttp({enginePath,reviewNodes:4000,reviewsPerMinute:20,requestsPerMinute:180,extension:createOvernightConsumerExtension({learningSecret:'CC0 eval synthetic key, no production secret',publicHistoryJobs:jobs,publicHistoryEngine:true})});
 await new Promise((r,j)=>{service.once('error',j);service.listen(0,'127.0.0.1',r);});client=new Client({name:'real-public-coaching-eval',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+service.address().port+'/mcp')));
 const toolList=(await client.listTools()).tools;
 for(const c of manifest.cohorts){
  const player=c.alias,{jobToken,pgn,games}=tokens.get(player),x=result.cohorts[player]={provenance:c.games,gameCount:games.length};
  x.statistics=redact(await get('analyze_full_chess_history',{jobToken,detail:'full'}));
  x.beforeProfile=redact(await get('get_full_history_skill_profile',{jobToken}));
  x.nativeEngine=redact(await get('analyze_full_history_positions',{jobToken}));
  x.after=redact(await get('analyze_full_chess_history',{jobToken,detail:'full'}));
  x.afterProfile=redact(await get('get_full_history_skill_profile',{jobToken}));
  x.focusClock=redact(await get('investigate_full_chess_history',{jobToken,focus:'clock'}));
  x.focusMistakes=redact(await get('investigate_full_chess_history',{jobToken,focus:'mistakes'}));
  x.currentPurposeAdvertised=!!toolList.find(t=>t.name==='analyze_full_chess_history')?.inputSchema?.properties?.purpose;
  if(x.currentPurposeAdvertised)x.explicitHistoricalCurrent=redact(await get('analyze_full_chess_history',{jobToken,purpose:'current-coaching',filters:{from:Date.UTC(2026,4,1),through:Date.UTC(2026,4,31,23,59,59)},detail:'full'}));
  x.oracle=[];
  // Evaluate terminal board independently with same history at larger
  // budgets. Preserve side-to-move conditions instead of assigning blame.
  for(const g of games){
   const target=(g.headers.White===player?'w':'b'),loss=g.result===(target==='w'?'0-1':'1-0');
   if(!loss||g.headers.Termination!=='Time forfeit')continue;
   const out={gameId:g.sourceId,ply:g.plies.length+1,fen:g.endFen,target,sideToMove:g.endFen.split(' ')[1],terminalLabels:[]};
   if(out.sideToMove===target){
    for(const nodes of [20000,50000]){
     const r=await analyzePosition({fen:g.startFen,moves:g.plies.map(m=>m.uci),enginePath,nodes,multiPv:1,timeoutMs:15000});
     const score=r.bestMoveEvidence.score;out.terminalLabels.push({nodes,score,band:sclass(score),engine:r.engine.name,best:r.bestSan,wdl:r.bestMoveEvidence.wdl});
    }
   }
   x.oracle.push(out);
  }
  // Exact replay href must parse to same FEN as legally replayed root;
  // do not misrepresent this as a live navigation/browser test.
  x.positionLinkChecks=[];
  for(const profile of x.focusClock.engine?.profiles??[]){
    const examples=[...(profile.longThinkExamples??[]),...(profile.terminalFlagContext?.examples??[]),...(profile.examples??[]),...(profile.practicalTransitionExamples??[])];
    for(const e of examples){
     const g=games.find(h=>'lichess:'+h.sourceId===e.gameId||h.sourceId===e.gameId),fen=g&&(e.ply===g.plies.length+1?g.endFen:g.plies[e.ply-1]?.before);
     x.positionLinkChecks.push({gameId:e.gameId,ply:e.ply,rootMatches:!!fen&&fen===e.positionFen,hasExactLink:!!e.exactPositionLichessUrl,exactLinkMatches:decodePositionUrl(e.exactPositionLichessUrl)===fen,sourceLinkMatches:e.reviewEvidence?.completedSourceGameUrl===('https://lichess.org/'+g?.sourceId)||e.completedSourceGameUrl===('https://lichess.org/'+g?.sourceId)});
    }
  }
  console.log(player,'games',games.length,'flag oracle',x.oracle.map(e=>({id:e.gameId,labels:e.terminalLabels.map(x=>x.band)})), 'terminal context',x.after.overall.engine.terminalFlagContext??'absent','recs',x.afterProfile.recommendations?.map(r=>r.title));
 }
}finally{
 result.providerRequests=providerRequests;result.performance={calls:result.calls.length,totalMs:result.calls.reduce((a,b)=>a+b.elapsedMs,0),maxMs:Math.max(0,...result.calls.map(c=>c.elapsedMs))};
 writeFileSync(new URL('./results/real-'+tag+'.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
 if(client)await client.close();if(service?.listening)await close(service);if(helper?.listening)await close(helper);await archive.close();rmSync(dir,{recursive:true,force:true});
 console.log(JSON.stringify({tag,providerRequests,errors:result.errors,performance:result.performance},null,2));
}
