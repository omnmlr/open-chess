import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createPremiumGameReviewer} from '../src/premium-game-review.mjs';
import {createConsumerLearning} from '../src/consumer-learning.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {proveCheckingKnightForks,reviewMoveMotifs} from '../src/review-tactical-geometry.mjs';
import {verifiedReviewPracticeDrills,personalPositionKey} from '../src/personal-learning.mjs';

// Authored position: a genuine queen fork, including two legal king
// recaptures. The same position permits a separate exact mate-defense drill
// after another recorded move. No proprietary puzzle or player data.
const fen='8/4k3/3q4/8/8/4N3/6PP/7K w - - 0 1';
const dead='8/4k3/3q4/8/8/4N3/8/K7 w - - 0 1';
const capturable='8/4k1n1/3q4/8/8/4N3/P6P/K7 w - - 0 1';
const pgn=(position,moves)=>`[SetUp "1"]\n[FEN "${position}"]\n[Result "0-1"]\n\n1. ${moves} 0-1`;
const secret='fixed-local-only-review-and-learning-secret';
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const REAL={skip:!enginePath&&'Use an independently installed native Stockfish binary'};
const runtime={enginePath,nodes:12000,timeoutMs:10000};
const keys=proof=>proof.solutions.map(x=>x.uci).sort();

test('checking-knight exercise enumerates all answers and replies, rejecting draw and capturable-fork controls',()=>{
  const proof=proveCheckingKnightForks({fen});
  assert.equal(proof.status,'exact-enumeration');assert.equal(proof.legalMoveCount,12);
  assert.deepEqual(keys(proof),['e3f5']);
  const answer=proof.solutions[0];
  assert.deepEqual(answer.target,{piece:'q',square:'d6'});assert.equal(answer.opponentReplies,7);
  assert.equal(answer.minimumNominalGainCp,600);
  assert.deepEqual(answer.witnesses.map(x=>x.reply).sort(),['Kd7','Kd8','Ke6','Ke8','Kf6','Kf7','Kf8']);
  assert.ok(answer.witnesses.every(w=>/^Nxd6\+?$/.test(w.capture)));
  assert.deepEqual(answer.witnesses.filter(w=>w.recaptures.length).map(w=>w.reply).sort(),['Kd7','Ke6']);
  assert.ok(answer.witnesses.filter(w=>w.recaptures.length).every(w=>w.minimumNominalGainCp===600&&w.recaptures[0]==='Kxd6'));
  // With no pawns, the very same geometrical fork immediately reaches an
  // insufficient-material draw after Nxd6. Do not grade it as material gain.
  for(const position of [dead,capturable]){
    assert.ok(reviewMoveMotifs({fen:position,line:['e3f5']}).motifs.some(m=>m.kind==='fork-geometry'));
    assert.ok(!keys(proveCheckingKnightForks({fen:position})).includes('e3f5'));
  }
});

test('native Stockfish perft independently verifies the complete positive reply and recapture sets',REAL,()=>{
  const replies=['e7d8','e7e8','e7f8','e7f7','e7f6','e7e6','e7d7'];
  const states=[{fen,moves:[]},{fen,moves:['e3f5']},...replies.flatMap(reply=>[
    {fen,moves:['e3f5',reply]},{fen,moves:['e3f5',reply,'f5d6']}]),{fen:capturable,moves:['e3f5']}];
  const commands=states.flatMap(s=>[`position fen ${s.fen}${s.moves.length?' moves '+s.moves.join(' '):''}`,'go perft 1']);
  const run=spawnSync(enginePath,{input:[...commands,'quit',''].join('\n'),encoding:'utf8',timeout:20_000,maxBuffer:256_000});
  assert.equal(run.status,0,run.error??run.stderr);
  const sets=[];let set=[];
  for(const line of run.stdout.split(/\r?\n/)){
    const m=/^([a-h][1-8][a-h][1-8][qrbn]?):\s+1$/.exec(line.trim());if(m)set.push(m[1]);
    if(/^Nodes searched:/.test(line)){sets.push(set.sort());set=[];}
  }
  assert.equal(sets.length,states.length);
  assert.equal(sets[0].length,12);assert.ok(sets[0].includes('e3f5'));
  assert.deepEqual(sets[1],replies.slice().sort());
  for(let i=0;i<replies.length;i++){
    assert.ok(sets[2+i*2].includes('f5d6'),replies[i]);
    const recaptures=sets[3+i*2].filter(m=>m.slice(2,4)==='d6');
    assert.deepEqual(recaptures,['e7e6','e7d7'].includes(replies[i])?[replies[i].slice(2,4)+'d6']:[]);
  }
  assert.ok(sets.at(-1).includes('g7f5'),'The checking knight is legally capturable in the negative control');
});

