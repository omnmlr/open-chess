/** Local Unix-socket bridge for opt-in retrieval of expressly selected PUBLIC
 * completed games. It is never a general HTTP proxy, account provider or
 * caller-selected network URL. Deploy in a separate, least-privilege service. */
import {createServer,request as httpRequest} from 'node:http';
import {isAbsolute} from 'node:path';
import {performance} from 'node:perf_hooks';
import {createHash,randomBytes} from 'node:crypto';
import {chesscomGameLocatorPreflight,CHESSCOM_LOCATOR_HELP} from './public-game-locator.mjs';

const JOB_TTL=10*60_000,MAX_JOBS=4,MAX_CANCELLED=24,QUEUED_GAME_MS=120_000,JOB_TOKEN=/^[A-Za-z0-9_-]{43}$/;
const tokenHash=(token)=>createHash('sha256').update(token).digest('hex');
const INPUT_LIMIT=4096;
const OUTPUT_LIMIT=96*1024;
const PRIVATE_EVIDENCE_LIMIT=3*1024*1024;
// Explicit style investigation enumerates legal options in a bounded replay
// sample. Keep its CPU work separate from lightweight archive reads/polls.
const STYLE_INTERVAL_MS=10_000;
const boundedReplayFocus=focus=>focus==='style'||focus==='decision-time';
function styleWait(ms,focus='style'){
  const retryAfterSeconds=Math.max(1,Math.min(STYLE_INTERVAL_MS/1000,Math.ceil(ms/1000))),decisionTime=focus==='decision-time';
  return {kind:decisionTime?'career-decision-time-wait':'career-style-wait',status:'rate-limited',retryAfterSeconds,summary:`The bounded ${decisionTime?'decision-time':'playing-style'} analysis is at its shared replay request limit. Retry after ${retryAfterSeconds} seconds; ordinary career statistics remain available. No new ${decisionTime?'decision-time':'style'} sample was run.`};
}
export function decodeCareerReplayCooldown(statusCode,path,focus,bytes){
  if(statusCode!==429||path!=='/career/archive/investigate'||!boundedReplayFocus(focus))return null;
  try{const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if(value.kind===styleWait(1,focus).kind&&value.status==='rate-limited'&&Number.isSafeInteger(value.retryAfterSeconds)&&value.retryAfterSeconds>=1&&value.retryAfterSeconds<=STYLE_INTERVAL_MS/1000)return styleWait(value.retryAfterSeconds*1000,focus);
  }catch{}
  return null;
}
const PLATFORMS=new Set(['lichess','chess.com']);
const CLASSES=new Set(['ultraBullet','bullet','rapid','blitz','classical','correspondence','daily']);
const GAME_ROUTES=new Set(['/game/start','/game/status','/game/evidence','/game/cancel']);
const ADMISSION_ROUTES=new Set(['/career/start','/game/start','/career/archive/start','/career/archive/resume','/career/archive/refresh']);
const WAIT_SUMMARIES=Object.freeze({
  'shared-worker':'Another public history retrieval is in progress.',
  'archive-queue':'An explicitly queued archive is waiting for the next available retrieval slot.',
  'request-spacing':'Public history requests are temporarily spaced to respect provider limits.',
  'provider-cooldown':'The public provider requested a cooldown.',
  'job-capacity':'The temporary retrieval slots are full. If you own an older result you no longer need, you can discard it with its private cancellation token.',
  'archive-capacity':'The archive has no free slot. Reuse or delete only your own unused archive, or provide a completed PGN.',
  'parked-capacity':'The small paused-start allowance is full. Retry later, reuse your own saved continuation, or provide a completed PGN.'
});
function waitResult(code,retryAfterSeconds){
  const summary=WAIT_SUMMARIES[code]+(retryAfterSeconds?' Retry no sooner than '+retryAfterSeconds+' seconds; no new retrieval was started.':' No new retrieval was started.');
  return {kind:'public-history-admission',status:'waiting',code,retryAfterSeconds,summary};
}
const validRetry=x=>Number.isSafeInteger(x)&&x>=1&&x<=Math.ceil(Date.UTC(9999,11,31)/1000);
const MAX_AUTO_ARCHIVE_STARTS=2; // Never widen the existing parked-start allowance.
const REQUEST_SPACING_MS=30_000;
const capacityWait=code=>code==='archive-capacity'||code==='parked-capacity';
function decodeAdmission(statusCode,path,bytes){
  if(statusCode!==429||!ADMISSION_ROUTES.has(path))return null;
  try{
    const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if(x?.kind==='public-history-admission'&&x.status==='waiting'&&Object.hasOwn(WAIT_SUMMARIES,x.code)&&
      (capacityWait(x.code)?x.retryAfterSeconds===null:validRetry(x.retryAfterSeconds)))return waitResult(x.code,x.retryAfterSeconds);
  }catch{}
  return null;
}
const GAME_KEYS=new Set(['platform','game','username','yearMonth','permitted','includeAvatars']);
function parseGameArgs(value){
  if(!value||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).some(k=>!GAME_KEYS.has(k))||value.permitted!==true||!PLATFORMS.has(value.platform))throw TypeError('Invalid completed public game request');
  if(value.game!==undefined&&(typeof value.game!=='string'||value.game.length>256)||value.username!==undefined&&(typeof value.username!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(value.username))||value.yearMonth!==undefined&&(typeof value.yearMonth!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(value.yearMonth))||value.includeAvatars!==undefined&&typeof value.includeAvatars!=='boolean'||!value.game&&!value.username)throw TypeError('Provide a public game locator or username.');
  return {...value};
}
const ARCHIVE_ROUTES=new Set(['/career/archive/start','/career/archive/status','/career/archive/resume','/career/archive/refresh','/career/archive/cancel','/career/archive/report','/career/archive/investigate','/career/archive/opponents','/career/archive/opponentGames','/career/archive/evidence','/career/archive/delete','/career/archive/engineProgress','/career/archive/recordEnginePage']);
const ARCHIVE_KEYS={start:['platform','username','permitted'],status:['jobToken'],resume:['jobToken'],refresh:['jobToken','full'],cancel:['jobToken'],
  report:['jobToken','filters'],investigate:['jobToken','filters','focus','groupBy','sort','minimumGames','clockThresholdSeconds','clockBand','limit','offset','phase'],opponents:['jobToken','filters','query','limit','offset'],opponentGames:['jobToken','filters','opponent','limit','cursor'],evidence:['jobToken','filters','limit','cursor'],delete:['jobToken'],engineProgress:['jobToken','filters','positionFocus'],recordEnginePage:['jobToken','filters','page','positionFocus','expectedArchiveRevision','expectedArchiveSnapshot']};
