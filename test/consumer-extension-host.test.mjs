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
  gameStatus:({jobToken})=>{assert.equal(jobToken,token);return {kind:'public-game-job',status:'complete',jobToken,game:{totalPlies:4,result:'0-1'},summary:'Completed game found.'};},
  gameCancel:()=>({summary:'Cancelled'}),gameEvidence:()=>({pgn:'must not invoke here'})};
 const c=await open(t,{extension:createOvernightConsumerExtension({publicHistoryJobs:jobs})});
 const tools=(await c.listTools()).tools;
 for(const name of ['find_completed_chess_game','get_completed_chess_game_status','cancel_completed_chess_game_lookup'])assert.equal(tools.find(t=>t.name===name)._meta?.ui?.resourceUri,undefined);
 assert.ok((await c.callTool({name:'find_completed_chess_game',arguments:{platform:'lichess',username:'test',permitted:false}})).isError);assert.equal(lookups,0);
 const job=await c.callTool({name:'find_completed_chess_game',arguments:{platform:'lichess',game:'abcdefgh',permitted:true}});assert.equal(job.structuredContent.jobToken,token);
 const result=await c.callTool({name:'get_completed_chess_game_status',arguments:{jobToken:token}});assert.equal(result.structuredContent.game.totalPlies,4);assert.ok(!JSON.stringify(result).includes('must not invoke'));assert.equal(lookups,1);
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
