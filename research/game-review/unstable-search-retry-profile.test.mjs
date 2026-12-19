import test from 'node:test';
import assert from 'node:assert/strict';
import {retryProfile, validRetryResume, createRetryPageGate} from './unstable-search-retry-profile.mjs';

const p = retryProfile({enabled:true,nodes:16000,operatorCap:20000,special:false});
const row = {quality:{category:'unclassified',status:'unstable-search-order',legalMoveCount:2},
  stopped:false,operatorCap:20000,pageSearchesLeft:2,admissionSearchesLeft:2,remainingMs:2000};

test('legacy and disabled profiles match omission; special verifies on a different path', () => {
  assert.equal(retryProfile(),undefined);
  assert.equal(retryProfile({enabled:true,nodes:16000,operatorCap:20000,special:true}),undefined);
  assert.equal(validRetryResume(undefined,undefined),true);
  assert.equal(validRetryResume(undefined,p),false);
  assert.equal(validRetryResume(p,undefined),false);
});
test('changing effective nodes or invalid state rejects a resume', () => {
  assert.equal(validRetryResume({...p},p),true);
  assert.equal(validRetryResume({...p,nodes:6000},p),false);
  assert.equal(validRetryResume({...p,extra:true},p),false);
  assert.equal(validRetryResume(null,p),false);
});
test('one synchronous reservation, including both searches and their nodes', () => {
  let attempts=0;
  const gate=createRetryPageGate({profile:p,originalNodes:6000,special:false,reserve:({nodesToReserve})=>{
    attempts++; assert.equal(nodesToReserve,32000); return true;
  }});
  assert.equal(gate(row).nodes,16000);
  assert.equal(gate(row),null);
  assert.equal(attempts,1);
});
test('no retry at cap, after cap reduction, stopped, on bound, or outside deadline', () => {
  const make=(profile=p)=>createRetryPageGate({profile,originalNodes:6000,special:false,reserve:()=>assert.fail('reserved')});
  assert.equal(make({...p,nodes:6000})({...row,operatorCap:6000}),null);
  for(const delta of [{operatorCap:15000},{stopped:true},{quality:{...row.quality,status:'bounded-search'}},{remainingMs:1000},{pageSearchesLeft:1},{admissionSearchesLeft:1}])
    assert.equal(make()({...row,...delta}),null);
});
test('failed or non-boolean reservation never admits work and consumes the attempt', () => {
  for(const response of [false,{},undefined]){
    let attempts=0;
    const gate=createRetryPageGate({profile:p,originalNodes:6000,special:false,reserve:()=>{attempts++;return response}});
    assert.equal(gate(row),null);
    assert.equal(gate(row),null);
    assert.equal(attempts,1);
  }
});
