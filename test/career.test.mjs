import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parsePgn} from '../src/history.mjs';
import {careerClockRows,careerTimeControl} from '../src/career-clocks.mjs';
import {normalizeCareerEntries,normalizeCareerPgns,fetchCareerHistory} from '../src/career-history.mjs';
import {buildCareerReport,careerFromArchive} from '../src/career.mjs';
import {analyzeCareerGames,extractCareerDrills} from '../src/career-engine.mjs';
import {openStore,importHistory,filteredGames} from '../src/store.mjs';

function pgn({date='2026.12.01',time='12:00:00',white='Alice',black='Bob',whiteElo='1500',blackElo='1550',result='1-0',control='300+3',opening='Italian Game',eco='C50',termination='Normal',moves='1. e4 {[%clk 0:05:00]} e5 {[%clk 0:05:00]} 2. Nf3 {[%clk 0:04:52]} Nc6 {[%clk 0:04:58]} 3. Bc4 {[%clk 0:04:54]} Nf6 {[%clk 0:04:56]} 4. O-O {[%clk 0:04:10]} Be7 {[%clk 0:04:54]}' }={}){
 return `[Event "Test completed game"]\n[White "${white}"]\n[Black "${black}"]\n[UTCDate "${date}"]\n[UTCTime "${time}"]\n[WhiteElo "${whiteElo}"]\n[BlackElo "${blackElo}"]\n[TimeControl "${control}"]\n[ECO "${eco}"]\n[Opening "${opening}"]\n[Termination "${termination}"]\n[Result "${result}"]\n\n${moves} ${result}`;
}
function entry(p,{id='unique01',timeClass='blitz',source='lichess',rated=true,day=1}={}){return {pgn:p,source,sourceId:id,playedAt:Date.UTC(2026,11,day,12),timeClass,rated};}
const norm=p=>normalizeCareerPgns(p).games[0];

test('mainline post-move clocks stay numeric; variations, malformed and duplicate tags abstain',()=>{
 const game=norm(pgn({moves:'1.e4 {[%clk 0:05:00.1] [%eval 900]} (1.d4 {[%clk 0:00:01]}) e5 {[%clk 0:05:00]} 2.Nf3 {[%clk 0:04:58]} {[%clk 0:04:59]} Nc6 {[%clk 0:07:99]} 3.Bc4 {[%clk 0:04:55]} Nf6'}));
 assert.deepEqual(game.plies.map(x=>x.clockSeconds??null),[300.1,300,null,null,295,null]);
 assert.ok(!JSON.stringify(game).includes('%eval'));assert.equal(game.headers.Termination,'Normal');
});

test('Fischer accounting, phase evidence, missing observations, adjustments and unsupported controls',()=>{
 const game=norm(pgn());
 assert.deepEqual(careerClockRows(game,'w').map(x=>x.elapsed),[null,11,1,47]);
 assert.deepEqual(careerClockRows(game,'b').map(x=>x.elapsed),[null,5,5,5]);
 const gap=norm(pgn({moves:'1.e4 {[%clk 0:05:00]} e5 2.Nf3 Nc6 3.Bc4 {[%clk 0:04:55]} Nf6 4.O-O {[%clk 0:05:06]} Be7 5.d3 {[%clk 0:04:50]} O-O'}));
 assert.deepEqual(careerClockRows(gap,'w').map(x=>x.elapsed),[null,null,null,null,19]);
 assert.deepEqual(careerClockRows(gap,'w').map(x=>x.reason),['no-adjacent-same-color-clock','missing-or-impossible-clock','no-adjacent-same-color-clock','clock-adjustment',null]);
 assert.equal(careerTimeControl('300+3').increment,3);assert.equal(careerTimeControl('40/7200:3600'),null);assert.equal(careerTimeControl('1/3600'),null);
 assert.deepEqual(careerClockRows({...game,headers:{...game.headers,TimeControl:'1/3600'}},'w'),[]);
});

