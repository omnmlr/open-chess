/** Private trusted-engine ledger. The MCP model never supplies scores or
 * records; only the server that ran Stockfish can write a measured page. */
import {createHash} from 'node:crypto';
import {archiveGameFilter} from './career-archive-report.mjs';
import {readCareerEngineEvidence} from './career-engine.mjs';

const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const number=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
const keyFor=filters=>createHash('sha256').update(JSON.stringify(Object.entries(filters??{}).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,k==='timeClasses'?[...v].sort():v]))).digest('hex');
const cursorText=cursor=>cursor==null?null:JSON.stringify({at:cursor.at,id:cursor.id});
const round=x=>x==null?null:Math.round(x*1000)/1000;
const cursorValid=x=>x==null||x&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length===2&&Object.hasOwn(x,'at')&&Object.hasOwn(x,'id')&&(x.at===null||integer(x.at,0,Date.UTC(9999,11,31)))&&typeof x.id==='string'&&x.id.length>0&&x.id.length<=160;

export function makeArchiveEnginePage({games,player,receipt,cursor=null,nextCursor=null}){
  const observations=readCareerEngineEvidence(receipt,{games,player});
  const rows=[];
  for(const [key,findings] of observations)for(const x of findings){
    rows.push({key,ply:x.ply,phase:x.phase,final:x.finalPosition===true,cpLoss:Number.isFinite(x.cpLoss)?x.cpLoss:null,
      expectedLoss:Number.isFinite(x.expectedScoreLoss)?x.expectedScoreLoss:null,mateOpportunity:x.mateInOneOpportunity===true,mateHandled:x.mateInOneHandled===true});
  }
  return {cursor,nextCursor,engine:receipt.engine??'unspecified Stockfish',nodes:receipt.requestedNodesPerSearch,rows,
    advance:receipt.measuredGames===games.length&&receipt.measuredMoves>0&&['position-budget','selected-positions-finished','selected-positions-partial'].includes(receipt.stopReason)};
}

export function initArchiveEngineProgress(db){
  db.exec(`CREATE TABLE IF NOT EXISTS career_archive_engine_positions(
    job TEXT NOT NULL,gkey TEXT NOT NULL,ply INTEGER NOT NULL,engine TEXT NOT NULL,nodes INTEGER NOT NULL,phase TEXT NOT NULL,
    final INTEGER NOT NULL,cp_loss REAL,expected_loss REAL,mate_opportunity INTEGER NOT NULL,mate_handled INTEGER NOT NULL,
    PRIMARY KEY(job,gkey,ply,engine,nodes),FOREIGN KEY(job,gkey) REFERENCES career_archive_games(job,gkey) ON DELETE CASCADE
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS career_archive_engine_checkpoints(
    job TEXT NOT NULL REFERENCES career_archive_jobs(id) ON DELETE CASCADE,cohort TEXT NOT NULL,snapshot INTEGER NOT NULL,
    cursor TEXT,done INTEGER NOT NULL,pages INTEGER NOT NULL,
    PRIMARY KEY(job,cohort)
  ) WITHOUT ROWID;`);
}

export function archiveEngineProgress(db,job,filters,snapshot,ready){
  const {where,params}=archiveGameFilter(job,filters),cohort=keyFor(filters);
  const saved=db.prepare('SELECT snapshot,cursor,done,pages FROM career_archive_engine_checkpoints WHERE job=? AND cohort=?').get(job,cohort);
  const current=saved?.snapshot===snapshot?saved:null;
  const count=db.prepare('SELECT count(*) AS games FROM career_archive_games WHERE '+where).get(...params).games;
  const selected='(SELECT gkey FROM career_archive_games WHERE '+where+')';
  const groups=db.prepare(`SELECT engine,nodes,count(DISTINCT gkey) AS games,sum(final=0) AS moves,sum(final=1) AS finalPositions,count(cp_loss) AS comparableMoves,
    avg(cp_loss) AS meanCpLoss,sum(cp_loss>=100) AS largeLosses,count(expected_loss) AS expectedScoreComparableMoves,avg(expected_loss) AS meanExpectedScoreLoss,
    count(DISTINCT CASE WHEN mate_opportunity THEN gkey END) AS mateOpportunityGames,count(DISTINCT CASE WHEN mate_opportunity AND NOT mate_handled THEN gkey END) AS missedMateGames
    FROM career_archive_engine_positions WHERE job=? AND gkey IN ${selected} GROUP BY engine,nodes ORDER BY engine,nodes`).all(job,...params)
    .map(x=>({...x,meanCpLoss:round(x.meanCpLoss),meanExpectedScoreLoss:round(x.meanExpectedScoreLoss),largeLosses:x.largeLosses??0}));
  const measured=db.prepare(`SELECT count(DISTINCT gkey) AS games FROM career_archive_engine_positions WHERE job=? AND gkey IN ${selected}`).get(job,...params).games;
  return {kind:'career-engine-progress',ready:ready===true,selectedGames:count,measuredGames:measured,completedPages:current?.pages??0,
    nextCursor:current?.cursor?JSON.parse(current.cursor):null,finishedPageScan:current?.done===1||ready===true&&count===0,groups,
    summary:ready&&count===0?'No eligible completed games match this engine selection.':`${measured} of ${count} selected games have at least one recorded engine observation. ${ready?(current?.done===1?'The bounded page scan has finished.':'Continue the next bounded page as needed.'):'Wait for the completed archive before beginning a resumable engine scan.'}`,
    limitation:'Each page samples a bounded set of moves per game. Page-scan completion is not exhaustive analysis of all moves. Different engine/search budgets are reported separately. Refreshing a history resets the page cursor; unchanged measurements are retained, removed/changed games discard their evidence.'};
}

