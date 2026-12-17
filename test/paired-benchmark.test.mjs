import test from 'node:test';
import assert from 'node:assert/strict';
import {lockPairManifest,lockPairArm,compareBenchmarkPairs,exactMcNemar,conservativePairedInterval} from '../src/paired-benchmark.mjs';

const known={model:'model-X',modelRevision:'pinned-1',harness:'openchess-runner-1',promptVersion:'briefing-1',
 representation:'FEN',assistance:'unassisted',toolPolicy:'no tools',inferenceBudget:'fixed reasoning preset',
 timeLimitMs:5000,skill:'not loaded'};
const manifest=(overrides={},n=20)=>lockPairManifest({
 cases:Array.from({length:n},(_,i)=>({id:'case-'+i,group:'group-'+i,domain:i<11?'rules':'calculation'})),
 provenance:'prospective-held-out',independentGroups:true,source:'authorized independently sampled holdout protocol R1',...overrides
});
const arm=(m,cond, statuses)=>lockPairArm({manifest:m,conditions:cond,attempts:statuses.map((status,i)=>({id:m.cases[i].id,status,elapsedMs:status==='missing'?null:100}))});
const compare=(m,a,b,vary='model')=>compareBenchmarkPairs({manifest:m,armA:a,armB:b,comparison:{vary}});
const near=(a,b,eps=1e-10)=>assert.ok(Math.abs(a-b)<eps,`${a} not near ${b}`);

test('exact McNemar numerical controls, including zero discordance and swap',()=>{
  near(exactMcNemar(9,1),22/1024);
  near(exactMcNemar(1,9),22/1024);
  near(exactMcNemar(6,0),2/64);
  assert.equal(exactMcNemar(0,0),1);
  assert.equal(exactMcNemar(5,5),1);
  assert.ok(exactMcNemar(1000,0)>0);
  assert.throws(()=>exactMcNemar(-1,10),/count/);
});

test('paired interval is nondegenerate with no discordance and symmetric on swap',()=>{
  const unanimous=conservativePairedInterval(0,0,20);
  const q=1-.0125**(1/20);
  near(unanimous.upper,q);
  near(unanimous.lower,-q);
  const a=conservativePairedInterval(5,2,20), b=conservativePairedInterval(2,5,20);
  near(a.lower,-b.upper);
  near(a.upper,-b.lower);
  assert.ok(a.lower<(2-5)/20&&a.upper>(2-5)/20);
  assert.throws(()=>conservativePairedInterval(5,6,10),/sample size/);
});

test('genuine declared independent case groups get exact inference and domain descriptives',()=>{
  const m=manifest();
  const left=arm(m,known,Array.from({length:20},(_,i)=>i<9||i>=10&&i<14?'passed':'incorrect'));
  const right=arm(m,{...known,modelRevision:'pinned-2'},Array.from({length:20},(_,i)=>i>=9&&i<14?'passed':'timeout'));
  const r=compare(m,left,right);
  assert.equal(r.paired.assignedPairs,20);assert.equal(r.paired.aOnly,9);assert.equal(r.paired.bOnly,1);
  assert.equal(r.paired.bothPass,4);assert.equal(r.paired.bothFail,6);
  assert.equal(r.paired.deltaBMinusA,-.4);assert.equal(r.paired.statusB.timeout,15);
  assert.equal(r.inference.eligible,true);
  near(r.inference.pValueTwoSided,22/1024);
  assert.deepEqual(r.byDomain.map(d=>[d.domain,d.assignedPairs]),[['calculation',9],['rules',11]]);
  assert.equal(r.byDomain.some(d=>Object.hasOwn(d,'pValueTwoSided')),false);
  const swap=compare(m,right,left);
  assert.equal(swap.paired.deltaBMinusA,.4);
  near(swap.inference.deltaInterval.lower,-r.inference.deltaInterval.upper);
});

