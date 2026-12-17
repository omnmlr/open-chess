import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

const TARGET='openchess-paired-benchmark-v1';
const LIMIT=1000;
const MIN_INFERENCE=20;
const STATUS=['passed','incorrect','invalid-format','illegal','timeout','error','missing'];
const PROVENANCE=['public','synthetic','prospective-held-out','unknown'];
const CONDITIONS=['model','modelRevision','harness','promptVersion','representation','assistance','toolPolicy','inferenceBudget','timeLimitMs','skill'];
const FACTOR={
  model:['model','modelRevision'],
  representation:['representation'],
  assistance:['assistance','toolPolicy'],
  inferenceBudget:['inferenceBudget'],
  skill:['skill']
};
const MODE=['unassisted','legality-assisted','engine-assisted','openchess-assisted'];
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const asObject=x=>x&&typeof x==='object'&&!Array.isArray(x);
function label(x,n){
  if(typeof x!=='string'||x.length<1||x.length>n||x.trim()!==x||/[\u0000-\u001f\u007f]/u.test(x))throw new TypeError('Invalid benchmark label');
  return x;
}
function known(x,n){
  const v=label(x,n);
  if(/^(?:unknown|unspecified|unverified|undisclosed|unavailable|n\/a|not available|not observed|null|\?)$/iu.test(v))throw new TypeError('Benchmark comparison conditions must be known');
  return v;
}
function lock(body){
  return {...body,digest:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}

export function lockPairManifest({cases,provenance,independentGroups,source}={}){
  if(!Array.isArray(cases)||cases.length<1||cases.length>LIMIT)throw new RangeError('Benchmark requires 1–1000 cases');
  if(!PROVENANCE.includes(provenance)||typeof independentGroups!=='boolean')throw new TypeError('Invalid benchmark provenance or independence declaration');
  const ids=new Set(),groups=new Set();
  const rows=cases.map(c=>{
    if(!asObject(c))throw new TypeError('Invalid benchmark case');
    const id=label(c.id,180),group=label(c.group,180),domain=label(c.domain,120);
    if(ids.has(id))throw new Error('Duplicate benchmark case ID');
    if(independentGroups&&groups.has(group))throw new Error('Only one predeclared benchmark case per group');
    ids.add(id);groups.add(group);
    return {id,group,domain};
  });
  return lock({version:TARGET,cases:rows,provenance,independentGroups,source:known(source,600)});
}
function verifyManifest(manifest){
  if(!asObject(manifest)||!isDeepStrictEqual(manifest,lockPairManifest(manifest)))throw new Error('Benchmark manifest does not match its canonical lock');
  return manifest;
}
function normalizeConditions(values){
  if(!asObject(values)||Object.keys(values).length!==CONDITIONS.length||Object.keys(values).some(k=>!CONDITIONS.includes(k)))throw new TypeError('Provide the exact benchmark condition fields');
  const out={};
  for(const key of CONDITIONS){
    if(key==='timeLimitMs'){
      if(!Number.isSafeInteger(values[key])||values[key]<1||values[key]>300_000)throw new RangeError('timeLimitMs must be a known 1–300,000 ms per-case budget');
      out[key]=values[key];
    }else out[key]=known(values[key],300);
  }
  if(!MODE.includes(out.assistance))throw new RangeError('Unknown benchmark assistance mode');
  return out;
}

export function lockPairArm({manifest,conditions,attempts}={}){
  manifest=verifyManifest(manifest);
  const opts=normalizeConditions(conditions);
  if(!Array.isArray(attempts)||attempts.length>manifest.cases.length)throw new TypeError('Provide at most one attempt per manifest case');
  const knownIds=new Set(manifest.cases.map(c=>c.id)), chosen=new Map();
  for(const a of attempts){
    if(!asObject(a)||!knownIds.has(a.id)||!STATUS.includes(a.status)||chosen.has(a.id))throw new TypeError('Invalid, unknown or duplicate benchmark attempt');
    if(a.elapsedMs!==undefined&&a.elapsedMs!==null&&(!Number.isFinite(a.elapsedMs)||a.elapsedMs<0||a.elapsedMs>86_400_000))throw new RangeError('Invalid attempt elapsed time');
    if(a.elapsedMs!=null&&a.elapsedMs>opts.timeLimitMs&&a.status!=='timeout')throw new RangeError('Recorded attempt exceeded the declared time budget; classify it as timeout.');
    if(a.status==='missing'&&a.elapsedMs!=null)throw new TypeError('Unsubmitted attempt cannot have an elapsed time');
    chosen.set(a.id,{status:a.status,elapsedMs:a.elapsedMs??null});
  }
  return lock({version:TARGET,manifestDigest:manifest.digest,conditions:opts,
    attempts:manifest.cases.map(({id})=>({id,...(chosen.get(id)??{status:'missing',elapsedMs:null})}))});
}
function verifyArm(manifest,arm){
  if(!asObject(arm)||arm.manifestDigest!==manifest.digest||!isDeepStrictEqual(arm,lockPairArm({manifest,conditions:arm.conditions,attempts:arm.attempts})))throw new Error('Benchmark arm does not match its manifest and canonical lock');
  return arm;
}

const logFac=[0];
for(let i=1;i<=LIMIT;i++)logFac[i]=logFac[i-1]+Math.log(i);
function cdf(k,n,p){
  if(k<0)return 0;
  if(k>=n||p===0)return 1;
  if(p===1)return 0;
  const logp=Math.log(p),logq=Math.log1p(-p);
  let max=-Infinity,sum=0;
  for(let x=0;x<=k;x++){
    const term=logFac[n]-logFac[x]-logFac[n-x]+x*logp+(n-x)*logq;
    if(term>max){sum=sum*Math.exp(max-term)+1;max=term;}
    else sum+=Math.exp(term-max);
  }
  return Math.min(1,Math.exp(max+Math.log(sum)));
}
function validatedCounts(a,b){
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<0||b<0||a+b>LIMIT)throw new RangeError('Invalid paired count');
}
export function exactMcNemar(aOnly,bOnly){
  validatedCounts(aOnly,bOnly);
  if(aOnly===bOnly)return 1;
  return Math.min(1,2*cdf(Math.min(aOnly,bOnly),aOnly+bOnly,0.5));
}
function bisect(above){
  let lo=0,hi=1;
  for(let i=0;i<56;i++){
    const mid=(lo+hi)/2;
    if(above(mid))hi=mid;
    else lo=mid;
  }
  return (lo+hi)/2;
}
// Marginal Clopper–Pearson at 97.5%; Bonferroni combines two intervals.
function cp(k,n){
  if(!n)return [0,1];
  const tail=.0125;
  const lower=k?bisect(p=>cdf(n-k,n,1-p)>=tail):0;
  const upper=k<n?bisect(p=>cdf(k,n,p)<=tail):1;
  return [lower,upper];
}
export function conservativePairedInterval(aOnly,bOnly,n){
  validatedCounts(aOnly,bOnly);
  if(!Number.isSafeInteger(n)||n<1||n>LIMIT||aOnly+bOnly>n)throw new RangeError('Invalid paired sample size');
  const d=aOnly+bOnly,q=cp(d,n),win=cp(bOnly,d);
  const values=q.flatMap(v=>win.map(w=>v*(2*w-1)));
  return {level:0.95,lower:Math.min(...values),upper:Math.max(...values),method:'bonferroni-clopper-pearson-discordance'};
}
function summary(pairs){
  let bothPass=0,aOnly=0,bOnly=0,bothFail=0,missingEither=0,observedDelta=0;
  const counts=()=>Object.fromEntries(STATUS.map(s=>[s,0]));
  const statusA=counts(),statusB=counts();
  for(const [a,b] of pairs){
    statusA[a]++;statusB[b]++;
    const pa=Number(a==='passed'),pb=Number(b==='passed');
    if(pa&&pb)bothPass++;
    else if(pa)aOnly++;
    else if(pb)bOnly++;
    else bothFail++;
    if(a==='missing'||b==='missing')missingEither++;
    else observedDelta+=pb-pa;
  }
  const n=pairs.length;
  const observedPairs=n-missingEither;
  return {assignedPairs:n,bothPass,aOnly,bOnly,bothFail,discordantPairs:aOnly+bOnly,statusA,statusB,missingEither,
    deltaBMinusA:(bOnly-aOnly)/n,
    submittedPairSensitivity:{pairs:observedPairs,deltaBMinusA:observedPairs?observedDelta/observedPairs:null}};
}

