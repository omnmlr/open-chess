import test from 'node:test';
import assert from 'node:assert/strict';
import {readCurrentCoachingReport,currentQuickHistoryArgs,buildPlayAndReviewPlan} from '../src/current-coaching-scope.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
const NOW=Date.UTC(2026,11,19),DAY=86400000;
const archive={complete:true,snapshotAt:NOW,imported:100,providerRecordsSeen:100,lastCompletedAt:NOW,status:'complete',dateBasis:'game-ended'};
const result=(n,coverage=archive)=>({kind:'career-insights',coverage:{eligibleGames:n},archiveCoverage:coverage});
test('active current coaching is recent, with unchanged time-class filters',async()=>{
 const calls=[];
 const r=await readCurrentCoachingReport({purpose:'current-coaching',now:NOW,filters:{timeClasses:['blitz'],color:'white'},readReport:async f=>{calls.push(f);return result(20);}});
 assert.deepEqual(calls,[{timeClasses:['blitz'],color:'white',from:NOW-30*DAY,through:NOW}]);
 assert.equal(r.coachingScope.expanded,false);assert.equal(r.coachingScope.selectedGames,20);
 assert.match(r.coachingScope.summary,/2026-11-19/);
});
test('sparse complete archive expands once; explicit and incomplete do not',async()=>{
 const calls=[];
 const r=await readCurrentCoachingReport({purpose:'current-coaching',now:NOW,readReport:async f=>{calls.push(f);return result(calls.length===1?4:14);}});
 assert.equal(calls.length,2);assert.equal(calls[1].from,NOW-90*DAY);
 assert.equal(r.coachingScope.expanded,true);assert.equal(r.coachingScope.initialGames,4);assert.equal(r.coachingScope.selectedGames,14);
 for(const [filters,coverage] of [[{from:NOW-DAY},archive],[{}, {...archive,complete:false}]]){
  let count=0;const small=await readCurrentCoachingReport({purpose:'current-coaching',now:NOW,filters,readReport:async()=>{count++;return result(2,coverage);}});
  assert.equal(count,1);assert.equal(small.coachingScope.expanded,false);assert.equal(small.coachingScope.sparse,true);
 }
});
test('archive changes cannot silently replace initial committed snapshot',async()=>{
 let called=0;
 const r=await readCurrentCoachingReport({purpose:'current-coaching',now:NOW,readReport:async()=>++called===1?result(4):result(12,{...archive,imported:101})});
 assert.equal(r.coverage.eligibleGames,4);assert.equal(r.coachingScope.blockedExpansion,true);
});
test('lifetime report untouched; quick coaching gets dates but respects explicit bounds',async()=>{
 const original=result(100);assert.equal(await readCurrentCoachingReport({readReport:async()=>original}),original);
 const input={platform:'chess.com',username:'abc',latestLimit:40,permitted:true};
 assert.deepEqual(currentQuickHistoryArgs({...input,purpose:'current-coaching'},NOW),{...input,since:NOW-30*DAY,through:NOW});
 assert.deepEqual(currentQuickHistoryArgs({...input,purpose:'current-coaching',since:NOW-DAY},NOW),{...input,since:NOW-DAY});
 assert.deepEqual(currentQuickHistoryArgs(input,NOW),input);
});
test('simple improvement plan preserves chosen play or leaves ratio flexible',()=>{
 const a=buildPlayAndReviewPlan({minutes:40,playMinutes:30});
 assert.equal(a.playMinutes,30);assert.equal(a.remainingMinutes,10);assert.ok(a.actions.length<=3);
 assert.equal(a.actions[0].kind,'play');assert.match(a.actions[1].action,/verify/);
 const b=buildPlayAndReviewPlan({minutes:10});assert.equal(b.playMinutes,null);assert.match(b.summary,/no fixed/);
 assert.ok(!buildPlayAndReviewPlan({minutes:10,playMinutes:0}).actions.some(x=>x.kind==='play'));
 assert.throws(()=>buildPlayAndReviewPlan({minutes:10,playMinutes:11}),TypeError);
});
test('actual registered plan and quick scope carry new behavior without new tools',async()=>{
 let observed;
 const noop=()=>{throw Error('unused');};
 const ext=createOvernightConsumerExtension({learningSecret:'x'.repeat(40),publicHistoryJobs:{start:args=>{observed=args;return {status:'complete',summary:'test'};},status:noop,cancel:noop}});
 const tools=new Map();
 try{
  ext.register({registerResource:()=>{},registerTool:t=>tools.set(t.name,t)});
  const plan=tools.get('plan_chess_training');
  const p=await plan.run({minutes:40,playAndReview:true,playMinutes:30},{});
  assert.equal(p.kind,'coaching-play-and-review-plan');assert.ok(p.actions.length<=3);
  assert.match(plan.textResult(p),/30 minutes reserved/);
  await tools.get('analyze_public_chess_history').run({purpose:'current-coaching',platform:'chess.com',username:'abc',latestLimit:20,permitted:true},{});
  assert.ok(observed.through-observed.since===30*DAY);assert.equal(observed.purpose,undefined);
 }finally{ext.close();}
});

