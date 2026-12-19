#!/usr/bin/env node
// One synthetic wave per process; no internet calls or existing archives.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,mkdtempSync,rmSync} from 'node:fs';
import {once} from 'node:events';
import {Chess} from 'chess.js';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {fetchCareerHistory} from '../src/career-history.mjs';
import {buildCareerReport} from '../src/career.mjs';
import {resolvePublicGame} from '../src/public-game-resolver.mjs';

const participants=Number(process.argv[2]??1), scenario=process.argv[3]??'healthy', offset=Number(process.argv[4]??0);
const enginePath=process.env.OPENCHESS_STOCKFISH;
assert.ok(process.platform==='linux'&&[1,2,5,10,20].includes(participants)&&
  ['healthy','rate-limit','timeout','reconnect'].includes(scenario)&&Number.isInteger(offset)&&offset>=0&&offset<8&&isAbsolute(enginePath??''),
  'Usage: OPENCHESS_STOCKFISH=/trusted/stockfish node scripts/benchmark-consumer-mixed-fixtures.mjs 1|2|5|10|20 healthy|rate-limit|timeout|reconnect [0..7 route offset]');
assert.ok(scenario!=='timeout'||(participants===1&&offset===2),
  'Timeout qualification requires a single short game lookup: 1 timeout 2.');
const clk=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}));
const fixtureDate=Date.UTC(2020,0,1);
const mateFen='r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 2 4';
const pgn=(player,round)=>'[Event "Load fixture"]\n[White "'+player+'"]\n[Black "FixtureOpponent"]\n[Round "'+round+'"]\n[UTCDate "2020.01.02"]\n[TimeControl "300+0"]\n[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';
const many=240, small=4;
const size=player=>player.endsWith('large')?many:small;
const read=(path)=>{try{return readFileSync(path,'utf8').trim();}catch{return null;}};
const stat=(pid)=>read('/proc/'+pid+'/stat')?.split(') ').at(-1).split(' ');
const kb=(pid)=>Number(read('/proc/'+pid+'/status')?.match(/^VmRSS:\s+(\d+)/m)?.[1]??0);
function usage(){
  const parent=stat(process.pid)??[];
  const listed=read('/proc/'+process.pid+'/task/'+process.pid+'/children');
  const children=listed===null?readdirSync('/proc').filter(id=>/^\d+$/.test(id)&&
    read('/proc/'+id+'/status')?.match(/^PPid:\s+(\d+)/m)?.[1]===String(process.pid)):
    listed.split(/\s+/).filter(x=>/^\d+$/.test(x));
  return {rss:kb(process.pid)+children.reduce((n,id)=>n+kb(id),0),subprocesses:children.length,
    stockfishChildren:children.filter(id=>/^Name:\s+stockfish/i.test(read('/proc/'+id+'/status')??'')).length,
    parent:(Number(parent[11])+Number(parent[12]))/clk,
    reaped:(Number(parent[13])+Number(parent[14]))/clk};
}

