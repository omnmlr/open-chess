/** Persistent, capability-scoped completed game archive for public imports and
 * trusted local batches. No engine, credentials, account inference or raw FEN
 * collection in memory. Each page commits records and cursor atomically.
 * Open exactly one writer per durable database (one helper process). */
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
import {lstatSync,chmodSync,realpathSync} from 'node:fs';
import {isAbsolute,dirname,basename,join} from 'node:path';
import {setImmediate as immediate} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {DEFAULT_POSITION} from 'chess.js';
import {normalizeCareerEntries,CAREER_HISTORY_LIMITS,careerGameKey,selectCareerGames} from './career-history.mjs';
import {framePgn,parseFrame} from './history.mjs';
import {archivePlayedTime} from './archive-index.mjs';
import {careerTimeClass,careerClockRows,careerPhase} from './career-clocks.mjs';
import {identifyOpening} from './openings.mjs';
import {checkCareerProvider,lichessSyncPage,chesscomArchiveList,chesscomSyncMonth,CAREER_PROVIDER_REQUEST_MS} from './career-sync-provider.mjs';
import {archiveGameFilter,buildArchiveCareerReport} from './career-archive-report.mjs';
import {initArchiveEngineProgress,archiveEngineProgress,persistArchiveEnginePage} from './archive-engine-progress.mjs';
import {investigateArchiveCareer} from './career-investigation.mjs';
import {compareTwoCompletedCareerReports} from './two-player-career-evidence.mjs';
import {historyRetryDelay} from './platforms.mjs';
import {archiveOpponentIdentity,initArchiveOpponents,discoverArchiveOpponents,discoverArchiveOpponentsCooperative,archiveOpponentGames} from './career-archive-opponents.mjs';

const TOKEN=/^[A-Za-z0-9_-]{43}$/;
const DAY=86400000,SCAN_OVERLAP_MS=7*DAY;
const MAX_PARKED_STARTS=2,PARKED_START='Retrieval not started. Resume this saved archive when ready.';
const LICHESS_TRAVERSAL='creation-unfiltered-v1';
const HASH=t=>createHash('sha256').update(t).digest('hex');
const validEpoch=x=>Number.isSafeInteger(x)&&x>=0&&x<=Date.UTC(9999,11,31);
function lichessCursor(cutoffAt,lower=0,reconciling=false){
  return {traversal:LICHESS_TRAVERSAL,cutoffAt,upper:cutoffAt,lower,limit:100,verifiedUpper:cutoffAt,verifiedLimit:100,terminal:false,
    ...(reconciling?{reconciliationOf:'unversioned-or-unverified'}:{})};
}
function currentLichessCursor(c,snapshot){
  return c?.traversal===LICHESS_TRAVERSAL&&validEpoch(c.cutoffAt)&&c.cutoffAt===snapshot&&validEpoch(c.upper)&&validEpoch(c.lower)&&
    c.lower<=c.upper&&c.upper<=c.cutoffAt&&[100,200].includes(c.limit)&&c.verifiedUpper===c.upper&&c.verifiedLimit===c.limit&&typeof c.terminal==='boolean';
}
const who=s=>typeof s==='string'?s.trim().normalize('NFC').toLowerCase():'';
const clean=(s,n=160)=>typeof s==='string'?s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').trim().slice(0,n):'';
const rating=s=>typeof s==='string'&&/^\d{1,5}$/.test(s)&&+s>=1&&+s<=10000?+s:null;
const SCHEMA=`
CREATE TABLE IF NOT EXISTS career_archive_jobs(
 id TEXT PRIMARY KEY, platform TEXT NOT NULL, player TEXT NOT NULL, created INTEGER NOT NULL, touched INTEGER NOT NULL,
 status TEXT NOT NULL, cursor TEXT NOT NULL, snapshot_at INTEGER, last_completed_at INTEGER,
 selection TEXT NOT NULL, provider_seen INTEGER NOT NULL DEFAULT 0, rejected INTEGER NOT NULL DEFAULT 0,
 duplicate_records INTEGER NOT NULL DEFAULT 0, local_cursor INTEGER NOT NULL DEFAULT 0, scan_generation INTEGER NOT NULL DEFAULT 1, error TEXT
);
CREATE TABLE IF NOT EXISTS career_archive_games(
 job TEXT NOT NULL REFERENCES career_archive_jobs(id) ON DELETE CASCADE,
 gkey TEXT NOT NULL, canonical TEXT NOT NULL, source TEXT NOT NULL, source_id TEXT, played_at INTEGER,
 time_class TEXT NOT NULL,rated INTEGER, color TEXT NOT NULL,outcome TEXT NOT NULL, opening_name TEXT,opening_key TEXT,eco TEXT,
 rating INTEGER,opponent_rating INTEGER,relative_rating INTEGER, half_moves INTEGER NOT NULL,own_moves INTEGER NOT NULL,
 flagged INTEGER NOT NULL,pgn TEXT NOT NULL, digest TEXT NOT NULL, seen_generation INTEGER NOT NULL DEFAULT 1, forcing_moves INTEGER, opening_eligible INTEGER, opening_castled INTEGER, endgame_reached INTEGER, metadata_conflict INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(job,gkey)
);
CREATE INDEX IF NOT EXISTS career_archive_date ON career_archive_games(job,played_at DESC,gkey);
CREATE INDEX IF NOT EXISTS career_archive_filter ON career_archive_games(job,time_class,color,played_at);
CREATE INDEX IF NOT EXISTS career_archive_canonical ON career_archive_games(job,canonical);
CREATE TABLE IF NOT EXISTS career_archive_clocks(
 job TEXT NOT NULL,gkey TEXT NOT NULL,ply INTEGER NOT NULL,san TEXT NOT NULL,phase TEXT NOT NULL,
 elapsed REAL,remaining REAL,trouble INTEGER,relative_budget REAL,reason TEXT,
 PRIMARY KEY(job,gkey,ply),FOREIGN KEY(job,gkey) REFERENCES career_archive_games(job,gkey) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS career_archive_provider_backoff(platform TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS career_archive_months(
 job TEXT NOT NULL REFERENCES career_archive_jobs(id) ON DELETE CASCADE,month TEXT NOT NULL,etag TEXT,modified TEXT,
 completed_at INTEGER NOT NULL,PRIMARY KEY(job,month)
) WITHOUT ROWID;
`;
function tx(db,fn){
  db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){try{db.exec('ROLLBACK');}catch{/* SQLite can already roll back on disk-full. Preserve the original failure. */}throw e;}
}
/** A filtered legacy prefix cannot be qualified by continuing from an older
 * timestamp with the corrected unfiltered export. Rebuild its traversal from
 * the stored snapshot while retaining all old rows and last completion time.
 * The generation changes, so only a successful whole rescan may prune them.
 * No provider work occurs on database open; resume remains user-controlled. */
function reconcileLegacyLichessCursors(db){
  const pending=[];
  for(const r of db.prepare("SELECT id,cursor,snapshot_at,created,status FROM career_archive_jobs WHERE platform='lichess'").iterate()){
    let c;try{c=JSON.parse(r.cursor);}catch{/* an unverified cursor is not a trusted prefix */}
    if(currentLichessCursor(c,r.snapshot_at)&&(r.status!=='complete'||c.terminal))continue;
    const cutoff=validEpoch(r.snapshot_at)?r.snapshot_at:validEpoch(r.created)?r.created:null;
    if(cutoff===null)throw Error('Lichess archive has no valid stored snapshot; cannot qualify its traversal.');
    pending.push({id:r.id,cutoff,cursor:lichessCursor(cutoff,0,true)});
  }
  if(!pending.length)return;
  tx(db,()=>{
    const reset=db.prepare("UPDATE career_archive_jobs SET cursor=?,snapshot_at=?,status='paused',selection='full-public-scan',scan_generation=scan_generation+1,error=? WHERE id=?");
    const resetEngine=db.prepare('DELETE FROM career_archive_engine_checkpoints WHERE job=?');
    for(const p of pending){
      reset.run(JSON.stringify(p.cursor),p.cutoff,'Prior Lichess traversal is unversioned or unverified. Resume a full unfiltered scan from its stored snapshot; existing games are retained but completeness is not yet verified.',p.id);
      resetEngine.run(p.id);
    }
  });
}
function pgnescape(x){return String(x).replace(/[\u0000-\u001f\u007f]/g,' ').replaceAll('\\','\\\\').replaceAll('"','\\"');}
/** Convert a trusted archive's normalized move record into replayable PGN;
 * parse it again before durable admission. Never retain untrusted comments. */