test('conversation summary retains exact coaching scope and terminal evaluation bands',async()=>{
 const {projectCareerSummary}=await import('../src/career-summary.mjs');
 const report={kind:'career-insights',coverage:{eligibleGames:10},overall:{engine:{terminalFlagContext:{total:10,measured:9,alreadyLosing:7,competitive:1,favorable:1,uncertain:1},longThinkExamples:[{ply:25,context:{assessment:'insufficient-evidence-to-judge-time-allocation'}}]},clock:{longestObservedMoves:[]}},coachingScope:{requestedFilters:{from:1,through:100},selectedGames:10},pools:[]};
 const summary=projectCareerSummary(report);
 assert.deepEqual(summary.coachingScope,report.coachingScope);
 assert.deepEqual(summary.overall.engine.terminalFlagContext,report.overall.engine.terminalFlagContext);
 assert.deepEqual(summary.overall.engine.longThinkExamples,report.overall.engine.longThinkExamples);
});

test('registered archive current-coaching path uses exactly scoped helper filters and retains terminal categories',async()=>{
 const calls=[];
 const noop=()=>{throw Error('unused');};
 const jobs={start:noop,status:noop,cancel:noop,archiveStart:noop,archiveStatus:noop,archiveResume:noop,archiveRefresh:noop,archiveCancel:noop,archiveDelete:noop,
  archiveReport:({jobToken,filters,...rest})=>{assert.equal(Object.keys(rest).length,0);calls.push(filters);return {...result(calls.length===1?3:12),overall:{games:calls.length===1?3:12,engine:{terminalFlagContext:{total:10,measured:9,alreadyLosing:7,competitive:1,favorable:1,uncertain:1}}},pools:[]};}};
 const ext=createOvernightConsumerExtension({learningSecret:'z'.repeat(40),publicHistoryJobs:jobs,enablePurposeVisuals:false});
 const tools=new Map();
 try{
  ext.register({registerResource:()=>{},registerTool:t=>tools.set(t.name,t)});
  const tool=tools.get('analyze_full_chess_history');
  const r=await tool.run({jobToken:'x'.repeat(43),purpose:'current-coaching',filters:{timeClasses:['rapid']}},{});
  assert.equal(calls.length,2);assert.deepEqual(calls[1],r.coachingScope.requestedFilters);
  assert.equal(calls[1].through-calls[1].from,90*DAY);
  assert.deepEqual(calls[1].timeClasses,['rapid']);assert.equal(r.coachingScope.selectedGames,12);
  assert.equal(r.overall.engine.terminalFlagContext.alreadyLosing,7);
  assert.match(tool.textResult(r),/7 already losing, 1 competitive, 1 favorable, 1 unknown/);
  assert.match(tool.textResult(r),/not causes/);
 }finally{ext.close();}
});

