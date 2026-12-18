import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';

test('real MCP screenshot transcription gates analysis, returns a canonical position and actual-use rule proof',async t=>{
  const server=createConsumerHttp({extension:createOvernightConsumerExtension()});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const client=new Client({name:'screenshot workflow acceptance',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(async()=>{await client.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});});
  assert.match(client.getInstructions(),/call prepare_screenshot_position/);
  const tools=(await client.listTools()).tools;
  assert.ok(tools.some(x=>x.name==='prepare_screenshot_position'&&!x._meta?.ui));
  assert.ok(tools.some(x=>x.name==='prove_offline_mate'&&!x._meta?.ui));
  const call=(name,args)=>client.callTool({name,arguments:args});
  const standard=['.......k','.....K..','......Q.','........','........','........','........','........'];
  const flipped=standard.slice().reverse().map(r=>[...r].reverse().join(''));
  const before=await call('prepare_screenshot_position',{rows:flipped,orientation:'black-bottom',standalone:true,permitted:true});
  assert.equal(before.structuredContent.status,'needs-clarification');assert.ok(!before.structuredContent.fen);
  assert.match(before.content[0].text,/Whose turn/);assert.equal(before.structuredContent.attribution,undefined);
  const position=await call('prepare_screenshot_position',{rows:flipped,orientation:'black-bottom',turn:'white',standalone:true,permitted:true});
  assert.equal(position.structuredContent.status,'validated-position');
  const fen=position.structuredContent.fen;assert.equal(fen,'7k/5K2/6Q1/8/8/8/8/8 w - - 0 1');
  assert.match(position.content[0].text,/Validated FEN/);assert.equal(position.structuredContent.attribution,undefined);
  const proof=await call('prove_offline_mate',{fen,standalone:true,maxMoves:1,permitted:true});
  assert.equal(proof.structuredContent.proofComplete,true);assert.equal(proof.structuredContent.status,'proven');
  assert.ok(proof.structuredContent.solutions.length>0);
  for(const s of proof.structuredContent.solutions){const b=new Chess(fen);b.move(s.san);assert.ok(b.isCheckmate());}
  assert.equal(proof.structuredContent.attribution.label,'Analyzed with OpenChess');
  assert.equal(proof.structuredContent.attribution.url,'https://github.com/omnmlr/open-chess');
  const refused=await call('prove_offline_mate',{fen,standalone:true,maxMoves:1,permitted:false});assert.equal(refused.isError,true);assert.ok(!refused.structuredContent?.attribution);
  const exhausted=await call('prove_offline_mate',{fen,standalone:true,budget:1,maxMoves:1,permitted:true});
  assert.equal(exhausted.structuredContent.proofComplete,false);assert.equal(exhausted.structuredContent.attribution,undefined);
});
