import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {DEFAULT_POSITION} from 'chess.js';
import {openAccountStore} from '../src/account-store.mjs';

const fixture=t=>{
  const dir=mkdtempSync(join(tmpdir(),'openchess-account-career-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));return join(dir,'profiles.sqlite');
};
const user=(s,pref)=>{const id=s.createLocalAccount(pref);return {id,scope:s.authenticateLocal(s.issueLocalSession(id).token)};};
const pgn=({round=1,time='180+0',clockA,clockB,clockC,termination=''}={})=>
  `[White "FixturePlayer"]\n[Black "FixtureOpponent"]\n[Date "2026.11.01"]\n[Round "${round}"]\n[Result "1-0"]\n[TimeControl "${time}"]\n${termination?'[Termination "'+termination+'"]\n':''}\n1. e4 ${clockA?'{[%clk '+clockA+'] PRIVATE COMMENT}':''} e5 2. Nf3 ${clockB?'{[%clk '+clockB+']}':''} Nc6 3. Bb5 ${clockC?'{[%clk '+clockC+']}':''} a6 1-0`;
const byCode=code=>e=>e?.code===code;
test('authenticated supplied-PGN batch import accepts completed games, rejects unfinished, deduplicates incrementally, preserves only structured clocks',t=>{
  const store=openAccountStore(fixture(t));t.after(()=>store.close());
  const a=user(store,{chessComUsername:'FixturePlayer'}),b=user(store,{chessComUsername:'FixturePlayer'});
  const first=pgn(),second=pgn({round:2,time:'600+0',clockA:'0:09:55',clockB:'0:09:49'});
  const result=a.scope.saveCompletedGames([first,first,second,'1. e4 *'].join('\n\n'));
  assert.equal(result.inserted,2);assert.equal(result.duplicates,1);
  assert.deepEqual(result.rejected,[{game:4,reason:'Unfinished game'}]);
  assert.equal(a.scope.getProfile().counts.games,2);assert.equal(b.scope.getProfile().counts.games,0);
  const id=result.saved[0].id;
  const enriched=a.scope.saveCompletedGames(pgn({clockA:'0:02:58',clockB:'0:02:52',clockC:'0:02:47'}));
  assert.equal(enriched.inserted,0);assert.equal(enriched.duplicates,1);assert.equal(enriched.enriched,1);
  const saved=a.scope.getGame(id);
  assert.deepEqual(saved.clockSeconds,[178,null,172,null,167,null]);assert.equal(saved.version,2);
  assert.ok(!JSON.stringify(saved).includes('PRIVATE COMMENT'));
  assert.equal(a.scope.saveCompletedGames(pgn({clockA:'0:02:58',clockB:'0:02:52',clockC:'0:02:47'})).enriched,0);
  const report=a.scope.careerReport({timeClasses:['blitz','rapid'],limit:2,balanced:true});
  assert.equal(report.coverage.eligibleGames,2);assert.equal(report.coverage.clockMoves,3);
  assert.equal(report.rapidVsBlitz.length,1);
  assert.equal(report.savedCollection.provenance,'user-submitted legal PGNs in this authenticated account; no verified platform ownership');
  assert.equal(b.scope.careerReport({player:'FixturePlayer'}).coverage.eligibleGames,0);
  // A conflicting duplicate never overwrites an existing measured value;
  // both report and summary flag the ambiguity, and no elapsed estimate uses it.
  const disagree=a.scope.saveCompletedGame(pgn({clockA:'0:02:58',clockB:'0:02:53',clockC:'0:02:47'}));
  assert.equal(disagree.enriched,true);
  assert.deepEqual(disagree.game.clockConflictPlies,[3]);
  assert.deepEqual(disagree.game.clockSeconds,[178,null,172,null,167,null]);
  assert.equal(a.scope.listGames().entries.find(g=>g.id===id).clockConflicts,1);
  const after=a.scope.careerReport({timeClasses:['blitz','rapid'],balanced:true,limit:2});
  assert.equal(after.coverage.clockMoves,1); // only the independent rapid game remains usable
  assert.throws(()=>a.scope.saveCompletedGames(Array(21).fill(first).join('\n\n')),byCode('invalid_input'));
  assert.equal(a.scope.getProfile().counts.games,2);
});
test('batch capacity failure rolls back every accepted row and leaves other account unchanged',t=>{
  const path=fixture(t),store=openAccountStore(path,{maxUserBytes:65536});t.after(()=>store.close());
  const a=user(store,{}),b=user(store,{});
  const sample=b.scope.saveCompletedGame(pgn());
  const read=new DatabaseSync(path,{readOnly:true});t.after(()=>read.close());
  const bytes=read.prepare("SELECT bytes FROM account_record WHERE account_id=? AND kind='games'").get(b.id).bytes;
  const used=()=>read.prepare('SELECT coalesce(sum(bytes),0) AS n FROM account_record WHERE account_id=?').get(a.id).n;
  // Fill with valid repertoire entries until the remaining quota can fit
  // exactly one of two new game rows. Use fixture SQL only to observe bytes.
  while(65536-used()>bytes*2+2500)
    a.scope.saveRepertoire({label:'Private line',startFen:DEFAULT_POSITION,moves:['e2e4'],note:'𝒳'.repeat(512)});
  while(65536-used()>bytes*2+500)
    a.scope.saveRepertoire({label:'Private line',startFen:DEFAULT_POSITION,moves:['e2e4'],note:'x'.repeat(256)});
  const remaining=65536-used();
  // Adjust a last small line to reach the target remaining budget.
  const small={label:'Private line',startFen:DEFAULT_POSITION,moves:['e2e4'],note:''};
  const probe=b.scope.saveRepertoire(small);
  const base=read.prepare("SELECT bytes FROM account_record WHERE account_id=? AND kind='lines' AND id=?").get(b.id,probe.id).bytes;
  const target=Math.floor(bytes*1.5),needed=remaining-target-base;
  if(needed>=0){
    assert.ok(needed<=512);
    a.scope.saveRepertoire({...small,note:'x'.repeat(needed)});
  }
  assert.ok(65536-used()>=bytes&&65536-used()<2*bytes);
  const before=used();
  assert.throws(()=>a.scope.saveCompletedGames([pgn({round:2}),pgn({round:3})].join('\n\n')),byCode('capacity'));
  assert.equal(used(),before);assert.equal(a.scope.getProfile().counts.games,0);
  assert.equal(b.scope.getProfile().counts.games,1);assert.equal(b.scope.getGame(sample.game.id).result,'1-0');
});

test('more than 1,000 saved games: exact full aggregates and cohorts are separate from bounded detail',t=>{
  const path=fixture(t),store=openAccountStore(path);t.after(()=>store.close());
  const a=user(store,{chessComUsername:'FixturePlayer'}),b=user(store,{chessComUsername:'FixturePlayer'});
  for(let i=0;i<1020;i+=20){
    const batch=Array.from({length:20},(_,j)=>pgn({round:i+j+1,time:(i+j)%2?'180+0':'600+0'})).join('\n\n');
    assert.equal(a.scope.saveCompletedGames(batch).inserted,20);
  }
  assert.equal(a.scope.saveCompletedGame(pgn({round:1,time:'600+0'})).duplicate,true);
  const totals=a.scope.careerTotals({});
  assert.equal(totals.overall.games,1020);assert.equal(totals.overall.wins,1020);
  assert.equal(totals.pools.find(x=>x.timeClass==='rapid').games,510);
  assert.equal(totals.colors.white.games,1020);
  assert.equal(a.scope.careerTotals({color:'black'}).overall.games,0);
  const rich=a.scope.careerReport({limit:2});
  assert.equal(rich.fullArchive.overall.games,1020);assert.equal(rich.coverage.eligibleGames,2);
  const compare=a.scope.compareCareer({left:{timeClasses:['rapid']},right:{timeClasses:['blitz']}});
  assert.equal(compare.left.overall.games,510);assert.equal(compare.right.overall.games,510);
  assert.equal(compare.differences.scorePercentagePoints,0);
  assert.equal(b.scope.careerTotals({}).overall.games,0);
  const chunks=[];a.scope.writeProfileExport(chunk=>chunks.push(chunk));
  const parsed=JSON.parse(chunks.join(''));assert.equal(parsed.records.length,1020);
  assert.equal(parsed.profile.counts.games,1020);
});
