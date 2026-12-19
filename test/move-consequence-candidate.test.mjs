import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DEFAULT_POSITION} from 'chess.js';
import {createReplay,toUci} from '../src/rules.mjs';
import {scoreMoveQuality} from '../src/review-metrics.mjs';
import {measureMoveConsequence} from '../research/game-review/move-consequence-candidate.mjs';
const fixture=new URL('../research/game-review/move-consequence-control.json',import.meta.url);
const {cases}=JSON.parse(readFileSync(fixture,'utf8'));
const asReceipt=(f,root)=>{
  if(!f.score)return undefined;
  const [a,b,cpA,cpB]=f.score,side=root.board.turn()==='w'?'white':'black';
  const e=(uci,value,win,bound='exact')=>({uci,score:{kind:'cp',value,perspective:side,bound},
    wdl:{win,draw:0,loss:1000-win,perspective:side,units:'per-mille'}});
  return {side,uci:f.played,best:e(f.best,cpA,a),played:e(f.played,cpB,b,f.bound?'upperbound':'exact'),
    comparison:{status:f.bound?'bounded':f.best===f.played?'same-returned-move':'exact-estimates'}};
};
function evaluate(f){
  const fen=f.fen??DEFAULT_POSITION,moves=f.moves??[],root=createReplay(fen),startFen=root.board.fen();
  for(const move of moves)root.play(move);
  const row=asReceipt(f,root),reference=scoreMoveQuality(row&&{...row,tactical:{
    kind:'missed-mate-in-one',legalMates:root.board.moves({verbose:true}).filter(m=>m.san.endsWith('#')).map(m=>({uci:toUci(m)}))
  }},{legalMoveCount:root.board.moves().length});
  const input={fen,moves,played:f.played,budget:f.budget,permitted:true,
    comparison:row&&{fen:root.board.fen(),startFen,moves:[...moves],row}};
  return {candidate:measureMoveConsequence(input),reference,input};
}
if(process.argv.includes('--receipt')){
  const rows=cases.map(f=>{
    const {candidate,reference}=evaluate(f);
    return {id:f.id,reference:reference.category,candidate:candidate.category,proof:candidate.proof?.kind??null,
      evidenceMatches:candidate.category===f.expected&&(candidate.proof?.kind??null)===f.proof,
      search:candidate.rulesSearch,checkedBranches:candidate.checkedBranches};
  });
  const proved=rows.filter(r=>r.proof!==null);
  console.log(JSON.stringify({scope:'Only predeclared authored controls and hypothetical score receipts',
    tested:rows.length,assignedCorrect:rows.filter(r=>r.evidenceMatches).length,proved:proved.length,
    verifiedPositiveControls:cases.filter(f=>f.proof!==null).length,
    provedCorrect:proved.filter(r=>r.evidenceMatches).length,
    engineOrCauseAbstentions:rows.filter(r=>['large-loss-cause-unconfirmed','insufficient-engine-evidence'].includes(r.candidate)).length,
    rows},null,2));
}else{
  for(const f of cases)test(f.id,()=>{
    const {candidate:r}=evaluate(f);
    assert.equal(r.category,f.expected);
    assert.equal(r.proof?.kind??null,f.proof);
    assert.ok(r.checkedBranches<=(f.budget??160));
    if(f.lostWin)assert.equal(r.missedWinOutcome,'actual-automatic-draw');
    if(f.id==='missed-verified-immediate-win')assert.equal(r.missedWinOutcome,'continued-outcome-not-established');
    if(f.id==='queen-exposed-no-recapture'){
      assert.equal(r.proof.captureUci,'d4d3');
      assert.equal(r.proof.minimumNominalLoss,9);
      assert.ok(r.proof.legalRepliesExamined>0);
    }
    if(f.id==='interrupted-material-certificate')assert.equal(r.rulesSearch,'budget-exhausted');
  });
  test('mismatched root, history and illegal alternatives do not create an engine conclusion',()=>{
    const input=evaluate(cases.find(x=>x.id==='unconfirmed-ordinary-large-loss')).input;
    for(const change of [{fen:'not the root'},{startFen:'not the origin'},{moves:['g1f3']},
      {row:{...input.comparison.row,best:{...input.comparison.row.best,uci:'e2e5'}}}]){
      assert.equal(measureMoveConsequence({...input,comparison:{...input.comparison,...change}}).category,'insufficient-engine-evidence');
    }
    assert.throws(()=>measureMoveConsequence({...input,permitted:false}),/permitted offline/);
    assert.throws(()=>measureMoveConsequence({...input,played:'e2e5'}),/not legal/);
  });
}
