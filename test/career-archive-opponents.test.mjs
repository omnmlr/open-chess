import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryJobClient,createPublicHistoryServer} from '../src/consumer-public-history.mjs';

const when=Date.UTC(2020,0,1);
const network=()=>{throw new Error('Opponent lookup must not call the network');};
function pgn(black,{day=1,line='1. e4 e5',result='1-0',white='fixture-owner',date=true}={}){
 return `[White "${white}"]
[Black "${black}"]
[Result "${result}"]
${date?'[UTCDate "2020.01.'+String(day).padStart(2,'0')+'"]\n':''}[WhiteElo "1240"]
[BlackElo "1300"]
[TimeControl "600+0"]

${line} ${result}
`;
}
const tokens=archive=>{
 const a=archive.startLocal({player:'fixture-owner',sourceKind:'pgn',permitted:true}).jobToken;
 const b=archive.startLocal({player:'separate-owner',sourceKind:'pgn',permitted:true}).jobToken;
 archive.appendPgn(a,[pgn('FixtureDaniel1000',{day:6,line:'1. e4 c5'}),pgn('fixturedaniel1000',{day:3,line:'1. d4 d5',result:'0-1'}),pgn('FixtureDaniel1000',{day:3,line:'1. c4 e5',result:'1/2-1/2'}),pgn('FixtureDhaniel100',{day:1,line:'1. Nf3 d5'}),pgn('FixtureMason',{date:false,line:'1. g3 e5'}),pgn('fixture-owner',{white:'FixtureDaniel1000',day:2,line:'1. b3 d5',result:'0-1'})].join('\n'));
 archive.appendPgn(b,pgn('HiddenFixtureOpponent',{white:'separate-owner',line:'1. a3 d5'}));
 archive.finishLocal(a);archive.finishLocal(b);
 return {a,b};
};
test('existing-archive opponent discovery: exact/case-fold, ranking, spelling hints, isolation, filters and stable page',async t=>{
 const archive=createCareerArchive({fetchImpl:network,now:()=>when});t.after(()=>archive.close());
 const {a,b}=tokens(archive);
 const exact=archive.opponents(a,{query:'FIXTUREDANIEL1000'});
 assert.equal(exact.identityStatus,'exact-in-archive');
 assert.equal(exact.candidates[0].encounters,4);
 assert.equal(exact.candidates[0].wins,2);
 assert.equal(exact.candidates[0].losses,1);
 assert.equal(exact.candidates[0].draws,1);
 assert.equal(exact.coverage.pendingGames,0);
 assert.equal(archive.opponents(a,{query:'DANIEL1000'}).candidates[0].match,'substring');
 assert.equal(archive.opponents(a,{query:'FixtureDainel1000'}).candidates[0].match,'spelling');
 assert.equal(archive.opponents(a,{query:'FixtureDaniel'}).identityStatus,'needs-confirmation');
 const aliases=archive.opponents(a,{query:'FixtureDheniel'});
 assert.equal(aliases.identityStatus,'needs-confirmation');
 assert.deepEqual(aliases.candidates.map(x=>x.username).sort(),['fixturedaniel1000','fixturedhaniel100']);
 assert.equal(archive.opponents(a,{limit:1}).candidates[0].username,'fixturedaniel1000');
 assert.equal(archive.opponents(a,{query:'HiddenFixtureOpponent'}).identityStatus,'no-match-in-scope');
 assert.equal(archive.opponents(b,{query:'HiddenFixtureOpponent'}).identityStatus,'exact-in-archive');
 assert.throws(()=>archive.opponents('A'.repeat(43),{query:'FixtureDaniel1000'}),/expired or unavailable/i);
 assert.equal(JSON.stringify(exact).includes(a),false);
 assert.throws(()=>archive.opponents(a,{query:'%_'}),/characters/i);
 assert.equal(archive.opponents(a,{query:'FixtureDaniel1000',filters:{color:'black'}}).candidates[0].encounters,1);
 const result1=archive.opponentGames(a,{opponent:'FixtureDaniel1000',limit:2}),result2=archive.opponentGames(a,{opponent:'FixtureDaniel1000',cursor:result1.nextCursor,limit:2});
 assert.deepEqual(result1.totals,{encounters:4,wins:2,draws:1,losses:1});
 assert.equal(result1.games[0].playedAt,Date.UTC(2020,0,6));
 assert.equal(result1.games[1].playedAt,result2.games[0].playedAt);
 assert.equal(result2.nextCursor,null);
 assert.equal(new Set([...result1.games,...result2.games].map(g=>g.gameId)).size,4);
 assert.equal(archive.opponentGames(a,{opponent:'FixtureDhaniel'}).games.length,0);
 assert.equal('pgn' in result1.games[0],false);
 assert.deepEqual(archive.opponentGames(b,{opponent:'FixtureDaniel1000'}).games,[]);
});