let providerCalls=0, providerActive=0, peakProvider=0, faultUsed=false, providerTimeoutAborted=false, fixtureViolations=0;
async function fixtures(url,{method,signal}={}){
  let u;try{u=new URL(url);}catch{fixtureViolations++;throw Error('Unexpected fixture URL');}
  const chess=/^\/pub\/player\/(test[a-z]+)\/games\/(archives|2020\/01)$/u.exec(u.pathname);
  const lichess=/^\/api\/games\/user\/(test[a-z]+)$/u.exec(u.pathname);
  if(method!=='GET'||!((u.origin==='https://api.chess.com'&&chess)||(u.origin==='https://lichess.org'&&lichess))){
    fixtureViolations++;throw Error('No provider network or unexpected fixture pathname permitted');
  }
  providerCalls++; providerActive++; peakProvider=Math.max(providerActive,peakProvider);
  try{
    if(!faultUsed){
      faultUsed=true;
      if(scenario==='rate-limit')return new Response(null,{status:429,headers:{'retry-after':'60'}});
      if(scenario==='timeout'){
        try{await sleep(60_000,undefined,{signal});}
        catch(error){providerTimeoutAborted=signal?.aborted===true;throw error;}
      }
    }
    await sleep(65,undefined,{signal});
    if(chess){
      const [,player,part]=chess;
      const base=u.origin+'/pub/player/'+player+'/games';
      if(part==='archives')return Response.json({archives:[base+'/2020/01']});
      const games=Array.from({length:size(player)},(_,i)=>({
        rules:'chess',url:'https://www.chess.com/game/live/'+(i+1),end_time:fixtureDate/1000+90000+i,
        time_control:'300',time_class:'blitz',rated:true,pgn:pgn(player,i+1),
        white:{username:player,rating:1500,result:'win'},black:{username:'FixtureOpponent',rating:1400,result:'checkmated'}
      }));
      return Response.json({games});
    }
    const player=lichess[1], upper=Number(u.searchParams.get('until')??Infinity), lower=Number(u.searchParams.get('since')??0), max=Number(u.searchParams.get('max')??100);
    const rows=Array.from({length:size(player)},(_,i)=>({
      id:(i+1).toString(36).padStart(8,'0'),status:'mate',variant:'standard',
      createdAt:fixtureDate+90000000+i*1000,lastMoveAt:fixtureDate+90001000+i*1000,perf:'blitz',speed:'blitz',rated:true,
      pgn:pgn(player,i+1)
    })).filter(row=>row.createdAt>lower&&row.createdAt<upper).reverse().slice(0,max);
    return new Response(rows.map(x=>JSON.stringify(x)).join('\n')+(rows.length?'\n':''),{headers:{'content-type':'application/x-ndjson'}});
  }finally{providerActive--;}
}

const dir=mkdtempSync(join(tmpdir(),'oc-mix-'));
const socketPath=join(dir,'history.sock');
const tcpBridge=process.env.OPENCHESS_BENCHMARK_LOOPBACK_BRIDGE==='1';
const bridgeKey=Symbol.for('openchess.test.only.history-port');
const helperModule=new URL('../src/consumer-public-history.mjs',import.meta.url);
async function loadHelper(){
  if(!tcpBridge)return import(helperModule);
  // Keep the real private client's serialization, response decoding and
  // deadlines. Only replace its socket destination with our fixture listener.
  const shim='data:text/javascript,'+encodeURIComponent(
    "import {request as raw} from 'node:http';export * from 'node:http';"+
    "export function request({socketPath,...opts},cb){"+
    "const port=globalThis[Symbol.for('openchess.test.only.history-port')];"+
    "if(!Number.isInteger(port)||port<1||typeof socketPath!=='string')throw Error('Loopback test bridge unavailable');"+
    "return raw({...opts,host:'127.0.0.1',port},cb);}");
  const hook=registerHooks({resolve(spec,context,next){
    return spec==='node:http'&&context.parentURL===helperModule.href?{url:shim,shortCircuit:true}:next(spec,context);
  }});
  try{return await import(helperModule);}
  finally{hook.deregister();}
}
let helper, consumer, extension, archive, timer, serial=0;
const started=performance.now();
const stats={}; let peakRss=0,peakDirectChildren=0,peakStockfishChildren=0;
function sample(){const a=usage();peakRss=Math.max(peakRss,a.rss);peakDirectChildren=Math.max(peakDirectChildren,a.subprocesses);peakStockfishChildren=Math.max(peakStockfishChildren,a.stockfishChildren);}
function measure(tool,start,classification){
  const r=stats[tool]??={elapsed:{},outcomes:{}};
  (r.elapsed[classification]??=[]).push(performance.now()-start);
  r.outcomes[classification]=(r.outcomes[classification]??0)+1;
}
function hasVerifiedEngineLine(result,tool){
  if(!/Stockfish/i.test(result.engine??'')||!result.coverage?.analyzedPlies?.length||
      (tool==='review_completed_game'&&result.coverage.plies!==7))return false;
  return Array.isArray(result.positions)&&result.positions.some(row=>{
    if(typeof row.fen!=='string'||!Array.isArray(row.variation)||row.variation.length===0)return false;
    try{
      const board=new Chess(row.fen);
      for(const san of row.variation)if(!board.move(san,{strict:true}))return false;
      return true;
    }catch{return false;}
  });
}
const jobs=[
  ['start_full_chess_history',{platform:'chess.com',username:'testlarge',permitted:true},'get_full_chess_history_status','archive'],
  ['start_full_chess_history',{platform:'lichess',username:'testsmall',permitted:true},'get_full_chess_history_status','archive'],
  ['find_completed_chess_game',{platform:'chess.com',username:'testsmall',game:'live/1',yearMonth:'2020-01',permitted:true},'get_completed_chess_game_status','game'],
  ['analyze_offline_position',{fen:mateFen,permitted:true},null,'engine'],
  ['review_completed_game',{pgn:pgn('testsmall',1),permitted:true},null,'engine'],
  ['analyze_public_chess_history',{platform:'chess.com',username:'testlarge',latestLimit:12,permitted:true},'get_public_chess_history','quick'],
  ['start_personal_practice',{player:'testsmall',pgn:"[Event \"Defense fixture\"]\n[White \"testsmall\"]\n[Black \"FixtureOpponent\"]\n[Result \"0-1\"]\n\n1. f3 e5 2. g4 Qh4# 0-1",permitted:true},null,'personal-practice'],
  ['start_practice',{},null,'light']
];

