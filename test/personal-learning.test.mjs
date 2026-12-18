import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createConsumerLearning,LEARNING_TOKEN_LIMIT} from '../src/consumer-learning.mjs';
import {normalizeCareerPgns} from '../src/career-history.mjs';
import {analyzeCareerGames} from '../src/career-engine.mjs';

const path=process.env.OPENCHESS_TEST_STOCKFISH??process.env.OPENCHESS_STOCKFISH??process.env.STOCKFISH_PATH??'/usr/games/stockfish';
const fixture='[White "Fixture Alice"]\n[Black "Fixture Bob"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Nc6 0-1';
const SECRET='test-personal-learning-'.repeat(3);
const pgnGames=()=>normalizeCareerPgns(fixture).games;

test('personal drill start refuses caller-supplied FEN, solutions, absent and fabricated engine receipts',()=>{
  const service=createConsumerLearning();
  assert.throws(()=>service.startPersonal({fen:'bad',solutions:['d8h4']}),{code:'INVALID_LEARNING_REQUEST'});
  assert.throws(()=>service.startPersonal({games:pgnGames(),player:'Fixture Bob'}),/actual current career-analysis receipt/i);
  assert.throws(()=>service.startPersonal({games:pgnGames(),player:'Fixture Bob',engineEvidence:{kind:'career-stockfish-receipt'}}),/actual current OpenChess career analysis/i);
});

test('real engine-derived missed mate becomes answer-hidden familiar practice, due recall and not a new assessment',{skip:!existsSync(path)},async()=>{
  const games=pgnGames(),player='Fixture Bob';
  assert.equal(games.length,1);
  const engineEvidence=await analyzeCareerGames({games,player,nodes:3000,maxGames:1,maxMoves:4,perGameMoves:4,
    enginePath:path,timeoutMs:15000});
  assert.ok(engineEvidence.measuredMoves>=1);
  let t=Date.UTC(2026,11,17);
  const service=createConsumerLearning({secret:SECRET,now:()=>t});
  assert.throws(()=>service.startPersonal({games,player,engineEvidence:JSON.parse(JSON.stringify(engineEvidence))}),/actual current OpenChess career analysis/i);
  assert.throws(()=>service.startPersonal({games,player:'Other person',engineEvidence}),/actual current OpenChess career analysis/i);
  let s=service.startPersonal({games,player,engineEvidence,minutes:15});
  const id=s.exerciseId;
  assert.equal(s.kind,'learning-step');assert.equal(s.personalPractice.familiar,true);
  assert.equal(s.personalPracticeCoverage.gradableDrills,1);assert.equal(s.progress.total,1);
  assert.ok(s.session.length<=LEARNING_TOKEN_LIMIT);
  const raw=JSON.stringify({...s,session:'[sealed]'});
  assert.ok(!raw.includes('d8h4'));assert.ok(!raw.includes('Qh4'));assert.ok(!raw.includes('solutions'));
  assert.ok(!raw.includes('Fixture Alice'));assert.ok(!raw.includes('Fixture Bob'));
  assert.throws(()=>service.start({mode:'practice',exerciseId:id}),{code:'INVALID_LEARNING_REQUEST'});
  const act=(action,extra={})=>{s=service.act({session:s.session,action,...extra});return s};
  act('move',{move:'b8c6'});
  assert.equal(s.feedback.legal,true);assert.equal(s.feedback.correct,false);
  act('hint');assert.equal(s.hint.level,1);assert.ok(!s.hint.text.includes('Qh4'));
  act('hint');act('hint');assert.deepEqual(s.hint.arrows,[{from:'d8',to:'h4'}]);
  act('move',{move:'d8h4'});
  assert.equal(s.feedback.correct,true);assert.match(s.feedback.message,/familiar game position/);
  assert.equal(s.positions.at(-1).san,'Qh4#');
  assert.equal(s.evidence.familiarCompletions,1);assert.equal(s.evidence.personalPracticeCompletions,1);
  assert.equal(s.evidence.independentFirstAttempts,0);assert.equal(s.evidence.assessmentFirstAttempts,0);
  act('next');assert.equal(s.interaction.type,'complete');
  const saved=s.session;
  const reopened=createConsumerLearning({secret:SECRET,now:()=>t});
  assert.equal(reopened.getEvidence({session:saved}).personalPracticeCompletions,1);
  assert.ok(!service.library({limit:30}).items.some(x=>x.exerciseId===id));
  assert.ok(service.plan({session:s.session,focus:'tactics'}).nextReviews.some(x=>x.exerciseId===id));
  t+=86_400_001;
  assert.equal(service.plan({session:s.session,focus:'tactics'}).activities[0].exerciseId,id);
  s=service.start({mode:'practice',session:s.session,exerciseId:id});
  act('move',{move:'d8h4'});
  assert.equal(s.evidence.delayedRecallSuccesses,1);assert.equal(s.evidence.personalPracticeCompletions,2);
  assert.equal(s.evidence.independentFirstAttempts,0);
});