test('real review derives a familiar fork drill and keeps distinct same-board defense practice history',REAL,async()=>{
  const reviewer=createPremiumGameReviewer({secret}),learning=createConsumerLearning({secret});
  const defense=await reviewer.reviewPage({pgn:pgn(fen,'Nc4 Qd1#'),permitted:true,pageSize:1,verifySpecialMoves:false},runtime);
  assert.equal(defense.moveEvidence[0].tactical.kind,'played-move-allows-immediate-mate');
  const defenseReceipt=reviewer.createPracticeReceipt({continuation:defense.continuation,ply:1,permitted:true});
  const defenseDrill=verifiedReviewPracticeDrills(defenseReceipt).rows[0];
  let step=learning.startReviewPractice({reviewReceipt:defenseReceipt});
  step=learning.act({session:step.session,action:'move',move:'e3f5'});
  assert.equal(step.feedback.correct,true);assert.equal(step.evidence.familiarCompletions,1);
  const fork=await reviewer.reviewPage({pgn:pgn(fen,'h3 Qc6'),permitted:true,pageSize:1,verifySpecialMoves:false},runtime);
  if(!/Stockfish 19\b/.test(fork.engine))return;
  const moment=fork.criticalMoments.find(m=>m.ply===1);
  assert.equal(moment.category,'blunder');assert.match(moment.practiceGoal,/checking knight fork/);
  assert.equal(moment.explanationEvidence.alternative.san[0],'Nf5+');
  assert.equal(moment.explanationEvidence.alternative.events.find(e=>e.kind==='fork-geometry').shownTargetCapture.san,'Nxd6');
  const forkReceipt=createPremiumGameReviewer({secret}).createPracticeReceipt({continuation:fork.continuation,ply:1,permitted:true});
  const forkDrill=verifiedReviewPracticeDrills(forkReceipt).rows[0];
  assert.deepEqual(forkDrill.solutions,['e3f5']);
  assert.equal(defenseDrill.id,personalPositionKey(fen));assert.notEqual(forkDrill.id,defenseDrill.id);
  step=learning.startReviewPractice({reviewReceipt:forkReceipt,session:step.session,timedSeconds:30});
  assert.match(step.goal,/checking knight move/);assert.equal(step.personalPractice.familiar,true);
  assert.equal(step.evidence.familiarCompletions,1);
  assert.doesNotMatch(JSON.stringify({...step,session:'[sealed]'}),/Nf5|e3f5|solutions/);
  step=learning.act({session:step.session,action:'move',move:'h2h3'});
  assert.equal(step.feedback.correct,false);assert.equal(step.feedback.legal,true);
  step=learning.act({session:step.session,action:'move',move:'e3f5'});
  assert.equal(step.feedback.correct,true);assert.match(step.feedback.message,/every legal answer to the check/);
  assert.equal(step.evidence.familiarCompletions,2);assert.equal(step.evidence.assessmentFirstAttempts,0);
  const restored=createConsumerLearning({secret}).getEvidence({session:step.session});
  assert.equal(restored.personalPracticeCompletions,2);assert.equal(restored.independentFirstAttempts,0);
  // The old exact defense on the very same board still has its original ID
  // and completed history; changing to a fork did not replace it.
  assert.equal(restored.topics.find(x=>x.topic==='defense').familiarCompletions,1);
  assert.equal(restored.topics.find(x=>x.topic==='tactics').familiarCompletions,1);
  const nextReviews=createConsumerLearning({secret}).plan({session:step.session,focus:'tactics'}).nextReviews;
  assert.ok(nextReviews.some(x=>x.exerciseId===defenseDrill.id));
  assert.ok(nextReviews.some(x=>x.exerciseId===forkDrill.id));
  const noGain=await reviewer.reviewPage({pgn:pgn(dead,'Kb2 Qc6'),permitted:true,pageSize:1,verifySpecialMoves:false},runtime);
  assert.throws(()=>reviewer.createPracticeReceipt({continuation:noGain.continuation,ply:1,permitted:true}),{code:'no_review_practice'});
});

