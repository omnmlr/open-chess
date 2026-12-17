import {createHash} from 'node:crypto';

const VERSION=1, MAX_ROWS=20_000, UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const stable=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const normalize=x=>typeof x==='string'?x.trim().toLowerCase():null;
export function initReviewJournal(db){
  db.exec(`CREATE TABLE IF NOT EXISTS oc_review_journal_v1(
   id TEXT PRIMARY KEY, game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
   ply INTEGER NOT NULL, side TEXT NOT NULL, recorded_at TEXT NOT NULL,
   advantage_cp INTEGER, payload TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS oc_review_journal_game_v1 ON oc_review_journal_v1(game_id,ply,recorded_at DESC);`);
}

function score(result,side){
  const e=result?.bestMoveEvidence, s=e?.score, a=result?.engine;
  if(!s||!['cp','mate'].includes(s.kind)||!['exact','lowerbound','upperbound'].includes(s.bound)||
    typeof s.perspective!=='string'||!Number.isSafeInteger(s.value)||s.perspective!==(side==='w'?'white':'black')||
    typeof a?.name!=='string'||!a.name||!Number.isSafeInteger(a.limit?.nodes)||!UCI.test(result?.bestMove??''))return null;
  return {engine:{name:a.name.slice(0,120),nodes:a.limit.nodes,threads:a.threads,hashMiB:a.hashMiB,
    multiPv:a.multiPv,freshProcess:a.freshProcess,rootMove:a.rootMove},
    score:{kind:s.kind,perspective:s.perspective,bound:s.bound,value:s.value},
    depth:Number.isSafeInteger(e.depth)?e.depth:null,uci:result.bestMove,
    pv:Array.isArray(e.pv)?e.pv.slice(0,8).filter(x=>UCI.test(x)):[]};
}

export function saveReviewPage(db,{game,rows,now=Date.now()}){
  if(!game?.complete||!Array.isArray(rows)||rows.length<1||rows.length>16||
    !Number.isSafeInteger(now)||now<0)throw Error('A completed game and a full bounded analysis page are required.');
  const recordedAt=new Date(now).toISOString();
  const records=rows.map(({ply,analysis:a})=>{
    const m=game.plies[ply-1], side=m?.turn;
    if(!['w','b'].includes(side)||a?.played!==m.uci)throw Error('Game replay no longer matches its analysis.');
    const best=score(a.best,side),played=score(a.forced,side);
    if(!best||!played||best.engine.name!==played.engine.name||best.engine.nodes!==played.engine.nodes)
      throw Error('Analysis settings or assessment perspective could not be verified.');
    const payload={version:VERSION,gameId:game.id,ply,side,playedSan:m.san,best,played,
      cpLoss:Number.isFinite(a.cpLoss)?a.cpLoss:null,cpLossLowerBound:Number.isFinite(a.cpLossLowerBound)?a.cpLossLowerBound:null};
    const lowerCp=best.score.kind==='cp'&&best.score.bound!=='upperbound'?best.score.value:null;
    return {id:stable(payload),payload,lowerCp};
  });
  const result={newReceipts:0,duplicates:0};
  db.exec('BEGIN IMMEDIATE');
  try{
    const insert=db.prepare('INSERT OR IGNORE INTO oc_review_journal_v1 VALUES (?,?,?,?,?,?,?)');
    for(const r of records){
      const accepted=insert.run(r.id,game.id,r.payload.ply,r.payload.side,recordedAt,r.lowerCp,JSON.stringify(r.payload)).changes;
      result.newReceipts+=accepted;result.duplicates+=1-accepted;
    }
    if(result.newReceipts&&db.prepare('SELECT count(*) AS n FROM oc_review_journal_v1').get().n>MAX_ROWS)
      throw Error('Review journal is full. Export receipts and remove explicit game reviews before saving again.');
    db.exec('COMMIT');return result;
  }catch(error){db.exec('ROLLBACK');throw error;}
}

export function reviewsForGame(db,id,limit=40){
  return db.prepare(`SELECT payload,recorded_at AS recordedAt FROM oc_review_journal_v1
   WHERE game_id=? ORDER BY ply,recorded_at DESC,id LIMIT ?`).all(id,limit).map(r=>({...JSON.parse(r.payload),recordedAt:r.recordedAt}));
}

export function conversionReview(db,{player,source,timeControl,rated,minCp=200,limit=15}){
  const key=normalize(player);
  if(!key)throw Error('Select the player and a single game pool.');
  const rows=db.prepare(`
    WITH candidates AS (
      SELECT j.game_id,j.advantage_cp,j.payload,j.recorded_at,g.result,g.played_at,
        row_number() OVER (PARTITION BY j.game_id ORDER BY j.ply,j.recorded_at DESC,j.id) AS n
      FROM oc_review_journal_v1 j JOIN openchess_archive_game_v1 g ON g.id=j.game_id
      WHERE g.complete=1 AND g.time_control=? AND g.rated IS ? AND j.advantage_cp>=?
        AND (g.source=? OR EXISTS(SELECT 1 FROM sources s WHERE s.game=g.id AND s.source=?))
        AND ((g.white_key=? AND g.black_key IS NOT ? AND j.side='w' AND g.result IN ('0-1','1/2-1/2'))
          OR (g.black_key=? AND g.white_key IS NOT ? AND j.side='b' AND g.result IN ('1-0','1/2-1/2')))
    ) SELECT * FROM candidates WHERE n=1 ORDER BY played_at DESC,game_id LIMIT ?`)
    .all(timeControl,rated===null?null:Number(rated),minCp,source,source,key,key,key,key,limit);
  return {minCp,pool:{source,timeControl,rated},candidates:rows.map(r=>({
    ...JSON.parse(r.payload),searchAdvantageCpAtLeast:r.advantage_cp,recordedAt:r.recorded_at,result:r.result
  })),boundary:'Only previously saved local reviews; at most one candidate per game. An engine-search advantage is not a proven win, causal diagnosis, or evidence of full archive coverage.'};
}

export function removeGameReview(db,id){
  return {deleted:db.prepare('DELETE FROM oc_review_journal_v1 WHERE game_id=?').run(id).changes};
}
export function exportReviews(db){
  return db.prepare('SELECT payload,recorded_at AS recordedAt FROM oc_review_journal_v1 ORDER BY game_id,ply,id').all()
    .map(r=>({...JSON.parse(r.payload),recordedAt:r.recordedAt}));
}
