/* Reproducible local transposition demonstration, no network or credentials.
 * Use a bounded decompressed prefix of Lichess standard rated 2013-01:
 * zstd -dc lichess_db_standard_rated_2013-01.pgn.zst | head -n 18000 > prefix.pgn
 * node scripts/benchmark-opening-preparation.mjs prefix.pgn
 */
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {DEFAULT_POSITION} from 'chess.js';
import {framePgn,parseFrame} from '../src/history.mjs';
import {prepareOpeningFromGames} from '../src/consumer-opening-preparation.mjs';
const filename=process.argv[2];
if(!filename||statSync(filename).size>8*1024*1024)throw Error('Supply the bounded decompressed PGN prefix (up to 8MiB).');
const raw=readFileSync(filename,'utf8'),games=[];let size=0;
const distinct=new Set();
for(const [i,f] of framePgn(raw).entries()){
  let g;try{g=parseFrame(f);}catch{continue;}
  if(!g.complete||g.startFen!==DEFAULT_POSITION)continue;
  const pgn=g.plies.map((p,j)=>(j%2===0?`${Math.floor(j/2)+1}. `:'')+p.san).join(' ')+' '+g.result;
  if(distinct.has(pgn))continue;
  if(size+Buffer.byteLength(pgn)+2>30000||games.length===100)break;
  distinct.add(pgn);size+=Buffer.byteLength(pgn)+2;games.push({g,pgn,ordinal:i+1});
}
const positions=new Map();
for(const x of games){
  const seen=new Set();
  for(let ply=0;ply<=Math.min(24,x.g.plies.length-1);ply++){
    const key=(ply===0?x.g.startFen:x.g.plies[ply-1].after).split(' ').slice(0,4).join(' ');
    if(seen.has(key))continue;seen.add(key);
    if(ply<4)continue;
    const path=x.g.plies.slice(0,ply).map(m=>m.uci).join(' '),next=x.g.plies[ply].uci;
    if(!positions.has(key))positions.set(key,[]);
    positions.get(key).push({path,next,ordinal:x.ordinal});
  }
}
const candidates=[...positions].filter(([,a])=>new Set(a.map(x=>x.path)).size>1&&new Set(a.map(x=>x.next)).size>1)
  .sort(([ak,a],[bk,b])=>b.length-a.length||ak.localeCompare(bk,'en'));
if(!candidates.length)throw Error('The supplied sample does not contain a suitable transposition exercise.');
const [epd,matched]=candidates[0],moves=matched[0].path.split(' '),pgn=games.map(x=>x.pgn).join('\n\n');
const started=performance.now(),result=prepareOpeningFromGames({pgn,moves,maxOpeningPlies:24,permitted:true});
assert.equal(result.position.epd,epd);
const expected=new Map();for(const row of matched)expected.set(row.next,(expected.get(row.next)??0)+1);
assert.deepEqual(new Map(result.observedContinuations.map(r=>[r.uci,r.games])),expected);
assert.equal(result.coverage.withContinuation,matched.length);
assert.equal(result.coverage.differentRecordedPath,matched.filter(r=>r.path!==matched[0].path).length);
console.log(JSON.stringify({kind:'public-opening-transposition-demonstration-v1',source:{url:'https://database.lichess.org/standard/lichess_db_standard_rated_2013-01.pgn.zst',
  archiveSha256:'aa40b3671fa3cf1072eb182892cd90b0e1e003a4a5943492f64b77e7f3fd1635',license:'CC0-1.0',
  inputPrefixSha256:createHash('sha256').update(raw).digest('hex'),sourceLicense:'https://database.lichess.org/',
  selection:'First legal completed standard default-start records, unique stripped movetext, stopping before 30kB/100 games. Data-dependent demonstration selects most matched early position (4–24 plies) with ≥2 recorded paths and next moves, not an independent benchmark.'},
  sample:{games:games.length,pgnBytes:Buffer.byteLength(pgn),firstArchiveOrdinals:games.slice(0,5).map(x=>x.ordinal),lastOrdinal:games.at(-1).ordinal},
  queryMoves:moves,independentMatchedRecords:matched,elapsedMs:Math.round(performance.now()-started),result},null,2));
