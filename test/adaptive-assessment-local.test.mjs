import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createConsumerLearning,LEARNING_TOKEN_LIMIT} from '../src/consumer-learning.mjs';
import {learningBank} from '../src/learning-bank.mjs';

const SECRET='isolated local adaptive assessment fixture only';
const opts={mode:'diagnostic',focus:'material',diagnosticLevel:'intermediate',adaptiveDiagnostic:true,minutes:6};
const fixture=()=>createConsumerLearning({secret:SECRET,now:()=>1_800_000_000_000,enableLocalAdaptiveDiagnostic:true});
const byCode=code=>error=>error?.code===code;
const act=(learning,step,action,args={})=>learning.act({session:step.session,action,...args});
const bank=()=>learningBank().all;
function wrong(step){
  const row=bank().get(step.exerciseId);
  return row.type==='choice'?step.interaction.choices.find(v=>!row.solutions.includes(v.id)).label:'a1a1';
}
function noCue(step){
  assert.deepEqual(step.evidence,{withheld:true,limitation:'Results appear at the end of the diagnostic.'});
  assert.doesNotMatch(JSON.stringify({...step,session:'[sealed]'}),/"(?:solutions|proof|correct|basis|difficulty|firstAttempt|adaptiveRevision)":/);
  assert.equal(step.progress.total,null);
}

test('only local opt-in enables a separate envelope; the established fixed path stays usable',()=>{
  const standard=createConsumerLearning({secret:SECRET,now:()=>1_800_000_000_000}),enabled=fixture();
  assert.throws(()=>standard.start(opts),byCode('INVALID_LEARNING_REQUEST'));
  const fixed=standard.start({mode:'diagnostic',diagnosticLevel:'intermediate',focus:'material'});
  assert.match(fixed.session,/^oclearn1\./);
  assert.equal(typeof fixed.progress.total,'number');
  assert.equal(act(enabled,fixed,'resume').exerciseId,fixed.exerciseId);
  const experimental=enabled.start(opts);
  assert.match(experimental.session,/^oclearn2\./);
  assert.ok(experimental.session.length<=LEARNING_TOKEN_LIMIT);
  assert.equal(experimental.adaptiveDiagnostic,true);
  noCue(experimental);
  assert.equal(act(fixture(),experimental,'resume').exerciseId,experimental.exerciseId);
  assert.throws(()=>act(standard,experimental,'resume'),byCode('INVALID_LEARNING_SESSION'));
  assert.throws(()=>fixture().start({...opts,focus:'time-pressure'}),byCode('INVALID_LEARNING_REQUEST'));
  assert.throws(()=>createConsumerLearning({secret:SECRET,sessionTtlDays:365,enableLocalAdaptiveDiagnostic:true}),/local anonymous lifetime/);
});

test('15 minutes bounds authored workload only on explicit level and adaptive paths, not the legacy full route',()=>{
  const learning=fixture();
  const completeBySkipping=(extra)=>{
    let step=learning.start({mode:'diagnostic',focus:'comprehensive',minutes:15,...extra});
    const started=step;
    let minutes=0,items=0;
    while(step.interaction.type!=='complete'){
      minutes+=bank().get(step.exerciseId).minutes;
      items++;
      step=act(learning,act(learning,step,'skip'),'next');
    }
    return {started,minutes,items};
  };
  const legacy=completeBySkipping({});
  assert.equal(legacy.started.title,'Board check');
  assert.equal(legacy.started.progress.practiceBudgetMinutes,15);
  assert.equal(legacy.started.progress.estimatedMinutesRemaining,140);
  assert.deepEqual([legacy.items,legacy.minutes],[57,140]);
  for(const [diagnosticLevel,fixedItems,fixedMinutes,adaptiveItems,adaptiveMinutes] of [
    ['foundations',13,15,12,15],['intermediate',7,14,7,14],['advanced',5,15,5,15]
  ]){
    const fixed=completeBySkipping({diagnosticLevel});
    assert.equal(fixed.started.progress.estimatedMinutesRemaining,fixedMinutes);
    assert.deepEqual([fixed.items,fixed.minutes],[fixedItems,fixedMinutes]);
    const adaptive=completeBySkipping({diagnosticLevel,adaptiveDiagnostic:true});
    assert.equal(adaptive.started.progress.total,null);
    assert.deepEqual([adaptive.items,adaptive.minutes],[adaptiveItems,adaptiveMinutes]);
  }
});

test('matched app responses retain only canonical grading and resume uniformly',()=>{
  const learning=fixture(),first=learning.start(opts),row=bank().get(first.exerciseId);
  const correct=act(learning,first,'answer',{answer:row.solutions[0]});
  const incorrect=act(learning,first,'answer',{answer:wrong(first)});
  for(const [a,b] of [[correct,incorrect],[act(learning,correct,'resume'),act(learning,incorrect,'resume')]]){
    noCue(a);noCue(b);
    assert.equal(a.session.length,b.session.length);
    assert.deepEqual({...a,session:null},{...b,session:null});
  }
});

test('review and personal practice cannot carry an unfinished adaptive attempt',()=>{
  const learning=fixture(),first=learning.start(opts),done=act(learning,first,'answer',{answer:wrong(first)});
  for(const step of [first,done]){
    assert.throws(()=>learning.startPersonal({session:step.session,games:[]}),byCode('LEARNING_DIAGNOSTIC_ACTIVE'));
    assert.throws(()=>learning.startReviewPractice({session:step.session}),byCode('LEARNING_DIAGNOSTIC_ACTIVE'));
    noCue(act(learning,step,'resume'));
  }
});

