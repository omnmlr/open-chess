// QA-only. Actual local MCP CLI; no model account, public network, or live game.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {compareOpeningPreferences} from '../src/opening-preference.mjs';
const dir=mkdtempSync(join(tmpdir(),'openchess-education-witness-'));
const cli=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
const transcript=[];
let active;
const connect=async enabled=>{
  const c=new Client({name:'synthetic-education-witness',version:'1'});
  await c.connect(new StdioClientTransport({
    command:process.execPath,args:[cli,'mcp'],stderr:'pipe',
    env:{PATH:process.env.PATH??'',HOME:dir,OPENCHESS_DB:join(dir,'fixture.sqlite'),
      OPENCHESS_LEARNING_SECRET:'disposable synthetic test fixture, no actual credentials',
      OPENCHESS_EXPERIMENTAL_LOCAL_OPENING_COURSE:enabled?'1':'0',
      OPENCHESS_LOCAL_ADAPTIVE_DIAGNOSTIC:'0',OPENCHESS_EXPERIMENT_LOCAL_TWO_PLAYER:'0'}
  }));
  return c;
};
const raw=(name,args)=>active.callTool({name,arguments:args});
const plain=async(name,args)=>{
  const r=await raw(name,args);
  assert.ok(!r.isError,'Local synthetic call rejected');
  return JSON.parse(r.content[0].text);
};
function courseStep(label,s){
  const last=s.positions.at(-1);
  transcript.push({label,revision:s.revision,turn:s.turnRole,sideToMove:s.sideToMove,learnerColor:s.learnerColor,visiblePosition:{fen:last.fen,ply:last.ply,uci:last.uci??null},feedback:s.feedback?.code??null,scriptedWhite:s.opponentReply?{uci:s.opponentReply.uci,role:s.opponentReply.role}:null,evidence:s.evidence?.kind??null});
}
try{
  active=await connect(false);
  const defaultTools=(await active.listTools()).tools.map(t=>t.name);
  assert.ok(!defaultTools.includes('start_opening_course'));
  assert.ok(!defaultTools.includes('compare_two_local_player_archives'));
  transcript.push({label:'Default discovery',openingCourse:false,twoArchiveComparison:false});
  const begin=await plain('start_learning',{mode:'diagnostic',diagnosticLevel:'foundations',minutes:2});
  assert.equal(begin.progress.completed,0);
  const ambiguous=await raw('advance_learning',{session:begin.session,action:'answer',answer:'d3 or d8'});
  assert.equal(ambiguous.isError,true);assert.match(ambiguous.content[0].text,/OpenChess could not complete this operation/);
  const resumedBefore=await plain('advance_learning',{session:begin.session,action:'resume'});
  assert.equal(resumedBefore.exerciseId,begin.exerciseId);assert.equal(resumedBefore.progress.completed,0);
  transcript.push({label:'Ambiguous fixed local CLI diagnostic answer',code:'generic safe local refusal',creditedAttempts:0,originalQuestionPreserved:true});
  const wrong=await plain('advance_learning',{session:begin.session,action:'answer',answer:'My answer is d3?'});
  assert.equal(wrong.progress.completed,1);assert.equal(wrong.evidence.withheld,true);assert.equal(wrong.feedback.correct,undefined);
  const resumed=await plain('advance_learning',{session:wrong.session,action:'resume'});
  assert.equal(resumed.exerciseId,wrong.exerciseId);
  const next=await plain('advance_learning',{session:resumed.session,action:'next'});
  assert.notEqual(next.exerciseId,begin.exerciseId);
  transcript.push({label:'Definite wrong diagnostic answer, then resume',recordedAttempts:1,gradesWithheld:true,advancedToNextQuestion:true});
  await active.close();active=null;

  // Anonymous HTTP has specific safe recovery (the older fixed local CLI
  // intentionally leaves the generic failure envelope unchanged).
  const server=createConsumerHttp({extension:createOvernightConsumerExtension({learningSecret:'ephemeral synthetic loopback witness only, no account secret'})});
  await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
  const http=new Client({name:'synthetic-http-education-witness',version:'1'});
  try{
    await http.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
    const initial=await http.callTool({name:'start_learning',arguments:{mode:'diagnostic',diagnosticLevel:'foundations',minutes:2}});
    assert.ok(!initial.isError);const a=initial.structuredContent;
    const err=await http.callTool({name:'advance_learning',arguments:{session:a.session,action:'answer',answer:'d3 or d8'}});
    assert.equal(err.isError,true);assert.equal(err.structuredContent.code,'LEARNING_CLARIFY_ANSWER');
    const answer=await http.callTool({name:'advance_learning',arguments:{session:a.session,action:'answer',answer:'My answer is d3?'}});
    assert.ok(!answer.isError);assert.equal(answer.structuredContent.progress.completed,1);assert.equal(answer.structuredContent.evidence.withheld,true);
    const current=await http.callTool({name:'advance_learning',arguments:{session:answer.structuredContent.session,action:'resume'}});
    assert.ok(!current.isError);assert.equal(current.structuredContent.exerciseId,answer.structuredContent.exerciseId);
    const following=await http.callTool({name:'advance_learning',arguments:{session:current.structuredContent.session,action:'next'}});
    assert.ok(!following.isError);assert.notEqual(following.structuredContent.exerciseId,a.exerciseId);
    transcript.push({label:'Actual anonymous HTTP MCP diagnostic recovery',code:'LEARNING_CLARIFY_ANSWER',wrongAttemptRecordedOnce:true,gradesWithheld:true,resumedAndAdvanced:true});
  }finally{await http.close();await new Promise(yes=>{server.close(yes);server.closeAllConnections();});}

  active=await connect(true);
  const optionalTools=(await active.listTools()).tools.map(t=>t.name);
  assert.ok(optionalTools.includes('start_opening_course')&&optionalTools.includes('continue_opening_course'));
  assert.ok(!optionalTools.includes('compare_two_local_player_archives'));
  let s=await plain('start_opening_course',{course:'caro-kann',mode:'guided',permitted:true});
  assert.equal(s.turnRole,'your-move');assert.equal(s.sideToMove,'black');assert.equal(s.learnerColor,'black');
  const initial=s;courseStep('Start a guided local Caro-Kann as Black',s);
  const move=async (old,move)=>plain('continue_opening_course',{continuation:old.continuation,action:'move',move,expectedRevision:old.revision,permitted:true});
  s=await move(s,'g1f3');assert.equal(s.feedback.code,'wrong-side');assert.equal(s.positions.at(-1).fen,initial.positions.at(-1).fen);
  courseStep('Attempted a White move; refused, board unchanged',s);
  s=await move(s,'c8f5');assert.equal(s.feedback.code,'accepted');assert.equal(s.opponentReply.role,'scripted-white');assert.equal(s.positions.at(-1).uci,s.opponentReply.uci);assert.equal(s.sideToMove,'black');
  courseStep('Black plays Bf5; one verified White reply; Black to move again',s);
  let resumedCourse=await plain('continue_opening_course',{continuation:s.continuation,action:'resume',permitted:true});
  assert.deepEqual(resumedCourse.positions,s.positions);assert.equal(resumedCourse.opponentReply,undefined);
  courseStep('Resume same process without another White reply',resumedCourse);
  s=await move(resumedCourse,'e7e6');assert.equal(s.turnRole,'complete');assert.equal(s.evidence.kind,'guided-practice');assert.match(s.persistence,/not save to an account or survive restart/);
  courseStep('Finish guided practice',s);
  const denied=await raw('continue_opening_course',{continuation:s.continuation,action:'resume',permitted:false});
  assert.equal(denied.isError,true);
  transcript.push({label:'Nonpermitted use refused',refusal:true,mode:'offline study only',persistence:'private local process only; no account or restart persistence'});
  await active.close();active=null;
  for(const goal of ['open-tactical','repeatable-setup']){
    const result=compareOpeningPreferences({goal,permitted:true});
    transcript.push({label:'Pure local opening preference helper (not a chat tool)',goal,recommendation:result.recommendation?.id,basis:result.recommendation?.basis});
  }
  assert.equal(transcript.at(-2).recommendation,'scotch-game');assert.equal(transcript.at(-1).recommendation,'london-system');
  const receipt={kind:'actual-local-cli-education-witness',sourceCommit:process.env.RELEASE_SHA,scope:'synthetic offline local SDK; no AI-host or hosted product claim',transcript};
  const serialized=JSON.stringify(receipt,null,2);
  assert.doesNotMatch(serialized,/oc-course1\.|oclearn[12]\.|fixture\.sqlite|LEARNING_SECRET/);
  console.log(serialized);
  if(process.env.EDUCATION_RECEIPT)writeFileSync(process.env.EDUCATION_RECEIPT,serialized+'\n');
}finally{await active?.close();rmSync(dir,{recursive:true,force:true});}
