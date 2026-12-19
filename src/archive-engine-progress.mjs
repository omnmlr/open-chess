/** Private trusted-engine ledger. The MCP model never supplies scores or
 * records; only the server that ran Stockfish can write a measured page. */
import {createHash} from 'node:crypto';
import {archiveGameFilter} from './career-archive-report.mjs';
import {readCareerEngineEvidence} from './career-engine.mjs';
import {normalizePositionFocus,matchingClockBand,focusLedgerSql} from './career-position-focus.mjs';
import {wilson95} from './evidence-model.mjs';
import {framePgn,parseFrame} from './history.mjs';
import {playedExchangeFact,playedReplyFact} from './career-pattern-facts.mjs';
import {careerPhase} from './career-clocks.mjs';
import {flagSummary} from './career-coaching-evidence.mjs';
import {collectPatternCounts} from './career-pattern-summary.mjs';

const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const number=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
function keyFor(filters,focus){
  const pairs=Object.entries(filters??{}).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,k==='timeClasses'?[...v].sort():v]);
  return createHash('sha256').update(JSON.stringify(focus?[pairs,focus]:pairs)).digest('hex');
}
const cursorText=cursor=>cursor==null?null:JSON.stringify({at:cursor.at,id:cursor.id});
const round=x=>x==null?null:Math.round(x*1000)/1000;
const motifs=new Set(['fork-geometry','absolute-pin-geometry','king-skewer-geometry','discovered-check','double-check','checkmate']);
const uci=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const vcp=x=>x==null||number(x,-100000,100000);
const vmate=x=>x==null||integer(x,-1000,1000)&&x!==0;
const vexpected=x=>x==null||number(x,0,1);
const cursorValid=x=>x==null||x&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length===2&&Object.hasOwn(x,'at')&&Object.hasOwn(x,'id')&&(x.at===null||integer(x.at,0,Date.UTC(9999,11,31)))&&typeof x.id==='string'&&x.id.length>0&&x.id.length<=160;

export function makeArchiveEnginePage({games,player,receipt,cursor=null,nextCursor=null}){
  const observations=readCareerEngineEvidence(receipt,{games,player});
  const rows=[];
  for(const [key,findings] of observations)for(const x of findings){
    rows.push({key,ply:x.ply,phase:x.phase,final:x.finalPosition===true,cpLoss:Number.isFinite(x.cpLoss)?x.cpLoss:null,
      expectedLoss:Number.isFinite(x.expectedScoreLoss)?x.expectedScoreLoss:null,mateOpportunity:x.mateInOneOpportunity===true,mateHandled:x.mateInOneHandled===true,
      evidenceVersion:3,playedExchange:x.playedExchange??null,actualReplyMotifs:x.actualReplyMotifs??null,bestCp:Number.isFinite(x.bestCp)?x.bestCp:null,bestMate:Number.isFinite(x.bestMate)?x.bestMate:null,
      bestExpected:Number.isFinite(x.bestExpected)?x.bestExpected:null,playedCp:Number.isFinite(x.playedCp)?x.playedCp:null,
      playedMate:Number.isFinite(x.playedMate)?x.playedMate:null,playedExpected:Number.isFinite(x.playedExpected)?x.playedExpected:null,
      bestUci:x.bestUci??null,motifCandidates:x.motifCandidates??[],immediateDefenseFailure:x.immediateDefenseFailure??null});
  }
  return {cursor,nextCursor,engine:receipt.engine??'unspecified Stockfish',nodes:receipt.requestedNodesPerSearch,rows,
    positionFocus:receipt.positionFocus??null,scan:{scannedGames:receipt.selectedGames,matchingGames:receipt.gamesWithEligiblePositions,matchingDecisionPositions:receipt.eligibleDecisionPositions,sampledDecisionPositions:receipt.measuredMoves},
    advance:receipt.selectedGames===games.length&&receipt.errors===0&&receipt.measuredMoves===receipt.plannedDecisionPositions&&(receipt.attemptedFinalPositions??receipt.measuredFinalPositions)===receipt.plannedFinalPositions&&['position-budget','selected-positions-finished','selected-positions-partial','no-matching-positions'].includes(receipt.stopReason)};
}

