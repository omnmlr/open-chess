import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { compareOpeningPreferences as compare } from '../src/opening-preference.mjs';
const permitted=true;
const game=(w,b,day,line,res='1-0')=>`[White "${w}"]\n[Black "${b}"]\n[Date "2026.01.${day}"]\n[Result "${res}"]\n\n${line} ${res}`;
const scotch=game('SamplePlayer','One','01','1. Nf3 Nc6 2. e4 e5 3. d4 exd4','0-1');
const end=game('SamplePlayer','Two','02','1. e4 e5 2. Nf3 Nc6','0-1');
const italian=game('SamplePlayer','Three','03','1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5');
const london=day=>game('SamplePlayer','Four',day,'1. d4 d5 2. Nf3 Nf6 3. Bf4 e6');
const opposite=game('Five','SamplePlayer','06','1. e4 e5 2. Nf3 Nc6 3. d4');
const open=game('SamplePlayer','Six','07','1. e4 e5 2. Nf3 Nc6 3. d4','*');
const sample={player:'sampleplayer',pgn:[scotch,scotch,end,italian,london('04'),london('05'),opposite,open].join('\n\n')};

test('explicit fast open tactical preference maps to the Scotch regardless of more observed choices at the canonical London node',()=>{
  const r=compare({permitted,goal:'open-tactical',sample,rating:1254});
  assert.equal(r.recommendation.id,'scotch-game');
  assert.equal(r.recommendation.basis,'explicit-style-fit');
  assert.deepEqual(r.candidates.map(c=>[c.id,c.history.observedCanonicalChoice,c.history.canonicalNodeOpportunities]),
    [['scotch-game',1,2],['london-system',2,2]]);
  const h=r.candidates[0].history;
  assert.equal(h.matchesWithoutRecordedNextMove,1);assert.equal(h.duplicateRecords,1);
  assert.equal(h.eligibleWhiteGames,5);
  assert.equal(h.unfinishedRecords,1);assert.equal(h.excludedByPlayer,1);assert.equal(h.nonstandardStarts,0);
  assert.doesNotMatch(JSON.stringify(r),/SamplePlayer|One|1254/);
});
test('matching setup preference changes choice, absent goal stays undecided, and absent history is unmeasured',()=>{
  const r=compare({permitted,goal:'repeatable-setup'});
  assert.equal(r.recommendation.id,'london-system');
  assert.ok(r.candidates.every(c=>c.history.state==='unmeasured'));
  assert.equal(compare({permitted,sample}).recommendation,null);
  assert.throws(()=>compare({permitted,goal:'blitz'}),/Resolve/);
  assert.throws(()=>compare({goal:'open-tactical'}),/completed games/);
});
test('drill paths replay legally, and non-Scotch replies are named separately rather than forced',()=>{
  const r=compare({permitted,goal:'open-tactical'});
  const names=r.candidates[0].lines.map(l=>l.label.split(':')[0]);
  for(const name of ['Petrov','Sicilian','French','Caro-Kann','Scandinavian'])assert.ok(names.includes(name));
  for(const c of r.candidates)for(const line of c.lines){
    const b=new Chess();
    for(const m of line.moves)assert.equal(b.move({from:m.uci.slice(0,2),to:m.uci.slice(2,4),promotion:m.uci[4]}).san,m.san);
    assert.match(line.role,/not forced/);
  }
});
test('observed zero is distinguished from opening not reached and from zero data',()=>{
  const r=compare({permitted,goal:'open-tactical',sample:{player:'SamplePlayer',pgn:italian}});
  assert.equal(r.candidates[0].history.state,'not-observed');
  assert.equal(r.candidates[1].history.state,'no-canonical-opportunity');
  assert.equal(r.candidates[0].history.observedCanonicalChoice,0);
  assert.equal(r.candidates[1].history.canonicalNodeOpportunities,0);
  assert.equal(r.candidates[1].history.observedCanonicalChoice,null);
});

test('early 2.Bf4 is a legal London move order that bypasses the focal choice node',()=>{
  const early=game('SamplePlayer','Seven','08','1. d4 d5 2. Bf4 Nf6 3. Nf3 e6');
  const r=compare({permitted,goal:'repeatable-setup',sample:{player:'SamplePlayer',pgn:early}});
  const h=r.candidates.find(c=>c.id==='london-system').history;
  assert.equal(h.eligibleWhiteGames,1);
  assert.equal(h.state,'no-canonical-opportunity');
  assert.equal(h.canonicalNodeOpportunities,0);
  assert.equal(h.observedCanonicalChoice,null);
  assert.match(h.basis,/does not establish whether the opening was played overall/);
  const unsampled=compare({permitted,goal:'repeatable-setup'}).candidates[0].history;
  assert.equal(unsampled.canonicalNodeOpportunities,null);
});