test('report compares matching same-source pools, handles color correctly and uses no invented engine evidence',()=>{
 const records=[];
 const rMoves='1. e4 {[%clk 0:10:00]} e5 {[%clk 0:10:00]} 2. Nf3 {[%clk 0:09:40]} Nc6 {[%clk 0:09:50]} 3. Bc4 {[%clk 0:09:20]} Nf6 {[%clk 0:09:40]}';
 const bMoves='1. e4 {[%clk 0:05:00]} e5 {[%clk 0:05:00]} 2. Nf3 {[%clk 0:00:20]} Nc6 {[%clk 0:00:20]} 3. Bc4 {[%clk 0:00:10]} Nf6 {[%clk 0:00:10]}';
 for(let day=1;day<=3;day++){
   const base={date:`2026.12.0${day}`,white:day===2?'Bob':'Alice',black:day===2?'Alice':'Bob',whiteElo:day===2?'1550':'1500',blackElo:day===2?'1500':'1550'};
   records.push(entry(pgn({...base,time:'12:00:00',moves:rMoves,control:'600+0',result:day===2?'0-1':day===3?'1/2-1/2':'1-0'}),{id:`rapid00${day}`,timeClass:'rapid',day}));
   records.push(entry(pgn({...base,time:'12:10:00',moves:bMoves,control:'300+0',termination:day===1?'Time forfeit':'Normal',result:day===2?'1-0':'0-1'}),{id:`blitz00${day}`,day}));
 }
 const extra=entry(pgn({date:'2026.12.08',result:'0-1'}),{id:'casual01',rated:false,day:8});
 const imported=normalizeCareerEntries([...records,extra,records[0]]);assert.equal(imported.games.length,7);assert.equal(imported.rejected[0].reason,'Duplicate game');
 const report=buildCareerReport({games:imported.games,player:'aLiCe'});
 assert.equal(report.overall.games,7);assert.equal(report.overall.wins,2);assert.equal(report.overall.draws,1);assert.equal(report.overall.losses,4);
 const diff=report.rapidVsBlitz[0];assert.equal(report.rapidVsBlitz.length,1);assert.equal(diff.matched.pairs,3);assert.equal(diff.rapid.games,3);assert.equal(diff.blitz.games,3);
 assert.equal(diff.rapid.scorePercentage,83.3);assert.equal(diff.blitz.scorePercentage,0);assert.equal(diff.blitz.clock.flaggedLosses,1);
 assert.equal(diff.blitz.clock.timeTroubleGames,3);assert.equal(diff.blitz.clock.timeTroubleMoves,3);
 assert.equal(diff.blitz.clock.longestObservedMoves[0].elapsed,280);assert.equal(diff.blitz.clock.longestObservedMoves[0].phase,'opening');
 assert.equal(diff.blitz.engine.flaggedLosses,1);assert.equal(diff.blitz.engine.flaggedFinalPositionsMeasured,0);assert.equal(diff.blitz.engine.flaggedFinalPositionAdvantageRate,null);
 assert.equal(diff.rapid.clock.estimatedThinkingSeconds,100);assert.equal(diff.blitz.clock.estimatedThinkingSeconds,870);
 assert.ok(!report.trainingPlan.some(r=>r.title==='Clock discipline'));assert.ok(report.trainingPlan.some(r=>r.title==='Collect a matched sample'));assert.equal(report.coverage.engineGames,0);
 assert.equal(report.skillDimensions.find(d=>d.id==='tactical-awareness').status,'insufficient-evidence');
 assert.equal(report.overall.engine.medianCpLoss,null);assert.equal(report.overall.engine.largeLossPercentage,null);
 assert.equal(report.wrapped.moves,22);assert.equal(report.pools.length,3);
 const filtered=buildCareerReport({games:imported.games,player:'Alice',from:Date.UTC(2026,11,2),through:Date.UTC(2026,11,3,23,59)});
 assert.equal(filtered.coverage.eligibleGames,4);assert.equal(filtered.coverage.skipped.outsidePeriod,3);
 assert.throws(()=>buildCareerReport({games:imported.games,player:'Alice',engineEvidence:{kind:'career-stockfish-receipt'}}),/actual current/);
});