export function initArchiveEngineProgress(db){
  db.exec(`CREATE TABLE IF NOT EXISTS career_archive_engine_positions(
    job TEXT NOT NULL,gkey TEXT NOT NULL,ply INTEGER NOT NULL,engine TEXT NOT NULL,nodes INTEGER NOT NULL,phase TEXT NOT NULL,
    final INTEGER NOT NULL,cp_loss REAL,expected_loss REAL,mate_opportunity INTEGER NOT NULL,mate_handled INTEGER NOT NULL,
    evidence_version INTEGER NOT NULL DEFAULT 1,best_cp REAL,best_mate INTEGER,best_expected REAL,played_cp REAL,played_mate INTEGER,played_expected REAL,best_uci TEXT,motifs_json TEXT,immediate_defense_failure INTEGER,
    exchange_plies INTEGER,exchange_material_cp INTEGER,exchange_truncated INTEGER,reply_motifs_json TEXT,
    PRIMARY KEY(job,gkey,ply,engine,nodes),FOREIGN KEY(job,gkey) REFERENCES career_archive_games(job,gkey) ON DELETE CASCADE
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS career_archive_engine_checkpoints(
    job TEXT NOT NULL REFERENCES career_archive_jobs(id) ON DELETE CASCADE,cohort TEXT NOT NULL,snapshot INTEGER NOT NULL,
    cursor TEXT,done INTEGER NOT NULL,pages INTEGER NOT NULL,
    scanned_games INTEGER,matching_games INTEGER,matching_decisions INTEGER,sampled_decisions INTEGER,
    PRIMARY KEY(job,cohort)
  ) WITHOUT ROWID;`);
  // Existing pilot archives lack these optional facts. Preserve all measured
  // rows, mark them legacy and never reinterpret absent data as zero.
  const columns=new Set(db.prepare('PRAGMA table_info(career_archive_engine_positions)').all().map(c=>c.name));
  const migrations={evidence_version:'INTEGER NOT NULL DEFAULT 1',best_cp:'REAL',best_mate:'INTEGER',best_expected:'REAL',played_cp:'REAL',played_mate:'INTEGER',played_expected:'REAL',best_uci:'TEXT',motifs_json:'TEXT',immediate_defense_failure:'INTEGER',exchange_plies:'INTEGER',exchange_material_cp:'INTEGER',exchange_truncated:'INTEGER',reply_motifs_json:'TEXT'};
  for(const [column,definition] of Object.entries(migrations))if(!columns.has(column))db.exec('ALTER TABLE career_archive_engine_positions ADD COLUMN '+column+' '+definition);
  const checkpoints=new Set(db.prepare('PRAGMA table_info(career_archive_engine_checkpoints)').all().map(c=>c.name));
  for(const c of ['scanned_games','matching_games','matching_decisions','sampled_decisions'])if(!checkpoints.has(c))db.exec('ALTER TABLE career_archive_engine_checkpoints ADD COLUMN '+c+' INTEGER');
}

/** Compact, compatible sampled evidence for existing player-profile fields.
 * SQL computes this over the durable selected cohort, not the latest page.
 * Missing legacy facts abstain. Never combine unlike engine profiles. */