test('public, synthetic, unknown, dependent, tiny and missing designs suppress inference',()=>{
  for(const [options,n,reason] of [
    [{provenance:'public'},20,'not-prospective-held-out'],
    [{provenance:'synthetic'},20,'not-prospective-held-out'],
    [{provenance:'unknown'},20,'not-prospective-held-out'],
    [{independentGroups:false},20,'independence-not-declared'],
    [{},10,'below-minimum-protocol-size']
  ]){
    const m=manifest(options,n), left=arm(m,known,Array(n).fill('passed')), right=arm(m,{...known,modelRevision:'pinned-2'},Array(n).fill('illegal'));
    const r=compare(m,left,right);
    assert.equal(r.inference.eligible,false);
    assert.ok(r.inference.reasons.includes(reason));
    assert.equal(r.inference.pValueTwoSided,null);
    assert.equal(r.inference.deltaInterval,null);
    assert.equal(r.paired.deltaBMinusA,-1);
  }
  const m=manifest(), left=arm(m,known,['passed','error']),right=arm(m,{...known,modelRevision:'pinned-2'},['incorrect','passed','passed']);
  const r=compare(m,left,right);
  assert.equal(r.paired.assignedPairs,20);
  assert.equal(r.paired.missingEither,18);
  assert.equal(r.paired.statusA.missing,18);
  assert.equal(r.paired.statusA.error,1);
  assert.deepEqual(r.paired.submittedPairSensitivity,{pairs:2,deltaBMinusA:0});
  assert.deepEqual(r.inference.reasons,['missing-attempts']);
});

test('manifest and arm locks reject tampering, duplicated families, cross-manifest and condition drift',()=>{
  const m=manifest(),a=arm(m,known,['passed']), b=arm(m,{...known,modelRevision:'pinned-2'},['incorrect']);
  assert.deepEqual(arm(m,known,['passed']),a);
  assert.throws(()=>compare({...m,source:'edited'},a,b),/manifest/);
  assert.throws(()=>compare(m,{...a,attempts:a.attempts.map((c,i)=>i===0?{...c,status:'incorrect'}:c)},b),/arm/);
  assert.throws(()=>compare(m,a,arm(manifest({source:'other'}),{...known,modelRevision:'pinned-2'},[])),/arm/);
  assert.throws(()=>compare(m,a,b,'skill'),/Nonvaried/);
  assert.throws(()=>compare(m,a,a),/did not vary/);
  assert.throws(()=>compare(m,a,arm(m,{...known,modelRevision:'pinned-2',timeLimitMs:6000},[])),/Nonvaried/);
  assert.throws(()=>arm(m,{...known,modelRevision:'unknown'},[]),/must be known/);
  assert.throws(()=>manifest({cases:[m.cases[0],{...m.cases[1],group:m.cases[0].group}]}),/group/);
  assert.throws(()=>lockPairArm({manifest:m,conditions:known,attempts:[
    {id:m.cases[0].id,status:'passed'},{id:m.cases[0].id,status:'illegal'}]}),/duplicate/);
});

test('explicit assistance comparison can vary tool policy but cannot silently change prompt version',()=>{
  const m=manifest();
  const a=arm(m,known,[]);
  const b=arm(m,{...known,assistance:'legality-assisted',toolPolicy:'legal moves only'},[]);
  assert.deepEqual(compare(m,a,b,'assistance').comparison.changed,['assistance','toolPolicy']);
  assert.throws(()=>compare(m,a,arm(m,{...b.conditions,promptVersion:'new format'},[]),'assistance'),/Nonvaried/);
});


test('known elapsed time enforces declared time limits and unknown timing suppresses inference',()=>{
 const m=manifest(), statuses=Array(20).fill('passed');
 assert.throws(()=>lockPairArm({manifest:m,conditions:{...known,timeLimitMs:10},attempts:[{id:m.cases[0].id,status:'passed',elapsedMs:500}]}),/budget/);
 const left=lockPairArm({manifest:m,conditions:known,attempts:m.cases.map(({id})=>({id,status:'passed'}))});
 assert.ok(compare(m,left,arm(m,{...known,modelRevision:'other'},statuses)).inference.reasons.includes('unknown-attempt-timing'));
});
