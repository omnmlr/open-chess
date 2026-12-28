/** Stage-2 evidence adapter; accepts trusted archive reports, never client payloads.
 * No jobs/imports/tokens/engine, and no claim of cross-player skill estimation. */
const PROVIDERS=new Set(['chess.com','lichess']);
const BASIS={'chess.com':'game-ended',lichess:'game-created'};
const CLASSES=new Set(['ultraBullet','bullet','blitz','rapid','classical','correspondence','daily']);
const SUPPORTED=new Set(['from','through','timeClasses','color','opening','rated','source','opponentRatingMin','opponentRatingMax','relativeOpponentRatingMin','relativeOpponentRatingMax','timeForfeitLoss']);
const count=n=>Number.isSafeInteger(n)&&n>=0;
const finiteRating=n=>Number.isSafeInteger(n)&&n>0&&n<=10000;
const epoch=n=>count(n)&&n<=Date.UTC(9999,11,31);
const handle=s=>typeof s==='string'&&/^[a-z0-9_-]{1,32}$/i.test(s.trim())?s.trim().toLowerCase():null;
const pct=(x,n)=>n?Math.round(10000*x/n)/100:null;
const safeOpening=s=>typeof s==='string'&&s.length<=160&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);
const unmeasuredHeadToHead=()=>({status:'not-measured',reason:'Separate aggregate reports do not identify shared games. Confirm encounters from source-backed game records, not matching handles alone.'});
const blocked=(code,summary)=>({kind:'two-player-career-evidence',schemaVersion:1,status:'unavailable',code,summary,headToHead:unmeasuredHeadToHead()});

function canonicalScope(f){
 if(!f||Object.getPrototypeOf(f)!==Object.prototype||Object.keys(f).some(k=>!SUPPORTED.has(k)))return null;
 if(!epoch(f.from)||!epoch(f.through)||f.from>f.through||!PROVIDERS.has(f.source)||!Array.isArray(f.timeClasses)||
    f.timeClasses.length!==1||!CLASSES.has(f.timeClasses[0])||typeof f.rated!=='boolean')return null;
 if(f.color!==undefined&&!['white','black'].includes(f.color)||f.opening!==undefined&&(!safeOpening(f.opening)||!f.opening.trim())||
    f.timeForfeitLoss!==undefined&&f.timeForfeitLoss!==true)return null;
 for(const [min,max,lower,upper] of [['opponentRatingMin','opponentRatingMax',1,10000],['relativeOpponentRatingMin','relativeOpponentRatingMax',-10000,10000]]){
  for(const k of [min,max])if(f[k]!==undefined&&(!Number.isInteger(f[k])||f[k]<lower||f[k]>upper))return null;
  if(f[min]!==undefined&&f[max]!==undefined&&f[min]>f[max])return null;
 }
 // Preserve every filter that constrains the cohort, and use a stable order.
 return Object.fromEntries([...SUPPORTED].filter(k=>f[k]!==undefined).map(k=>[k,k==='opening'?f[k].trim().normalize('NFC').toLowerCase():
  k==='timeClasses'?[f[k][0]]:f[k]]));
}
function outcomes(x){
 const valid=x&&['games','wins','draws','losses'].every(k=>count(x[k]))&&x.wins+x.draws+x.losses===x.games;
 return valid?{games:x.games,wins:x.wins,draws:x.draws,losses:x.losses}:null;
}
function point(x,scope){return x&&epoch(x.at)&&x.at>=scope.from&&x.at<=scope.through&&finiteRating(x.rating)?{at:x.at,rating:x.rating}:null;}
function clockEvidence(p,games){
 const c=p.clock;
 if(!c||![p.moves,c.playerMoves,c.moves,c.games,c.observedClockGames,c.observedRemainingMoves].every(count)||
    c.playerMoves!==p.moves||c.playerMoves>games*500||c.moves===0||c.moves>c.playerMoves||
    c.games===0||c.games>games||c.games>c.moves||c.observedClockGames>games||
    c.observedRemainingMoves>c.playerMoves||c.observedClockGames>c.observedRemainingMoves||
    !Number.isFinite(c.medianSeconds)||c.medianSeconds<0)return null;
 return {observedMoves:c.moves,observedGames:c.games,selectedPlayerMoves:c.playerMoves,
  observedPreMoveClockGames:c.observedClockGames,medianSeconds:c.medianSeconds};
}
function side(report,scope){
 const total=outcomes(report.overall),p=report.pools[0],pool=outcomes(p);
 if(!total||!pool||Object.keys(pool).some(k=>pool[k]!==total[k])||report.coverage?.eligibleGames!==pool.games||report.coverage.inputGames!==report.archiveCoverage.imported||
    report.coverage.datedGames!==pool.games||report.overall.datedGames!==pool.games||report.archiveCoverage.imported<pool.games)return null;
 const ratings=p.ratingSummary,first=point(ratings?.first,scope),latest=point(ratings?.latest,scope);
 const ratingSnapshots=scope.rated&&count(ratings?.observations)&&ratings.observations>0&&ratings.observations<=pool.games&&first&&latest&&first.at<=latest.at?
   {recordedSnapshots:ratings.observations,first,latest,meaning:'Source-reported snapshots within each player’s selected period; dates may differ and exact pre/post-game basis is not established.'}:null;
 return {player:handle(report.archiveCoverage.player),outcomes:{...pool,scorePercent:pct(pool.wins+pool.draws/2,pool.games)},
  coverage:{archiveComplete:true,sourceSnapshotAt:report.archiveCoverage.snapshotAt,committedArchiveGames:report.archiveCoverage.imported,selectedDatedGames:pool.games,archiveCumulativeRejectedObservations:count(report.archiveCoverage.rejectedObservations)?report.archiveCoverage.rejectedObservations:null},
  ratingSnapshots,clockObservation:clockEvidence(p,pool.games)};
}

