/** Bounded autonomous career sampling over the existing trusted ledger and
 * shared engine gate. Job/control state is memory-only; durable progress
 * belongs to the archive's existing generation and exact scope checkpoint. */
import {createHash,randomBytes} from 'node:crypto';

const TOKEN=/^[A-Za-z0-9_-]{43}$/;
const hash=value=>createHash('sha256').update(value).digest('hex');
const ACTIVE=new Set(['queued','waiting-engine','running','pausing','stopping']);
const HELD=new Set([...ACTIVE,'paused']);
const RUNNABLE=new Set(['queued','waiting-engine']);
const MAX_TRACKED=3, IDLE_MS=20*60_000;
export const CAREER_BACKGROUND_LIMITS=Object.freeze({maxPages:8,maxGames:32,pageGames:4,runtimeMs:5*60_000,pollMs:3000});
const LIMIT=CAREER_BACKGROUND_LIMITS;
const int=(n,min=0)=>Number.isSafeInteger(n)&&n>=min;
const cursorKey=c=>c==null?null:JSON.stringify([c.at,c.id]);
export const sameCareerRevision=(a,b)=>int(a?.archiveRevision,1)&&int(a?.archiveSnapshot)&&a.archiveRevision===b?.archiveRevision&&a.archiveSnapshot===b?.archiveSnapshot;
export const sameCareerCheckpoint=(a,b)=>sameCareerRevision(a,b)&&a.selectedGames===b.selectedGames&&a.completedPages===b.completedPages&&cursorKey(a.nextCursor)===cursorKey(b.nextCursor);
const validProgress=p=>p?.kind==='career-engine-progress'&&typeof p.ready==='boolean'&&int(p.archiveRevision,1)&&int(p.archiveSnapshot)&&int(p.selectedGames)&&int(p.completedPages)&&int(p.measuredGames)&&int(p.uniqueMeasuredDecisions)&&typeof p.finishedPageScan==='boolean';
const blankOperation=(phase='interrupted')=>({phase,completedUnits:null,totalUnits:null,unit:'games-traversed',observedRatePerSecond:null,etaSeconds:null,etaBasis:'No current verified traversal or timing.',lastProgressAt:null,elapsedSeconds:0});
const unavailable=(summary)=>({kind:'career-analysis-job',status:'unavailable',summary,operationProgress:blankOperation()});
const different=()=>Object.assign(Error('Archive revision or checkpoint changed'),{code:'archive-checkpoint-changed'});
const progressFields=['ready','selectedGames','completedPages','completedScannedGames','matchingGamesSeen','matchingDecisionsSeen','sampledDecisionsInScan','measuredGames','uniqueMeasuredDecisions','finishedPageScan'];
function compactProgress(p){return Object.fromEntries(progressFields.map(k=>[k,p[k]??null]));}
const seconds=ms=>Math.max(0,Math.floor(ms/1000));
const iso=ms=>int(ms)&&ms<=8.64e15?new Date(ms).toISOString():null;
function traversalUnits(p){
  return int(p?.completedScannedGames)&&p.completedScannedGames<=p.selectedGames?p.completedScannedGames:null;
}
function recordedProgress(before,after){
  const a=traversalUnits(before),b=traversalUnits(after);
  return a!==null&&b!==null&&b>a||after.completedPages>before.completedPages||
    after.uniqueMeasuredDecisions>before.uniqueMeasuredDecisions||after.measuredGames>before.measuredGames||
    after.finishedPageScan&&!before.finishedPageScan;
}

