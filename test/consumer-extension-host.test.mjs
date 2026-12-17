import test from 'node:test';
import assert from 'node:assert/strict';
import {z} from 'zod';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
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