export function compareTwoCompletedCareerReports({leftReport,rightReport}={}){
 if(![leftReport,rightReport].every(r=>r?.kind==='career-insights'&&r.schemaVersion===1&&r.archiveCoverage&&Array.isArray(r.pools)))
  return blocked('trusted-completed-reports-required','Use two internally verified career-token reports; caller-supplied reports are not accepted by the service.');
 const leftScope=canonicalScope(leftReport.filters),rightScope=canonicalScope(rightReport.filters);
 if(!leftScope||!rightScope)
  return blocked('explicit-scope-required','Select an explicit date range, provider, one time class and one rated or casual status on both archives.');
 if(JSON.stringify(leftScope)!==JSON.stringify(rightScope))
  return blocked('different-filters','The two reports do not use the same provider, time class, rating status, date range and optional cohort filters.');
 const scope=leftScope;
 const reports=[leftReport,rightReport];
 if(!reports.every(r=>r.archiveCoverage.source===scope.source&&r.archiveCoverage.dateBasis===BASIS[scope.source]&&
    r.archiveCoverage.complete===true&&r.archiveCoverage.status==='complete'&&epoch(r.archiveCoverage.snapshotAt)&&
    r.archiveCoverage.snapshotAt>=scope.through&&epoch(r.archiveCoverage.lastCompletedAt)&&
    r.archiveCoverage.lastCompletedAt>=r.archiveCoverage.snapshotAt&&count(r.archiveCoverage.imported)&&
    r.archiveCoverage.progress?.stage==='complete'&&r.archiveCoverage.progress.committedGames===r.archiveCoverage.imported))
  return blocked('scope-not-completed','Both provider scans must be complete through the requested end date on the same date basis. Existing partial results do not justify a comparison.');
 // Both adapters retain earlier cached records after an incremental refresh.
 // Only a successful full rescan reconciles games no longer returned.
 if(!reports.every(r=>r.archiveCoverage.selection==='full-public-scan'))
  return blocked('provider-window-not-established','An incremental refresh retains older cached games even if the provider no longer returns them. A current full scan on both sources is required for this comparison.');
 if(scope.source==='lichess'&&!reports.every(r=>r.archiveCoverage.historyTraversal?.terminalPageCommitted===true&&
    epoch(r.archiveCoverage.progress.work?.lowerBoundAt)&&r.archiveCoverage.progress.work.lowerBoundAt<=scope.from))
  return blocked('provider-window-not-established','Lichess needs a completed full scan with a known creation-time traversal covering the selected window; an incremental cache alone does not prove this scope.');
 if(!reports.every(r=>handle(r.archiveCoverage.player)&&handle(r.archiveCoverage.player)===handle(r.player?.name)))
  return blocked('unverified-player-identity','Both internal reports must identify their source accounts consistently.');
 if(handle(leftReport.archiveCoverage.player)===handle(rightReport.archiveCoverage.player))
  return blocked('same-provider-account','Both reports identify the same provider account. Use cohort comparison for two groups from one player.');
 if(reports.some(r=>r.pools.length===0))
  return blocked('empty-selected-pool','At least one completed archive has no games in the selected pool and period.');
 if(!reports.every(r=>r.pools.length===1&&r.pools[0]?.source===scope.source&&r.pools[0]?.timeClassOrigin==='provider'&&r.pools[0]?.timeClass===scope.timeClasses[0]&&r.pools[0]?.rated===scope.rated))
  return blocked('different-or-mixed-pools','The stored cohorts must both come from one matching provider-defined pool.');
 const left=side(leftReport,scope),right=side(rightReport,scope);
 if(!left||!right||left.outcomes.games===0||right.outcomes.games===0)
  return blocked('inconsistent-cohort-evidence','The selected game counts or coverage could not be reconciled from the two reports.');
 return {kind:'two-player-career-evidence',schemaVersion:1,status:'descriptive',scope:{...scope,dateBasis:BASIS[scope.source]},
  left,right,headToHead:unmeasuredHeadToHead(),
  limitations:[
   'These are two separate observed game samples. Equal or unequal sample counts never establish equal skill, superiority or causality.',
   'Opponent mix, exact initial time and increment, colors, openings and game selection can differ. No matched-strength, clock or cross-player rating deltas are reported.',
   'Ratings are source-reported snapshots taken on potentially different dates, not a fresh skill estimate. Missing ratings and clock observations remain unavailable.',
   'Completed scan means complete for its stated provider scope, not a guarantee that unobserved or rejected games were eligible. Archive rejected observations are cumulative across attempts and refreshes, may repeat, and are not unique or selected-window counts.'
  ]};
}
