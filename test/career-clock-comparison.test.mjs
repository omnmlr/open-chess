import test from 'node:test';
import assert from 'node:assert/strict';
import {careerClockRows,careerTroubleSeconds} from '../src/career-clocks.mjs';
import {normalizeCareerPgns} from '../src/career-history.mjs';
import {compareCareerGames,compareCareerReports} from '../src/player-intelligence.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createVisualEvidence} from '../src/consumer-visual-evidence.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

function fixtureGame(i,month,base,{before=50,after=base===180?40:20}={}){
 const clk=s=>'0:'+Math.floor(s/60).toString().padStart(2,'0')+':'+(s%60).toString().padStart(2,'0');
 return `[Event "Authored comparison control"]\n[White "Learner"]\n[Black "Opponent${i}"]\n[Date "2026.${month}.${String(i).padStart(2,'0')}"]\n[TimeControl "${base}+0"]\n[Result "1/2-1/2"]\n\n1.e4 {[%clk ${clk(before)}]} e5 2.Nf3 {[%clk ${clk(after)}]} Nc6 1/2-1/2\n`;
}
// Identical values inside each pool, only changing mix across dates.
const pgn=[fixtureGame(1,'04',180),fixtureGame(2,'04',180),fixtureGame(3,'04',180),fixtureGame(4,'04',600),
 fixtureGame(5,'05',180),fixtureGame(6,'05',600),fixtureGame(7,'05',600),fixtureGame(8,'05',600)].join('\n');