test('missing clock and anonymous unknown time data stay unknown; source provenance is not inferred from PGN tags',()=>{
 const g=norm(pgn({control:'?',moves:'1.e4 e5 2.Nf3 Nc6',result:'1/2-1/2'}));
 const report=buildCareerReport({games:[g],player:'Alice'});
 assert.equal(report.pools[0].timeClass,'unclassified');assert.equal(report.pools[0].rated,null);assert.equal(report.overall.scorePercentage,50);
 assert.equal(report.overall.clock.medianSeconds,null);assert.equal(report.overall.clock.medianBudgetPercent,null);assert.equal(report.overall.estimatedThinkingSeconds,null);
 assert.equal(report.overall.clock.timeTroubleGamePercentage,null);assert.equal(report.skillDimensions[0].status,'insufficient-evidence');
 const empty=buildCareerReport({games:[g],player:'Not present'});assert.equal(empty.overall.games,0);assert.equal(empty.overall.scorePercentage,null);assert.equal(empty.wrapped.streaks.longestWin,null);
});

test('verified-provider replay beats duplicate generic PGN; distinct provider IDs remain distinct',()=>{
 const p=pgn();const {games}=normalizeCareerEntries([{pgn:p},entry(p),entry(p,{id:'unique02'})]);
 const r=buildCareerReport({games,player:'Alice'});assert.equal(r.coverage.eligibleGames,2);assert.equal(r.coverage.skipped.duplicate,1);
});

test('re-import enriches same local replay clocks and termination but never overwrites or misattributes a source ID',()=>{
 const dir=mkdtempSync(join(tmpdir(),'oc-career-archive-'));let db;
 try{
  db=openStore(join(dir,'player.db'));
  const original=pgn().replace(/\s*\{\[%clk [^}]+\]\}/g,'').replace('[Termination "Normal"]\n','');
  const info=entry(original);assert.equal(importHistory(db,[info]).inserted,1);
  const withClocks=entry(pgn({termination:'Time forfeit'}));assert.equal(importHistory(db,[withClocks]).duplicates,1);
  let games=filteredGames(db,{player:'Alice',source:'lichess',timeControl:'blitz',complete:true});assert.equal(games.length,1);assert.equal(games[0].plies[0].clockSeconds,300);assert.equal(games[0].headers.Termination,'Time forfeit');
  const conflict=entry(pgn({moves:'1.d4 d5 2.c4 e6'}));assert.match(importHistory(db,[conflict]).rejected[0].reason,/different replay/);
  const changed=entry(pgn().replace('0:05:00','0:04:00'));assert.equal(importHistory(db,[changed]).duplicates,1);
  games=filteredGames(db,{source:'lichess',timeControl:'blitz'});assert.equal(games[0].plies[0].clockSeconds,300);assert.equal(games[0].headers.Termination,'Time forfeit');
  assert.equal(careerFromArchive(db,{player:'Alice',source:'lichess',timeClasses:['blitz']}).coverage.eligibleGames,1);
 }finally{db?.close();rmSync(dir,{recursive:true,force:true});}
});

