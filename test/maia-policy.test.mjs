import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkedPosition} from '../src/engine.mjs';
import {predictMaiaPolicy,predictMaiaPolicyBatch,parseMaiaRankedLine,MAIA3_5M} from '../src/maia-policy.mjs';
import {playMaiaTrainingTurn} from '../src/consumer-maia-training.mjs';
import {createReplay} from '../src/rules.mjs';
const executable=process.env.OPENCHESS_TEST_MAIA_EXECUTABLE,checkpointPath=process.env.OPENCHESS_TEST_MAIA_CHECKPOINT;
const runtime={enabled:true,executable,checkpointPath};
const actual={skip:!executable||!checkpointPath?'Set both OPENCHESS_TEST_MAIA_EXECUTABLE and OPENCHESS_TEST_MAIA_CHECKPOINT for real model verification':false};
const opts={permitted:true,localModelOptIn:true};

test('Maia requires permitted offline use, explicit model opt-in and operator configuration',async()=>{
  await assert.rejects(predictMaiaPolicy({permitted:true}),{code:'not_permitted'});
  await assert.rejects(predictMaiaPolicy({...opts}),{code:'disabled'});
  await assert.rejects(predictMaiaPolicy({...opts}, {enabled:true,executable:'/not-installed',checkpointPath:'/not-verified'}),{code:'configuration'});
  await assert.rejects(predictMaiaPolicy({...opts,moves:['e2e5']},runtime),{code:'invalid_position'});
  await assert.rejects(predictMaiaPolicy({...opts,selfElo:Infinity},runtime),{code:'invalid_input'});
  await assert.rejects(predictMaiaPolicy({...opts,temperature:2},runtime),{code:'invalid_input'});
  await assert.rejects(predictMaiaPolicyBatch([],runtime),{code:'invalid_input'});
  await assert.rejects(predictMaiaPolicy({...opts,fen:'7k/6Q1/6K1/8/8/8/8/8 b - - 0 1'},runtime),{code:'terminal_position'});
});
test('Maia UCI parsing keeps policy ranks and human outcome WDL distinct from GUI CP/search evidence',()=>{
  const pos=checkedPosition(undefined,['e2e4']);
  const valid=parseMaiaRankedLine('info depth 1 multipv 1 score cp -214 wdl 380 26 594 pv b8c6',pos);
  assert.equal(valid.san,'Nc6');assert.equal(valid.policyRank,1);assert.equal(valid.humanOutcomeWdl.perspective,'black');
  assert.equal(valid.humanOutcomeWdl.win,380);assert.equal('score' in valid,false);assert.equal('policyProbability' in valid,false);
  assert.throws(()=>parseMaiaRankedLine('info depth 1 multipv 1 score cp 12 wdl 1 2 3 pv b8c6',pos),{code:'invalid_engine_output'});
  assert.throws(()=>parseMaiaRankedLine('info depth 1 multipv 1 score cp 12 wdl 1000 0 0 pv e7e2',pos),{code:'invalid_engine_output'});
  assert.equal(parseMaiaRankedLine('info string loading unrelated diagnostic',pos),null);
});
test('optional training opens or inspects a legal board without launching a model until opponent turn',async()=>{
  await assert.rejects(playMaiaTrainingTurn({permitted:true},runtime),{code:'not_permitted'});
  await assert.rejects(playMaiaTrainingTurn(opts,{}),{code:'disabled'});
  const open=await playMaiaTrainingTurn({...opts,modelRating:1250},{enabled:true,executable:'/not-launched',checkpointPath:'/not-launched'});
  assert.equal(open.action,'inspection');assert.equal(open.phase,'white-to-move');assert.equal(open.engine,null);assert.equal(open.modelStatus,'not-probed-this-turn');
  const mate=await playMaiaTrainingTurn({...opts,startFen:'7k/5Q2/6K1/8/8/8/8/8 w - - 0 1',move:'f7g7'},runtime);
  assert.equal(mate.result,'1-0');assert.equal(mate.phase,'finished');assert.equal(mate.reply,null);
});
test('real pinned Maia-3 CPU: warm isolated batch, ranked legal moves, argmax and sampling',actual,async()=>{
  const a={...opts,moves:['e2e4','e7e5','g1f3'],selfElo:1450,opponentElo:1550,topK:5,temperature:0};
  const b={...opts,moves:['d2d4','g8f6','c2c4'],selfElo:2100,opponentElo:2200,topK:3,temperature:1};
  const out=await predictMaiaPolicyBatch([a,b],runtime);assert.equal(out.resources.processes,1);assert.equal(out.queries.length,2);
  for(const [i,r] of out.queries.entries()){
    assert.equal(r.checkpointSha256,MAIA3_5M.checkpointSha256);assert.equal(r.model,'Maia-3 5M');assert.equal(r.sentExternal,false);
    assert.equal(r.rankedMoves.length,i===0?5:3);assert.equal(new Set(r.rankedMoves.map(m=>m.uci)).size,r.rankedMoves.length);
    const replay=createReplay(r.fen);for(const row of r.rankedMoves){assert.ok(replay.board.moves({verbose:true}).some(m=>m.from+m.to+(m.promotion??'')===row.uci));}
    assert.ok(replay.play(r.selection.uci));
  }
  assert.equal(out.queries[0].selection.uci,out.queries[0].rankedMoves[0].uci);
  assert.equal(out.queries[1].selection.method,'policy-sampling');
  const again=await predictMaiaPolicy(a,runtime);assert.equal(again.selection.uci,out.queries[0].selection.uci);
  assert.deepEqual(again.rankedMoves,out.queries[0].rankedMoves);
});
test('real pinned Maia training opponent plays legal reply and charges only measured model process wall time',actual,async()=>{
  const r=await playMaiaTrainingTurn({...opts,move:'e2e4',modelRating:1200,humanRating:1500,temperature:1},runtime);
  assert.equal(r.phase,'white-to-move');assert.equal(r.moves.length,2);assert.equal(r.engine.name,'Maia-3 5M (local optional model)');
  assert.equal(r.engine.selection.method,'policy-sampling');assert.ok(r.engine.wallMs>0);
  const rr=createReplay(r.startFen);for(const m of r.moves)rr.play(m);assert.equal(rr.board.fen(),r.positions.at(-1).fen);
  const black=await playMaiaTrainingTurn({...opts,humanColor:'black',startFen:'8/4P1k1/4K3/8/8/8/8/8 w - - 0 1',modelRating:1800,humanRating:1500,temperature:0},runtime);
  assert.equal(black.modelStatus,'verified-local-reply');assert.equal(black.moves.length,1);assert.equal(black.userMove,null);
  const custom=createReplay(black.startFen);custom.play(black.reply.uci);assert.equal(custom.board.fen(),black.positions.at(-1).fen);
});
test('timed-out real model command is reaped before next request can run',actual,async()=>{
  await assert.rejects(predictMaiaPolicy(opts,{...runtime,timeoutMs:1}),{code:'timeout'});
  const r=await predictMaiaPolicy({...opts,topK:1},runtime);assert.equal(r.rankedMoves.length,1);assert.ok(r.selection.uci);
});
