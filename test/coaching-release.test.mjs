import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {existsSync} from 'node:fs';
import {Chess} from 'chess.js';
import {practicalDeterioration,longThinkContext} from '../src/career-coaching-evidence.mjs';
import {PRACTICAL_LOSS} from '../src/career-pattern-summary.mjs';
import {normalizeCareerPgns} from '../src/career-history.mjs';
import {selectDecisions} from '../src/career-sampling.mjs';
import {decisionFacts,sourceGameUrl} from '../src/career-review-points.mjs';
import {analyzeCareerGames} from '../src/career-engine.mjs';
import {buildCareerReport} from '../src/career.mjs';
import {analyzePosition} from '../src/engine.mjs';
import {readCurrentCoachingReport} from '../src/current-coaching-scope.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH??process.env.OPENCHESS_STOCKFISH;
const native={skip:!enginePath||!existsSync(enginePath)};
const fixture=(moves,rating=1350,control='300+2')=>
  `[White "Study"]\n[WhiteElo "${rating}"]\n[Black "Partner"]\n[TimeControl "${control}"]\n[Result "0-1"]\n\n${moves} 0-1`;
const game=pgn=>{
  const result=normalizeCareerPgns(pgn);
  assert.deepEqual(result.rejected,[]);
  return result.games[0];
};

test('practical loss tests agree in the direct path and both archive queries',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const stmt=db.prepare(`SELECT coalesce(${PRACTICAL_LOSS},0) verdict FROM
      (SELECT ? best_cp,? played_cp,? cp_loss,? expected_loss,? best_mate,? played_mate) e`);
    const cases=[
      [900,340,560,.001,null,null,false],[-510,-950,440,0,null,null,false],
      [201,199,2,.001,null,null,false],[120,-125,245,.45,null,null,true],
      [120,-125,245,null,null,null,false],[330,12,318,.55,null,null,true],
      [null,550,null,0,2,null,false],[null,null,null,null,3,7,false],
      [null,-15,null,null,2,null,true],[0,null,null,null,null,-1,true],
      [null,-700,null,null,null,null,false],[-201,null,null,null,null,-2,false],
    ];
    for(const [bestCp,playedCp,cpLoss,expectedScoreLoss,bestMate,playedMate,wanted] of cases){
      const row={bestCp,playedCp,cpLoss,expectedScoreLoss,bestMate,playedMate};
      assert.equal(practicalDeterioration(row),wanted,JSON.stringify(row));
      assert.equal(!!stmt.get(...Object.values(row)).verdict,wanted,JSON.stringify(row));
    }
  }finally{db.close();}
});

test('another reasonable choice receives credit, no invented difficulty for forced or unresolved decisions',()=>{
  const row={bestUci:'g1f3',playedUci:'b1c3',bestCp:26,playedCp:18,cpLoss:8,expectedScoreLoss:.015,legalMoves:20};
  assert.equal(longThinkContext(row).outcome,'comparable-played-alternative');
  assert.ok(longThinkContext(row).demonstratedStrength);
  for(const edit of [{expectedScoreLoss:null},{cpLoss:150},{playedCp:null},{legalMoves:1}]){
    assert.equal(longThinkContext({...row,...edit}).demonstratedStrength,null);
  }
});

test('a game with no useful clock data still samples the refuted move and an ordinary middle decision',()=>{
  const g=game(fixture('1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4 4.Nxe5 Qg5 5.Nxf7 Qxg2 6.Rf1 Qxe4+ 7.Be2 Nf3#'));
  const own=g.plies.filter(x=>x.turn==='w');
  const choices=selectDecisions(g,'w',own,3);
  assert.ok(choices.some(x=>x.san==='Be2'));
  assert.ok(choices.some(x=>x.san==='Nxe5'));
  assert.equal(new Set(choices).size,3);
  const facts=decisionFacts(g,13);
  assert.equal(facts.clock.elapsedSeconds,null);
  assert.equal(facts.actualReply,'Nf3#');
  assert.match(facts.observation,/answers the check/);
  const subset=own.slice(1,5);
  assert.deepEqual(selectDecisions(g,'w',subset,2,{focused:true}),[subset[0],subset.at(-1)]);
  assert.ok(selectDecisions(g,'w',own,2,{flag:true}).includes(own.at(-1)));
});

test('recent activity boundary includes ten games, sparse complete windows widen once and partial scans stay put',async()=>{
  const now=Date.UTC(2026,8,30);
  for(const [n,complete,count] of [[140,true,1],[10,true,1],[9,true,2],[0,false,1]]){
    const calls=[];
    const r=await readCurrentCoachingReport({now,purpose:'current-coaching',filters:{timeClasses:['blitz']},readReport:async f=>{
      calls.push(f);
      return {archiveCoverage:{complete,imported:150,snapshotAt:now},coverage:{eligibleGames:calls.length===1?n:15}};
    }});
    assert.equal(calls.length,count);
    assert.equal(r.coachingScope.expanded,count===2);
    assert.equal(calls.at(-1).from,now-86400000*(count===2?90:30));
    assert.deepEqual(calls.at(-1).timeClasses,['blitz']);
  }
});

