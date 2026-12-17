import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Chess,DEFAULT_POSITION} from 'chess.js';
import {createReplay,toUci} from '../src/rules.mjs';
import {ConsumerTrainingError,playConsumerTrainingTurn,CONSUMER_TRAINING_MAX_PLIES} from '../src/consumer-training-play.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const none='/no-local-test-stockfish-here';
function verifyTimeline(out){
  const board=new Chess();
  assert.deepEqual(out.positions[0],{ply:0,fen:DEFAULT_POSITION,san:null,uci:null});
  assert.equal(out.positions.length,out.moves.length+1);
  for(const [i,uci] of out.moves.entries()){
    const move=board.move(uci);
    assert.deepEqual(out.positions[i+1],{ply:i+1,fen:board.fen(),san:move.san,uci});
  }
  return board;
}
test('White checkmate from the standard start stops without starting Stockfish',async()=>{
  const input={moves:Object.freeze(['e2e4','e7e5','d1h5','b8c6','f1c4','g8f6']),move:'h5f7'};
  const out=await playConsumerTrainingTurn(input,{enginePath:none});
  assert.equal(out.result,'1-0');
  assert.equal(out.phase,'finished');
  assert.equal(out.termination,'checkmate');
  assert.equal(out.reply,null);
  assert.equal(out.engine,null);
  assert.equal(out.fallback,'White played Qxf7#. Finished: checkmate (1-0).');
  assert.equal(verifyTimeline(out).isCheckmate(),true);
  assert.equal(input.moves.length,6);
});
test('refuses ineligible history, odd/terminal/discontinuous input, uppercase or surplus UCI suffix, injected options',async()=>{
  const repeat=['g1f3','g8f6','f3g1','f6g8'];
  for(const [input,code] of [
    [{move:'e2e4'},'INVALID_REQUEST'],[{moves:[],move:'e2e4',fen:DEFAULT_POSITION},'INVALID_REQUEST'],
    [{moves:[],move:'e2e4',enginePath:'/bin/sh'},'INVALID_REQUEST'],
    [{moves:['e2e4'],move:'e2e3'},'INVALID_HISTORY'],
    [{moves:['e7e5','e2e4'],move:'a2a3'},'INVALID_HISTORY'],
    [{moves:Array(2),move:'e2e4'},'INVALID_HISTORY'],
    [{moves:[...repeat,...repeat,...repeat,...repeat],move:'e2e4'},'NOT_WHITE_TURN'],
    [{moves:Array(130).fill('e2e4'),move:'a2a3'},'INVALID_HISTORY'],
    [{moves:[],move:'E2E4'},'INVALID_MOVE'],[{moves:[],move:'e2e4q'},'INVALID_MOVE'],
    [{moves:[],move:'e2e5'},'INVALID_MOVE'],
  ])await assert.rejects(()=>playConsumerTrainingTurn(input,{enginePath:none}),
    error=>error instanceof ConsumerTrainingError&&error.code===code);
});
test('failed engine or cancellation yields fixed errors without partial played result or path leaks',async()=>{
  const input={moves:Object.freeze([]),move:'d2d4'};
  await assert.rejects(()=>playConsumerTrainingTurn(input,{enginePath:none}),error=>
    error instanceof ConsumerTrainingError&&error.code==='ENGINE_UNAVAILABLE'&&!error.message.includes(none));
  assert.deepEqual(input.moves,[]);
  await assert.rejects(()=>playConsumerTrainingTurn(input,{enginePath:none,signal:AbortSignal.abort('private')}),
    error=>error instanceof ConsumerTrainingError&&error.code==='CANCELLED'&&!error.message.includes('private'));
});
test('real Stockfish replies once to current legal White move and continuation is reconstructible', {skip:!enginePath},async()=>{
  const first=await playConsumerTrainingTurn({moves:[],move:'e2e4'},{enginePath});
  assert.equal(first.moves.length,2);
  assert.equal(first.phase,'white-to-move');
  assert.equal(first.result,'*');
  assert.equal(first.engine.requestedNodes,8000);
  assert.ok(first.engine.reportedNodes>0&&first.engine.depth>0);
  const board=verifyTimeline(first);
  const chosen=board.moves({verbose:true}).find(m=>m.san==='Nf3');
  assert.ok(chosen);
  const next=await playConsumerTrainingTurn({moves:Object.freeze(first.moves),move:toUci(chosen)},{enginePath});
  assert.deepEqual(next.moves.slice(0,2),first.moves);
  assert.equal(next.moves.length,4);
  assert.equal(verifyTimeline(next).turn(),'w');
});
test('real Stockfish finds the Black mate and the returned terminal history cannot be continued', {skip:!enginePath},async()=>{
  const out=await playConsumerTrainingTurn({moves:['f2f3','e7e5'],move:'g2g4'},{enginePath});
  assert.equal(out.reply.uci,'d8h4');
  assert.equal(out.result,'0-1');
  assert.equal(out.phase,'finished');
  assert.equal(verifyTimeline(out).isCheckmate(),true);
  await assert.rejects(()=>playConsumerTrainingTurn({moves:out.moves,move:'a2a3'},{enginePath:none}),
    error=>error.code==='NOT_WHITE_TURN');
});

test('real Stockfish closes a maximum-length nonterminal history without calling it a draw', {skip:!enginePath},async()=>{
  // Reproducible variation from a synthetic noncoaching move selector.
  const replay=createReplay(DEFAULT_POSITION), moves=[];
  for(let ply=0;ply<CONSUMER_TRAINING_MAX_PLIES-1;ply++){
    const legal=replay.board.moves({verbose:true}).map(toUci).sort();
    const selector=createHash('sha256').update('nonterminal-v1-'+ply).digest().readUint32BE(0);
    const uci=legal[selector%legal.length];replay.play(uci);moves.push(uci);
    assert.equal(replay.terminal(),null);
  }
  const move=moves.pop();
  const out=await playConsumerTrainingTurn({moves,move},{enginePath});
  assert.equal(out.phase,'limit-reached');
  assert.equal(out.result,'*');
  assert.equal(out.termination,null);
  assert.equal(out.moves.length,CONSUMER_TRAINING_MAX_PLIES);
  assert.equal(verifyTimeline(out).turn(),'w');
});
