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

test('HTTP MCP returns safe dialogue recovery codes and retries without consuming the original question',async t=>{
  const server=createConsumerHttp({extension:createOvernightConsumerExtension({learningSecret:secret})});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const client=new Client({name:'synthetic-learning-recovery-fixture',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(()=>client.close());
  const call=(name,args)=>client.callTool({name,arguments:args});
  const begin=await call('start_learning',{mode:'diagnostic',diagnosticLevel:'foundations',minutes:2});
  assert.ok(!begin.isError);
  const first=begin.structuredContent;
  const action=(session,action,args={})=>call('advance_learning',{session,action,...args});
  const checkError=(result,code,guide)=>{
    assert.equal(result.isError,true);
    assert.deepEqual(Object.keys(result.structuredContent).sort(),['code','kind','message']);
    assert.equal(result.structuredContent.kind,'learning-action-error');
    assert.equal(result.structuredContent.code,code);
    assert.match(result.content[0].text,guide);
    const serialized=JSON.stringify(result);
    assert.doesNotMatch(serialized,/oclearn1\.|learner-private-sentinel|solutions|stack/);
  };
  const ambiguous=await action(first.session,'answer',{answer:'d3 or d8 learner-private-sentinel'});
  checkError(ambiguous,'LEARNING_CLARIFY_ANSWER',/No attempt was recorded/);
  const retry=await action(first.session,'answer',{answer:'My answer is d3?'});
  assert.ok(!retry.isError);
  assert.equal(retry.structuredContent.interaction.type,'next');
  assert.equal(retry.structuredContent.progress.completed,1);
  assert.equal(retry.structuredContent.evidence.withheld,true);
  checkError(await action(first.session,'next'),'LEARNING_RESPONSE_REQUIRED',/continuation from that response/);
  checkError(await action(retry.structuredContent.session,'answer',{answer:'d8'}),'LEARNING_NEXT_REQUIRED',/already recorded/);
  const next=await action(retry.structuredContent.session,'next');
  assert.ok(!next.isError);
  assert.notEqual(next.structuredContent.exerciseId,first.exerciseId);
  assert.equal(next.structuredContent.progress.step,2);
});

test('shorthand promotion clarifies without scoring, explicit knight promotion proceeds',()=>{
  const learning=fixture();
  const exercise=learning.library({query:'underpromotion'}).items.find(row=>row.title==='Beginner underpromotion practice');
  assert.ok(exercise);
  const first=learning.start({mode:'practice',exerciseId:exercise.exerciseId});
  for(const answer of ['I would play b8','b7-b8','bxa8']){
    assert.throws(()=>act(learning,first,'answer',{answer}),byCode('LEARNING_CLARIFY_ANSWER'));
  }
  const current=act(learning,first,'resume');
  assert.equal(current.interaction.type,'move');
  assert.equal(current.progress.completed,0);
  assert.equal(current.positions[0].fen,first.positions[0].fen);
  const correct=act(learning,first,'answer',{answer:'b8=N'});
  assert.equal(correct.feedback.correct,true);
  assert.equal(correct.feedback.legal,true);
  assert.equal(correct.evidence.practiceFirstAttempts,1);
  assert.equal(correct.evidence.practiceFirstCorrect,1);
  assert.equal(act(learning,first,'answer',{answer:'b8n'}).feedback.correct,true);
  // Another file's promotion requires a capture in this position.
  const illegal=act(learning,first,'answer',{answer:'a8'});
  assert.equal(illegal.feedback.legal,false);
  assert.equal(illegal.feedback.correct,false);
  assert.equal(illegal.positions[0].fen,first.positions[0].fen);
});