const ndjson=records=>new Response(records.map(x=>JSON.stringify(x)).join('\n'),{headers:{'content-type':'application/x-ndjson'}});
const json=data=>new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
test('Lichess local class quotas use one creation-ordered raw prefix, disclose underfill and preserve cancellation',async()=>{
 const calls=[];const make=(id,speed,day,extra={})=>({id,pgn:pgn({control:speed==='rapid'?'600+0':'300+3'}),variant:'standard',status:'resign',speed,rated:true,createdAt:Date.UTC(2026,11,day),...extra});
 const fetchImpl=async (url,options)=>{
   calls.push(url);const target=new URL(url);assert.equal(target.hostname,'lichess.org');assert.equal(target.searchParams.has('perfType'),false);assert.equal(target.searchParams.get('finished'),'true');assert.equal(target.searchParams.get('ongoing'),'false');assert.equal(target.searchParams.get('max'),'2');assert.equal(options.credentials,'omit');
   return ndjson([make('rapid001','rapid',2),make('blitz001','blitz',1)]);
 };
 let r=await fetchCareerHistory({platform:'lichess',username:'Alice',perPoolLimit:1,fetchImpl});assert.equal(calls.length,1);assert.equal(r.games.length,2);assert.equal(r.coverage.eligible,2);assert.equal(r.coverage.sourceScan.rawRecords,2);assert.equal(r.coverage.filledRequestedCount,true);
 let underfillCalls=0;
 r=await fetchCareerHistory({platform:'lichess',username:'Alice',perPoolLimit:2,fetchImpl:async(url)=>{
   underfillCalls++;assert.equal(new URL(url).searchParams.get('max'),'4');
   return ndjson([make('blitz004','blitz',4),make('blitz003','blitz',3),make('blitz002','blitz',2),make('variant1','rapid',1,{variant:'chess960'})]);
 }});
 assert.equal(underfillCalls,1);assert.equal(r.coverage.requestedTotal,4);assert.equal(r.coverage.filledRequestedCount,false);
 assert.equal(r.coverage.sourceScan.rawRecords,4);assert.equal(r.coverage.sourceScan.excludedBeforeReplay,2);assert.equal(r.coverage.sourceScan.quotaExclusions,1);
 assert.deepEqual(r.coverage.eligibleByClass,{blitz:2});assert.match(r.coverage.scope,/Rare classes may underfill/);
 const stop=new AbortController();let seen=0;
 const failed=fetchCareerHistory({platform:'lichess',username:'Alice',perPoolLimit:1,signal:stop.signal,fetchImpl:async(_url,opts)=>{seen++;return new Promise((_res,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}));}});
 stop.abort();await assert.rejects(failed,/cancelled/);assert.equal(seen,1);
 r=await fetchCareerHistory({platform:'lichess',username:'Alice',perPoolLimit:1,fetchImpl});assert.equal(r.games.length,2);
});

test('Chess.com scans each allowed archive once across both pools; casual/rated and invalid source paths stay separate',async()=>{
 const base='https://api.chess.com/pub/player/alice/games',requests=[];
 const g=(id,timeClass,end,rated=true)=>({url:`https://www.chess.com/game/live/${id}`,time_class:timeClass,end_time:end/1000,pgn:pgn({control:timeClass==='rapid'?'600':'300'}),rules:'chess',rated});
 const r=await fetchCareerHistory({platform:'chess.com',username:'Alice',perPoolLimit:1,since:Date.UTC(2026,11,1),through:Date.UTC(2026,11,31),fetchImpl:async url=>{
   requests.push(url);if(url.endsWith('/archives'))return json({archives:[base+'/2026/12',base+'/2026/11',base+'/2027/01','https://attacker.invalid/a']});
   return json({games:[g(111,'blitz',Date.UTC(2026,11,12)),g(112,'blitz',Date.UTC(2026,11,11)),g(113,'rapid',Date.UTC(2026,11,8),false)]});
 }});
 assert.deepEqual(requests,[base+'/archives',base+'/2026/12']);assert.equal(r.games.length,2);assert.deepEqual(r.games.map(x=>[x.sourceId,x.timeClass,x.rated]),[['live/111','blitz',true],['live/113','rapid',false]]);
 assert.equal(buildCareerReport({games:r.games,player:'Alice'}).rapidVsBlitz.length,0);
});