function measuredObservations(db,{where,params},group){
  const cte=`WITH matched AS (
    SELECT e.*,g.outcome,g.flagged,c.trouble,c.remaining FROM career_archive_engine_positions e
    JOIN (SELECT job,gkey,outcome,flagged FROM career_archive_games WHERE ${where}) g ON g.job=e.job AND g.gkey=e.gkey
    LEFT JOIN career_archive_clocks c ON c.job=e.job AND c.gkey=e.gkey AND c.ply=e.ply
    WHERE e.engine=? AND e.nodes=?
  ) `,args=[...params,group.engine,group.nodes];
  const run=(sql,extra=[])=>db.prepare(cte+sql).all(...args,...extra);
  const pct=(n,d)=>d?round(100*n/d):null,ci=(n,d)=>{const x=wilson95(n,d);return x?[round(100*x.lower),round(100*x.upper)]:null;};
  // Only exact CP comparisons enter these denominators. The clock rows
  // independently report pressure with their natural per-control threshold.
  const slices=run(`SELECT bucket,count(*) AS moves,count(DISTINCT gkey) games,sum(cp_loss>=100) AS largeLosses,
    avg(CASE WHEN rn IN ((n+1)/2,(n+2)/2) THEN cp_loss END) AS medianCpLoss
    FROM (
      SELECT bucket,gkey,cp_loss,row_number() OVER(PARTITION BY bucket ORDER BY cp_loss) rn,count(*) OVER(PARTITION BY bucket) n
      FROM (
        SELECT 'overall' bucket,gkey,cp_loss FROM matched WHERE final=0 AND cp_loss IS NOT NULL
        UNION ALL SELECT phase,gkey,cp_loss FROM matched WHERE final=0 AND cp_loss IS NOT NULL
        UNION ALL SELECT CASE trouble WHEN 1 THEN 'trouble' WHEN 0 THEN 'not-trouble' END,gkey,cp_loss FROM matched WHERE final=0 AND cp_loss IS NOT NULL AND trouble IS NOT NULL
      )
    ) GROUP BY bucket`);
  const slice=bucket=>{const a=slices.find(x=>x.bucket===bucket);return a?{games:a.games,moves:a.moves,largeLosses:a.largeLosses,largeLossPercentage:pct(a.largeLosses,a.moves),medianCpLoss:round(a.medianCpLoss)}:{games:0,moves:0,largeLosses:0,largeLossPercentage:null,medianCpLoss:null};};
  const mate=run(`SELECT count(*) games,coalesce(sum(mate_handled=1),0) handled FROM
    (SELECT mate_handled,row_number() OVER(PARTITION BY gkey ORDER BY ply) rn FROM matched WHERE final=0 AND mate_opportunity=1) WHERE rn=1`)[0];
  const outcomes=run(`SELECT outcome,
      count(DISTINCT CASE WHEN final=0 AND (best_cp>=200 OR best_mate>0) THEN gkey END) favorable,
      count(DISTINCT CASE WHEN final=0 AND (best_cp<=-200 OR best_mate<0) THEN gkey END) unfavorable,
      count(DISTINCT CASE WHEN final=0 AND best_cp<0 AND best_cp>=-150 THEN gkey END) modest_deficit,
      count(DISTINCT CASE WHEN final=0 AND (best_cp>=200 OR best_mate>0) AND flagged=1 THEN gkey END) flagged_earlier,
      count(DISTINCT CASE WHEN final=1 AND (best_cp IS NOT NULL OR best_mate IS NOT NULL) AND flagged=1 THEN gkey END) flagged_evaluated,
      count(DISTINCT CASE WHEN final=1 AND (best_cp>=200 OR best_mate>0) AND flagged=1 THEN gkey END) flagged_favorable,
      count(DISTINCT CASE WHEN final=1 AND (best_cp<=-200 OR best_mate<0) AND flagged=1 THEN gkey END) flagged_losing,
      count(DISTINCT CASE WHEN final=1 AND best_cp>-200 AND best_cp<200 AND flagged=1 THEN gkey END) flagged_competitive,
      count(DISTINCT CASE WHEN final=0 AND ((best_cp>=200 OR best_mate>0) AND (played_cp<200 OR played_mate<0) OR (best_cp>-200 AND best_cp<200) AND (played_cp<=-200 OR played_mate<0)) AND (cp_loss>=100 OR expected_loss>=0.1 OR best_mate>0 AND coalesce(played_mate,0)<=0 OR played_mate<0 AND coalesce(best_mate,0)>=0) THEN gkey END) practical_loss_games,
      count(DISTINCT CASE WHEN final=0 AND (best_cp>=200 OR best_mate>0) AND (played_cp<200 OR played_mate<0) AND (cp_loss>=100 OR expected_loss>=0.1 OR best_mate>0 AND coalesce(played_mate,0)<=0 OR played_mate<0 AND coalesce(best_mate,0)>=0) THEN gkey END) favorable_deteriorated_games
    FROM matched GROUP BY outcome`);
  const outcome=(kind,o)=>outcomes.find(x=>x.outcome===o)?.[kind]??0;
  const rec=kind=>{const wins=outcome(kind,'win'),draws=outcome(kind,'draw'),losses=outcome(kind,'loss'),games=wins+draws+losses,p=games?(wins+.5*draws)/games:null,d=games?Math.sqrt(Math.log(40)/(2*games)):null;return {games,wins,draws,losses,scorePercentage:pct(wins+.5*draws,games),winPercentage:pct(wins,games),winInterval95:ci(wins,games),scoreInterval95:games?[round(100*Math.max(0,p-d)),round(100*Math.min(1,p+d))]:null};};
  const winning=rec('favorable'),unfavorable=rec('unfavorable'),modest=rec('modest_deficit'),finalEvaluated=outcome('flagged_evaluated','loss'),finalFavorable=outcome('flagged_favorable','loss');
  const patterns=collectPatternCounts(run,' FROM matched e WHERE 1=1',[],60,{archiveMatched:true});
  const totalFlags=db.prepare('SELECT count(*) n FROM career_archive_games WHERE '+where+" AND flagged=1 AND outcome='loss'").get(...params).n;
  return {terminalFlagContext:flagSummary(totalFlags,{alreadyLosing:outcome('flagged_losing','loss'),competitive:outcome('flagged_competitive','loss'),favorable:finalFavorable}),
    // A game appears in one outcome group; disjoint by actual final result.
    gamesWithPracticalLoss:outcomes.reduce((n,x)=>n+x.practical_loss_games,0),gamesWithFavorableDeterioration:outcomes.reduce((n,x)=>n+x.favorable_deteriorated_games,0),
    patterns,medianCpLoss:slice('overall').medianCpLoss,underTimeTrouble:slice('trouble'),outsideTimeTrouble:slice('not-trouble'),
    byPhase:Object.fromEntries(['opening','middle','endgame'].map(p=>[p,slice(p)])),
    winningPositionGames:winning.games,winningPositionOutcomes:winning,earlierDisadvantageGames:unfavorable.games,earlierDisadvantageOutcomes:unfavorable,
    recoverableDisadvantageGames:modest.games,recoverableDisadvantageOutcomes:modest,
    flaggedAfterEarlierAdvantage:outcome('flagged_earlier','loss'),flaggedFinalPositionsMeasured:finalEvaluated,flaggedWithFinalPositionAdvantage:finalFavorable,
    flaggedFinalPositionAdvantageRate:pct(finalFavorable,finalEvaluated),
    mateInOne:{games:mate.games,handled:mate.handled,missed:mate.games-mate.handled,handledPercentage:pct(mate.handled,mate.games),interval95:ci(mate.handled,mate.games),
      definition:'First sampled exact legal mate-in-one opportunity per completed game.'},
    evidenceStatus:'measured-sample',method:'Durable sampled completed-game evidence from the single recorded engine/search-budget profile. Exact CP comparisons and observed clock joins only; earlier favorable estimates do not guarantee wins. Intervals are descriptive; repeated positions/games and sample selection may limit interpretation.'};
}

