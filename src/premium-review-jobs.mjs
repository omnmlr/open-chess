/** Bounded in-memory background game review over the existing shared engine
 * admission gate. No extra engine process, no storage of game archives. The
 * authenticated page continuation remains the restart/recovery mechanism.
 */
import {createHash,randomBytes} from 'node:crypto';
const TOKEN=/^[A-Za-z0-9_-]{43}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
const TERMINAL=new Set(['complete','partial','failed','cancelled']);
const MAX_JOBS=3, MAX_DETAILS=1_500_000, MAX_RUNTIME=60*60_000, IDLE_TTL=20*60_000;
const failed=(message)=>({kind:'premium-review-job',status:'unavailable',summary:message});
export function createPremiumReviewJobs({reviewer,now=Date.now,pollMs=3000}={}){
  if(typeof reviewer?.reviewPage!=='function'||typeof reviewer?.exportGame!=='function')throw TypeError('A trusted review service is required');
  const jobs=new Map();let timer=null,running=false,closed=false;
  function clean(){
    const at=now();
    for(const [key,j] of jobs){
      if(TERMINAL.has(j.status)&&at-j.touched> IDLE_TTL||j.status==='paused'&&at-j.touched>IDLE_TTL){j.controller?.abort();jobs.delete(key);}
      else if(!TERMINAL.has(j.status)&&j.status!=='paused'&&at-j.created>MAX_RUNTIME){
        j.controller?.abort();j.status='paused';j.reason='The bounded background session ended. Resume the saved review if you want to continue.';j.touched=at;
      }
    }
  }
  function schedule(delay=0){
    if(closed||timer||running||![...jobs.values()].some(j=>['queued','waiting-engine'].includes(j.status)))return;
    timer=setTimeout(()=>{timer=null;void step();},delay);timer.unref?.();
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
      const input=j.continuation?{continuation:j.continuation,permitted:true,pageSize:j.pageSize}:{pgn:j.pgn,permitted:true,pageSize:j.pageSize,verifySpecialMoves:j.verifySpecialMoves};
      const next=await reviewer.reviewPage(input,{...j.runtime,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(11_000)])});
      if(j.status!=='running'||controller.signal.aborted)return;
      if(next.kind!=='premium-game-review-page'||!next.reviewCoverage||typeof next.continuation!=='string'||next.reviewCoverage.reviewedPlies<1||!Number.isSafeInteger(next.reviewCoverage.totalPlies))throw Error('Invalid verified review page');
      const before=j.last?.reviewCoverage?.reviewedPlies??0;
      if(next.reviewCoverage.reviewedPlies<=before&&next.nextPly!==null)throw Error('The review page did not advance');
      j.continuation=next.continuation;j.pgn=null;j.last=next;j.attempts=0;j.touched=now();
      // Preserve per-ply exact evidence while bounded; an evicted detail can be
      // re-investigated through the legal PGN/FEN export. Aggregates stay exact.
      const explanations=new Map((next.criticalMoments??[]).filter(m=>m.explanationEvidence).map(m=>[m.ply,m.explanationEvidence]));
      for(const row of next.moveEvidence??[]){
        // A current pivot can reference the ranked aggregate to avoid sending
        // duplicate explanations. Resolve that reference in the retained move
        // detail now; a later page may displace it from the top-eight list.
        const explanation=row.explanationEvidence??explanations.get(row.ply);
        const {explanationAt,...base}=row;
        const detail=explanation?{...base,explanationEvidence:explanation}:row;
        const bytes=Buffer.byteLength(JSON.stringify(detail));
        if(bytes>MAX_DETAILS)continue;
        if(j.details.has(row.ply))j.bytes-=j.details.get(row.ply).bytes;
        j.details.set(row.ply,{row:detail,bytes});j.bytes+=bytes;
        while(j.bytes>MAX_DETAILS){const key=j.details.keys().next().value;j.bytes-=j.details.get(key).bytes;j.details.delete(key);}
      }
      if(next.complete){j.status='complete';j.reason='Full contiguous review finished.';}
      else if(next.nextPly===null){j.status='partial';j.reason='End reached after a partial starting cursor; earlier moves are unreviewed.';}
      else j.status='queued';
    }catch(e){
      if(j.status==='running'){
        j.attempts++;
        if(j.attempts>=3){j.status='failed';j.reason='The engine did not finish the next verified page after bounded attempts. Resume from the last valid continuation or use a smaller page.';}
        else{j.status='waiting-engine';j.reason='A review page did not finish. Retrying from the last valid checkpoint.';}
        j.touched=now();
      }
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
    const summary=[`Review ${j.status}: ${coverage.reviewedPlies} of ${coverage.totalPlies} half-moves reviewed.`,j.reason].filter(Boolean).join(' ');
    const last=j.last?(({continuation,resources,...rest})=>({...rest,moveEvidence:(rest.moveEvidence??[]).slice(0,2)}))(j.last):null;
    return {kind:'premium-review-job',status:j.status,reviewJobToken,reviewCoverage:coverage,
      pollAfterSeconds:['queued','running','waiting-engine'].includes(j.status)?5:null,summary,
      ...(j.continuation?{continuation:j.continuation}:{}),...(last?{review:last}:{}),retainedMoveDetails:j.details.size};
  }
  function start({pgn,continuation,verifySpecialMoves=true,pageSize=4,permitted},runtime,acquire){
    if(closed||permitted!==true||typeof acquire!=='function'||Boolean(pgn)===Boolean(continuation))return failed('Choose exactly one completed game or review continuation.');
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
    const checked=reviewer.exportGame({pgn,continuation,permitted:true});
    const reviewJobToken=randomBytes(32).toString('base64url');
    jobs.set(hash(reviewJobToken),{pgn:continuation?null:checked.pgn,continuation,verifySpecialMoves,pageSize,totalPlies:checked.totalPlies,initialReviewedPlies:checked.annotatedPlies??0,
      runtime,acquire,created:now(),touched:now(),lastRun:-Infinity,status:'queued',last:null,details:new Map(),bytes:0,attempts:0,controller:null});
    schedule();return status({reviewJobToken});
  }
  function control({reviewJobToken,action}){
    const j=get(reviewJobToken);if(!j)return failed('Review unavailable or expired.');
    if(action==='pause'&&['queued','running','waiting-engine'].includes(j.status)){j.status='paused';j.reason='Paused by request; the last verified checkpoint is retained.';j.controller?.abort();}
    else if(action==='resume'&&['paused','failed'].includes(j.status)){j.status='queued';j.reason=null;j.attempts=0;j.created=now();schedule();}
    else if(action==='cancel'){
      j.status='cancelled';j.reason='Cancelled. Temporary move evidence and input removed.';j.controller?.abort();j.details.clear();j.bytes=0;j.last=null;j.continuation=null;j.pgn=null;
      jobs.delete(hash(reviewJobToken));
      return {kind:'premium-review-job',status:'cancelled',summary:j.reason,reviewCoverage:{reviewedPlies:0,totalPlies:j.totalPlies,complete:false},pollAfterSeconds:null};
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
