// Independent consumer workflow QA through actual MCP transport. Scripted
// assessment answers are synthetic controlled evidence, never human learning.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {Chess} from 'chess.js';
import {toUci} from '../src/rules.mjs';
import {learningBank} from '../src/learning-bank.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createConsumerLearning} from '../src/consumer-learning.mjs';
import {createProtectedAccountServer} from '../src/account-http.mjs';
import {ACCOUNT_SCOPES,createAccountTokenVerifier} from '../src/account-auth.mjs';
import {openAccountStore} from '../src/account-store.mjs';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request as httpRequest} from 'node:http';
const secret='Independent local QA only synthetic learning secret 32+ bytes';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function open(t,{enginePath}={}){
 const service=createConsumerHttp({...(enginePath?{enginePath}:{}),extension:createOvernightConsumerExtension({learningSecret:secret})});
 await new Promise((r,j)=>{service.once('error',j);service.listen(0,'127.0.0.1',r);});
 const client=new Client({name:'independent-learning-journey-qa',version:'1'});
 await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${service.address().port}/mcp`)));
 t.after(async()=>{await client.close();await new Promise(r=>{service.close(r);service.closeAllConnections();});});
 return {client,ask:(name,args)=>client.callTool({name,arguments:args})};
}
const data=r=>{assert.ok(!r.isError,JSON.stringify(r.content));assert.ok(r.structuredContent,JSON.stringify(r.content));return r.structuredContent;};
const txt=r=>r.content.map(c=>c.text??'').join('\n');
const act=async(ask,s,action,extra={})=>ask('advance_learning',{session:s.session,action,...extra});
const answer=async(ask,s,value)=>act(ask,s,s.interaction.type==='choice'?'answer':'move',s.interaction.type==='choice'?{answer:value}:{move:value});
// Two-sided 95% normal quantile; rounding z to 1.96 changes one displayed tenth for n=3.
const q=(correct,n)=>{const z=1.959963984540054,p=correct/n,den=1+z*z/n,center=(p+z*z/(2*n))/den,margin=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/den;return [Math.max(0,center-margin),Math.min(1,center+margin)].map(v=>Math.round(v*1000)/10);};
const planArgs={focus:'time-pressure',minutes:15};

test('mixed opening diagnostic uses observed strata, intervals and finite novelty, without arbitrary overall skill or text-only loss',async t=>{
 const {ask,client}=await open(t);const tools=(await client.listTools()).tools;
 for(const n of ['plan_chess_training','get_player_skill_profile','get_learning_evidence'])assert.equal(tools.find(x=>x.name===n)._meta?.ui?.resourceUri,undefined);
 assert.ok(tools.find(x=>x.name==='start_learning')._meta.ui.resourceUri);
 // Scripted user: “Assess my opening knowledge. Is my impression accurate
 // that I know the basics but struggle with intermediate opening decisions?”
 // Tool selections are from the actual MCP schema; no model provider called.
 const initial=data(await ask('plan_chess_training',{focus:'opening',minutes:15}));
 const known=initial.evidence.assessmentAvailability.bands.filter(b=>b.topic==='opening');assert.ok(known.length>=2);assert.ok(known.every(b=>b.unseenFamilies===b.totalFamilies));
 const novel=data(await ask('start_learning',{mode:'beginner'}));const fresh=data(await ask('get_player_skill_profile',{learningSession:novel.session,permitted:true}));const position=fresh.dimensions.find(d=>d.id==='positional-understanding').nextAssessment;assert.equal(position.recordedAttemptsInBand,0);assert.ok(position.newFamiliesAvailable>=3);assert.equal(position.canReachMinimumComparableCount,true,'fresh attainable comparable sample cannot be labelled unreachable');
 let s=data(await ask('start_learning',{mode:'diagnostic',focus:'opening'}));
 const before=await ask('get_player_skill_profile',{learningSession:s.session,permitted:true});
 assert.ok(!JSON.stringify(before).includes('assessmentRecords'));
 assert.equal(data(before).coverage.assessmentAttempts,0);
 const blockedPlan=await ask('plan_chess_training',{session:s.session,focus:'opening',minutes:15});assert.ok(blockedPlan.isError);
 const b=learningBank(),observed=new Map();
 while(s.exerciseId){
   assert.equal(s.evidence.withheld,true);assert.equal(s.evidence.assessmentAvailability,undefined);assert.equal(s.interaction.canHint,false);
   const row=b.all.get(s.exerciseId);assert.ok(row);assert.equal(row.topic,'opening');
   // Deliberately stipulated synthetic outcomes: basics correct, subsequent
   // authored difficulty categories wrong. This is not a test of ability.
   const good=row.difficulty===1,value=good?row.solutions[0]:row.type==='choice'?row.choices.find(c=>!row.solutions.includes(c.id)).id:new Chess(row.fen).moves({verbose:true}).map(toUci).find(u=>!row.solutions.includes(u));
   assert.ok(value);const r=await answer(ask,s,value);s=data(r);assert.equal(s.feedback.correct,undefined);assert.equal(s.evidence.withheld,true);assert.match(txt(r),/Do not reveal grading/);
   const x=observed.get(row.difficulty)??{attempts:0,correct:0};x.attempts++;x.correct+=Number(good);observed.set(row.difficulty,x);
   s=data(await act(ask,s,'next'));
 }
 assert.equal(s.interaction.type,'complete');
 const response=await ask('get_player_skill_profile',{learningSession:s.session,permitted:true});const profile=data(response);const opening=profile.dimensions.find(d=>d.id==='opening-knowledge');
 const a=opening.assessment;assert.equal(a.predictionStatus,'mixed-strata');assert.equal(a.estimatePct,null);assert.equal(a.interval95,null);
 const line=txt(response).split('\n').find(l=>l.startsWith('Opening knowledge:'));assert.ok(line);assert.match(line,/no combined prediction/);
 for(const band of a.byStratum){const expected=observed.get(band.difficulty);assert.equal(band.attempts,expected.attempts);assert.equal(band.correct,expected.correct);assert.deepEqual(band.interval95,q(expected.correct,expected.attempts));assert.ok(line.includes(`${band.correct}/${band.attempts}`));
   // A host with only ordinary MCP text must also receive the uncertainty.
   for(const bound of band.interval95)if(bound>0&&bound<100)assert.ok(line.includes(String(bound)),`missing observed interval in text-only skill result: ${line}`);
 }
 assert.ok(s.evidence.assessmentAvailability.bands.filter(b=>b.topic==='opening').every(b=>b.unseenFamilies===0));
 assert.equal(opening.nextAssessment.status,'no-unencountered-family');
 const plan=data(await ask('plan_chess_training',{session:s.session,focus:'opening',minutes:15}));const targeted=plan.activities.find(a=>a.activity==='targeted-practice');assert.ok(targeted);assert.match(targeted.reason,/authored difficulty/);assert.ok(targeted.difficulty<=2);
});

test('actual 15-minute time-pressure plan exposes launch arguments, reserves review and accepts a late correct move without assessment inflation',async t=>{
 const {ask}=await open(t);const r=await ask('plan_chess_training',planArgs),p=data(r);const x=p.timePressureSummary;
 assert.equal(x.attemptTargetSeconds+x.reservedReviewSeconds+x.untimedInstructionAndReviewSeconds,p.plannedMinutes*60);assert.equal(x.plannedSeconds+x.unallocatedSeconds,15*60);
 for(const item of p.activities){assert.notEqual(item.activity,'diagnostic','practice-check launch must not be advertised as a diagnostic');assert.equal(item.startArguments.exerciseId,item.exerciseId);assert.equal(item.startArguments.mode,'practice');assert.ok(txt(r).includes(JSON.stringify(item.startArguments)));const timing=item.practiceTiming;if(timing.mode==='timed'){assert.equal(timing.targetSeconds+timing.reviewSeconds,item.plannedMinutes*60);assert.ok(timing.reviewSeconds>=timing.minimumReviewSeconds);}else assert.equal(item.startArguments.timedSeconds,undefined);}
 // Exercise the alternative auto-queue entry through actual MCP. Skip
 // each question rather than pretending to solve it; each new row must
 // apply its own planned timer (including multi-move vs one-move).
 let auto=data(await ask('start_learning',{mode:'practice',...planArgs}));
 for(const planned of p.activities){assert.equal(auto.exerciseId,planned.exerciseId);assert.equal(auto.timing?.targetSeconds,planned.practiceTiming.mode==='timed'?planned.practiceTiming.targetSeconds:undefined);auto=data(await act(ask,auto,'skip'));auto=data(await act(ask,auto,'next'));}
 assert.equal(auto.interaction.type,'complete');assert.equal(auto.evidence.assessmentFirstAttempts,0);
 const bank=learningBank(),item=p.activities.find(a=>a.practiceTiming.mode==='timed'&&bank.all.get(a.exerciseId).proof?.withinMoves!==2&&bank.all.get(a.exerciseId).type==='move');assert.ok(item);
 const row=bank.all.get(item.exerciseId);
 // A real wall-clock wait proves the service timeout is a soft practice
 // target, not a move legality rule or independent speed measurement.
 let s=data(await ask('start_learning',{...item.startArguments,timedSeconds:10}));assert.equal(s.exerciseId,item.exerciseId);assert.equal(s.timing.targetSeconds,10);assert.equal(s.timing.expired,false);
 await pause(10150);
 const late=await answer(ask,s,row.solutions[0]);s=data(late);assert.equal(s.feedback.correct,true);assert.equal(s.timing.expired,true);assert.match(txt(late),/Late correct answers remain legal/);assert.match(s.timing.interpretation,/not a player-speed measurement/);
 assert.equal(s.evidence.assessmentFirstAttempts,0);assert.equal(s.evidence.practiceFirstAttempts,1);s=data(await act(ask,s,'next'));
 s=data(await ask('start_learning',{...item.startArguments,timedSeconds:10,session:s.session}));s=data(await answer(ask,s,row.solutions[0]));assert.equal(s.feedback.correct,true);assert.equal(s.evidence.familiarCompletions,1);assert.equal(s.evidence.practiceFirstAttempts,1);assert.equal(s.evidence.assessmentFirstAttempts,0);
});

test('guided remediation is untimed even with automatic time-pressure practice entry',async t=>{
 const {ask}=await open(t);const result=data(await ask('search_learning_library',{focus:'tactics',difficulty:'beginner'})),item=result.items.find(x=>x.title.includes('mate not stalemate'));assert.ok(item);
 let s=data(await ask('start_learning',{mode:'practice',exerciseId:item.exerciseId,focus:'tactics'}));s=data(await act(ask,s,'move',{move:'g6f5'}));assert.equal(s.feedback.correct,false);s=data(await act(ask,s,'hint'));s=data(await act(ask,s,'move',{move:'g6g7'}));assert.equal(s.feedback.correct,true);s=data(await act(ask,s,'next'));
 const p=data(await ask('plan_chess_training',{...planArgs,session:s.session}));const guided=p.activities[0];assert.equal(guided.activity,'guided-lesson');assert.equal(guided.practiceTiming.mode,'untimed');assert.equal(guided.startArguments.timedSeconds,undefined);
 const explicit=data(await ask('start_learning',{...guided.startArguments,session:s.session}));assert.equal(explicit.exerciseId,guided.exerciseId);assert.equal(explicit.timing,undefined);
 // This is a distinct exercise-launch route which the natural-language host
 // can discover. Starting the entire plan must not turn a guided lesson
 // into a timed assessment, or silently apply the wrong per-item clock.
 const auto=await ask('start_learning',{mode:'practice',...planArgs,session:s.session});
 if(auto.isError){assert.match(txt(auto),/plan|launch|start options/i);return;}
 const d=data(auto);assert.equal(d.exerciseId,guided.exerciseId);assert.equal(d.timing,undefined,'automatically launched guided lesson unexpectedly carries a timer');assert.equal(d.evidence.assessmentFirstAttempts,0);
});

test('text-only seven-day timed plan retains all start arguments and dates within response bounds',async t=>{
 const {ask}=await open(t);const r=await ask('plan_chess_training',{...planArgs,days:7});const p=data(r),text=txt(r);
 assert.equal(p.week.length,7);assert.ok(p.week.every(d=>d.plannedMinutes+d.unfilledMinutes===15));
 for(const day of p.week){assert.ok(text.includes(day.date),`missing text-only date ${day.date}`);for(const a of day.activities){assert.ok(text.includes(a.exerciseId),`missing text-only launch ${a.exerciseId}`);assert.equal(a.startArguments.mode,'practice');}}
 assert.match(text,/heuristics|not .*calibrat|not .*mastery/i);
});


test('staged saved account text-only weekly plan and current-version timed launch remain private',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'oc-training-qa-'));const now=1_800_000_000_000;const issuer='https://fixture-id.example',resource='https://fixture-chess.example/account/mcp';
 const claims={active:true,iss:issuer,aud:resource,sub:'synthetic-player',client_id:'synthetic-assistant',token_type:'Bearer',exp:now/1000+600,scope:`${ACCOUNT_SCOPES.read} ${ACCOUNT_SCOPES.write}`};
 const verifier=createAccountTokenVerifier({issuer,resource,introspectionEndpoint:issuer+'/introspect',clientId:'synthetic-introspection',clientSecret:'synthetic-only',now:()=>now,fetcher:async(_,init)=>Response.json(init.body.get('token')==='fake-training-token'?claims:{active:false})});
 const learningService=createConsumerLearning({secret,now:()=>now,sessionTtlDays:730});
 const store=openAccountStore(join(dir,'account.sqlite'),{oauthVerifier:verifier,now:()=>now,learningService});
 const service=createProtectedAccountServer({store});await new Promise((r,j)=>{service.once('error',j);service.listen(0,'127.0.0.1',r);});
 const fakeHostFetch=(url,init={})=>new Promise((resolve,reject)=>{const req=httpRequest(url,{method:init.method??'GET',headers:Object.fromEntries(new Headers(init.headers)),signal:init.signal},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.once('error',reject);res.on('end',()=>resolve(new Response([204,205,304].includes(res.statusCode)?null:Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));});req.once('error',reject);req.end(init.body??undefined);});
 const client=new Client({name:'synthetic-saved-learning-qa',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${service.address().port}/account/mcp`),{fetch:fakeHostFetch,requestInit:{headers:{host:'fixture-chess.example',authorization:'Bearer fake-training-token'}}}));
 t.after(async()=>{await client.close();await new Promise(r=>{service.close(r);service.closeAllConnections();});store.close();rmSync(dir,{recursive:true,force:true});});
 const ask=(name,args)=>client.callTool({name,arguments:args});
 data(await ask('create_player_profile',{saveConfirmed:true}));
 const tools=(await client.listTools()).tools;
 const options=tools.find(x=>x.name==='start_saved_learning').inputSchema.properties.options.properties.focus.enum;
 for(const desired of ['positional','strategy','threat','comprehensive'])assert.ok(options.includes(desired),`saved diagnostic focus missing ${desired}`);
 const r=await ask('plan_saved_learning',{...planArgs,days:7}),p=data(r);assert.equal(p.week.length,7);assert.doesNotMatch(JSON.stringify(r),/fake-training-token|oclearn1\.|synthetic-introspection/);
 const item=p.activities.find(a=>a.practiceTiming.mode==='timed');assert.ok(item);let s=data(await ask('start_saved_learning',{options:{...item.startArguments,timedSeconds:10},saveConfirmed:true}));assert.equal(s.exerciseId,item.exerciseId);assert.equal(s.timing.targetSeconds,10);assert.equal(s.version,1);assert.equal(s.evidence.assessmentFirstAttempts,0);
 const resumed=await ask('resume_saved_learning',{});assert.equal(data(resumed).version,1);assert.doesNotMatch(JSON.stringify(resumed),/fake-training-token|oclearn1\.|synthetic-introspection/);
 for(const day of p.week){assert.ok(txt(r).includes(day.date),`missing saved plan text-only date ${day.date}`);for(const a of day.activities)assert.ok(txt(r).includes(a.exerciseId),`missing saved plan launch option ${a.exerciseId}`);}
});