test('personal positions stay familiar after bounded eviction, and the maximum retained record remains transportable',{skip:!existsSync(path)},async()=>{
  const {learningBank}=await import('../src/learning-bank.mjs');
  const {Chess}=await import('chess.js');
  const {pushUci,toUci}=await import('../src/rules.mjs');
  const rows=learningBank().library.filter(x=>x.source?.type==='published-puzzle'&&x.title.startsWith('Mate in one')).slice(0,7);
  const pgns=rows.map((row,i)=>{
    const board=new Chess(row.fen),turn=board.turn(),n=board.fen().split(' ')[5];
    // Fixture: choose a legal non-mating move; game ends by resignation.
    const played=board.moves({verbose:true}).find(m=>{
      if(m.san.endsWith('#'))return false;
      pushUci(board,toUci(m));const ok=!board.isGameOver();board.undo();return ok;
    });
    assert.ok(played);
    const result=turn==='w'?'1-0':'0-1';
    return '[Event "Synthetic '+i+'"]\n[SetUp "1"]\n[FEN "'+row.fen+'"]\n[White "'+(turn==='w'?'Player':'Other')+'"]\n[Black "'+(turn==='b'?'Player':'Other')+'"]\n[Result "'+result+'"]\n\n'+n+(turn==='w'?'. ':'... ')+played.san+' '+result;
  });
  const {games,rejected}=normalizeCareerPgns(pgns.join('\n\n'));
  assert.equal(games.length,7,JSON.stringify(rejected));
  const receipt=await analyzeCareerGames({games,player:'Player',nodes:1000,maxGames:7,maxMoves:7,perGameMoves:1,
    enginePath:path,timeoutMs:20000});
  assert.equal(receipt.measuredMoves,7);
  // A deliberately far-future timestamp stresses encoded integer lengths.
  const service=createConsumerLearning({secret:SECRET,now:()=>7_999_990_000_000_000});
  let s=service.startPersonal({games:games.slice(0,6),player:'Player',engineEvidence:receipt,minutes:12});
  assert.equal(s.progress.total,6);
  function finish(step,solutionFor){
    let current=step;
    while(current.interaction.type!=='complete'){
      if(current.interaction.type==='next')current=service.act({session:current.session,action:'next'});
      else if(current.interaction.type==='choice')current=service.act({session:current.session,action:'answer',answer:solutionFor(current)});
      else current=service.act({session:current.session,action:'move',move:current.challenge?.step===2?toUci(new Chess(current.positions.at(-1).fen).moves({verbose:true}).find(m=>m.san.endsWith('#'))):solutionFor(current)});
      assert.ok(current.session.length<=LEARNING_TOKEN_LIMIT);
    }
    return current;
  }
  const solutionFor=current=>rows.find(x=>x.fen.split(' ').slice(0,4).join(' ')===current.positions[0].fen.split(' ').slice(0,4).join(' ')).solutions[0];
  s=finish(s,solutionFor);
  const completedPersonal=s.evidence.personalPracticeCompletions;
  assert.equal(completedPersonal,6);
  s=service.startPersonal({games:[games[6]],player:'Player',engineEvidence:receipt,session:s.session,limit:1});
  s=finish(s,solutionFor);
  // The six-item bound evicted one prior row. Even after that, matching a
  // public practice item from the same board is not fresh assessment.
  assert.equal(s.evidence.historyTruncated,true);
  for(const row of rows){
    s=service.start({mode:'practice',session:s.session,exerciseId:row.id});
    s=finish(s,()=>row.solutions[0]);
    assert.equal(s.evidence.independentFirstAttempts,0);
  }
  // Fill every public practice review slot and more than 80 observations.
  for(const row of learningBank().library){
    s=service.start({mode:'practice',session:s.session,exerciseId:row.id});
    s=finish(s,()=>row.solutions[0]);
  }
  for(let i=0;i<40;i++){
    const row=learningBank().library[0];
    s=service.start({mode:'practice',session:s.session,exerciseId:row.id});
    s=finish(s,()=>row.solutions[0]);
  }
  assert.ok(s.session.length<=LEARNING_TOKEN_LIMIT);
  assert.ok(Buffer.byteLength(JSON.stringify({params:{arguments:{session:s.session,action:'resume'}}}))<32768);
  assert.equal(s.evidence.historyTruncated,true);
});