function parseArchiveArgs(action,value){
  if(!value||Object.getPrototypeOf(value)!==Object.prototype||!ARCHIVE_KEYS[action]||Object.keys(value).some(k=>!ARCHIVE_KEYS[action].includes(k)))throw new TypeError('Invalid archive request.');
  if(action==='start'){
    if(value.permitted!==true||!PLATFORMS.has(value.platform)||typeof value.username!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(value.username))throw new TypeError('Choose a public provider and username.');
  }else if(typeof value.jobToken!=='string'||!JOB_TOKEN.test(value.jobToken))throw new TypeError('Provide the exact archive token.');
  if(action==='refresh'&&value.full!==undefined&&typeof value.full!=='boolean')throw new TypeError('Invalid refresh mode.');
  if(action==='recordEnginePage'&&(!Number.isSafeInteger(value.expectedArchiveRevision)||value.expectedArchiveRevision<1||!Number.isSafeInteger(value.expectedArchiveSnapshot)||value.expectedArchiveSnapshot<0||value.expectedArchiveSnapshot>Date.UTC(9999,11,31)))throw new TypeError('Expected prior archive revision and snapshot are required.');
  return {...value};
}
const FIELDS=new Set(['platform','username','perPoolLimit','timeClasses','since','through','permitted','engineSample','latestLimit']);
function parseArgs(value){
  if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).some(k=>!FIELDS.has(k))||
    value.permitted!==true||(value.engineSample!==undefined&&value.engineSample!==true)||!PLATFORMS.has(value.platform)||typeof value.username!=='string'||
    !/^[A-Za-z0-9_-]{1,32}$/.test(value.username))throw new TypeError('invalid public history request');
  const latest=value.latestLimit;
  const useLatest=latest!==undefined;
  let timeClasses,perPoolLimit,requestedTotal;
  if(useLatest){
    if(!Number.isSafeInteger(latest)||latest<1||latest>100||value.timeClasses!==undefined||value.perPoolLimit!==undefined)throw new TypeError('invalid latest public history limit');
    requestedTotal=latest;
  }else{
    timeClasses=value.timeClasses??['rapid','blitz'];
    perPoolLimit=value.perPoolLimit??10;
    if(!Array.isArray(timeClasses)||!timeClasses.length||timeClasses.length>2||
      new Set(timeClasses).size!==timeClasses.length||timeClasses.some(x=>!CLASSES.has(x))||
      !Number.isSafeInteger(perPoolLimit)||perPoolLimit<1||perPoolLimit*timeClasses.length>100)
      throw new TypeError('invalid public history limits');
    requestedTotal=perPoolLimit*timeClasses.length;
  }
  // Keep actual engine snapshots at the independently staged sample size.
  // A broader statistics-only report can still cover 100 games on approval.
  if(value.engineSample===true&&requestedTotal>40)throw new TypeError('engine snapshot exceeds 40 public games');
  const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=Date.UTC(9999,11,31);
  if(value.since!==undefined&&!time(value.since)||value.through!==undefined&&!time(value.through)||
    value.since!==undefined&&value.through!==undefined&&value.since>value.through)
    throw new TypeError('invalid time bounds');
  return {platform:value.platform,username:value.username,...(useLatest?{latestLimit:latest}:{perPoolLimit,timeClasses}),since:value.since,through:value.through,...(value.engineSample===true?{engineSample:true}:{})};
}
function json(res,status,object,maxBytes=OUTPUT_LIMIT){
  const bytes=Buffer.from(JSON.stringify(object));
  if(bytes.length>maxBytes){json(res,422,{error:'Report exceeded the pilot response bound; reduce the sample.'});return;}
  res.writeHead(status,{'content-type':'application/json','content-length':bytes.length,'cache-control':'no-store','x-content-type-options':'nosniff'});
  res.end(bytes);
}
async function input(req,maxBytes=INPUT_LIMIT){
  const chunks=[];let bytes=0;
  for await(const chunk of req){bytes+=chunk.length;if(bytes>maxBytes)throw new RangeError('too large');chunks.push(chunk);}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}

