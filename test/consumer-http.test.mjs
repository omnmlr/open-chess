import test from 'node:test';
import {request as httpRequest} from 'node:http';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {z} from 'zod';

const pgn='[Event "Canary metadata should not be reflected"]\n[White "Canary private player"]\n[Black "Anonymous"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
async function open(t,params={}){
  const server=createConsumerHttp(params);
  await new Promise((res,rej)=>{server.once('error',rej);server.listen(0,'127.0.0.1',res);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return new URL('http://127.0.0.1:'+server.address().port+'/mcp');
}
async function client(t,url){
  const c=new Client({name:'openchess-test',version:'1.0.0'});
  await c.connect(new StreamableHTTPClientTransport(url));
  t.after(()=>c.close());
  return c;
}
test('stateless HTTP serves only the approved read-only tools and a shared board resource',async t=>{
  const url=await open(t);
  const c=await client(t,url);
  const list=await c.listTools();
  assert.deepEqual(list.tools.map(x=>x.name),['review_completed_game','analyze_offline_position','compare_offline_move','show_review_board','show_chess_replay','start_practice','check_practice_move','open_training_board','play_training_turn','explore_chess_opening','make_chess_diagnostic','score_chess_diagnostic']);
  assert.ok(list.tools.every(x=>x.annotations.readOnlyHint) && list.tools.filter(x=>x._meta?.ui?.resourceUri).length===5);
  const resource=await c.readResource({uri:list.tools.find(x=>x.name==='show_chess_replay')._meta.ui.resourceUri});
  assert.equal(resource.contents[0].mimeType,'text/html;profile=mcp-app');
  assert.deepEqual(resource.contents[0]._meta.ui.csp.connectDomains,[]);
  assert.equal(resource.contents[0]._meta.ui.domain,undefined);
  assert.ok(resource.contents[0].text.includes('ui/initialize'));
  for(const name of ['review_completed_game','analyze_offline_position','compare_offline_move','explore_chess_opening'])assert.equal(list.tools.find(t=>t.name===name)._meta?.ui?.resourceUri,undefined);
  const replay=await c.callTool({name:'show_chess_replay',arguments:{pgn,permitted:true}});
  assert.ok(!replay.isError,JSON.stringify(replay));assert.equal(replay.structuredContent.positions.at(-1).san,'Qh4#');
  assert.equal(replay.structuredContent.coverage.analyzedPlies.length,0);
  assert.ok(!JSON.stringify(replay).includes('Canary'));
  const denied=await c.callTool({name:'review_completed_game',arguments:{pgn,permitted:false}});
  assert.ok(denied.isError);
});
test('transport rejects unwanted origins/methods/oversized bodies and bounds requests',async t=>{
  const url=await open(t,{requestsPerMinute:1});
  const u=await fetch(url,{headers:{origin:'https://unapproved.example'}});
  assert.equal(u.status,403);
  assert.equal((await fetch(url)).status,405);
  const headers={'content-type':'application/json',accept:'application/json, text/event-stream'};
  const huge=await fetch(url,{method:'POST',headers,body:JSON.stringify({tooBig:'x'.repeat(36*1024)})});
  assert.equal(huge.status,413);
  const blocked=await fetch(url,{method:'POST',headers,body:'{}'});
  assert.equal(blocked.status,429);assert.equal(blocked.headers.get('retry-after'),'60');
});
test('remote game and FEN reviews use real Stockfish with board and text fallback',{skip:!enginePath},async t=>{
  const root=mkdtempSync(join(tmpdir(),'openchess-no-player-store-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const old=process.env.OPENCHESS_DB;
  process.env.OPENCHESS_DB=join(root,'must-not-exist.sqlite');
  t.after(()=>{if(old===undefined)delete process.env.OPENCHESS_DB;else process.env.OPENCHESS_DB=old;});
  const url=await open(t,{enginePath,reviewsPerMinute:2});
  const c=await client(t,url);
  const game=await c.callTool({name:'review_completed_game',arguments:{pgn,permitted:true}});
  assert.ok(!game.isError,JSON.stringify(game));
  assert.equal(game.structuredContent.positions.at(-1).san,'Qh4#');
  assert.equal(game.structuredContent.positions.at(-1).ply,4);
  assert.match(game.structuredContent.engine,/stockfish/i);
  assert.match(game.content[0].text,/side to move/);
  assert.ok(!JSON.stringify(game).includes('Canary'));
  assert.deepEqual(readdirSync(root),[]);
  const pos=await c.callTool({name:'analyze_offline_position',arguments:{fen:'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',permitted:true}});
  assert.ok(!pos.isError,JSON.stringify(pos));
  assert.equal(pos.structuredContent.positions[0].evaluation.perspective,'black');
  assert.match(pos.structuredContent.positions[0].evaluation.label,/Mate \+1/);
  assert.equal(pos.structuredContent.positions[0].variation[0],'Qh4#');
  const limited=await c.callTool({name:'review_completed_game',arguments:{pgn,permitted:true}});
  assert.ok(limited.isError);
  assert.match(limited.content[0].text,/review limit/);
});

test('remote practice keeps the key hidden and grades only one agreed legal attempt',async t=>{
  const c=await client(t,await open(t));
  const start=await c.callTool({name:'start_practice',arguments:{difficulty:'beginner',skill:'mate'}});
  assert.ok(!start.isError);
  assert.match(start.content[0].text,/Position:/);
  assert.ok(!JSON.stringify(start).match(/proof|solutions|bestMove/i));
  const id=start.structuredContent.exerciseId;
  assert.equal(start.structuredContent.positions.length,1);
  const illegal=await c.callTool({name:'check_practice_move',arguments:{exerciseId:id,move:'e2e5'}});
  assert.ok(illegal.isError);
  const mate=await c.callTool({name:'check_practice_move',arguments:{exerciseId:id,move:'g6g7'}});
  assert.ok(!mate.isError,JSON.stringify(mate));
  assert.equal(mate.structuredContent.correct,true);
  assert.equal(mate.structuredContent.playedSan,'Qg7#');
  assert.ok(!JSON.stringify(mate).match(/proof|solutions|bestMove/i));
});

test('remote training opponent replies with real Stockfish and returns the replay, without saving it',{skip:!enginePath},async t=>{
  const c=await client(t,await open(t,{enginePath}));
  const first=await c.callTool({name:'play_training_turn',arguments:{moves:[],move:'e2e4',permitted:true}});
  assert.ok(!first.isError,JSON.stringify(first));
  assert.equal(first.structuredContent.mode,'human-vs-stockfish');
  assert.equal(first.structuredContent.positions.length,3);
  assert.equal(first.structuredContent.moves[0],'e2e4');
  assert.match(first.structuredContent.engine,/Stockfish/);
  assert.match(first.content[0].text,/Keep this UCI history/);
  const illegal=await c.callTool({name:'play_training_turn',arguments:{moves:[],move:'e2e5',permitted:true}});
  assert.ok(illegal.isError);
  const bad=await c.callTool({name:'play_training_turn',arguments:{moves:['e2e4'],move:'g1f3',permitted:true}});
  assert.ok(bad.isError);
});

test('remote public diagnostic keeps answers out, detects switched packet and does not fix illegal attempts',async t=>{
  const c=await client(t,await open(t));
  const p=await c.callTool({name:'make_chess_diagnostic',arguments:{mode:'unassisted',seed:3,limit:4}});
  const packet=p.structuredContent;
  assert.ok(!p.isError&&packet.tasks.length===4);
  assert.ok(!JSON.stringify(packet).match(/legalMoves|answer|solutions/i));
  const meta=(({mode,seed,limit,digest})=>({mode,seed,limit,digest}))(packet);
  const replies=[{id:packet.tasks[0].id,move:'a1a8'},{id:packet.tasks[1].id,status:'timeout'}];
  const altered=await c.callTool({name:'score_chess_diagnostic',arguments:{...meta,seed:4,responses:replies}});
  assert.ok(altered.isError);
  const score=await c.callTool({name:'score_chess_diagnostic',arguments:{...meta,responses:replies}});
  assert.ok(!score.isError,JSON.stringify(score));
  assert.deepEqual(score.structuredContent.results.map(x=>x.status),['illegal','timeout','missing','missing']);
  assert.match(score.structuredContent.limitation,/not an Elo/);
});

test('consumer can open a board without playing a move and explore a replayable offline opening',async t=>{
  const c=await client(t,await open(t));
  const board=await c.callTool({name:'open_training_board',arguments:{}});
  assert.ok(!board.isError,JSON.stringify(board));
  assert.deepEqual(board.structuredContent.moves,[]);
  assert.equal(board.structuredContent.phase,'white-to-move');
  assert.equal(board.structuredContent.positions.length,1);
  const opening=await c.callTool({name:'explore_chess_opening',arguments:{query:'Sicilian Defense',permitted:true}});
  assert.ok(!opening.isError,JSON.stringify(opening));
  assert.equal(opening.structuredContent.positions[2].san,'c5');
  assert.match(opening.content[0].text,/e4 c5/);
  const bad=await c.callTool({name:'explore_chess_opening',arguments:{query:'Sicilian Defense',permitted:false}});
  assert.ok(bad.isError);
});

test('consumer compares a poorer legal move and replays the actual Stockfish alternative',{skip:!enginePath},async t=>{
  const c=await client(t,await open(t,{enginePath}));
  const result=await c.callTool({name:'compare_offline_move',arguments:{
    fen:'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
    move:'b8c6',permitted:true}});
  assert.ok(!result.isError,JSON.stringify(result));
  const data=result.structuredContent;
  assert.equal(data.candidate.san,'Nc6');
  assert.equal(data.candidate.evaluation.perspective,'black');
  assert.equal(data.positions[0].evaluation.perspective,'black');
  assert.notEqual(data.candidate.evaluation.label,'Mate +1');
  assert.equal(data.positions[1].san,'Qh4#');
  assert.equal(data.coverage.searches,2);
});

test('explicit secondary HTTPS host can preserve the installed pilot without opening other hosts',async t=>{
  assert.throws(()=>createConsumerHttp({alternatePublicOrigins:['https://16.170.51.127']}));
  assert.throws(()=>createConsumerHttp({publicOrigin:'https://openchess.example',alternatePublicOrigins:['http://bad.example']}));
  const uri='ui://openchess/game-review-v1.html',extensionUri='ui://openchess/migration-test.html';
  const extension={register({registerResource}){registerResource({name:'migration-test',uri:extensionUri,title:'Migration test',asset:'review.html'});}};
  const url=await open(t,{publicOrigin:'https://openchess.example',alternatePublicOrigins:['https://16.170.51.127'],
    allowedOrigins:['https://relay.example'],extension});
  const status=host=>new Promise((resolve,reject)=>{const req=httpRequest(url,{headers:{host}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);req.end();});
  for(const host of ['openchess.example','16.170.51.127'])assert.equal(await status(host),405);
  assert.equal(await status('unrelated.example'),403);
  const read=(host,target,extra={})=>new Promise((resolve,reject)=>{
    const req=httpRequest(url,{method:'POST',headers:{host,'content-type':'application/json',accept:'application/json, text/event-stream',...extra}},res=>{
      let body='';res.setEncoding('utf8');res.on('data',chunk=>body+=chunk);
      res.on('end',()=>{try{resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(body)});}catch(error){reject(error);}});
    });
    req.on('error',reject);
    req.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'resources/read',params:{uri:target}}));
  });
  for(const [host,expected] of [['openchess.example','https://openchess.example'],
    ['16.170.51.127','https://16.170.51.127'],[url.host,'https://openchess.example']]){
    for(const target of [uri,extensionUri]){
      const r=await read(host,target,{origin:'https://relay.example','x-forwarded-host':'unrelated.example'});
      assert.equal(r.status,200);
      assert.equal(r.body.result.contents[0]._meta.ui.domain,expected);
      assert.deepEqual(r.body.result.contents[0]._meta.ui.csp,{connectDomains:[],resourceDomains:[],frameDomains:[]});
      assert.equal(r.headers['access-control-allow-origin'],undefined);
    }
  }
  assert.equal((await read('unrelated.example',uri)).status,403);
  assert.equal((await read('openchess.example',uri,{origin:'https://unapproved.example'})).status,403);
});