const games=normalizeCareerPgns(pgn).games,left={through:Date.UTC(2026,3,30,23,59,59)},right={from:Date.UTC(2026,4,1)};
const metric=(r,k)=>r.metrics.find(x=>x.id===k);
function assertMixed(r){
 assert.equal(r.left.games,4);assert.equal(r.right.games,4);assert.equal(metric(r,'score').delta,0);
 assert.equal(r.clockScope.mixedPools,true);assert.equal(r.clockScope.sameBroadPool,false);assert.equal(r.clockScope.compositionAdjusted,false);
 assert.deepEqual([metric(r,'move-time').left,metric(r,'move-time').right],[10,30]);
 assert.deepEqual([metric(r,'time-trouble').left,metric(r,'time-trouble').right],[25,75]);
 for(const k of ['move-time','budget-share','time-trouble']){
  const m=metric(r,k);assert.equal(m.delta,null);assert.deepEqual([m.leftN,m.rightN],[4,4]);assert.match(m.label,/Unadjusted pooled/);
 }
 assert.match(metric(r,'time-trouble').meaning,/max\(10s, min\(60s, 10% of initial time\)\)/);
 assert.match(metric(r,'time-trouble').meaning,/not a fixed below-60s threshold/);
 for(const cohort of [r.left,r.right]){
  const blitz=cohort.pools.find(p=>p.timeClass==='blitz').clock,rapid=cohort.pools.find(p=>p.timeClass==='rapid').clock;
  assert.equal(blitz.medianSeconds,10);assert.equal(blitz.troubleGamePercentage,0);
  assert.equal(rapid.medianSeconds,30);assert.equal(rapid.troubleGamePercentage,100);
 }
}
test('same timing in two pools with changing mix: unadjusted values but no synthetic pooled change',()=>{
 const r=compareCareerGames({games,player:'Learner',left,right});assertMixed(r);
 const direct=compareCareerGames({games,player:'Learner',left:{timeClasses:['blitz']},right:{timeClasses:['rapid']}});
 assert.equal(direct.clockScope.mixedPools,false);assert.equal(direct.clockScope.sameBroadPool,false);
 assert.equal(metric(direct,'move-time').delta,-20);assert.match(direct.clockScope.meaning,/descriptive only/);
 const one=compareCareerGames({games,player:'Learner',left:{...left,timeClasses:['blitz']},right:{...right,timeClasses:['blitz']}});
 assert.equal(one.clockScope.sameBroadPool,true);assert.equal(metric(one,'move-time').delta,0);assert.match(one.clockScope.meaning,/different base times and increments/);
 const phase=compareCareerGames({games,player:'Learner',left,right,phase:'opening'});
 assert.equal(metric(phase,'move-time').delta,null);assert.equal(metric(phase,'time-trouble'),undefined);
 assert.equal(phase.left.pools[0].clock.elapsedMoves,phase.left.pools[0].games);
 assert.equal(phase.left.pools[0].clock.observedPreClockGames,undefined);
 const visual=createVisualEvidence(),issued=visual.issue(r);
 for(const option of issued.visualOptions){const v=visual.show({receipt:issued.visualReceipt,index:option.index}).visual;assert.ok(v.coverage.length<=180);assert.match(v.coverage,/Pooled clock values unadjusted/);assert.match(v.coverage,/Trouble: pre-clock ≤ max\(10s, min\(60s, 10% initial\)\)/);}
});
test('relative clock trouble is inclusive, base-specific and distinct from strict below-60s investigation',()=>{
 assert.deepEqual([5,180,600,900].map(base=>careerTroubleSeconds({base})),[10,18,60,60]);
 const edge=normalizeCareerPgns([fixtureGame(9,'04',180,{before:18,after:10}),fixtureGame(10,'05',600,{before:60,after:20})].join('\n')).games;
 for(const g of edge)assert.equal(careerClockRows(g,'w')[1].inTrouble,true);
 const a=createCareerArchive(),{jobToken}=a.startLocal({player:'Learner',permitted:true});
 try{
  a.appendPgn(jobToken,pgn);a.finishLocal(jobToken);
  const l=a.report(jobToken,left),r=a.report(jobToken,right);assertMixed(compareCareerReports({leftReport:l,rightReport:r}));
  for(const filters of [left,right]){
   const report=a.investigate(jobToken,{focus:'clock',filters,clockThresholdSeconds:60});
   assert.equal(report.overall.clock.belowThresholdGames,4);assert.equal(report.overall.clock.belowThresholdMoves,4);
  }
 }finally{a.close();}
});
test('actual consumer comparison text and explicit visual retain the relative threshold and pooled scope',async t=>{
 const a=createCareerArchive(),{jobToken}=a.startLocal({player:'Learner',permitted:true});
 a.appendPgn(jobToken,pgn);a.finishLocal(jobToken);
 const blocked=()=>{throw Error('Provider access disabled.');};
 const helper=createPublicHistoryServer({careerArchive:a,fetchCareerHistory:blocked,buildCareerReport:blocked});
 const call=async args=>{const res=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/report',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});assert.equal(res.status,200);return res.json();};
 const jobs={start:blocked,status:blocked,cancel:blocked,archiveStart:blocked,archiveStatus:blocked,archiveResume:blocked,archiveRefresh:blocked,archiveCancel:blocked,archiveDelete:blocked,archiveReport:call};
 const service=createConsumerHttp({extension:createOvernightConsumerExtension({publicHistoryJobs:jobs})});
 const client=new Client({name:'clock comparison QA',version:'1'});
 const listen=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});
 const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});
 try{
  try{await listen(helper);await listen(service);}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback unavailable');return;}throw e;}
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+service.address().port+'/mcp')));
  const out=await client.callTool({name:'compare_full_chess_history',arguments:{jobToken,left,right,leftLabel:'April',rightLabel:'May'}});
  assert.equal(out.isError,undefined);assertMixed(out.structuredContent);
  const text=out.content[0].text;
  assert.match(text,/Unadjusted pooled median move time: 10 vs 30 s. Evidence: 4 vs 4 moves/);
  assert.match(text,/not a fixed below-60s threshold/);assert.match(text,/April · pgn blitz \(rating status unknown\): 3 games; observed median 10s/);
  assert.match(text,/May · pgn rapid \(rating status unknown\): 3 games; observed median 30s/);
  const graph=await client.callTool({name:'show_chess_visual',arguments:{receipt:out.structuredContent.visualReceipt,index:out.structuredContent.visualOptions.find(x=>x.title==='Time management').index}});
  const v=graph.structuredContent.visual;assert.match(v.coverage,/Pooled clock values unadjusted/);assert.match(v.coverage,/Trouble: pre-clock/);
 }finally{await client.close();if(service.listening)await close(service);if(helper.listening)await close(helper);else a.close();}
});
