/** Actual named-client transport qualification, never a live LLM test.
 * Use official digest-checked OpenCode v2.5.1 Linux x64 and the current
 * candidate checkout. The provider is a deterministic loopback responder.
 * It does not read real credentials, personal games, or an existing daemon.
 */
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:http';
import {createServer as netServer} from 'node:net';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
const run=promisify(execFile),delay=ms=>new Promise(r=>setTimeout(r,ms));
const binary=process.env.OPENCHESS_TEST_OPENCODE;assert.ok(binary?.startsWith('/'),'Set verified OpenCode v2.5.1 path.');
const root=resolve(process.env.OPENCHESS_ACCEPTANCE_ROOT??join(dirname(fileURLToPath(import.meta.url)),'..'));
const dir=mkdtempSync(join(tmpdir(),'openchess-opencode-fixture-')),project=join(dir,'project');
for(const name of ['home','config','cache','data','state','temp','project'])mkdirSync(join(dir,name),{mode:0o700});
const fakeKey='fixture-not-a-provider-key',password=randomBytes(24).toString('hex');
const closedProxy='http://127.0.0.1:1';
const env={PATH:process.env.PATH??'/usr/bin:/bin',HOME:join(dir,'home'),XDG_CONFIG_HOME:join(dir,'config'),XDG_CACHE_HOME:join(dir,'cache'),XDG_DATA_HOME:join(dir,'data'),XDG_STATE_HOME:join(dir,'state'),TMPDIR:join(dir,'temp'),LANG:'C.UTF-8',TERM:'dumb',
  HTTP_PROXY:closedProxy,HTTPS_PROXY:closedProxy,ALL_PROXY:closedProxy,http_proxy:closedProxy,https_proxy:closedProxy,all_proxy:closedProxy,NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost',
  OC_FIXTURE_KEY:fakeKey,OPENCHESS_DB:join(dir,'fixture.sqlite'),OPENCHESS_LEARNING_SECRET:'deterministic test fixture continuation across local process',
  OPENCODE_SERVER_USERNAME:'opencode',OPENCODE_SERVER_PASSWORD:password,OPENCODE_DISABLE_AUTOUPDATE:'true',OPENCODE_DISABLE_MODELS_FETCH:'true',
  ...(process.env.OPENCHESS_TEST_STOCKFISH?{OPENCHESS_STOCKFISH:process.env.OPENCHESS_TEST_STOCKFISH}:{})};
