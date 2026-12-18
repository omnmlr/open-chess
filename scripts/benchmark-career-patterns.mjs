#!/usr/bin/env node
/** Scale exercise, NOT a chess engine benchmark. Every ingested PGN is a
 * controlled legal short completed replay. The dense measurement ledger is
 * explicitly synthetic to isolate query and storage behavior. Real engine
 * pattern correctness is tested separately in test/career-patterns.test.mjs. */
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createCareerArchive} from '../src/career-archive.mjs';

const n=20_000,dir=mkdtempSync(join(tmpdir(),'oc-pattern-scale-')),path=join(dir,'synthetic.sqlite');
const tradeFen='3r2k1/8/8/3p4/8/8/4Q3/6K1 w - - 0 1',forkFen='6k1/8/8/8/7n/8/P2Q3K/8 w - - 0 1',quietFen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
function fixture(i){
  const type=i%4,month=String((Math.floor(i/4)%12)+1).padStart(2,'0'),fen=type<2?tradeFen:type===2?forkFen:quietFen;
  const moves=type<2?`1.Qd2 {[%clk 0:${type===0?'00:30':'01:00'}]} Kf7 2.Qxd5+ {[%clk 0:00:15]} Rxd5`:type===2?'1.a3 Nf3+ 2.Kh1 Nxd2':'1.e4 e5 2.Nf3 Nc6';
  const result=type===3?'1-0':'0-1';
  return `[Event "Synthetic scale-only replay"]\n[Round "${i}"]\n[Date "2025.${month}.01"]\n[White "ScaleLearner"]\n[Black "SyntheticOpponent${i}"]\n[Result "${result}"]\n[TimeControl "300+0"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n${moves} ${result}\n`;
}
let a,db,token;const started=performance.now();
try{
  a=createCareerArchive({path});token=a.startLocal({player:'ScaleLearner',permitted:true}).jobToken;
  for(let i=0;i<n;i+=200)a.appendPgn(token,Array.from({length:Math.min(200,n-i)},(_,j)=>fixture(i+j)).join('\n'));
  a.finishLocal(token);assert.equal(a.status(token).imported,n);await a.close();a=null;
  const importMs=Math.round(performance.now()-started);
  // Inject synthetic search values into a private temporary *benchmark*
  // ledger only, via SQLite. Never call this path against a production DB.
  // This deliberately does not claim engine execution or helper validation.
  db=new DatabaseSync(path);db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;');
  const rows=db.prepare('SELECT job,gkey,pgn FROM career_archive_games').all();
  const insert=db.prepare(`INSERT INTO career_archive_engine_positions(job,gkey,ply,engine,nodes,phase,final,cp_loss,expected_loss,mate_opportunity,mate_handled,evidence_version,
    best_cp,played_cp,exchange_plies,exchange_material_cp,exchange_truncated,reply_motifs_json) VALUES(?,?,?,'SCALE-FIXTURE-NOT-AN-ENGINE',4000,?,0,?,?,0,0,3,?,?,?,?,?,?)`);
  let count=0;
  for(const row of rows){
    const i=Number(/\[Round "([0-9]+)"\]/.exec(row.pgn)[1]),type=i%4,isTrade=type<2,isFork=type===2;
    insert.run(row.job,row.gkey,isTrade?3:1,type===3?'opening':'endgame',isTrade?750:isFork?600:5,isTrade?.8:isFork?.5:0,
      isTrade?300:isFork?600:20,isTrade?-450:isFork?0:15,isTrade?2:null,isTrade?-800:null,isTrade?0:null,isTrade?'[]':isFork?'["fork-geometry"]':null);
    count++;
  }
  db.exec('COMMIT');db.close();db=null;assert.equal(count,n);
  const populateMs=Math.round(performance.now()-started-importMs);
  a=createCareerArchive({path});
  const times=[];
  function measure(label,options){
    const t=performance.now(),r=a.investigate(token,options);
    times.push({label,ms:Math.round(performance.now()-t),bytes:Buffer.byteLength(JSON.stringify(r)),games:r.overall.games,measured:r.engine.measuredGames});
    return r;
  }
  const all=measure('All career sampled patterns',{focus:'mistakes'}),p=all.engine.profiles[0].patterns;
  assert.equal(all.overall.games,n);assert.equal(p.coverage.playedPatternFactsMoves,n);assert.equal(p.exchanges.gamesWithSuchError,n/2);
  assert.equal(p.actualReplyMotifs.find(x=>x.motif==='fork-geometry').games,n/4);
  assert.equal(p.conversionUnderClock.buckets.below.favorableToNonpositiveMoves,n/4);
  assert.equal(p.conversionUnderClock.buckets['at-or-above'].favorableToNonpositiveMoves,n/4);
  assert.equal(p.conversionUnderClock.buckets.unknown.favorableToNonpositiveMoves,n/4);
  const end=measure('Only endgame decision evidence',{focus:'endgame'});
  assert.equal(end.overall.games,n);assert.equal(end.engine.measuredGames,n*3/4);
  const period=measure('Long-term progress, first visible month only',{focus:'progress',limit:1});
  assert.equal(period.groupPage.returnedGroups,1);assert.equal(period.progressWindows.comparisons[0].monthsObserved,12);
  assert.equal(period.progressWindows.comparisons[0].scoreChangePoints,0);
  const t=performance.now(),progress=a.engineProgress(token),profileMs=Math.round(performance.now()-t);
  assert.equal(progress.observations.patterns.exchanges.gamesWithSuchError,n/2);
  console.log(JSON.stringify({kind:'synthetic-query-scale-only-not-engine-evidence',games:n,syntheticDecisionRows:count,importMs,fixtureLedgerPopulationMs:populateMs,queries:times,
    singleCompatibleProfileEvidenceMs:profileMs,databaseBytes:statSync(path).size,rssBytes:process.memoryUsage().rss,independentExpectedCounts:{exchangeErrorGames:n/2,actualForkReplyGames:n/4,eachClockBandFavorableToNonpositiveMoves:n/4}},null,2));
  a.delete(token);assert.throws(()=>a.investigate(token),/unavailable/);
}finally{try{db?.close();await a?.close();}finally{rmSync(dir,{recursive:true,force:true});}}
