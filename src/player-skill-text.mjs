/** Plain-text fallback for the same trusted, scoped skill evidence. */
export function playerSkillText(r){
 const lines=(r.dimensions??[]).map(d=>{
  const a=d.assessment??{},observed=a.attempts?`${a.correct}/${a.attempts} recorded independent items correct`:'No independent assessment yet';
  const scope=a.predictionScope;
  const prediction=a.estimatePct==null?(a.predictionStatus==='mixed-strata'?'; mixed topics/difficulties, no combined prediction':''):
    `; estimated comparable-item success ${a.estimatePct}%${scope?` for ${scope.topic}, authored difficulty ${scope.difficulty}`:''}${a.interval95?` (observed success 95% interval ${a.interval95.join('–')}%)`:''}`;
  const strata=a.predictionStatus==='mixed-strata'?(a.byStratum??[]).slice(0,3).map(s=>`${s.topic}/difficulty ${s.difficulty??'unknown'}: ${s.correct}/${s.attempts} observed${s.estimatePct==null?'':`, comparable estimate ${s.estimatePct}%`}${s.interval95?`, observed 95% interval ${s.interval95.join('–')}%`:''}`).join('; '):'';
  const game=(d.gameObservations??[]).slice(0,2).map(x=>`${x.label}: ${x.value}${x.unit==='%'?'%':' '+(x.unit??'')} (n=${x.sampleSize??x.observations??'unknown'})`).join('; ');
  return `${d.label}: ${observed}${prediction}.${strata?' Comparable strata: '+strata+'.':''}${game?' Game observations: '+game+'.':''} ${d.nextAction??''}`;
 });
 for(const p of (r.assessmentPlan??[]).slice(0,4))lines.push(`Next diagnostic focus: ${p.focus}, ${p.topic}, authored difficulty ${p.difficulty}; ${p.newFamiliesAvailable} recorded unused assessment families. ${p.canReachMinimumComparableCount?'May reach initial comparable sample count.':'A comparable estimate may remain unavailable.'}${p.startArguments?' Start with '+JSON.stringify(p.startArguments)+' and the latest learning continuation, or these options in saved learning.':''}`);
 lines.push(...(r.recommendations??[]).map(x=>`${x.title}: ${x.reason}`),...(r.limitations??[]));
 return lines.join('\n');
}
