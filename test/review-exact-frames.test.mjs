import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {reviewCompletedGamePage} from '../src/consumer-advanced-analysis.mjs';

const pgn='[Result "1/2-1/2"]\n\n1. a3 1/2-1/2';
async function fixture(t,{invert=false}={}){
  const dir=await mkdtemp(join(tmpdir(),'oc-exact-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'stockfish-fixture');
  await writeFile(path,`#!${process.execPath}
const rl=require('node:readline').createInterface({input:process.stdin});
rl.on('line',c=>{
  if(c==='uci')console.log('id name Scripted exact-frame fixture (not Stockfish)\\noption name Threads type spin default 1 min 1 max 1\\noption name Hash type spin default 16 min 1 max 16\\noption name MultiPV type spin default 1 min 1 max 5\\noption name UCI_ShowWDL type check default true\\nuciok');
  if(c==='isready')console.log('readyok');
  if(c==='quit')rl.close();
  if(c.startsWith('go ')){
    const forced=c.includes('searchmoves'),m=forced?'a2a3':'e2e4';
    console.log('info depth 4 score cp '+(forced?0:20)+' wdl '+(forced?'100 800 100':'200 700 100')+' nodes 100 pv '+m+' e7e5');
    const cp=forced?${invert?100:-50}:60;
    const wdl=forced?'${invert?'500 400 100':'50 600 350'}':'300 600 100';
    console.log('info depth 5 score cp '+cp+' wdl '+wdl+' nodes 500 pv '+m+' e7e5');
    console.log('info depth 6 score cp '+(forced?'-40 upperbound':'70 lowerbound')+' wdl 100 800 100 nodes 1000 pv '+m+' e7e5');
    console.log('bestmove '+m);
  }
});`,{mode:0o700});
  return path;
}
const skip=process.platform==='win32'?'Scripted UCI fixture uses POSIX shebang':false;
test('opt-in retains deepest common exact frame while preserving final score bounds',{skip},async t=>{
  const enginePath=await fixture(t);
  const req={pgn,permitted:true,pageSize:1};
  const a=await reviewCompletedGamePage(req,{enginePath,nodes:1000});
  assert.equal(a.moveEvidence[0].scoringEvidence,undefined);
  const b=await reviewCompletedGamePage(req,{enginePath,nodes:1000,retainExactEvidence:true});
  const row=b.moveEvidence[0];
  assert.equal(row.best.score.bound,'lowerbound');assert.equal(row.played.score.bound,'upperbound');
  assert.equal(row.comparison.status,'bounded');assert.equal(row.comparison.expectedScoreLoss,null);
  assert.equal(row.scoringEvidence.achievedDepth,5);
  assert.equal(row.scoringEvidence.best.score.bound,'exact');assert.equal(row.scoringEvidence.played.score.bound,'exact');
  assert.equal(row.scoringEvidence.comparison.expectedScoreLoss,.25);
  assert.equal(row.best.uci,row.scoringEvidence.best.uci);assert.equal(row.played.uci,row.scoringEvidence.played.uci);
});
test('do not cherry-pick an earlier favorable frame when deepest common exact order is inverted',{skip},async t=>{
  const enginePath=await fixture(t,{invert:true});
  const r=await reviewCompletedGamePage({pgn,permitted:true,pageSize:1},{enginePath,nodes:1000,retainExactEvidence:true});
  const scoring=r.moveEvidence[0].scoringEvidence;
  assert.equal(scoring.achievedDepth,5);
  assert.equal(scoring.comparison.status,'unstable-search-order');
  assert.equal(scoring.comparison.expectedScoreLoss,null);
});
