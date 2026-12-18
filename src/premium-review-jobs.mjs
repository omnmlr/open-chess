import {attachReviewPresentation,reviewPresentationOf} from './review-presentation.mjs';
/** Bounded in-memory background game review over the existing shared engine
 * admission gate. No extra engine process, no storage of game archives. The
 * authenticated page continuation remains the restart/recovery mechanism.
 */
import {createHash,randomBytes} from 'node:crypto';
const TOKEN=/^[A-Za-z0-9_-]{43}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
const TERMINAL=new Set(['complete','partial','failed','cancelled']);
const MAX_JOBS=3, MAX_DETAILS=1_500_000, MAX_RUNTIME=60*60_000, IDLE_TTL=20*60_000;
const DEFAULT_PAGE_SIZE=4,MAX_PAGE_SIZE=8,MIN_PAGE_ATTEMPTS=3;
const PERMANENT_REVIEW_ERRORS=new Set(['invalid_review_continuation','review_profile_changed','invalid_engine_evidence',
  'invalid_pgn','unfinished_game','not_permitted','invalid_review_options','review_cursor_mismatch','review_state_limit','different_game']);
const permanentPageError=()=>Object.assign(Error('Invalid verified review page'),{code:'invalid_engine_evidence'});
const failed=(message)=>({kind:'premium-review-job',status:'unavailable',summary:message});
export function createPremiumReviewJobs({reviewer,now=Date.now,pollMs=3000}={}){
  if(typeof reviewer?.reviewPage!=='function'||typeof reviewer?.exportGame!=='function')throw TypeError('A trusted review service is required');
  const jobs=new Map();let timer=null,running=false,closed=false;
  function clean(){
    const at=now();
    for(const [key,j] of jobs){
      if(TERMINAL.has(j.status)&&at-j.touched>IDLE_TTL||j.status==='paused'&&j.pausedAt!==null&&at-j.pausedAt>=IDLE_TTL){j.controller?.abort();jobs.delete(key);}
      else if(!TERMINAL.has(j.status)&&j.status!=='paused'&&at-j.created>MAX_RUNTIME){
        j.controller?.abort();j.status='paused';j.pausedAt=at;j.reason='The bounded background session ended. Resume the saved review if you want to continue.';j.touched=at;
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
    j.consecutiveFailures++;j.totalPageFailures++;
    if(PERMANENT_REVIEW_ERRORS.has(error?.code)){
      j.resumeAllowed=false;j.status='failed';j.reason='The review checkpoint or returned page was invalid or incompatible. No new moves were committed. Start a fresh review or resume a valid compatible continuation.';
      return;
    }
    if(j.currentPageSize>1){
      const from=j.currentPageSize,to=Math.max(1,Math.floor(from/2));
      j.currentPageSize=to;j.pageSizeReductions++;j.minimumPageFailures=0;
      j.lastReduction={fromPageSize:from,toPageSize:to,checkpointReviewedPlies:committed(j)};
      j.status='waiting-engine';j.reason=`A review page did not finish. Reducing from ${from} to ${to} half-moves and retrying the same verified checkpoint; engine search settings are unchanged.`;
    }else{
      j.minimumPageFailures++;
      if(j.minimumPageFailures>=MIN_PAGE_ATTEMPTS){
        j.status='failed';j.reason=`The engine did not finish the next one-move page after ${MIN_PAGE_ATTEMPTS} attempts. ${j.continuation?'The last verified checkpoint is unchanged.':'No page has been committed; the original input is retained.'} Resume only when ready to retry.`;
      }else{
        j.status='waiting-engine';j.reason=`A one-move page did not finish (${j.minimumPageFailures} of ${MIN_PAGE_ATTEMPTS} attempts). Retrying the same verified checkpoint.`;
      }
    }
  }
  async function step(){
    if(closed||running)return;clean();
    const j=[...jobs.values()].filter(x=>['queued','waiting-engine'].includes(x.status)).sort((a,b)=>a.lastRun-b.lastRun)[0];
    if(!j)return;
    const release=j.acquire();
    if(!release){j.status='waiting-engine';j.reason='Waiting for the shared engine quota; interactive work has priority.';schedule(pollMs);return;}
    running=true;j.status='running';j.lastRun=now();j.reason=null;
    const controller=new AbortController();j.controller=controller;
    try{
      const input=j.continuation?{continuation:j.continuation,permitted:true,pageSize:j.currentPageSize}:{pgn:j.pgn,permitted:true,pageSize:j.currentPageSize,verifySpecialMoves:j.verifySpecialMoves,presentation:j.presentation};
      const next=await reviewer.reviewPage(input,{...j.runtime,backgroundPage:true,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(11_000)])});
      if(closed||j.status!=='running'||controller.signal.aborted)return;
      verifyNextPage(j,next);
      const staged=stageDetails(j,next);
      // Commit one verified page as a unit; only then reset this checkpoint's
      // failure budget. Never retry an already committed page.
      j.continuation=next.continuation;j.pgn=null;j.last=next;j.details=staged.details;j.bytes=staged.bytes;
      j.consecutiveFailures=0;j.minimumPageFailures=0;j.touched=now();
      if(next.complete){j.status='complete';j.reason='Full contiguous review finished.';}
      else if(next.nextPly===null){j.status='partial';j.reason='End reached after a partial starting cursor; earlier moves are unreviewed.';}
      else j.status='queued';
    }catch(e){
      if(!closed&&j.status==='running'&&!controller.signal.aborted){recoverPage(j,e);j.touched=now();}
    }finally{
      j.controller=null;release();running=false;schedule(pollMs);
    }
  }
  function get(token){
    if(typeof token!=='string'||!TOKEN.test(token))return null;
    clean();return jobs.get(hash(token))??null;
  }
  function status({reviewJobToken}){
    const j=get(reviewJobToken);if(!j)return failed('This review job is unavailable or expired. Resume from the last valid continuation if one was saved.');
    j.touched=now();
    const coverage=j.last?.reviewCoverage??{reviewedPlies:j.status==='cancelled'?0:j.initialReviewedPlies,totalPlies:j.totalPlies,complete:false};
    const pausedExpiresAt=j.status==='paused'?new Date(j.pausedAt+IDLE_TTL).toISOString():null;
    const summary=[`Review ${j.status}: ${coverage.reviewedPlies} of ${coverage.totalPlies} half-moves reviewed. Current page size: ${j.currentPageSize} half-moves.`,j.reason,
      pausedExpiresAt?`Paused job expires at ${pausedExpiresAt}.`:null].filter(Boolean).join(' ');
    const last=j.last?(({continuation,resources,...rest})=>attachReviewPresentation({...rest,moveEvidence:(rest.moveEvidence??[]).slice(0,2)},reviewPresentationOf(j.last)))(j.last):null;
    return {kind:'premium-review-job',status:j.status,reviewJobToken,reviewCoverage:coverage,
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
    jobs.set(hash(reviewJobToken),{pgn:continuation?null:checked.pgn,continuation,presentation:reviewPresentationOf(checked),verifySpecialMoves,requestedPageSize:pageSize,currentPageSize:pageSize,totalPlies:checked.totalPlies,initialReviewedPlies,
      runtime:Object.freeze({...runtime}),acquire,created:now(),touched:now(),lastRun:-Infinity,status:'queued',last:null,details:new Map(),bytes:0,
      consecutiveFailures:0,minimumPageFailures:0,pageSizeReductions:0,totalPageFailures:0,lastReduction:null,resumeAllowed:true,pausedAt:null,controller:null});
    schedule();return status({reviewJobToken});
  }
  function control({reviewJobToken,action}){
    const j=get(reviewJobToken);if(!j)return failed('Review unavailable or expired.');
    if(action==='pause'&&['queued','running','waiting-engine'].includes(j.status)){j.status='paused';j.pausedAt=now();j.reason=j.continuation?'Paused by request; the last verified checkpoint is retained until the paused job expires.':'Paused before the first verified checkpoint; the original input is retained only until the paused job expires.';j.controller?.abort();}
    else if(action==='resume'&&j.resumeAllowed&&['paused','failed'].includes(j.status)){j.status='queued';j.pausedAt=null;j.reason=null;j.consecutiveFailures=0;j.minimumPageFailures=0;j.created=now();schedule();}
    else if(action==='cancel'){
      j.status='cancelled';j.reason='Cancelled. Temporary move evidence and input removed.';j.controller?.abort();j.details.clear();j.bytes=0;j.last=null;j.continuation=null;j.pgn=null;j.presentation=null;
      jobs.delete(hash(reviewJobToken));
      return {kind:'premium-review-job',status:'cancelled',summary:j.reason,reason:j.reason,requestedPageSize:j.requestedPageSize,currentPageSize:j.currentPageSize,reviewCoverage:{reviewedPlies:0,totalPlies:j.totalPlies,complete:false},pollAfterSeconds:null};
    }
    return status({reviewJobToken});
  }
  function detail({reviewJobToken,ply}){
    const j=get(reviewJobToken);if(!j)return {kind:'premium-review-detail',available:false,ply,summary:'Review unavailable or expired.'};
    const entry=j.details.get(ply);
    if(!entry)return {kind:'premium-review-detail',available:false,ply,summary:'This move has not been reviewed or its detailed receipt is no longer retained. Use an exact legal position export for a fresh analysis.'};
    j.touched=now();return {kind:'premium-review-detail',available:true,ply,move:entry.row,summary:`Verified review evidence for ply ${ply}.`};
  }
  const sweep=setInterval(clean,30_000);sweep.unref?.();
  return {start,status,control,detail,close(){closed=true;clearInterval(sweep);if(timer)clearTimeout(timer);for(const j of jobs.values())j.controller?.abort();jobs.clear();}};
}
