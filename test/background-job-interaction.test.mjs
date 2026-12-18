import test from 'node:test';
import assert from 'node:assert/strict';
import {z} from 'zod';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';

const fen='7k/5K2/6Q1/8/8/8/8/8 w - - 0 1';
const pgn='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const deferred=()=>{let resolve;return {promise:new Promise(r=>{resolve=r}),resolve};};
const registerFixture=(registerTool,{name,cost='light',run=()=>({summary:'OK'})})=>registerTool({
 name,title:name,description:'Controlled admission test only.',inputSchema:z.strictObject({}),cost,run
});
async function open(params,t){
 const server=createConsumerHttp(params);
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
 const client=new Client({name:'controlled background interaction',version:'1'});
 await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
 t.after(async()=>{await client.close();await new Promise(r=>{server.close(r);server.closeAllConnections()});});
 return (name,args={})=>client.callTool({name,arguments:args});
}

test('base review, training and extension engine distinguish occupied capacity from exhausted quota',async t=>{
 const networkStarted=deferred(),networkEnd=deferred(),engineStarted=deferred(),engineEnd=deferred();
 const extension={register({registerTool}){
  registerFixture(registerTool,{name:'fixture_hold_network',cost:'network',run:async()=>{networkStarted.resolve();await networkEnd.promise;return {summary:'OK'};}});
  registerFixture(registerTool,{name:'fixture_hold_engine',cost:'engine',run:async()=>{engineStarted.resolve();await engineEnd.promise;return {summary:'OK'};}});
  registerFixture(registerTool,{name:'fixture_engine_query',cost:'engine'});
  registerFixture(registerTool,{name:'fixture_light_query'});
 }};
 const ask=await open({extension,reviewsPerMinute:2,maxConcurrentReviews:1,now:()=>0},t);
 const base=()=>ask('analyze_offline_position',{fen,permitted:true});
 const training=()=>ask('play_training_turn',{moves:[],move:'e2e4',permitted:true});
 const engine=()=>ask('fixture_engine_query');
 const light=()=>ask('fixture_light_query');
 const verifyOccupied=async()=>{
  for(const query of [base,training,engine]){
   const r=await query();assert.ok(r.isError);assert.match(r.content[0].text,/temporarily busy.*Retry in a few seconds/);
   assert.doesNotMatch(r.content[0].text,/Wait one minute|quota|rate limit/);
  }
  assert.ok(!(await light()).isError,'ordinary non-engine work stays admitted');
 };
 let network,hold;
 try{
  network=ask('fixture_hold_network');await networkStarted.promise;
  await verifyOccupied();networkEnd.resolve();assert.ok(!(await network).isError);
  hold=ask('fixture_hold_engine');await engineStarted.promise;
  await verifyOccupied();engineEnd.resolve();assert.ok(!(await hold).isError);
  // No rejected occupancy attempt consumed a minute token. After the genuine
  // second admission succeeds, a fixed clock prevents refill by design.
  assert.ok(!(await engine()).isError);
  for(const query of [base,training,engine]){
   const r=await query();assert.ok(r.isError);assert.match(r.content[0].text,/limit.*Wait one minute/);
   assert.doesNotMatch(r.content[0].text,/temporarily busy|Retry in a few seconds/);
  }
  assert.ok(!(await light()).isError);
 }finally{networkEnd.resolve();engineEnd.resolve();if(network)await network;if(hold)await hold;}
});