const marker='OPENCHESS_NAMED_CLIENT_RESULTS_VERIFIED';
const pgn='[White "QAStudent"]\n[Black "QAFixture"]\n[Date "2026.01.01"]\n[TimeControl "600+0"]\n[Result "1-0"]\n\n1. e4 { [%clk 0:09:59] } e5 2. Nf3 { [%clk 0:09:44] } Nc6 1-0\n\n[White "QAFixture"]\n[Black "QAStudent"]\n[Date "2026.01.02"]\n[TimeControl "180+2"]\n[Result "1-0"]\n\n1. d4 d5 { [%clk 0:03:01] } 2. c4 e6 { [%clk 0:02:40] } 1-0';
const toolIds=['start_learning','advance_learning','import_pgn','career_report'];
const calls=Object.fromEntries(toolIds.map(x=>[x,`call_qa_${x}`]));
let requestedTools=new Set(),verified=[],providerRequests=0,providerFailure,daemon=null,serverLog='';
function decode(value){
  if(typeof value==='string'){try{return decode(JSON.parse(value));}catch{} }
  if(Array.isArray(value)){for(const x of value){const result=decode(x);if(result&&typeof result==='object')return result;}return null;}
  if(value&&typeof value==='object'){
    if(value.kind||Object.hasOwn(value,'inserted'))return value;
    for(const k of ['text','content','output','result','value'])if(Object.hasOwn(value,k)){const out=decode(value[k]);if(out&&typeof out==='object')return out;}
  }
  return null;
}
function extract(messages,id){return messages.filter(m=>m.role==='tool'&&(m.tool_call_id===id||m.toolCallId===id)).map(m=>decode(m.content)).find(Boolean)??null;}
const event=(content,tool,finish=null)=>({id:'qa-completion',object:'chat.completion.chunk',created:1_800_000_000,model:'mock',choices:[{index:0,delta:tool?{role:'assistant',tool_calls:[{index:0,id:tool.id,type:'function',function:{name:tool.name,arguments:JSON.stringify(tool.args)}}]}:content?{role:'assistant',content}:{},finish_reason:finish}]});
function answer(res,body,{text='',tool=null}={}){
  const finish=tool?'tool_calls':'stop';
  if(body.stream!==false){res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store','connection':'close'});res.end(`data: ${JSON.stringify(event(text,tool))}\n\ndata: ${JSON.stringify(event('',null,finish))}\n\ndata: [DONE]\n\n`);}
  else{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'qa-completion',object:'chat.completion',created:1_800_000_000,model:'mock',choices:[{index:0,message:tool?{role:'assistant',content:null,tool_calls:[{id:tool.id,type:'function',function:{name:tool.name,arguments:JSON.stringify(tool.args)}}]}:{role:'assistant',content:text},finish_reason:finish}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}}));}
}
const provider=createServer(async(req,res)=>{
  try{
    if(req.url==='/v1/models'&&req.method==='GET'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({object:'list',data:[{id:'mock',object:'model',created:0,owned_by:'fixture'}]}));return;}
    assert.equal(req.url,'/v1/chat/completions');assert.equal(req.method,'POST');assert.ok(++providerRequests<=20);
    const chunks=[];let bytes=0;for await(const part of req){bytes+=part.length;assert.ok(bytes<2*1024*1024);chunks.push(part);}
    const body=JSON.parse(Buffer.concat(chunks));
    const tools=(body.tools??[]).map(t=>t.function?.name).filter(Boolean),messages=body.messages??[];
    // Title or other client bookkeeping without a tool catalog is not a
    // model invocation and cannot affect the deterministic main sequence.
    if(!tools.some(t=>t.startsWith('openchess_'))){answer(res,body,{text:'OpenChess local fixture'});return;}
    for(const name of tools)requestedTools.add(name);
    for(const id of toolIds)assert.ok(tools.includes('openchess_'+id),'Expected distinct OpenChess tool not listed: '+id);
    const ask=(name,args)=>answer(res,body,{tool:{id:calls[name],name:'openchess_'+name,args}});
    const lesson=extract(messages,calls.start_learning);
    if(!lesson){ask('start_learning',{mode:'beginner',minutes:15});return;}
    assert.equal(lesson.kind,'learning-step');assert.equal(lesson.progress.completed,0);assert.equal(lesson.interaction.type,'choice');assert.equal(typeof lesson.session,'string');
    if(!verified.includes('learning-start'))verified.push('learning-start');
    const graded=extract(messages,calls.advance_learning);
    if(!graded){ask('advance_learning',{session:lesson.session,action:'answer',answer:'0'});return;}
    assert.equal(graded.feedback.correct,true);assert.equal(graded.progress.completed,1);if(!verified.includes('learning-move'))verified.push('learning-move');
    const imported=extract(messages,calls.import_pgn);
    if(!imported){ask('import_pgn',{pgn});return;}
    assert.equal(imported.inserted,2);if(!verified.includes('import'))verified.push('import');
    const career=extract(messages,calls.career_report);
    if(!career){ask('career_report',{player:'QAStudent',permitted:true});return;}
    assert.equal(career.kind,'career-insights');assert.equal(career.overall.games,2);assert.equal(career.overall.wins,1);assert.equal(career.overall.losses,1);
    assert.equal(career.pools.find(x=>x.timeClass==='rapid').scorePercentage,100);assert.equal(career.pools.find(x=>x.timeClass==='blitz').scorePercentage,0);
    assert.equal(career.wrapped.moves,4);if(!verified.includes('career'))verified.push('career');answer(res,body,{text:marker});
  }catch(error){providerFailure=String(error.message).slice(0,350);res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'Scripted qualification failed',type:'fixture_error'}}));}
});
function reservePort(){return new Promise((resolve,reject)=>{const s=netServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>resolve(port));});});}
async function stopProcess(p){if(!p||p.exitCode!==null)return;p.kill('SIGTERM');await Promise.race([new Promise(r=>p.once('exit',r)),delay(1500)]);if(p.exitCode===null)p.kill('SIGKILL');}
try{
  const version=await run(binary,['--version'],{cwd:project,env,timeout:10000});assert.match(version.stdout,/v2\.5\.1/);
  await new Promise((r,j)=>{provider.once('error',j);provider.listen(0,'127.0.0.1',r);});
  const baseURL='http://127.0.0.1:'+provider.address().port+'/v1';
  const generated=JSON.parse((await run(process.execPath,[join(root,'bin','openchess.mjs'),'mcp-config','opencode-v2'],{cwd:project,env,timeout:10000})).stdout);
  assert.equal(generated.config.mcp.servers.openchess.protocol,'legacy');
  generated.config.mcp.servers.openchess.codemode=false; // documented test direct-tool mode only
  const config={...generated.config,autoupdate:false,model:'fixture/mock',providers:{fixture:{name:'Deterministic isolated fixture',env:['OC_FIXTURE_KEY'],package:'@opencode/ai/providers/openai-compatible',settings:{baseURL,encoding:'none'},models:{mock:{name:'Deterministic mock',limit:{context:128000,output:12000},tool_call:true}}}},
    policies:[{action:'provider.use',resource:'*',effect:'deny'},{action:'provider.use',resource:'fixture',effect:'allow'}],
    permissions:[{action:'*',resource:'*',effect:'deny'},...toolIds.map(name=>({action:'openchess_'+name,resource:'*',effect:'allow'}))]};
  writeFileSync(join(project,'opencode.json'),JSON.stringify(config,null,2),{mode:0o600});
  const port=await reservePort(),url=`http://127.0.0.1:${port}`;
  daemon=spawn(binary,['serve','--hostname','127.0.0.1','--port',String(port)],{cwd:project,env,stdio:['ignore','pipe','pipe']});
  for(const stream of [daemon.stdout,daemon.stderr])stream.on('data',buf=>{serverLog=(serverLog+buf.toString()).slice(-10000);});
  let connected=false;
  for(let i=0;i<10;i++){
    try{const result=await run(binary,['--server',url,'mcp','list'],{cwd:project,env,timeout:10000,maxBuffer:1024*1024});if(/openchess\s+connected/i.test(result.stdout+' '+result.stderr)){connected=true;break;}}
    catch{}if(daemon.exitCode!==null)break;await delay(500);
  }
  assert.equal(connected,true,'OpenCode discovery did not report openchess connected');
  const result=await run(binary,['--server',url,'run','--model','fixture/mock','--archived','--title','Isolated OpenChess QA','Use the configured OpenChess tools to learn the first lesson and inspect the synthetic career fixture.'],{cwd:project,env,timeout:70_000,maxBuffer:3*1024*1024});
  assert.equal(providerFailure,undefined,providerFailure);assert.match(result.stdout,new RegExp(marker));
  assert.deepEqual(verified,['learning-start','learning-move','import','career']);
  console.log(JSON.stringify({client:version.stdout.trim(),candidate:root,actualDiscovery:connected,observedMcpToolNames:toolIds.map(x=>'openchess_'+x),verifiedToolResults:verified,providerRequests,
    boundary:'Actual OpenCode CLI and local MCP transport; scripted loopback provider, fixture data and no live model or credentials.'},null,2));
}catch(error){
  // Keep logs local; only bounded messages (never opaque lesson or server tokens).
  const safe=String(error.message).replaceAll(password,'[redacted]').replace(/oclearn1\.[A-Za-z0-9_.-]+/g,'[continuation]').slice(0,1300);
  console.error('OpenCode qualification did not complete:',safe,'providerFailure:',providerFailure??'none','requests:',providerRequests,'verified phases:',verified.join(','));
  if(process.env.OPENCHESS_QA_LOCAL_LOGS)writeFileSync(process.env.OPENCHESS_QA_LOCAL_LOGS,serverLog.replaceAll(password,'[redacted]').replace(/oclearn1\.[A-Za-z0-9_.-]+/g,'[continuation]'),{mode:0o600});
  process.exitCode=1;
}finally{await stopProcess(daemon);await new Promise(r=>{provider.close(r);provider.closeAllConnections();});rmSync(dir,{recursive:true,force:true});}
