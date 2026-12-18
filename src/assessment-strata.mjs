/** Independently observed, comparable assessment/practice bands. Difficulty
 * means the authored exercise category, not an externally equated item
 * parameter. These functions do not estimate Elo or latent chess skill. */
import {wilson95} from './evidence-model.mjs';
const keyOf=(topic,difficulty)=>JSON.stringify([topic,difficulty??null]);
export const assessmentBandKey=keyOf;
const validBand=d=>[1,2,3].includes(d);

/** Records are already trusted first independent family observations from
 * the appropriate service. Keep different topics and difficulty labels
 * distinct. Unknown difficulty is observed but not predictive. */
export function groupAssessmentBands(records){
  const groups=new Map();
  for(const row of records){
    const difficulty=row.difficulty??null,key=keyOf(row.topic,difficulty);
    const b=groups.get(key)??{topic:row.topic,difficulty,attempts:0,correct:0,lastMiss:0};
    b.attempts++;
    if(row.correct)b.correct++;else b.lastMiss=Math.max(b.lastMiss,row.occurredAt??0);
    groups.set(key,b);
  }
  return [...groups.values()].sort((a,b)=>a.topic.localeCompare(b.topic,'en')||(a.difficulty??4)-(b.difficulty??4));
}

/** Weakness prioritization is not an ability score. Prefer repeated evidence,
 * then the conservative lower bound on observed misses, not raw miss volume.
 * A single actual miss can still justify practicing that exact goal, but is
 * explicitly an exploratory priority below repeated evidence. */
export function rankObservedMissBands(records){
  return groupAssessmentBands(records).filter(b=>b.correct<b.attempts).map(b=>{
    const misses=b.attempts-b.correct,interval=wilson95(misses,b.attempts);
    return {...b,misses,missLower:validBand(b.difficulty)?interval?.lower??0:0,repeated:validBand(b.difficulty)&&misses>=2};
  }).sort((a,b)=>Number(b.repeated)-Number(a.repeated)||b.missLower-a.missLower||b.lastMiss-a.lastMiss||b.attempts-a.attempts||
    a.topic.localeCompare(b.topic,'en')||(a.difficulty??4)-(b.difficulty??4));
}
const clamp=v=>Math.max(1,Math.min(3,v));
/** Deliberate local coaching policy. The explicit starting category remains
 * the anchor until comparable same-skill observations justify an adjacent
 * change. A higher-band miss is not proof of failure on a lower band; easy
 * successes are not evidence of ability at an untested harder band.
 * This is a heuristic for next practice, not an assessment rating. */
export function choosePracticeDifficulty({baseDifficulty=2,independent=[],recent=[]}={}){
  if(!validBand(baseDifficulty))throw new RangeError('Choose an authored practice difficulty 1–3.');
  const bands=[1,2,3].map(d=>{
    const rows=independent.filter(x=>x.difficulty===d).slice(-6);
    const attempts=rows.length,correct=rows.filter(x=>x.result==='correct'||x.correct===true).length;
    const hints=recent.filter(x=>x.difficulty===d).slice(-4).filter(x=>x.hintsUsed>0).length;
    return {difficulty:d,attempts,correct,misses:attempts-correct,hintedRecentAttempts:hints};
  });
  const at=d=>bands[d-1],anchor=at(baseDifficulty),lower=at(baseDifficulty-1),upper=at(baseDifficulty+1);
  const struggling=b=>!!b&&b.misses>=2&&b.correct<=b.misses;
  const succeeding=b=>!!b&&b.attempts>=3&&b.correct/b.attempts>=.8;
  const make=(d,basis,evidence,scaffold=false)=>({target:clamp(d),basis,evidence,scaffold,bands});
  if(anchor.hintedRecentAttempts>=2)return make(baseDifficulty-1,'matched-band-hints',anchor,true);
  if(struggling(anchor))return make(baseDifficulty-1,'matched-band-misses',anchor,true);
  if(succeeding(anchor)&&baseDifficulty<3&&!struggling(upper)&&!(upper?.hintedRecentAttempts>=2))return make(baseDifficulty+1,'adjacent-challenge',anchor);
  // Direct evidence in the adjacent band only changes an otherwise sparse
  // anchor by one category. Never extrapolate multiple difficulty levels.
  if(anchor.attempts<2&&lower&&(struggling(lower)||lower.hintedRecentAttempts>=2))return make(baseDifficulty-1,'observed-easier-band-needs-support',lower,true);
  if(anchor.attempts<2&&succeeding(upper)&&!(upper?.hintedRecentAttempts>=2))return make(baseDifficulty+1,'observed-harder-band-success',upper);
  return make(baseDifficulty,anchor.attempts<2?'insufficient-comparable-band-evidence':'continue-comparable-band',anchor,
    anchor.hintedRecentAttempts>0&&anchor.misses>=1);
}
