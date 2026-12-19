import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildArchiveObservationReceipt as receipt,MAX_RECEIPT_OBSERVATIONS} from '../src/archive-observation-receipt.mjs';

test('mutually exclusive synthetic admission observations conserve the batch total',()=>{
  const result=receipt(9,['admitted','admitted','unfinished','unsupported','invalid',
    'validDeduplication','validDeduplication','identityOrSourceMismatch','uncategorized']);
  assert.deepEqual(result,{version:1,scope:'prospective-batch-observations',encountered:9,
    admitted:2,validDeduplicated:2,rejected:5,rejectionReasons:{
      unfinished:1,unsupported:1,invalid:1,identityOrSourceMismatch:1,uncategorized:1}});
  assert.equal(result.encountered,result.admitted+result.validDeduplicated+result.rejected);
  assert.ok(Object.isFrozen(result.rejectionReasons));
  assert.deepEqual(Object.values(receipt(0,[]).rejectionReasons),[0,0,0,0,0]);
});

test('refuses missing reasons, arbitrary fields, sparse arrays, and unbounded input',()=>{
  for(const input of [['external-player-fixture'],['constructor'],['__proto__'],[{player:'fixture'}],Array(1)])
    assert.throws(()=>receipt(1,input),{message:'Unrecognized archive disposition.'});
  const inherited=Array(1);
  Object.setPrototypeOf(inherited,Object.create(Array.prototype,{0:{value:'admitted'}}));
  assert.throws(()=>receipt(1,inherited),{message:'Unrecognized archive disposition.'});
  assert.throws(()=>receipt(2,[]),RangeError); // raw aggregate without dispositions
  assert.throws(()=>receipt(-1,[]),RangeError);
  assert.throws(()=>receipt(MAX_RECEIPT_OBSERVATIONS+1,[]),RangeError);
  const max=receipt(MAX_RECEIPT_OBSERVATIONS,Array(MAX_RECEIPT_OBSERVATIONS).fill('validDeduplication'));
  assert.equal(max.validDeduplicated,MAX_RECEIPT_OBSERVATIONS);
  assert.equal(max.rejected,0);
});