/** Called solely from the private helper together with its own transaction.
 * An invalid, stale or out-of-order page cannot advance the checkpoint. */
export function persistArchiveEnginePage(db,job,filters,snapshot,ready,page){
  const {where,params}=archiveGameFilter(job,filters),cohort=keyFor(filters);
  if(!ready||!integer(snapshot,0,Date.UTC(9999,11,31))||!page||!cursorValid(page.cursor)||!cursorValid(page.nextCursor)||
     typeof page.engine!=='string'||page.engine.length<1||page.engine.length>120||/[\x00-\x1f\x7f]/.test(page.engine)||
     !integer(page.nodes,1000,100000)||!Array.isArray(page.rows)||page.rows.length>16||typeof page.advance!=='boolean')throw new TypeError('Invalid measured engine page.');
  const progress=archiveEngineProgress(db,job,filters,snapshot,ready);
  if(progress.finishedPageScan||cursorText(progress.nextCursor)!==cursorText(page.cursor))throw new RangeError('Use the current engine page checkpoint.');
  if(page.advance&&cursorText(page.cursor)===cursorText(page.nextCursor)&&page.nextCursor!==null)throw new RangeError('Engine page cursor did not advance.');
  const selectedKeys=db.prepare('SELECT 1 FROM career_archive_games WHERE '+where+' AND gkey=?');
  const insert=db.prepare('INSERT OR IGNORE INTO career_archive_engine_positions VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  for(const x of page.rows){
    if(!x||typeof x.key!=='string'||x.key.length>160||!integer(x.ply,1,1001)||!['opening','middle','endgame'].includes(x.phase)||
       typeof x.final!=='boolean'||x.cpLoss!==null&&!number(x.cpLoss,0,100000)||x.expectedLoss!==null&&!number(x.expectedLoss,0,1)||
       typeof x.mateOpportunity!=='boolean'||typeof x.mateHandled!=='boolean'||x.mateHandled&&!x.mateOpportunity||!selectedKeys.get(...params,x.key))
      throw new TypeError('Invalid measured position evidence.');
    insert.run(job,x.key,x.ply,page.engine,page.nodes,x.phase,Number(x.final),x.cpLoss,x.expectedLoss,Number(x.mateOpportunity),Number(x.mateHandled));
  }
  if(page.advance)db.prepare(`INSERT INTO career_archive_engine_checkpoints VALUES (?,?,?,?,?,?)
    ON CONFLICT(job,cohort) DO UPDATE SET snapshot=excluded.snapshot,cursor=excluded.cursor,done=excluded.done,pages=excluded.pages`).run(job,cohort,snapshot,cursorText(page.nextCursor),Number(page.nextCursor===null),progress.completedPages+1);
  return archiveEngineProgress(db,job,filters,snapshot,true);
}

/** Add only compatible aggregate observations, never synthesize missing
 * median, first-mate, clock-joined or per-position evaluation evidence. */
export function attachArchiveEngineObservations(report,progress){
  if(!progress||progress.groups?.length!==1)return progress?{...report,engineProgress:progress}:report;
  const g=progress.groups[0];
  return {...report,engineProgress:progress,coverage:{...report.coverage,engineGames:g.games,engineMoves:g.moves},overall:{...report.overall,engine:{...report.overall?.engine,
    games:g.games,moves:g.moves,comparableMoves:g.comparableMoves,largeLosses:g.largeLosses,largeLossPercentage:g.comparableMoves?round(100*g.largeLosses/g.comparableMoves):null,
    expectedScoreComparableMoves:g.expectedScoreComparableMoves,meanExpectedScoreLoss:g.meanExpectedScoreLoss}}};
}