const stockfish=process.env.OPENCHESS_TEST_STOCKFISH??process.env.OPENCHESS_STOCKFISH??'/usr/games/stockfish';
test('actual Stockfish measures completed-game missed mate; no caller assertion is accepted',{skip:!existsSync(stockfish)},async()=>{
 const game=norm(pgn({white:'Alice',black:'Bob',result:'0-1',moves:'1.f3 e5 2.g4 Nc6'}));
 const evidence=await analyzeCareerGames({games:[game],player:'Bob',enginePath:stockfish,nodes:8000,maxGames:1,maxMoves:2,perGameMoves:2,timeoutMs:20000});
 assert.equal(evidence.measuredMoves,2);assert.ok(evidence.searches>=2);assert.equal(evidence.errors,0);
 const r=buildCareerReport({games:[game],player:'Bob',engineEvidence:evidence});assert.equal(r.coverage.engineGames,1);assert.equal(r.coverage.engineMoves,2);assert.equal(r.overall.engine.sampledMateMissGames,1);
 assert.throws(()=>buildCareerReport({games:[game],player:'Alice',engineEvidence:evidence}),/for this player/);
 assert.equal(r.trainingDrills.length,1);const publicDrill=r.trainingDrills[0];assert.equal(publicDrill.kind,'mate-in-one');assert.equal(publicDrill.solutions,undefined);assert.equal(publicDrill.reference,undefined);assert.equal(r.overall.engine.tacticalExamples[0].solutions,undefined);
 const privateDrill=extractCareerDrills({games:[game],player:'Bob',engineEvidence:evidence,includePrivateSolutions:true})[0];assert.deepEqual(privateDrill.solutions,['d8h4']);
 const review=buildCareerReport({games:[game],player:'Bob',engineEvidence:evidence,includeReviewLines:true});assert.deepEqual(review.overall.engine.tacticalExamples[0].solutions,['Qh4#']);
 const excluded=await analyzeCareerGames({games:[game],player:'Bob',from:Date.UTC(2027,0,1),enginePath:stockfish});assert.equal(excluded.eligibleGames,0);assert.equal(excluded.searches,0);
 const altered=structuredClone(game);altered.plies[0].uci='b2b3';assert.equal(buildCareerReport({games:[altered],player:'Bob',engineEvidence:evidence}).coverage.engineMoves,0);
});


test('large valid short PGN outputs remain bounded without dropping totals or time-control pools',()=>{
 const parts=[],controls=['15+0','60+0','300+0','600+0','1800+0','?'];
 for(let i=0;i<74;i++)parts.push(pgn({date:new Date(Date.UTC(2000+i%20,i%12,i%27+1)).toISOString().slice(0,10).replaceAll('-','.'),black:'Rival'+i,control:controls[i%controls.length],opening:'Long Opening '+i+' '+ 'x'.repeat(130),moves:'1.e4 e5'}));
 const games=normalizeCareerPgns(parts.join('\n\n')).games;
 const report=buildCareerReport({games,player:'Alice'});
 assert.equal(report.overall.games,74);assert.equal(report.pools.length,6);assert.equal(report.coverage.detailTrimmed,true);assert.ok(Buffer.byteLength(JSON.stringify(report))<=72*1024);
 assert.ok(report.rapidVsBlitz.every(x=>x.rapid.games&&x.blitz.games));assert.equal(report.wrapped.games,74);
});


