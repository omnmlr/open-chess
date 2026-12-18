/*
 * Full paginated review of three privacy-minimized public completed games
 * selected deterministically from Lichess's 2013-01 CC0 standard rated export.
 * Also compare actual Stockfish difficulty strategies against one observed
 * move at three preselected game fractions. No network or personal accounts.
 * OPENCHESS_STOCKFISH=/absolute/path node scripts/benchmark-public-reviews.mjs
 */
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {isAbsolute} from 'node:path';
import {analyzePosition} from '../src/engine.mjs';
import {reviewCompletedGamePage} from '../src/consumer-advanced-analysis.mjs';
import {ADAPTIVE_TRAINING_MODES,chooseTrainingMove} from '../src/consumer-adaptive-play.mjs';
import {framePgn,parseFrame} from '../src/history.mjs';
const path=process.env.OPENCHESS_STOCKFISH;
if(!path||!isAbsolute(path)||(await stat(path)).isFile()!==true)throw Error('Configure a trusted native Stockfish executable.');
const packet=JSON.parse(await readFile(new URL('../examples/overnight-public-game-fixtures.json',import.meta.url)));
const nodes=8000,opponentNodes=30000,pageSize=8;
const report={kind:'local-public-game-review-and-opponent-diagnostic-v1',source:packet.source,engine:null,
  engineSha256:createHash('sha256').update(await readFile(path)).digest('hex'),nodesPerReviewSearch:nodes,opponentNodes,results:[]};
const count=(dict,key)=>dict[key]=(dict[key]??0)+1;
for(const fixture of packet.games){
  assert.equal(createHash('sha256').update(fixture.pgn).digest('hex'),fixture.sha256);
  const game=parseFrame(framePgn(fixture.pgn)[0]);const moves=game.plies.map(x=>x.uci);
  assert.equal(game.plies.length,fixture.plies);
  let fromPly=1,previousFen=game.startFen,nPages=0,maxPageBytes=0,searches=0,processes=0;
  const reviewed=[],statuses={},criticalKinds={},examples=[],started=performance.now();
  while(fromPly!==null){
    const p=await reviewCompletedGamePage({pgn:fixture.pgn,permitted:true,fromPly,pageSize},{enginePath:path,nodes,timeoutMs:30000});
    report.engine??=p.engine;
    assert.equal(p.stopReason,null);assert.equal(p.pageComplete,true);assert.equal(p.positions[0].fen,previousFen);
    assert.equal(p.positionStartPly,fromPly-1);assert.ok(p.positions.length<=9);
    previousFen=p.positions.at(-1).fen;maxPageBytes=Math.max(maxPageBytes,Buffer.byteLength(JSON.stringify(p)));
    assert.ok(maxPageBytes<96*1024,'page exceeded public response size ceiling');
    searches+=p.resources.searches;processes+=p.resources.engineProcesses;nPages++;
    for(const r of p.moveEvidence){
      assert.equal(r.uci,moves[r.ply-1]);assert.equal(r.before,game.plies[r.ply-1].before);assert.equal(r.after,game.plies[r.ply-1].after);
      reviewed.push(r.ply);count(statuses,r.comparison.status);
    }
    for(const r of p.criticalMoments){
      count(criticalKinds,r.kind);if(examples.length<3){const row=p.moveEvidence.find(m=>m.ply===r.ply);
        examples.push({ply:r.ply,side:r.side,san:r.san,kind:r.kind,best:row.best,played:row.played,comparison:row.comparison,tactical:row.tactical,
          rootBoardEvidence:row.criticalEvidence?.root?.sides??null});}
    }
    fromPly=p.nextPly;
  }
  const reviewWallMs=Math.round(performance.now()-started);
  assert.deepEqual(reviewed,game.plies.map(p=>p.ply));assert.equal(previousFen,game.endFen);
  // Prespecified ordinal positions at 20%, 50%, and 80% of the game. This
  // is a tiny diagnostic, not a rating calibration or independent human
  // move distribution benchmark.
  const opponent=[];
  for(const f of [.2,.5,.8]){
    const ply=Math.floor((moves.length-1)*f)+1,prefix=moves.slice(0,ply-1),observed=moves[ply-1],choices={};
    for(const difficulty of Object.keys(ADAPTIVE_TRAINING_MODES)){
      const data=await analyzePosition({fen:game.startFen,moves:prefix,nodes:opponentNodes,multiPv:ADAPTIVE_TRAINING_MODES[difficulty].multiPv,enginePath:path});
      const result=chooseTrainingMove(data,difficulty,JSON.stringify([game.startFen,prefix,difficulty]));
      choices[difficulty]={chosen:result.uci,engineReturnedMove:data.bestMove,differentFromEngineReturnedMove:result.uci!==data.bestMove,
        observedMoveMatch:result.uci===observed,method:result.method,eligibleAlternatives:result.eligibleAlternatives,
        rankingDepth:data.ranking.depth,hadBounds:data.ranking.hasBounds,wallMs:data.resources.wallMs};
    }
    opponent.push({ply,side:game.plies[ply-1].turn,observed,choices});
  }
  report.results.push({fixture:fixture.id,archiveGameOrdinal:fixture.archiveGameOrdinal,plies:moves.length,reviewedPlies:reviewed.length,pages:nPages,
    reviewWallMs,searches,processes,maxPageBytes,statuses,criticalKinds,examples,opponent});
}
report.summary={totalPlies:report.results.reduce((n,r)=>n+r.plies,0),totalReviewed:report.results.reduce((n,r)=>n+r.reviewedPlies,0),
  opponentPositions:report.results.reduce((n,r)=>n+r.opponent.length,0),profileObservedMoveMatches:Object.fromEntries(Object.keys(ADAPTIVE_TRAINING_MODES)
    .map(k=>[k,report.results.flatMap(x=>x.opponent).filter(r=>r.choices[k].observedMoveMatch).length])),
  profileBoundedSelectionCount:Object.fromEntries(Object.keys(ADAPTIVE_TRAINING_MODES).map(k=>[k,report.results.flatMap(x=>x.opponent).filter(r=>r.choices[k].method==='deterministic-bounded-multipv-choice').length])),
  profileActualNonBestChoices:Object.fromEntries(Object.keys(ADAPTIVE_TRAINING_MODES).map(k=>[k,report.results.flatMap(x=>x.opponent).filter(r=>r.choices[k].differentFromEngineReturnedMove).length])),
  profileDifferentFromStrong:Object.fromEntries(Object.keys(ADAPTIVE_TRAINING_MODES).map(k=>[k,report.results.flatMap(x=>x.opponent).filter(r=>r.choices[k].chosen!==r.choices.strong.chosen).length]))};
report.limitations='Three historical dataset games; rating bands help vary complexity but are not a representative sample, past human decisions are not move distributions, and bot status is not independently established. Profile match counts are descriptive only, not a human-likeness/Elo claim. Engine losses and candidate lines are bounded proposals, exact immediate-mate facts are legal enumeration. Local serial runtime, no cloud qualification.';
console.log(JSON.stringify(report,null,2));
