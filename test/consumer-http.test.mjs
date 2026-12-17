import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';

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
  assert.deepEqual(list.tools.map(x=>x.name),['review_completed_game','analyze_offline_position']);
  assert.ok(list.tools.every(x=>x.annotations.readOnlyHint&&x._meta.ui.resourceUri.startsWith('ui://')));
  const resource=await c.readResource({uri:list.tools[0]._meta.ui.resourceUri});
  assert.equal(resource.contents[0].mimeType,'text/html;profile=mcp-app');
  assert.deepEqual(resource.contents[0]._meta.ui.csp.connectDomains,[]);
  assert.ok(resource.contents[0].text.includes('ui/initialize'));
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
