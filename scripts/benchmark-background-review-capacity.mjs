// Isolated bounded workload, no public provider calls or private player data.
// Targets only an operator-started loopback stage. Uses actual MCP and SF.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const url=new URL(process.env.OPENCHESS_STAGE_URL||'http://127.0.0.1:18787/mcp');
assert.equal(url.protocol,'http:');assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/mcp');
const cgroup=readFileSync('/proc/self/cgroup','utf8').split('\n').find(s=>s.startsWith('0::'))?.slice(3);
const samplePath=cgroup?'/sys/fs/cgroup'+cgroup:'';
const stat=()=>{try{
 const kv=Object.fromEntries(readFileSync(samplePath+'/memory.stat','utf8').trim().split('\n').map(l=>{const [key,value]=l.split(' ');return [key,Number(value)];}));
 return {current:Number(readFileSync(samplePath+'/memory.current','utf8')),anon:kv.anon,file:kv.file,kernel:kv.kernel,inactiveFile:kv.inactive_file};
}catch{return null;}};
const memEvents=()=>{try{return readFileSync(samplePath+'/memory.events','utf8').trim().split('\n').reduce((o,s)=>{const [k,v]=s.split(' ');o[k]=Number(v);return o;},{});}catch{return null;}};
const ms=()=>Math.round(performance.now());
const sleep=n=>new Promise(r=>setTimeout(r,n));
const pageSize=Number(process.env.OPENCHESS_STAGE_PAGE_SIZE||8);assert.ok(Number.isSafeInteger(pageSize)&&pageSize>=1&&pageSize<=8);
const client=new Client({name:'OpenChess bounded mixed-workload benchmark',version:'1'});
const games=[
 {name:'Scholar mate',plies:7,pgn:'[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0'},
 {name:'Fool mate',plies:4,pgn:'[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1'},
 {name:'Public historical Reti–Tartakower 1910',plies:21,pgn:'[Result "1-0"]\n\n1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nf6 5. Qd3 e5 6. dxe5 Qa5+ 7. Bd2 Qxe5 8. O-O-O Nxe4 9. Qd8+ Kxd8 10. Bg5+ Kc7 11. Bd8# 1-0'},
];
const ask=async(name,args)=>client.callTool({name,arguments:args});
const data=r=>{assert.ok(!r.isError,r.content?.[0]?.text);assert.ok(r.structuredContent);return r.structuredContent;};
const jobs=[],foreground=[],timeline=[];let sampler,peak={},initial,eventsBefore;
try{
 await client.connect(new StreamableHTTPClientTransport(url));
 initial=stat();eventsBefore=memEvents();const startedAt=ms();
 sampler=setInterval(()=>{const s=stat();if(s)for(const [k,v] of Object.entries(s))peak[k]=Math.max(peak[k]??0,v??0);},150);
 for(const g of games){
  const r=data(await ask('start_chess_game_review',{pgn:g.pgn,pageSize,verifySpecialMoves:true,permitted:true}));
  assert.ok(r.reviewJobToken);jobs.push({...g,token:r.reviewJobToken,status:r.status,reviewed:0});
 }
 for(let i=0;i<26;i++){
  await sleep(6500);
  for(const job of jobs.filter(x=>x.status!=='complete')){
   const s=data(await ask('get_chess_game_review_status',{reviewJobToken:job.token}));
   assert.ok(s.reviewCoverage.reviewedPlies>=job.reviewed);
   job.status=s.status;job.reviewed=s.reviewCoverage.reviewedPlies;
   if(s.status==='complete'){assert.equal(job.reviewed,job.plies);job.completedMs=ms()-startedAt;}
   assert.ok(!['failed','partial','unavailable'].includes(s.status),s.summary);
  }
  if(foreground.filter(x=>x.ok).length<1){
   const t=ms();const r=await ask('analyze_offline_position',{fen:'7k/5K2/6Q1/8/8/8/8/8 w - - 0 1',permitted:true});
   foreground.push({ms:ms()-t,ok:!r.isError&&/^Stockfish/.test(r.structuredContent?.engine??''),error:r.isError?String(r.content[0].text):undefined});
  }
  timeline.push({ms:ms()-startedAt,jobs:jobs.map(x=>({status:x.status,reviewed:x.reviewed}))});
  if(jobs.every(x=>x.status==='complete'))break;
 }
 assert.ok(jobs.every(x=>x.status==='complete'),'not all bounded jobs completed');
 assert.ok(foreground.some(x=>x.ok),'foreground unable to obtain a reserved slot');
 const eventsAfter=memEvents();
 console.log(JSON.stringify({initialMemory:initial,peakMemory:peak,eventsBefore,eventsAfter,
   pageSize,stageCgroup:cgroup?true:false,elapsedMs:ms()-startedAt,
   jobs:jobs.map(({name,plies,reviewed,completedMs})=>({name,plies,reviewed,completedMs})),foreground,timeline}));
}finally{
 clearInterval(sampler);
 for(const j of jobs)try{await ask('control_chess_game_review',{reviewJobToken:j.token,action:'cancel'});}catch{}
 await client.close();
}
