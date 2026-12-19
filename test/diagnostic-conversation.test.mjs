import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createConsumerLearning} from '../src/consumer-learning.mjs';

const byCode=code=>error=>error?.code===code;
const secret='isolated fixture key for diagnostics only';const fixture=()=>createConsumerLearning({secret,now:()=>1_800_000_000_000});
const act=(learning,s,action,args={})=>learning.act({session:s.session,action,...args});

test('a typed wrong square is a real unhinted attempt; alternatives require clarification',()=>{
  const learning=fixture(),s=learning.start({mode:'diagnostic',diagnosticLevel:'foundations',minutes:1});
  assert.match(s.goal,/Black’s queen/);
  assert.equal(s.progress.total,1);
  assert.throws(()=>act(learning,s,'answer',{answer:'d3 or d8'}),byCode('LEARNING_CLARIFY_ANSWER'));
  assert.equal(act(learning,s,'resume').progress.completed,0);
  const graded=act(learning,s,'answer',{answer:"My answer is d3?"});
  assert.equal(graded.evidence.withheld,true);
  assert.equal(graded.feedback.correct,undefined);
  assert.equal(graded.progress.completed,1);
  assert.throws(()=>act(learning,s,'next'),byCode('LEARNING_RESPONSE_REQUIRED'));
  const resumed=act(fixture(),graded,'resume');
  assert.equal(resumed.interaction.type,'next');
  const done=act(learning,resumed,'next');
  assert.equal(done.interaction.type,'complete');
  assert.equal(done.evidence.assessmentFirstAttempts,1);
  assert.equal(done.evidence.assessmentFirstCorrect,0);
  const named=act(fixture(),s,'answer',{answer:'I think it’s D8?'});
  assert.equal(act(learning,named,'next').evidence.assessmentFirstCorrect,1);
});

test('typed SAN and a clear illegal move are handled as moves, not unsupported choices',()=>{
  const learning=fixture(),s=learning.start({mode:'beginner',focus:'beginner'});
  let step=act(learning,s,'answer',{answer:'e1'});
  step=act(learning,step,'next');
  step=act(learning,step,'answer',{answer:'Knight'});
  step=act(learning,step,'next');
  const wrong=act(learning,step,'answer',{answer:'a8'});
  assert.equal(wrong.feedback.legal,false);
  assert.equal(wrong.feedback.correct,false);
  assert.equal(wrong.positions[0].fen,step.positions[0].fen);
  const correct=act(learning,wrong,'answer',{answer:'I would play e4'});
  assert.equal(correct.feedback.correct,true);
  assert.equal(correct.feedback.legal,true);
});

test('real HTTP MCP routes an established player into a board task and advances without exposing answers',async t=>{
  const server=createConsumerHttp({extension:createOvernightConsumerExtension({learningSecret:secret})});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const client=new Client({name:'synthetic-established-player-diagnostic',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(()=>client.close());
  const call=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r));return r.structuredContent;};
  const first=await call('start_learning',{mode:'diagnostic',diagnosticLevel:'intermediate',minutes:15});
  assert.equal(first.diagnosticLevel,'intermediate');
  assert.ok(first.progress.total>=5,'15 minutes should cover several authored topics');
  assert.equal(first.interaction.type,'move');
  assert.notEqual(first.progress.topic,'board');
  assert.doesNotMatch(JSON.stringify({...first,session:'[sealed]'}),/"solutions"|"proof"|"correct":/);
  const answered=await call('advance_learning',{session:first.session,action:'answer',answer:'a8'});
  assert.equal(answered.interaction.type,'next');
  assert.equal(answered.evidence.withheld,true);
  assert.equal(answered.feedback.correct,undefined);
  const resumed=await call('advance_learning',{session:answered.session,action:'resume'});
  assert.equal(resumed.exerciseId,answered.exerciseId);
  const next=await call('advance_learning',{session:resumed.session,action:'next'});
  assert.notEqual(next.exerciseId,first.exerciseId);
  assert.equal(next.progress.step,2);
});