/** Programmatic server; the executable must bind a private Unix socket. */
export function createPublicHistoryServer({fetchCareerHistory,buildCareerReport,allowEngineEvidence=false,careerArchive,resolvePublicGame,now=()=>performance.now(),autoAdmitParkedArchives=false}={}){
  if(typeof fetchCareerHistory!=='function'||typeof buildCareerReport!=='function')throw new TypeError('Public history capability missing.');
  if(typeof autoAdmitParkedArchives!=='boolean'||autoAdmitParkedArchives&&typeof careerArchive?.waitForIdle!=='function')
    throw new TypeError('Automatic archive admission needs an operator-owned career archive.');
  let active=false,last=-Infinity,lastStyle=-Infinity,queuedGame=null,closing=false;
  // Explicitly admitted starts only. The archive/cursor and existing opaque
  // token are durable, but this process-local intent is not replayed after
  // restart or rollback; the existing resume route remains authoritative.
  const archiveQueue=new Map();
  let archiveTimer=null,archiveTimerAt=Infinity,waitingForArchive=false;
  const delayFor=platform=>{
    const delay=careerArchive?.providerDelaySeconds?.(platform);
    return validRetry(delay)?delay*1000:0;
  };
  function clearArchiveTimer(){
    if(archiveTimer!==null)clearTimeout(archiveTimer);
    archiveTimer=null;archiveTimerAt=Infinity;
  }
  function wakeArchiveQueue(){
    try{scheduleArchiveDrain();}
    catch{clearArchiveTimer();archiveQueue.clear();} // persisted rows remain paused and resumable.
  }
  function scheduleArchiveDrain(){
    if(closing||!server.listening||!archiveQueue.size||active){clearArchiveTimer();return;}
    if(careerArchive.busy){
      clearArchiveTimer();
      if(!waitingForArchive){
        waitingForArchive=true;
        void careerArchive.waitForIdle().then(
          ()=>{waitingForArchive=false;wakeArchiveQueue();},
          ()=>{waitingForArchive=false;archiveQueue.clear();}
        );
      }
      return;
    }
    // Ignore a cooled platform when another is eligible. Spacing is global
    // and the existing exact-game interleaver still owns any prior boundary.
    const at=now(),delay=Math.min(2_147_483_647,Math.max(1,REQUEST_SPACING_MS-(at-last),Math.min(...[...archiveQueue.values()].map(delayFor))));
    if(archiveTimer!==null&&archiveTimerAt>at&&archiveTimerAt<=at+delay)return; // status polling cannot postpone admission.
    clearArchiveTimer();archiveTimerAt=at+delay;
    archiveTimer=setTimeout(()=>{
      try{drainArchiveQueue();}
      catch{clearArchiveTimer();archiveQueue.clear();}
    },delay);archiveTimer.unref();
  }
  function drainArchiveQueue(){
    archiveTimer=null;archiveTimerAt=Infinity;
    if(closing||!server.listening||!archiveQueue.size||active||careerArchive.busy||now()-last<REQUEST_SPACING_MS){wakeArchiveQueue();return;}
    for(const [token,platform] of archiveQueue){
      if(delayFor(platform)>0)continue;
      archiveQueue.delete(token);
      try{
        // Expired/deleted/otherwise modified jobs are not launched.
        const parked=careerArchive.status(token);
        if(parked.status!=='paused'||parked.selection!=='full-public-scan'||parked.providerRecordsSeen!==0)continue;
        careerArchive.resume(token);
        last=now();
        break;
      }catch(e){
        // A changed cooldown can be deferred. Other failures remain
        // durable manual-resume work, not an automatic retry loop.
        if(e?.code==='ARCHIVE_PROVIDER_COOLDOWN'&&delayFor(platform)>0)archiveQueue.set(token,platform);
      }
    }
    wakeArchiveQueue();
  }
  function queuedArchiveView(snapshot,wait){
    const retryAfterSeconds=wait?.retryAfterSeconds??null;
    const summary='This archive is queued for automatic retrieval after the current work and applicable cooldowns. No completion ETA is available. Check status with this exact private token.';
    return {...snapshot,status:'queued',canResume:false,pollAfterSeconds:5,summary,
      ...(wait?{admission:wait.code,retryAfterSeconds}:{}),
      progress:{...snapshot.progress,stage:'queued'},
      operationProgress:{...snapshot.operationProgress,phase:'queued',etaSeconds:null,etaBasis:'Waiting for the existing single retrieval slot; no reliable queue ETA.'}};
  }
  const jobs=new Map(),cancelledJobs=new Map();
  const interleave=typeof careerArchive?.setBoundaryYield==='function'&&typeof resolvePublicGame==='function';
  function takeQueuedGame(){
    if(!queuedGame)return null;
    const job=queuedGame;queuedGame=null;clearTimeout(job.timer);return job;
  }
  function expireQueuedGame(){
    const job=takeQueuedGame();
    if(job?.entry.status==='queued'){finish(job.entry,'timed-out');job.entry.code='queue-timeout';}
  }
  async function drainQueuedGame(boundaryCommitted){
    if(closing||active||!queuedGame)return;
    if(!boundaryCommitted){
      const job=takeQueuedGame();
      finish(job.entry,'failed');job.entry.code='archive-interrupted';return;
    }
    if(now()-queuedGame.entry.created>=QUEUED_GAME_MS){expireQueuedGame();return;}
    const job=takeQueuedGame();
    if(job.entry.status!=='queued')return;
    try{
      const delay=careerArchive.providerDelaySeconds?.(job.platform);
      if(validRetry(delay)){
        finish(job.entry,'failed');job.entry.code='provider_rate_limited';job.entry.retryAfterSeconds=delay;return;
      }
    }catch{
      finish(job.entry,'failed');job.entry.code='unavailable';return;
    }
    await job.launch();
  }
  if(interleave)careerArchive.setBoundaryYield(drainQueuedGame);
  function cleanJobs(){
    const at=now();
    if(queuedGame&&at-queuedGame.entry.created>=QUEUED_GAME_MS)expireQueuedGame();
    for(const [k,v] of jobs)if(at-v.created>JOB_TTL){v.controller.abort();jobs.delete(k);}
    for(const [k,v] of cancelledJobs)if(at-v.created>JOB_TTL)cancelledJobs.delete(k);
  }
  function findJob(key){return jobs.get(key)??cancelledJobs.get(key);}
  function cancelJob(key,entry){
    const wasRunning=entry.status==='running';
    if(queuedGame?.entry===entry)takeQueuedGame();
    delete entry.game;delete entry.report;delete entry.engineInput;delete entry.code;delete entry.retryAfterSeconds;
    finish(entry,'cancelled');
    if(wasRunning)entry.controller.abort();
    // Keep the capability's terminal status until its original expiry, but
    // no longer tie up a result-bearing slot. Normal admissions at 30s
    // spacing can create at most 21 tombstones in a ten minute window.
    // Fail closed if that bound is ever surpassed: keep the stripped job
    // in its original slot rather than dropping a still-valid token.
    if(cancelledJobs.size>=MAX_CANCELLED)return;
    const {created,finishedAt,completedAt,kind,status}=entry;
    jobs.delete(key);cancelledJobs.set(key,{created,finishedAt,completedAt,kind,status});
  }
  // Provider calls are opaque: a requested sample limit is not a known
  // amount of work, and fetch completion cannot be inferred from elapsed time.
  // Report only one verified retrieval/report on success; never count polls.
  function progress(entry){
    const finished=!['running','queued'].includes(entry.status),elapsedSeconds=Math.max(0,Math.floor(((finished?entry.finishedAt:now())-entry.created)/1000));
    const phase=entry.status==='running'?'waiting-provider':entry.status==='timed-out'?'interrupted':entry.status;
    const completedUnits=entry.completedAt==null?0:1;
    return {phase,completedUnits,totalUnits:completedUnits?1:null,unit:'validated retrievals',observedRatePerSecond:null,etaSeconds:phase==='complete'?0:null,
      etaBasis:phase==='complete'?'Validated result is available.':phase==='waiting-provider'?'Provider work and response time are unknown; no reliable ETA.':phase==='queued'?'Waiting for the archive to reach a safe boundary; no reliable ETA.':phase==='interrupted'?'Provider deadline reached; no completed result.':'No reliable completion estimate for this terminal state.',
      lastProgressAt:entry.completedAt??null,elapsedSeconds};
  }
  function finish(entry,status){
    entry.status=status;entry.finishedAt=now();
    if(status==='complete')entry.completedAt=new Date().toISOString();
  }
  function observeTimeout(entry,signal){
    signal.addEventListener('abort',()=>{if(entry.status==='running')finish(entry,'timed-out');},{once:true});
  }
  function pendingSummary(entry,what){
    return `Still retrieving ${what} from the public provider (${progress(entry).elapsedSeconds}s elapsed). No reliable ETA yet; check the same job after the suggested interval.`;
  }
  async function report(args,signal){
    const retrieved=await fetchCareerHistory({...args,signal});
    if(signal.aborted)throw new Error('cancelled');
    const selection={games:retrieved.games,player:args.username,from:args.since,through:args.through,timeClasses:args.timeClasses};
    const out=buildCareerReport(selection);
    const result={...out,importCoverage:retrieved.coverage,importRejections:retrieved.rejected?.length??0};
    if(Buffer.byteLength(JSON.stringify(result))>OUTPUT_LIMIT-1024)throw new RangeError('report exceeds bound');
    // The data-only helper never launches Stockfish. Explicit engine jobs
    // retain a short-lived bounded snapshot for the consumer's existing
    // global engine admission. Raw public PGN stays inside the private socket.
    let engineInput;
    if(args.engineSample&&Array.isArray(retrieved.entries)&&retrieved.entries.length){
      const entries=retrieved.entries.map(({pgn,source,sourceId,playedAt,timeClass,rated})=>({pgn,source,sourceId,playedAt,timeClass,rated}));
      const candidate={kind:'public-career-input',entries,selection:{player:args.username,from:args.since,through:args.through,timeClasses:args.timeClasses},
        importCoverage:retrieved.coverage,importRejections:retrieved.rejected?.length??0};
      if(Buffer.byteLength(JSON.stringify(candidate))<=PRIVATE_EVIDENCE_LIMIT)engineInput=candidate;
    }
    if(args.engineSample)result.engineSampleAvailable=!!engineInput;
    return {result,engineInput};
  }
  function beginJob(args){
    const token=randomBytes(32).toString('base64url'),key=tokenHash(token);
    const controller=new AbortController();
    const entry={created:now(),status:'running',controller,kind:'career'};
    jobs.set(key,entry);active=true;last=now();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(55_000)]);observeTimeout(entry,signal);
    void (async()=>{
      await Promise.resolve(); // Publish admission before a synchronous provider failure.
      try{
        const {result,engineInput}=await report(args,signal);
        if(!signal.aborted&&entry.status==='running'){entry.report=result;entry.engineInput=engineInput;finish(entry,'complete');}
      }catch(e){if(careerArchive&&e?.retryDelayMs)try{careerArchive.noteProviderDelay(args.platform,e.retryDelayMs);}catch{/* In-process provider cooldown still applies. */}if(entry.status==='running'){finish(entry,signal.aborted?'timed-out':'failed');if(Number.isFinite(e?.retryDelayMs)){entry.retryAfterSeconds=Math.min(86400,Math.max(1,Math.ceil(e.retryDelayMs/1000)));}}}
      finally{if(entry.status==='running')finish(entry,'failed');active=false;wakeArchiveQueue();}
    })();
    return {kind:'career-import-job',status:'running',jobToken:token,expiresInSeconds:Math.round(JOB_TTL/1000),pollAfterSeconds:5,operationProgress:progress(entry),summary:'Public completed-game analysis started. Waiting for the public provider; no reliable ETA yet. Preserve the opaque job token and check status after the suggested interval.'};
  }
  function beginGameJob(args,{defer=false}={}){
    const token=randomBytes(32).toString('base64url'),key=tokenHash(token),controller=new AbortController();
    const entry={created:now(),status:defer?'queued':'running',controller,kind:'game'};
    jobs.set(key,entry);last=now();
    async function launch(){
      active=true;last=now();entry.status='running';
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(27_000)]);observeTimeout(entry,signal);
      await Promise.resolve();
      try{
        const game=await resolvePublicGame(args,{signal});
        if(!game||game.kind!=='public-completed-game'||typeof game.pgn!=='string'||Buffer.byteLength(game.pgn)>64*1024||!Number.isSafeInteger(game.totalPlies)||game.totalPlies<1)throw TypeError('Invalid completed game result');
        if(careerArchive&&Number.isFinite(game.providerFreshness?.avatarRetryDelayMs))try{careerArchive.noteProviderDelay(args.platform,game.providerFreshness.avatarRetryDelayMs);}catch{/* in-process cooldown remains */}
        if(!signal.aborted&&entry.status==='running'){entry.game=game;finish(entry,'complete');}
      }catch(e){
        if(careerArchive&&e?.retryDelayMs)try{careerArchive.noteProviderDelay(args.platform,e.retryDelayMs);}catch{/* provider cooldown remains in process */}
        if(entry.status==='running'){
          finish(entry,signal.aborted||e?.code==='timeout'?'timed-out':'failed');
          // Only stable typed error codes cross the public route, no provider text.
          entry.code=['needs_locator','game_not_found','no_eligible_prefix','unfinished_game','unsupported_game','provider_busy','timeout','invalid_request','not_permitted','provider_rate_limited','response_too_large','provider_unavailable','invalid_provider_data'].includes(e?.code)?e.code:'unavailable';
          if(Number.isFinite(e?.retryDelayMs))entry.retryAfterSeconds=Math.min(86400,Math.max(1,Math.ceil(e.retryDelayMs/1000)));
        }
      }finally{if(entry.status==='running')finish(entry,'failed');active=false;wakeArchiveQueue();}
    }
    if(defer){
      const timer=setTimeout(expireQueuedGame,QUEUED_GAME_MS);timer.unref();
      queuedGame={entry,platform:args.platform,launch,timer};
    }else void launch();
    return {kind:'public-game-job',status:entry.status,jobToken:token,expiresInSeconds:Math.round(JOB_TTL/1000),pollAfterSeconds:3,operationProgress:progress(entry),summary:defer?'Game retrieval is queued for the next safe archive boundary. Preserve the exact private token and check progress.':'Retrieving one specifically requested completed public game. Waiting for the public provider; no reliable ETA yet. Preserve the exact private token and check progress.'};
  }
  function getGameJob(raw,res,{cancel=false,evidence=false}={}){
    if(!raw||Array.isArray(raw)||typeof raw!=='object'||Object.keys(raw).length!==1||typeof raw.jobToken!=='string'||!JOB_TOKEN.test(raw.jobToken)){json(res,400,{error:'Provide the exact public-game token.'});return;}
    cleanJobs();const key=tokenHash(raw.jobToken),entry=findJob(key);
    if(!entry||entry.kind!=='game'){json(res,404,{error:'Public game retrieval is unavailable or expired.'});return;}
    if(cancel&&entry.status!=='cancelled')cancelJob(key,entry);
    if(evidence){if(entry.status!=='complete'||!entry.game){json(res,404,{error:'The completed game is not available yet.'});return;}json(res,200,entry.game,PRIVATE_EVIDENCE_LIMIT);return;}
    if(entry.status==='complete'){
      const {platform,sourceId,sourceUrl,completedAt,createdAt,lastMoveAt,timeClass,rated,result,totalPlies,selection,providerFreshness,presentation}=entry.game;
      const noAvatar=player=>{const {avatar,...metadata}=player??{};return metadata;};
      const preview=presentation?{...presentation,white:noAvatar(presentation.white),black:noAvatar(presentation.black)}:undefined;
      json(res,200,{kind:'public-game-job',status:'complete',jobToken:raw.jobToken,operationProgress:progress(entry),game:{platform,sourceId,sourceUrl,completedAt,createdAt,lastMoveAt,timeClass,rated,result,totalPlies,selection,providerFreshness,...(preview?{presentation:preview}:{})},summary:'One completed public game is ready for retrospective review. Use its exact private retrieval token; the game itself has been legally validated.'});return;
    }
    const summary=entry.status==='queued'?'Game retrieval is queued for the next safe archive boundary. No reliable ETA yet.':entry.code==='queue-timeout'?'The game reached its queue deadline without contacting the provider. Retry later or supply completed PGN.':entry.code==='archive-interrupted'?'The active archive did not reach a safe handoff. This queued game did not contact the provider. Retry later or supply completed PGN.':entry.status==='running'?pendingSummary(entry,'this one completed public game'):entry.status==='timed-out'?'Public game retrieval timed out; no further progress on this job. Retry later or supply completed PGN.':entry.status==='cancelled'?'Game retrieval cancelled and cached game removed.':entry.code==='needs_locator'?CHESSCOM_LOCATOR_HELP:entry.code==='provider_rate_limited'?(entry.retryAfterSeconds?`Provider rate limited retrieval; retry after at least ${entry.retryAfterSeconds} seconds. This job did not complete.`:'Provider rate limited retrieval; retry later.'):entry.code==='no_eligible_prefix'?'No eligible completed standard game in the bounded returned Lichess prefix. Provide the exact completed-game link or use the full history archive.':entry.code==='unfinished_game'?'The provider did not report a completed game. OpenChess will not analyze a game in progress.':entry.code==='unsupported_game'?'Only supported standard completed chess games can be reviewed.':'A completed public game could not be retrieved; check the locator or provide completed PGN.';
    json(res,200,{kind:'public-game-job',status:entry.status,jobToken:raw.jobToken,code:entry.code,retryAfterSeconds:entry.retryAfterSeconds,pollAfterSeconds:['running','queued'].includes(entry.status)?3:null,operationProgress:progress(entry),summary});
  }
  function getJob(raw,res,{cancel=false,evidence=false}={}){
    if(!raw||Array.isArray(raw)||typeof raw!=='object'||Object.keys(raw).length!==1||
      typeof raw.jobToken!=='string'||!JOB_TOKEN.test(raw.jobToken)){json(res,400,{error:'Provide the opaque job token.'});return;}
    cleanJobs();
    const key=tokenHash(raw.jobToken),entry=findJob(key);
    if(!entry||entry.kind!=='career'){json(res,404,{error:'This analysis job is unavailable or expired.'});return;}
    if(cancel&&['running','complete'].includes(entry.status))cancelJob(key,entry);
    if(evidence){if(entry.status!=='complete'||!entry.engineInput){json(res,404,{error:'The private engine snapshot is unavailable or expired.'});return;}json(res,200,entry.engineInput,PRIVATE_EVIDENCE_LIMIT);return;}
    if(entry.status==='complete'){json(res,200,{...entry.report,jobStatus:'complete',operationProgress:progress(entry)});return;}
    const summary=entry.status==='running'?pendingSummary(entry,'completed public games'):entry.status==='cancelled'?'Analysis cancelled.':entry.status==='timed-out'?'Provider request timed out; try fewer games or supply completed PGN.':entry.retryAfterSeconds?`The public provider requested a cooldown; this job did not complete. Retry after at least ${entry.retryAfterSeconds} seconds.`:'The bounded public-game request could not complete; retry later or provide PGN.';
    json(res,200,{kind:'career-import-job',status:entry.status,jobToken:raw.jobToken,retryAfterSeconds:entry.retryAfterSeconds,pollAfterSeconds:entry.status==='running'?5:null,operationProgress:progress(entry),summary});
  }
  function waitForAdmission(platform,{checkJobs=false}={}){
    const delay=platform?careerArchive?.providerDelaySeconds?.(platform):null;
    if(validRetry(delay))return waitResult('provider-cooldown',delay);
    if(active||careerArchive?.busy)return waitResult('shared-worker',30);
    const spacing=REQUEST_SPACING_MS-(now()-last);
    if(spacing>0)return waitResult('request-spacing',Math.max(1,Math.min(30,Math.ceil(spacing/1000))));
    if([...archiveQueue.values()].some(p=>delayFor(p)===0))return waitResult('archive-queue',1);
    if(checkJobs&&jobs.size>=MAX_JOBS){
      const next=Math.min(...[...jobs.values()].map(entry=>entry.created+JOB_TTL));
      return waitResult('job-capacity',Math.max(1,Math.ceil((next-now())/1000)));
    }
    return null;
  }
  function sendAdmission(res,wait){
    if(wait.retryAfterSeconds!==null)res.setHeader('retry-after',String(wait.retryAfterSeconds));
    json(res,429,wait);
  }
  async function archiveOperation(path,raw,res){
    if(!careerArchive){json(res,404,{error:'Full-history archive is not configured.'});return;}
    const action=path.split('/').at(-1);
    let args;try{args=parseArchiveArgs(action,raw);}catch{json(res,400,{error:'Invalid full-history request.'});return;}
    if(['evidence','engineProgress','recordEnginePage'].includes(action)&&!allowEngineEvidence){json(res,422,{error:'Archive engine evidence is not configured.'});return;}
    const starting=['start','resume','refresh'].includes(action);
    const wait=starting?waitForAdmission(args.platform):null;
    const {jobToken,filters,limit,cursor,full}=args;
    if(wait&&action!=='start'&&!(action==='resume'&&archiveQueue.has(jobToken))){sendAdmission(res,wait);return;}
    try{
      if(archiveQueue.has(jobToken)&&['status','resume'].includes(action)){
        const view=queuedArchiveView(careerArchive.status(jobToken));
        wakeArchiveQueue();
        json(res,starting?202:200,view);return;
      }
      // All raw evidence flows only along this operator-selected private
      // socket, never the visible MCP archive report.
      let result;
      if(action==='start'){
        if(wait&&autoAdmitParkedArchives&&archiveQueue.size>=MAX_AUTO_ARCHIVE_STARTS){
          for(const token of archiveQueue.keys()){
            try{careerArchive.status(token);}
            catch(e){if(e instanceof RangeError&&/expired|unavailable/.test(e.message))archiveQueue.delete(token);else throw e;}
          }
          if(archiveQueue.size>=MAX_AUTO_ARCHIVE_STARTS){sendAdmission(res,waitResult('parked-capacity',null));return;}
        }
        result=careerArchive.start(args,{defer:wait!==null});
        if(wait){
          if(autoAdmitParkedArchives){
            archiveQueue.set(result.jobToken,args.platform);
            result=queuedArchiveView(result,wait);wakeArchiveQueue();
          }else result={...result,admission:wait.code,retryAfterSeconds:wait.retryAfterSeconds,
            summary:wait.summary+' Your archive has been saved without starting retrieval. Resume it using the same private token.'};
          json(res,202,result);return;
        }
      }
      else if(action==='resume')result=careerArchive.resume(jobToken);
      else if(action==='refresh')result=careerArchive.refresh(jobToken,{full});
      else if(action==='status')result=careerArchive.status(jobToken);
      else if(action==='cancel'){
        result=careerArchive.cancel(jobToken);
        if(archiveQueue.delete(jobToken)){
          result={...result,summary:'Automatic retrieval cancelled. No new provider request was made. Resume explicitly with this private token if needed.'};
          wakeArchiveQueue();
        }
      }
      else if(action==='report')result=careerArchive.report(jobToken,filters);
      else if(action==='investigate'){
        const {jobToken:token,...options}=args;
        if(boundedReplayFocus(options.focus)){
          // A known archive is required before an explicit style request can
          // take this process-wide slot. The synchronous replay cannot overlap
          // another style replay, and starts are spaced by at least 10s.
          careerArchive.status(token);
          const t=now(),remaining=STYLE_INTERVAL_MS-(t-lastStyle);
          if(remaining>0){const wait=styleWait(remaining,options.focus);res.setHeader('retry-after',String(wait.retryAfterSeconds));json(res,429,wait);return;}
          lastStyle=t;
        }
        result=careerArchive.investigate(token,options,{includeEngine:allowEngineEvidence});
      }
      else if(action==='opponents'){
        const {jobToken:token,...options}=args;
        result=typeof careerArchive.opponentsCooperative==='function'?
          await careerArchive.opponentsCooperative(token,options,()=>closing||res.destroyed):careerArchive.opponents(token,options);
      }
      else if(action==='opponentGames'){const {jobToken:token,...options}=args;result=careerArchive.opponentGames(token,options);}
      else if(action==='evidence')result=careerArchive.page(jobToken,{filters,limit,cursor});
      else if(action==='engineProgress')result=careerArchive.engineProgress(jobToken,filters,args.positionFocus);
      else if(action==='recordEnginePage')result=careerArchive.recordEnginePage(jobToken,{filters,page:args.page,positionFocus:args.positionFocus,expectedArchiveRevision:args.expectedArchiveRevision,expectedArchiveSnapshot:args.expectedArchiveSnapshot});
      else {
        result=careerArchive.delete(jobToken);
        if(archiveQueue.delete(jobToken))wakeArchiveQueue();
      }
      if(res.destroyed)return;
      if(starting)last=now();
      json(res,starting?202:200,result,action==='evidence'?PRIVATE_EVIDENCE_LIMIT:OUTPUT_LIMIT);
    }catch(e){
      if(res.destroyed)return;
      const unavailable=e instanceof RangeError&&/expired|unavailable/.test(e.message);
      if(unavailable&&archiveQueue.delete(jobToken))wakeArchiveQueue();
      if(starting&&e instanceof RangeError){
        if(/parked job slot/i.test(e.message)){sendAdmission(res,waitResult('parked-capacity',null));return;}
        if(/job slot/i.test(e.message)){sendAdmission(res,waitResult('archive-capacity',null));return;}
        if(e.code==='ARCHIVE_PROVIDER_COOLDOWN'&&validRetry(e.retryAfterSeconds)){sendAdmission(res,waitResult('provider-cooldown',e.retryAfterSeconds));return;}
        if(/synchronizing|running job/i.test(e.message)){sendAdmission(res,waitResult('shared-worker',30));return;}
      }
      const busy=e instanceof RangeError&&/slot|synchronizing|running job|rate limited/i.test(e.message);
      json(res,unavailable?404:busy?429:400,{error:unavailable?'Archive expired or unavailable.':busy?'Archive storage or synchronization is busy.':'Invalid archive state or filter; inspect status.'});
    }
  }
  const server=createServer({requestTimeout:12_000,headersTimeout:4_000,keepAliveTimeout:1_000,maxHeaderSize:4096},async(req,res)=>{
    if(!['/career','/career/start','/career/status','/career/cancel','/career/evidence'].includes(req.url)&&!ARCHIVE_ROUTES.has(req.url)&&!GAME_ROUTES.has(req.url)||req.method!=='POST'){json(res,404,{error:'No such operation.'});return;}
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')||
      req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'){
      json(res,415,{error:'Use uncompressed JSON.'});return;
    }
    const maxInput=req.url==='/career/archive/recordEnginePage'?12*1024:INPUT_LIMIT;
    if(req.headers['content-length']&&Number(req.headers['content-length'])>maxInput){json(res,413,{error:'Request too large.'});return;}
    let raw;const bodyTimer=setTimeout(()=>req.destroy(),2_000);try{raw=await input(req,maxInput);}catch{if(!res.destroyed)json(res,400,{error:'Provide a public chess username, allowed platform and small sample.'});return;}finally{clearTimeout(bodyTimer);}
    if(GAME_ROUTES.has(req.url)){
      if(typeof resolvePublicGame!=='function'){json(res,404,{error:'Public game retrieval is not configured.'});return;}
      if(req.url!=='/game/start'){getGameJob(raw,res,{cancel:req.url.endsWith('/cancel'),evidence:req.url.endsWith('/evidence')});return;}
      let args;try{args=parseGameArgs(raw);}catch{json(res,400,{error:'Provide a public game locator or username.'});return;}
      const preflight=chesscomGameLocatorPreflight(args);
      if(preflight){json(res,200,preflight);return;}
      cleanJobs();
      const wait=waitForAdmission(args.platform,{checkJobs:true});
      if(wait){
        const exact=args.game&&args.includeAvatars!==true&&(args.platform==='lichess'||!!args.yearMonth);
        if(interleave&&exact&&wait.code==='shared-worker'&&careerArchive.busy&&!active&&!queuedGame&&
          now()-last>=REQUEST_SPACING_MS&&jobs.size<MAX_JOBS){json(res,202,beginGameJob(args,{defer:true}));return;}
        sendAdmission(res,wait);return;
      }
      json(res,202,beginGameJob(args));return;
    }
    if(ARCHIVE_ROUTES.has(req.url)){await archiveOperation(req.url,raw,res);return;}
    if(['/career/status','/career/cancel','/career/evidence'].includes(req.url)){getJob(raw,res,{cancel:req.url.endsWith('/cancel'),evidence:req.url.endsWith('/evidence')});return;}
    let args;try{args=parseArgs(raw);}catch{json(res,400,{error:'Provide a public chess username, allowed platform and small sample.'});return;}
    if(args.engineSample&&(!allowEngineEvidence||req.url!=='/career/start')){json(res,422,{error:'Public engine evidence is not enabled for this job. Use a supplied completed PGN for analysis.'});return;}
    // Check after waiting for body; no overlap.
    const background=req.url==='/career/start';
    if(background)cleanJobs();
    const wait=waitForAdmission(args.platform,{checkJobs:background});
    if(wait){sendAdmission(res,wait);return;}
    if(background){json(res,202,beginJob(args));return;}
    active=true;last=now();
    const disconnect=new AbortController();
    const aborted=()=>disconnect.abort();
    res.once('close',aborted);
    const timeout=AbortSignal.timeout(10_500);
    const signal=AbortSignal.any([disconnect.signal,timeout]);
    try{
      json(res,200,(await report(args,signal)).result);
    }catch(e){if(careerArchive&&e?.retryDelayMs)try{careerArchive.noteProviderDelay(args.platform,e.retryDelayMs);}catch{/* In-process provider cooldown still applies. */}if(!res.destroyed)json(res,502,{error:'Public games could not be retrieved within the pilot budget. Try fewer games or provide a completed PGN.'});}
    finally{res.off('close',aborted);active=false;wakeArchiveQueue();}
  });
  server.maxConnections=3;
  const sweep=setInterval(cleanJobs,60_000);sweep.unref();
  server.once('close',()=>{closing=true;archiveQueue.clear();wakeArchiveQueue();takeQueuedGame();clearInterval(sweep);for(const entry of jobs.values())entry.controller.abort();jobs.clear();cancelledJobs.clear();if(careerArchive)void careerArchive.close();});
  return server;
}