test('published chess exceptions survive two independent search budgets and legal replay',native,async()=>{
  // Saavedra study, final choice. A queen allows a drawing rook sacrifice.
  const study='8/2P5/8/8/3r4/8/2K5/k7 w - - 0 1';
  const b=new Chess(study);
  for(const move of ['c8=Q','Rc4+','Qxc4'])b.move(move);
  assert.equal(b.isStalemate(),true);
  // Morphy, Paris 1858, Opera Game. Reconstruct the actual decision.
  const opera=new Chess();
  opera.loadPgn('1.e4 e5 2.Nf3 d6 3.d4 Bg4 4.dxe5 Bxf3 5.Qxf3 dxe5 6.Bc4 Nf6 7.Qb3 Qe7 8.Nc3 c6 9.Bg5 b5 10.Nxb5 cxb5 11.Bxb5+ Nbd7 12.O-O-O Rd8 13.Rxd7 Rxd7 14.Rd1 Qe6 15.Bxd7+ Nxd7');
  for(const nodes of [4000,50000]){
    for(const [fen,best] of [[study,'c8=R'],[opera.fen(),'Qb8+']]){
      const r=await analyzePosition({fen,nodes,enginePath,multiPv:2,timeoutMs:15000});
      assert.equal(r.bestSan,best);
      const replay=new Chess(fen);
      for(const san of r.bestMoveEvidence.san.slice(0,3))replay.move(san);
      if(best==='Qb8+')assert.equal(replay.isCheckmate(),true);
    }
  }
});

test('a positive decision at different ratings changes the invitation, never its evaluation',native,async()=>{
  const controls=[[850,'60+1'],[1550,'300+2'],[2150,'1800+10']];
  for(const [rating,control] of controls){
    const pgn=fixture('1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4 4.Nxe5 Qg5 5.Nxf7 Qxg2 6.Rf1 Qxe4+ 7.Be2 Nf3#',rating,control);
    const games=[game(pgn)],player='Study';
    const receipt=await analyzeCareerGames({games,player,enginePath,nodes:4000,maxMoves:12,perGameMoves:7});
    const r=buildCareerReport({games,player,engineEvidence:receipt});
    const points=r.overall.engine.reviewPoints;
    assert.ok(points.length&&points.length<=2);
    assert.equal(r.overall.engine.decisionGames,1);
    assert.ok(!r.trainingPlan.some(x=>/discipline|conversion/i.test(x.title)));
    for(const x of points){
      assert.equal(x.positionFen,games[0].plies[x.ply-1].before);
      assert.equal(x.actualReply,games[0].plies[x.ply]?.san??null);
      assert.equal(x.exactPositionLichessUrl.split('standard/')[1].replaceAll('_',' '),x.positionFen);
      assert.equal(new Chess(x.positionFen).move(x.playedUci).san,x.played);
      assert.equal(x.completedSourceGameUrl,null);
      assert.equal(x.ratingSnapshot,rating);
      assert.match(x.prompt,rating===850?/one move/:rating===1550?/predict/:/two candidates/);
      assert.equal(x.timeClass,rating===850?'bullet':rating===1550?'blitz':'classical');
    }
  }
  assert.equal(sourceGameUrl('pgn','live/1234'),null);
  assert.equal(sourceGameUrl('chess.com','live/1234'),'https://www.chess.com/game/live/1234');
  assert.equal(sourceGameUrl('lichess','abcde123'),'https://lichess.org/abcde123');
  assert.equal(sourceGameUrl('lichess','https://invalid'),null);
});

test('verified long defense and played mating reply reach both text and structured coaching',native,async()=>{
  const extension=createOvernightConsumerExtension({learningSecret:'offline-original-release-case-synthetic-only'});
  const tools=new Map();
  try{
    extension.register({registerResource(){},registerTool:t=>tools.set(t.name,t)});
    const tool=tools.get('analyze_history_with_stockfish');
    const prefix='1.e4 e5 {[%clk 0:09:58]} 2.Bc4 Nc6 {[%clk 0:09:55]} 3.Qh5 ';
    for(const [moves,result,sound] of [['g6 {[%clk 0:08:20]} 4.Qf3 Nf6','1/2-1/2',true],
      ['Nf6 {[%clk 0:08:20]} 4.Qxf7#','1-0',false]]){
      const pgn=`[White "Rival"]\n[Black "Study"]\n[TimeControl "600+5"]\n[Result "${result}"]\n\n${prefix}${moves} ${result}`;
      const report=await tool.run({pgn,player:'Study',permitted:true},{enginePath});
      const point=report.overall.engine.reviewPoints.find(p=>p.ply===6);
      assert.equal(point?.kind,sound?'credit':'review');
      assert.equal(point.clock.elapsedSeconds,100);
      assert.equal(point.clock.remainingAfter,500);
      assert.equal(point.clock.incrementSeconds,5);
      assert.equal(point.actualReply,sound?'Qf3':'Qxf7#');
      const text=tool.textResult(report);
      assert.ok(text.includes(point.exactPositionLichessUrl)&&text.includes(point.actualReply));
      assert.doesNotMatch(text,/wasted|poor time management|panicked|too slowly/i);
    }
  }finally{extension.close();}
});
