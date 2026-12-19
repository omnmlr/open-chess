import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {Worker} from 'node:worker_threads';
import {performance} from 'node:perf_hooks';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createCareerArchive} from '../src/career-archive.mjs';
import {compareTwoCompletedCareerReports} from '../src/two-player-career-evidence.mjs';
const now=Date.UTC(2022,0,1), date=Date.UTC(2020,0,1);
const targetScope={from:date,through:date+86400000,source:'lichess',timeClasses:['rapid'],rated:true};
const names=['fixture-left','fixture-right'];
function row(n,white,black,{rated=true,perf='rapid',result='1-0',createdAt=date+n*1000}={}){
 return {id:n.toString(36).padStart(8,'0'),variant:'standard',status:'resign',createdAt,perf,rated,
  pgn:`[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n[UTCDate "2020.01.01"]\n[WhiteElo "1240"]\n[BlackElo "1300"]\n[TimeControl "600+0"]\n\n1. e4 { [%clk 0:09:57] } e5 { [%clk 0:09:53] } 2. Nc3 { [%clk 0:09:40] } Nc6 { [%clk 0:09:38] } ${result}\n`};
}
async function staged(t,{path,clock=()=>now}={}){
 const data={
  'fixture-left':[row(8,'fixture-left','fixture-peer'),row(7,'fixture-left','fixture-peer',{result:'1/2-1/2'}),row(6,'fixture-left','fixture-peer',{rated:false}),row(2,'fixture-left','fixture-peer',{perf:'blitz'}),row(1,'fixture-left','other-peer',{createdAt:date-1000})],
  'fixture-right':[row(5,'fixture-peer','fixture-right'),row(4,'fixture-right','fixture-peer',{rated:false}),row(3,'fixture-right','fixture-peer',{perf:'blitz'})]
 };
 const requests=[];
 const archive=createCareerArchive({path,now:clock,fetchImpl:async(url,options)=>{
  const u=new URL(url);assert.equal(u.hostname,'lichess.org');assert.equal(options.credentials,'omit');
  const player=u.pathname.split('/').at(-1),rows=data[player];assert.ok(rows);requests.push(player);
  const bound=Number(u.searchParams.get('until'));
  const after=Number(u.searchParams.get('since')??0);
  return new Response(rows.filter(r=>r.createdAt<bound&&r.createdAt>after).sort((a,b)=>b.createdAt-a.createdAt).map(x=>JSON.stringify(x)+'\n').join(''),{headers:{'content-type':'application/x-ndjson'}});
 }});
 t.after(()=>archive.close());
 const tokens=[];
 for(const username of names){tokens.push(archive.start({platform:'lichess',username,permitted:true}).jobToken);await archive.waitForIdle();}
 const report=(i,filters=targetScope)=>archive.report(tokens[i],filters);
 return {archive,report,requests,tokens};
}
test('compares independently completed archive evidence in a common dated rated pool, without network/engine or implied skill',async t=>{
 const {report,requests,tokens}=await staged(t),before=requests.length;
 const result=compareTwoCompletedCareerReports({leftReport:report(0),rightReport:report(1,{rated:true,timeClasses:['rapid'],source:'lichess',through:targetScope.through,from:targetScope.from})});
 assert.equal(result.status,'descriptive');assert.equal(result.scope.dateBasis,'game-created');
 assert.deepEqual(result.left.outcomes,{games:2,wins:1,draws:1,losses:0,scorePercent:75});
 assert.deepEqual(result.right.outcomes,{games:1,wins:0,draws:0,losses:1,scorePercent:0});
 assert.equal(result.left.ratingSnapshots.recordedSnapshots,2);
 assert.equal(result.right.ratingSnapshots.latest.rating,1300);
 assert.equal(result.left.coverage.selectedDatedGames,2);assert.equal(result.right.coverage.selectedDatedGames,1);
 assert.equal(result.left.clockObservation.observedMoves,2);
 assert.equal(result.left.clockObservation.observedGames,2);
 assert.equal(result.left.clockObservation.selectedPlayerMoves,4);
 assert.equal(result.headToHead.status,'not-measured');
 assert.equal(result.deltas,undefined);assert.match(result.limitations[0],/never establish equal skill/);
 assert.equal(requests.length,before);
 const payload=JSON.stringify(result);
 assert.ok(tokens.every(token=>!payload.includes(token))&&!payload.includes('[White'));
});

