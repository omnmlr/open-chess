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
const unavailable=(summary)=>({kind:'career-analysis-job',status:'unavailable',summary});
const different=()=>Object.assign(Error('Archive revision or checkpoint changed'),{code:'archive-checkpoint-changed'});
const progressFields=['ready','selectedGames','completedPages','completedScannedGames','matchingGamesSeen','matchingDecisionsSeen','sampledDecisionsInScan','measuredGames','uniqueMeasuredDecisions','finishedPageScan'];
function compactProgress(p){return Object.fromEntries(progressFields.map(k=>[k,p[k]??null]));}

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
    j.progress=p;j.verifiedAt=now();j.progressCurrent=p.ready;
  }
  async function step(){
    if(closed||running)return;clean();
    const j=[...jobs.values()].filter(x=>RUNNABLE.has(x.status)).sort((a,b)=>a.lastRun-b.lastRun)[0];if(!j)return;
    if(exhausted(j)){j.status='partial';j.reason='Bounded analysis allowance ended; committed measurements remain.';j.touched=now();schedule();return;}
    // The gate already protects interactive requests and reserves a foreground
    // token when the deployment limits allow one; do not create another pool.
    let release;
    try{release=j.acquire();}catch{j.status='partial';j.reason='Shared engine admission unavailable; resume from the durable checkpoint with a new request.';j.touched=now();schedule();return;}
    if(!release){j.status='waiting-engine';j.reason='Waiting for shared engine admission. No new page started; interactive requests use the same gate.';schedule(pollMs);return;}
    running=true;j.status='running';j.lastRun=now();j.reason=null;
    const controller=new AbortController();j.controller=controller;j.commitDispatched=false;
    const allowance=remaining(j),before=j.progress;
    j.attemptedPages++;j.gameSlotsReserved+=allowance;
    // Reserve attempted work even on interruption. The durable scanned counts
    // below count only the helper's actually committed page checkpoints.
    try{
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(Math.max(1,Math.min(20_000,j.deadline-now())))]);
      const result=await j.sample(j.scope,{...j.runtime,signal},{limit:allowance,expectedProgress:before,
        beforeCommit:()=>{signal.throwIfAborted();j.commitDispatched=true;}});
      if(closed)return;
      recordProgress(j,result?.progress);
      // A failed or truncated engine page may contain authentic committed
      // partial measurements but did not move the cursor. Don't retry forever.
      if(!j.request&&!j.progress.finishedPageScan&&j.progress.completedPages!==before.completedPages+1){
        j.status='partial';j.reason='The next page did not advance its durable checkpoint. Any verified measurements returned by the helper are retained; explicitly start a new bounded sample to retry.';
      }else finalState(j);
    }catch(error){
      if(closed)return;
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
        j.status='partial';j.reason=j.progressCurrent?'The next bounded page could not finish; committed archive evidence remains. Explicitly start a new sample from the current saved checkpoint.':'The archive checkpoint changed or cannot be confirmed; no new page will start. The counts shown are the last verified snapshot. Inspect the current durable progress before starting again.';
      }
    }finally{
      j.controller=null;j.commitDispatched=false;j.touched=now();release();running=false;schedule(pollMs);
    }
  }
  function find(token){if(typeof token!=='string'||!TOKEN.test(token))return null;clean();return jobs.get(hash(token))??null;}
  function status({careerAnalysisJobToken}){
    const j=find(careerAnalysisJobToken);if(!j)return unavailable('This temporary analysis job is unavailable or expired. Use the original archive continuation and exact filters/focus to explicitly start another bounded sample from the durable ledger.');
    j.touched=now();const p=compactProgress(j.progress),budget={maxPages:j.maxPages,attemptedPages:j.attemptedPages,
      maxGames:j.maxGames,gameSlotsReserved:j.gameSlotsReserved,checkpointPagesAdvancedSinceStart:j.progressCurrent&&int(j.progress.completedPages)?j.progress.completedPages-j.initialPages:null,
      deadlineAt:j.deadline,remainingSeconds:Math.max(0,Math.ceil((j.deadline-now())/1000))};
    const summary=[`Career analysis ${j.status}: ${p.measuredGames} of ${p.selectedGames} selected games with at least one stored engine observation, ${p.uniqueMeasuredDecisions} distinct measured moves. ${p.completedScannedGames??'Unknown'} games traversed; ${p.matchingGamesSeen??'unknown'} had matching decisions, ${p.sampledDecisionsInScan??'unknown'} of ${p.matchingDecisionsSeen??'unknown'} encountered decisions sampled. ${budget.attemptedPages}/${budget.maxPages} page attempts; up to ${budget.gameSlotsReserved}/${budget.maxGames} game slots reserved.`,
      j.reason,!j.progressCurrent?'Counts refer to the last verified archive checkpoint, not a current verified status.':null].filter(Boolean).join(' ');
    return {kind:'career-analysis-job',status:j.status,careerAnalysisJobToken,scope:{filters:j.scope.filters??{},positionFocus:j.progress.positionFocus??j.scope.positionFocus??null},
      progress:p,progressVerifiedAt:j.verifiedAt,progressCurrent:j.progressCurrent,budget,canResume:j.status==='paused'&&j.progressCurrent&&!exhausted(j),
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
      if(!progress.ready)return {...unavailable('Complete the selected archive synchronization before starting background engine analysis. '+progress.summary),progress:compactProgress(progress),progressCurrent:true};
      if(progress.finishedPageScan)return {kind:'career-analysis-job',status:'complete',progress:compactProgress(progress),progressCurrent:true,summary:progress.summary,limitation:progress.limitation};
      const careerAnalysisJobToken=randomBytes(32).toString('base64url'),at=now();
      jobs.set(hash(careerAnalysisJobToken),{archiveKey,scope,read,sample,acquire:ctx.acquireBackgroundEngine,runtime:{enginePath:ctx.enginePath},progress,verifiedAt:at,progressCurrent:true,
        initialPages:progress.completedPages,maxPages,maxGames,attemptedPages:0,gameSlotsReserved:0,deadline:at+LIMIT.runtimeMs,lastRun:-Infinity,touched:at,status:'queued',reason:null,request:null,controller:null,commitDispatched:false});
      schedule();return status({careerAnalysisJobToken});
    }finally{starting.delete(archiveKey);}
  }
  function control({careerAnalysisJobToken,action}){
    const j=find(careerAnalysisJobToken);if(!j)return unavailable('Temporary analysis job unavailable. Start another explicit sample with the archive continuation when ready.');
    if(action==='resume'&&j.status==='paused'&&j.progressCurrent&&!exhausted(j)){j.status='queued';j.reason=null;schedule();}
    else if(action==='pause'&&['queued','waiting-engine','running'].includes(j.status)){
      if(j.controller){j.request='pause';j.status='pausing';j.reason=j.commitDispatched?'Pause requested; a dispatched atomic page commit is settling.':'Pause requested; aborting uncommitted page work.';if(!j.commitDispatched)j.controller.abort();}
      else{j.status='paused';j.reason='Paused before the next page. Previously committed archive measurements remain.';}
    }else if(action==='stop'&&HELD.has(j.status)){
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