try{
  const {createPublicHistoryServer,createPublicHistoryJobClient}=await loadHelper();
  archive=createCareerArchive({path:join(dir,'fixture.sqlite'),fetchImpl:fixtures,maxBytes:16*1024*1024});
  helper=createPublicHistoryServer({fetchCareerHistory:a=>fetchCareerHistory({...a,fetchImpl:fixtures}),buildCareerReport,careerArchive:archive,
    resolvePublicGame:(a,ctx)=>resolvePublicGame(a,{...ctx,fetchImpl:fixtures}),allowEngineEvidence:true});
  if(tcpBridge)helper.listen(0,'127.0.0.1');else helper.listen(socketPath);
  await once(helper,'listening');
  if(tcpBridge)globalThis[bridgeKey]=helper.address().port;
  const publicHistoryJobs=createPublicHistoryJobClient({socketPath,allowArchive:true,allowGame:true});
  extension=createOvernightConsumerExtension({learningSecret:'x'.repeat(40),publicHistoryJobs,publicHistoryEngine:true});
  consumer=createConsumerHttp({extension,enginePath,maxConcurrentReviews:1,reviewNodes:6000,trainingNodes:8000,positionCacheEntries:0});
  consumer.listen(0,'127.0.0.1');await once(consumer,'listening');
  const endpoint='http://127.0.0.1:'+consumer.address().port+'/mcp';
  async function call(name,args,{disconnect=false}={}){
    const begin=performance.now();
    try{
      const res=await fetch(endpoint,{method:'POST',signal:AbortSignal.timeout(disconnect?2:14_000),headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},
        body:JSON.stringify({jsonrpc:'2.0',id:++serial,method:'tools/call',params:{name,arguments:args}})});
      if(res.status===429){await res.body?.cancel();measure(name,begin,'http-quota');return null;}
      const body=await res.json();
      const data=body.result?.structuredContent;
      const msg=body.result?.content?.[0]?.text??'';
      const outcome=(data?.kind==='public-history-admission'?data.code:null)??data?.admission??(data?.status==='rate-limited'?'rate-limited':body.result?.isError?(/busy|limit/i.test(msg)?'busy':'error'):(body.error?'rpc-error':data?.status??data?.jobStatus??'reply'));
      measure(name,begin,outcome);
      return data&& !body.result.isError ?data:null;
    }catch(e){measure(name,begin,disconnect?'induced-disconnect':e?.name==='TimeoutError'?'transport-timeout':'transport-failure');return null;}
  }
  const listed=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:++serial,method:'tools/list'})}).then(r=>r.json());
  assert.equal(listed.result?.tools.length,65,'Fixture configuration must expose all 65 pilot tools.');
  const before=usage();sample();timer=setInterval(sample,20);timer.unref();
  const journeys=await Promise.all(Array.from({length:participants},async(_,idx)=>{
    const [tool,args,statusTool,kind]=jobs[(idx+offset)%jobs.length];
    const begin=performance.now();
    if(scenario==='reconnect'&&idx===0)await call('analyze_offline_position',{fen:mateFen,permitted:true},{disconnect:true});
    const first=await call(tool,args);
    if(!first)return {kind,terminal:'not-admitted',ms:performance.now()-begin};
    if(!statusTool){
      if(kind==='personal-practice'&&first.kind==='learning-step'&&first.personalPractice?.source==='verified-completed-game'){
        const result=await call('advance_learning',{session:first.session,action:'move',move:'g2g3'});
        return {kind,terminal:result?.feedback?.legal&&result.feedback.correct?'exercise-verified':'exercise-not-graded',ms:performance.now()-begin};
      }
      const terminal=kind==='engine'&&hasVerifiedEngineLine(first,tool)?'engine-complete':kind==='light'?'reply':kind==='personal-practice'?(first.kind==='personal-practice-unavailable'?'no-supported-exercise':'exercise-reply'):'unverified-engine';
      return {kind,terminal,ms:performance.now()-begin};
    }
    let response=first, token=response.jobToken;
    for(let i=0;i<12&&token&&['running','queued','waiting','waiting-provider'].includes(response.status??response.jobStatus);i++){
      await sleep(Math.max(5,Math.min(15,response.pollAfterSeconds??5))*1000);
      const next=await call(statusTool,{jobToken:token});if(next)response=next;
    }
    const terminal=response.status??response.jobStatus??(response.complete?'complete':'no-token');
    const imported=response.imported??response.coverage?.eligibleGames??null;
    if(terminal==='complete'){
      if(kind==='game')assert.deepEqual([response.game?.platform,response.game?.sourceId,response.game?.totalPlies],
        ['chess.com','live/1',7],'Completed game must be the requested exact legally replayed fixture.');
      else assert.equal(imported,kind==='quick'?args.latestLimit:size(args.username),'History must contain the expected completed fixture cohort.');
    }
    return {kind,terminal,imported,ms:performance.now()-begin};
  }));
  assert.equal(fixtureViolations,0,'The injected provider refused an unexpected route or HTTP method.');
  if(scenario==='timeout')assert.deepEqual([providerCalls,faultUsed,providerTimeoutAborted,journeys[0]?.terminal],
    [1,true,true,'timed-out'],'Expected induced provider abort and a terminal game timeout; do not report an unexercised fault.');
  sample();const after=usage();
  for(const r of Object.values(stats)){
    r.latencyByOutcome=Object.fromEntries(Object.entries(r.elapsed).map(([outcome,values])=>{
      values.sort((a,b)=>a-b);const at=p=>Math.round(values[Math.ceil(values.length*p)-1]);
      return [outcome,{samples:values.length,p50Ms:at(.5),p95Ms:at(.95),p99Ms:at(.99)}];
    }));delete r.elapsed;
  }
  console.log(JSON.stringify({participants,scenario,fixtures:true,logicalClientWorkflows:participants,authenticatedUsers:false,helperTransport:tcpBridge?'loopback-tcp-test-substitution':'unix-socket',routeOffset:offset,elapsedMs:Math.round(performance.now()-started),
    providerCalls,peakProvider,providerTimeoutAborted,sampledProcessAndDirectChildrenSumRssMiB:Math.round(peakRss/1024),peakDirectChildren,peakStockfishChildren,
    parentCpuSeconds:after.parent-before.parent,reapedChildCpuSeconds:after.reaped-before.reaped,
    cgroupMountRoot:{memoryMax:read('/sys/fs/cgroup/memory.max'),cpuMax:read('/sys/fs/cgroup/cpu.max'),processMembership:read('/proc/self/cgroup')},
    stats,journeys:journeys.map(x=>({...x,ms:Math.round(x.ms)}))},null,2));
}finally{
  clearInterval(timer);if(!consumer)extension?.close();
  if(consumer?.listening){consumer.closeAllConnections();await new Promise(resolve=>consumer.close(resolve));}
  if(helper?.listening){helper.closeAllConnections();await new Promise(resolve=>helper.close(resolve));}
  // Helper close starts archive close; wait for a running import to unwind.
  await archive?.waitForIdle();await archive?.close();
  if(tcpBridge)delete globalThis[bridgeKey];
  rmSync(dir,{recursive:true,force:true});
}
