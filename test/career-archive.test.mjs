import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {normalizeCareerPgns,normalizeCareerEntries} from '../src/career-history.mjs';
import {buildCareerReport} from '../src/career.mjs';
import {appendCareerPgnStream} from '../src/career-archive-pgn.mjs';
const BASE=Date.UTC(2020,0,1);
const pgn=(n,{color='white',result='1-0',tc='300+0',opening='Italian Game'}={})=>`[Event "Archive fixture"]
[White "${color==='white'?'alice':'opponent'}"]
[Black "${color==='white'?'opponent':'alice'}"]
[UTCDate "2020.01.01"]
[Round "${n}"]
[Result "${result}"]
[WhiteElo "1500"]
[BlackElo "1600"]
[TimeControl "${tc}"]
[Opening "${opening}"]
[ECO "C50"]

1. e4 { [%clk 0:04:55] } e5 { [%clk 0:04:54] } 2. Nf3 { [%clk 0:04:50] } Nc6 { [%clk 0:04:48] } ${result}
`;
function lichessGame(n,at=BASE+n*1000){
  return {id:n.toString(36).padStart(8,'0'),variant:'standard',status:'resign',createdAt:at,perf:n%2?'rapid':'blitz',rated:true,
    pgn:pgn(n,{color:n%2?'white':'black',result:n%3?'1-0':'1/2-1/2',tc:n%2?'600+0':'300+0'})};
}
const ndjson=rows=>new Response(rows.map(x=>JSON.stringify(x)).join('\n')+'\n',{headers:{'content-type':'application/x-ndjson'}});
function selectLichess(rows,url){
  const p=new URL(url).searchParams,upper=Number(p.get('until')),lower=p.has('since')?Number(p.get('since')):0,limit=Number(p.get('max'));
  return rows.filter(r=>r.createdAt<upper&&r.createdAt>lower).sort((a,b)=>b.createdAt-a.createdAt).slice(0,limit);
}
test('Lichess durable overlapping cursor handles equal timestamps, pause/restart, invalid row, incremental refresh and filtered complete report',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-archive-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const db=join(dir,'career.sqlite'),rows=Array.from({length:250},(_,i)=>lichessGame(i+1)),calls=[];
  // Equal timestamp exactly across the 100-record boundary.
  rows[149].createdAt=rows[150].createdAt;
  rows[50].pgn='not a completed game';
  let waiting,blocks=true;
  const fetchImpl=async(url,opts)=>{
    assert.match(url,/^https:\/\/lichess.org\/api\/games\/user\/alice\?/);assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');assert.equal(new URL(url).searchParams.has('perfType'),false);
    calls.push(url);
    if(blocks&&calls.length===2){
      waiting=true;
      return await new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(new Error('paused')),{once:true}));
    }
    return ndjson(selectLichess(rows,url));
  };
  let clock=BASE+300000,archive=createCareerArchive({path:db,fetchImpl,now:()=>clock});
  assert.throws(()=>createCareerArchive({path:db}),/active writer/);
  const token=archive.start({platform:'lichess',username:'Alice',permitted:true}).jobToken;
  for(let i=0;i<1000&&!waiting;i++)await new Promise(r=>setTimeout(r,5));
  assert.ok(waiting);assert.equal(archive.status(token).imported,100);
  assert.equal(archive.report(token).archiveCoverage.complete,false);
  archive.cancel(token);await archive.waitForIdle();await archive.close();blocks=false;
  const callsBefore=calls.length;
  archive=createCareerArchive({path:db,fetchImpl,now:()=>clock});
  assert.equal(archive.status(token).status,'paused');
  archive.resume(token);await archive.waitForIdle();
  const state=archive.status(token);assert.equal(state.complete,true);assert.equal(state.imported,249);assert.ok(state.duplicateObservations>=2);assert.ok(state.rejectedObservations>=1);
  // Resume starts from overlapped cursor, not newest page.
  assert.equal(calls[callsBefore],calls[1]);
  const report=archive.report(token,{color:'white',timeClasses:['rapid']});assert.equal(report.overall.games,rows.filter(x=>x.perf==='rapid'&&x.pgn!=='not a completed game').length);
  assert.equal(report.coverage.engineGames,0);
  let cursor=null,seen=new Set();
  do{const page=archive.page(token,{limit:17,cursor});for(const e of page.entries){assert.ok(!seen.has(e.sourceId));seen.add(e.sourceId);}cursor=page.nextCursor;}while(cursor);
  assert.equal(seen.size,249);
  assert.throws(()=>archive.report('a'.repeat(43)),/expired|unavailable/);
  assert.throws(()=>archive.report(token,{raw:'SELECT *'}),/Unknown/);
  rows.push(lichessGame(251,BASE+400000));
  // Seven-day overlapping incremental refresh also updates a changed
  // authoritative source ID rather than double-counting.
  rows[0].pgn=pgn(1,{result:'1/2-1/2',tc:'600+0'});
  clock=BASE+500000;
  archive.refresh(token);await archive.waitForIdle();assert.equal(archive.status(token).complete,true);assert.equal(archive.status(token).imported,250);
  const changed=archive.page(token,{filters:{from:BASE+1000,through:BASE+1000}}).entries[0];
  assert.match(changed.pgn,/\[Result "1\/2-1\/2"\]/);
  rows.splice(0,1);{ archive.refresh(token,{full:true});await archive.waitForIdle();assert.equal(archive.status(token).imported,249); }
  assert.equal(archive.delete(token).kind,'career-history-deleted');assert.throws(()=>archive.status(token));
  await archive.close();
});
test('unfiltered Lichess full scan advances through entirely rejected raw pages and retains supported standard records',async()=>{
  const rows=Array.from({length:250},(_,i)=>lichessGame(i+1));
  // Newest 120 raw records are variants; the first 100-row page is full
  // but has no accepted entries. More standard games exist behind it.
  for(const g of rows.slice(-120))g.variant='chess960';
  rows[8].speed='new-speed';rows[9].status='aborted';
  let a,token;const pages=[];
  try{
    a=createCareerArchive({now:()=>BASE+300000,fetchImpl:async(url)=>{
      const q=new URL(url).searchParams;assert.equal(q.has('perfType'),false);assert.equal(q.get('sort'),'dateDesc');
      if(pages.length===1){const s=a.status(token);assert.equal(s.imported,0);assert.equal(s.providerRecordsSeen,100);assert.equal(s.complete,false);}
      const records=selectLichess(rows,url);pages.push({until:Number(q.get('until')),records});return ndjson(records);
    }});
    token=a.start({platform:'lichess',username:'alice',permitted:true}).jobToken;await a.waitForIdle();const state=a.status(token);
    const expected=rows.filter(g=>g.variant==='standard'&&g.status==='resign'&&g.speed===undefined);
    const allRaw=pages.flatMap(p=>p.records),includedRaw=allRaw.filter(g=>expected.includes(g));
    assert.equal(state.complete,true);assert.equal(state.imported,128);assert.equal(state.imported,expected.length);
    assert.equal(state.providerRecordsSeen,allRaw.length);assert.equal(state.rejectedObservations,allRaw.length-includedRaw.length);
    assert.equal(state.duplicateObservations,includedRaw.length-expected.length);
    for(let i=1;i<pages.length;i++)assert.equal(pages[i].until,pages[i-1].records.at(-1).createdAt+1);
    assert.equal(a.report(token).overall.games,128);
  }finally{await a?.close();}
});