test('actual engine distinguishes an objectively favorable recorded flag position from an unmeasured flag',{skip:!existsSync(stockfish)},async()=>{
 // Black flags immediately before playing the legal available mate Qh4#.
 // Synthetic completed-game case, not a claim about an actual online player.
 const game=norm(pgn({white:'Alice',black:'Bob',result:'1-0',termination:'Time forfeit',moves:'1.f3 e5 2.g4'}));
 const before=buildCareerReport({games:[game],player:'Bob'}).overall.engine;
 assert.equal(before.flaggedLosses,1);assert.equal(before.flaggedFinalPositionsMeasured,0);assert.equal(before.flaggedFinalPositionAdvantageRate,null);
 const receipt=await analyzeCareerGames({games:[game],player:'Bob',enginePath:stockfish,nodes:8000,maxGames:1,maxMoves:2,perGameMoves:1,timeoutMs:20000});
 const after=buildCareerReport({games:[game],player:'Bob',engineEvidence:receipt}).overall.engine;
 assert.equal(receipt.measuredFinalPositions,1);assert.equal(after.flaggedFinalPositionsMeasured,1);assert.equal(after.flaggedWithFinalPositionAdvantage,1);assert.equal(after.flaggedFinalPositionAdvantageRate,100);
});

test('latest history is one ordered unfiltered cross-class Lichess prefix without a quota',async()=>{
 const calls=[];const game=(id,timeClass,day,extra={})=>({id,pgn:pgn({date:`2026.12.${String(day).padStart(2,'0')}`}),variant:'standard',status:'resign',speed:timeClass,rated:true,createdAt:Date.UTC(2026,11,day),...extra});
 const r=await fetchCareerHistory({platform:'lichess',username:'Alice',latestLimit:3,fetchImpl:async(url,opts)=>{
  calls.push(url);const u=new URL(url);assert.equal(u.searchParams.get('max'),'3');assert.equal(u.searchParams.get('sort'),'dateDesc');assert.equal(u.searchParams.get('ongoing'),'false');assert.equal(u.searchParams.get('finished'),'true');assert.equal(u.searchParams.has('perfType'),false);assert.equal(opts.credentials,'omit');
  return ndjson([game('blitz007','blitz',7),game('blitz006','blitz',6),game('bullet05','bullet',5)]);
 }});
 assert.equal(calls.length,1);assert.deepEqual(r.games.map(g=>g.sourceId),['blitz007','blitz006','bullet05']);
 assert.deepEqual(r.entries.map(e=>e.sourceId),r.games.map(g=>g.sourceId));assert.equal(r.coverage.selection,'latest-completed');
 assert.equal(r.coverage.requestedLatestGames,3);assert.equal(r.coverage.requestedPerClass,undefined);assert.equal(r.coverage.requestedTotal,3);assert.equal(r.coverage.filledRequestedCount,true);
 assert.deepEqual(r.coverage.eligibleByClass,{bullet:1,blitz:2});assert.equal(r.coverage.dateBasis,'game-created');assert.equal(r.coverage.sourceScan.rawRecords,3);assert.match(r.coverage.scope,/not backfilled/);
});

test('latest mode rejects conflicting selections and invalid limits without network activity',async()=>{
 const common={platform:'lichess',username:'Alice',fetchImpl:()=>assert.fail('unexpected request')};
 for(const selection of [{latestLimit:0},{latestLimit:101},{latestLimit:1.5},{latestLimit:'5'},{latestLimit:null},{latestLimit:2,perPoolLimit:2},{latestLimit:2,timeClasses:['blitz']},{latestLimit:2,timeClasses:null},{perPoolLimit:null},{timeClasses:null}]){
  await assert.rejects(fetchCareerHistory({...common,...selection}),/limit|Limit|class|selection/i);
 }
});

test('latest coverage separates adapter entries, invalid replay and mismatched player; it never backfills',async()=>{
 const make=(id,pgnText,day)=>({id,pgn:pgnText,variant:'standard',status:'resign',speed:'rapid',rated:true,createdAt:Date.UTC(2026,11,day)});
 let requests=0;
 const r=await fetchCareerHistory({platform:'lichess',username:'Alice',latestLimit:3,fetchImpl:async()=>{
  requests++;return ndjson([make('other003',pgn({white:'Carol',black:'Dan'}),3),make('badpgn01',pgn()+'\n\n'+pgn({date:'2026.12.02'}),2),make('valid001',pgn(),1)]);
 }});
 assert.equal(requests,1);assert.equal(r.games.length,1);assert.equal(r.entries.length,1);assert.equal(r.entries[0].sourceId,'valid001');
 assert.equal(r.coverage.received,3);assert.equal(r.coverage.eligible,1);assert.equal(r.coverage.rejected,2);assert.equal(r.coverage.normalizationRejected,1);assert.equal(r.coverage.selectionSkipped.otherPlayer,1);assert.equal(r.coverage.filledRequestedCount,false);
 assert.match(r.coverage.scope,/not backfilled/);
});