test('profile exact comparable band launches only unexposed matched diagnostics after native personal practice',
 {skip:!existsSync(process.env.OPENCHESS_TEST_STOCKFISH??'/usr/games/stockfish')},async t=>{
 const enginePath=process.env.OPENCHESS_TEST_STOCKFISH??'/usr/games/stockfish';
 const {ask,client}=await open(t,{enginePath});
 const pgn='[White "Fixture Alice"]\n[Black "Fixture Bob"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Nc6 0-1';
 let s=data(await ask('start_personal_practice',{pgn,player:'Fixture Bob',permitted:true,minutes:5,limit:1}));
 assert.equal(s.personalPractice.familiar,true);assert.equal(s.personalPracticeCoverage.gradableDrills,1);
 assert.ok(!JSON.stringify({...s,session:'[sealed]'}).includes('d8h4'));
 s=data(await answer(ask,s,'d8h4'));
 assert.equal(s.feedback.correct,true);assert.equal(s.evidence.personalPracticeCompletions,1);assert.equal(s.evidence.assessmentFirstAttempts,0);
 const pr=await ask('get_player_skill_profile',{learningSession:s.session,pgn,player:'Fixture Bob',permitted:true}),profile=data(pr);
 const next=profile.dimensions.find(d=>d.id==='calculation').nextAssessment;
 assert.equal(next.status,'available');assert.equal(next.topic,'calculation');assert.ok(next.newFamiliesAvailable>=3);
 assert.deepEqual(next.startArguments,{mode:'diagnostic',focus:next.focus,assessmentBand:{topic:next.topic,difficulty:next.difficulty}});
 assert.ok(profile.assessmentPlan.some(plan=>txt(pr).includes(JSON.stringify(plan.startArguments))),'text-only recommended start arguments missing');
 assert.ok((await client.listTools()).tools.find(x=>x.name==='start_learning').inputSchema.properties.assessmentBand);
 assert.ok((await ask('start_learning',{...next.startArguments,mode:'practice',session:s.session})).isError);
 assert.ok((await ask('start_learning',{...next.startArguments,assessmentBand:{topic:'no-such-topic',difficulty:next.difficulty},session:s.session})).isError);
 let d=data(await ask('start_learning',{...next.startArguments,session:s.session}));
 const encountered=new Set(),b=learningBank();
 while(d.exerciseId){
  const row=b.all.get(d.exerciseId);assert.equal(row.proof?.withinMoves===2?'calculation':row.topic,next.topic);assert.equal(row.difficulty,next.difficulty);
  assert.ok(!encountered.has(row.family));encountered.add(row.family);
  assert.deepEqual(d.assessmentBand,next.startArguments.assessmentBand);
  assert.equal(d.progress.topic,next.topic);assert.equal(d.evidence.withheld,true);assert.equal(d.interaction.canHint,false);
  // Synthetic acceptance outcome, not an actual player's ability estimate.
  d=data(await answer(ask,d,row.solutions[0]));assert.equal(d.feedback.correct,undefined);
  d=data(await act(ask,d,'next'));
 }
 assert.equal(d.interaction.type,'complete');assert.equal(encountered.size,next.newFamiliesAvailable);
 assert.equal(d.evidence.assessmentFirstAttempts,encountered.size);assert.equal(d.evidence.personalPracticeCompletions,1);
 assert.ok(d.evidence.assessmentRecords.every(r=>r.topic===next.topic&&r.difficulty===next.difficulty));
 assert.equal(d.evidence.topics.find(t=>t.topic==='calculation').assessmentFirstAttempts,encountered.size);
 const nextTry=await ask('start_learning',{...next.startArguments,session:d.session});assert.ok(nextTry.isError);assert.match(txt(nextTry),/no matching assessment families|known exposed/i);
 const oldStyle=data(await ask('start_learning',{mode:'diagnostic',focus:'calculation'}));assert.ok(oldStyle.exerciseId,'ordinary focus still works');
});