/**
 * Mechanical identity and paired inference only. Digests freeze bytes, not methodology
 * or actual model use. Public and synthetic manifests cannot enable inference.
 */
export function compareBenchmarkPairs({manifest,armA,armB,comparison}={}){
  manifest=verifyManifest(manifest);
  armA=verifyArm(manifest,armA);armB=verifyArm(manifest,armB);
  if(!asObject(comparison)||Object.keys(comparison).length!==1||!Object.hasOwn(FACTOR,comparison.vary))throw new TypeError('Declare exactly one varied comparison factor');
  const factor=FACTOR[comparison.vary];
  const changed=CONDITIONS.filter(k=>armA.conditions[k]!==armB.conditions[k]);
  if(changed.some(k=>!factor.includes(k)))throw new Error('Nonvaried benchmark conditions differ');
  if(!changed.length)throw new Error('Declared comparison factor did not vary');

  const pairs=[];
  const domains=new Map();
  manifest.cases.forEach((c,i)=>{
    const p=[armA.attempts[i].status,armB.attempts[i].status];
    pairs.push(p);
    if(!domains.has(c.domain))domains.set(c.domain,[]);
    domains.get(c.domain).push(p);
  });
  const paired=summary(pairs), reasons=[];
  if(manifest.provenance!=='prospective-held-out')reasons.push('not-prospective-held-out');
  if(!manifest.independentGroups)reasons.push('independence-not-declared');
  if(paired.assignedPairs<MIN_INFERENCE)reasons.push('below-minimum-protocol-size');
  if(paired.missingEither)reasons.push('missing-attempts');
  if([...armA.attempts,...armB.attempts].some(a=>a.status!=='missing'&&a.elapsedMs===null))reasons.push('unknown-attempt-timing');
  const eligible=reasons.length===0;
  return {
    version:TARGET,manifestDigest:manifest.digest,armDigests:{a:armA.digest,b:armB.digest},
    comparison:{vary:comparison.vary,changed},
    endpoint:'Passed on the full assigned manifest; all other statuses are nonpasses.',
    paired, byDomain:[...domains].sort(([a],[b])=>cmp(a,b)).map(([domain,rows])=>({domain,...summary(rows)})),
    inference:{
      eligible,reasons,pValueTwoSided:eligible?exactMcNemar(paired.aOnly,paired.bOnly):null,
      deltaInterval:eligible?conservativePairedInterval(paired.aOnly,paired.bOnly,paired.assignedPairs):null,
      limitation:'Conditional on prospective representative independently sampled groups. Conditions and provenance are operator declarations, not attestations. Domain results are descriptive.'
    }
  };
}