test('rejects different filters, absent/partial and wrong source evidence, empty selections and same-account comparisons',async t=>{
 const {report}=await staged(t),base=report(0),other=report(1);
 const check=(leftReport,rightReport,code)=>{
  const r=compareTwoCompletedCareerReports({leftReport,rightReport});assert.equal(r.code,code);assert.equal(r.left,undefined);assert.equal(r.headToHead.status,'not-measured');
 };
 check(base,report(1,{...targetScope,from:date+1000}),'different-filters');
 check(base,report(1,{...targetScope,timeClasses:['blitz']}),'different-filters');
 check(base,report(1,{...targetScope,rated:false}),'different-filters');
 check(base,report(1,{...targetScope,source:'chess.com'}),'different-filters');
 check(base,report(1,{...targetScope,color:'black'}),'different-filters');
 check(base,report(1,{...targetScope,from:undefined}),'explicit-scope-required');
 check(base,{...other,archiveCoverage:{...other.archiveCoverage,complete:false,status:'paused'}},'scope-not-completed');
 check(base,{...other,archiveCoverage:{...other.archiveCoverage,snapshotAt:date}},'scope-not-completed');
 check(base,{...other,archiveCoverage:{...other.archiveCoverage,dateBasis:'game-ended'}},'scope-not-completed');
 check(base,{...other,archiveCoverage:{...other.archiveCoverage,progress:{...other.archiveCoverage.progress,committedGames:0,stage:'complete'}}},'scope-not-completed');
 check(base,{...other,archiveCoverage:{...other.archiveCoverage,selection:'incremental-refresh'}},'provider-window-not-established');
 check(base,{...other,archiveCoverage:{...other.archiveCoverage,historyTraversal:{...other.archiveCoverage.historyTraversal,terminalPageCommitted:false}}},'provider-window-not-established');
 check(base,{...other,coverage:{...other.coverage,inputGames:0}},'inconsistent-cohort-evidence');
 check(base,{...other,player:{name:'someone-else'}},'unverified-player-identity');
 check(base,base,'same-provider-account');
 check(base,{...other,pools:[]},'empty-selected-pool');
 check(base,{...other,pools:[...other.pools,...other.pools]},'different-or-mixed-pools');
 check(base,{...other,coverage:{...other.coverage,eligibleGames:6}},'inconsistent-cohort-evidence');
 check(base,{...other,filters:{...other.filters,website:'not-a-filter'}},'explicit-scope-required');
});

test('casual common-pool evidence suppresses ratings and does not equate equal-sized samples with equal skill',async t=>{
 const {report}=await staged(t),scope={...targetScope,rated:false};
 const result=compareTwoCompletedCareerReports({leftReport:report(0,scope),rightReport:report(1,scope)});
 assert.equal(result.status,'descriptive');
 assert.equal(result.left.outcomes.games,1);assert.equal(result.right.outcomes.games,1);
 assert.equal(result.left.ratingSnapshots,null);assert.equal(result.right.ratingSnapshots,null);
 assert.match(result.limitations[0],/Equal or unequal sample counts never establish equal skill/);
});

test('Chess.com uses completed end-time coverage and does not treat identical opponent names as head-to-head',async t=>{
 const fixtures={'fixture-a':row(1,'fixture-a','fixture-common'), 'fixture-b':row(2,'fixture-b','fixture-common')};
 let calls=0,clock=now,omitFirst=false;
 const archive=createCareerArchive({now:()=>clock,fetchImpl:async(url,options)=>{
  const u=new URL(url);assert.equal(u.hostname,'api.chess.com');assert.equal(options.credentials,'omit');
  const [,pub,player,username,games,op,...extra]=u.pathname.split('/');
  assert.equal(pub,'pub');assert.equal(player,'player');assert.equal(games,'games');assert.ok(Object.hasOwn(fixtures,username));
  calls++;
  if(op==='archives')return Response.json({archives:[u.origin+'/pub/player/'+username+'/games/2020/01']});
  assert.equal(op,'2020');assert.equal(extra[0],'01');const f=fixtures[username];
  if(omitFirst&&username==='fixture-a')return Response.json({games:[]});
  return Response.json({games:[{rules:'chess',url:'https://www.chess.com/game/live/'+Number.parseInt(f.id,36),end_time:f.createdAt/1000,time_class:'rapid',rated:true,pgn:f.pgn}]});
 }});
 t.after(()=>archive.close());
 const tokens=[];
 for(const username of Object.keys(fixtures)){tokens.push(archive.start({platform:'chess.com',username,permitted:true}).jobToken);await archive.waitForIdle();}
 const scope={...targetScope,source:'chess.com'},before=calls;
 const evidence=compareTwoCompletedCareerReports({leftReport:archive.report(tokens[0],scope),rightReport:archive.report(tokens[1],scope)});
 assert.equal(evidence.status,'descriptive');assert.equal(evidence.scope.dateBasis,'game-ended');
 assert.equal(evidence.left.outcomes.games,1);assert.equal(evidence.right.outcomes.games,1);
 assert.equal(evidence.headToHead.status,'not-measured');assert.equal(calls,before);
 const rightReport=archive.report(tokens[1],scope);
 omitFirst=true;clock+=86400000;
 archive.refresh(tokens[0]);await archive.waitForIdle();const retained=archive.report(tokens[0],scope);
 assert.equal(retained.archiveCoverage.complete,true);assert.equal(retained.archiveCoverage.selection,'incremental-refresh');
 assert.equal(retained.overall.games,1,'Incremental refresh retains the game omitted by the provider');
 const partial=compareTwoCompletedCareerReports({leftReport:retained,rightReport});
 assert.equal(partial.code,'provider-window-not-established');assert.equal(partial.left,undefined);
 clock+=86400000;archive.refresh(tokens[0],{full:true});await archive.waitForIdle();const reconciled=archive.report(tokens[0],scope);
 assert.equal(reconciled.archiveCoverage.complete,true);assert.equal(reconciled.overall.games,0,'Full reconciliation prunes the omitted game');
 assert.equal(compareTwoCompletedCareerReports({leftReport:reconciled,rightReport}).code,'empty-selected-pool');
});

