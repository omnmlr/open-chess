import test from 'node:test';
import assert from 'node:assert/strict';
import {z} from 'zod';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {registerConsumerExtensions} from '../src/consumer-extension-host.mjs';

async function open(t,params){
  const server=createConsumerHttp(params);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const client=new Client({name:'extension-host-test',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(()=>client.close());
  return client;
}
const schema=z.strictObject({mode:z.enum(['normal','secret','huge'])});
const fixture={register({registerResource,registerTool}){
  const uri='ui://openchess/extension-fixture.html';
  registerResource({name:'Fixture evidence',uri,title:'Fixture resource',asset:'review.html'});
  registerTool({name:'extension_fixture',title:'Fixture',description:'Transport only; not product functionality.',inputSchema:schema,resourceUri:uri,
    run:({mode})=>{if(mode==='secret')throw new Error('private canary');return {summary:'fixture',content:mode==='huge'?'x'.repeat(100_000):'small'};}});
  registerTool({name:'extension_engine_fixture',title:'Engine quota fixture',description:'Quota fixture only.',inputSchema:z.strictObject({permitted:z.literal(true)}),cost:'engine',run:()=>({summary:'ok'})});
}};
test('opt-in extension tool is discoverable, rejects malformed input and keeps unexpected exceptions private',async t=>{
  const c=await open(t,{extension:fixture,reviewsPerMinute:1});
  const tools=await c.listTools();
  assert.equal(tools.tools.filter(tool=>tool.name.startsWith('extension_')).length,2);
  const res=await c.readResource({uri:'ui://openchess/extension-fixture.html'});
  assert.equal(res.contents[0].mimeType,'text/html;profile=mcp-app');
  assert.ok((await c.callTool({name:'extension_fixture',arguments:{mode:'normal'}})).structuredContent);
  assert.ok((await c.callTool({name:'extension_fixture',arguments:{mode:'normal',unknown:true}})).isError);
  const secret=await c.callTool({name:'extension_fixture',arguments:{mode:'secret'}});
  assert.ok(secret.isError);
  assert.ok(!JSON.stringify(secret).includes('private canary'));
  assert.ok((await c.callTool({name:'extension_fixture',arguments:{mode:'huge'}})).isError);
  assert.ok((await c.callTool({name:'extension_engine_fixture',arguments:{permitted:true}})).structuredContent);
  const limited=await c.callTool({name:'extension_engine_fixture',arguments:{permitted:true}});
  assert.ok(limited.isError);assert.match(limited.content[0].text,/review limit/);
});
test('extension resource path cannot escape the bundled consumer assets',()=>{
  const server={registerResource(){throw Error('registerResource should not be reached');}};
  const extension={register({registerResource}){registerResource({uri:'ui://openchess/evil.html',asset:'../../secret',name:'x',title:'x'});}};
  assert.throws(()=>registerConsumerExtensions(server,extension,{signal:new AbortController().signal}),/Invalid OpenChess extension resource/);
});

test('public completed-game discovery advertises only configured read-only status and evidence-free async lookup',async t=>{
 const token='a'.repeat(43);let lookups=0;
 const jobs={start:()=>({summary:'career'}),status:()=>({summary:'career'}),cancel:()=>({summary:'cancel'}),
  gameStart:({platform,permitted})=>{assert.equal(platform,'lichess');assert.equal(permitted,true);lookups++;return {kind:'public-game-job',status:'running',jobToken:token,summary:'Retrieving one completed game.'};},
  gameStatus:({jobToken})=>{assert.equal(jobToken,token);return {kind:'public-game-job',status:'complete',jobToken,game:{totalPlies:4,result:'0-1',selection:{qualification:'Newest qualifying in returned bounded prefix only.'}},summary:'Completed game found.'};},
  gameCancel:()=>({summary:'Cancelled'}),gameEvidence:()=>({pgn:'must not invoke here'})};
 const c=await open(t,{extension:createOvernightConsumerExtension({publicHistoryJobs:jobs})});
 const tools=(await c.listTools()).tools;
 for(const name of ['find_completed_chess_game','get_completed_chess_game_status','cancel_completed_chess_game_lookup'])assert.equal(tools.find(t=>t.name===name)._meta?.ui?.resourceUri,undefined);
 assert.ok((await c.callTool({name:'find_completed_chess_game',arguments:{platform:'lichess',username:'test',permitted:false}})).isError);assert.equal(lookups,0);
 const job=await c.callTool({name:'find_completed_chess_game',arguments:{platform:'lichess',game:'abcdefgh',permitted:true}});assert.equal(job.structuredContent.jobToken,token);
 const result=await c.callTool({name:'get_completed_chess_game_status',arguments:{jobToken:token}});assert.equal(result.structuredContent.game.totalPlies,4);assert.match(result.content[0].text,/returned bounded prefix only/);assert.ok(!JSON.stringify(result).includes('must not invoke'));assert.equal(lookups,1);
});

test('text-only public history status conveys raw prefix underfill without implying missing career games',async t=>{
 const token='a'.repeat(43);const result={kind:'career-insights',coverage:{eligibleGames:1},overall:{games:1,wins:1,draws:0,losses:0},pools:[],
   importCoverage:{requestedTotal:4,eligible:1,filledRequestedCount:false,sourceScan:{rawRecords:4,rawLimit:4,excludedBeforeReplay:3},scope:'Rare classes may underfill; records are not backfilled. Use the full archive.'}};
 const c=await open(t,{extension:createOvernightConsumerExtension({publicHistoryJobs:{start:()=>({summary:'started',jobToken:token}),status:()=>result,cancel:()=>({summary:'cancelled'})}})});
 const r=await c.callTool({name:'get_public_chess_history',arguments:{jobToken:token}});assert.ok(!r.isError);
 assert.match(r.content[0].text,/4\/4 raw records returned; 3 locally excluded/);assert.match(r.content[0].text,/1 eligible after replay for 4 requested/);assert.match(r.content[0].text,/Rare classes may underfill/);
});

test('premium review is evidence-only, resumes both sides, exports legal PGN and offers optional verified visuals',{skip:!process.env.OPENCHESS_TEST_STOCKFISH},async t=>{
 const pgn='[White "PRIVATE_NAME_CANARY"]\n[Black "PRIVATE_OTHER_CANARY"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
 const c=await open(t,{enginePath:process.env.OPENCHESS_TEST_STOCKFISH,reviewNodes:12000,extension:createOvernightConsumerExtension({learningSecret:'isolated-review-test-secret-32-bytes-minimum'})});
 const ask=(name,args)=>c.callTool({name,arguments:args});
 const tools=(await c.listTools()).tools;
 for(const name of ['review_chess_game_page','export_reviewed_chess_game'])assert.equal(tools.find(x=>x.name===name)._meta?.ui?.resourceUri,undefined);
 const first=(await ask('review_chess_game_page',{pgn,pageSize:2,permitted:true})).structuredContent;
 assert.equal(first.nextPly,3);assert.equal(first.reviewCoverage.reviewedPlies,2);assert.equal(first.complete,false);
 assert.doesNotMatch(JSON.stringify(first),/PRIVATE_NAME_CANARY/);
 const second=(await ask('review_chess_game_page',{continuation:first.continuation,pageSize:2,permitted:true})).structuredContent;
 assert.equal(second.complete,true);assert.equal(second.reviewCoverage.reviewedPlies,4);
 assert.equal(second.quality.sides.white.analyzedPlies,2);assert.equal(second.quality.sides.black.analyzedPlies,2);
 const option=second.visualOptions.find(x=>x.type==='move-quality');
 const viz=(await ask('show_chess_visual',{receipt:second.visualReceipt,index:option.index})).structuredContent;
 assert.equal(viz.kind,'openchess-visual');assert.equal(viz.visual.type,'move-quality');assert.equal(viz.visual.data.white.reduce((n,x)=>n+x.count,0),2);
 const p=(await ask('export_reviewed_chess_game',{continuation:second.continuation,atPly:3,permitted:true})).structuredContent;
 assert.equal(p.totalPlies,4);assert.equal(p.annotatedPlies,4);assert.equal(p.selectedPosition.atPly,3);assert.match(p.selectedPosition.lichessUrl,/^https:\/\/lichess\.org\/analysis\//);assert.doesNotMatch(p.pgn,/PRIVATE_NAME_CANARY/);
});

test('real MCP automatic review processes both sides without repeated manual page calls',{skip:!process.env.OPENCHESS_TEST_STOCKFISH},async t=>{
 const pgn='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
 const c=await open(t,{enginePath:process.env.OPENCHESS_TEST_STOCKFISH,reviewNodes:6000,reviewsPerMinute:10,
   extension:createOvernightConsumerExtension({learningSecret:'isolated-background-test-secret-long'})});
 const ask=(name,args)=>c.callTool({name,arguments:args});
 const started=(await ask('start_chess_game_review',{pgn,pageSize:4,permitted:true})).structuredContent;
 assert.ok(started.reviewJobToken);assert.equal(started.reviewCoverage.totalPlies,4);
 const deadline=Date.now()+15000;
 let result;
 while(Date.now()<deadline){
   await new Promise(r=>setTimeout(r,500));
   result=(await ask('get_chess_game_review_status',{reviewJobToken:started.reviewJobToken})).structuredContent;
   if(['complete','failed'].includes(result.status))break;
 }
 assert.equal(result.status,'complete',JSON.stringify(result));assert.equal(result.reviewCoverage.reviewedPlies,4);
 assert.equal(result.review.quality.sides.black.analyzedPlies,2);
 assert.equal(result.review.quality.sides.white.analyzedPlies,2);
 const detail=(await ask('get_chess_game_review_move',{reviewJobToken:started.reviewJobToken,ply:3})).structuredContent;
 assert.equal(detail.move.san,'g4');
 assert.ok(result.visualOptions.some(v=>v.type==='move-quality'));
 await ask('control_chess_game_review',{reviewJobToken:started.reviewJobToken,action:'cancel'});
 assert.equal((await ask('get_chess_game_review_move',{reviewJobToken:started.reviewJobToken,ply:3})).structuredContent.available,false);
});
test('actual MCP describes durable career engine sampling as state-changing',async t=>{
 const unused=()=>({summary:'unused'}),jobs={start:unused,status:unused,cancel:unused,archiveStart:unused,archiveStatus:unused,archiveResume:unused,archiveRefresh:unused,archiveCancel:unused,archiveReport:unused,archiveDelete:unused,archiveEvidence:unused,archiveEngineProgress:unused,archiveRecordEnginePage:unused};
 const c=await open(t,{extension:createOvernightConsumerExtension({publicHistoryJobs:jobs,publicHistoryEngine:true})});
 const tools=(await c.listTools()).tools;
 const sample=tools.find(x=>x.name==='analyze_full_history_positions');
 assert.equal(sample.annotations.readOnlyHint,false);assert.equal(sample.annotations.idempotentHint,false);assert.equal(sample.annotations.destructiveHint,false);
 assert.equal(tools.find(x=>x.name==='get_full_history_engine_progress').annotations.readOnlyHint,true);
});
test('text-only host can guide a beginner with actual choices and answer-hidden legal board',async t=>{
 const c=await open(t,{extension:createOvernightConsumerExtension({learningSecret:'test-text-fallback-secret-32-bytes-or-more'})});
 const start=await c.callTool({name:'start_learning',arguments:{mode:'beginner'}});
 const data=start.structuredContent,text=start.content[0].text;
 assert.equal(data.interaction.type,'choice');
 for(const choice of data.interaction.choices)assert.ok(text.includes('Choice '+choice.id+': '+choice.label));
 if(data.positions.length)assert.ok(text.includes(data.positions.at(-1).fen));
 assert.match(text,/Text board for a host without custom UI/);assert.match(text,/1 R N B Q K B N R/);assert.match(text,/action:answer/);
 assert.ok(!text.includes('solutions'));
 const response=await c.callTool({name:'advance_learning',arguments:{session:data.session,action:'answer',answer:data.interaction.choices[0].id}});
 assert.ok(response.content[0].text.includes(response.structuredContent.feedback.message));
 const diagnostic=await c.callTool({name:'start_learning',arguments:{mode:'diagnostic'}});
 assert.match(diagnostic.content[0].text,/Do not reveal grading/);
 assert.doesNotMatch(diagnostic.content[0].text,/action:hint/);
});
test('text-only host receives untruncated private continuations and optional visual choices',async t=>{
 const continuation='c'.repeat(24576),receipt='r'.repeat(18000);
 const proof={register({registerTool}){registerTool({name:'fixture_long_receipt',title:'Fixture',description:'Fixture only',inputSchema:z.strictObject({}),run:()=>({kind:'premium-game-review-page',summary:'bounded text',continuation,visualReceipt:receipt,visualOptions:[{index:0,type:'evaluation',title:'Evaluation'}]})});}};
 const c=await open(t,{extension:proof});
 const r=await c.callTool({name:'fixture_long_receipt',arguments:{}});
 assert.equal(r.isError,undefined);
 assert.ok(r.content.some(x=>x.text.endsWith(continuation)));
 assert.ok(r.content.some(x=>x.text.includes(receipt)&&x.text.includes('Evaluation')));
});
test('text-first career investigation preserves scoped findings and safe resource search',async t=>{
 const unused=()=>({summary:'unused'}),token='a'.repeat(43),job={kind:'career-investigation',summary:'20 selected completed games; partial committed archive only.',
  clockThresholdSeconds:60,overall:{games:20,wins:8,draws:2,losses:10,explicitTimeForfeitLosses:2},engine:{profiles:[{engine:'Stockfish 19',requestedNodesPerSearch:16000,
   patterns:{coverage:{sampledDecisions:8,playedPatternFactsMoves:7},exchanges:{observedCaptureRecaptureStarts:5,gamesWithSuchError:2,gamesWithCaptureRecapture:5},actualReplyMotifs:[{motif:'fork-geometry',games:2}],
   conversionUnderClock:{buckets:{below:{suchGamesEventuallyLost:2,gamesWithFavorableRoot:3,favorableToNonpositiveMoves:1,pairsWithExactPlayedEvaluation:3,suchGamesExplicitlyFlagged:1}}}},
   patternExamples:[{positionRef:'ref-1',ply:9,phase:'middle',played:'Qd4',positionFen:'7k/5K2/6Q1/8/8/8/8/8 w - - 0 1',practice:{goal:'Find a forcing move.'}}]}]},
   practiceSuggestions:[{topic:'Exchange calculation',observation:'Two measured errors.',action:'Replay.',positionRefs:['ref-1'],searchQuery:'chess capture recapture exercises'}],
   groupPage:{groups:[]},limitations:['Sample only.']};
 const jobs={start:unused,status:unused,cancel:unused,archiveStart:unused,archiveStatus:unused,archiveResume:unused,archiveRefresh:unused,archiveCancel:unused,archiveReport:unused,archiveDelete:unused,archiveInvestigate:()=>job};
 const c=await open(t,{extension:createOvernightConsumerExtension({publicHistoryJobs:jobs})});
 const r=await c.callTool({name:'investigate_full_chess_history',arguments:{jobToken:token}});
 assert.ok(!r.isError);assert.match(r.content[0].text,/partial committed archive/);assert.match(r.content[0].text,/16000 nodes/);
 assert.match(r.content[0].text,/2\/5 observed games/);assert.match(r.content[0].text,/2\/3 favorable-root games/);
 assert.match(r.content[0].text,/ref-1/);assert.match(r.content[0].text,/chess capture recapture exercises/);assert.match(r.content[0].text,/do not add user IDs/);
});
test('actual native review personalizes only explicit graphics from validated PGN metadata', {skip:!process.env.OPENCHESS_TEST_STOCKFISH}, async t=>{
 const pgn='[White "SampleLearnerWithLongName"]\n[Black "OpponentTwo"]\n[WhiteElo "1428"]\n[BlackElo "1462"]\n[TimeControl "600+5"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
 const c=await open(t,{enginePath:process.env.OPENCHESS_TEST_STOCKFISH,reviewNodes:6000,extension:createOvernightConsumerExtension({learningSecret:'private-personalized-review-test-32-bytes'})});
 const ask=(name,args)=>c.callTool({name,arguments:args});
 const initial=await ask('review_chess_game_page',{pgn,pageSize:2,permitted:true});
 assert.doesNotMatch(JSON.stringify(initial),/SampleLearnerWithLongName|OpponentTwo/);
 const end=await ask('review_chess_game_page',{continuation:initial.structuredContent.continuation,pageSize:2,permitted:true});
 const r=end.structuredContent;assert.equal(r.reviewCoverage.reviewedPlies,4);assert.doesNotMatch(JSON.stringify(end),/SampleLearnerWithLongName|OpponentTwo/);
 const index=r.visualOptions.find(x=>x.type==='move-quality').index;
 const graphic=(await ask('show_chess_visual',{receipt:r.visualReceipt,index})).structuredContent.visual.data.match;
 assert.equal(graphic.white.name,'SampleLearnerWithLongName');assert.equal(graphic.black.name,'OpponentTwo');
 assert.equal(graphic.white.rating,1428);assert.equal(graphic.black.rating,1462);assert.equal(graphic.white.ratingBasis,'pgn-header');
 assert.equal(graphic.result,'0-1');assert.match(graphic.timeControl,/10 min/);assert.equal(graphic.white.accuracy.scored,2);
 const hidden=(await ask('show_chess_visual',{receipt:r.visualReceipt,index,showName:false})).structuredContent.visual.data.match;
 assert.equal(hidden.white.name,undefined);assert.equal(hidden.black.name,undefined);assert.equal(hidden.anonymous,true);
 const cardIndex=r.visualOptions.find(x=>x.title==='White game performance').index;
 const card=(await ask('show_chess_visual',{receipt:r.visualReceipt,index:cardIndex})).structuredContent.visual.data;
 assert.equal(card.player.name,undefined);assert.equal(card.player.anonymous,true);
 const named=(await ask('show_chess_visual',{receipt:r.visualReceipt,index:cardIndex,showName:true})).structuredContent.visual.data;
 assert.equal(named.player.name,'SampleLearnerWithLongName');assert.equal(named.player.anonymous,false);
 const exp=(await ask('export_reviewed_chess_game',{continuation:r.continuation,permitted:true})).structuredContent;
 assert.doesNotMatch(exp.pgn,/SampleLearnerWithLongName|OpponentTwo/);
 assert.ok((await ask('review_chess_game_page',{pgn,permitted:true,presentation:{white:{name:'fabricated'}}})).isError);
});
test('selected public source identity survives actual background review, without unsafe external avatar', {skip:!process.env.OPENCHESS_TEST_STOCKFISH},async t=>{
 const token='a'.repeat(43),pgn='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
 const unused=()=>({summary:'unused'});const job={start:unused,status:unused,cancel:unused,gameStart:unused,gameStatus:unused,gameCancel:unused,
 gameEvidence:()=>({kind:'public-completed-game',pgn,presentation:{source:'public-provider',public:true,platform:'chess.com',result:'0-1',white:{name:'PublicWhite',rating:1240,ratingBasis:'post-game',avatar:{dataUri:'https://untrusted.example/avatar',source:'chess.com-public-profile'}},black:{name:'PublicBlack',rating:1300,ratingBasis:'post-game'},timeControl:{label:'Blitz · 3+0',timeClass:'blitz',initialSeconds:180,incrementSeconds:0}}})};
 const c=await open(t,{enginePath:process.env.OPENCHESS_TEST_STOCKFISH,reviewNodes:6000,extension:createOvernightConsumerExtension({learningSecret:'public-personalized-review-test-32-bytes',publicHistoryJobs:job})});
 const ask=(name,args)=>c.callTool({name,arguments:args});
 const first=(await ask('start_chess_game_review',{jobToken:token,pageSize:4,permitted:true})).structuredContent;
 let r;for(let i=0;i<30;i++){await new Promise(r=>setTimeout(r,200));r=(await ask('get_chess_game_review_status',{reviewJobToken:first.reviewJobToken})).structuredContent;if(r.status==='complete')break;}
 assert.equal(r.status,'complete');assert.doesNotMatch(JSON.stringify(r),/PublicWhite|PublicBlack|untrusted.example/);
 const v=r.visualOptions.find(x=>x.type==='move-quality');
 const match=(await ask('show_chess_visual',{receipt:r.visualReceipt,index:v.index})).structuredContent.visual.data.match;
 assert.equal(match.white.name,'PublicWhite');assert.equal(match.white.avatar,undefined);assert.equal(match.black.name,'PublicBlack');assert.equal(match.black.ratingBasis,'post-game');assert.equal(match.timeClass,'blitz');
 const cardIndex=r.visualOptions.find(x=>x.title==='Black game performance').index;
 const share=(await ask('show_chess_visual',{receipt:r.visualReceipt,index:cardIndex})).structuredContent.visual.data;
 assert.equal(share.player.name,'PublicBlack');assert.equal(share.player.anonymous,true);
 const anon=(await ask('show_chess_visual',{receipt:r.visualReceipt,index:cardIndex,showName:false})).structuredContent.visual.data;
 assert.equal(anon.player.name,undefined);assert.equal(anon.player.anonymous,true);
});