test('flag-loss filter crosses actual tool and helper boundaries; local PGN rejects it',async t=>{
 const {createCareerArchive}=await import('../src/career-archive.mjs');
 const {createPublicHistoryServer}=await import('../src/consumer-public-history.mjs');
 const {createConsumerHttp}=await import('../src/consumer-http.mjs');
 const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
 const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
 const noop=()=>{throw Error('provider/network not permitted');};
 const archive=createCareerArchive({fetchImpl:noop});const {jobToken}=archive.startLocal({player:'Learner',permitted:true});
 const pgn=(opponent,day,result,termination,moves)=>`[Event "Authored flag cohort"]
[Site "Test"]
[Date "2026.12.${day}"]
[Round "${day}"]
[White "Learner"]
[Black "${opponent}"]
[Result "${result}"]
[TimeControl "180+2"]
[Termination "${termination}"]

${moves} ${result}

`;
 const input=pgn('Other A','15','0-1','Time forfeit','1. e4 e5 2. Nf3 Nc6')+pgn('Other B','16','0-1','Normal','1. d4 d5 2. c4 e6')+pgn('Other C','17','1-0','Time forfeit','1. c4 e5 2. Nc3 Nf6');
 archive.appendPgn(jobToken,input);archive.finishLocal(jobToken);
 const helper=createPublicHistoryServer({fetchCareerHistory:noop,buildCareerReport:noop,allowEngineEvidence:true,careerArchive:archive});
 const listen=server=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const close=server=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
 let consumer,client;const calls=[];
 try{
  try{await listen(helper);}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback unavailable');return;}throw e;}
  const request=async(action,args)=>{
   calls.push([action,args]);
   return fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});
  };
  const invoke=action=>async args=>{const res=await request(action,args);assert.equal(res.status,200);return res.json();};
  const jobs={start:noop,status:noop,cancel:noop,archiveStart:noop,archiveStatus:noop,archiveResume:noop,archiveRefresh:noop,archiveCancel:noop,archiveDelete:noop,
   archiveReport:invoke('report'),archiveInvestigate:invoke('investigate'),archiveEngineProgress:invoke('engineProgress'),archiveEvidence:invoke('evidence')};
  consumer=createConsumerHttp({extension:createOvernightConsumerExtension({publicHistoryJobs:jobs,enablePurposeVisuals:false,publicHistoryEngine:true})});
  await listen(consumer);client=new Client({name:'flag scope test',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+consumer.address().port+'/mcp')));
  const listed=(await client.listTools()).tools;
  const inspect=name=>listed.find(x=>x.name===name);
  for(const name of ['investigate_full_chess_history','analyze_full_history_positions'])assert.match(inspect(name).description,/timeForfeitLoss/);
  const filters={from:Date.UTC(2026,11,14),through:Date.UTC(2026,11,18),timeClasses:['blitz'],timeForfeitLoss:true};
  const flag=await client.callTool({name:'investigate_full_chess_history',arguments:{jobToken,filters,focus:'clock'}});
  assert.ok(!flag.isError);assert.equal(flag.structuredContent.overall.games,1);
  assert.match(flag.content[0].text,/not the whole archive/);
  assert.deepEqual(calls.at(-1)[1].filters,filters);
  const edge=await request('engineProgress',{jobToken,filters});assert.equal(edge.status,200);assert.equal((await edge.json()).selectedGames,1);
  const page=await request('evidence',{jobToken,filters,limit:4});assert.equal(page.status,200);assert.equal((await page.json()).entries.length,1);
  const general=await request('report',{jobToken,filters:{from:filters.from,through:filters.through,timeClasses:filters.timeClasses}});
  assert.equal(general.status,200);assert.equal((await general.json()).coverage.eligibleGames,3);
  for(const action of ['report','investigate','engineProgress','evidence']){
   const invalid=await request(action,{jobToken,filters:{timeForfeitLoss:false},...(action==='evidence'?{limit:4}:{})});assert.equal(invalid.status,400,action);
  }
  const local=await client.callTool({name:'analyze_chess_history',arguments:{pgn:input,player:'Learner',permitted:true,filters}});
  assert.ok(local.isError,'archive-only filter must not leak into local PGN schema');
  const mixed=await client.callTool({name:'show_career_overview',arguments:{pgn:input,player:'Learner',permitted:true,filters}});
  assert.ok(mixed.isError,'mixed surface rejects unsupported flag filter for local PGN');
 }finally{
   if(client)await client.close();if(consumer?.listening)await close(consumer);if(helper.listening)await close(helper);else archive.close();
 }
});