test('busy extensions preserve four shared slots for exact job status and pause, not starts or resumes',async t=>{
  const jobToken='A'.repeat(43),reviewJobToken='B'.repeat(43);
  const token=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
  let now=0,started=0;
  const schema=(props={})=>z.object(props).strict();
  const extension={register({registerTool}){
    const make=(name,cost,inputSchema)=>registerTool({name,title:name,description:name,cost,inputSchema,
      run:()=>({summary:'handled',operation:++started})});
    make('analyze_full_chess_history','poll',schema({jobToken:token}));
    make('get_full_chess_history_status','poll',schema({jobToken:token}));
    make('cancel_full_chess_history','light',schema({jobToken:token}));
    make('control_chess_game_review','light',schema({reviewJobToken:token,action:z.enum(['pause','resume','cancel'])}));
    // Even a matching name cannot access the reserve with a different registered cost.
    make('get_completed_chess_game_status','light',schema({jobToken:token}));
  }};
  const c=await client(t,await open(t,{extension,now:()=>now}));
  const call=(name,args={jobToken})=>c.callTool({name,arguments:args});
  const normal='analyze_full_chess_history';
  for(let n=0;n<26;n++)assert.equal((await call(normal)).isError,undefined);
  assert.equal((await call(normal)).isError,true);
  assert.equal((await call('get_completed_chess_game_status')).isError,true);
  assert.equal((await call('control_chess_game_review',{reviewJobToken,action:'resume'})).isError,true);
  assert.equal((await call('get_full_chess_history_status',{jobToken:'malformed'})).isError,true);
  for(const [name,args] of [['get_full_chess_history_status'],['cancel_full_chess_history'],
    ['control_chess_game_review',{reviewJobToken,action:'pause'}],['get_full_chess_history_status']])
    assert.equal((await call(name,args)).isError,undefined);
  assert.equal((await call('get_full_chess_history_status')).isError,true);
  assert.equal(started,30);
  now=2_000; // Existing shared refill: one token, still held for status/control.
  assert.equal((await call(normal)).isError,true);
  assert.equal((await call('get_full_chess_history_status')).isError,undefined);
  assert.equal((await call('get_full_chess_history_status')).isError,true);
  now=12_000; // Five more shared tokens allow exactly one ordinary request.
  assert.equal((await call(normal)).isError,undefined);
  assert.equal((await call(normal)).isError,true);
  assert.equal(started,32);
});
