import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Chess,DEFAULT_POSITION} from 'chess.js';
import {createReplay,toUci} from '../src/rules.mjs';
import {analyzePlayed} from '../src/engine.mjs';
import {compareMoveEvidence} from '../src/consumer-advanced-analysis.mjs';
import {measureMoveConsequence} from '../research/game-review/move-consequence-candidate.mjs';

const sourcePin='fe9fa62e8f1e4a57ff8ea48411e0955b4e24702558aa1de54cc21e7f4576eb9a';
const manifestBlob='89d0f332704b5e173a48ac21420dc746a50b409d';
const manifestUrl=new URL('../research/game-review/native-consequence-source-holdout.json',import.meta.url);
const sourceUrl=new URL('../examples/overnight-maia-eval-fixtures.json',import.meta.url);
const engineSha='0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19';
const nodes=8000, enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const digest=b=>createHash('sha256').update(b).digest('hex');
const group=()=>Object.create(null);
const add=(o,key)=>{if(typeof key==='string')o[key]=(o[key]??0)+1;};
const push=(b,uci)=>b.move({from:uci.slice(0,2),to:uci.slice(2,4),...(uci[4]?{promotion:uci[4]}:{})});
const material={p:1,n:3,b:3,r:5,q:9,k:0};
const balance=(b,side)=>b.board().flat().filter(Boolean).reduce((n,p)=>n+(p.color===side?1:-1)*material[p.type],0);
function independentlyCheck(root,after,recorded,proof){
  if(!proof)return;
  const isMateLine=(board,uci)=>{const b=new Chess(board.fen());return push(b,uci).san.endsWith('#')&&b.isCheckmate();};
  if(proof.kind==='legal-mate-in-one'){
    assert.ok(proof.mates.length);assert.ok(!proof.mates.includes(recorded));
    for(const mate of proof.mates)assert.ok(isMateLine(root,mate));
  }else if(proof.kind==='counterexample-to-unavoidable-mate'||proof.kind==='legal-opponent-mate-in-one'){
    assert.ok(proof.mates.length);
    for(const mate of proof.mates)assert.ok(isMateLine(after,mate));
    if(proof.avoidingMove){
      const b=new Chess(root.fen());push(b,proof.avoidingMove);
      assert.equal(b.moves().filter(m=>m.endsWith('#')).length,0);
    }
  }else if(proof.kind==='all-legal-options-allow-opponent-mate-next-ply'){
    for(const m of root.moves({verbose:true})){
      const b=new Chess(root.fen());push(b,toUci(m));
      assert.ok(b.moves().some(san=>san.endsWith('#')));
    }
  }else if(proof.kind==='opponent-capture-survives-all-next-replies'){
    const captured=new Chess(after.fen());
    assert.ok(push(captured,proof.captureUci).captured);
    const own=captured.moves({verbose:true});
    assert.ok(own.length);assert.equal(own.length,proof.legalRepliesExamined);
    const net=own.map(reply=>{const b=new Chess(captured.fen());push(b,toUci(reply));return balance(root,root.turn())-balance(b,root.turn());});
    assert.equal(Math.min(...net),proof.minimumNominalLoss);
    assert.ok(proof.minimumNominalLoss>=3);
  }else throw Error('Unexpected rule certificate for the frozen nonterminal, multiple-choice cohort.');
}

