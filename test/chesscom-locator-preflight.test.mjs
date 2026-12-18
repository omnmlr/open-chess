import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {resolvePublicGame} from '../src/public-game-resolver.mjs';
import {registerConsumerExtensions} from '../src/consumer-extension-host.mjs';

const pgn='[White "Alice"]\n[Black "Bob"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const link={platform:'chess.com',game:'https://www.chess.com/game/live/123',permitted:true};
const resolved={...link,username:'Alice',yearMonth:'2025-02'};
const fixtureGame={url:link.game,rules:'chess',time_class:'blitz',end_time:Date.UTC(2025,1,3)/1000,
  white:{username:'Alice',rating:1200,result:'checkmated'},black:{username:'Bob',rating:1400,result:'win'},pgn};
const forbidden=()=>assert.fail('Unrequested network or career operation');
const listen=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});
const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});
function assertNegative(out,code='needs_locator'){
  assert.equal(out.kind,'public-game-job');assert.equal(out.status,'failed');assert.equal(out.code,code);
  assert.equal(out.pollAfterSeconds,null);assert.equal(Object.hasOwn(out,'jobToken'),false);assert.equal(Object.hasOwn(out,'game'),false);
  if(code==='needs_locator'){assert.match(out.summary,/requires one participant.s public username/);assert.match(out.summary,/month.*optional/);}
}
async function helperFixture(t){
  const calls=[],resolverCalls=[];let clock=1000,ongoing=false;
  const helper=createPublicHistoryServer({now:()=>clock,fetchCareerHistory:forbidden,buildCareerReport:forbidden,
    resolvePublicGame:(args,{signal})=>{resolverCalls.push(args);return resolvePublicGame(args,{signal,fetchImpl:async(url,options)=>{
      calls.push(url);assert.equal(url,'https://api.chess.com/pub/player/alice/games/2025/02');
      assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
      return Response.json({games:[ongoing?{...fixtureGame,white:{...fixtureGame.white,result:'inprogress'}}:fixtureGame]});
    }});}});
  await listen(helper);t.after(()=>close(helper));
  const post=(action,args)=>fetch('http://127.0.0.1:'+helper.address().port+'/game/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});
  return {helper,post,calls,resolverCalls,setOngoing:()=>{ongoing=true;clock+=31_000;}};
}
const badLinks=['https://www.chess.com/game/live/123?access_token=secret',
 'https://chess.com.evil.test/game/live/123','https://user:secret@www.chess.com/game/live/123',
 'http://www.chess.com/game/live/123','https://www.chess.com/analysis/private','123'];
test('helper Chess.com locator preflight is terminal, consumes no job or cooldown, and preserves exact and unfinished-game validation',async t=>{
 const q=await helperFixture(t);
 for(let i=0;i<6;i++){
   const r=await q.post('start',i%2===0?link:{...link,yearMonth:'2025-02'});
   assert.equal(r.status,200);assertNegative(await r.json());
 }
 for(const game of badLinks){
   const r=await q.post('start',{...link,game,username:'Alice'});
   assert.equal(r.status,200);const f=await r.json();assertNegative(f,'invalid_request');assert.doesNotMatch(JSON.stringify(f),/secret|evil.test/);
 }
 assert.equal((await q.post('start',{...link,permitted:false})).status,400);
 assert.equal(q.resolverCalls.length,0);assert.equal(q.calls.length,0);
 // Fixed clock never advanced: more link-only attempts than the real
 // MAX_JOBS limit must not allocate tokens or prevent admission.
 const r=await q.post('start',resolved);assert.equal(r.status,202);
 const started=await r.json();assert.match(started.jobToken,/^[A-Za-z0-9_-]{43}$/);
 const status=await(await q.post('status',{jobToken:started.jobToken})).json();
 assert.equal(status.status,'complete');assert.equal(status.game.sourceId,'live/123');assert.equal(status.game.totalPlies,4);
 assert.equal(status.game.selection.archiveMonth,'2025-02');assert.equal(q.calls.length,1);assert.equal(q.resolverCalls.length,1);
 await q.post('cancel',{jobToken:started.jobToken});
 q.setOngoing();
 const unconfirmed=await(await q.post('start',resolved)).json();
 const noReview=await(await q.post('status',{jobToken:unconfirmed.jobToken})).json();
 assert.equal(noReview.status,'failed');assert.equal(noReview.code,'unfinished_game');assert.equal(Object.hasOwn(noReview,'game'),false);
 assert.equal((await q.post('evidence',{jobToken:unconfirmed.jobToken})).status,404);
});
test('actual MCP preflight consumes light admission only, never calls helper, and permits immediate exact correction',async t=>{
 const q=await helperFixture(t);let helperStarts=0;
 const invoke=action=>async(args,ctx)=>{if(action==='start')helperStarts++;const r=await q.post(action,args);assert.ok(r.ok);return r.json();};
 const jobs={start:forbidden,status:forbidden,cancel:forbidden,gameStart:invoke('start'),gameStatus:invoke('status'),gameCancel:invoke('cancel'),gameEvidence:invoke('evidence')};
 const server=createConsumerHttp({extension:createOvernightConsumerExtension({publicHistoryJobs:jobs})});
 await listen(server);t.after(()=>close(server));
 const c=new Client({name:'Local verified locator test',version:'1'});
 await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));t.after(()=>c.close());
 const ask=(name,arguments_)=>c.callTool({name,arguments:arguments_});
 for(let i=0;i<3;i++){
   const r=await ask('find_completed_chess_game',i===1?{...link,yearMonth:'2025-02'}:link);
   assert.ok(!r.isError);assertNegative(r.structuredContent);assert.doesNotMatch(JSON.stringify(r),/keep this exact private retrieval token/);
 }
 for(const game of badLinks){
   const r=await ask('find_completed_chess_game',{...link,game,username:'Alice'});
   assert.ok(!r.isError);assertNegative(r.structuredContent,'invalid_request');
   assert.doesNotMatch(JSON.stringify(r),/secret|evil.test/);
 }
 assert.ok((await ask('find_completed_chess_game',{...link,permitted:false})).isError);
 assert.equal(helperStarts,0);assert.equal(q.calls.length,0);
 // There are only two network admissions per minute; the three previous
 // missing-locator calls cannot have used them.
 const r=await ask('find_completed_chess_game',resolved);assert.ok(!r.isError,r.content?.[0]?.text);
 assert.equal(r.structuredContent.status,'running');assert.equal(helperStarts,1);
 const token=r.structuredContent.jobToken;
 const status=await ask('get_completed_chess_game_status',{jobToken:token});assert.ok(!status.isError);
 assert.equal(status.structuredContent.status,'complete');assert.equal(status.structuredContent.game.sourceId,'live/123');
 assert.equal(status.structuredContent.game.totalPlies,4);assert.equal(q.calls.length,1);
 await ask('cancel_completed_chess_game_lookup',{jobToken:token});
});
test('an arbitrary operator preflight cannot downgrade a different network capability to light admission',()=>{
 const extension={register({registerTool}){registerTool({name:'other_provider_operation',title:'Unrelated network operation',description:'Test',inputSchema:{},cost:'network',run:forbidden,preflight:()=>({summary:'Pretend local'})});}};
 const server={registerTool:forbidden};
 assert.throws(()=>registerConsumerExtensions(server,extension,{signal:new AbortController().signal,admit:forbidden}),/Invalid OpenChess extension tool/);
});
