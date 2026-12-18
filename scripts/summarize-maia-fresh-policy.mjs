// MIT independent aggregation of public legal moves and measured probabilities.
// No Maia import, weights, network, calibration fit or broad rating data.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkedPosition} from '../src/engine.mjs';
const read=name=>readFileSync(new URL('../research/game-review/evidence/'+name,import.meta.url));
const sha=x=>createHash('sha256').update(x).digest('hex');
const selection=read('maia-fresh-policy-selection.json'),measured=read('maia-fresh-policy-results.json'),baseline=read('maia-fresh-stockfish-results.json');
assert.equal(sha(selection),'e7e78ccacdeca8ff93d5ab06bf50ed008a1f01972616d87afd4a40ec44c63d21');
assert.equal(sha(measured),'07d38a0b1f3f9f36dd4950f25eb4818a861765e5b830c3fb1ebc9d28aa1450c3');
assert.equal(sha(baseline),'ec7e597e66e399e43449ec0afe7c87e506f11906701cf409c0cd601de9073354');
const f=JSON.parse(selection),r=JSON.parse(measured),s=JSON.parse(baseline);
const positions=f.bands.flatMap(b=>b.positions.map(p=>({...p,band:[b.min,b.max]})));
assert.equal(positions.length,r.rows.length);assert.equal(r.rows.length,s.rows.length);assert.equal(r.rows.length,32);
const near=(x,y,tol=1e-9)=>assert.ok(Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<=tol,`${x} != ${y}`);
const mean=a=>a.reduce((v,x)=>v+x,0)/a.length;
const sum=a=>a.reduce((v,x)=>v+x,0);
const nll=p=>-Math.log(p);
const keys=x=>Object.keys(x).sort();
const wilson=(wins,n)=>{const p=wins/n,z=1.959963984540054,l=1+z*z/n,c=(p+z*z/(2*n))/l,m=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/l;return [Math.max(0,c-m),Math.min(1,c+m)];};
const percentile=(a,p)=>[...a].sort((x,y)=>x-y)[Math.ceil(a.length*p)-1];
const median=a=>{const b=[...a].sort((x,y)=>x-y),i=Math.floor(b.length/2);return b.length%2?b[i]:(b[i-1]+b[i])/2;};
const rows=r.rows.map((row,i)=>{
 const p=positions[i],sf=s.rows[i];assert.equal(p.positionSha256,row.positionSha256);assert.equal(p.positionSha256,sf.positionSha256);assert.equal(p.observed,row.observed);assert.equal(p.observed,sf.observed);assert.deepEqual(p.band,row.band);
 const board=checkedPosition(undefined,p.history).board,legal=board.moves({verbose:true}).map(m=>m.from+m.to+(m.promotion??'')).sort();assert.equal(sha(board.fen()),p.positionSha256);assert.equal(legal.length,p.legalMoves);
 assert.equal(row.officialTopRankAndProbabilityParity,true);assert.equal(row.selfRating,p.selfRating);assert.equal(row.opponentRating,p.opponentRating);assert.equal(row.stockfishSinglePvCandidate,sf.multiPv1.bestMove);assert.ok(legal.includes(row.stockfishSinglePvCandidate));
 for(const policy of [row.actualRatingPolicy,row.fixedRatingPolicy]){
  assert.deepEqual(keys(policy.probabilities),legal);for(const v of Object.values(policy.probabilities))assert.ok(Number.isFinite(v)&&v>0&&v<=1);
  near(sum(Object.values(policy.probabilities)),1);near(policy.legalMass,1);assert.equal(policy.legalCount,legal.length);
  near(policy.observedProbability,policy.probabilities[p.observed]);near(policy.observedNll,nll(policy.probabilities[p.observed]));
  near(policy.stockfishCandidateProbability,policy.probabilities[row.stockfishSinglePvCandidate]);
  near(policy.entropyNormalized,-sum(Object.values(policy.probabilities).map(v=>v*Math.log(v)))/Math.log(legal.length));
  assert.equal(policy.observedRank,1+Object.values(policy.probabilities).filter(v=>v>policy.observedProbability).length);
  assert.equal(new Set(policy.topFive).size,Math.min(5,legal.length));assert.ok(policy.topFive.every(m=>legal.includes(m)));
  for(let j=1;j<policy.topFive.length;j++)assert.ok(policy.probabilities[policy.topFive[j-1]]+1e-12>=policy.probabilities[policy.topFive[j]]);
  assert.equal(policy.top1,policy.topFive[0]===p.observed);assert.equal(policy.top3,policy.topFive.slice(0,3).includes(p.observed));assert.equal(policy.top5,policy.topFive.includes(p.observed));
 }
 near(row.uniformNll,Math.log(legal.length));near(row.uniformLegalProbability,1/legal.length);
 return {...row,stockfish:sf};
});
const policySummary=(v,n)=>{const hits=[1,3,5].map(k=>v.filter(x=>x['top'+k]).length);return {n,top1:hits[0],top3:hits[1],top5:hits[2],top1ObservedWilson95: wilson(hits[0],n),meanNll:mean(v.map(x=>x.observedNll)),meanObservedProbability:mean(v.map(x=>x.observedProbability)),meanNormalizedEntropy:mean(v.map(x=>x.entropyNormalized)),meanStockfishCandidateProbability:mean(v.map(x=>x.stockfishCandidateProbability))};};
const report=a=>{const n=a.length,choices=a.map(x=>x.fixedRatingPolicy.observedNll-x.actualRatingPolicy.observedNll),maia=a.map(x=>x.actualRatingPolicy.top1),fish=a.map(x=>x.stockfish.multiPv1.bestMove===x.observed),rank=a.map(x=>x.stockfish.multiPv5.rank),single=fish.filter(Boolean).length;
 return {n,actualRating:policySummary(a.map(x=>x.actualRatingPolicy),n),fixed1500:policySummary(a.map(x=>x.fixedRatingPolicy),n),uniform:{meanNll:mean(a.map(x=>x.uniformNll)),meanObservedProbability:mean(a.map(x=>x.uniformLegalProbability))},meanFixedMinusActualNll:mean(choices),actualLowerNll:choices.filter(x=>x>1e-12).length,fixedLowerNll:choices.filter(x=>x<-1e-12).length,tiedNll:choices.filter(x=>Math.abs(x)<=1e-12).length,stockfish:{singlePvTop1:single,singlePvTop1ObservedWilson95:wilson(single,n),multiPvTop3:rank.filter(x=>x!==null&&x<=3).length,multiPvTop5:rank.filter(x=>x!==null&&x<=5).length,singlePvBoundedSearches:a.filter(x=>x.stockfish.multiPv1.hasBounds).length,multiPvBoundedSearches:a.filter(x=>x.stockfish.multiPv5.hasBounds).length},maiaOnlyMatches:maia.filter((x,i)=>x&&!fish[i]).length,stockfishOnlyMatches:fish.filter((x,i)=>x&&!maia[i]).length};};
const direct=rows.map(x=>x.actualRatingPolicy.policyOnlyWallMs),full=rows.map(x=>x.officialFullScoreMovesWallMs);
console.log(JSON.stringify({kind:'maia-fresh-policy-independent-summary-v1',selectionSha256:sha(selection),measuredSha256:sha(measured),stockfishSha256:sha(baseline),overall:report(rows),byBand:f.bands.map(b=>({min:b.min,max:b.max,...report(rows.filter(x=>x.band[0]===b.min))})),resource:{...r.resources,directWarmMedianMs:median(direct),directWarmP95Ms:percentile(direct,.95),officialFullWarmMedianMs:median(full),officialFullWarmP95Ms:percentile(full,.95),medianSpeedRatio:median(full)/median(direct)},modelPathParityChecks:rows.length,uciTextChecks:r.uciChecks.length},null,2));
