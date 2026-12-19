import assert from 'node:assert/strict';
import test from 'node:test';
import {planUnstableRetry} from './unstable-search-recovery-plan.mjs';

const a={enabled:true,quality:{category:'unclassified',status:'unstable-search-order',legalMoveCount:2},
  stopped:false,priorNodes:6000,requestedNodes:16000,cap:20000,pageSearchesLeft:2,
  admissionSearchesLeft:2,remainingMs:1500};
const checks=[
  ['reserve pair',{},16000],
  ['do not exceed incumbent production ceiling',{cap:6000},null],
  ['clamp to known operator ceiling',{cap:10000},10000],
  ['default is off',{enabled:undefined},null],
  ['page budget',{pageSearchesLeft:1},null],
  ['admission budget',{admissionSearchesLeft:1},null],
  ['invalid cap',{cap:50001},null],
  ['unknown cap',{cap:undefined},null],
  ['stopped page',{stopped:true},null],
  ['bounded comparison',{quality:{...a.quality,status:'bounded-score'}},null],
  ['forced move',{quality:{...a.quality,legalMoveCount:1}},null],
  ['deadline safety margin',{remainingMs:1000},null],
  ['does not repeat at original budget',{requestedNodes:6000},null],
];
for(const [name,override,expected] of checks)test(name,()=>{
  const out=planUnstableRetry({...a,...override});
  assert.deepEqual(out,expected===null?null:{nodes:expected,searchesToReserve:2,timeoutMs:1400});
});