function resolveFrozen(){
  const mb=readFileSync(manifestUrl),sb=readFileSync(sourceUrl);
  assert.equal(createHash('sha1').update(`blob ${mb.length}\0`).update(mb).digest('hex'),manifestBlob);
  assert.equal(digest(sb),sourcePin);
  const m=JSON.parse(mb),s=JSON.parse(sb),gs=s.bands.flatMap(b=>b.games);
  const expected=s.bands.flatMap((band,bi)=>[...band.games].sort((a,b)=>a.archiveRecordOrdinal-b.archiveRecordOrdinal)
    .map((game,gi)=>({archiveRecordOrdinal:game.archiveRecordOrdinal,ply:game.positions.find(p=>p.turn===((bi+gi)%2?'b':'w')).ply})));
  assert.ok(JSON.stringify(m.cases)===JSON.stringify(expected),'Frozen selection did not match source selection rule.');
  assert.equal(m.cases.length,24);
  const roots=new Set();
  const cases=m.cases.map(({archiveRecordOrdinal,ply})=>{
    const g=gs.find(x=>x.archiveRecordOrdinal===archiveRecordOrdinal),p=g.positions.find(x=>x.ply===ply);
    assert.equal(p.history.length,ply-1);
    const replay=createReplay(DEFAULT_POSITION);
    for(const u of p.history)replay.play(u);
    const normalized=replay.board.fen();
    assert.equal(digest(normalized),p.positionSha256);
    const key=normalized.split(' ').slice(0,4).join(' ');
    assert.ok(!roots.has(key));roots.add(key);
    const before=new Chess(normalized),after=new Chess(normalized);
    assert.ok(before.moves().length>=2);assert.equal(before.turn(),p.turn);
    const move=push(after,p.observed);
    replay.play(p.observed);assert.equal(replay.terminal(),null);
    assert.ok(before.board().flat().filter(Boolean).length>10);
    return {before,after,recorded:p.observed,moves:p.history,pool:g.timeClass,capture:!!move.captured,check:after.inCheck()};
  });
  assert.equal(cases.filter(x=>x.before.turn()==='w').length,m.counts.white);
  assert.equal(cases.filter(x=>x.pool==='blitz').length,m.counts.blitz);
  assert.equal(cases.filter(x=>x.capture).length,m.counts.captures);
  assert.equal(cases.filter(x=>x.check).length,m.counts.checks);
  return cases;
}
test('exact frozen ordinary-game native consequence inputs replay legally, without duplicate or terminal roots',()=>{
  assert.equal(resolveFrozen().length,24);
});
test('pinned SF19 ordinary-game native consequence research holds normative facts separate from score-only flags',
  {skip:!enginePath,timeout:110000},async t=>{
    if(digest(readFileSync(enginePath))!==engineSha){t.skip('Requires exact official Stockfish 19 universal binary digest');return;}
    const cases=resolveFrozen();
    const aggregate={caseCount:cases.length,attemptedCases:0,completedCases:0,completedSearches:0,failures:0,
      exactWdlCases:0,missingExactWdlCases:0,recordedEqualsRecommendation:0,normativeProofs:group(),
      proofAmongNative:group(),numericContribution:group(),rulesOnly:group(),engineDisposition:group(),
      withLargeUnconfirmedLoss:0,withAlreadyLosingEngineEstimate:0,shortMaterialCertificates:0,abstentions:0,
      ruleFactsWithMissingExactWdl:0,budgetStops:0,actualAutomaticEnds:0};
    for(const {before,after,recorded,moves} of cases){
      const common={fen:DEFAULT_POSITION,moves,played:recorded,permitted:true};
      const rule=measureMoveConsequence(common);
      independentlyCheck(before,after,recorded,rule.proof);
      add(aggregate.rulesOnly,rule.category);add(aggregate.normativeProofs,rule.proof?.kind);
      assert.equal(rule.automaticEnd,null);
      aggregate.attemptedCases++;
      let search;
      try{search=await analyzePlayed({fen:DEFAULT_POSITION,moves,played:recorded,enginePath,nodes,timeoutMs:4000});}
      catch{aggregate.failures++;if(rule.proof)aggregate.ruleFactsWithMissingExactWdl++;aggregate.abstentions++;continue;}
      aggregate.completedCases++;aggregate.completedSearches+=search.resources.searches;
      assert.ok(search.resources.searches>=1&&search.resources.searches<=2);
      assert.equal(search.resources.requestedNodes,search.resources.searches*nodes);
      assert.match(search.best.engine.name,/Stockfish 19/);
      assert.ok(search.fen===before.fen(),'Native receipt was not for the exact frozen root.');
      assert.ok(search.forced.bestMove===recorded,'Played-move receipt did not match the frozen move.');
      const best=search.best.bestMoveEvidence,played=search.forced.bestMoveEvidence;
      const cmp=compareMoveEvidence(best,played);
      add(aggregate.engineDisposition,cmp.status);
      aggregate.recordedEqualsRecommendation+=Number(search.best.bestMove===recorded);
      const r=measureMoveConsequence({...common,comparison:{fen:search.fen,startFen:DEFAULT_POSITION,moves:[...moves],
        row:{side:before.turn()==='w'?'white':'black',uci:recorded,
          best:{...best,uci:search.best.bestMove},played:{...played,uci:search.forced.bestMove},comparison:cmp}}});
      independentlyCheck(before,after,recorded,r.proof);
      add(aggregate.numericContribution,r.category);add(aggregate.proofAmongNative,r.proof?.kind);
      assert.equal(r.automaticEnd,null);
      if(rule.proof)assert.ok(JSON.stringify(r.proof)===JSON.stringify(rule.proof),'Engine data must not replace an independent rule witness.');
      if(r.engine.status==='exact-same-root-engine-model')aggregate.exactWdlCases++;
      else {
        aggregate.missingExactWdlCases++;
        if(rule.proof)aggregate.ruleFactsWithMissingExactWdl++;
        assert.equal(r.engine.expectedScoreLoss,null);
      }
      aggregate.withLargeUnconfirmedLoss+=Number(r.category==='large-loss-cause-unconfirmed');
      aggregate.withAlreadyLosingEngineEstimate+=Number(r.category==='already-losing-on-engine-model');
      aggregate.shortMaterialCertificates+=Number(r.proof?.kind==='opponent-capture-survives-all-next-replies');
      aggregate.abstentions+=Number(['large-loss-cause-unconfirmed','insufficient-engine-evidence','allowed-immediate-mate-avoidability-uncertain'].includes(r.category));
      aggregate.budgetStops+=Number(r.rulesSearch==='budget-exhausted');
      aggregate.actualAutomaticEnds+=Number(r.automaticEnd!==null);
    }
    assert.ok(aggregate.completedSearches<=48);
    assert.equal(aggregate.attemptedCases,24);
    assert.equal(aggregate.completedCases+aggregate.failures,24);
    assert.equal(aggregate.exactWdlCases+aggregate.missingExactWdlCases,aggregate.completedCases);
    // Aggregate only: no per-position scores, ordinals, moves, source FENs,
    // identifying data, PGN, or inferred provider metrics are emitted.
    console.log('PINNED_ORDINARY_CONSEQUENCE '+JSON.stringify({engineSha,manifestBlob,sourcePin,nodesPerSearch:nodes,
      maximumAttemptedSearches:48,...aggregate}));
  });
