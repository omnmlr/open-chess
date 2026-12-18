// Private controlled assistant evaluation harness. This is real localhost MCP
// against OpenChess, not a named consumer app or a real-user educational trial.
// A model selects tools from the actual catalog. References keep ephemeral
// capabilities in this process instead of asking the evaluator to copy them.
import {randomBytes} from 'node:crypto';
import {appendFileSync,readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer,decodeCareerReplayCooldown} from '../src/consumer-public-history.mjs';
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
if(!enginePath)throw Error('Configure actual native Stockfish for this controlled harness.');
const results=new Map(), tracePath=process.env.OPENCHESS_HOST_QA_TRACE;
const archiveMode=process.env.OPENCHESS_HOST_QA_ARCHIVE==='1';
const listen=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});
const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});
let helper,server,client,rl;
// The optional archive is operator-seeded, memory-only and entirely authored.
// The same real helper and archive routes as production are exercised through
// loopback TCP (managed hosts may prohibit private Unix socket binding).
// All provider entry points are disabled, including any accidental refresh.
async function controlledArchive(){
 const blocked=()=>{throw Error('External public-game retrieval is disabled in this controlled harness.');};
 const archive=createCareerArchive({fetchImpl:blocked});
 try{
  const {jobToken}=archive.startLocal({player:'Sample Learner',permitted:true});
  const pgn=readFileSync(new URL('../examples/qualification/synthetic-career-timing.pgn',import.meta.url),'utf8');
  const imported=archive.appendPgn(jobToken,pgn);
  const done=archive.finishLocal(jobToken);
  if(imported.imported!==20||imported.rejectedObservations!==0||!done.complete)throw Error('Controlled authored archive did not fully replay.');
  helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:blocked,buildCareerReport:blocked,allowEngineEvidence:true});
  await listen(helper);
  const invoke=action=>async(args,ctx)=>{
   const path='/career/archive/'+action;
   const signal=AbortSignal.any([AbortSignal.timeout(30_000),...(ctx?.signal?[ctx.signal]:[])]);
   const response=await fetch('http://127.0.0.1:'+helper.address().port+path,{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args),signal,redirect:'error'});
   const bytes=Buffer.from(await response.arrayBuffer());
   const wait=decodeCareerReplayCooldown(response.status,path,args.focus,bytes);
   if(wait)return wait;
   if(!response.ok)throw Error('Controlled history helper rejected the operation (HTTP '+response.status+').');
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  };
  results.set('initialArchive',{structuredContent:{jobToken}});
  return Object.freeze({start:blocked,status:blocked,cancel:blocked,
    archiveStart:blocked,archiveResume:blocked,archiveRefresh:blocked,
    ...Object.fromEntries(['status','report','investigate','evidence','engineProgress','recordEnginePage','cancel','delete'].map(action=>['archive'+action[0].toUpperCase()+action.slice(1),invoke(action)]))});
 }catch(error){if(helper?.listening)await close(helper);else await archive.close();helper=undefined;throw error;}
}
const privateKeys=new Set(['continuation','session','reviewJobToken','careerAnalysisJobToken','jobToken','visualReceipt']);
const redact=(value,path='')=>{
 if(Array.isArray(value))return value.map((x,i)=>redact(x,path+'.'+i));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,privateKeys.has(k)&&typeof v==='string'?'[private capability; use a saved $ref to '+path+'.'+k+']':redact(v,path+'.'+k)]));
 return value;
};
function deref(value){
 if(Array.isArray(value))return value.map(deref);
 if(value&&typeof value==='object'){
  if(Object.keys(value).length===1&&typeof value.$ref==='string'){
   const [name,...parts]=value.$ref.split('.');
   if(!results.has(name))throw Error('Unknown saved result');
   return parts.reduce((v,k)=>v?.[k],results.get(name));
  }
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,deref(v)]));
 }
 return value;
}
function sanitizedText(result){
 const tokens=[];
 const walk=v=>{if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object')for(const [k,x] of Object.entries(v)){if(privateKeys.has(k)&&typeof x==='string')tokens.push(x);else walk(x);}};
 walk(result.structuredContent);
 return (result.content??[]).filter(x=>x.type==='text').map(x=>tokens.reduce((s,t)=>s.split(t).join('[private capability]'),x.text));
}
try{
 const publicHistoryJobs=archiveMode?await controlledArchive():undefined;
 server=createConsumerHttp({enginePath,reviewNodes:6000,reviewsPerMinute:12,
  ...(process.env.OPENCHESS_HOST_QA_DEEP_NODES?{deepNodes:Number(process.env.OPENCHESS_HOST_QA_DEEP_NODES)}:{}),
  extension:createOvernightConsumerExtension({learningSecret:randomBytes(32).toString('hex'),...(archiveMode?{publicHistoryJobs,publicHistoryEngine:true}:{})})});
 await listen(server);
 client=new Client({name:'Independent assistant evaluation harness',version:'1'});
 await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
 const tools=(await client.listTools()).tools;
 rl=createInterface({input:process.stdin,crlfDelay:Infinity});
 console.log(JSON.stringify({ready:true,serverInstructions:client.getInstructions(),instructions:'Send JSON per line: {"op":"list"}, {"op":"schema","tool":"..."}, {"op":"call","tool":"...","args":{},"save":"resultName"}, {"op":"quit"}. To reuse an opaque value, use {"$ref":"resultName.structuredContent.continuation"} in the next arguments.',...(archiveMode?{initialArchive:{scope:'Operator-seeded complete supplied corpus of authored completed games and clock comments; not a personal or provider history. No external retrieval.',jobToken:{$ref:'initialArchive.structuredContent.jobToken'}}}:{})}));
 for await(const line of rl){
  try{
   const q=JSON.parse(line);if(q.op==='quit')break;
   if(q.op==='list')console.log(JSON.stringify(tools.map(t=>({name:t.name,title:t.title,description:t.description,hasUi:Boolean(t._meta?.ui)}))));
   else if(q.op==='schema'){const found=tools.find(t=>t.name===q.tool);if(!found)throw Error('Unknown tool');console.log(JSON.stringify(found));}
   else if(q.op==='call'){
    const result=await client.callTool({name:q.tool,arguments:deref(q.args??{})});
    if(q.save){if(!/^[a-zA-Z0-9_-]{1,40}$/.test(q.save)||archiveMode&&q.save==='initialArchive')throw Error('Bad or reserved result name');results.set(q.save,result);}
    const trace={at:new Date().toISOString(),tool:q.tool,isError:!!result.isError,kind:result.structuredContent?.kind??null,status:result.structuredContent?.status??null,coverage:result.structuredContent?.reviewCoverage??null,operationProgress:result.structuredContent?.operationProgress??null,engine:result.structuredContent?.engine??null,searchProfile:result.structuredContent?.searchProfile??null,attribution:result.structuredContent?.attribution??null,uiAdvertised:Boolean(tools.find(t=>t.name===q.tool)?._meta?.ui)};
    if(process.env.OPENCHESS_HOST_QA_POSITION_TRACE==='1'){ // Public/authored board fixtures only, never private user games.
      if(q.tool==='prepare_screenshot_position')trace.validatedFen=result.structuredContent?.fen??null;
      if(['analyze_offline_position','analyze_deep_position','prove_offline_mate','compare_offline_move','probe_three_piece_endgame'].includes(q.tool))trace.requestedFen=deref(q.args??{}).fen??null;
    }
    if(tracePath)appendFileSync(tracePath,JSON.stringify(trace)+'\n',{mode:0o600});
    console.log(JSON.stringify({trace,saved:q.save??null,text:sanitizedText(result),structuredContent:redact(result.structuredContent,'structuredContent')}));
   }else throw Error('Invalid operation');
  }catch(e){console.log(JSON.stringify({error:e.message}));}
 }
}finally{rl?.close();process.stdin.pause();try{await client?.close();}finally{if(server?.listening)await close(server);if(helper?.listening)await close(helper);}}
