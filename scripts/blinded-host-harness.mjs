// Private controlled assistant evaluation harness. This is real localhost MCP
// against OpenChess, not a named consumer app or a real-user educational trial.
// A model selects tools from the actual catalog. References keep ephemeral
// capabilities in this process instead of asking the evaluator to copy them.
import {randomBytes} from 'node:crypto';
import {appendFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
if(!enginePath)throw Error('Configure actual native Stockfish for this controlled harness.');
const server=createConsumerHttp({enginePath,reviewNodes:6000,reviewsPerMinute:12,
 extension:createOvernightConsumerExtension({learningSecret:randomBytes(32).toString('hex')})});
await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
const client=new Client({name:'Independent assistant evaluation harness',version:'1'});
await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
const results=new Map(), tracePath=process.env.OPENCHESS_HOST_QA_TRACE;
const privateKeys=new Set(['continuation','session','reviewJobToken','jobToken','visualReceipt']);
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
const tools=(await client.listTools()).tools;
const rl=createInterface({input:process.stdin,crlfDelay:Infinity});
console.log(JSON.stringify({ready:true,instructions:'Send JSON per line: {"op":"list"}, {"op":"schema","tool":"..."}, {"op":"call","tool":"...","args":{},"save":"resultName"}, {"op":"quit"}. To reuse an opaque value, use {"$ref":"resultName.structuredContent.continuation"} in the next arguments.'}));
try{
 for await(const line of rl){
  try{
   const q=JSON.parse(line);if(q.op==='quit')break;
   if(q.op==='list')console.log(JSON.stringify(tools.map(t=>({name:t.name,title:t.title,description:t.description,hasUi:Boolean(t._meta?.ui)}))));
   else if(q.op==='schema'){const found=tools.find(t=>t.name===q.tool);if(!found)throw Error('Unknown tool');console.log(JSON.stringify(found));}
   else if(q.op==='call'){
    const result=await client.callTool({name:q.tool,arguments:deref(q.args??{})});
    if(q.save){if(!/^[a-zA-Z0-9_-]{1,40}$/.test(q.save))throw Error('Bad result name');results.set(q.save,result);}
    const trace={at:new Date().toISOString(),tool:q.tool,isError:!!result.isError,kind:result.structuredContent?.kind??null,status:result.structuredContent?.status??null,coverage:result.structuredContent?.reviewCoverage??null,uiAdvertised:Boolean(tools.find(t=>t.name===q.tool)?._meta?.ui)};
    if(tracePath)appendFileSync(tracePath,JSON.stringify(trace)+'\n',{mode:0o600});
    console.log(JSON.stringify({trace,saved:q.save??null,text:sanitizedText(result),structuredContent:redact(result.structuredContent,'structuredContent')}));
   }else throw Error('Invalid operation');
  }catch(e){console.log(JSON.stringify({error:e.message}));}
 }
}finally{await client.close();await new Promise(r=>server.close(r));}