export function archiveEngineProgress(db,job,filters,snapshot,ready,positionFocus){
  const focus=normalizePositionFocus(positionFocus),{where,params}=archiveGameFilter(job,filters),cohort=keyFor(filters,focus);
  const saved=db.prepare('SELECT snapshot,cursor,done,pages,scanned_games,matching_games,matching_decisions,sampled_decisions FROM career_archive_engine_checkpoints WHERE job=? AND cohort=?').get(job,cohort);
  const current=saved?.snapshot===snapshot?saved:null;
  const count=db.prepare('SELECT count(*) AS games FROM career_archive_games WHERE '+where).get(...params).games;
  const selected='(SELECT gkey FROM career_archive_games WHERE '+where+')';
  const f=focusLedgerSql(focus),base=` FROM career_archive_engine_positions e${focus?' LEFT JOIN career_archive_clocks c ON c.job=e.job AND c.gkey=e.gkey AND c.ply=e.ply':''} WHERE e.job=? AND e.gkey IN ${selected}${f.sql}`,args=[job,...params,...f.params];
  const groups=db.prepare(`SELECT engine,nodes,count(DISTINCT e.gkey) AS games,sum(final=0) AS moves,sum(final=1) AS finalPositions,count(cp_loss) AS comparableMoves,
    avg(cp_loss) AS meanCpLoss,sum(cp_loss>=100) AS largeLosses,count(expected_loss) AS expectedScoreComparableMoves,avg(expected_loss) AS meanExpectedScoreLoss,
    count(CASE WHEN best_cp IS NOT NULL OR best_mate IS NOT NULL THEN 1 END) AS rootEvaluationPositions,
    count(CASE WHEN evidence_version>=2 THEN 1 END) AS enrichedPositions,
    count(DISTINCT CASE WHEN immediate_defense_failure=1 THEN e.gkey END) AS failedImmediateDefenseGames,
    count(DISTINCT CASE WHEN mate_opportunity THEN e.gkey END) AS mateOpportunityGames,count(DISTINCT CASE WHEN mate_opportunity AND NOT mate_handled THEN e.gkey END) AS missedMateGames
    ${base} GROUP BY engine,nodes ORDER BY engine,nodes`).all(...args)
    .map(x=>({...x,meanCpLoss:round(x.meanCpLoss),meanExpectedScoreLoss:round(x.meanExpectedScoreLoss),meanExpectedScoreLossPoints:x.meanExpectedScoreLoss==null?null:round(100*x.meanExpectedScoreLoss),largeLosses:x.largeLosses??0}));
  const measured=db.prepare(`SELECT count(DISTINCT e.gkey) AS games ${base}`).get(...args).games;
  const uniqueMeasuredDecisions=groups.length<=1?(groups[0]?.moves??0):db.prepare(`SELECT count(*) n FROM (SELECT e.gkey,e.ply ${base} AND e.final=0 GROUP BY e.gkey,e.ply)`).get(...args).n;
  const seen=column=>current?current[column]??null:0,scanned=seen('scanned_games'),matching=seen('matching_games'),decisions=seen('matching_decisions'),sampled=seen('sampled_decisions');
  const observations=!focus&&groups.length===1?measuredObservations(db,{where,params},groups[0]):null;
  return {kind:'career-engine-progress',ready:ready===true,archiveSnapshot:snapshot,positionFocus:focus,selectedGames:count,measuredGames:measured,uniqueMeasuredDecisions,completedPages:current?.pages??0,
    completedScannedGames:scanned,matchingGamesSeen:matching,matchingDecisionsSeen:decisions,sampledDecisionsInScan:sampled,
    nextCursor:current?.cursor?JSON.parse(current.cursor):null,finishedPageScan:current?.done===1||ready===true&&count===0,groups,observations,
    summary:ready&&count===0?'No eligible completed games match this engine selection.':`${measured} of ${count} selected games have at least one recorded engine observation${focus?' matching the position focus':''}. ${scanned===null?'Older checkpoints have no recorded scan counts.':`${scanned} games scanned; ${matching} had matching decisions (${sampled} of ${decisions} encountered decisions sampled).`} ${ready?(current?.done===1?(focus&&decisions===0?'The page scan found no matching positions.':'The bounded page scan has finished.'):'Continue the next bounded page as needed.'):'Wait for the completed archive before beginning a resumable engine scan.'}`,
    limitation:'Each page samples a bounded set of moves per game. Page-scan completion is not exhaustive analysis of all moves. Different engine/search budgets are reported separately. Refreshing a history resets the page cursor; unchanged measurements are retained, removed/changed games discard their evidence.'};
}

