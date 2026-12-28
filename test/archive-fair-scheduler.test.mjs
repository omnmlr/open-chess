import test from 'node:test';
import assert from 'node:assert/strict';
import {createArchiveFairScheduler} from '../src/archive-fair-scheduler.mjs';

function fixture(options={}){
  let saved=null,time=1_800_000_000_000,failed=false;
  const persist=(next,previous)=>{
    if(failed)throw new Error('fixture transaction failure');
    assert.equal(previous,saved?.sequence??0);
    assert.ok(next.sequence>previous);
    saved=structuredClone(next);
  };
  const open=()=>createArchiveFairScheduler({initial:saved,persist,now:()=>time,...options});
  return {open,advance:ms=>{time+=ms;},now:()=>time,failure:on=>{failed=on;},snap:()=>structuredClone(saved)};
}
const job=(id,platform='chess.com',scope=null)=>({id,platform,scope});

test('one provider slot and FIFO turns after verified durable boundaries',()=>{
  const f=fixture(),s=f.open();
  assert.equal(s.nextWakeAt(),null);
  assert.equal(s.enqueue(job('one')).created,true);
  assert.equal(s.enqueue(job('two')).created,true);
  assert.equal(s.enqueue(job('two')).created,false);
  assert.equal(s.nextWakeAt(),f.now());
  const a=s.claim();
  assert.equal(a.id,'one');assert.equal(s.claim(),null);assert.equal(s.nextWakeAt(),null);
  assert.equal(s.settle({...a,result:'checkpoint'}).state,'queued');
  const b=s.claim();
  assert.equal(b.id,'two');
  assert.equal(s.settle({...a,result:'complete'}),null);
  s.settle({...b,result:'checkpoint'});
  const a2=s.claim();assert.equal(a2.id,'one');assert.notEqual(a2.lease,a.lease);
  assert.equal(s.settle({...a2,result:'complete'}).state,'complete');assert.equal(s.inspect('one'),null);
  const b2=s.claim();assert.equal(b2.id,'two');
  s.settle({...b2,result:'complete'});assert.equal(s.claim(),null);
});

test('scope limit uses trusted keys only and anonymous capacity is explicitly shared',()=>{
  const s=fixture({maxJobs:4,maxAnonymous:2,maxPerScope:1}).open();
  assert.equal(s.enqueue(job('anon1')).accepted,true);
  assert.equal(s.enqueue(job('anon2')).accepted,true);
  assert.deepEqual(s.enqueue(job('anon3')),{accepted:false,reason:'anonymous-capacity'});
  assert.equal(s.enqueue(job('first','lichess','trustedA')).accepted,true);
  assert.deepEqual(s.enqueue(job('extra','lichess','trustedA')),{accepted:false,reason:'owner-capacity'});
  assert.equal(s.enqueue(job('other','lichess','trustedB')).accepted,true);
  assert.deepEqual(s.enqueue(job('full','lichess','trustedC')),{accepted:false,reason:'capacity'});
  assert.throws(()=>s.enqueue(job('other','chess.com','trustedB')),TypeError);
  assert.equal(s.remove('anon1'),true);
  assert.equal(s.enqueue(job('anon3')).accepted,true);
});

test('queued pause, explicit resume, and running pause cannot prematurely release the provider slot',()=>{
  const s=fixture().open();
  s.enqueue(job('one'));s.enqueue(job('two'));
  assert.equal(s.pause('two').state,'paused');
  const a=s.claim();
  assert.equal(s.pause('one').state,'pausing');
  assert.equal(s.remove('one'),false);
  assert.equal(s.resume('one').state,'pausing');
  assert.equal(s.claim(),null);
  assert.equal(s.settle({...a,result:'checkpoint'}).state,'paused');
  assert.equal(s.claim(),null);
  assert.equal(s.resume('two').state,'queued');
  assert.equal(s.resume('one').state,'queued');
  const b=s.claim();assert.equal(b.id,'two');
  assert.equal(s.settle({...b,result:'failed'}).state,'paused');
  const a2=s.claim();assert.equal(a2.id,'one');
  s.pause('one');
  assert.equal(s.settle({...a2,result:'complete'}).state,'complete');
  assert.equal(s.remove('two'),true);
});

test('provider-specific cooldown persists, does not block another provider, and reports next eligible wake',()=>{
  const f=fixture({maxJobs:6,maxAnonymous:4}),s=f.open();
  s.enqueue(job('first'));s.enqueue(job('second'));s.enqueue(job('independent','lichess'));
  const a=s.claim(),retryAt=f.now()+90_000;
  s.settle({...a,result:'rate-limited',retryAt});
  const restart=f.open(); // the previous exclusive owner is gone
  assert.equal(restart.nextWakeAt(),f.now());
  const b=restart.claim();assert.equal(b.id,'independent');
  restart.settle({...b,result:'complete'});
  assert.equal(restart.nextWakeAt(),retryAt);assert.equal(restart.claim(),null);
  f.advance(90_000);const c=restart.claim();assert.equal(c.id,'second');
  restart.settle({...c,result:'complete'});
  const a2=restart.claim();assert.equal(a2.id,'first');assert.notEqual(a2.lease,a.lease);
});

test('recovery pauses an interrupted claim and preserves FIFO order of other queued work',()=>{
  const f=fixture({maxAnonymous:3}),s=f.open();
  for(const x of ['one','two','three'])s.enqueue(job(x));
  const old=s.claim();assert.equal(old.id,'one');
  const restored=f.open();assert.equal(restored.inspect('one').state,'paused');
  assert.equal(restored.settle({...old,result:'checkpoint'}),null);
  restored.resume('one');const two=restored.claim();assert.equal(two.id,'two');
  restored.settle({...two,result:'complete'});
  const three=restored.claim();assert.equal(three.id,'three');
  restored.settle({...three,result:'complete'});
  const newClaim=restored.claim();assert.equal(newClaim.id,'one');assert.notEqual(newClaim.lease,old.lease);
});

test('failed durable transaction does not publish claims, state, capacity or sequence changes',()=>{
  const f=fixture(),s=f.open();s.enqueue(job('one'));
  const before=s.snapshot();
  f.failure(true);assert.throws(()=>s.claim(),/fixture transaction failure/);assert.deepEqual(s.snapshot(),before);
  f.failure(false);const lease=s.claim();
  const claimed=s.snapshot();
  f.failure(true);assert.throws(()=>s.settle({...lease,result:'checkpoint'}),/fixture transaction failure/);
  assert.equal(s.claim(),null);assert.deepEqual(s.snapshot(),claimed);assert.deepEqual(f.snap(),claimed);
  f.failure(false);assert.equal(s.settle({...lease,result:'checkpoint'}).state,'queued');
});

test('snapshot rejects secret extra fields, malformed inputs and multiple simultaneous claimed jobs',()=>{
  const f=fixture(),s=f.open();
  assert.throws(()=>s.enqueue(job('explicit player name')),TypeError);
  s.enqueue(job('one'));s.enqueue(job('two'));const claimed=s.claim();
  assert.throws(()=>s.settle({...claimed,result:'rate-limited',retryAt:f.now()-5}),TypeError);
  const a=s.snapshot();a.jobs[0].username='not a scheduler field';
  assert.throws(()=>createArchiveFairScheduler({initial:a,persist(){}}),TypeError);
  const b=s.snapshot();b.jobs[1].state='running';b.jobs[1].lease=++b.sequence;
  assert.throws(()=>createArchiveFairScheduler({initial:b,persist(){}}),TypeError);
  assert.equal(s.inspect('one').state,'running');
});