test('legacy archives resume bounded name backfill across restart without reading other archives',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'oc-opponents-')),path=join(dir,'career.sqlite');
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const open=()=>createCareerArchive({path,fetchImpl:network,now:()=>when});
 let archive=open();t.after(()=>archive.close());
 const {a,b}=tokens(archive);await archive.close();
 const db=new DatabaseSync(path);
 const rows=db.prepare('SELECT job,gkey FROM career_archive_games WHERE opponent_key=?').all('fixturedaniel1000'),{job,gkey}=rows[0];
 const columns=db.prepare('PRAGMA table_info(career_archive_games)').all().map(x=>x.name);
 const insert=db.prepare('INSERT INTO career_archive_games('+columns.join(',')+') SELECT '+columns.map(x=>x==='gkey'?'?':x).join(',')+' FROM career_archive_games WHERE job=? AND gkey=?');
 db.exec('BEGIN');
 for(let i=0;i<520;i++)insert.run('fixture-migration-'+String(i).padStart(4,'0'),job,gkey);
 db.exec('COMMIT; DROP INDEX career_archive_opponent_pending; DROP INDEX career_archive_opponent_seen; ALTER TABLE career_archive_games DROP COLUMN opponent_name; ALTER TABLE career_archive_games DROP COLUMN opponent_key');
 db.close();
 archive=open();const first=archive.opponents(a,{query:'fixtureDaniel1000'});
 assert.equal(first.coverage.backfilledThisCall,512);
 assert.equal(first.coverage.pendingGames,14);
 assert.equal(first.nextOffset,null);
 await archive.close();
 archive=open();const second=archive.opponents(a,{query:'fixtureDaniel1000'});
 assert.equal(second.coverage.backfilledThisCall,14);
 assert.equal(second.coverage.pendingGames,0);
 assert.equal(second.candidates[0].encounters,524);
 const other=archive.opponents(b,{query:'HiddenFixtureOpponent'});
 assert.equal(other.coverage.backfilledThisCall,1);
 await archive.close();
 const planner=new DatabaseSync(path,{readOnly:true});t.after(()=>planner.close());
 const detail=planner.prepare("EXPLAIN QUERY PLAN SELECT gkey,played_at FROM career_archive_games WHERE job=? AND opponent_key>'' AND opponent_key=? ORDER BY played_at DESC,gkey LIMIT 20").all(job,'fixturedaniel1000').map(x=>x.detail).join('\n');
 assert.match(detail,/career_archive_opponent_seen/);
});

test('private helper socket exposes only capability-scoped compact opponent evidence',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'oc-opponents-socket-')),socket=join(dir,'s.sock');
 const archive=createCareerArchive({fetchImpl:network,now:()=>when});
 const {a,b}=tokens(archive);
 const helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:async()=>{throw Error('network not allowed');},buildCareerReport:()=>({})});
 try{await new Promise((resolve,reject)=>{helper.once('error',reject);helper.listen(socket,resolve);});}
 catch(e){await archive.close();rmSync(dir,{recursive:true,force:true});if(['EPERM','EACCES'].includes(e.code)){t.skip('Private socket unavailable.');return;}throw e;}
 t.after(async()=>{await new Promise(resolve=>helper.close(resolve));await archive.close();rmSync(dir,{recursive:true,force:true});});
 const client=createPublicHistoryJobClient({socketPath:socket,allowArchive:true});
 const first=await client.archiveOpponents({jobToken:a,query:'fixtureDainel1000'});
 assert.equal(first.identityStatus,'needs-confirmation');assert.equal(first.candidates[0].username,'fixturedaniel1000');
 assert.equal((await client.archiveOpponents({jobToken:b,query:'fixtureDainel1000'})).candidates.length,0);
 const row=await client.archiveOpponentGames({jobToken:a,opponent:first.candidates[0].username,limit:1});
 assert.equal(row.totals.encounters,4);
 const text=JSON.stringify(row);assert.ok(!text.includes('[White')&&!text.includes(a));
 await assert.rejects(client.archiveOpponents({jobToken:'a'.repeat(43),query:'fixtureDainel1000'}),/retrieval failed/i);
});

test('loopback helper opponent routes validate exact token and return no raw PGN or token on success or error',async t=>{
 const archive=createCareerArchive({fetchImpl:network,now:()=>when});
 const {a,b}=tokens(archive);
 const helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:async()=>{throw Error('network not allowed');},buildCareerReport:()=>({})});
 try{await new Promise((resolve,reject)=>{helper.once('error',reject);helper.listen(0,'127.0.0.1',resolve);});}
 catch(e){await archive.close();if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback unavailable.');return;}throw e;}
 t.after(async()=>{await new Promise(resolve=>helper.close(resolve));await archive.close();});
 const post=(action,body)=>fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const response=await post('opponents',{jobToken:a,query:'FixtureDheniel'});
 assert.equal(response.status,200);
 const raw=await response.text();assert.ok(!raw.includes('[White')&&!raw.includes(a));
 const found=JSON.parse(raw);assert.equal(found.identityStatus,'needs-confirmation');assert.equal(found.candidates.length,2);
 const other=await (await post('opponents',{jobToken:b,query:'FixtureDheniel'})).json();assert.equal(other.candidates.length,0);
 const picked=await (await post('opponentGames',{jobToken:a,opponent:found.candidates[0].username})).json();
 assert.ok(picked.totals.encounters>0);assert.ok(!JSON.stringify(picked).includes('[White'));
 const invalid=await post('opponents',{jobToken:'a'.repeat(43),query:'FixtureDheniel'});
 assert.equal(invalid.status,404);assert.deepEqual(await invalid.json(),{error:'Archive expired or unavailable.'});
 const malformed=await post('opponentGames',{jobToken:a,opponent:'FixtureDaniel1000',pgn:'[White not permitted]'});
 assert.equal(malformed.status,400);assert.deepEqual(await malformed.json(),{error:'Invalid full-history request.'});
});
