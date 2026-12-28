/** Opt-in archive scheduling model; does not run jobs, network calls, or timers.
 * The caller owns an exclusive writer and a synchronous atomic snapshot store.
 * A "checkpoint" settlement means a provider response settled and its cursor
 * committed first. Raw owner/username and bearer tokens do not belong here.
 */
const PLATFORMS=['chess.com','lichess'];
const KEY=/^[a-z0-9_-]{1,96}$/i;
const MAX_DELAY=86_400_000;
const sorted=items=>[...items].sort((a,b)=>a.turn-b.turn);
const epoch=n=>Number.isSafeInteger(n)&&n>=0;
const identity=s=>typeof s==='string'&&KEY.test(s);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const exactly=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const bad=()=>{throw new TypeError('Invalid archive fairness snapshot or scheduler argument.');};

function validate(s){
  if(!exactly(s,['version','sequence','jobs','backoff'])||s.version!==1||!epoch(s.sequence)||!Array.isArray(s.jobs)||s.jobs.length>256||
    !exactly(s.backoff,PLATFORMS)||!PLATFORMS.every(p=>epoch(s.backoff[p])))bad();
  const ids=new Set(),turns=new Set(),leases=new Set();let active=0;
  for(const j of s.jobs){
    if(!exactly(j,['id','platform','scope','state','turn','lease','pauseRequested'])||!identity(j.id)||ids.has(j.id)||!PLATFORMS.includes(j.platform)||(j.scope!==null&&!identity(j.scope))||
       !integer(j.turn,1,s.sequence)||turns.has(j.turn)||!['queued','running','paused'].includes(j.state)||
       typeof j.pauseRequested!=='boolean')bad();
    ids.add(j.id);turns.add(j.turn);
    if(j.state==='running'){
      if(++active>1||!integer(j.lease,j.turn+1,s.sequence)||leases.has(j.lease))bad();
      leases.add(j.lease);
    }else if(j.lease!==null||j.pauseRequested)bad();
  }
  if([...leases].some(n=>turns.has(n)))bad();
}