test('Chess.com latest mode spans recent archive months in descending order without time-class quotas',async()=>{
 const base='https://api.chess.com/pub/player/alice/games',calls=[];
 const game=(id,cls,end)=>({url:'https://www.chess.com/game/live/'+id,rules:'chess',time_class:cls,end_time:end/1000,rated:true,pgn:pgn({date:new Date(end).toISOString().slice(0,10).replaceAll('-','.')})});
 const r=await fetchCareerHistory({platform:'chess.com',username:'Alice',latestLimit:4,through:Date.UTC(2026,11,20),fetchImpl:async url=>{
  calls.push(url);
  if(url.endsWith('/archives'))return json({archives:[base+'/2026/10',base+'/2026/11',base+'/2026/12']});
  if(url.endsWith('/2026/12'))return json({games:[game(1,'blitz',Date.UTC(2026,11,1)),game(2,'blitz',Date.UTC(2026,11,19)),game(3,'rapid',Date.UTC(2026,11,25))]});
  if(url.endsWith('/2026/11'))return json({games:[game(4,'daily',Date.UTC(2026,10,30)),game(5,'bullet',Date.UTC(2026,10,28)),game(6,'rapid',Date.UTC(2026,10,27))]});
  assert.fail('unexpected older archive');
 }});
 assert.deepEqual(calls,[base+'/archives',base+'/2026/12',base+'/2026/11']);assert.deepEqual(r.games.map(g=>g.sourceId),['live/2','live/1','live/4','live/5']);
 assert.deepEqual(r.coverage.eligibleByClass,{bullet:1,blitz:2,daily:1});assert.equal(r.coverage.archiveMonthsAtMost,6);assert.equal(r.coverage.dateBasis,'game-ended');assert.equal(r.coverage.filledRequestedCount,true);
});

test('latest 100 with six provider classes and three rating statuses stays below report cap without dropping pools or totals',()=>{
 const classes=['ultraBullet','bullet','blitz','rapid','classical','correspondence'];
 const controls=['15+0','60+0','300+0','600+0','1800+0','1/86400'];
 const entries=[];
 for(let i=0;i<100;i++){
  const k=i%6,playedAt=Date.UTC(2024,Math.floor(i/6),i%6+1),date=new Date(playedAt).toISOString().slice(0,10).replaceAll('-','.');
  entries.push({source:'lichess',sourceId:'x'+String(i).padStart(7,'0'),playedAt,timeClass:classes[k],rated:[true,false,undefined][Math.floor(i/6)%3],pgn:pgn({date,black:'Opponent'+i,control:controls[k],opening:'Named opening '+i+' '+ 'x'.repeat(130),moves:'1.e4 e5'})});
 }
 const {games}=normalizeCareerEntries(entries);const report=buildCareerReport({games,player:'Alice'});
 assert.equal(report.overall.games,100);assert.equal(report.wrapped.games,100);assert.equal(report.pools.length,18);
 assert.equal(report.pools.reduce((n,x)=>n+x.games,0),100);assert.equal(report.rapidVsBlitz.length,3);
 assert.equal(report.coverage.detailTrimmed,true);assert.ok(Buffer.byteLength(JSON.stringify(report))<=72*1024);
 for(const pool of report.pools){assert.ok(pool.clock);assert.equal(pool.engine.games,0);assert.equal(pool.engine.largeLossPercentage,null);}
});
