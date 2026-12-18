#!/usr/bin/env node
/** Reproducible synthetic methods comparison only, not human training data.
 * The response probabilities are deliberately known in this simulation.
 * They are not calibrated probabilities for OpenChess's real item bank. */
import {evaluateAssessmentCalibration} from '../src/player-intelligence.mjs';
import {choosePracticeDifficulty} from '../src/assessment-strata.mjs';
const seed=20261218;
function generator(s){return ()=>{s=(1664525*s+1013904223)>>>0;return s/2**32;};}
const logistic=x=>1/(1+Math.exp(-x));
const rounded=x=>Math.round(x*1e6)/1e6;
const topics=['tactics','fork','pin'];
const predCases=[
  {id:'homogeneous',attempts:72,spread:0,shift:false,drift:0},
  {id:'heterogeneous',attempts:72,spread:1,shift:false,drift:0},
  {id:'curriculum-mix-shift',attempts:72,spread:1,shift:true,drift:0},
  {id:'sparse-bands',attempts:15,spread:1,shift:false,drift:0},
  {id:'ability-drift',attempts:72,spread:1,shift:false,drift:1.5}
];
const prediction=[];
for(const [scenarioIndex,c] of predCases.entries()){
  const rnd=generator(seed+7919*scenarioIndex),learners=1200,totals={eligible:0,all:0,posterior:0,pooledDimension:0,pooledTopic:0,raw:0,half:0};
  for(let i=0;i<learners;i++){
    const theta=-1.5+3*rnd(),rows=[];
    for(let j=0;j<c.attempts;j++){
      const topicIndex=Math.floor(rnd()*topics.length),topic=topics[topicIndex],
        difficulty=c.shift&&rnd()<.75?(j<c.attempts/2?1:3):1+Math.floor(rnd()*3),
        p=logistic(theta+c.spread*((topicIndex-1)*1.2-(difficulty-2)*1.4)+(j>=c.attempts/2?c.drift:0));
      rows.push({itemId:'i'+j,family:'f'+j,topic,difficulty,occurredAt:j+1,correct:rnd()<p});
    }
    const r=evaluateAssessmentCalibration({assessmentRecords:rows});
    const n=r.heldOutAttempts;totals.eligible+=n;totals.all+=rows.length;
    if(n)for(const [name,value] of [['posterior',r.posteriorBrier],['pooledDimension',r.pooledDimensionBrier],['pooledTopic',r.pooledTopicBrier],['raw',r.rawRateBrier],['half',r.constantHalfBrier]])totals[name]+=value*n;
  }
  prediction.push({scenario:c.id,learners,observations:totals.all,heldOutComparable:totals.eligible,coverage:rounded(totals.eligible/totals.all),
    brier:Object.fromEntries(['posterior','pooledDimension','pooledTopic','raw','half'].map(k=>[k,totals.eligible?rounded(totals[k]/totals.eligible):null]))});
}
const clamp=x=>Math.max(1,Math.min(3,x));
function pooledLastFour(hist){
  const q=hist.slice(-4),failures=q.filter(x=>x.result==='incorrect').length;
  return clamp(2+(q.length>=3&&failures===0?1:failures>=2?-1:0));
}
// Candidate considered but not used: estimate each band's small-sample risk
// relative to the educational target, with a simple adjacent probe. This can
// overfit sparse bands; keep it as a reproducible alternative, not a claim.
function posteriorRiskAlternative(hist){
  const bands=[1,2,3].map(d=>{
    const rows=hist.filter(x=>x.difficulty===d).slice(-6),n=rows.length,k=rows.filter(x=>x.result==='correct').length,mean=(k+.5)/(n+1);
    return {d,n,k,mean,risk:(mean-.7)**2+mean*(1-mean)/(n+2)};
  });
  const pick=bands.filter(x=>x.n>=2).sort((a,b)=>a.risk-b.risk||Math.abs(a.d-2)-Math.abs(b.d-2)||a.d-b.d)[0];
  if(!pick)return 2;
  if(pick.n>=3&&pick.k===pick.n&&pick.d<3&&bands[pick.d].n<2)return pick.d+1;
  if(pick.n-pick.k>=2&&pick.mean<.45&&pick.d>1&&bands[pick.d-2].n<2)return pick.d-1;
  return pick.d;
}
const targetCases=['balanced-mixed-history','adversarial-recent-mix','sparse-history','nonmonotone-authored-labels'],difficulty=[];
for(const [scenarioIndex,scenario] of targetCases.entries()){
  const rnd=generator(seed+99991+104729*scenarioIndex),learners=5000,metrics={fixed:{distance:0,band:0},pooledLastFour:{distance:0,band:0},posteriorRisk:{distance:0,band:0},sameBandPolicy:{distance:0,band:0}};
  for(let i=0;i<learners;i++){
    const theta=-1+4*rnd(),p=[1,2,3].map(d=>logistic(1.5+theta-d));
    if(scenario==='nonmonotone-authored-labels')[p[1],p[2]]=[p[2],p[1]];
    const hist=[],size=scenario==='sparse-history'?5:18;
    for(let t=0;t<size;t++){
      const d=scenario==='adversarial-recent-mix'&&t>=14?(t<16?1:3):1+Math.floor(rnd()*3);
      hist.push({difficulty:d,result:rnd()<p[d-1]?'correct':'incorrect'});
    }
    const chosen={fixed:2,pooledLastFour:pooledLastFour(hist),posteriorRisk:posteriorRiskAlternative(hist),
      sameBandPolicy:choosePracticeDifficulty({baseDifficulty:2,independent:hist}).target};
    for(const [k,d] of Object.entries(chosen)){
      metrics[k].distance+=Math.abs(p[d-1]-.7);metrics[k].band+=Number(p[d-1]>=.55&&p[d-1]<=.85);
    }
  }
  difficulty.push({scenario,learners,meanAbsoluteDistanceFromSyntheticChallengeTarget:Object.fromEntries(Object.entries(metrics).map(([k,x])=>[k,rounded(x.distance/learners)])),
    shareInSyntheticChallengeBand:Object.fromEntries(Object.entries(metrics).map(([k,x])=>[k,rounded(x.band/learners)]))});
}
console.log(JSON.stringify({kind:'synthetic-assessment-simulation-not-human-calibration',seed,prediction,difficulty,
  predictionScope:'Same held-out observed outcomes with at least three earlier distinct exact topic/difficulty observations; coverage shown, others abstain.',
  difficultyScope:'Same generated first-attempt histories for every policy, default authored category 2. Challenge target p=0.70 and acceptable [0.55,0.85] are simulation choices, not demonstrated educational optima. No real learning outcomes.'},null,2));
