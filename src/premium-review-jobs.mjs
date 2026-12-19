import {attachReviewPresentation,reviewPresentationOf} from './review-presentation.mjs';
/** Bounded in-memory background game review over the existing shared engine
 * admission gate. No extra engine process, no storage of game archives. The
 * authenticated page continuation remains the restart/recovery mechanism.
 */
import {createHash,randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
const TOKEN=/^[A-Za-z0-9_-]{43}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
export const REVIEW_DISPLAY_RECEIPT=/^ocrr1\.[A-Za-z0-9_-]{43}$/;
const displayHash=x=>createHash('sha256').update('openchess-review-display-v1\0').update(x).digest('hex');
const TERMINAL=new Set(['complete','partial','failed','cancelled']);
const MAX_JOBS=3, MAX_DETAILS=1_500_000, MAX_RUNTIME=60*60_000, IDLE_TTL=20*60_000;
const DEFAULT_PAGE_SIZE=4,MAX_PAGE_SIZE=8,MIN_PAGE_ATTEMPTS=3;
const PAGE_WATCHDOG_MS=11_000,PACE_WINDOW=8,MIN_PACE_SAMPLES=3;
const RUNNABLE=new Set(['queued','waiting-engine']);
const PERMANENT_REVIEW_ERRORS=new Set(['invalid_review_continuation','review_profile_changed','invalid_engine_evidence',
  'invalid_pgn','unfinished_game','not_permitted','invalid_review_options','review_cursor_mismatch','review_state_limit','different_game']);
const permanentPageError=()=>Object.assign(Error('Invalid verified review page'),{code:'invalid_engine_evidence'});
const failed=(message)=>({kind:'premium-review-job',status:'unavailable',summary:message});
export function createPremiumReviewJobs({reviewer,now=Date.now,monotonicNow=()=>performance.now(),pollMs=3000}={}){
  if(typeof reviewer?.reviewPage!=='function'||typeof reviewer?.exportGame!=='function')throw TypeError('A trusted review service is required');
  const jobs=new Map(),replayGrants=new Map();let timer=null,running=false,closed=false;
  const iso=at=>at===null?null:new Date(at).toISOString();
  const seconds=ms=>Math.round(Math.max(0,ms))/1000;
  const estimateSeconds=ms=>Math.ceil(Math.max(0,ms)/1000);
  const observedRate=rows=>rows.length?Math.round(rows.reduce((sum,r)=>sum+r.units,0)*1e6/rows.reduce((sum,r)=>sum+r.ms,0))/1000:null;
  function transition(j,status){
    if(j.status!==status){j.status=status;j.statusSince=now();}
  }
  const boundedPush=(rows,row)=>{rows.push(row);if(rows.length>PACE_WINDOW)rows.shift();};
  function resetWallPace(j){j.wallAnchor=null;j.wallSamples=[];}
  function recordCommittedProgress(j,next,delta,at){
    if(delta<1)return; // Returning an already completed continuation is not new work.
    const elapsed=at-j.activePage.startedMono;
    const sample={units:delta,ms:elapsed,pageSize:j.activePage.pageSize,full:delta===j.activePage.pageSize&&!next.stopReason};
    if(elapsed>0&&Number.isFinite(elapsed))boundedPush(j.processingSamples,sample);
    if(sample.full){
      const anchor=j.wallAnchor;
      if(anchor?.pageSize===sample.pageSize&&at>anchor.at){
        boundedPush(j.wallSamples,{units:delta,ms:at-anchor.at,pageSize:sample.pageSize});
      }
      j.wallAnchor={at,pageSize:sample.pageSize};
    }else resetWallPace(j);
    j.lastProgressMono=at;j.lastProgressAt=now();j.admissionRefusedSinceProgress=false;
  }
  function observedPageCosts(samples){
    if(samples.length<MIN_PACE_SAMPLES)return null;
    const times=samples.map(x=>x.ms);
    return {mean:times.reduce((sum,x)=>sum+x,0)/times.length,low:Math.min(...times),high:Math.max(...times)};
  }
  function clean(){
    const at=now();
    for(const [key,j] of jobs){
      if(TERMINAL.has(j.status)&&at-j.touched>IDLE_TTL||j.status==='paused'&&j.pausedAt!==null&&at-j.pausedAt>=IDLE_TTL){j.controller?.abort();jobs.delete(key);}
      else if(!TERMINAL.has(j.status)&&j.status!=='paused'&&at-j.created>MAX_RUNTIME){
        j.controller?.abort();transition(j,'paused');j.autoPaused=true;j.pausedAt=at;resetWallPace(j);j.reason='The bounded background session ended. Resume the saved review if you want to continue.';j.touched=at;
      }
    }
  }
  function schedule(delay=0){
    if(closed||timer||running||![...jobs.values()].some(j=>['queued','waiting-engine'].includes(j.status)))return;
    timer=setTimeout(()=>{timer=null;void step();},delay);timer.unref?.();
  }
  const committed=j=>j.last?.reviewCoverage?.reviewedPlies??j.initialReviewedPlies;
  function verifyNextPage(j,next){
    const c=next?.reviewCoverage,before=committed(j),rows=next?.moveEvidence;
    if(next?.kind!=='premium-game-review-page'||!c||typeof next.continuation!=='string'||!next.continuation||
      c.totalPlies!==j.totalPlies||!Number.isSafeInteger(c.reviewedPlies)||c.reviewedPlies<1||
      c.reviewedPlies>j.totalPlies||!Number.isSafeInteger(c.reviewedFromPly)||c.reviewedFromPly<1||
      !Number.isSafeInteger(c.reviewedThroughPly)||c.reviewedThroughPly>j.totalPlies||
      c.reviewedThroughPly-c.reviewedFromPly+1!==c.reviewedPlies||!Array.isArray(rows))throw permanentPageError();
    const delta=c.reviewedPlies-before,through=c.reviewedThroughPly;
    const done=through===j.totalPlies,complete=c.reviewedFromPly===1&&done;
    if((before===0&&c.reviewedFromPly!==1)||(Number.isSafeInteger(j.runtime.nodes)&&c.nodesPerSearch!==j.runtime.nodes)||
      (j.last&&(c.nodesPerSearch!==j.last.reviewCoverage.nodesPerSearch||c.specialVerification!==j.last.reviewCoverage.specialVerification||next.gameFingerprint!==j.last.gameFingerprint))||
      delta<0||delta>j.currentPageSize||rows.length!==delta||(!delta&&!done)||
      next.nextPly!==(done?null:through+1)||next.complete!==complete||c.complete!==complete||
      (j.last&&j.last.reviewCoverage.reviewedFromPly!==c.reviewedFromPly)||
      (j.last&&through!==j.last.reviewCoverage.reviewedThroughPly+delta)||
      rows.some((r,i)=>r?.ply!==through-delta+1+i))throw permanentPageError();
  }
  function stageDetails(j,next){
    // Prepare this bounded detail cache before mutating the checkpoint. A
    // failed validation/serialization can never leave an advanced token but
    // an uncommitted result, or vice versa.
    const details=new Map(j.details);let bytes=j.bytes;
    const explanations=new Map((next.criticalMoments??[]).filter(m=>m.explanationEvidence).map(m=>[m.ply,m.explanationEvidence]));
    for(const row of next.moveEvidence){
      const explanation=row.explanationEvidence??explanations.get(row.ply);
      const {explanationAt,...base}=row;
      const detail=explanation?{...base,explanationEvidence:explanation}:row;
      const length=Buffer.byteLength(JSON.stringify(detail));
      if(length>MAX_DETAILS)continue;
      if(details.has(row.ply))throw permanentPageError();
      details.set(row.ply,{row:detail,bytes:length});bytes+=length;
      while(bytes>MAX_DETAILS){const key=details.keys().next().value;bytes-=details.get(key).bytes;details.delete(key);}
    }
    return {details,bytes};
  }
  function recoverPage(j,error){
    resetWallPace(j);j.consecutiveFailures++;j.totalPageFailures++;
    if(PERMANENT_REVIEW_ERRORS.has(error?.code)){
      j.resumeAllowed=false;transition(j,'failed');j.reason='The review checkpoint or returned page was invalid or incompatible. No new moves were committed. Start a fresh review or resume a valid compatible continuation.';
      return;
    }
    if(j.currentPageSize>1){
      const from=j.currentPageSize,to=Math.max(1,Math.floor(from/2));
      j.currentPageSize=to;j.pageSizeReductions++;j.minimumPageFailures=0;
      j.lastReduction={fromPageSize:from,toPageSize:to,checkpointReviewedPlies:committed(j)};
      transition(j,'waiting-engine');j.reason=`A review page did not finish. Reducing from ${from} to ${to} half-moves and retrying the same verified checkpoint; engine search settings are unchanged.`;
    }else{
      j.minimumPageFailures++;
      if(j.minimumPageFailures>=MIN_PAGE_ATTEMPTS){
        transition(j,'failed');j.reason=`The engine did not finish the next one-move page after ${MIN_PAGE_ATTEMPTS} attempts. ${j.continuation?'The last verified checkpoint is unchanged.':'No page has been committed; the original input is retained.'} Resume only when ready to retry.`;
      }else{
        transition(j,'waiting-engine');j.reason=`A one-move page did not finish (${j.minimumPageFailures} of ${MIN_PAGE_ATTEMPTS} attempts). Retrying the same verified checkpoint.`;
      }
    }
  }
  async function step(){
    if(closed||running)return;clean();
    const j=[...jobs.values()].filter(x=>['queued','waiting-engine'].includes(x.status)).sort((a,b)=>a.lastRun-b.lastRun)[0];
    if(!j)return;
    let release;
    try{release=j.acquire();}catch{
      resetWallPace(j);transition(j,'failed');j.admissionInterrupted=true;j.finishedMono=monotonicNow();j.reason='Shared engine admission is unavailable. Resume when ready; no new page started.';schedule(pollMs);return;
    }
    if(!release){j.admissionRefusedSinceProgress=true;transition(j,'waiting-engine');j.reason='Waiting for the shared engine quota; interactive work has priority.';schedule(pollMs);return;}
    running=true;transition(j,'running');j.lastRun=now();j.reason=null;
    j.activePage={startedMono:monotonicNow(),startedAt:now(),pageSize:j.currentPageSize};
    const controller=new AbortController();j.controller=controller;
    try{
      const input=j.continuation?{continuation:j.continuation,permitted:true,pageSize:j.currentPageSize}:{pgn:j.pgn,permitted:true,pageSize:j.currentPageSize,verifySpecialMoves:j.verifySpecialMoves,presentation:j.presentation};
      const next=await reviewer.reviewPage(input,{...j.runtime,backgroundPage:true,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(PAGE_WATCHDOG_MS)])});
      if(closed||j.status!=='running'||controller.signal.aborted)return;
      verifyNextPage(j,next);
      const staged=stageDetails(j,next);
      // Commit one verified page as a unit; only then reset this checkpoint's
      // failure budget. Never retry an already committed page.
      const delta=next.reviewCoverage.reviewedPlies-committed(j),at=monotonicNow();
      j.continuation=next.continuation;j.pgn=null;j.last=next;j.details=staged.details;j.bytes=staged.bytes;
      recordCommittedProgress(j,next,delta,at);
      j.consecutiveFailures=0;j.minimumPageFailures=0;j.touched=now();
      if(next.complete){transition(j,'complete');j.reason='Full contiguous review finished.';}
      else if(next.nextPly===null){transition(j,'partial');j.reason='End reached after a partial starting cursor; earlier moves are unreviewed.';}
      else transition(j,'queued');
    }catch(e){
      if(!closed&&j.status==='running'&&!controller.signal.aborted){recoverPage(j,e);j.touched=now();}
    }finally{
      const at=monotonicNow();j.activeMs+=Math.max(0,at-j.activePage.startedMono);j.activePage=null;
      if(TERMINAL.has(j.status))j.finishedMono=at;
      j.controller=null;release();running=false;schedule(pollMs);
    }
  }
  function get(token){
    if(typeof token!=='string'||!TOKEN.test(token))return null;
    clean();return jobs.get(hash(token))??null;
  }
  /** Server-observed telemetry only. Rates measure verified committed half-moves.
   * Processing samples exclude polling, queue delays and failed/aborted pages;
   * wall samples are consecutive successful full-page commit intervals including
   * actual scheduler/admission waits. Estimates are conditional, empirical, and
   * reset on interruption/page-size change: never a promise of future quota. */
  function progress(j,coverage){
    const at=j.finishedMono??monotonicNow(),activeMs=j.activePage?Math.max(0,at-j.activePage.startedMono):0;
    const since=j.lastProgressMono===null?null:Math.max(0,at-j.lastProgressMono);
    const phase=j.status==='running'?(activeMs>=PAGE_WATCHDOG_MS?'stalled':'active'):
      j.status==='paused'?(j.autoPaused?'interrupted':'paused'):
      j.status==='partial'||j.admissionInterrupted&&j.status==='failed'?'interrupted':
      j.status==='failed'&&j.resumeAllowed&&j.minimumPageFailures>=MIN_PAGE_ATTEMPTS?'stalled':j.status;
    const cancelled=phase==='cancelled',remainingUnits=cancelled?null:
      j.last?Math.max(0,j.totalPlies-j.last.reviewCoverage.reviewedThroughPly):
      !j.startedFromContinuation?j.totalPlies:j.initialReviewedPlies===j.totalPlies?0:null;
    // A sealed continuation may start after ply one. Its annotated count
    // alone cannot locate the cursor, and a completed tail is not a full game.
    const unreviewedPrefixUnits=cancelled?null:j.last?j.last.reviewCoverage.reviewedFromPly-1:
      !j.startedFromContinuation||j.initialReviewedPlies===j.totalPlies?0:null;
    const fullCoveragePossible=unreviewedPrefixUnits===null?null:unreviewedPrefixUnits===0;
    const samples=cancelled?[]:j.processingSamples.filter(x=>x.pageSize===j.currentPageSize);
    const wall=cancelled?[]:j.wallSamples.filter(x=>x.pageSize===j.currentPageSize);
    const measured=samples.filter(x=>x.full),processingCosts=observedPageCosts(measured),wallCosts=observedPageCosts(wall);
    const ongoing=['active','queued','waiting-engine'].includes(phase);
    const pages=Number.isSafeInteger(remainingUnits)?Math.ceil(remainingUnits/j.currentPageSize):null;
    const hasCompetitor=(running&&j.status!=='running')||[...jobs.values()].some(x=>x!==j&&(RUNNABLE.has(x.status)||x.status==='running'||Boolean(x.activePage)));
    const queueContended=j.status==='waiting-engine'||j.admissionRefusedSinceProgress||hasCompetitor;
    let etaSeconds=null,etaRangeSeconds=null,etaBasis='insufficient-comparable-commits',
      remainingProcessingSeconds=null,remainingProcessingRangeSeconds=null,processingBasis='insufficient-comparable-pages';
    if(phase==='complete'){
      etaSeconds=0;etaRangeSeconds=[0,0];etaBasis='complete';
      remainingProcessingSeconds=0;remainingProcessingRangeSeconds=[0,0];processingBasis='complete';
    }else if(!ongoing){etaBasis=processingBasis='operation-not-running';}
    else if(pages===null){etaBasis=processingBasis='remaining-cursor-not-yet-verified';}
    else if(pages===0){etaBasis=processingBasis='awaiting-completion-verification';}
    else{
      // A shorter final page is charged an observed full-page cost, rather
      // than assuming setup overhead scales linearly to fewer half-moves.
      if(processingCosts){
        remainingProcessingSeconds=estimateSeconds(pages*processingCosts.mean);
        remainingProcessingRangeSeconds=[estimateSeconds(pages*processingCosts.low),estimateSeconds(pages*processingCosts.high)];
        processingBasis='observed-full-page-costs-for-uncommitted-tail; excludes queue, retries and credit for in-flight work';
      }
      if(fullCoveragePossible!==true)etaBasis='earlier-plies-unreviewed; only-tail-processing-estimate';
      else if(queueContended)etaBasis='shared-engine-wait-unknown';
      else if(j.consecutiveFailures>0)etaBasis='recovering-no-stable-wall-pace';
      else if(wallCosts&&since!==null){
        // Current admission has succeeded, or this is normal scheduling
        // between this job's own pages with no other eligible review. Future
        // interactive calls and other workload can still change the pace.
        if(wallCosts.high/wallCosts.low>3)etaBasis='recent-wall-pace-varies';
        else if(since>=wallCosts.high)etaBasis='current-interval-exceeds-observed-pace';
        else if(pages*wallCosts.mean>since){
          etaSeconds=estimateSeconds(pages*wallCosts.mean-since);
          etaRangeSeconds=[estimateSeconds(pages*wallCosts.low-since),estimateSeconds(pages*wallCosts.high-since)];
          etaBasis='recent-commit-to-commit-pace-if-it-holds; empirical range, not guaranteed';
        }
      }
    }
    return {phase,completedUnits:coverage.reviewedPlies,totalUnits:coverage.totalPlies,unit:'half-moves',
      remainingUnits,unreviewedPrefixUnits,fullCoveragePossible,observedRatePerSecond:observedRate(samples),observedWallRatePerSecond:observedRate(wall),
      measuredPageCount:samples.length,comparablePageCount:measured.length,measuredWallIntervalCount:wall.length,
      etaSeconds,etaRangeSeconds,etaBasis,remainingProcessingSeconds,remainingProcessingRangeSeconds,processingBasis,
      startedAt:iso(j.startedAt),statusSince:iso(j.statusSince),activePageStartedAt:cancelled?null:iso(j.activePage?.startedAt??null),
      lastProgressAt:cancelled?null:iso(j.lastProgressAt),secondsSinceProgress:cancelled||since===null?null:seconds(since),
      elapsedSeconds:seconds(at-j.startedMono),activeSeconds:seconds(j.activeMs+activeMs),queueContended:ongoing&&queueContended,retrying:!cancelled&&j.consecutiveFailures>0};
  }
  function progressText(p){
    if(p.phase==='complete')return `Completed in ${p.elapsedSeconds<1?p.elapsedSeconds.toFixed(3):Math.round(p.elapsedSeconds)} seconds of elapsed job time.`;
    if(p.phase==='stalled')return 'The page watchdog or bounded retry budget was reached. The last verified checkpoint is unchanged; no additional progress is confirmed.';
    if(!['active','queued','waiting-engine'].includes(p.phase))return null;
    if(p.etaSeconds!==null)return `At the recent measured pace, about ${p.etaSeconds} seconds remaining (observed range ${p.etaRangeSeconds.join('–')} seconds). Future shared-engine waits may change this estimate.`;
    const partial=p.fullCoveragePossible===false?`This review continues a later cursor; ${p.unreviewedPrefixUnits} earlier half-moves remain unreviewed. `:'';
    if(p.remainingProcessingSeconds!==null)return `${partial}Recent comparable pages imply about ${p.remainingProcessingSeconds} seconds of processing for the remaining tail (observed range ${p.remainingProcessingRangeSeconds.join('–')} seconds, counting a shorter final page as a full page). This excludes queue delays, retries and credit for in-flight work; actual completion time is uncertain.`;
    if(partial)return partial+'No reliable remaining-tail duration estimate yet.';
    if(p.phase==='waiting-engine')return 'Completion time is unknown while waiting for shared engine admission; the verified checkpoint is unchanged.';
    return 'No reliable completion estimate yet; more comparable verified pages are needed.';
  }
  function status({reviewJobToken}){
    const j=get(reviewJobToken);if(!j)return failed('This review job is unavailable or expired. Resume from the last valid continuation if one was saved.');
    j.touched=now();
    const coverage=j.last?.reviewCoverage??{reviewedPlies:j.status==='cancelled'?0:j.initialReviewedPlies,totalPlies:j.totalPlies,complete:false};
    const pausedExpiresAt=j.status==='paused'?new Date(j.pausedAt+IDLE_TTL).toISOString():null;
    const operationProgress=progress(j,coverage);
    const summary=[`Review ${j.status}: ${coverage.reviewedPlies} of ${coverage.totalPlies} half-moves reviewed. Current page size: ${j.currentPageSize} half-moves.`,j.reason,
      progressText(operationProgress),pausedExpiresAt?`Paused job expires at ${pausedExpiresAt}.`:null].filter(Boolean).join(' ');
    const last=j.last?(({continuation,resources,...rest})=>attachReviewPresentation({...rest,moveEvidence:(rest.moveEvidence??[]).slice(0,2)},reviewPresentationOf(j.last)))(j.last):null;
    return {kind:'premium-review-job',status:j.status,reviewJobToken,reviewCoverage:coverage,operationProgress,
      reason:j.reason??null,requestedPageSize:j.requestedPageSize,currentPageSize:j.currentPageSize,
      recovery:{pageSizeReductions:j.pageSizeReductions,totalPageFailures:j.totalPageFailures,consecutiveFailures:j.consecutiveFailures,
        minimumPageFailures:j.minimumPageFailures,minimumPageAttemptLimit:MIN_PAGE_ATTEMPTS,lastReduction:j.lastReduction?{...j.lastReduction}:null},
      canResume:j.resumeAllowed&&['paused','failed'].includes(j.status),
      ...(pausedExpiresAt?{pausedExpiresAt}:{}),
      pollAfterSeconds:['queued','running','waiting-engine'].includes(j.status)?5:null,summary,
      ...(j.continuation?{continuation:j.continuation}:{}),...(last?{review:last}:{}),retainedMoveDetails:j.details.size};
  }
  function start({pgn,continuation,presentation,verifySpecialMoves=true,pageSize=DEFAULT_PAGE_SIZE,permitted},runtime,acquire){
    if(closed||permitted!==true||typeof acquire!=='function'||Boolean(pgn)===Boolean(continuation))return failed('Choose exactly one completed game or review continuation.');
    if(!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>MAX_PAGE_SIZE||typeof verifySpecialMoves!=='boolean')return failed('Choose a page size of one to eight half-moves and a valid review setting.');
    clean();
    // Keep total memory bounded, but completed/failed results must not
    // monopolize slots. Preserve paused work; its owner can cancel or resume.
    if(jobs.size>=MAX_JOBS){
      const old=[...jobs].filter(([,j])=>TERMINAL.has(j.status)).sort((a,b)=>a[1].touched-b[1].touched)[0];
      if(old)jobs.delete(old[0]);
    }
    if(jobs.size>=MAX_JOBS)return failed('Review queue is full of active or paused jobs. Cancel an unused review or wait for expiry.');
    // Verify/canonicalize the legal game before allocating engine work. In
    // particular, an arbitrary played-game FEN is not a completed PGN.
    const checked=reviewer.exportGame({pgn,continuation,presentation,permitted:true});
    const initialReviewedPlies=checked.annotatedPlies??0;
    if(!Number.isSafeInteger(checked.totalPlies)||checked.totalPlies<1||!Number.isSafeInteger(initialReviewedPlies)||initialReviewedPlies<0||initialReviewedPlies>checked.totalPlies)throw permanentPageError();
    const reviewJobToken=randomBytes(32).toString('base64url');
    const startedAt=now(),startedMono=monotonicNow();
    jobs.set(hash(reviewJobToken),{pgn:continuation?null:checked.pgn,continuation,presentation:reviewPresentationOf(checked),verifySpecialMoves,requestedPageSize:pageSize,currentPageSize:pageSize,totalPlies:checked.totalPlies,initialReviewedPlies,
      runtime:Object.freeze({...runtime}),acquire,created:startedAt,touched:startedAt,lastRun:-Infinity,status:'queued',last:null,details:new Map(),bytes:0,
      consecutiveFailures:0,minimumPageFailures:0,pageSizeReductions:0,totalPageFailures:0,lastReduction:null,resumeAllowed:true,pausedAt:null,controller:null,
      startedFromContinuation:Boolean(continuation),startedAt,startedMono,statusSince:startedAt,finishedMono:null,
      activePage:null,activeMs:0,processingSamples:[],wallSamples:[],wallAnchor:null,lastProgressAt:null,lastProgressMono:null,autoPaused:false,admissionInterrupted:false,admissionRefusedSinceProgress:false});
    schedule();return status({reviewJobToken});
  }
  function control({reviewJobToken,action}){
    const j=get(reviewJobToken);if(!j)return failed('Review unavailable or expired.');
    if(action==='pause'&&['queued','running','waiting-engine'].includes(j.status)){transition(j,'paused');j.autoPaused=false;j.pausedAt=now();resetWallPace(j);j.reason=j.continuation?'Paused by request; the last verified checkpoint is retained until the paused job expires.':'Paused before the first verified checkpoint; the original input is retained only until the paused job expires.';j.controller?.abort();}
    else if(action==='resume'&&j.resumeAllowed&&['paused','failed'].includes(j.status)){transition(j,'queued');j.pausedAt=null;j.reason=null;j.consecutiveFailures=0;j.minimumPageFailures=0;j.created=now();j.finishedMono=null;j.autoPaused=false;j.admissionInterrupted=false;j.admissionRefusedSinceProgress=false;resetWallPace(j);schedule();}
    else if(action==='cancel'){
      transition(j,'cancelled');j.reason='Cancelled. Temporary move evidence and input removed.';j.controller?.abort();j.details.clear();j.bytes=0;j.last=null;j.continuation=null;j.pgn=null;j.presentation=null;resetWallPace(j);j.processingSamples=[];j.finishedMono=monotonicNow();
      jobs.delete(hash(reviewJobToken));
      const coverage={reviewedPlies:0,totalPlies:j.totalPlies,complete:false};
      return {kind:'premium-review-job',status:'cancelled',summary:j.reason,reason:j.reason,requestedPageSize:j.requestedPageSize,currentPageSize:j.currentPageSize,reviewCoverage:coverage,operationProgress:progress(j,coverage),pollAfterSeconds:null};
    }
    return status({reviewJobToken});
  }
  function detail({reviewJobToken,ply}){
    const j=get(reviewJobToken);if(!j)return {kind:'premium-review-detail',available:false,ply,summary:'Review unavailable or expired.'};
    const entry=j.details.get(ply);
    if(!entry)return {kind:'premium-review-detail',available:false,ply,summary:'This move has not been reviewed or its detailed receipt is no longer retained. Use an exact legal position export for a fresh analysis.'};
    j.touched=now();return {kind:'premium-review-detail',available:true,ply,move:entry.row,summary:`Verified review evidence for ply ${ply}.`};
  }
  const replayUnavailable=()=>({kind:'completed-review-replay-unavailable',
    summary:'This replay is unavailable. Check the existing review and request a fresh display page. No engine search was started.'});
  function pruneReplays(){
    clean();
    for(const [key,grant] of replayGrants)if(grant.expires<=now()||!jobs.has(grant.jobKey))replayGrants.delete(key);
  }
  function prepareCompletedReplay({reviewJobToken,continuation,fromPly,pageSize,permitted}){
    pruneReplays();
    const job=get(reviewJobToken);
    if(permitted!==true||job?.status!=='complete'||job.last?.reviewCoverage?.complete!==true||
      typeof continuation!=='string'||continuation!==job.continuation||typeof reviewer.completedReplay!=='function')return replayUnavailable();
    try{
      const expires=Math.min(now()+120_000,Date.parse(job.last.reviewCoverage.continuationExpiresAt));
      if(!Number.isFinite(expires)||expires<=now())return replayUnavailable();
      const data=reviewer.completedReplay({continuation,fromPly,pageSize,permitted});
      const replayDisplayReceipt='ocrr1.'+randomBytes(32).toString('base64url');
      if(replayGrants.size>=24)replayGrants.delete(replayGrants.keys().next().value);
      replayGrants.set(displayHash(replayDisplayReceipt),{jobKey:hash(reviewJobToken),data,expires});
      return {kind:'completed-review-replay-receipt',replayDisplayReceipt,fromPly:data.fromPly,throughPly:data.throughPly,nextPly:data.nextPly,
        summary:'This page is ready. Use its short-lived, single-use display receipt to open the replay.'};
    }catch{return replayUnavailable();}
  }
  function displayCompletedReplay({replayDisplayReceipt,permitted}){
    if(permitted!==true||typeof replayDisplayReceipt!=='string'||!REVIEW_DISPLAY_RECEIPT.test(replayDisplayReceipt))return replayUnavailable();
    pruneReplays();
    const key=displayHash(replayDisplayReceipt),grant=replayGrants.get(key);
    replayGrants.delete(key);
    return grant?.data??replayUnavailable();
  }
  const sweep=setInterval(pruneReplays,30_000);sweep.unref?.();
  return {start,status,control,detail,prepareCompletedReplay,displayCompletedReplay,close(){closed=true;clearInterval(sweep);if(timer)clearTimeout(timer);for(const j of jobs.values())j.controller?.abort();jobs.clear();replayGrants.clear();}};
}
