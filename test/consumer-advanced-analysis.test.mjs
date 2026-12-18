import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess,DEFAULT_POSITION} from 'chess.js';
import {analyzeDeepPosition,reviewCompletedGamePage,compareMoveEvidence,scoreForSide} from '../src/consumer-advanced-analysis.mjs';
import {playAdaptiveTrainingTurn,chooseTrainingMove} from '../src/consumer-adaptive-play.mjs';
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const REAL={skip:!enginePath&&'Set OPENCHESS_TEST_STOCKFISH to a verified Stockfish binary'};
const absent='/operator/private-engine-location';
const pgn='[White "PRIVATE_PLAYER_CANARY"]\n[Result "0-1"]\n\n1. f3 {PRIVATE_COMMENT_CANARY} e5 2. g4 Qh4# 0-1';
const score=(value,bound='exact',kind='cp',perspective='white')=>({score:{kind,value,bound,perspective},wdl:null});
const line=(value,move,rank,bound='exact',kind='cp')=>({...score(value,bound,kind),pv:[move],rank});

test('all new entry points require explicit offline permission before engine work',async()=>{
  await assert.rejects(analyzeDeepPosition({fen:DEFAULT_POSITION},{enginePath:absent}),{code:'not_permitted'});
  await assert.rejects(reviewCompletedGamePage({pgn,permitted:false},{enginePath:absent}),{code:'not_permitted'});
  await assert.rejects(playAdaptiveTrainingTurn({moves:[],move:'e2e4'},{enginePath:absent}),{code:'not_permitted'});
});
test('invalid input, unfinished game, cancel and terminal board do not disclose path or private data',async()=>{
  await assert.rejects(reviewCompletedGamePage({pgn:pgn.replaceAll('0-1','*'),permitted:true},{enginePath:absent}),{code:'unfinished_game'});
  await assert.rejects(reviewCompletedGamePage({pgn:pgn+'\n'+pgn,permitted:true},{enginePath:absent}),{code:'invalid_pgn'});
  await assert.rejects(reviewCompletedGamePage({pgn,fromPly:5,permitted:true},{enginePath:absent}),/fromPly/);
  await assert.rejects(reviewCompletedGamePage({pgn,permitted:true},{enginePath:absent}),e=>e.code==='unavailable'&&!e.message.includes(absent));
  await assert.rejects(analyzeDeepPosition({fen:'private-canary',permitted:true}),e=>e.code==='invalid_position'&&!e.message.includes('private-canary'));
  const ctrl=new AbortController();ctrl.abort('secret');
  await assert.rejects(reviewCompletedGamePage({pgn,permitted:true},{signal:ctrl.signal}),e=>e.code==='cancelled'&&!e.message.includes('secret'));
  const r=await analyzeDeepPosition({fen:'7k/5Q2/6K1/8/8/8/8/8 b - - 0 1',permitted:true},{enginePath:absent});
  assert.equal(r.terminal,'stalemate');assert.deepEqual(r.alternatives,[]);assert.equal(r.positions[0].evaluation,undefined);
});
test('scores flip bounds and perspective; exact and lower-bound evidence cannot masquerade as each other',()=>{
  assert.deepEqual(scoreForSide(score(50,'upperbound','cp','black').score),
    {kind:'cp',value:-50,perspective:'white',bound:'lowerbound',label:'≥ -0.50'});
  let c=compareMoveEvidence(score(240,'lowerbound'),score(30,'upperbound'));
  assert.equal(c.cpLoss,null);assert.equal(c.cpLossLowerBound,210);assert.equal(c.critical,'large-advantage-not-preserved');
  c=compareMoveEvidence(score(240,'upperbound'),score(30,'lowerbound'));
  assert.equal(c.cpLoss,null);assert.equal(c.cpLossLowerBound,null);assert.equal(c.critical,null);
  const reused=score(20,'upperbound');
  c=compareMoveEvidence(reused,reused);assert.equal(c.status,'same-returned-move');assert.equal(c.cpLoss,0);
  c=compareMoveEvidence(score(5),score(25));assert.equal(c.status,'unstable-search-order');assert.equal(c.cpLoss,null);
  c=compareMoveEvidence(score(5),score(-1,'exact','mate'));assert.equal(c.mateTransition,'played-line-allows-mate');
  c=compareMoveEvidence({...score(20),wdl:{win:300,draw:600,loss:100,perspective:'white'}},
    {...score(-50),wdl:{win:100,draw:500,loss:400,perspective:'white'}});
  assert.equal(c.expectedScoreLoss,0.25);assert.equal(c.critical,'large-expected-score-loss');
});
test('bounded training policies select only eligible exact moves and never abandon mate or incomplete ranking',()=>{
  const lines=[line(80,'e2e4',1),line(50,'d2d4',2),line(-15,'a2a3',3),line(-300,'h2h3',4)];
  const analysis={bestMove:'e2e4',ranking:{complete:true,hasBounds:false,rootMove:'e2e4'},lines};
  const all=new Set(Array.from({length:30},(_,i)=>chooseTrainingMove(analysis,'gentle',i).uci));
  assert.deepEqual([...all].sort(),['a2a3','d2d4','e2e4']);
  assert.deepEqual(new Set(Array.from({length:30},(_,i)=>chooseTrainingMove(analysis,'balanced',i).uci)),new Set(['e2e4','d2d4']));
  assert.equal(chooseTrainingMove(analysis,'strong',2).uci,'e2e4');
  assert.equal(chooseTrainingMove({...analysis,ranking:{...analysis.ranking,hasBounds:true}},'gentle',2).uci,'e2e4');
  const mate={...analysis,lines:[line(2,'e2e4',1,'exact','mate'),...lines.slice(1)]};
  assert.equal(chooseTrainingMove(mate,'gentle',2).uci,'e2e4');
  assert.throws(()=>chooseTrainingMove(analysis,'constructor',2),{code:'invalid_difficulty'});
});
test('training history validation, promotion and terminal state before engine invocation',async()=>{
  const opened=await playAdaptiveTrainingTurn({permitted:true,difficulty:'gentle'},{enginePath:absent});
  assert.equal(opened.phase,'white-to-move');assert.equal(opened.action,'inspection');assert.equal(opened.positions[0].fen,DEFAULT_POSITION);
  assert.deepEqual(opened.moves,[]);assert.equal(opened.engine,null);
  const reopened=await playAdaptiveTrainingTurn({permitted:true,moves:['e2e4','e7e5'],difficulty:'strong'},{enginePath:absent});
  assert.equal(reopened.action,'inspection');assert.equal(reopened.moves.length,2);assert.equal(reopened.engine,null);
  const custom=await playAdaptiveTrainingTurn({permitted:true,startFen:'7k/8/8/8/8/8/R7/K7 w - - 0 1'},{enginePath:absent});
  assert.equal(custom.action,'inspection');assert.equal(custom.positions[0].fen,'7k/8/8/8/8/8/R7/K7 w - - 0 1');assert.equal(custom.engine,null);
  await assert.rejects(playAdaptiveTrainingTurn({permitted:true,moves:['e2e5'],move:'f2f4'},{enginePath:absent}),{code:'invalid_history'});
  await assert.rejects(playAdaptiveTrainingTurn({permitted:true,humanColor:'black',move:'e7e5'},{enginePath:absent}),{code:'engine_turn'});
  const mate=await playAdaptiveTrainingTurn({permitted:true,startFen:'7k/5Q2/6K1/8/8/8/8/8 w - - 0 1',move:'f7g7'},{enginePath:absent});
  assert.equal(mate.phase,'finished');assert.equal(mate.result,'1-0');assert.equal(mate.reply,null);
  const high=await playAdaptiveTrainingTurn({permitted:true,startFen:'7k/8/8/8/8/8/R7/K7 w - - 149 1',move:'a2b2'},{enginePath:absent});
  assert.equal(high.termination,'seventy-five-moves');assert.equal(high.result,'1/2-1/2');
});
test('real Stockfish MultiPV: legal distinct variations and explicit score perspective',REAL,async()=>{
  const r=await analyzeDeepPosition({permitted:true,moves:['e2e4'],multiPv:3},{enginePath,nodes:30000});
  assert.match(r.engine,/Stockfish/i);assert.equal(r.ranking.count,3);assert.equal(r.positions[0].evaluation.perspective,'white');
  assert.equal(new Set(r.alternatives.map(x=>x.uci)).size,3);assert.equal(new Set(r.alternatives.map(x=>x.depth)).size,1);
  for(const alt of r.alternatives){
    const board=new Chess(r.positions[0].fen);assert.equal(alt.score.perspective,'black');
    assert.equal(alt.positions[0].fen,board.fen());
    for(let i=0;i<alt.pv.length;i++){const m=alt.pv[i];const a=board.move({from:m.slice(0,2),to:m.slice(2,4),promotion:m[4]});
      assert.equal(a.san,alt.sanLine[i]);assert.equal(board.fen(),alt.positions[i+1].fen);}
    assert.equal(alt.boardEvidence.end.turn,board.turn()==='w'?'white':'black');
  }
});
test('real Stockfish full completed-game review across pages, exact tactical event and no identity echo',REAL,async()=>{
  const first=await reviewCompletedGamePage({pgn,permitted:true,pageSize:2},{enginePath,nodes:12000,timeoutMs:30000});
  assert.equal(first.nextPly,3);assert.equal(first.complete,false);assert.equal(first.pageComplete,true);
  const last=await reviewCompletedGamePage({pgn,permitted:true,fromPly:3,pageSize:2},{enginePath,nodes:12000,timeoutMs:30000});
  assert.equal(last.nextPly,null);assert.equal(last.complete,false);assert.equal(last.pageComplete,true);
  assert.equal(first.gameFingerprint,last.gameFingerprint);
  assert.deepEqual([...first.moveEvidence,...last.moveEvidence].map(m=>m.ply),[1,2,3,4]);
  const critical=last.criticalMoments.find(m=>m.kind==='played-move-allows-immediate-mate');
  assert.equal(critical.san,'g4');assert.equal(critical.ply,3);assert.deepEqual(critical.tactical.opponentMates,[{uci:'d8h4',san:'Qh4#'}]);
  const evidence=last.moveEvidence.find(m=>m.ply===3).criticalEvidence;
  assert.equal(evidence.root.turn,'white');assert.equal(evidence.lines[1].moves[0],'g4');
  assert.ok(evidence.lines[1].moves.includes('Qh4#'));assert.ok(evidence.lines[1].events.some(e=>e.san==='Qh4#'));
  assert.deepEqual(last.positions.map(p=>p.ply),[2,3,4]);
  assert.equal(last.positions[1].evaluation.value,-1);assert.equal(last.positions[1].evaluation.perspective,'white');
  assert.equal(last.positions[2].evaluation,undefined);
  assert.equal(last.positionStartPly,2);assert.equal(last.positionEndPly,4);
  assert.ok(!JSON.stringify(last).includes('PRIVATE_'));
});
test('real Stockfish adaptive training in either color and a nonstandard start preserves legality',REAL,async()=>{
  const black=await playAdaptiveTrainingTurn({permitted:true,humanColor:'black',difficulty:'gentle'},{enginePath,nodes:50000});
  assert.equal(black.phase,'black-to-move');assert.equal(black.moves.length,1);assert.equal(black.userMove,null);
  const board=new Chess();board.move(black.reply.san,{strict:true});assert.equal(black.positions.at(-1).fen,board.fen());
  const white=await playAdaptiveTrainingTurn({permitted:true,difficulty:'strong',move:'e2e4'},{enginePath,nodes:12000});
  assert.equal(white.moves.length,2);assert.equal(white.phase,'white-to-move');assert.equal(white.engine.selection.method,'actual-best-move');
  const end=await playAdaptiveTrainingTurn({permitted:true,startFen:'7k/8/8/8/8/8/R7/K7 w - - 0 1',move:'a2b2',difficulty:'balanced'},{enginePath,nodes:12000});
  assert.equal(end.positions[0].fen,'7k/8/8/8/8/8/R7/K7 w - - 0 1');
  assert.equal(end.positions[2].turn,'white');assert.equal(end.moves.length,2);
});