/** Called solely from the private helper together with its own transaction.
 * An invalid, stale or out-of-order page cannot advance the checkpoint. */
export function persistArchiveEnginePage(db,job,filters,snapshot,ready,page,positionFocus){
  const focus=normalizePositionFocus(positionFocus),{where,params}=archiveGameFilter(job,filters),cohort=keyFor(filters,focus);
  if(!ready||!integer(snapshot,0,Date.UTC(9999,11,31))||!page||!cursorValid(page.cursor)||!cursorValid(page.nextCursor)||
     typeof page.engine!=='string'||page.engine.length<1||page.engine.length>120||/[\x00-\x1f\x7f]/.test(page.engine)||
     !integer(page.nodes,1000,100000)||!Array.isArray(page.rows)||page.rows.length>16||typeof page.advance!=='boolean')throw new TypeError('Invalid measured engine page.');
  const progress=archiveEngineProgress(db,job,filters,snapshot,ready,focus);
  if(progress.finishedPageScan||cursorText(progress.nextCursor)!==cursorText(page.cursor))throw new RangeError('Use the current engine page checkpoint.');
  if(page.advance&&cursorText(page.cursor)===cursorText(page.nextCursor)&&page.nextCursor!==null)throw new RangeError('Engine page cursor did not advance.');
  if(JSON.stringify(normalizePositionFocus(page.positionFocus))!==JSON.stringify(focus))throw new TypeError('Measured page has a different position focus.');
  const scan=page.scan;let pageKeys=null;
  if(focus&&!scan)throw new TypeError('A focused engine page requires scan coverage.');
  if(scan){
    if(!integer(scan.scannedGames,1,100)||!integer(scan.matchingGames,0,scan.scannedGames)||!integer(scan.matchingDecisionPositions,scan.matchingGames,1000*scan.scannedGames)||
       scan.matchingGames===0&&scan.matchingDecisionPositions!==0||!integer(scan.sampledDecisionPositions,0,scan.matchingDecisionPositions)||scan.sampledDecisionPositions!==page.rows.filter(x=>x?.final===false).length||
       page.advance&&progress.completedScannedGames!==null&&progress.completedScannedGames+scan.scannedGames>progress.selectedGames)throw new TypeError('Invalid page scan coverage.');
    let window=where,windowArgs=[...params];
    if(page.cursor?.at===null){window+=' AND played_at IS NULL AND gkey>?';windowArgs.push(page.cursor.id);}
    else if(page.cursor){window+=' AND (played_at<? OR played_at IS NULL OR (played_at=? AND gkey>?))';windowArgs.push(page.cursor.at,page.cursor.at,page.cursor.id);}
    const next=db.prepare('SELECT gkey,played_at FROM career_archive_games WHERE '+window+' ORDER BY played_at DESC,gkey LIMIT ?').all(...windowArgs,scan.scannedGames+1);
    if(next.length<scan.scannedGames)throw new RangeError('Page scan exceeds the checkpoint range.');
    const last=next[scan.scannedGames-1],cursor=next.length>scan.scannedGames?{id:last.gkey,at:last.played_at}:null;
    if(cursorText(cursor)!==cursorText(page.nextCursor))throw new RangeError('Page cursor does not represent the scanned games.');
    pageKeys=new Set(next.slice(0,scan.scannedGames).map(r=>r.gkey));
  }
  const clock=db.prepare('SELECT remaining,phase FROM career_archive_clocks WHERE job=? AND gkey=? AND ply=?');
  const selectedKeys=db.prepare('SELECT 1 FROM career_archive_games WHERE '+where+' AND gkey=?'),
    replayLookup=db.prepare('SELECT pgn,color FROM career_archive_games WHERE '+where+' AND gkey=?'),replays=new Map();
  const verifiedTags=tags=>Array.isArray(tags)&&tags.length<=motifs.size&&new Set(tags).size===tags.length&&tags.every(t=>motifs.has(t));
  function validatePlayedFacts(x){
    const exchange=x.playedExchange,reply=x.actualReplyMotifs;
    if(x.final){if(exchange!=null||reply!=null)throw new TypeError('Final positions cannot have played-move patterns.');return;}
    if(exchange!=null&&(!exchange||Object.getPrototypeOf(exchange)!==Object.prototype||Object.keys(exchange).sort().join(',')!=='nominalMaterialChangeCp,plies,truncated'||
       !integer(exchange.plies,2,6)||!integer(exchange.nominalMaterialChangeCp,-20000,20000)||typeof exchange.truncated!=='boolean')||reply!=null&&!verifiedTags(reply))
      throw new TypeError('Invalid played-move facts.');
    if(!replays.has(x.key)){
      const record=replayLookup.get(...params,x.key),g=parseFrame(framePgn(record.pgn)[0]);
      replays.set(x.key,{g,turn:record.color==='white'?'w':'b'});
    }
    const {g,turn}=replays.get(x.key),move=g.plies[x.ply-1];
    if(!move||move.turn!==turn||careerPhase(move.ply,move.before)!==x.phase)throw new TypeError('Played fact does not identify a sampled player move.');
    const observed=playedExchangeFact(g,move);
    if(!!exchange!==!!observed||observed&&(exchange.plies!==observed.plies||exchange.nominalMaterialChangeCp!==observed.nominalMaterialChangeCp||exchange.truncated!==observed.truncated))
      throw new TypeError('Exchange fact does not match completed replay.');
    if(reply!=null){
      const serious=x.cpLoss>=100||x.expectedLoss>=.1||x.mateOpportunity&&!x.mateHandled||x.bestMate>0&&!(x.playedMate>0)&&(x.playedMate!=null||x.playedCp!=null)||x.immediateDefenseFailure===true;
      const evidence=playedReplyFact(g,move,serious);
      if(!evidence||reply.join(',')!==evidence.tags.join(','))throw new TypeError('Opponent reply geometry does not match completed replay and measured-loss scope.');
    }
  }
  const insert=db.prepare(`INSERT INTO career_archive_engine_positions(job,gkey,ply,engine,nodes,phase,final,cp_loss,expected_loss,mate_opportunity,mate_handled,
    evidence_version,best_cp,best_mate,best_expected,played_cp,played_mate,played_expected,best_uci,motifs_json,immediate_defense_failure,exchange_plies,exchange_material_cp,exchange_truncated,reply_motifs_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(job,gkey,ply,engine,nodes) DO UPDATE SET phase=excluded.phase,final=excluded.final,cp_loss=excluded.cp_loss,expected_loss=excluded.expected_loss,
    mate_opportunity=excluded.mate_opportunity,mate_handled=excluded.mate_handled,evidence_version=excluded.evidence_version,best_cp=excluded.best_cp,best_mate=excluded.best_mate,
    best_expected=excluded.best_expected,played_cp=excluded.played_cp,played_mate=excluded.played_mate,played_expected=excluded.played_expected,best_uci=excluded.best_uci,
    motifs_json=excluded.motifs_json,immediate_defense_failure=excluded.immediate_defense_failure,exchange_plies=excluded.exchange_plies,exchange_material_cp=excluded.exchange_material_cp,exchange_truncated=excluded.exchange_truncated,reply_motifs_json=excluded.reply_motifs_json
    WHERE career_archive_engine_positions.evidence_version<excluded.evidence_version`);
  for(const x of page.rows){
    if(!x||typeof x.key!=='string'||x.key.length>160||!integer(x.ply,1,1001)||!['opening','middle','endgame'].includes(x.phase)||
       typeof x.final!=='boolean'||x.cpLoss!==null&&!number(x.cpLoss,0,100000)||x.expectedLoss!==null&&!number(x.expectedLoss,0,1)||
       typeof x.mateOpportunity!=='boolean'||typeof x.mateHandled!=='boolean'||x.mateHandled&&!x.mateOpportunity||!selectedKeys.get(...params,x.key)||pageKeys&&!pageKeys.has(x.key))
      throw new TypeError('Invalid measured position evidence.');
    if(focus){const observed=clock.get(job,x.key,x.ply);if(x.final||observed&&observed.phase!==x.phase||focus.phase&&x.phase!==focus.phase||!matchingClockBand(focus,observed?.remaining??null))throw new TypeError('Position is outside of the requested focus.');}
    const version=x.evidenceVersion??1,extended=version>=2,tags=x.motifCandidates??[];
    if(![1,2,3].includes(version)||extended&&(!vcp(x.bestCp)||!vmate(x.bestMate)||!vexpected(x.bestExpected)||!vcp(x.playedCp)||!vmate(x.playedMate)||!vexpected(x.playedExpected)||
      x.bestUci!=null&&(typeof x.bestUci!=='string'||!uci.test(x.bestUci))||!Array.isArray(tags)||tags.length>motifs.size||new Set(tags).size!==tags.length||tags.some(t=>!motifs.has(t))||
      x.immediateDefenseFailure!=null&&typeof x.immediateDefenseFailure!=='boolean'||x.bestCp!=null&&x.bestMate!=null||x.playedCp!=null&&x.playedMate!=null))
      throw new TypeError('Invalid enriched engine evidence.');
    if(version===3)validatePlayedFacts(x);
    insert.run(job,x.key,x.ply,page.engine,page.nodes,x.phase,Number(x.final),x.cpLoss,x.expectedLoss,Number(x.mateOpportunity),Number(x.mateHandled),
      version,extended?x.bestCp??null:null,extended?x.bestMate??null:null,extended?x.bestExpected??null:null,
      extended?x.playedCp??null:null,extended?x.playedMate??null:null,extended?x.playedExpected??null:null,extended?x.bestUci??null:null,
      extended?JSON.stringify(tags):null,extended&&x.immediateDefenseFailure!=null?Number(x.immediateDefenseFailure):null,
      version===3?x.playedExchange?.plies??null:null,version===3?x.playedExchange?.nominalMaterialChangeCp??null:null,
      version===3&&x.playedExchange!=null?Number(x.playedExchange.truncated):null,version===3&&x.actualReplyMotifs!=null?JSON.stringify(x.actualReplyMotifs):null);
  }
  if(page.advance){
    const accumulate=(old,n)=>old===null||n===undefined?null:old+n;
    db.prepare(`INSERT INTO career_archive_engine_checkpoints(job,cohort,snapshot,cursor,done,pages,scanned_games,matching_games,matching_decisions,sampled_decisions) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(job,cohort) DO UPDATE SET snapshot=excluded.snapshot,cursor=excluded.cursor,done=excluded.done,pages=excluded.pages,scanned_games=excluded.scanned_games,matching_games=excluded.matching_games,matching_decisions=excluded.matching_decisions,sampled_decisions=excluded.sampled_decisions`)
      .run(job,cohort,snapshot,cursorText(page.nextCursor),Number(page.nextCursor===null),progress.completedPages+1,accumulate(progress.completedScannedGames,scan?.scannedGames),accumulate(progress.matchingGamesSeen,scan?.matchingGames),accumulate(progress.matchingDecisionsSeen,scan?.matchingDecisionPositions),accumulate(progress.sampledDecisionsInScan,scan?.sampledDecisionPositions));
  }
  return archiveEngineProgress(db,job,filters,snapshot,true,focus);
}

