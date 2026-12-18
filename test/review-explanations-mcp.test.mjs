import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const pgn='[SetUp "1"]\n[FEN "8/4k3/3q4/8/8/4N3/8/K7 w - - 0 1"]\n[Result "0-1"]\n\n1. Kb2 Qc6 2. Nc2 0-1';

test('actual HTTP MCP game review returns conversation-first legal turning-point explanations and resumable evidence',{skip:!enginePath},async t=>{
  const extension=createOvernightConsumerExtension({learningSecret:'isolated explanation MCP test key, no personal data'});
  const server=createConsumerHttp({enginePath,reviewNodes:12000,reviewsPerMinute:10,extension});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const client=new Client({name:'review-explanations-http-fixture',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));t.after(()=>client.close());
  const tools=await client.listTools(),meta=tools.tools.find(x=>x.name==='review_chess_game_page');
  assert.ok(meta);assert.equal(meta._meta?.ui?.resourceUri,undefined);
  const call=args=>client.callTool({name:'review_chess_game_page',arguments:args});
  const first=await call({pgn,permitted:true,pageSize:1,verifySpecialMoves:false});
  assert.ok(!first.isError,JSON.stringify(first));const f=first.structuredContent;
  assert.equal(f.kind,'premium-game-review-page');assert.equal(f.nextPly,2);
  if(/Stockfish 19\b/.test(f.engine)){
    const m=f.criticalMoments.find(x=>x.ply===1),e=m.explanationEvidence;
    assert.equal(m.category,'blunder');assert.equal(e.alternative.san[0],'Nf5+');
    assert.equal(e.alternative.events.find(x=>x.kind==='fork-geometry').shownTargetCapture.san,'Nxd6');
    assert.ok(e.comparison.tacticalContrast.alternativeMoverEvents.length);
  }
  const rest=await call({continuation:f.continuation,permitted:true,pageSize:2});
  assert.ok(!rest.isError,JSON.stringify(rest));const r=rest.structuredContent;
  assert.equal(r.complete,true);assert.equal(r.advantageHandling.reviewedPlies,3);
  if(/Stockfish 19\b/.test(f.engine))assert.equal(r.criticalMoments.find(x=>x.ply===1).explanationEvidence.alternative.san[0],'Nf5+');
});
