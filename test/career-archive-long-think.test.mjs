import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Chess} from 'chess.js';
import {createCareerArchive} from '../src/career-archive.mjs';
import {normalizeCareerEntries} from '../src/career-history.mjs';
import {analyzeCareerGames} from '../src/career-engine.mjs';
import {makeArchiveEnginePage} from '../src/archive-engine-progress.mjs';
import {buildCareerReport} from '../src/career.mjs';

const fen='rnb1k1nr/2p2p1p/6p1/ppBpp1b1/4P2P/PPKP4/2P3P1/RN1Q1qNR w kq - 0 15';
const pgn=`[White "FixtureLearner"]
[Black "FixtureOpponent"]
[SetUp "1"]
[FEN "${fen}"]
[Result "1/2-1/2"]
[TimeControl "300+0"]

15. Qe2 {[%clk 0:04:50]} f5 16. Bb4 {[%clk 0:03:40]} d4+ 17. Kb2 {[%clk 0:01:40]} 1/2-1/2`;

test('archived long-think evidence distinguishes a forced move from a sound choice with alternatives',
  {skip:process.platform==='win32'},async t=>{
    const temp=await mkdtemp(join(tmpdir(),'oc-think-'));t.after(()=>rm(temp,{recursive:true,force:true}));
    const executable=join(temp,'scripted-uci');
    // Engine hints are deterministic fixture data, not an evaluation of this game.
    await writeFile(executable,`#!${process.execPath}
const rl=require('node:readline').createInterface({input:process.stdin});
let position='';
rl.on('line',line=>{
  if(line==='uci')console.log('id name Scripted clock fixture (not Stockfish)\\noption name Threads type spin default 1 min 1 max 1\\noption name Hash type spin default 16 min 1 max 16\\noption name MultiPV type spin default 1 min 1 max 5\\noption name UCI_ShowWDL type check default true\\nuciok');
  if(line==='isready')console.log('readyok');
  if(line==='quit')rl.close();
  if(line.startsWith('position '))position=line;
  if(line.startsWith('go ')){
    const forced=line.match(/searchmoves ([a-h][1-8][a-h][1-8][qrbn]?)/)?.[1];
    const move=forced||(position.endsWith('d5d4')?'c3b2':position.endsWith('f7f5')?'c5b4':'d1e2');
    console.log('info depth 5 score cp 250 wdl 600 350 50 nodes 500 pv '+move);
    console.log('bestmove '+move);
  }
});`,{mode:0o700});
    const archive=createCareerArchive(),token=archive.startLocal({player:'FixtureLearner',permitted:true}).jobToken;
    try{
      archive.appendPgn(token,pgn);archive.finishLocal(token);
      const page=archive.page(token,{limit:1}),{games}=normalizeCareerEntries(page.entries);
      assert.equal(games.length,1);
      const receipt=await analyzeCareerGames({games,player:page.player,enginePath:executable,nodes:4000,maxGames:1,maxMoves:3,perGameMoves:3});
      assert.equal(receipt.measuredMoves,3);
      const direct=buildCareerReport({games,player:page.player,engineEvidence:receipt}).overall.engine.longThinkExamples;
      archive.recordEnginePage(token,{page:makeArchiveEnginePage({games,player:page.player,receipt,nextCursor:page.nextCursor})});
      const archived=archive.investigate(token,{focus:'clock'}).engine.profiles[0].longThinkExamples;
      for(const list of [direct,archived]){
        const forced=list.find(x=>x.ply===5),choice=list.find(x=>x.ply===3);
        assert.equal(forced.played,'Kb2');assert.equal(forced.elapsedSeconds,120);
        assert.deepEqual(new Chess(forced.positionFen).moves(),['Kb2']);
        assert.equal(forced.context.demonstratedStrength,null);assert.equal(forced.context.legalMoves,1);
        assert.equal(forced.context.assessment,'insufficient-evidence-to-judge-time-allocation');
        assert.equal(choice.context.legalMoves,34);assert.equal(choice.elapsedSeconds,70);
        assert.ok(choice.context.demonstratedStrength);
        assert.equal(choice.context.assessment,'insufficient-evidence-to-judge-time-allocation');
        assert.equal(choice.positionFen,games[0].plies[2].before);
        assert.equal(choice.exactPositionLichessUrl,'https://lichess.org/analysis/standard/'+choice.positionFen.replaceAll(' ','_'));
      }
      assert.equal(archived[0].reviewEvidence.completedSourceGameUrl,null);
      assert.match(archived[0].reviewEvidence.linkScope,/whole-game/);
    }finally{await archive.close();}
  });