export function careerRecordPgn(g){
  if(!g||!Array.isArray(g.plies)||g.plies.length<1||g.plies.length>1000||typeof g.startFen!=='string'||g.complete!==true||!['1-0','0-1','1/2-1/2'].includes(g.result))
    throw new TypeError('Provide a normalized completed game.');
  const headers={...g.headers,Result:g.result};
  if(g.startFen!==DEFAULT_POSITION){headers.SetUp='1';headers.FEN=g.startFen;}
  const tags=['Event','Site','Date','UTCDate','UTCTime','Round','White','Black','Result','WhiteElo','BlackElo','TimeControl','ECO','Opening','Termination','Variant','SetUp','FEN'];
  const tagText=tags.filter(k=>typeof headers[k]==='string').map(k=>'['+k+' "'+pgnescape(headers[k])+'"]').join('\n');
  let number=Number(g.startFen.split(' ')[5]);
  const moves=[];
  for(const [i,m] of g.plies.entries()){
    if(!m||typeof m.san!=='string'||!/^[a-hKQRBN0O1-8x=+#-]{1,12}$/.test(m.san)||!['w','b'].includes(m.turn))throw new TypeError('Invalid normalized SAN.');
    if(m.turn==='w')moves.push(number+'.');else if(i===0)moves.push(number+'...');
    moves.push(m.san);
    if(typeof m.clockSeconds==='number'&&Number.isFinite(m.clockSeconds)&&m.clockSeconds>=0&&m.clockSeconds<=86400){
      const ms=Math.round(m.clockSeconds*1000),h=Math.floor(ms/3600000),mi=Math.floor(ms/60000)%60,seconds=(ms%60000/1000).toFixed(3).padStart(6,'0');
      moves.push('{ [%clk '+h+':'+String(mi).padStart(2,'0')+':'+seconds+'] }');
    }
    if(m.turn==='b')number++;
  }
  return tagText+'\n\n'+moves.join(' ')+' '+g.result+'\n';
}
function opening(g){
  let name=clean(g.headers?.Opening),eco=/^[A-E]\d{2}$/i.test(g.headers?.ECO??'')?g.headers.ECO.toUpperCase():null;
  if(!name){try{const found=identifyOpening({fen:g.startFen,moves:g.plies.slice(0,30).map(m=>m.uci)}).latest;
    const matched=found&&(eco?[found.primary,...found.aliases].find(x=>x.eco===eco):found.primary);
    if(matched){name=clean(matched.name);eco=matched.eco;}}catch{/* optional */}}
  return {name:name||eco,key:who(name||eco)||null,eco};
}
function flagged(g){
  const label=clean(g.headers?.Termination).toLowerCase(),winner=g.result==='1-0'?g.headers?.White:g.result==='0-1'?g.headers?.Black:null;
  return /^(?:time forfeit|time forfeiture)$/.test(label)||winner&&label===who(clean(winner)+' won on time')?1:0;
}
const entryDigest=e=>HASH(JSON.stringify([e.pgn,e.source,e.sourceId??null,e.playedAt??null,e.timeClass??null,e.rated??null]));
function errorReason(e){
  if(String(e?.code).startsWith('ERR_SQLITE')&&/full/i.test(e.message))return 'Storage quota reached. Increase the operator disk limit or remove an unused archive, then resume.';
  if(e?.name==='HistoryError')return clean(e.message,250);
  return 'Synchronization paused by an unverified provider record or storage failure; committed history is retained.';
}
function validatePlayer(player){
  if(typeof player!=='string'||!who(player)||player.length>160||/[\p{Cc}\p{Cf}]/u.test(player))throw new TypeError('Choose an exact player name in completed-game headers.');
  return player.trim();
}
export function createCareerArchive({path=':memory:',fetchImpl=globalThis.fetch,now=()=>Date.now(),monotonicNow=()=>performance.now(),
  maxBytes=512*1024*1024,maxJobs=8,ttlMs=7*DAY}={}){
  if(path!==':memory:'&&(typeof path!=='string'||!isAbsolute(path)||path.includes('\0')))throw new TypeError('Use an operator-owned absolute archive path.');
  if(!Number.isSafeInteger(maxBytes)||maxBytes<8*1024*1024||maxBytes>64*1024**3||!Number.isSafeInteger(maxJobs)||maxJobs<1||maxJobs>256||
    !Number.isSafeInteger(ttlMs)||ttlMs<DAY||typeof fetchImpl!=='function'||typeof now!=='function'||typeof monotonicNow!=='function')throw new TypeError('Invalid archive resource policy.');
  let writerLock=null,db;
  const privateFile=p=>{
    let info;try{info=lstatSync(p);}catch(e){if(e.code==='ENOENT')return;throw e;}
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||(info.mode&0o077)!==0)
      throw new TypeError('Use an ordinary owner-only database file without links.');
  };
  try{
    if(path!==':memory:'){
      path=join(realpathSync(dirname(path)),basename(path));
      privateFile(path);
      const lockPath=path+'.writer-lock.sqlite';
      privateFile(lockPath);
      // Separate SQLite lock database, exclusive transaction for lifetime.
      // The OS releases this lock on process termination; no PID guessing,
      // force-removing stale sentinel or extra runtime dependency is required.
      writerLock=new DatabaseSync(lockPath);
      chmodSync(lockPath,0o600);
      writerLock.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE;');
    }
    db=new DatabaseSync(path,{enableForeignKeyConstraints:true});
    if(path!==':memory:')chmodSync(path,0o600); // empty new file before schema
    db.exec('PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA cache_size=-8192; PRAGMA temp_store=FILE; PRAGMA busy_timeout=3000;');
    const pageSize=db.prepare('PRAGMA page_size').get().page_size,pageLimit=Math.floor(maxBytes/pageSize);
    if(db.prepare('PRAGMA page_count').get().page_count>pageLimit)throw new RangeError('Existing archive exceeds the configured storage quota.');
    db.exec('PRAGMA max_page_count='+pageLimit);
    db.exec(SCHEMA);initArchiveEngineProgress(db);
  if(!db.prepare('PRAGMA table_info(career_archive_jobs)').all().some(x=>x.name==='scan_generation'))
    db.exec('ALTER TABLE career_archive_jobs ADD COLUMN scan_generation INTEGER NOT NULL DEFAULT 1');
  if(!db.prepare('PRAGMA table_info(career_archive_games)').all().some(x=>x.name==='seen_generation'))
    db.exec('ALTER TABLE career_archive_games ADD COLUMN seen_generation INTEGER NOT NULL DEFAULT 1');
  for(const column of ['forcing_moves','opening_eligible','opening_castled','endgame_reached'])if(!db.prepare('PRAGMA table_info(career_archive_games)').all().some(x=>x.name===column))db.exec('ALTER TABLE career_archive_games ADD COLUMN '+column+' INTEGER');
  if(!db.prepare('PRAGMA table_info(career_archive_games)').all().some(x=>x.name==='metadata_conflict'))db.exec('ALTER TABLE career_archive_games ADD COLUMN metadata_conflict INTEGER NOT NULL DEFAULT 0');
  initArchiveOpponents(db);
  reconcileLegacyLichessCursors(db);
  // Single-writer service: a process death leaves only committed pages.
    db.prepare("UPDATE career_archive_jobs SET status='paused',error='Interrupted service; resume the saved cursor.' WHERE status='running'").run();
  }catch(error){
    try{db?.close();}catch{}
    try{writerLock?.close();}catch{}
    if(String(error?.code).startsWith('ERR_SQLITE')&&/locked|busy/i.test(error.message))throw new RangeError('Full history database already has an active writer; close that process first.');
    throw error;
  }
  let active=null,closed=false,closing=false,boundaryYield=null;
  // Operator wiring only. This callback may be invoked only after a
  // provider stream has settled and its page/month checkpoint is committed.
  function setBoundaryYield(callback){
    if(boundaryYield||typeof callback!=='function'||active||closing)throw new TypeError('Invalid archive boundary worker.');
    boundaryYield=callback;
  }
  const validNow=()=>{const n=now();if(!validEpoch(n))throw new Error('Invalid clock.');return n;};
  // Volatile timing only. Cursor, generation, accepted records and completion
  // remain the existing durable evidence. Never estimate rate from timestamps
  // updated by status/report requests or from time spent paused.
  const timing=new Map();
  const mono=()=>{try{const n=monotonicNow();return Number.isFinite(n)&&n>=0?n:null;}catch{return null;}};
  function track(id,generation){
    let t=timing.get(id);
    if(!t||t.generation!==generation){
      t={generation,lastAt:null,activityMono:null,step:null,activeMs:0,samples:0,cacheHits:0,baselineImported:null};
      timing.set(id,t);
    }
    return t;
  }
  function setStep(id,step){
    const t=timing.get(id);if(t){t.step=step;t.activityMono=mono();}
  }
  function noteCommit(id,generation,at){
    const t=track(id,generation);t.lastAt=at;t.activityMono=mono();
  }
  function finishSample(id,start,{notModified=false}={}){
    const t=timing.get(id),end=mono();
    if(t&&start!==null&&end!==null&&end>start&&Number.isFinite(t.activeMs+end-start)){
      t.activeMs+=end-start;t.samples++;
      if(notModified)t.cacheHits++;
    }
  }
  function pruneTiming(){
    const exists=db.prepare('SELECT 1 FROM career_archive_jobs WHERE id=?');
    for(const id of timing.keys())if(!exists.get(id))timing.delete(id);
  }
  function progressOf(r,{complete,work,partial,retryAfterAt}){
    const t=timing.get(r.id)?.generation===r.scan_generation?timing.get(r.id):null;
    const at=validNow(),m=mono(),scanStarted=r.platform==='pgn'?r.created:r.snapshot_at;
    const elapsedEnd=complete&&validEpoch(r.last_completed_at)?r.last_completed_at:at;
    const elapsedSeconds=validEpoch(scanStarted)&&elapsedEnd>=scanStarted?Math.floor((elapsedEnd-scanStarted)/1000):null;
    const lastAt=complete&&validEpoch(r.last_completed_at)?r.last_completed_at:t?.lastAt??null;
    const lastProgressAt=validEpoch(lastAt)?new Date(lastAt).toISOString():null;
    let phase=complete?'complete':r.status==='importing'?'queued':r.status==='running'?'active':r.status==='paused'?
      (/interrupt/i.test(r.error??'')?'interrupted':'paused'):r.status==='failed'?'failed':'paused';
    if(!complete&&retryAfterAt!==null&&['active','failed'].includes(phase))phase='waiting-provider';
    // Provider deadline is a real configured bound; an uncooperative fetch
    // can still be pending after it. Do not invent a completion estimate then.
    if(phase==='active'&&m!==null&&t?.activityMono!=null&&m-t.activityMono>=CAREER_PROVIDER_REQUEST_MS)phase='stalled';
    const unit=work.unit==='months'?'months':'games';
    const completedUnits=unit==='months'?work.completed:partial.committedGames;
    const totalUnits=unit==='months'?work.total:complete?partial.committedGames:null;
    let observedRatePerSecond=null,etaSeconds=null,etaBasis='No reliable total or fresh measured rate is available.';
    if(t&&t.activeMs>0&&t.samples>0){
      const units=unit==='months'?t.samples:t.baselineImported===null?0:Math.max(0,partial.committedGames-t.baselineImported);
      const rate=units/(t.activeMs/1000);
      if(Number.isFinite(rate)&&rate>0)observedRatePerSecond=rate;
    }
    if(complete){etaSeconds=0;etaBasis='The recorded archive scan is complete.';}
    else if(phase==='waiting-provider')etaBasis='Provider cooldown blocks further work. Resume after the reported delay; no completion estimate.';
    else if(phase==='stalled')etaBasis='No measured progress within the configured provider-request deadline; no reliable completion estimate.';
    else if(phase==='interrupted'||phase==='paused'||phase==='failed')etaBasis='Work is stopped. Resume the saved archive; no completion estimate while stopped.';
    else if(phase==='queued')etaBasis='Waiting for the next trusted local input batch; no autonomous completion estimate.';
    else if(unit==='months'&&totalUnits!==null&&t?.samples>=2&&t.samples>t.cacheHits&&observedRatePerSecond!==null){
      const remaining=totalUnits-completedUnits;
      // The current uncommitted month is included as one full unit because
      // the provider gives no trustworthy remaining-byte/game count.
      const estimate=remaining/observedRatePerSecond;
      if(remaining>0&&Number.isFinite(estimate)&&Number.isSafeInteger(Math.ceil(estimate))){
        etaSeconds=Math.ceil(estimate);
        etaBasis='Conditional estimate for remaining whole months, including the current unfinished month, from '+t.samples+
          ' completed month requests in this uninterrupted run ('+t.cacheHits+' unchanged cache responses); includes fetch, parsing and committed batches. Month sizes, provider delay and cache hits can differ; not a guaranteed countdown.';
      }
    }else if(unit==='months'&&totalUnits!==null)etaBasis='Need fresh measurements of completed month requests in this run, including content; month sizes vary.';
    else if(unit==='games')etaBasis='Provider supplies no eligible-game total for the unfinished scan. The observed rate is not an ETA.';
    const observedRateBasis=observedRatePerSecond===null?null:unit==='months'?'Completed whole month requests divided by their measured active fetch/process/commit seconds in this uninterrupted run.':'Net newly committed cached games divided by measured successful page fetch/process/commit seconds in this uninterrupted run; not all provider records.';
    return {phase,completedUnits,totalUnits,remainingUnits:totalUnits===null?null:Math.max(0,totalUnits-completedUnits),unit,observedRatePerSecond,observedRateBasis,etaSeconds,etaBasis,lastProgressAt,elapsedSeconds,
      ...(lastProgressAt!==null&&at>=lastAt?{secondsSinceProgress:Math.floor((at-lastAt)/1000)}:{}),
      ...(phase==='active'&&t?.step?{workStep:t.step}:{}),partialResults:partial,
      elapsedBasis:'Wall-clock elapsed since this archive scan started (includes pauses; not active processing time).'};
  }
  function row(token){
    if(closed||typeof token!=='string'||!TOKEN.test(token))throw new TypeError('Provide the exact archive token.');
    const r=db.prepare('SELECT * FROM career_archive_jobs WHERE id=?').get(HASH(token));
    if(!r||r.platform!=='pgn'&&r.touched<validNow()-ttlMs&&active?.id!==r.id)throw new RangeError('Archive expired or unavailable.');
    return r.status==='running'&&active?.id!==r.id?{...r,status:'paused',error:'Storage or service interrupted; committed cursor retained. Resume after resolving the operator storage issue.'}:r;
  }
  function count(id){return db.prepare('SELECT count(*) n FROM career_archive_games WHERE job=?').get(id).n;}
  function retryUntil(platform){const ts=validNow(),saved=db.prepare('SELECT until_ms FROM career_archive_provider_backoff WHERE platform=?').get(platform)?.until_ms??0;
    const value=Math.max(saved,ts+historyRetryDelay(platform));return value>ts?value:null;}
  function noteProviderDelay(platform,delay){
    if(!['lichess','chess.com'].includes(platform)||!Number.isSafeInteger(delay)||delay<=0)return;
    const until=Math.min(Date.UTC(9999,11,31),validNow()+delay);
    db.prepare('INSERT INTO career_archive_provider_backoff(platform,until_ms) VALUES(?,?) ON CONFLICT(platform) DO UPDATE SET until_ms=max(until_ms,excluded.until_ms)').run(platform,until);
  }
  function providerDelaySeconds(platform){
    const until=retryUntil(platform);
    return until===null?null:Math.max(1,Math.ceil((until-validNow())/1000));
  }
  function providerReady(platform){
    const retryAfterSeconds=providerDelaySeconds(platform);
    if(retryAfterSeconds!==null){
      const error=new RangeError('Provider rate limited this archive; wait before resuming.');
      error.code='ARCHIVE_PROVIDER_COOLDOWN';error.retryAfterSeconds=retryAfterSeconds;throw error;
    }
  }
  function cover(r,includeOperationProgress=false){
    // Small aggregate of the committed archive only. No additional source
    // request, raw game data, or inferred missing-game total.
    const totals=db.prepare("SELECT count(*) n,coalesce(sum(outcome='win'),0) wins,coalesce(sum(outcome='draw'),0) draws,coalesce(sum(outcome='loss'),0) losses,coalesce(sum(metadata_conflict=1),0) conflicts FROM career_archive_games WHERE job=?").get(r.id);
    const imported=totals.n,cursor=JSON.parse(r.cursor),retryAfterAt=retryUntil(r.platform);
    const complete=r.status==='complete'&&(r.platform!=='lichess'||currentLichessCursor(cursor,r.snapshot_at)&&cursor.terminal);
    let stage=r.status,work=null,traversal=null;
    if(r.platform==='lichess'){
      const traversedThrough=validEpoch(cursor.upper)?cursor.upper:null;
      stage=complete?'complete':retryAfterAt!==null?'provider-cooldown':r.status==='running'?'fetching-history':r.status;
      work={unit:'games',totalKnown:false,oldestScannedBoundaryAt:traversedThrough,snapshotAt:r.snapshot_at,
        lowerBoundAt:cursor.lower,meaning:'Provider does not supply an eligible-game total for this scan; the timestamp is a traversal boundary, not percent complete.'};
      const reconciled=!!cursor.reconciliationOf;
      traversal={method:cursor.traversal,cutoffAt:cursor.cutoffAt,terminalPageCommitted:cursor.terminal===true,
        ...(reconciled?{reconciliationOf:cursor.reconciliationOf,pendingReconciliation:!complete,
          confirmedGamesThisScan:db.prepare('SELECT count(*) n FROM career_archive_games WHERE job=? AND seen_generation=?').get(r.id,r.scan_generation).n}: {})};
    }else if(r.platform==='chess.com'){
      const total=Array.isArray(cursor.months)?cursor.months.length:null,processed=total===null?0:Math.min(cursor.index,total);
      stage=complete?'complete':retryAfterAt!==null?'provider-cooldown':r.status==='running'?(total===null?'fetching-archive-month-index':'fetching-archive-months'):r.status;
      work={unit:'months',totalKnown:total!==null,completed:processed,total,activeMonth:cursor.months?.[processed]??null,
        meaning:'Month count is provider work traversal, not a proportion of games; months may have many, few or unavailable games.'};
    }else work={unit:'local-input',totalKnown:false,committedSourceCursor:r.selection==='local-store'?r.local_cursor:null};
    const partial={committedGames:imported,wins:totals.wins,draws:totals.draws,losses:totals.losses,hasUsableStatistics:imported>0,
      scope:complete?'Committed games in the completed stated archive scope.':'Committed cached games only; incomplete until synchronization finishes. A full rescan may later prune retained games.'};
    const operationProgress=progressOf(r,{complete,work,partial,retryAfterAt});
    const timingText=operationProgress.etaSeconds===null?(complete?'':' Remaining completion time is unknown.'):complete?'':' Conditional estimated remaining time: about '+operationProgress.etaSeconds+' seconds (observed whole-month rate; provider work can vary).';
    const elapsedText=operationProgress.elapsedSeconds===null?'':' Elapsed wall time: '+operationProgress.elapsedSeconds+' seconds.';
    const lastText=operationProgress.lastProgressAt?' Last committed progress: '+operationProgress.lastProgressAt+'.':'';
    const partialText=imported>0?' Current committed results: '+partial.wins+' wins, '+partial.draws+' draws, '+partial.losses+' losses.' :'';
    const stepText=operationProgress.phase==='active'&&operationProgress.workStep?' Current work: '+operationProgress.workStep+'.':operationProgress.phase==='stalled'?' No committed progress within the configured provider-request deadline.':operationProgress.phase==='interrupted'?' The service was interrupted; resume the saved cursor.':'';
    const rateText=operationProgress.observedRatePerSecond===null?'':' Observed '+(operationProgress.unit==='months'?'month requests':'net new stored games')+' per active second: '+Number(operationProgress.observedRatePerSecond.toPrecision(3))+'.';
    const statusSummary=complete?'Archive scan finished. All eligible committed records are included.':
      r.status==='running'?'Import is running; committed statistics are available now.':
      r.status==='importing'?'Local import has not been marked finished.':
      r.error||'Import stopped; committed data and resume position are retained.';
    const progressText=work.unit==='months'&&work.totalKnown&&!complete?` ${work.completed}/${work.total} archive months processed.`:
      work.unit==='games'&&work.oldestScannedBoundaryAt!==null&&!complete?` History scan boundary: ${new Date(work.oldestScannedBoundaryAt).toISOString().slice(0,10)} (no known eligible-game total).`:'';
    const reconciliationText=traversal?.pendingReconciliation?` Full unfiltered recheck required for prior archive; ${traversal.confirmedGamesThisScan} games confirmed in this scan. Other retained games remain available in partial statistics until a successful reconciliation.`:'';
    return {source:r.platform,player:r.player,status:r.status,complete,imported,providerRecordsSeen:r.provider_seen,
      rejectedObservations:r.rejected,duplicateObservations:r.duplicate_records,pgnMetadataConflicts:totals.conflicts,snapshotAt:r.snapshot_at,lastCompletedAt:r.last_completed_at,selection:r.selection,
      dateBasis:r.platform==='lichess'?'game-created':r.platform==='chess.com'?'game-ended':'PGN headers / source metadata',retryAfterAt,
      cachePolicy:r.platform==='pgn'?'Local imports remain until explicitly deleted.':'A successful full rescan removes records no longer returned; incremental scans retain older cached games. A failed or paused rescan does not prune.',
      localCursor:r.local_cursor,sourceKind:r.platform==='pgn'?(r.selection==='local-store'?'local-store':'pgn'):null,
      ...(traversal?{historyTraversal:traversal}:{}),
      ...(includeOperationProgress?{operationProgress}:{}),
      progress:{stage,work,committedGames:imported,hasPartialStatistics:imported>0,providerRecordsSeen:r.provider_seen,
        rejectedObservations:r.rejected,duplicateObservations:r.duplicate_records,countersScope:'Cumulative record observations, including overlap and refresh; not a provider total.'},
      summary:`${statusSummary} ${imported} completed games committed; ${r.provider_seen} records encountered, ${r.rejected} rejected observations, ${r.duplicate_records} duplicate observations.${progressText}${reconciliationText}${includeOperationProgress?partialText+stepText+elapsedText+lastText+rateText+timingText:''}${!complete&&retryAfterAt!==null?` Provider cooldown until ${new Date(retryAfterAt).toISOString()}. Resume after the cooldown if the archive is stopped.`:''}`,
      ...(r.selection==='incremental-refresh'&&r.platform==='lichess'?{refreshNote:'Seven-day creation-time overlap; run a full refresh to discover older correspondence games that finished later.'}:{})};
  }
  function status(token){
    const r=row(token);return {kind:'career-history-job',jobToken:token,...cover(r,true),pollAfterSeconds:r.status==='running'?5:null,
      ...(r.platform!=='pgn'&&['paused','failed'].includes(r.status)?{canResume:true}:{})};
  }
  function cleanup(){
    db.prepare("DELETE FROM career_archive_jobs WHERE platform!='pgn' AND touched<? AND status!='running'").run(validNow()-ttlMs);
    pruneTiming();
  }
  // Retention must remove stored rows, not merely reject their expired
  // token. Sweep on open (after exclusive writer admission), every five
  // minutes while the helper lives, and when allocating another slot.
  let sweep;
  try{
    cleanup();
    sweep=setInterval(()=>{try{if(!closed)cleanup();}catch{/* Retry on the next sweep or allocation. */}},5*60_000);
    sweep.unref();
  }catch(error){try{db.close();}finally{writerLock?.close();}throw error;}
  function create(platform,player,cursor,selection,status,{parked=false}={}){
    cleanup();
    if(db.prepare('SELECT count(*) n FROM career_archive_jobs').get().n>=maxJobs)throw new RangeError('Archive storage has no free job slot; delete an unused archive.');
    if(parked&&db.prepare("SELECT count(*) n FROM career_archive_jobs WHERE status='paused' AND error=?").get(PARKED_START).n>=MAX_PARKED_STARTS)
      throw new RangeError('Archive has no free parked job slot.');
    const token=randomBytes(32).toString('base64url'),id=HASH(token),ts=validNow();
    db.prepare('INSERT INTO career_archive_jobs(id,platform,player,created,touched,status,cursor,snapshot_at,selection,error) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,platform,player,ts,ts,status,JSON.stringify(cursor),platform==='pgn'?null:platform==='lichess'?cursor.cutoffAt:ts,selection,parked?PARKED_START:null);
    return token;
  }
  const getGame=db.prepare('SELECT digest,forcing_moves,metadata_conflict FROM career_archive_games WHERE job=? AND gkey=?');
  const markSeen=db.prepare('UPDATE career_archive_games SET seen_generation=? WHERE job=? AND gkey=?');
  const removeGame=db.prepare('DELETE FROM career_archive_games WHERE job=? AND gkey=?');
  const upsert=db.prepare(`INSERT INTO career_archive_games(job,gkey,canonical,source,source_id,played_at,time_class,rated,color,outcome,opening_name,opening_key,eco,rating,opponent_rating,relative_rating,half_moves,own_moves,flagged,pgn,digest,seen_generation,forcing_moves,opening_eligible,opening_castled,endgame_reached,metadata_conflict,opponent_name,opponent_key)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const clockInsert=db.prepare('INSERT INTO career_archive_clocks(job,gkey,ply,san,phase,elapsed,remaining,trouble,relative_budget,reason) VALUES(?,?,?,?,?,?,?,?,?,?)');
  function admission(r,entry,g){
    const key=careerGameKey(g),existing=getGame.get(r.id,key);let digest=entryDigest(entry);
    if(existing?.digest===digest&&existing.forcing_moves!==null){markSeen.run(r.scan_generation,r.id,key);return 'duplicate';}
    if(g.source==='pgn'&&existing?.metadata_conflict===1)return 'duplicate';
    // Two anonymous PGNs with matching canonical moves/result but different
    // metadata are not two games, and neither annotation bundle is more
    // authoritative. Abstain on optional reported ratings/clocks/time-control/
    // termination/header-opening fields permanently for this cached record.
    let conflict=false,enriched=false;
    if(g.source==='pgn'&&existing&&existing.digest!==digest){
      const priorPgn=db.prepare('SELECT pgn FROM career_archive_games WHERE job=? AND gkey=?').get(r.id,key).pgn;
      const prior=parseFrame(framePgn(priorPgn)[0]);
      // A subsequent local PGN may provide formerly absent optional
      // observations. Merge only complementary metadata on the identical
      // canonical replay; an actual conflict still permanently abstains.
      const fields=['WhiteElo','BlackElo','TimeControl','Termination','Opening','ECO'];
      const present=v=>v!==undefined&&v!==null;
      const incompatible=(a,b)=>present(a)&&present(b)&&a!==b;
      conflict=fields.some(k=>incompatible(prior.headers[k],g.headers[k]))||
        prior.plies.some((m,i)=>incompatible(m.clockSeconds,g.plies[i]?.clockSeconds));
      if(!conflict){
        enriched=fields.some(k=>!present(prior.headers[k])&&present(g.headers[k]))||
          prior.plies.some((m,i)=>!present(m.clockSeconds)&&present(g.plies[i]?.clockSeconds));
        if(!enriched&&existing.forcing_moves!==null){markSeen.run(r.scan_generation,r.id,key);return 'duplicate';}
        const headers={...g.headers};
        for(const k of fields)if(!present(headers[k])&&present(prior.headers[k]))headers[k]=prior.headers[k];
        g={...g,headers,plies:g.plies.map((m,i)=>!present(m.clockSeconds)&&present(prior.plies[i]?.clockSeconds)?{...m,clockSeconds:prior.plies[i].clockSeconds}:m)};
        digest=entryDigest({...entry,pgn:careerRecordPgn(g)});
      }
    }
    if(conflict){
      g={...g,headers:{...g.headers},plies:g.plies.map(({clockSeconds,...move})=>move)};
      for(const field of ['WhiteElo','BlackElo','TimeControl','Termination','Opening','ECO'])delete g.headers[field];
    }
    if(g.source==='pgn'&&db.prepare("SELECT 1 FROM career_archive_games WHERE job=? AND canonical=? AND source!='pgn' LIMIT 1").get(r.id,g.id))return 'duplicate';
    if(g.source!=='pgn')db.prepare("DELETE FROM career_archive_games WHERE job=? AND canonical=? AND source='pgn'").run(r.id,g.id);
    if(existing)removeGame.run(r.id,key);
    const white=who(g.headers?.White)===who(r.player),color=white?'white':'black',turn=white?'w':'b';
    const outcome=g.result==='1/2-1/2'?'draw':white&&g.result==='1-0'||!white&&g.result==='0-1'?'win':'loss',op=opening(g);
    const own=rating(g.headers?.[white?'WhiteElo':'BlackElo']),opp=rating(g.headers?.[white?'BlackElo':'WhiteElo']);
    const opponent=archiveOpponentIdentity(g.headers?.[white?'Black':'White']);
    const at=archivePlayedTime(g),time=careerTimeClass(g).name,ownPlies=g.plies.filter(m=>m.turn===turn);
    const forcing=ownPlies.filter(m=>/[x+#]/.test(m.san)).length,openingEligible=g.startFen===DEFAULT_POSITION&&g.plies.length>=20,openingCastled=openingEligible&&ownPlies.some(m=>m.ply<=20&&/^O-O(?:-O)?[+#]?$/.test(m.san)),
      endgame=ownPlies.some(m=>careerPhase(m.ply,m.before)==='endgame')||careerPhase(g.plies.length,g.endFen)==='endgame';
    upsert.run(r.id,key,g.id,g.source,g.sourceId??null,at,time,g.source!=='pgn'&&typeof g.rated==='boolean'?Number(g.rated):null,color,outcome,
      op.name??null,op.key,op.eco,own,opp,own!==null&&opp!==null?opp-own:null,g.plies.length,ownPlies.length,flagged(g),careerRecordPgn(g),digest,r.scan_generation,forcing,Number(openingEligible),Number(openingCastled),Number(endgame),Number(!!conflict),opponent.display,opponent.key);
    for(const c of careerClockRows(g,turn)){
      clockInsert.run(r.id,key,c.ply,c.san,c.phase,c.elapsed,c.remainingBefore,c.inTrouble===null?null:Number(c.inTrouble),
        c.relativeBudget===null?null:c.relativeBudget*100,c.reason);
    }
    return conflict?'conflict':enriched?'enriched':'ok';
  }
  /** Atomic provider page or caller-owned local batch. Provider entries never
   * accept client metadata; all source IDs originate from official fetches. */
  function consume(r,{entries,rejected=0,raw=entries.length},cursor=null,checkpoint=null){
    let rejects=rejected,duplicates=0,committedAt;
    const result=tx(db,()=>{
      for(const e of entries){
        if(active?.id===r.id)active.controller.signal.throwIfAborted();
        if(e.sourceId&&e.source!=='pgn'){
          const key=e.source+':'+e.sourceId;
          const existing=getGame.get(r.id,key);
          if(existing?.digest===entryDigest(e)&&existing.forcing_moves!==null){markSeen.run(r.scan_generation,r.id,key);duplicates++;continue;}
        }
        let game;
        try{
          const result=normalizeCareerEntries([e]);
          if(result.games.length!==1||result.rejected.length||selectCareerGames({games:result.games,player:r.player}).games.length!==1){rejects++;continue;}
          game=result.games[0];
        }catch{rejects++;continue;}
        const result=admission(r,e,game);if(['duplicate','enriched'].includes(result))duplicates++;else if(result==='conflict'){duplicates++;rejects++;}
      }
      if(checkpoint&&db.prepare('SELECT local_cursor FROM career_archive_jobs WHERE id=?').get(r.id).local_cursor!==checkpoint.expected)throw new RangeError('Local archive cursor changed; reload status before retry.');
      db.prepare('UPDATE career_archive_jobs SET provider_seen=provider_seen+?,rejected=rejected+?,duplicate_records=duplicate_records+?,touched=?,cursor=coalesce(?,cursor),local_cursor=coalesce(?,local_cursor) WHERE id=?')
        .run(raw,rejects,duplicates,committedAt=validNow(),cursor?JSON.stringify(cursor):null,checkpoint?.next??null,r.id);
    });
    noteCommit(r.id,r.scan_generation,committedAt);return result;
  }
  function markComplete(id){
    let generation,completedAt;
    tx(db,()=>{
      const r=db.prepare('SELECT platform,selection,scan_generation,cursor,snapshot_at FROM career_archive_jobs WHERE id=?').get(id);
      if(r.platform==='lichess'){
        const c=JSON.parse(r.cursor);
        if(!currentLichessCursor(c,r.snapshot_at)||!c.terminal)throw Error('Cannot complete an unverified Lichess traversal.');
      }
      if(r.platform!=='pgn'&&r.selection==='full-public-scan')
        db.prepare('DELETE FROM career_archive_games WHERE job=? AND seen_generation<>?').run(id,r.scan_generation);
      generation=r.scan_generation;completedAt=validNow();
      db.prepare("UPDATE career_archive_jobs SET status='complete',last_completed_at=?,touched=?,error=NULL WHERE id=?").run(completedAt,completedAt,id);
    });
    noteCommit(id,generation,completedAt);
  }
  async function run(id,controller){
    const signal=controller.signal;let completed=false;
    try{
      for(;;){
        signal.throwIfAborted();
        const r=db.prepare('SELECT * FROM career_archive_jobs WHERE id=?').get(id),cursor=JSON.parse(r.cursor);
        if(r.platform==='lichess'){
          if(!currentLichessCursor(cursor,r.snapshot_at))throw Error('Unverified archive cursor');
          // A crash after the final page's transaction but before the final
          // reconciliation transaction needs no repeat provider fetch.
          if(cursor.terminal){markComplete(id);completed=true;break;}
          providerReady(r.platform);
          const started=mono();setStep(id,'fetching history page');
          const page=await lichessSyncPage({username:r.player,upper:cursor.upper,lower:cursor.lower,limit:cursor.limit,fetchImpl,signal,onPhase:()=>setStep(id,'reading and processing history page')});
          signal.throwIfAborted();setStep(id,'committing history page');
          if(page.complete){consume(r,page,{...cursor,terminal:true});finishSample(id,started);setStep(id,'finalizing archive');markComplete(id);completed=true;break;}
          if(page.oldest===null||page.oldest>cursor.upper)throw new Error('No progress');
          if(page.oldest===cursor.upper&&cursor.limit===200){
            consume(r,page);
            throw new Error('Timestamp page saturated');
          }
          const bound=page.oldest,limit=bound===cursor.upper?200:100;
          // The checkpoint travels with the committed page. Keep a marker
          // separately from the old upper/limit fields so a rollback binary
          // advancing a corrected cursor cannot later qualify that prefix.
          consume(r,page,{...cursor,upper:bound,limit,verifiedUpper:bound,verifiedLimit:limit});finishSample(id,started);
        }else{
          providerReady(r.platform);
          if(cursor.months===null){
            setStep(id,'fetching archive month index');
            const months=await chesscomArchiveList({username:r.player,fetchImpl,signal,onPhase:()=>setStep(id,'reading and processing archive month index')});
            signal.throwIfAborted();
            const indexAt=validNow();
            db.prepare('UPDATE career_archive_jobs SET cursor=?,touched=? WHERE id=?').run(JSON.stringify({months,index:0}),indexAt,id);
            noteCommit(id,r.scan_generation,indexAt);
            continue;
          }
          if(cursor.index>=cursor.months.length){setStep(id,'finalizing archive');markComplete(id);completed=true;break;}
          const month=cursor.months[cursor.index],prior=db.prepare('SELECT etag,modified FROM career_archive_months WHERE job=? AND month=?').get(id,month);
          const started=mono();setStep(id,'fetching archive month');
          const result=await chesscomSyncMonth({username:r.player,month,etag:prior?.etag,modified:prior?.modified,fetchImpl,signal,
            onPhase:()=>setStep(id,'reading and processing archive month'),onBatch:b=>{
              setStep(id,'committing archive batch');consume(r,b);setStep(id,'reading and processing archive month');
            }});
          signal.throwIfAborted();setStep(id,'committing archive month checkpoint');
          const monthAt=validNow();
          tx(db,()=>{
            if(!result.notModified)db.prepare('INSERT INTO career_archive_months(job,month,etag,modified,completed_at) VALUES(?,?,?,?,?) ON CONFLICT(job,month) DO UPDATE SET etag=excluded.etag,modified=excluded.modified,completed_at=excluded.completed_at').run(id,month,result.etag,result.modified,monthAt);
            db.prepare('UPDATE career_archive_jobs SET cursor=?,touched=? WHERE id=?').run(JSON.stringify({...cursor,index:cursor.index+1}),monthAt,id);
          });
          noteCommit(id,r.scan_generation,monthAt);finishSample(id,started,{notModified:result.notModified===true});
        }
        if(boundaryYield&&!closing&&!signal.aborted)await boundaryYield(true);
        await immediate();
      }
    }catch(e){
      if(!closed)try{
        if(Number.isSafeInteger(e?.retryDelayMs)&&e.retryDelayMs>0){
          const platform=db.prepare('SELECT platform FROM career_archive_jobs WHERE id=?').get(id).platform;
          noteProviderDelay(platform,e.retryDelayMs);
        }
        db.prepare("UPDATE career_archive_jobs SET status=?,error=?,touched=? WHERE id=? AND status='running'").run(signal.aborted?'paused':'failed',
          signal.aborted?'Synchronization paused; resume from the committed cursor.':String(e?.message)==='Timestamp page saturated'?'A provider timestamp exceeded the bounded overlapping page. Full coverage cannot be verified; committed data remains available.':errorReason(e),validNow(),id);
      }catch{/* A full filesystem may prevent writing the error row itself. row() reports interrupted instead of stranded running; cursor was transactional. */}
    }finally{
      // Only a successful archive completion can dispatch from here. A
      // timeout or failed provider stream is not a qualified handoff.
      // Retain logical ownership until an admitted short actually settles.
      try{if(boundaryYield&&!closing)await boundaryYield(completed&&!signal.aborted);}
      finally{if(active?.id===id)active=null;}
    }
  }
  function launch(id){
    if(active)throw new RangeError('One archive is already synchronizing. Wait or pause it.');
    const controller=new AbortController();
    db.prepare("UPDATE career_archive_jobs SET status='running',error=NULL,touched=? WHERE id=?").run(validNow(),id);
    const r=db.prepare('SELECT scan_generation FROM career_archive_jobs WHERE id=?').get(id),t=track(id,r.scan_generation);
    t.activeMs=0;t.samples=0;t.cacheHits=0;t.baselineImported=count(id);t.step=null;t.activityMono=mono();
    active={id,controller,promise:null};const work=run(id,controller);if(active?.id===id)active.promise=work;
  }
  function start({platform,username,permitted}={}, {defer=false}={}){
    if(permitted!==true||typeof defer!=='boolean')throw new TypeError('Explicit public completed-history permission is required.');
    const player=checkCareerProvider(platform,username);
    if(!defer){
      providerReady(platform);
      if(active)throw new RangeError('One archive is already synchronizing. Wait or pause it.');
    }
    const snapshot=validNow(),cursor=platform==='lichess'?lichessCursor(snapshot):{months:null,index:0};
    const token=create(platform,player,cursor,'full-public-scan','paused',{parked:defer});
    if(!defer)launch(row(token).id);
    return status(token);
  }
  function resume(token){
    const r=row(token);if(r.platform==='pgn')throw new TypeError('Use local append.');
    if(r.status==='complete'||r.status==='running')return status(token);
    const cursor=JSON.parse(r.cursor);
    if(!(r.platform==='lichess'&&currentLichessCursor(cursor,r.snapshot_at)&&cursor.terminal))providerReady(r.platform);
    if(active)throw new RangeError('One archive is already synchronizing. Wait or pause it.');
    launch(r.id);return status(token);
  }
  function refresh(token,{full=false}={}){
    const r=row(token);if(r.platform==='pgn'||r.status!=='complete'||typeof full!=='boolean'||active)throw new RangeError('Complete the current scan before refreshing.');
    providerReady(r.platform);
    const snapshot=validNow(),cursor=r.platform==='lichess'?lichessCursor(snapshot,full?0:Math.max(0,(r.snapshot_at??0)-SCAN_OVERLAP_MS)):{months:null,index:0};
    tx(db,()=>{
      db.prepare('UPDATE career_archive_jobs SET cursor=?,snapshot_at=?,selection=?,touched=?,scan_generation=scan_generation+1 WHERE id=?').run(JSON.stringify(cursor),snapshot,full?'full-public-scan':'incremental-refresh',snapshot,r.id);
      db.prepare('DELETE FROM career_archive_engine_checkpoints WHERE job=?').run(r.id);
      if(full&&r.platform==='chess.com')db.prepare('DELETE FROM career_archive_months WHERE job=?').run(r.id);
    });
    launch(r.id);return status(token);
  }
  function cancel(token){
    const r=row(token);
    if(r.platform==='pgn')throw new TypeError('Local imports stop naturally between batches.');
    if(r.status==='running'){active?.id===r.id&&active.controller.abort();
      db.prepare("UPDATE career_archive_jobs SET status='paused',error='Paused by user; resume the saved cursor.',touched=? WHERE id=?").run(validNow(),r.id);}
    return status(token);
  }
  function startLocal({player,permitted,sourceKind='pgn'}={}){
    if(permitted!==true||!['pgn','local-store'].includes(sourceKind))throw new TypeError('Explicit completed-game import permission and local source kind are required.');
    const token=create('pgn',validatePlayer(player),{},sourceKind==='local-store'?'local-store':'local-import','importing');return status(token);
  }
  function localRow(token){const r=row(token);if(r.platform!=='pgn'||r.status!=='importing')throw new RangeError('Choose an active local archive.');return r;}
  function appendPgn(token,pgn){
    const r=localRow(token);if(r.selection!=='local-import')throw new TypeError('Use a PGN-import archive, not the cursor-managed local store.');
    if(typeof pgn!=='string'||Buffer.byteLength(pgn)>CAREER_HISTORY_LIMITS.pgnBytes)throw new RangeError('Split local PGN into bounded batches or use a local stream.');
    const frames=framePgn(pgn);if(frames.length>CAREER_HISTORY_LIMITS.games)throw new RangeError('Split local PGN into bounded batches or use a local stream.');
    const entries=[];let rejected=0,plies=0,tokens=0;
    for(const frame of frames){
      tokens+=frame.moves.length;if(tokens>CAREER_HISTORY_LIMITS.plies*3)throw new RangeError('Local PGN move token budget exceeded.');
      try{const g=parseFrame(frame);if(!g.complete){rejected++;continue;}plies+=g.plies.length;entries.push({pgn:careerRecordPgn(g),source:'pgn'});}
      catch{rejected++;}
      if(plies>CAREER_HISTORY_LIMITS.plies)throw new RangeError('Local PGN half-move budget exceeded.');
    }
    consume(r,{entries,rejected,raw:frames.length});return status(token);
  }
  /** Trusted local archive path only; accepts already-normalized records and
   * replays their PGNs before admission. Optional monotonic source cursor is
   * committed in the same transaction as the batch. */
  function appendGames(token,games,opts={}){
    const r=localRow(token);if(r.selection!=='local-store')throw new TypeError('Use a cursor-managed local store archive.');
    if(!Array.isArray(games)||games.length>100)throw new RangeError('Choose a bounded local batch of up to 100 games.');
    let checkpoint=null;
    if(Object.keys(opts).length){
      if(Object.keys(opts).some(k=>!['expectedCursor','nextCursor'].includes(k))||!Number.isSafeInteger(opts.expectedCursor)||opts.expectedCursor<0||
         !Number.isSafeInteger(opts.nextCursor)||opts.nextCursor<=opts.expectedCursor||r.local_cursor!==opts.expectedCursor)throw new RangeError('Invalid or changed local cursor.');
      checkpoint={expected:opts.expectedCursor,next:opts.nextCursor};
    }else throw new TypeError('Provide the trusted local source cursor checkpoint.');
    const entries=[];let rejected=0,bytes=0;
    for(const g of games){
      try{const pgn=careerRecordPgn(g);bytes+=Buffer.byteLength(pgn);
        const e={pgn,source:g.source??'pgn',...(g.source!=='pgn'?{sourceId:g.sourceId,playedAt:g.playedAt,timeClass:g.timeClass,rated:g.rated}:{})};entries.push(e);
      }catch{rejected++;}
    }
    if(bytes>2*1024*1024)throw new RangeError('Split the local batch below 2 MiB.');
    consume(r,{entries,rejected,raw:games.length},null,checkpoint);return status(token);
  }
  function finishLocal(token){const r=localRow(token);markComplete(r.id);return status(token);}
  function resumeLocal(token){const r=row(token);if(r.platform!=='pgn')throw new TypeError('Choose a local archive.');
    tx(db,()=>{
      if(r.status==='complete'){
        db.prepare('DELETE FROM career_archive_engine_checkpoints WHERE job=?').run(r.id);
        db.prepare('UPDATE career_archive_jobs SET scan_generation=scan_generation+1 WHERE id=?').run(r.id);
      }
      db.prepare("UPDATE career_archive_jobs SET status='importing',touched=? WHERE id=?").run(validNow(),r.id);
    });return status(token);}
  function report(token,filters={}){
    const r=row(token);
    db.prepare('UPDATE career_archive_jobs SET touched=? WHERE id=?').run(validNow(),r.id);
    return buildArchiveCareerReport(db,r.id,r.player,filters,cover(r));
  }
  // All capability checks and aggregate reads share one database snapshot.
  // No touched writes, provider calls or engine work. Keep the raw nested reports internal.
  function compareLocalPair({leftArchive,rightArchive,scope}={}){
    const fail=(code,summary)=>({kind:'two-player-career-evidence',schemaVersion:1,status:'unavailable',code,summary});
    const unavailable=()=>fail('archive-pair-unavailable','Two independently available archive continuations are required.');
    if(!scope||!validEpoch(scope.from)||!validEpoch(scope.through)||scope.from>scope.through||
        scope.through-scope.from>366*DAY||!['chess.com','lichess'].includes(scope.source)||
        !Array.isArray(scope.timeClasses)||scope.timeClasses.length!==1||typeof scope.rated!=='boolean')
      return fail('explicit-scope-required','Select one provider, time class, rating status and a common UTC period no longer than 366 days.');
    if(closed||closing)return unavailable();
    const invalid='0'.repeat(43);
    const lookup=token=>{
      const shape=typeof token==='string'&&token.length===43&&TOKEN.test(token);
      let result=null;
      try{result=row(shape?token:invalid);}catch{}
      return shape?result:null;
    };
    const maxMs=120,deadline=performance.now()+maxMs;
    const step=fn=>{
      if(performance.now()>=deadline)throw Error('comparison-budget');
      const output=fn();
      if(performance.now()>=deadline)throw Error('comparison-budget');
      return output;
    };
    const limits={archiveGames:4000,selectedGames:1000,selectedClocks:16000};
    const workLimit=()=>fail('local-work-limit','The local prototype exceeded its combined comparison work budget. No truncated results were returned.');
    try{
      // Keep a contended file from spending the normal writer's three-second
      // lock budget. The archive connection is synchronous and restored below.
      db.exec('PRAGMA busy_timeout=0; BEGIN');
      const left=lookup(leftArchive),right=lookup(rightArchive);
      if(!left||!right||left.id===right.id)return unavailable();
      const same=(a,b)=>a&&b&&a.id===b.id&&a.scan_generation===b.scan_generation&&a.snapshot_at===b.snapshot_at&&
        a.last_completed_at===b.last_completed_at&&a.status===b.status&&a.selection===b.selection;
      let gameBudget=limits.archiveGames,cohortBudget=limits.selectedGames,clockBudget=limits.selectedClocks;
      const counts=[];
      for(const r of [left,right]){
        if(r.platform!==scope.source||r.status!=='complete'||r.selection!=='full-public-scan'||!validEpoch(r.snapshot_at)||r.snapshot_at<scope.through)
          return fail('scope-not-completed','Both archives need a completed full scan of the selected provider through the same end date.');
        const {where,params}=archiveGameFilter(r.id,scope);
        const select=' FROM career_archive_games WHERE '+where;
        const clocks=' FROM (SELECT job,gkey'+select+') g CROSS JOIN career_archive_clocks c ON c.job=g.job AND c.gkey=g.gkey';
        const n=step(()=>db.prepare('SELECT count(*) n FROM (SELECT 1 FROM career_archive_games WHERE job=? LIMIT ?)').get(r.id,gameBudget+1)).n;
        const selected=step(()=>db.prepare('SELECT count(*) n FROM (SELECT 1'+select+' LIMIT ?)').get(...params,cohortBudget+1)).n;
        const cn=step(()=>db.prepare('SELECT count(*) n FROM (SELECT 1'+clocks+' LIMIT ?)').get(...params,clockBudget+1)).n;
        if(n>gameBudget||selected>cohortBudget||cn>clockBudget)return workLimit();
        gameBudget-=n;cohortBudget-=selected;clockBudget-=cn;
        counts.push({r,n,selected,select,clocks,params});
      }
      const make=({r,n,selected,select,clocks,params})=>{
        const get=(query,...extra)=>step(()=>db.prepare(query).get(...params,...extra));
        const pool=get('SELECT count(*) games,count(played_at) datedGames,coalesce(sum(own_moves),0) moves,'+
          "coalesce(sum(outcome='win'),0) wins,coalesce(sum(outcome='draw'),0) draws,coalesce(sum(outcome='loss'),0) losses,count(rating) ratingCount"+select);
        if(pool.games!==selected)throw Error('comparison-count-drift');
        const point=(dir)=>get('SELECT played_at at,rating'+select+' AND rating IS NOT NULL ORDER BY played_at '+dir+',gkey '+dir+' LIMIT 1');
        const ratingSummary=scope.rated&&pool.ratingCount?{observations:pool.ratingCount,first:point('ASC'),latest:point('DESC')}:null;
        const raw=get('SELECT count(elapsed) moves,count(remaining) observedRemainingMoves,'+
          'count(DISTINCT CASE WHEN elapsed IS NOT NULL THEN c.gkey END) games,'+
          'count(DISTINCT CASE WHEN remaining IS NOT NULL THEN c.gkey END) observedClockGames'+clocks);
        const medianSeconds=raw.moves?get('SELECT avg(v) median FROM (SELECT elapsed v'+clocks+
          ' WHERE elapsed IS NOT NULL ORDER BY elapsed LIMIT ? OFFSET ?)',raw.moves%2?1:2,Math.floor((raw.moves-1)/2)).median:null;
        const clock={...raw,playerMoves:pool.moves,medianSeconds};
        // Compact projection carries exactly the same proof-bearing fields as
        // the archive report adapter, without constructing charts or skills.
        const cursor=JSON.parse(r.cursor),isLichess=r.platform==='lichess';
        const terminal=isLichess&&currentLichessCursor(cursor,r.snapshot_at)&&cursor.terminal===true;
        const complete=!isLichess||terminal;
        const archiveCoverage={source:r.platform,player:r.player,status:r.status,complete,imported:n,selection:r.selection,
          dateBasis:isLichess?'game-created':'game-ended',snapshotAt:r.snapshot_at,lastCompletedAt:r.last_completed_at,
          rejectedObservations:r.rejected,historyTraversal:isLichess?{terminalPageCommitted:terminal}:null,
          progress:{stage:complete?'complete':'unverified',committedGames:n,work:isLichess?{lowerBoundAt:cursor.lower}:null}};
        return {kind:'career-insights',schemaVersion:1,player:{name:r.player},filters:scope,archiveCoverage,overall:pool,
          coverage:{inputGames:n,eligibleGames:pool.games,datedGames:pool.datedGames},pools:pool.games?[{...pool,source:r.platform,
            timeClassOrigin:'provider',timeClass:scope.timeClasses[0],rated:scope.rated,clock,ratingSummary}]:[]};
      };
      const [leftReport,rightReport]=counts.map(make);
      const stable=same(left,lookup(leftArchive))&&same(right,lookup(rightArchive));
      return stable?step(()=>compareTwoCompletedCareerReports({leftReport,rightReport})):
        fail('archive-pair-changed','An archive changed during this read; retry with the same two continuations.');
    }catch(e){
      return e?.message==='comparison-budget'?workLimit():
        fail('archive-read-unavailable','The archive comparison could not be read safely. No comparison was returned.');
    }finally{
      try{db.exec('ROLLBACK');}catch{}
      try{db.exec('PRAGMA busy_timeout=3000');}catch{}
    }
  }
  function investigate(token,options={},policy={}){
    const r=row(token);
    db.prepare('UPDATE career_archive_jobs SET touched=? WHERE id=?').run(validNow(),r.id);
    return investigateArchiveCareer(db,r.id,r.player,cover(r),options,policy);
  }
  const filtersSource=options=>typeof options.filters?.source==='string';
  let activeOpponentSearch=false;
  function opponents(token,options={}){
    const r=row(token);
    return opponentResponse(r,options,discoverArchiveOpponents(db,r.id,options));
  }
  async function opponentsCooperative(token,options={},cancelled=()=>false){
    const r=row(token);
    if(activeOpponentSearch)throw new RangeError('Opponent lookup slot busy; retry the same search.');
    activeOpponentSearch=true;
    const deadline=performance.now()+5000;
    const verify=(boundary='read')=>{
      if(closing||cancelled()||performance.now()>deadline)throw new RangeError('Opponent lookup slot stopped; retry the same search.');
      if(boundary==='rank')return; // CPU-only slice; no archive read before the next verified read boundary.
      const current=row(token);
      if(current.id!==r.id||current.scan_generation!==r.scan_generation||current.snapshot_at!==r.snapshot_at||
         current.last_completed_at!==r.last_completed_at||current.status!==r.status||current.cursor!==r.cursor||
         current.local_cursor!==r.local_cursor||current.provider_seen!==r.provider_seen)
        throw new RangeError('Opponent lookup slot changed; retry with the same archive.');
    };
    try{
      verify();
      // In-progress imports keep using the synchronous partial path. A
      // completed fully indexed scope has no legitimate game writes except
      // a refresh, local resume, delete, or expiry; verify after every yield.
      const result=r.status==='complete'?
        await discoverArchiveOpponentsCooperative(db,r.id,options,verify):discoverArchiveOpponents(db,r.id,options);
      verify();
      return opponentResponse(r,options,result);
    }finally{activeOpponentSearch=false;}
  }
  function opponentResponse(r,options,result){
    db.prepare('UPDATE career_archive_jobs SET touched=? WHERE id=?').run(validNow(),r.id);
    const archiveCoverage=cover(r),partial=!archiveCoverage.complete||result.coverage.pendingGames>0||result.coverage.searchTruncated;
    return {...result,archiveCoverage,partial,
      ...(!archiveCoverage.complete&&!filtersSource(options)&&['exact-in-archive','no-match-in-scope'].includes(result.identityStatus)?{identityStatus:'partial',summary:'The archive is still importing. A unique match across sources is not established.'}:{}),
      ...(!archiveCoverage.complete?{nextOffset:null}:{})};
  }
  function opponentGames(token,options={}){
    const r=row(token),result=archiveOpponentGames(db,r.id,options);
    db.prepare('UPDATE career_archive_jobs SET touched=? WHERE id=?').run(validNow(),r.id);
    const archiveCoverage=cover(r);
    if(!archiveCoverage.complete&&!filtersSource(options)&&result.identityStatus!=='needs-confirmation')return {...result,archiveCoverage,identityStatus:'partial',totals:null,games:[],nextCursor:null,partial:true,summary:'The archive is still importing. A unique match across sources is not established.'};
    return {...result,archiveCoverage,partial:!archiveCoverage.complete||result.coverage.pendingGames>0,...(!archiveCoverage.complete?{nextCursor:null}:{})};
  }
  const engineSnapshot=r=>r.snapshot_at??r.last_completed_at??0;
  function engineProgress(token,filters={},positionFocus){
    const r=row(token);return {...archiveEngineProgress(db,r.id,filters,engineSnapshot(r),r.status==='complete',positionFocus),archiveRevision:r.scan_generation};
  }
  function recordEnginePage(token,{filters={},page,positionFocus,expectedArchiveRevision,expectedArchiveSnapshot}={}){
    return tx(db,()=>{
      const r=row(token);
      // The private helper and local runtime must name the revision/snapshot
      // captured before engine work. The only omission path is for trusted
      // direct in-process proof fixtures; it is not a network endpoint.
      if((expectedArchiveRevision!==undefined||expectedArchiveSnapshot!==undefined)&&
        (!Number.isSafeInteger(expectedArchiveRevision)||expectedArchiveRevision<1||!validEpoch(expectedArchiveSnapshot)||
        expectedArchiveRevision!==r.scan_generation||expectedArchiveSnapshot!==engineSnapshot(r)))
        throw new RangeError('Archive revision or snapshot changed; no measured page was committed.');
      return {...persistArchiveEnginePage(db,r.id,filters,engineSnapshot(r),r.status==='complete',page,positionFocus),archiveRevision:r.scan_generation};
    });
  }
  /** Private engine/sample route only. No raw data is returned by status/report.
   * Ordered by latest dates, then key. A bounded page is not a history cap. */
  function page(token,{filters={},limit=40,cursor=null}={}){
    const r=row(token),f=archiveGameFilter(r.id,filters);
    if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new RangeError('Choose 1–100 records per evidence page.');
    let where=f.where,args=f.params;
    if(cursor!==null){
      if(!cursor||Object.keys(cursor).some(k=>!['at','id'].includes(k))||cursor.at!==null&&!validEpoch(cursor.at)||typeof cursor.id!=='string'||cursor.id.length>160)throw new TypeError('Invalid evidence cursor.');
      if(cursor.at===null){where+=' AND played_at IS NULL AND gkey>?';args.push(cursor.id);}
      else{where+=' AND (played_at<? OR played_at IS NULL OR (played_at=? AND gkey>?))';args.push(cursor.at,cursor.at,cursor.id);}
    }
    const entries=[];let final=null,more=false,bytes=0;
    for(const g of db.prepare('SELECT pgn,source,source_id,played_at,time_class,rated,gkey FROM career_archive_games WHERE '+where+' ORDER BY played_at DESC,gkey LIMIT ?').iterate(...args,limit+1)){
      const size=Buffer.byteLength(g.pgn)+256;
      if(entries.length>=limit||bytes+size>2*1024*1024){more=true;break;}
      entries.push({pgn:g.pgn,source:g.source,sourceId:g.source_id,playedAt:g.played_at,timeClass:g.time_class,rated:g.rated===null?undefined:!!g.rated});
      bytes+=size;final={at:g.played_at,id:g.gkey};
    }
    return {kind:'career-archive-evidence',entries,nextCursor:more?final:null,player:r.player,filters,archiveCoverage:cover(r),archiveRevision:r.scan_generation,archiveSnapshot:engineSnapshot(r)};
  }
  function remove(token){const r=row(token);if(active?.id===r.id)throw new RangeError('Pause the running job before deleting it.');
    db.prepare('DELETE FROM career_archive_jobs WHERE id=?').run(r.id);timing.delete(r.id);return {kind:'career-history-deleted'};}
  function deleteLocalArchives(){
    const result=db.prepare("DELETE FROM career_archive_jobs WHERE platform='pgn'").run();pruneTiming();return {kind:'career-local-archives-deleted',deleted:result.changes};
  }
  async function waitForIdle(){while(active?.promise)await active.promise;}
  async function close(){
    if(closed||closing)return;closing=true;clearInterval(sweep);
    if(active){active.controller.abort();await waitForIdle();}
    closed=true;try{db.close();}finally{if(writerLock){try{writerLock.exec('ROLLBACK');}finally{writerLock.close();}}}
  }
  return {start,resume,refresh,cancel,status,report,compareLocalPair,investigate,opponents,opponentsCooperative,opponentGames,page,engineProgress,recordEnginePage,delete:remove,deleteLocalArchives,startLocal,appendPgn,appendGames,finishLocal,resumeLocal,waitForIdle,close,
    retryUntil,providerDelaySeconds,noteProviderDelay,setBoundaryYield,get busy(){return !!active;}};
}