/** Read a bounded aggregate through an operator-selected local socket. */
function socketRequest(socketPath,path,args,{signal}={}){
  const maxBytes=path.endsWith('/evidence')?PRIVATE_EVIDENCE_LIMIT:OUTPUT_LIMIT;
  if(typeof socketPath!=='string'||!isAbsolute(socketPath)||socketPath.includes('\0')||socketPath.length>100)
    throw new TypeError('Use an absolute local Unix socket path.');
  return new Promise((resolve,reject)=>{
    const body=Buffer.from(JSON.stringify(args));
    const abort=AbortSignal.any([AbortSignal.timeout(['/career/archive/report','/career/archive/investigate'].includes(path)?30_000:11_500),...(signal?[signal]:[])]);
    const req=httpRequest({socketPath,method:'POST',path,headers:{'content-type':'application/json','content-length':body.length},signal:abort},res=>{
      let n=0;const chunks=[];
      res.on('data',chunk=>{n+=chunk.length;if(n>maxBytes){res.destroy(new Error('Report response too large.'));return;}chunks.push(chunk);});
      res.on('error',reject);
      res.on('end',()=>{
        // This one typed internal cooldown is safe to translate to a visible
        // retry status. Never propagate arbitrary helper/provider error text.
        const body=Buffer.concat(chunks),wait=decodeCareerReplayCooldown(res.statusCode,path,args.focus,body)??decodeAdmission(res.statusCode,path,body);
        if(wait){resolve(wait);return;}
        if(![200,202].includes(res.statusCode)){reject(new Error('Public history retrieval failed.'));return;}
        try{resolve(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body)));}catch{reject(new Error('Invalid public history response.'));}
      });
    });
    req.on('error',reject);req.end(body);
  });
}
export function createPublicHistoryClient({socketPath}={}){
  return (args,ctx)=>socketRequest(socketPath,'/career',{...parseArgs(args),permitted:true},ctx);
}
export function createPublicHistoryJobClient({socketPath,allowArchive=false,allowGame=false}={}){
  const token=args=>{if(!args||Object.keys(args).length!==1||!JOB_TOKEN.test(args.jobToken??''))throw new TypeError('Invalid job token.');return {jobToken:args.jobToken};};
  return Object.freeze({
    start:(args,ctx)=>socketRequest(socketPath,'/career/start',{...parseArgs(args),permitted:true},ctx),
    status:(args,ctx)=>socketRequest(socketPath,'/career/status',token(args),ctx),
    cancel:(args,ctx)=>socketRequest(socketPath,'/career/cancel',token(args),ctx),
    evidence:(args,ctx)=>socketRequest(socketPath,'/career/evidence',token(args),ctx),
    ...(allowGame?{gameStart:(args,ctx)=>socketRequest(socketPath,'/game/start',parseGameArgs(args),ctx),gameStatus:(args,ctx)=>socketRequest(socketPath,'/game/status',token(args),ctx),gameCancel:(args,ctx)=>socketRequest(socketPath,'/game/cancel',token(args),ctx),gameEvidence:(args,ctx)=>socketRequest(socketPath,'/game/evidence',token(args),ctx)}:{}),
    ...(allowArchive?Object.fromEntries(Object.keys(ARCHIVE_KEYS).map(action=>['archive'+action[0].toUpperCase()+action.slice(1),(args,ctx)=>socketRequest(socketPath,'/career/archive/'+action,parseArchiveArgs(action,args),ctx)])):{})
  });
}
