import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {learningBank} from '../src/learning-bank.mjs';

test('real HTTP MCP focused exchange diagnostic serves new questions without answer cues and returns only graded evidence after completion',async t=>{
 const server=createConsumerHttp({extension:createOvernightConsumerExtension({learningSecret:'isolated synthetic expanded assessment MCP key'})});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const client=new Client({name:'assessment-expansion-mcp-fixture',version:'1'});
 await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));t.after(()=>client.close());
 const call=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r));return r.structuredContent;};
 let s=await call('start_learning',{mode:'diagnostic',focus:'material'});assert.equal(s.progress.total,5);const newIds=new Set();
 while(s.exerciseId){
  const row=learningBank().all.get(s.exerciseId);if(row.key.startsWith('extra-a-'))newIds.add(row.id);
  assert.equal(s.evidence.withheld,true);assert.equal(s.interaction.canHint,false);
  assert.doesNotMatch(JSON.stringify({...s,session:'[sealed]'}),/"solutions"|"proof"|"correct":/);
  const response=row.key==='extra-a-bishop-exchange'?'d2d5':row.solutions[0],move=row.type==='move';
  s=await call('advance_learning',{session:s.session,action:move?'move':'answer',...(move?{move:response}:{answer:response})});
  assert.equal(s.evidence.withheld,true);assert.equal(s.feedback.correct,undefined);
  s=await call('advance_learning',{session:s.session,action:'next'});
 }
 assert.equal(newIds.size,3);assert.equal(s.interaction.type,'complete');assert.equal(s.evidence.assessmentFirstAttempts,5);assert.equal(s.evidence.assessmentFirstCorrect,4);
 assert.equal(s.evidence.assessmentRecords.filter(r=>newIds.has(r.itemId)).length,3);
});