test('Lichess creation-order violation fails closed even if offending raw row is ineligible',async()=>{
  const old=lichessGame(2),recent=lichessGame(3),middle=lichessGame(4);middle.variant='chess960';let broken=true;
  const a=createCareerArchive({now:()=>BASE+100000,fetchImpl:async(url)=>{
    assert.equal(new URL(url).searchParams.has('perfType'),false);
    return ndjson(broken?[recent,old,middle]:[middle,recent,old]);
  }});
  try{
    const token=a.start({platform:'lichess',username:'alice',permitted:true}).jobToken;await a.waitForIdle();const failed=a.status(token);
    assert.equal(failed.status,'failed');assert.equal(failed.complete,false);assert.equal(failed.imported,0);assert.equal(failed.providerRecordsSeen,0);assert.match(failed.summary,/Unexpected Lichess date\/cursor order/);
    broken=false;a.resume(token);await a.waitForIdle();const complete=a.status(token);assert.equal(complete.complete,true);assert.equal(complete.imported,2);assert.equal(complete.rejectedObservations,1);
  }finally{await a.close();}
});
test('Chess.com scans every listed month, streams split JSON, revalidates ETags and does not overlap',async()=>{
  const months=Array.from({length:8},(_,i)=>'2020/'+String(i+1).padStart(2,'0')),base='https://api.chess.com/pub/player/alice/games',requests=[];
  let active=0,peak=0;
  const headers={'content-type':'application/json','etag':'"month-v1"'};
  const fetchImpl=async(url,opts)=>{
    requests.push([url,opts.headers['If-None-Match']]);active++;peak=Math.max(peak,active);
    try{
      if(url===base+'/archives')return Response.json({archives:months.map(m=>base+'/'+m)});
      const month=url.slice(base.length+1);assert.ok(months.includes(month));
      if(opts.headers['If-None-Match'])return new Response(null,{status:304});
      const idx=months.indexOf(month),data=JSON.stringify({games:Array.from({length:31},(_,i)=>({rules:'chess',url:'https://www.chess.com/game/live/'+(idx*31+i+1),end_time:Math.floor(Date.UTC(2020,idx,2)/1000)+i,time_class:'blitz',rated:true,pgn:pgn(idx*31+i+1)}))});
      const enc=new TextEncoder();
      const stream=new ReadableStream({start(c){for(let p=0;p<data.length;p+=113)c.enqueue(enc.encode(data.slice(p,p+113)));c.close();}});
      return new Response(stream,{headers});
    }finally{active--;}
  };
  const a=createCareerArchive({fetchImpl,now:()=>BASE+400*86400000});
  const token=a.start({platform:'chess.com',username:'ALICE',permitted:true}).jobToken;await a.waitForIdle();
  assert.equal(a.status(token).complete,true);assert.equal(a.status(token).imported,248);assert.equal(requests.length,9);assert.equal(peak,1);
  const one=a.report(token,{from:Date.UTC(2020,0,1),through:Date.UTC(2020,0,31)});assert.equal(one.overall.games,31);
  a.refresh(token);await a.waitForIdle();assert.equal(a.status(token).imported,248);assert.equal(requests.length,18);assert.ok(requests.slice(10).every(x=>x[1]==='"month-v1"'));
  await a.close();
});
test('truncated monthly stream never advances checkpoint; resume repeats committed batch without duplicate games',async()=>{
  let failed=true,requests=0;
  const base='https://api.chess.com/pub/player/alice/games';
  const fetchImpl=async(url)=>{
    if(url===base+'/archives')return Response.json({archives:[base+'/2020/01']});
    requests++;const games=Array.from({length:120},(_,i)=>({rules:'chess',url:'https://www.chess.com/game/live/'+(i+1),end_time:BASE/1000+i,time_class:'blitz',rated:true,pgn:pgn(i)}));
    const json=JSON.stringify({games});
    return new Response(failed?json.slice(0,-2):json,{headers:{'content-type':'application/json'}});
  };
  const a=createCareerArchive({fetchImpl,now:()=>BASE+100000});const token=a.start({platform:'chess.com',username:'alice',permitted:true}).jobToken;await a.waitForIdle();
  assert.equal(a.status(token).status,'failed');assert.equal(a.status(token).imported,100);
  failed=false;a.resume(token);await a.waitForIdle();assert.equal(a.status(token).complete,true);assert.equal(a.status(token).imported,120);assert.equal(a.status(token).duplicateObservations,100);assert.equal(requests,2);await a.close();
});
test('local normalized batches atomically checkpoint, preserve exact aggregate counts, reject mixing token types and compare against bounded old report',async()=>{
  const a=createCareerArchive(),initial=a.startLocal({player:'Alice',permitted:true,sourceKind:'local-store'}),token=initial.jobToken;
  const games=Array.from({length:401},(_,i)=>normalizeCareerPgns(pgn(i,{result:i%4===0?'1/2-1/2':'1-0',color:i%2?'white':'black'})).games[0]);
  let next=0;
  for(let i=0;i<games.length;i+=100){const chunk=games.slice(i,i+100),old=next;next+=chunk.length;a.appendGames(token,chunk,{expectedCursor:old,nextCursor:next});}
  assert.equal(a.status(token).localCursor,401);assert.throws(()=>a.appendGames(token,games.slice(0,1),{expectedCursor:0,nextCursor:1}),/cursor/i);
  assert.throws(()=>a.appendPgn(token,pgn(999)),/cursor-managed/);
  a.finishLocal(token);const report=a.report(token);assert.equal(report.overall.games,401);assert.equal(report.wrapped.games,401);assert.equal(report.overall.colors.white.games,200);assert.equal(report.overall.clock.moves,401);
  const white=a.report(token,{color:'white'}),expected=buildCareerReport({games:games.filter((_,i)=>i%2),player:'Alice'});
  assert.equal(white.overall.games,expected.overall.games);assert.equal(white.overall.wins,expected.overall.wins);assert.equal(white.overall.clock.medianSeconds,expected.overall.clock.medianSeconds);
  a.resumeLocal(token);a.appendGames(token,games.slice(0,1),{expectedCursor:401,nextCursor:402});a.finishLocal(token);
  assert.equal(a.status(token).imported,401);assert.equal(a.status(token).duplicateObservations,1);
  const pg=a.startLocal({player:'Alice',permitted:true});a.appendPgn(pg.jobToken,pgn(1000));assert.equal(a.status(pg.jobToken).imported,1);
  assert.equal(a.deleteLocalArchives().deleted,2);await a.close();
});
test('opt-in private helper exposes archive methods, rejects spoofed token and raw evidence by default',async t=>{
  const a=createCareerArchive({fetchImpl:async()=>ndjson([lichessGame(1)]),now:()=>BASE+10000});
  const server=createPublicHistoryServer({careerArchive:a,fetchCareerHistory:async()=>({games:[]}),buildCareerReport:()=>({})});
  try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});}
  catch(e){await a.close();if(['EPERM','EACCES'].includes(e.code)){t.skip('Environment blocks loopback listener.');return;}throw e;}
  t.after(()=>new Promise(r=>server.close(r)));
  const ask=(action,body)=>fetch('http://127.0.0.1:'+server.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await ask('start',{platform:'lichess',username:'https://host',permitted:true})).status,400);
  const response=await ask('start',{platform:'lichess',username:'alice',permitted:true});assert.equal(response.status,202);const {jobToken}=await response.json();await a.waitForIdle();
  assert.equal((await ask('status',{jobToken:'a'.repeat(43)})).status,404);
  assert.equal((await ask('evidence',{jobToken})).status,422);
  const report=await (await ask('report',{jobToken,filters:{timeClasses:['rapid']}})).json();assert.equal(report.overall.games,1);assert.ok(!JSON.stringify(report).includes('[White'));
  assert.equal((await ask('delete',{jobToken})).status,200);
});

