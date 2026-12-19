// Run after the three candidate jobs. Keep the original comparative runner
// unchanged so that intended baseline failures remain measurable.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {normalizeCareerPgns,careerGameKey} from '../../../src/career-history.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const tag=process.env.RESULT_TAG??'release';
assert.match(tag,/^[A-Za-z0-9_-]{1,50}$/);
for(const line of read('fixtures/SHA256SUMS').trim().split('\n')){
  const [hash,path]=line.split(/\s+/);
  assert.equal(createHash('sha256').update(read(path)).digest('hex'),hash,path);
}
const load=(prefix,n)=>{
  const result=JSON.parse(read('results/'+prefix+tag+'.json'));
  assert.equal(result.tag,tag);
  assert.equal(result.checks.length,n);
  assert.equal(new Set(result.checks.map(x=>x.id)).size,n);
  for(const x of result.checks)assert.equal(x.passed,true,x.id);
  assert.deepEqual(result.errors??[],[]);
  if(prefix!=='practice-plan-')assert.equal(result.providerRequests,0);
  return result;
};
const r=load('',15);
load('targeted-flags-',12);
load('practice-plan-',7);
assert.equal(r.calls.length,32);
assert.ok(r.calls.every(c=>c.ok));
const {BenchNadir:behind,BenchApex:ahead,BenchTempo:time}=r.cases;
const bands=x=>['total','alreadyLosing','competitive','favorable','uncertain'].map(k=>x.terminalFlagContext[k]);
assert.deepEqual(bands(behind.nativeEngine.overall.engine),[5,4,0,0,1]);
assert.deepEqual(bands(behind.archiveAfter.overall.engine),[5,5,0,0,0]);
assert.deepEqual(bands(ahead.archiveAfter.overall.engine),[4,0,2,2,0]);
assert.equal(behind.archiveAfter.overall.engine.terminalFlagContext.optionalDiagnostic,undefined);
assert.equal(ahead.archiveAfter.overall.engine.terminalFlagContext.optionalDiagnostic.measuredGames,4);
const moves=time.nativeEngine.overall.engine.reviewPoints;
const defense=moves.find(x=>x.played==='g6'&&x.ply===6);
const loss=moves.find(x=>x.played==='Nf6'&&x.ply===6);
assert.equal(defense.kind,'credit');
assert.equal(defense.clock.elapsedSeconds,159);
assert.equal(loss.clock.elapsedSeconds,160);
assert.equal(loss.finding,'avoidable-mate-in-one');
assert.equal(loss.actualReply,'Qxf7#');
assert.equal(defense.positionFen,loss.positionFen);
let boards=0;
for(const [name,sample] of Object.entries(r.cases)){
  const engine=sample.nativeEngine?.overall.engine;
  if(!engine)continue;
  const games=normalizeCareerPgns(read('fixtures/'+name+'.pgn')).games;
  assert.ok(engine.games<=4&&engine.moves+engine.flaggedFinalPositionsMeasured<=12);
  for(const x of [...engine.reviewPoints,...engine.terminalFlagContext.examples]){
    const game=games.find(g=>careerGameKey(g)===x.gameId);
    assert.ok(game);
    const ply=game.plies[x.ply-1];
    if(x.kind==='recorded-final-board'){
      assert.equal(x.ply,game.plies.length+1);
      assert.equal(x.positionFen,game.endFen);
    }else{
      assert.equal(x.positionFen,ply.before);
      assert.equal(new Chess(x.positionFen).move(x.playedUci).san,ply.san);
      assert.equal(x.actualReply,game.plies[x.ply]?.san??null);
    }
    const url=new URL(x.exactPositionLichessUrl);
    assert.equal(url.origin,'https://lichess.org');
    assert.equal(url.pathname,'/analysis/standard/'+x.positionFen.replaceAll(' ','_'));
    boards++;
  }
}
assert.ok(boards>=9);
console.log('All 34 candidate checks passed. Verified terminal bands, matched decisions, budget and',boards,'exact board links.');