test('real review explains a hanging queen and alternative capture without inventing a named tactic',REAL,async()=>{
  const hanging='6k1/8/8/8/8/4r3/4Q3/6K1 w - - 0 1';
  const r=await createPremiumGameReviewer({secret}).reviewPage({pgn:pgn(hanging,'Kh2 Rxe2+'),permitted:true,pageSize:1,verifySpecialMoves:false},runtime);
  if(!/Stockfish 19\b/.test(r.engine))return;
  const e=r.criticalMoments[0].explanationEvidence;
  assert.equal(r.moveEvidence[0].quality.category,'blunder');
  assert.deepEqual(e.played.san.slice(0,2),['Kh2','Rxe2+']);
  const threat=e.played.forcingSteps.find(x=>x.ply===2);
  assert.equal(threat.side,'black');assert.equal(threat.captured,'q');assert.equal(threat.checking,true);
  assert.equal(e.alternative.san[0],'Qxe3');assert.equal(e.alternative.forcingSteps[0].captured,'r');
  assert.ok(e.comparison.nominalDifferenceCp>=1400);assert.equal(e.comparison.expectedScoreLoss,1);
  assert.equal(e.comparison.tacticalContrast,undefined);assert.match(e.basis,/only the first played-line move was recorded/);
  assert.throws(()=>createPremiumGameReviewer({secret}).createPracticeReceipt({continuation:r.continuation,ply:1,permitted:true}),{code:'no_review_practice'});
});

test('actual MCP review and natural follow-up practice expose only evidence until interactive practice is requested',REAL,async t=>{
  const server=createConsumerHttp({enginePath,reviewNodes:12000,extension:createOvernightConsumerExtension({learningSecret:secret})});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const client=new Client({name:'review-fork-practice-test',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(()=>client.close());
  const ask=(name,args)=>client.callTool({name,arguments:args});
  const tools=(await client.listTools()).tools;
  const review=tools.find(x=>x.name==='review_chess_game_page'),practice=tools.find(x=>x.name==='practice_reviewed_chess_mistake');
  assert.equal(review._meta?.ui?.resourceUri,undefined);assert.ok(practice._meta?.ui?.resourceUri);assert.match(practice.description,/checking knight fork/);
  // The tool call is the observed implementation path, not a claim that a
  // named consumer LLM selected it from an actual natural-language chat.
  const first=await ask('review_chess_game_page',{pgn:pgn(fen,'h3 Qc6'),permitted:true,pageSize:1,verifySpecialMoves:false});
  assert.equal(first.isError,undefined);const r=first.structuredContent;
  if(!/Stockfish 19\b/.test(r.engine))return;
  assert.match(first.content[0].text,/Nf5\+.*Nxd6/);
  assert.match(first.content[0].text,/checking knight fork may support an exact missed-tactic exercise/);
  const full=(await ask('review_chess_game_page',{continuation:r.continuation,permitted:true})).structuredContent;
  assert.equal(full.complete,true);assert.ok(full.criticalMoments.some(m=>m.ply===1&&m.explanationEvidence));
  const started=await ask('practice_reviewed_chess_mistake',{continuation:full.continuation,ply:1,permitted:true});
  assert.equal(started.isError,undefined);const step=started.structuredContent;
  assert.match(step.goal,/checking knight move/);assert.match(started.content[0].text,/Text board for a host without custom UI/);
  assert.doesNotMatch(JSON.stringify({...step,session:'[sealed]'}),/Nf5|e3f5|solutions/);
  // Random continuation bytes can spell "Nf5". Check every visible character
  // after masking only the exact session returned alongside the exercise.
  assert.ok(step.session && started.content[0].text.includes(step.session));
  assert.doesNotMatch(started.content[0].text.replace(step.session,'[sealed]'),/Nf5|e3f5|solutions/);
  const solved=(await ask('advance_learning',{session:step.session,action:'move',move:'e3f5'})).structuredContent;
  assert.equal(solved.feedback.correct,true);assert.equal(solved.evidence.familiarCompletions,1);assert.equal(solved.evidence.assessmentFirstAttempts,0);
});