export function createArchiveFairScheduler({initial=null,persist,now=()=>Date.now(),
  maxJobs=8,maxAnonymous=Math.min(2,maxJobs),maxPerScope=Math.min(2,maxJobs)}={}){
  if(typeof persist!=='function'||typeof now!=='function'||!integer(maxJobs,1,256)||
    !integer(maxAnonymous,1,maxJobs)||!integer(maxPerScope,1,maxJobs))bad();
  const start=initial??{version:1,sequence:0,backoff:{'chess.com':0,lichess:0},jobs:[]};
  validate(start);
  function fits(s){
    if(s.jobs.length>maxJobs)return false;
    const counts=new Map();
    for(const j of s.jobs)counts.set(j.scope,(counts.get(j.scope)??0)+1);
    return [...counts].every(([scope,n])=>n<=(scope===null?maxAnonymous:maxPerScope));
  }
  if(!fits(start))throw new RangeError('Stored archive scheduling state exceeds the configured capacity.');
  let state=structuredClone(start),committing=false;
  const readClock=()=>{const v=now();if(!epoch(v))bad();return v;};
  const current=(s,id)=>s.jobs.find(j=>j.id===id);
  const next=s=>{const n=s.sequence+1;if(!Number.isSafeInteger(n))throw new RangeError('Archive scheduling sequence exhausted.');s.sequence=n;return n;};
  function transaction(work){
    if(committing)throw new Error('Archive scheduling persistence must not re-enter the scheduler.');
    const candidate=structuredClone(state),value=work(candidate);
    validate(candidate);committing=true;
    try{
      const result=persist(structuredClone(candidate),state.sequence);
      if(result!==undefined)throw new TypeError('Archive scheduling persistence must be synchronous and return undefined.');
      state=candidate;
    }finally{committing=false;}
    return value;
  }
  function describe(j){
    return j?{id:j.id,platform:j.platform,state:j.pauseRequested?'pausing':j.state}:null;
  }
  function enqueue({id,platform,scope=null}={}){
    if(!identity(id)||!PLATFORMS.includes(platform)||(scope!==null&&!identity(scope)))bad();
    const prior=current(state,id);
    if(prior){
      if(prior.platform!==platform||prior.scope!==scope)bad();
      return {accepted:true,job:describe(prior),created:false};
    }
    if(state.jobs.length>=maxJobs)return {accepted:false,reason:'capacity'};
    if(state.jobs.filter(j=>j.scope===scope).length>=(scope===null?maxAnonymous:maxPerScope))
      return {accepted:false,reason:scope===null?'anonymous-capacity':'owner-capacity'};
    return transaction(s=>{
      const j={id,platform,scope,state:'queued',turn:next(s),lease:null,pauseRequested:false};
      s.jobs.push(j);
      return {accepted:true,job:describe(j),created:true};
    });
  }
  function claim(){
    if(state.jobs.some(j=>j.state==='running'))return null;
    const at=readClock(),j=sorted(state.jobs).find(x=>x.state==='queued'&&state.backoff[x.platform]<=at);
    if(!j)return null;
    return transaction(s=>{
      const a=current(s,j.id);a.state='running';a.lease=next(s);
      return {id:a.id,platform:a.platform,lease:a.lease};
    });
  }
  function settle({id,lease,result,retryAt}={}){
    const j=current(state,id);
    if(!identity(id)||!epoch(lease)||!['checkpoint','complete','failed','rate-limited'].includes(result))bad();
    if(!j||j.state!=='running'||j.lease!==lease)return null;
    if(result==='rate-limited'){
      const at=readClock();if(!epoch(retryAt)||retryAt<=at||retryAt-at>MAX_DELAY)bad();
    }else if(retryAt!==undefined)bad();
    return transaction(s=>{
      const a=current(s,id),paused=a.pauseRequested||result==='failed';
      if(result==='rate-limited')s.backoff[a.platform]=Math.max(retryAt,s.backoff[a.platform]);
      if(result==='complete'){
        // The underlying archive owns completed status, even if pause was
        // requested after terminal reconciliation had already committed.
        s.jobs=s.jobs.filter(x=>x!==a);next(s);return {id,state:'complete'};
      }
      a.state=paused?'paused':'queued';a.pauseRequested=false;a.lease=null;a.turn=next(s);
      return describe(a);
    });
  }
  function pause(id){
    const j=current(state,id);
    if(!j||j.state==='paused'||j.pauseRequested)return describe(j);
    return transaction(s=>{
      const a=current(s,id);
      next(s);
      if(a.state==='running')a.pauseRequested=true;else a.state='paused';
      return describe(a);
    });
  }
  function resume(id){
    const j=current(state,id);
    if(!j||j.state!=='paused')return describe(j);
    return transaction(s=>{const a=current(s,id);a.state='queued';a.turn=next(s);return describe(a);});
  }
  function remove(id){
    const j=current(state,id);
    if(!j)return false;
    if(j.state==='running')return false; // pause, settle/abort, then remove.
    return transaction(s=>{s.jobs=s.jobs.filter(x=>x.id!==id);next(s);return true;});
  }
  // At restart this requires the exclusive-writer guarantee. No provider work
  // resumes merely because the old process claimed it before interruption.
  const interrupted=state.jobs.find(j=>j.state==='running');
  if(interrupted)transaction(s=>{
    const a=current(s,interrupted.id);a.state='paused';a.lease=null;a.pauseRequested=false;a.turn=next(s);
  });
  return {enqueue,claim,settle,pause,resume,remove,
    inspect:id=>describe(current(state,id)),snapshot:()=>structuredClone(state),
    nextWakeAt(){
      if(state.jobs.some(j=>j.state==='running'))return null;
      const queued=state.jobs.filter(j=>j.state==='queued');
      return queued.length?Math.max(readClock(),Math.min(...queued.map(j=>state.backoff[j.platform]))):null;
    }};
}