test('persisted known exposure prevents reuse after 245 newer terminal records evict its first attempt',()=>{
  const learning=fixture(),first=learning.start(opts),attempt=act(learning,first,'answer',{answer:wrong(first)});
  noCue(attempt);
  let s=attempt;
  s=act(learning,s,'next');
  while(s.interaction.type!=='complete')s=act(learning,act(learning,s,'skip'),'next');
  assert.equal(s.evidence.assessmentFirstAttempts,1);
  for(let i=0;i<245;i++){
    s=learning.start({mode:'beginner',session:s.session});
    s=act(learning,s,'skip');
    assert.ok(s.session.length<=LEARNING_TOKEN_LIMIT);
  }
  const retained=learning.getEvidence({session:s.session});
  assert.equal(retained.assessmentFirstAttempts,0,'older actual grade was compacted');
  const fresh=fixture().start({...opts,session:s.session});
  assert.notEqual(fresh.exerciseId,first.exerciseId);
  assert.notEqual(bank().get(fresh.exerciseId).family,bank().get(first.exerciseId).family);
  assert.match(fresh.session,/^oclearn2\./);
  noCue(fresh);
});

test('real local stdio MCP discloses no interim score, resumes, and adapts after repeated independent misses',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'openchess-adaptive-local-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const transport=enabled=>new StdioClientTransport({
    command:process.execPath,args:[fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url)),'mcp'],
    env:{PATH:process.env.PATH??'',HOME:dir,OPENCHESS_DB:join(dir,'never-player.sqlite'),OPENCHESS_LEARNING_SECRET:SECRET,
      OPENCHESS_LOCAL_ADAPTIVE_DIAGNOSTIC:enabled?'1':'0'},stderr:'pipe'
  });
  const connect=async enabled=>{
    const c=new Client({name:'isolated-local-adaptive-sdk-fixture',version:'1'});t.after(()=>c.close());await c.connect(transport(enabled));return c;
  };
  const call=(c,name,args)=>c.callTool({name,arguments:args});
  const plain=async(c,name,args)=>{const result=await call(c,name,args);assert.ok(!result.isError,JSON.stringify(result.content));return JSON.parse(result.content[0].text);};
  let c=await connect(true);
  const advertised=(await c.listTools()).tools.find(tool=>tool.name==='start_learning');
  assert.ok(advertised.inputSchema.properties.adaptiveDiagnostic);
  const first=await plain(c,'start_learning',opts);
  assert.equal(bank().get(first.exerciseId).difficulty,2);
  noCue(first);
  const proceed=(client,s,action,args={})=>plain(client,'advance_learning',{session:s.session,action,...args});
  const ambiguity=await call(c,'advance_learning',{session:first.session,action:'answer',answer:'two possible moves fixture'});
  assert.equal(ambiguity.isError,true);
  assert.match(ambiguity.content[0].text,/^LEARNING_CLARIFY_ANSWER:/);
  assert.doesNotMatch(ambiguity.content[0].text,/two possible moves fixture|oclearn[12]\./);
  const answered=await proceed(c,first,'answer',{answer:wrong(first)});
  noCue(answered);
  for(const step of [first,answered]){
    for(const target of [{mode:'beginner'},{mode:'practice'},{mode:'diagnostic'},{...opts}]){
      const blocked=await call(c,'start_learning',{...target,session:step.session});
      assert.equal(blocked.isError,true);
      assert.match(blocked.content[0].text,/^LEARNING_DIAGNOSTIC_ACTIVE:/);
      assert.doesNotMatch(JSON.stringify(blocked),/assessmentFirstAttempts|solutions|oclearn[12]\./);
    }
    assert.equal((await call(c,'plan_chess_training',{session:step.session})).isError,true);
    assert.deepEqual(await plain(c,'get_learning_evidence',{session:step.session}),step.evidence);
    noCue(await proceed(c,step,'resume'));
  }
  await c.close();
  c=await connect(true);
  const resumed=await proceed(c,answered,'resume');
  assert.equal(resumed.interaction.type,'next');
  assert.equal(resumed.exerciseId,first.exerciseId);
  noCue(resumed);
  const second=await proceed(c,resumed,'next');
  assert.equal(bank().get(second.exerciseId).difficulty,2);
  assert.notEqual(second.exerciseId,first.exerciseId);
  noCue(second);
  const third=await proceed(c,await proceed(c,second,'answer',{answer:wrong(second)}),'next');
  assert.equal(bank().get(third.exerciseId).difficulty,1,'lower tier only after two same-band misses');
  noCue(third);
  const complete=await proceed(c,await proceed(c,third,'skip'),'next');
  assert.equal(complete.interaction.type,'complete');
  assert.equal(complete.progress.total,3);
  assert.equal(complete.evidence.assessmentFirstAttempts,2);
  assert.equal(complete.evidence.assessmentFirstCorrect,0);
  const carried=await plain(c,'start_learning',{mode:'beginner',session:complete.session});
  assert.equal(carried.evidence.assessmentFirstAttempts,2);
  const disabled=await connect(false);
  const tool=(await disabled.listTools()).tools.find(r=>r.name==='start_learning');
  assert.ok(!Object.hasOwn(tool.inputSchema.properties,'adaptiveDiagnostic'));
  assert.equal((await call(disabled,'advance_learning',{session:resumed.session,action:'resume'})).isError,true);
});
