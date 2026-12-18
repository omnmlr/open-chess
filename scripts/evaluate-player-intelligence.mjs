// Reproducible local aggregate evaluation. No network or uploads by default.
// Supply a lawful captured standard-game NDJSON export as the optional argument.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {normalizeCareerEntries} from '../src/career-history.mjs';
import {buildCareerReport,careerCohortFacts} from '../src/career.mjs';
import {buildPlayerSkillProfile,compareCareerGames,evaluateAssessmentCalibration} from '../src/player-intelligence.mjs';

let state=20261218;
const random=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/2**32;};
const average=xs=>xs.reduce((s,x)=>s+x,0)/xs.length;
const result={simulation:{}};
// Synthetic heterogeneous Bernoulli learners. No human performance or actual
// educational effect inferred. Vary latent rates across 0.05–0.95, 20 distinct
// equal-condition questions per person, chronological predictions after 3.
const evaluations=[];
for(let i=0;i<256;i++){
  const p=.05+.90*random();
  const assessmentRecords=Array.from({length:20},(_,j)=>({itemId:'item'+j,family:'family'+j,topic:'tactics',difficulty:2,occurredAt:Date.UTC(2026,0,j+1),correct:random()<p}));
  evaluations.push(evaluateAssessmentCalibration({assessmentRecords}));
}
result.simulation={seed:20261218,learners:evaluations.length,heldOutAttempts:evaluations.reduce((a,x)=>a+x.heldOutAttempts,0),
  posteriorBrier:average(evaluations.map(x=>x.posteriorBrier)),rawRateBrier:average(evaluations.map(x=>x.rawRateBrier)),constantHalfBrier:.25,
  scope:'Synthetic stationary Bernoulli observations; validates behavior under these assumptions, not empirical chess-skill calibration.'};
const [file,player]=process.argv.slice(2);
if(file){
  if(!player)throw Error('Supply the exact public source player name with the NDJSON path.');
  const raw=readFileSync(file);if(raw.length>2*1024*1024)throw Error('Evaluation snapshot exceeds 2MiB; use a bounded authorized sample.');
  const data=raw.toString('utf8').trim().split('\n').map(JSON.parse);
  const started=performance.now(),loaded=normalizeCareerEntries(data.filter(x=>x.variant==='standard'&&['mate','resign','stalemate','timeout','draw','outoftime','insufficientMaterialClaim'].includes(x.status)).map(x=>({pgn:x.pgn,source:'lichess',sourceId:x.id,playedAt:x.createdAt,timeClass:x.speed,rated:x.rated})));
  const report=buildCareerReport({games:loaded.games,player});
  const color=compareCareerGames({games:loaded.games,player,left:{label:'White',color:'white'},right:{label:'Black',color:'black'},phase:'opening'});
  const strength=compareCareerGames({games:loaded.games,player,left:{label:'≥100 stronger',relativeRatingMin:100},right:{label:'≥100 lower',relativeRatingMax:-100}});
  const profile=buildPlayerSkillProfile({careerReport:report});
  // Chronologically sort and score fixed logistic pregame ratings, constant
  // half, and a strictly past-only empirical mean baseline in each rated pool.
  // Hold out until 10 earlier labeled games in each pool; tied timestamps
  // receive predictions before any outcome updates. No learned production model.
  const facts=loaded.games.map(g=>careerCohortFacts(g,player)).filter(x=>x.rated&&x.relativeRating!==null&&x.at!==null).sort((a,b)=>a.at-b.at);
  const earlier=new Map(),holdout=[];
  const key=x=>JSON.stringify([x.source,x.timeClass,x.rated]);
  const actual=x=>x.outcome==='win'?1:x.outcome==='draw'?0.5:0;
  for(let i=0;i<facts.length;){
    let j=i+1;while(j<facts.length&&facts[j].at===facts[i].at)j++;
    for(const x of facts.slice(i,j)){
      const h=earlier.get(key(x));if(h?.count>=10)holdout.push({y:actual(x),logistic:1/(1+10**(x.relativeRating/400)),past:h.sum/h.count});
    }
    for(const x of facts.slice(i,j)){const k=key(x),h=earlier.get(k)??{count:0,sum:0};h.count++;h.sum+=actual(x);earlier.set(k,h);}
    i=j;
  }
  const mse=k=>holdout.length?average(holdout.map(x=>(x[k]-x.y)**2)):null;
  result.publicGameSample={sha256:createHash('sha256').update(raw).digest('hex'),sourceRows:data.length,normalizedGames:loaded.games.length,rejected:loaded.rejected.length,
    ownMoves:report.overall.moves,clockIntervals:report.coverage.clockMoves,style:report.overall.styleMeasurements,
    comparisonColor:{leftN:color.left.games,rightN:color.right.games,metrics:color.metrics},
    comparisonStrength:{leftN:strength.left.games,rightN:strength.right.games,metrics:strength.metrics},profileCoverage:profile.coverage,
    ratedHoldout:{games:holdout.length,logisticMSE:mse('logistic'),pastMeanMSE:mse('past'),halfMSE:holdout.length?average(holdout.map(x=>(0.5-x.y)**2)):null,
      definition:'Squared score error with draw=0.5, same rated pool, ten earlier observations, no same-time lookahead. Not a probability-of-win score or skill calibration.'},
    reportBytes:Buffer.byteLength(JSON.stringify(report)),elapsedMs:Math.round(performance.now()-started)};
}
console.log(JSON.stringify(result,null,2));