test('a real completed-game move permitting mate becomes a fully enumerated defensive drill',{skip:!existsSync(path)},async()=>{
  const {Chess}=await import('chess.js');
  const {pushUci,toUci}=await import('../src/rules.mjs');
  const games=normalizeCareerPgns('[White "Fixture Alice"]\n[Black "Fixture Bob"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1').games;
  const player='Fixture Alice';
  const receipt=await analyzeCareerGames({games,player,nodes:2000,maxGames:1,maxMoves:2,perGameMoves:2,enginePath:path,timeoutMs:15000});
  assert.equal(receipt.measuredMoves,2);
  const service=createConsumerLearning({secret:SECRET});
  let s=service.startPersonal({games,player,engineEvidence:receipt,minutes:4});
  assert.equal(s.progress.topic,'defense');assert.equal(s.personalPractice.familiar,true);
  assert.match(s.goal,/opponent has no immediate checkmate/);assert.equal(s.personalPractice.ply,3);
  assert.ok(!JSON.stringify({...s,session:''}).includes('solutions'));
  const board=new Chess(s.positions[0].fen);
  assert.equal(board.fen(),games[0].plies[2].before);
  const safe=[],unsafe=[];
  for(const m of board.moves({verbose:true})){
    pushUci(board,toUci(m));(board.moves().some(san=>san.endsWith('#'))?unsafe:safe).push(toUci(m));board.undo();
  }
  assert.ok(safe.length>1);assert.ok(unsafe.includes('g2g4'));
  // Branched continuations: every independently enumerated safe move accepted,
  // and every unsafe move explicitly rejected without revealing the key.
  for(const m of safe){const r=service.act({session:s.session,action:'move',move:m});assert.equal(r.feedback.correct,true,m);}
  for(const m of unsafe){const r=service.act({session:s.session,action:'move',move:m});assert.equal(r.feedback.correct,false,m);}
  s=service.act({session:s.session,action:'move',move:'g2g4'});assert.equal(s.feedback.correct,false);
  s=service.act({session:s.session,action:'move',move:safe[0]});assert.equal(s.feedback.correct,true);
  assert.equal(s.evidence.personalPracticeCompletions,1);assert.equal(s.evidence.independentFirstAttempts,0);
  assert.match(s.feedback.message,/not proof of a winning or drawing position/);
});