/** Add only compatible aggregate observations. Missing facts stay unknown. */
export function attachArchiveEngineObservations(report,progress){
  if(!progress)return report;
  if(progress.positionFocus)return {...report,engineProgress:progress};
  const archive=report.archiveCoverage;
  if(archive&&(archive.complete!==true||!progress.ready||progress.archiveSnapshot!==(archive.snapshotAt??archive.lastCompletedAt??0)||progress.selectedGames!==report.overall.games))
    return {...report,engineProgress:{...progress,attachmentStatus:'archive-incomplete-or-changed'}};
  if(progress.groups?.length!==1){
    if(progress.groups?.length>1)return {...report,engineProgress:progress,coverage:{...report.coverage,engineGames:progress.measuredGames,engineMoves:progress.uniqueMeasuredDecisions},overall:{...report.overall,engine:{...report.overall?.engine,
      evidenceStatus:'mixed-engine-profiles',games:progress.measuredGames,moves:progress.uniqueMeasuredDecisions,comparableMoves:null,nonComparableMoves:null,largeLosses:null,
      expectedScoreComparableMoves:null,method:'Recorded games and decisions are deduplicated across search profiles. Unlike profiles are not averaged; inspect per-profile measures in engine progress or investigate the selected cohort.'}}};
    return {...report,engineProgress:progress};
  }
  const g=progress.groups[0],observed=progress.observations??{},trainingPlan=[...(report.trainingPlan??[])];
  const add=(title,reason,practice)=>{if(!trainingPlan.some(x=>x.title===title))trainingPlan.push({title,reason,practice});};
  if(observed.mateInOne?.missed>=1)add('Immediate mating patterns',`Missed ${observed.mateInOne.missed}/${observed.mateInOne.games} first observed mate-in-one opportunities.`,'Reconstruct the verified missed mate and then try a fresh mate-in-one exercise without hints.');
  if(observed.gamesWithFavorableDeterioration>=2)add('Advantage conversion',`Measured decisions changed from favorable to non-favorable across ${observed.gamesWithFavorableDeterioration} sampled completed games.`,'Practice converting a favorable position against an engine in offline training; do not assume every favorable evaluation is a forced win.');
  if(observed.gamesWithPracticalLoss>=2)add('Candidate-move discipline',`${observed.gamesWithPracticalLoss}/${g.games} measured games contained a decision crossing a practical evaluation band at the selected search budget.`,'Review the observed mistakes; list plausible candidates and the opponent’s forcing reply before choosing.');
  // Older report callers receive the same observed indicators; these are
  // descriptive sample measurements (not inferred normalized abilities).
  const indicator=(id,value,observations,unit,meaning,interval95=null)=>({id,value,observations,unit,meaning,interval95,status:'observed'});
  const indicators=[
    indicator('tactical-awareness',observed.mateInOne?.handledPercentage,observed.mateInOne?.games,'% first sampled mates found','Immediate mate opportunities in sampled completed games, not generalized tactical ability.',observed.mateInOne?.interval95),
    indicator('endgame-technique',observed.byPhase?.endgame?.medianCpLoss,observed.byPhase?.endgame?.moves,'cp median measured loss','Sampled low-material engine comparisons; not independent endgame skill.'),
    indicator('opening-knowledge',observed.byPhase?.opening?.medianCpLoss,observed.byPhase?.opening?.moves,'cp median measured loss','Sampled opening decisions; not repertoire mastery.'),
    indicator('decision-quality',observed.medianCpLoss,g.comparableMoves,'cp median measured loss','Exact compatible sampled comparisons, not a calibrated rating.'),
    indicator('defensive-awareness',observed.recoverableDisadvantageOutcomes?.scorePercentage,observed.recoverableDisadvantageGames,'% score after observed modest deficit','Whole-game result association after a sampled modest deficit.',observed.recoverableDisadvantageOutcomes?.scoreInterval95),
    indicator('advantage-conversion',observed.winningPositionOutcomes?.winPercentage,observed.winningPositionGames,'% wins after favorable estimate','Whole-game wins associated with a sampled favorable estimate, not proof of a forced win.',observed.winningPositionOutcomes?.winInterval95)
  ].filter(x=>x.observations>0&&Number.isFinite(x.value));
  const skillDimensions=(report.skillDimensions??[]).map(x=>({...x,...indicators.find(i=>i.id===x.id)}));
  const wrapped={...report.wrapped,engineHighlights:{...report.wrapped?.engineHighlights,winningPositionGames:observed.winningPositionGames??0,winningPositionOutcomes:observed.winningPositionOutcomes,
    earlierDisadvantageGames:observed.earlierDisadvantageGames??0,earlierDisadvantageOutcomes:observed.earlierDisadvantageOutcomes,flaggedAfterEarlierAdvantage:observed.flaggedAfterEarlierAdvantage??0,
    flaggedFinalPositionsMeasured:observed.flaggedFinalPositionsMeasured??0,flaggedWithFinalPositionAdvantage:observed.flaggedWithFinalPositionAdvantage??0,measuredGames:g.games,sampleOnly:true}};
  return {...report,trainingPlan:trainingPlan.length>1?trainingPlan.filter(x=>x.title!=='Target an independent assessment').slice(0,3):trainingPlan,skillDimensions,wrapped,engineProgress:progress,coverage:{...report.coverage,engineGames:g.games,engineMoves:g.moves},overall:{...report.overall,engine:{...report.overall?.engine,...observed,
    games:g.games,moves:g.moves,comparableMoves:g.comparableMoves,nonComparableMoves:g.moves-g.comparableMoves,largeLosses:g.largeLosses,largeLossPercentage:g.comparableMoves?round(100*g.largeLosses/g.comparableMoves):null,
    expectedScoreComparableMoves:g.expectedScoreComparableMoves,
    // career.mjs report contract is percentage points, ledger WDL values are 0..1.
    meanExpectedScoreLoss:g.meanExpectedScoreLossPoints??(g.meanExpectedScoreLoss==null?null:round(100*g.meanExpectedScoreLoss))}}};
}