export function createCareerBackgroundJobs({now=Date.now,pollMs=LIMIT.pollMs}={}){
  if(!int(pollMs,1)||pollMs>30_000)throw TypeError('Invalid career replay interval');
  const jobs=new Map(),manual=new Set(),starting=new Set();
  let timer=null,running=false,closed=false;
  const held=key=>[...jobs.values()].some(j=>j.archiveKey===key&&HELD.has(j.status));
  const remaining=j=>Math.min(LIMIT.pageGames,j.maxGames-j.gameSlotsReserved);
  const exhausted=j=>j.attemptedPages>=j.maxPages||remaining(j)<=0||now()>=j.deadline;
  function clean(){
    const at=now();
    for(const [k,j] of jobs){
      if((!HELD.has(j.status)||j.status==='paused')&&!j.controller&&at-j.touched>IDLE_MS)jobs.delete(k);
      else if((RUNNABLE.has(j.status)||j.status==='paused')&&at>=j.deadline){j.status='partial';j.reason='The bounded background time window ended. Start another explicitly authorized sample to continue the durable checkpoint.';j.touched=at;}
    }
  }
  function resetWall(j){j.wallIntervals=0;j.wallMs=0;j.wallGames=0;j.wallMaxMs=0;j.previousCommitAt=null;}
  const competing=j=>[...jobs.values()].some(x=>x!==j&&ACTIVE.has(x.status));
  function operation(j,at){
    const p=j.progress,completed=traversalUnits(p),total=p.selectedGames;
    const phase=({queued:'queued','waiting-engine':'waiting-engine',running:'active',pausing:'active',stopping:'active',paused:'paused',stopped:'cancelled',complete:'complete',partial:j.partialPhase??'interrupted'})[j.status]??'interrupted';
    const rate=j.timedGames>0&&j.activePageMs>0?j.timedGames*1000/j.activePageMs:null;
    const pending=completed===null?null:total-completed;
    const current=j.progressCurrent&&pending!==null;
    // Reserved slots include the in-flight attempt, not committed traversal.
    // An ETA for an entire cohort would be misleading when this bounded
    // session cannot reach it or when further queue admissions are unknown.
    const inFlight=phase==='active'&&j.status==='running'?j.inFlightSlots:0;
    const futurePages=Math.max(0,j.maxPages-j.attemptedPages);
    const possibleSlots=inFlight+Math.min(Math.max(0,j.maxGames-j.gameSlotsReserved),futurePages*LIMIT.pageGames);
    const mayEstimate=current&&rate!==null&&pending>0&&pending<=possibleSlots&&
      ['active','queued','waiting-engine'].includes(phase)&&!j.request;
    const processing=mayEstimate?Math.ceil(pending/rate):null;
    // Suspend a projected finish after the current work exceeds the observed
    // pace. A countdown does not advance committed traversal counts.
    const activeElapsed=j.status==='running'?Math.max(0,at-j.lastRun)/1000:0;
    const sinceCommit=j.previousCommitAt===null?null:Math.max(0,at-j.previousCommitAt);
    const direct=mayEstimate&&j.status==='running'&&pending<=inFlight&&processing>activeElapsed?Math.ceil(processing-activeElapsed):null;
    const wallEstimate=mayEstimate&&['active','queued'].includes(phase)&&!competing(j)&&j.wallIntervals>=3&&j.wallMs>0&&j.wallGames>0&&sinceCommit!==null&&sinceCommit<j.wallMaxMs
      ?pending*j.wallMs/j.wallGames-sinceCommit:null;
    const wall=wallEstimate!==null&&wallEstimate>0?Math.ceil(wallEstimate/1000):null;
    const estimate=direct??wall;
    const eta=phase==='complete'&&j.progressCurrent?0:estimate!==null&&estimate<=(j.deadline-at)/1000?estimate:null;
    let etaBasis;
    if(phase==='complete'&&j.progressCurrent)etaBasis='Verified selected traversal complete; this is sampled evidence, not every move.';
    else if(!j.progressCurrent)etaBasis='Last verified checkpoint only; current archive state is unconfirmed.';
    else if(j.request)etaBasis='A pause or stop is settling; no reliable wait estimate.';
    else if(pending===null)etaBasis='Legacy or unknown completed traversal count; cannot estimate remaining time.';
    else if(!['active','queued','waiting-engine'].includes(phase))etaBasis='Not continuing automatically; no wall-clock ETA.';
    else if(pending>possibleSlots)etaBasis='This bounded session cannot cover the known remaining traversal.';
    else if(rate===null)etaBasis='No completed timed page with known traversed-game count yet.';
    else if(processing!==null&&processing>(j.deadline-at)/1000)etaBasis='Measured processing estimate exceeds the remaining authorized time window; completion is not guaranteed.';
    else if(eta!==null&&direct!==null)etaBasis='Approximate from actual committed games and completed active-page time; excludes variability and future queue waits.';
    else if(eta!==null&&wall!==null)etaBasis='Conditional estimate from consecutive completed commit intervals during unblocked self-queue; new competing work may change it.';
    else etaBasis='Processing estimate from committed pages only; shared-engine queue wait is unknown.';
    return {phase,completedUnits:completed,totalUnits:total,unit:'games-traversed',
      observedRatePerSecond:rate,etaSeconds:eta,etaBasis,
      ...(processing!==null?{remainingProcessingSeconds:processing}:{}),
      lastProgressAt:j.lastProgressMs===null?null:iso(j.lastProgressMs),
      ...(j.lastProgressMs!==null?{secondsSinceProgress:seconds(at-j.lastProgressMs)}:{}),
      elapsedSeconds:seconds(at-j.startedAt)};
  }
  function schedule(delay=0){
    if(closed||timer||running||![...jobs.values()].some(j=>RUNNABLE.has(j.status)))return;
    timer=setTimeout(()=>{timer=null;void step();},delay);timer.unref?.();
  }
  function finalState(j){
    if(j.request==='stop'){j.status='stopped';j.reason='Stopped. Previously committed archive measurements are retained.';}
    else if(j.request==='pause'&&j.progress.finishedPageScan){j.status='complete';j.reason='The dispatched checkpoint finished the selected page traversal before the pause took effect.';}
    else if(j.request==='pause'){
      j.status='paused';j.reason='Paused. No new page will start until explicitly resumed; committed archive measurements are retained.';
      if(exhausted(j)){j.status='partial';j.reason='Paused, but this bounded session has used its page/game/time allowance. Start a fresh bounded sample to continue.';}
    }else if(j.progress.finishedPageScan){j.status='complete';j.reason='The selected page traversal finished; only bounded sampled decisions, not every move, were engine-reviewed.';}
    else if(exhausted(j)){j.status='partial';j.reason='The authorized background page/game/time allowance ended. Start another bounded sample to continue the saved page checkpoint.';}
    else j.status='queued';
    j.request=null;
  }
  function recordProgress(j,p){
    if(!validProgress(p)||!sameCareerRevision(j.progress,p)||j.progress.selectedGames!==p.selectedGames)throw different();
    const at=now(),before=j.progress;
    if(p.ready&&recordedProgress(before,p))j.lastProgressMs=at;
    j.progress=p;j.verifiedAt=at;j.progressCurrent=p.ready;
  }
  async function step(){
    if(closed||running)return;clean();
    const j=[...jobs.values()].filter(x=>RUNNABLE.has(x.status)).sort((a,b)=>a.lastRun-b.lastRun)[0];if(!j)return;
    if(exhausted(j)){j.status='partial';j.reason='Bounded analysis allowance ended; committed measurements remain.';j.touched=now();schedule();return;}
    // The gate already protects interactive requests and reserves a foreground
    // token when the deployment limits allow one; do not create another pool.
    let release;
    try{release=j.acquire();}catch{j.status='partial';j.reason='Shared engine admission unavailable; resume from the durable checkpoint with a new request.';j.touched=now();schedule();return;}
    if(!release){resetWall(j);j.status='waiting-engine';j.reason='Waiting for shared engine admission. No new page started; interactive requests use the same gate.';schedule(pollMs);return;}
    // Another admitted career task breaks the uninterrupted self-queue
    // assumption for all affected jobs; never extrapolate stale wall cadence.
    for(const x of jobs.values())if(x!==j&&ACTIVE.has(x.status)){resetWall(x);resetWall(j);}
    running=true;j.status='running';j.lastRun=now();j.reason=null;
    const controller=new AbortController();j.controller=controller;j.commitDispatched=false;
    const allowance=remaining(j),before=j.progress,pageStarted=now();
    j.attemptedPages++;j.gameSlotsReserved+=allowance;j.inFlightSlots=allowance;
    // Reserve attempted work even on interruption. The durable scanned counts
    // below count only the helper's actually committed page checkpoints.
    try{
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(Math.max(1,Math.min(20_000,j.deadline-now())))]);
      const result=await j.sample(j.scope,{...j.runtime,signal},{limit:allowance,expectedProgress:before,
        beforeCommit:()=>{signal.throwIfAborted();j.commitDispatched=true;}});
      if(closed)return;
      recordProgress(j,result?.progress);
      const previousCount=traversalUnits(before),currentCount=traversalUnits(j.progress),activeMs=now()-pageStarted;
      // Only a successful result confirming our dispatched atomic page counts
      // as timing evidence. Reconciled ambiguous writes and failed attempts
      // may preserve observations but cannot establish active throughput.
      if(j.commitDispatched&&j.progressCurrent&&j.progress.completedPages===before.completedPages+1&&
        previousCount!==null&&currentCount!==null&&currentCount>previousCount&&currentCount-previousCount<=allowance&&activeMs>0){
        const games=currentCount-previousCount,committedAt=now();
        j.timedGames+=games;j.activePageMs+=activeMs;
        if(!competing(j)&&!j.request){
          const delta=j.previousCommitAt===null?null:committedAt-j.previousCommitAt;
          if(delta!==null&&delta>0){j.wallIntervals++;j.wallMs+=delta;j.wallGames+=games;j.wallMaxMs=Math.max(j.wallMaxMs,delta);}
          else if(delta!==null)resetWall(j);
          j.previousCommitAt=committedAt;
        }else resetWall(j);
      }else resetWall(j);
      // A failed or truncated engine page may contain authentic committed
      // partial measurements but did not move the cursor. Don't retry forever.
      if(!j.request&&!j.progress.finishedPageScan&&j.progress.completedPages!==before.completedPages+1){
        j.status='partial';j.partialPhase='stalled';j.reason='The next page did not advance its durable checkpoint. Any verified measurements returned by the helper are retained; explicitly start a new bounded sample to retry.';
      }else finalState(j);
    }catch(error){
      if(closed)return;
      resetWall(j);
      // An HTTP failure after dispatch may already have committed. Even a
      // pre-dispatch cancellation could coincide with an independent archive
      // operation. Re-read once with a fresh bounded signal; never assert
      // stale counts as current just because the engine aborted.
      let otherAdvance=false;
      try{
        const observed=await j.read(j.scope,{signal:AbortSignal.timeout(10_000)});
        otherAdvance=!j.commitDispatched&&!sameCareerCheckpoint(before,observed);
        recordProgress(j,observed);
      }catch{j.progressCurrent=false;}
      if(j.request){
        finalState(j);
        if(!j.progressCurrent||otherAdvance){j.status=j.status==='stopped'?'stopped':'partial';j.reason+=!j.progressCurrent?' The current archive checkpoint could not be reconfirmed; the counts shown are the last verified snapshot. Check current durable engine progress.':' Another operation advanced the archive; start a fresh explicit sample to use its current checkpoint.';}
      }else{
        j.status='partial';j.partialPhase='interrupted';j.reason=j.progressCurrent?'The next bounded page could not finish; committed archive evidence remains. Explicitly start a new sample from the current saved checkpoint.':'The archive checkpoint changed or cannot be confirmed; no new page will start. The counts shown are the last verified snapshot. Inspect the current durable progress before starting again.';
      }
    }finally{
      j.controller=null;j.commitDispatched=false;j.inFlightSlots=0;j.touched=now();release();running=false;schedule(pollMs);
    }
  }
  function find(token){if(typeof token!=='string'||!TOKEN.test(token))return null;clean();return jobs.get(hash(token))??null;}
  function status({careerAnalysisJobToken}){
    const j=find(careerAnalysisJobToken);if(!j)return unavailable('This temporary analysis job is unavailable or expired. Use the original archive continuation and exact filters/focus to explicitly start another bounded sample from the durable ledger.');
    const at=now();j.touched=at;const op=operation(j,at),p=compactProgress(j.progress),budget={maxPages:j.maxPages,attemptedPages:j.attemptedPages,
      maxGames:j.maxGames,gameSlotsReserved:j.gameSlotsReserved,checkpointPagesAdvancedSinceStart:j.progressCurrent&&int(j.progress.completedPages)?j.progress.completedPages-j.initialPages:null,
      deadlineAt:j.deadline,remainingSeconds:Math.max(0,Math.ceil((j.deadline-now())/1000))};
    const summary=[`Career analysis ${j.status}: ${p.measuredGames} of ${p.selectedGames} selected games with at least one stored engine observation, ${p.uniqueMeasuredDecisions} distinct measured moves. ${p.completedScannedGames??'Unknown'} games traversed; ${p.matchingGamesSeen??'unknown'} had matching decisions, ${p.sampledDecisionsInScan??'unknown'} of ${p.matchingDecisionsSeen??'unknown'} encountered decisions sampled. ${budget.attemptedPages}/${budget.maxPages} page attempts; up to ${budget.gameSlotsReserved}/${budget.maxGames} game slots reserved.`,
      op.etaSeconds!==null&&op.phase!=='complete'?'Conditional estimate: roughly '+op.etaSeconds+' seconds remaining if the observed pace holds.':op.remainingProcessingSeconds!==undefined?'Estimated '+op.remainingProcessingSeconds+' seconds of remaining processing; shared-engine wait is unknown.':null,
      j.reason,!j.progressCurrent?'Counts refer to the last verified archive checkpoint, not a current verified status.':null].filter(Boolean).join(' ');
    return {kind:'career-analysis-job',status:j.status,careerAnalysisJobToken,scope:{filters:j.scope.filters??{},positionFocus:j.progress.positionFocus??j.scope.positionFocus??null},
      progress:p,operationProgress:op,progressVerifiedAt:j.verifiedAt,progressCurrent:j.progressCurrent,budget,canResume:j.status==='paused'&&j.progressCurrent&&!exhausted(j),
      pollAfterSeconds:ACTIVE.has(j.status)?5:null,summary,
      limitation:'The control job is temporary and does not automatically restart after service restart. The archive measurements and checkpoint are separate durable records. Page traversal samples moves; it is not exhaustive analysis. A page may take a shared engine slot while running; foreground tokens are reserved by the existing gate when the configured budget permits.'};
  }
  async function start({jobToken,filters,positionFocus,maxPages=4,maxGames},ctx,{read,sample}){
    if(closed||!TOKEN.test(jobToken??'')||typeof read!=='function'||typeof sample!=='function'||typeof ctx?.acquireBackgroundEngine!=='function')return unavailable('Background career analysis is unavailable.');
    maxGames??=maxPages*LIMIT.pageGames;
    if(!int(maxPages,1)||maxPages>LIMIT.maxPages||!int(maxGames,1)||maxGames>LIMIT.maxGames)throw TypeError('Choose at most eight pages and 32 games per bounded sample.');
    clean();const archiveKey=hash(jobToken);
    if(held(archiveKey)||starting.has(archiveKey)||manual.has(archiveKey))return unavailable('This archive already has an active, paused or manual engine analysis. Use the existing analysis job or stop it before starting another scope.');
    if(jobs.size+starting.size>=MAX_TRACKED){
      const old=[...jobs].filter(([,j])=>!HELD.has(j.status)&&!j.controller).sort((a,b)=>a[1].touched-b[1].touched)[0];if(old)jobs.delete(old[0]);
    }
    if(jobs.size+starting.size>=MAX_TRACKED)return unavailable('The bounded career analysis queue is full. Stop an unused job or wait for another to finish.');
    starting.add(archiveKey);
    const scope=structuredClone({jobToken,filters,positionFocus});
    try{
      const progress=await read(scope,ctx);ctx.signal?.throwIfAborted();
      if(closed)return unavailable('The career analysis controller closed before starting.');
      if(!validProgress(progress))return unavailable('Cannot verify the durable archive checkpoint with this history helper.');
      if(!progress.ready)return {...unavailable('Complete the selected archive synchronization before starting background engine analysis. '+progress.summary),progress:compactProgress(progress),progressCurrent:true,operationProgress:{...blankOperation('interrupted'),completedUnits:traversalUnits(progress),totalUnits:progress.selectedGames,etaBasis:'Archive synchronization is incomplete; no analysis started.'}};
      if(progress.finishedPageScan)return {kind:'career-analysis-job',status:'complete',progress:compactProgress(progress),progressCurrent:true,operationProgress:{...blankOperation('complete'),completedUnits:traversalUnits(progress),totalUnits:progress.selectedGames,etaSeconds:0,etaBasis:'Verified selected traversal already complete.'},summary:progress.summary,limitation:progress.limitation};
      const careerAnalysisJobToken=randomBytes(32).toString('base64url'),at=now();
      jobs.set(hash(careerAnalysisJobToken),{archiveKey,scope,read,sample,acquire:ctx.acquireBackgroundEngine,runtime:{enginePath:ctx.enginePath},progress,verifiedAt:at,progressCurrent:true,
        startedAt:at,lastProgressMs:null,timedGames:0,activePageMs:0,inFlightSlots:0,partialPhase:null,
        wallIntervals:0,wallMs:0,wallGames:0,wallMaxMs:0,previousCommitAt:null,
        initialPages:progress.completedPages,maxPages,maxGames,attemptedPages:0,gameSlotsReserved:0,deadline:at+LIMIT.runtimeMs,lastRun:-Infinity,touched:at,status:'queued',reason:null,request:null,controller:null,commitDispatched:false});
      schedule();return status({careerAnalysisJobToken});
    }finally{starting.delete(archiveKey);}
  }
  function control({careerAnalysisJobToken,action}){
    const j=find(careerAnalysisJobToken);if(!j)return unavailable('Temporary analysis job unavailable. Start another explicit sample with the archive continuation when ready.');
    if(action==='resume'&&j.status==='paused'&&j.progressCurrent&&!exhausted(j)){j.status='queued';j.reason=null;schedule();}
    else if(action==='pause'&&['queued','waiting-engine','running'].includes(j.status)){
      resetWall(j);
      if(j.controller){j.request='pause';j.status='pausing';j.reason=j.commitDispatched?'Pause requested; a dispatched atomic page commit is settling.':'Pause requested; aborting uncommitted page work.';if(!j.commitDispatched)j.controller.abort();}
      else{j.status='paused';j.reason='Paused before the next page. Previously committed archive measurements remain.';}
    }else if(action==='stop'&&HELD.has(j.status)){
      resetWall(j);
      if(j.controller){j.request='stop';j.status='stopping';j.reason=j.commitDispatched?'Stop requested; the dispatched atomic page commit is settling.':'Stop requested; aborting uncommitted page work.';if(!j.commitDispatched)j.controller.abort();}
      else{j.status='stopped';j.request=null;j.reason='Stopped. Committed archive measurements and durable continuation remain.';}
    }
    return status({careerAnalysisJobToken});
  }
  // Manual durable page traversal and autonomous work share the same archive
  // reservation, regardless of query aliases. The helper still verifies the
  // generation+cursor transaction for independent service processes.
  function acquireManual(jobToken){
    // Expiry must release reservations even if the assistant stopped polling.
    clean();
    const k=hash(jobToken);
    if(closed||held(k)||starting.has(k)||manual.has(k))return null;
    manual.add(k);return ()=>manual.delete(k);
  }
  function close(){closed=true;if(timer)clearTimeout(timer);timer=null;for(const j of jobs.values())if(!j.commitDispatched)j.controller?.abort();jobs.clear();}
  return {start,status,control,acquireManual,close};
}
