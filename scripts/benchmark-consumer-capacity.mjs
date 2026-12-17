#!/usr/bin/env node
// Linux only: no network except a test-only loopback port, no DB or user inputs.
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync,existsSync,readdirSync} from 'node:fs';
import {createServer} from 'node:net';
import {arch,cpus,release} from 'node:os';
import {isAbsolute} from 'node:path';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {Chess} from 'chess.js';

const engine=process.env.OPENCHESS_STOCKFISH;
if(process.platform!=='linux'||!isAbsolute(engine??'')||!existsSync(engine)){
  console.error('Linux and an absolute OPENCHESS_STOCKFISH path to a trusted engine are required.');
  process.exit(1);
}
const ticks=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}));
const text=p=>{try{return readFileSync(p,'utf8').trim();}catch{return '';}};
const cpuprofile=text('/proc/self/status').match(/^Cpus_allowed_list:\s+(\S+)/m)?.[1];
function readProc(pid){
  const raw=text('/proc/'+pid+'/stat'), fields=raw.slice(raw.lastIndexOf(')')+2).split(' ');
  const kb=Number(text('/proc/'+pid+'/status').match(/^VmRSS:\s+(\d+)/m)?.[1]??0);
  return {kb,own: (Number(fields[11])+Number(fields[12]))||0,
    waited:(Number(fields[13])+Number(fields[14]))||0};
}
function proc(pid){
  const parent=readProc(pid);
  const path='/proc/'+pid+'/task/'+pid+'/children';
  const children=existsSync(path)?text(path).split(/\s+/).filter(x=>/^\d+$/.test(x)):
    // Some managed/minimal kernels don't expose task/children.
    readdirSync('/proc').filter(id=>/^\d+$/.test(id)&&
      text('/proc/'+id+'/status').match(/^PPid:\s+(\d+)/m)?.[1]===String(pid));
  return {rssKiB:parent.kb+children.reduce((sum,x)=>sum+readProc(x).kb,0),engineChildren:children.length,
    parentTicks:parent.own,waitedEngineTicks:parent.waited};
}
async function port(){
  const s=createServer();s.listen(0,'127.0.0.1');
  await once(s,'listening');const p=s.address().port;s.close();await once(s,'close');return p;
}
const board=new Chess();
const openings=board.moves({verbose:true}).slice(0,12).map(m=>m.after);
const position=fen=>['analyze_offline_position',{fen,permitted:true}];
const pgn='[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';
const review=['review_completed_game',{pgn,permitted:true}];
const train=['play_training_turn',{moves:[],move:'g1f3',permitted:true}];
let serial=0;
async function runCase({maxConcurrentReviews,profile,nodes,cacheEntries}){
  const p=await port(),base='http://127.0.0.1:'+p;
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('OPENCHESS_CONSUMER_')));
  const child=spawn(process.execPath,[fileURLToPath(new URL('../bin/openchess-consumer.mjs',import.meta.url))],
    {stdio:['ignore','ignore','inherit'],env:{...env,OPENCHESS_CONSUMER_PORT:String(p),
      OPENCHESS_CONSUMER_MAX_CONCURRENT_REVIEWS:String(maxConcurrentReviews),
      OPENCHESS_CONSUMER_POSITION_CACHE_ENTRIES:String(cacheEntries),
      OPENCHESS_CONSUMER_REVIEW_NODES:String(nodes),OPENCHESS_CONSUMER_TRAINING_NODES:String(nodes)}});
  const ended=once(child,'exit');
  let peak=0,maxEngineChildren=0,worker;
  let seenEngine=null;
  try{
    let ready=false;
    for(let i=0;i<60&&!ready&&child.exitCode===null;i++){
      try{ready=(await fetch(base+'/healthz',{signal:AbortSignal.timeout(200)})).ok;}catch{}
      if(!ready)await delay(50);
    }
    if(!ready)throw Error('Consumer did not start.');
    const call=async([name,args])=>{
      const t=performance.now();
      const r=await fetch(base+'/mcp',{method:'POST',signal:AbortSignal.timeout(13_000),
        headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},
        body:JSON.stringify({jsonrpc:'2.0',id:++serial,method:'tools/call',params:{name,arguments:args}})});
      const obj=await r.json(), data=obj.result?.structuredContent;
      const busy=r.status===429||Boolean(obj.result?.isError&&/limit|busy/.test(obj.result.content[0]?.text??''));
      const ok=Boolean(data?.engine&&!obj.result?.isError);
      if(ok){seenEngine=data.engine;if(!/Stockfish/i.test(seenEngine))throw Error('Not a Stockfish receipt.');}
      return {ms:performance.now()-t,ok,busy};
    };
    const start=proc(child.pid),t=performance.now();
    function sample(){
      const out=proc(child.pid);
      peak=Math.max(peak,out.rssKiB);
      maxEngineChildren=Math.max(maxEngineChildren,out.engineChildren);
    }
    sample();worker=setInterval(sample,15);
    const results=[];
    if(profile==='mixed-serial'){
      for(const request of [...openings.slice(0,3).map(position),review,train])
        results.push(await call(request));
    }else if(profile==='same-fen-serial'){
      for(let i=0;i<5;i++) results.push(await call(position(openings[0])));
    }else{
      for(let i=0;i<3;i++) results.push(...(await Promise.all(openings.slice(4*i,4*i+4).map(fen=>call(position(fen))))));
    }
    sample();
    const finish=proc(child.pid),elapsed=performance.now()-t;
    const ok=results.filter(x=>x.ok).map(x=>x.ms).sort((a,b)=>a-b);
    if(!ok.length||!maxEngineChildren||results.some(x=>!x.ok&&!x.busy))throw Error('Unexpected benchmark error.');
    const ms=(n)=>Math.round(n);
    return {profile,maxConcurrentReviews,nodes,cacheEntries,engine:seenEngine,
      successful:ok.length,busy:results.filter(x=>x.busy).length,elapsedMs:ms(elapsed),
      p50SuccessMs:ms(ok[Math.ceil(0.50*ok.length)-1]),p95SuccessMs:ms(ok[Math.ceil(0.95*ok.length)-1]),
      successMs:results.filter(x=>x.ok).map(x=>ms(x.ms)),
      approximatePeakSumRssMiB:Number((peak/1024).toFixed(1)),maxEngineChildrenObserved:maxEngineChildren,
      parentCpuSeconds:(finish.parentTicks-start.parentTicks)/ticks,
      reapedChildCpuSeconds:(finish.waitedEngineTicks-start.waitedEngineTicks)/ticks};
  }finally{
    clearInterval(worker);
    if(child.exitCode===null)child.kill('SIGTERM');
    await ended;
  }
}
const results=[];
for(const config of [
  {profile:'mixed-serial',nodes:6000,maxConcurrentReviews:1,cacheEntries:0},
  {profile:'mixed-serial',nodes:30000,maxConcurrentReviews:1,cacheEntries:0},
  {profile:'same-fen-serial',nodes:6000,maxConcurrentReviews:1,cacheEntries:16},
  {profile:'four-way',nodes:6000,maxConcurrentReviews:1,cacheEntries:0},
  {profile:'four-way',nodes:6000,maxConcurrentReviews:2,cacheEntries:0},
])results.push(await runCase(config));
console.log(JSON.stringify({system:{arch:arch(),kernel:release(),cpu:cpus()[0]?.model,
  cpuAffinity:cpuprofile,cpuQuotaV2:text('/sys/fs/cgroup/cpu.max')||null,
  memoryMaxV2:text('/sys/fs/cgroup/memory.max')||null,node:process.version},
  methodology:'Small synthetic loopback trials; engine processes are cold, RSS sum can double-count shared pages; /proc CPU is sampled with 1/CLK_TCK resolution. Run on target EC2 before extrapolating cost, capacity or SLO.',
  results},null,2));
