/** Reuse the controlled test archive from benchmark-career-20k.mjs with
 * current comparison-clock scope. No production change, source fetch,
 * or another import. Measures unshipped post-response projections.
 * node research/game-review/benchmark-career-payload.mjs /tmp/test-dir
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {createCareerArchive} from '../../src/career-archive.mjs';
import {createPublicHistoryServer} from '../../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../../src/consumer-overnight.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const d=resolve(process.argv[2]),token=readFileSync(join(d,'private-token'),'utf8');
const bytes=x=>Buffer.byteLength(JSON.stringify(x));let unexpected=0;
const no=()=>{unexpected++;throw Error('Unexpected provider/engine call');};
const a=createCareerArchive({path:join(d,'career.sqlite'),maxBytes:128*1024*1024,fetchImpl:no});
const helper=createPublicHistoryServer({careerArchive:a,fetchCareerHistory:no,buildCareerReport:no});
const listen=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});
const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});
let srv,client;
try{
 await listen(helper);
 const ask=action=>async(args,ctx)=>{const res=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args),signal:ctx?.signal});assert.equal(res.status,200);return res.json();};
 const jobs={start:no,status:no,cancel:no,archiveStart:no,archiveResume:no,archiveRefresh:no,archiveCancel:no,archiveDelete:no,archiveStatus:ask('status'),archiveReport:ask('report'),archiveInvestigate:ask('investigate')};
 srv=createConsumerHttp({extension:createOvernightConsumerExtension({publicHistoryJobs:jobs})});await listen(srv);
 client=new Client({name:'current-20k-payload-measurement',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+srv.address().port+'/mcp')));
 const get=async(name,args)=>{const t=performance.now(),ret=await client.callTool({name,arguments:args});assert.ok(!ret.isError,JSON.stringify(ret));return {ret,ms:performance.now()-t};};
 const report=await get('analyze_full_chess_history',{jobToken:token}),r=report.ret.structuredContent;assert.equal(r.overall.games,20000);assert.equal(r.overall.clock.moves,86656);
 const sizes=x=>Object.fromEntries(Object.entries(x).map(([k,v])=>[k,bytes({[k]:v})-2]).sort((a,b)=>b[1]-a[1]));
 const top=sizes(r),overall=sizes(r.overall),wrapped=sizes(r.wrapped),pools={};for(const p of r.pools)for(const [k,n] of Object.entries(sizes(p)))pools[k]=(pools[k]??0)+n;
 const poolTop=Object.fromEntries(Object.entries(pools).sort((a,b)=>b[1]-a[1]));
 const noCharts=structuredClone(r);
 for(const x of [noCharts.overall,...noCharts.pools]){for(const k of ['ratings','trends','openings','notableWins'])delete x[k];if(x.clock)delete x.clock.longestObservedMoves;}
 for(const k of ['ratingSeries','openings','trends','color'])delete noCharts.wrapped[k];
 noCharts.coverage.detailProfile='prototype-summary-no-chart-lists';
 const pick=(x,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(x??{},k)).map(k=>[k,x[k]]));
 const clock=c=>pick(c,['games','moves','budgetObservedMoves','playerMoves','medianSeconds','medianBudgetPercent','estimatedThinkingSeconds','observedRemainingMoves','observedClockGames','timeTroubleGames','timeTroubleGamePercentage','timeTroubleGameInterval95','flaggedLosses','phases','clockExclusions','method','timeTroubleRule']);
 const counts=['games','wins','draws','losses','scorePercentage','winPercentage','scoreInterval95','winInterval95','moves','averageMoves','estimatedThinkingSeconds','datedGames','first','last'];
 const summary={...pick(r,['kind','schemaVersion','player','archiveCoverage','filters','coverage','skillDimensions','trainingPlan','trainingDrills','limitations','visualReceipt','visualOptions']),
  overall:{...pick(r.overall,[...counts,'colors','streaks','familiarity','styleMeasurements','engine']),clock:clock(r.overall.clock)},
  pools:r.pools.map(p=>({...pick(p,['source','timeClass','rated','timeClassOrigin',...counts,'ratingSummary','ratingMeaning','medianRelativeOpponentRating','ratingBaseline','familiarity','styleMeasurements','engine']),clock:clock(p.clock)})),
  wrapped:pick(r.wrapped,['period','games','wins','draws','losses','moves','sampleOnly','streaks'])};
 summary.coverage={...summary.coverage,detailProfile:'prototype-summary',detailTrimmed:true,additionalDetails:'Chart arrays, per-pool openings, examples and dated series intentionally omitted; use explicit full detail or focused investigation.'};
 const lazy=structuredClone(summary);delete lazy.visualReceipt;delete lazy.visualOptions;lazy.coverage.visualFollowUp='Request a chart with explicit full detail/visual option; proposed route, not shipped.';
 assert.equal(summary.overall.games,20000);assert.equal(summary.overall.clock.moves,86656);
 assert.equal(summary.pools.reduce((n,p)=>n+p.games,0),20000);
 const mixed=await get('compare_full_chess_history',{jobToken:token,left:{through:Date.UTC(2023,11,31,23,59,59)},right:{from:Date.UTC(2024,0,1)},leftLabel:'Early career',rightLabel:'Later career'});
 const x=mixed.ret.structuredContent;assert.equal(x.left.games,8760);assert.equal(x.right.games,11240);assert.equal(x.left.pools.length,4);assert.equal(x.right.pools.length,4);assert.equal(x.clockScope.mixedPools,true);assert.equal(x.clockScope.compositionAdjusted,false);
 for(const k of ['move-time','budget-share','time-trouble']){const m=x.metrics.find(y=>y.id===k);assert.ok(m&&m.leftN&&m.rightN);assert.equal(m.delta,null,k);}
 for(const y of [x.left,x.right])assert.ok(y.pools.every(p=>p.clock.elapsedMoves>0&&Number.isFinite(p.clock.medianSeconds)));
 const text=mixed.ret.content[0].text;assert.match(text,/no pooled difference is shown/);assert.match(text,/Early career · pgn bullet/);assert.match(text,/Later career · pgn classical/);assert.equal(unexpected,0);
 console.log(JSON.stringify({kind:'20k-current-source-payload-size-investigation',base:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),actualFullReport:{wallMs:report.ms,structuredBytes:bytes(r),totalReturnBytes:bytes(report.ret),topLevelFieldBytes:top,overallFieldBytes:overall,combinedPoolFieldBytes:poolTop,wrappedFieldBytes:wrapped},prototypesNotShipped:{chartListsRemoved:{bytes:bytes(noCharts),reduction:1-bytes(noCharts)/bytes(r)},compactSummaryWithReceipt:{bytes:bytes(summary),reduction:1-bytes(summary)/bytes(r)},compactSummaryWithoutEagerReceipt:{bytes:bytes(lazy),reduction:1-bytes(lazy)/bytes(r)},visualReceiptAloneChars:r.visualReceipt?.length??0},mixedCurrentComparison:{wallMs:mixed.ms,leftGames:x.left.games,rightGames:x.right.games,leftPools:x.left.pools.length,rightPools:x.right.pools.length,structuredBytes:bytes(x),totalReturnBytes:bytes(mixed.ret),clockDeltaSuppressed:['move-time','budget-share','time-trouble'],poolClockSamples:x.left.pools.map(p=>({timeClass:p.timeClass,left:p.clock.elapsedMoves,right:x.right.pools.find(q=>q.timeClass===p.timeClass).clock.elapsedMoves})),noProviderCalls:unexpected===0}},null,2));
}finally{await client?.close();if(srv?.listening)await close(srv);if(helper.listening)await close(helper);else await a.close();}