test('plain text active job cadence and legacy token extraction remain useful without structuredContent',async t=>{
 const archiveToken='A'.repeat(43);
 const sync={kind:'career-history-job',jobToken:archiveToken,status:'running',pollAfterSeconds:5,summary:'Synchronization running: 12 committed games.'};
 const noExternal=()=>{throw Error('No source or engine page permitted in this controlled formatting test.');};
 const progress={kind:'career-engine-progress',ready:true,archiveRevision:1,archiveSnapshot:100,selectedGames:20,
  completedPages:0,completedScannedGames:0,matchingGamesSeen:0,matchingDecisionsSeen:0,sampledDecisionsInScan:0,measuredGames:0,uniqueMeasuredDecisions:0,finishedPageScan:false};
 const jobs={start:noExternal,status:noExternal,cancel:noExternal,archiveStart:noExternal,archiveStatus:()=>sync,archiveResume:noExternal,archiveRefresh:noExternal,archiveCancel:noExternal,archiveReport:noExternal,archiveDelete:noExternal,
 archiveEvidence:noExternal,archiveEngineProgress:()=>progress,archiveRecordEnginePage:noExternal};
 const overnight=createOvernightConsumerExtension({publicHistoryJobs:jobs,publicHistoryEngine:true,learningSecret:'ephemeral controlled job-text test'});
 const extension={...overnight,register(ctx){overnight.register(ctx);registerFixture(ctx.registerTool,{name:'fixture_consume_quota',cost:'engine'});}};
 const ask=await open({extension,reviewsPerMinute:1,now:()=>0},t);
 // Exhaust real service admission without starting an actual engine: these
 // controller-format tests verify genuine MCP response shape on waiting jobs.
 assert.ok(!(await ask('fixture_consume_quota')).isError);
 const started=await ask('start_chess_game_review',{pgn,permitted:true});
 assert.ok(!started.isError);assert.equal(started.structuredContent.pollAfterSeconds,5);
 const token=started.structuredContent.reviewJobToken;
 const legacyPrefix='For the assistant: preserve the exact private review job token; do not display it. ';
 const legacy=started.content.map(x=>x.text).find(x=>x.startsWith(legacyPrefix))?.slice(legacyPrefix.length);
 assert.equal(legacy,token);assert.match(token,/^[A-Za-z0-9_-]{43}$/);
 assert.doesNotMatch(started.content[0].text,new RegExp(token));
 assert.ok(started.content.slice(1).some(x=>x.text===legacyPrefix+token));
 assert.match(started.content[0].text,/Check status again in about 5 seconds or later when useful/);
 const polled=await ask('get_chess_game_review_status',{reviewJobToken:legacy});
 assert.ok(!polled.isError);assert.equal(polled.structuredContent.reviewJobToken,token);
 assert.match(polled.content[0].text,/discuss other chess questions/);
 assert.doesNotMatch(polled.content[0].text,new RegExp(token));
 const paused=await ask('control_chess_game_review',{reviewJobToken:legacy,action:'pause'});
 assert.equal(paused.structuredContent.status,'paused');assert.equal(paused.structuredContent.pollAfterSeconds,null);
 assert.doesNotMatch(paused.content[0].text,/Check status again/);
 assert.ok(paused.content.slice(1).some(x=>x.text===legacyPrefix+token));
 const cancelled=await ask('control_chess_game_review',{reviewJobToken:legacy,action:'cancel'});
 assert.equal(cancelled.structuredContent.status,'cancelled');assert.doesNotMatch(cancelled.content[0].text,/Check status again/);

 const synced=await ask('get_full_chess_history_status',{jobToken:archiveToken});
 assert.ok(!synced.isError);assert.match(synced.content[0].text,/12 committed games.*\nCheck status again in about 5 seconds/);
 const career=await ask('start_full_history_analysis',{jobToken:archiveToken,positionFocus:{phase:'opening',clockBand:'below',clockThresholdSeconds:60},permitted:true,maxPages:1,maxGames:4});
 assert.ok(!career.isError);assert.equal(career.structuredContent.pollAfterSeconds,5);
 const k=career.structuredContent.careerAnalysisJobToken;
 assert.match(career.content[0].text,/Check status again in about 5 seconds/);
 assert.doesNotMatch(career.content[0].text,new RegExp(k));
 assert.ok(career.content.slice(1).some(x=>x.text.includes(k)));
 const resumed=await ask('get_full_history_analysis_status',{careerAnalysisJobToken:k});
 assert.ok(!resumed.isError);assert.match(resumed.content[0].text,/Check status again in about 5 seconds/);
 const stopped=await ask('control_full_history_analysis',{careerAnalysisJobToken:k,action:'stop'});
 assert.equal(stopped.structuredContent.status,'stopped');assert.equal(stopped.structuredContent.pollAfterSeconds,null);assert.doesNotMatch(stopped.content[0].text,/Check status again/);
});