test('local archives do not expire at the public cache TTL and can be erased explicitly',async()=>{
  let clock=BASE;const a=createCareerArchive({now:()=>clock,ttlMs:86400000});
  const token=a.startLocal({player:'Alice',permitted:true}).jobToken;a.appendPgn(token,pgn(1));a.finishLocal(token);
  clock+=10*86400000;assert.equal(a.status(token).imported,1);assert.equal(a.deleteLocalArchives().deleted,1);assert.throws(()=>a.status(token));await a.close();
});

test('local PGN stream crosses the old 400-game limit and ignores result tokens inside comments/variations',async()=>{
  const a=createCareerArchive(),token=a.startLocal({player:'alice',permitted:true}).jobToken;
  const all=Array.from({length:450},(_,i)=>pgn(i).replace('1. e4','1. e4 { result 1-0 inside note } (1. d4 d5)')).join('\n');
  async function* chunks(){const buf=Buffer.from(all);for(let i=0;i<buf.length;i+=317)yield buf.subarray(i,i+317);}
  await appendCareerPgnStream(a,token,chunks());a.finishLocal(token);assert.equal(a.status(token).imported,450);
  assert.equal(a.report(token).overall.games,450);await a.close();
});

test('reopening sweeps expired public rows instead of merely denying tokens, retaining local derived archive',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-expire-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,'career.sqlite');
  const fetchImpl=async()=>ndjson([lichessGame(1)]),ttlMs=86400000,clock=BASE+10000;
  let a=createCareerArchive({path,fetchImpl,ttlMs,now:()=>clock});
  const publicToken=a.start({platform:'lichess',username:'alice',permitted:true}).jobToken;await a.waitForIdle();
  const localToken=a.startLocal({player:'alice',permitted:true}).jobToken;a.appendPgn(localToken,pgn(123));a.finishLocal(localToken);
  await a.close();
  a=createCareerArchive({path,fetchImpl,ttlMs,now:()=>clock+ttlMs+10});
  assert.throws(()=>a.status(publicToken),/expired|unavailable/);assert.equal(a.status(localToken).imported,1);await a.close();
  const db=new DatabaseSync(path,{readOnly:true});assert.equal(db.prepare("SELECT count(*) n FROM career_archive_jobs WHERE platform!='pgn'").get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM career_archive_games').get().n,1);db.close();
});
test('conflicting generic PGN duplicates preserve game totals but withdraw unverified clock and rating metadata',async()=>{
  const a=createCareerArchive(),token=a.startLocal({player:'alice',permitted:true}).jobToken;
  const first=pgn(1),second=first.replace('0:04:50','0:04:40').replace('1500','1550');
  a.appendPgn(token,first+'\n'+first.replace('Archive fixture','Other event'));
  assert.equal(a.status(token).pgnMetadataConflicts,0);
  a.appendPgn(token,second);
  assert.equal(a.status(token).imported,1);assert.equal(a.status(token).pgnMetadataConflicts,1);
  a.appendPgn(token,first);a.finishLocal(token);
  const report=a.report(token);assert.equal(report.overall.games,1);assert.equal(report.overall.clock.moves,0);assert.equal(report.pools[0].ratings.length,0);
  assert.equal(a.page(token).entries.length,1);assert.ok(!a.page(token).entries[0].pgn.includes('%clk'));
  await a.close();
});
test('provider Retry-After is persisted across archive process lifetimes and new jobs cannot bypass it',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-rate-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'archive.sqlite'),clock=BASE+10000;
  const fetchImpl=async()=>new Response('limited',{status:429,headers:{'retry-after':'120'}});
  let a=createCareerArchive({path,fetchImpl,now:()=>clock});const token=a.start({platform:'chess.com',username:'alice',permitted:true}).jobToken;await a.waitForIdle();
  assert.ok(a.status(token).retryAfterAt>=clock+120000);await a.close();
  a=createCareerArchive({path,fetchImpl,now:()=>clock+1000});assert.throws(()=>a.resume(token),/rate limited/);assert.throws(()=>a.start({platform:'chess.com',username:'bob',permitted:true}),/rate limited/);await a.close();
});
