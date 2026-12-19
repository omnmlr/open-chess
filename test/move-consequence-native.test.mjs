import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createReplay,toUci} from '../src/rules.mjs';
import {analyzePlayed} from '../src/engine.mjs';
import {compareMoveEvidence} from '../src/consumer-advanced-analysis.mjs';
import {scoreMoveQuality} from '../src/review-metrics.mjs';
import {measureMoveConsequence} from '../research/game-review/move-consequence-candidate.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const engineSha='0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19';
const fixture=new URL('../research/game-review/move-consequence-native-holdout.json',import.meta.url);
const cases=JSON.parse(readFileSync(fixture,'utf8')).cases;
const limit=8000;

test('exact native same-root evidence on independently frozen rule consequence holdout',
  {skip:!enginePath,timeout:45000},async t=>{
    if(createHash('sha256').update(readFileSync(enginePath)).digest('hex')!==engineSha){
      t.skip('Requires independently pinned official Linux Stockfish 19 universal executable');return;
    }
    const evidence=[];
    for(const f of cases){
      const root=createReplay(f.fen),startFen=root.board.fen(),moves=f.moves??[];
      for(const move of moves)root.play(move);
      const legal=root.board.moves({verbose:true}),side=root.board.turn()==='w'?'white':'black';
      assert.ok(legal.some(m=>toUci(m)===f.played),f.id+' played move must be legal');
      const search=await analyzePlayed({fen:startFen,moves,played:f.played,enginePath,nodes:limit,timeoutMs:4000});
      assert.equal(search.fen,root.board.fen(),f.id+' exact root');
      assert.match(search.best.engine.name,/Stockfish 19/);
      assert.ok(search.resources.searches>=1&&search.resources.searches<=2);
      assert.equal(search.resources.requestedNodes,search.resources.searches*limit);
      const best={...search.best.bestMoveEvidence,uci:search.best.bestMove},played={...search.forced.bestMoveEvidence,uci:search.forced.bestMove};
      assert.equal(played.uci,f.played);
      const comparison=compareMoveEvidence(search.best.bestMoveEvidence,search.forced.bestMoveEvidence);
      const mates=legal.filter(m=>m.san.endsWith('#')).map(m=>({uci:toUci(m)}));
      const row={side,uci:f.played,best,played,comparison};
      const baseline=scoreMoveQuality({...row,tactical:{kind:'missed-mate-in-one',legalMates:mates}},{legalMoveCount:legal.length});
      const value=measureMoveConsequence({fen:startFen,moves,played:f.played,permitted:true,
        comparison:{startFen,moves:[...moves],fen:search.fen,row}});
      if(f.category)assert.equal(value.category,f.category,f.id+' rules outcome');
      if(f.proof)assert.equal(value.proof?.kind,f.proof,f.id+' exact rule fact');
      if(f.material==='negative')assert.notEqual(value.proof?.kind,'opponent-capture-survives-all-next-replies',f.id+' false short-material attribution');
      if(f.material==='positive'){
        // No manufactured engine label to activate the gate. Even a
        // known legal fact need not become an engine-backed claim.
        if(value.category==='large-loss-with-short-material-evidence'){
          assert.equal(value.proof.captureUci,f.capture);
          assert.equal(value.proof.minimumNominalLoss,9);
          assert.equal(value.proof.legalRepliesExamined,f.replyCount);
        }else{
          assert.equal(value.proof,null,f.id+' unsupported compound proof must remain unspecified');
          assert.ok(['already-losing-on-engine-model','below-study-loss-threshold','insufficient-engine-evidence',
            'large-loss-cause-unconfirmed'].includes(value.category));
        }
      }
      if(f.missedWinOutcome)assert.equal(value.missedWinOutcome,f.missedWinOutcome,f.id);
      if(f.neverForced)assert.notEqual(value.category,'forced-no-choice',f.id);
      if(f.automaticEnd!==undefined)assert.equal(value.automaticEnd,f.automaticEnd,f.id);
      evidence.push({id:f.id,side,recordedMove:value.actualSan,engineAlternative:search.best.bestSan,
        sameRootStatus:comparison.status,bestScore:best.score,playedScore:played.score,
        expectedScoreLoss:value.engine.expectedScoreLoss,metricStatus:value.engine.status,
        depth:[best.depth,played.depth],searches:search.resources.searches,
        baseline:baseline.category,consequence:value.category,proof:value.proof?.kind??null});
    }
    console.log('PINNED_CONSEQUENCE_NATIVE '+JSON.stringify({engineSha,nodesPerSearch:limit,caseCount:cases.length,
      measured:evidence.filter(x=>x.metricStatus==='exact-same-root-engine-model').length,
      totalSearches:evidence.reduce((sum,x)=>sum+x.searches,0),evidence}));
  });
