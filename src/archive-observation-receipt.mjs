// Prospective import evidence only. Callers supply exclusive dispositions
// for committed, in-scope observations; never feed raw provider counts.
const REASONS=Object.freeze(['unfinished','unsupported','invalid','identityOrSourceMismatch','uncategorized']);
export const ARCHIVE_OBSERVATION_DISPOSITIONS=Object.freeze(['admitted','validDeduplication',...REASONS]);
export const MAX_RECEIPT_OBSERVATIONS=10_000;
const count=value=>Number.isSafeInteger(value)&&value>=0&&value<=MAX_RECEIPT_OBSERVATIONS;

export function buildArchiveObservationReceipt(encountered,dispositions){
  if(!count(encountered)||!Array.isArray(dispositions)||dispositions.length!==encountered)
    throw new RangeError('A receipt requires one disposition per bounded batch observation.');
  const totals=Object.fromEntries(ARCHIVE_OBSERVATION_DISPOSITIONS.map(key=>[key,0]));
  for(let i=0;i<encountered;i++){
    if(!Object.hasOwn(dispositions,i))throw new TypeError('Unrecognized archive disposition.');
    const disposition=dispositions[i];
    if(typeof disposition!=='string'||!Object.hasOwn(totals,disposition))
      throw new TypeError('Unrecognized archive disposition.');
    totals[disposition]++;
  }
  const rejectionReasons=Object.freeze(Object.fromEntries(REASONS.map(key=>[key,totals[key]])));
  return Object.freeze({version:1,scope:'prospective-batch-observations',encountered,
    admitted:totals.admitted,validDeduplicated:totals.validDeduplication,
    rejected:REASONS.reduce((total,key)=>total+totals[key],0),rejectionReasons});
}