test('suppresses clock metrics with inconsistent move/game denominators and labels provider rejects as cumulative',async t=>{
 const {report}=await staged(t),leftReport=report(0),orig=report(1);
 const rightReport={...orig,archiveCoverage:{...orig.archiveCoverage,rejectedObservations:45}};
 for(const bogus of [{moves:999},{games:2},{games:0},{playerMoves:999},{observedClockGames:99},{observedRemainingMoves:99}]){
  const invalid={...rightReport,pools:[{...rightReport.pools[0],clock:{...rightReport.pools[0].clock,...bogus}}]};
  const out=compareTwoCompletedCareerReports({leftReport,rightReport:invalid});
  assert.equal(out.status,'descriptive');assert.equal(out.right.clockObservation,null);
  assert.equal(out.right.coverage.archiveCumulativeRejectedObservations,45);assert.equal(out.right.coverage.providerRejectedObservations,undefined);
  assert.match(out.limitations.at(-1),/not unique or selected-window counts/);
 }
});


test('experimental local stdio MCP uses two grants, hides unauthorized side, and recovers the pair after restart', {timeout:30000}, async t=>{
 const dir=mkdtempSync(join(tmpdir(),'oc-local-pair-')),localDb=join(dir,'fixture.sqlite');
 try{
  const {archive,tokens}=await staged(t,{path:localDb+'.career.sqlite',clock:Date.now});
  await archive.close();
  const tool='compare_two_local_player_archives',entry=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
  async function using(flag,fn){
   const env={...process.env,OPENCHESS_DB:localDb,OPENCHESS_EXPERIMENT_LOCAL_TWO_PLAYER:flag};
   const client=new Client({name:'local-pair-regression',version:'1.0'});
   await client.connect(new StdioClientTransport({command:process.execPath,args:[entry,'mcp'],env,stderr:'pipe'}));
   try{return await fn(client);}finally{await client.close();}
  }
  await using('0',async client=>assert.ok(!(await client.listTools()).tools.some(x=>x.name===tool)));
  const args={leftArchive:tokens[0],rightArchive:tokens[1],scope:targetScope};
  const good=await using('1',async client=>{
   assert.ok((await client.listTools()).tools.some(x=>x.name===tool&&x.annotations.readOnlyHint));
   const call=async input=>client.callTool({name:tool,arguments:input});
   const both=await call(args);assert.equal(both.isError??false,false);
   const out=JSON.parse(both.content[0].text);assert.equal(out.status,'descriptive');
   assert.equal(out.left.outcomes.games,2);assert.equal(out.right.outcomes.games,1);
   const falseToken='x'.repeat(43);
   const bad='fixture-private-not-a-grant';
   const tooBig='fixture-long-secret'.repeat(10000);
   const mistakes=[{leftArchive:falseToken},{rightArchive:falseToken},{leftArchive:falseToken,rightArchive:falseToken},{rightArchive:tokens[0]},
    ...[bad,tooBig,undefined,null,42,{unexpected:'fixture-private'}].flatMap(value=>[{leftArchive:value},{rightArchive:value}])];
   const payloads=[];
   for(const override of mistakes){
    const result=await call({...args,...override});payloads.push(result.content[0].text);
    assert.equal(JSON.parse(payloads.at(-1)).code,'archive-pair-unavailable');
   }
   assert.equal(new Set(payloads).size,1);assert.ok([...payloads,both.content[0].text].every(p=>![...tokens,falseToken,bad,tooBig,'[White',localDb].some(x=>p.includes(x))));
   assert.equal((await call({...args,scope:{...targetScope,from:undefined}})).isError,true);
   assert.equal((await call({...args,scope:{...targetScope,source:undefined}})).isError,true);
   assert.equal(JSON.parse((await call({...args,scope:{...targetScope,through:targetScope.from+367*86400000}})).content[0].text).code,'explicit-scope-required');
   return out;
  });
  await using('1',async client=>{
   const after=await client.callTool({name:tool,arguments:args});
   assert.deepEqual(JSON.parse(after.content[0].text),good);
  });
  // Artificial extra clock observations test the combined hard budget without a network scan.
  const db=new DatabaseSync(localDb+'.career.sqlite');
  try{
   const {job,gkey}=db.prepare("SELECT job,gkey FROM career_archive_games WHERE time_class='rapid' AND rated=1 AND played_at BETWEEN ? AND ? LIMIT 1").get(targetScope.from,targetScope.through);
   db.prepare(`INSERT INTO career_archive_clocks(job,gkey,ply,san,phase)
    WITH RECURSIVE nn(n) AS (SELECT 301 UNION ALL SELECT n+1 FROM nn WHERE n<16301)
    SELECT ?,?,n,'e4','opening' FROM nn`).run(job,gkey);
  }finally{db.close();}
  const assertLimit=()=>using('1',async client=>{
   const result=JSON.parse((await client.callTool({name:tool,arguments:args})).content[0].text);
   assert.equal(result.code,'local-work-limit');assert.equal(result.left,undefined);assert.equal(result.right,undefined);
  });
  await assertLimit();
  const gameCap=new DatabaseSync(localDb+'.career.sqlite');
  try{
   gameCap.exec(`DELETE FROM career_archive_clocks WHERE ply>=301;
    WITH RECURSIVE nn(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nn WHERE n<4001),
    seed AS (SELECT job,source,played_at,pgn FROM career_archive_games LIMIT 1)
    INSERT INTO career_archive_games(job,gkey,canonical,source,played_at,time_class,rated,color,outcome,half_moves,own_moves,flagged,pgn,digest)
    SELECT job,'cap'||n,'cap'||n,source,played_at,'rapid',1,'white','win',4,2,0,pgn,'cap'||n FROM nn CROSS JOIN seed;`);
  }finally{gameCap.close();}
  await assertLimit();
  // At all three combined admission limits: 4,000 cached games, 1,000
  // selected games and 16,000 selected clock rows. The two identities come
  // from the provider tape; the added rows are entirely synthetic.
  const benchDb=new DatabaseSync(localDb+'.career.sqlite');
  try{
   benchDb.exec(`DELETE FROM career_archive_clocks; DELETE FROM career_archive_games;
    WITH RECURSIVE nn(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nn WHERE n<2000)
    INSERT INTO career_archive_games(job,gkey,canonical,source,played_at,time_class,rated,color,outcome,half_moves,own_moves,flagged,pgn,digest)
    SELECT j.id,'bench'||n,'bench'||n,'lichess',${date}+n,CASE WHEN n<=500 THEN 'rapid' ELSE 'blitz' END,1,
      'white','win',32,16,0,'fixture','bench'||n FROM nn CROSS JOIN career_archive_jobs j;
    WITH RECURSIVE nn(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nn WHERE n<16)
    INSERT INTO career_archive_clocks(job,gkey,ply,san,phase,elapsed,remaining)
    SELECT g.job,g.gkey,n,'e4','opening',n,600-n FROM nn CROSS JOIN career_archive_games g WHERE g.time_class='rapid';`);
  }finally{benchDb.close();}
  if(process.env.OPENCHESS_PAIR_MEASURE==='1'){
   const workers=Array.from({length:2},()=>new Worker("setInterval(()=>{const until=Date.now()+80;while(Date.now()<until){}},100)",{eval:true}));
   try{
    await using('1',async client=>{
     const samples=[];let completed=0,limits=0;
     for(let i=0;i<31;i++){
      const begin=performance.now(),result=await client.callTool({name:tool,arguments:args});
      const elapsed=performance.now()-begin;
      const out=JSON.parse(result.content[0].text);
      if(i>0)samples.push(elapsed);
      if(out.status==='descriptive'){completed++;assert.equal(out.left.outcomes.games,500);assert.equal(out.right.outcomes.games,500);}
      else{assert.equal(out.code,'local-work-limit');limits++;}
     }
     samples.sort((a,b)=>a-b);console.log('pair benchmark ms',JSON.stringify({median:samples[14],p95:samples[28],max:samples[29],completed,limits}));
    });
   }finally{await Promise.all(workers.map(worker=>worker.terminate()));}
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});
