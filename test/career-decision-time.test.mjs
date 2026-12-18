import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {framePgn,parseFrame} from '../src/history.mjs';
import {careerClockRows} from '../src/career-clocks.mjs';
import {inspectDecisionTimeGame} from '../src/career-decision-time.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer,createPublicHistoryJobClient,decodeCareerReplayCooldown} from '../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const line='1.e4 {[%clk 0:04:50]} e5 2.Nf3 {[%clk 0:04:42]} Nc6 3.Bc4 {[%clk 0:04:24]} Nf6 4.O-O {[%clk 0:04:16]} Bc5 5.d3 {[%clk 0:03:58]} d6 6.Nc3 {[%clk 0:03:40]} O-O 7.Bg5 {[%clk 0:03:32]} Be6 8.Bxe6 {[%clk 0:03:14]} fxe6';
const pgn=(i,{date=`2026.01.${String(i).padStart(2,'0')}`,tc='300+2',moves=line}={})=>`[Event "PRIVATE_CLOCK_TEST"]\n[Round "${i}"]\n[White "Learner"]\n[Black "PRIVATE_OPPONENT_${i}"]\n[Date "${date}"]\n[WhiteElo "1500"]\n[BlackElo "1600"]\n[TimeControl "${tc}"]\n[Opening "PRIVATE_OPENING_LABEL_CANARY"]\n[Result "1/2-1/2"]\n\n${moves} 1/2-1/2\n`;
const parsed=p=>parseFrame(framePgn(p)[0]);
const ledger=(g,turn='w')=>careerClockRows(g,turn).map(c=>({ply:c.ply,remaining:c.remainingBefore,elapsed:c.elapsed,relative_budget:c.relativeBudget===null?null:c.relativeBudget*100,reason:c.reason}));
const context={source:'pgn',timeClass:'blitz',rated:null,color:'white',relativeRating:100};
test('exact elapsed, legal counts, budget provenance and exclusions',()=>{
 const g=parsed(pgn(1)),rows=ledger(g),s=inspectDecisionTimeGame(g,context,{indexedClockRows:rows});
 assert.deepEqual(s.roots.map(r=>r.legalCount),[20,29,27,33,30,35,37,40]);assert.deepEqual(s.roots.map(r=>r.elapsed),[null,10,20,10,20,20,10,20]);
 assert.equal(s.roots[0].reason,'no-adjacent-same-color-clock');assert.ok(Math.abs(s.roots[1].budget-100*10/(300+40*2))<1e-9);assert.equal(s.roots[7].options.forcing.count,3);assert.ok(s.roots[7].options.forcing.chosen);
 const missingBudget=inspectDecisionTimeGame(g,context,{indexedClockRows:rows.map(x=>x.ply===3?{...x,relative_budget:null}:x)});assert.equal(missingBudget.roots[1].elapsed,10);assert.equal(missingBudget.roots[1].budget,null);
 const stale=inspectDecisionTimeGame(g,context,{indexedClockRows:rows.map(x=>x.ply===3?{...x,elapsed:11}:x)});assert.equal(stale.roots[1].elapsed,null);assert.equal(stale.roots[1].reason,'indexed-clock-replay-mismatch');
 const absent=inspectDecisionTimeGame(g,context,{indexedClockRows:rows.filter(x=>x.ply!==3)});assert.equal(absent.roots[1].elapsed,null);assert.equal(absent.roots[1].reason,'no-indexed-clock-row');
 const unsupported=parsed(pgn(2,{tc:'?'}));assert.ok(inspectDecisionTimeGame(unsupported,context,{indexedClockRows:ledger(unsupported)}).roots.every(r=>r.elapsed===null));
 const adjusted=parsed(pgn(3,{moves:line.replace('0:04:42','0:05:03')}));assert.equal(inspectDecisionTimeGame(adjusted,context,{indexedClockRows:ledger(adjusted)}).roots[1].reason,'clock-adjustment');
 const missing=parsed(pgn(4,{moves:line.replace(' {[%clk 0:04:42]}','')}));const m=inspectDecisionTimeGame(missing,context,{indexedClockRows:ledger(missing)});assert.equal(m.roots[1].elapsed,null);assert.equal(m.roots[2].elapsed,null);
 const check=parsed(pgn(5,{moves:'1.e4 {[%clk 0:04:50]} d5 2.exd5 {[%clk 0:04:42]} Qxd5 3.Nc3 {[%clk 0:04:24]} Qe5+ 4.Be2 {[%clk 0:04:16]}'}));assert.deepEqual(inspectDecisionTimeGame(check,context,{indexedClockRows:ledger(check)}).roots.map(r=>r.inCheck),[false,false,false,true]);
});
test('actual archive same-game paired medians, scoped clock evidence, strictly earlier opening records',()=>{
 const a=createCareerArchive(),jobToken=a.startLocal({player:'Learner',permitted:true}).jobToken;
 try{a.appendPgn(jobToken,Array.from({length:6},(_,i)=>pgn(i+1)).join('\n'));a.finishLocal(jobToken);
 const d=a.investigate(jobToken,{focus:'decision-time'}).decisionTimeEvidence;
 assert.equal(d.coverage.sampledRoots,48);assert.equal(d.coverage.measuredElapsedRoots,42);assert.equal(d.coverage.missingElapsedRoots,6);
 assert.deepEqual(d.previousOpeningRecords.replayedGameCounts,{unknown:0,'at-least-3-earlier-records':3,'fewer-than-3-known-earlier-records':3});
 const many=d.matchedComparisons.find(x=>x.comparison==='many-vs-fewer-legal');assert.equal(many.matchedGames,6);assert.equal(many.leftRoots,30);assert.equal(many.rightRoots,12);assert.equal(many.medianLeftSeconds,20);assert.equal(many.medianRightSeconds,15);assert.equal(many.medianPairedDifferenceSeconds,5);assert.equal(many.context.preClockBand,'at-or-above');assert.deepEqual(many.context.timeControl,{baseSeconds:300,incrementSeconds:2});
 assert.ok(d.previousOpeningRecords.matched.comparisons.some(x=>x.pairs===3&&x.medianPairedDifferenceSeconds===0));assert.ok(d.previousOpeningRecords.exactOpeningPositionSample.previouslyObserved>0);
 const later=a.investigate(jobToken,{focus:'decision-time',filters:{from:Date.UTC(2026,0,4)},phase:'opening'}).decisionTimeEvidence;assert.equal(later.coverage.selectedGames,3);assert.equal(later.previousOpeningRecords.replayedGameCounts['at-least-3-earlier-records'],3);
 const below=a.investigate(jobToken,{focus:'decision-time',clockBand:'below',clockThresholdSeconds:60}).decisionTimeEvidence;assert.equal(below.coverage.sampledRoots,0);assert.equal(below.status,'insufficient-evidence');
 const unknown=a.investigate(jobToken,{focus:'decision-time',clockBand:'unknown'}).decisionTimeEvidence;assert.equal(unknown.coverage.sampledRoots,6);assert.equal(unknown.coverage.measuredElapsedRoots,0);assert.equal(unknown.matchedComparisons.length,0);
 assert.equal(a.investigate(jobToken,{focus:'overview'}).decisionTimeEvidence,undefined);assert.equal(a.investigate(jobToken,{focus:'style'}).decisionTimeEvidence,undefined);assert.doesNotMatch(JSON.stringify(d),/PRIVATE_|Learner|\[White|positionKey/);
 }finally{a.close();}
});
test('date ties not earlier; unlike exact controls cannot reach paired floor',()=>{
 const a=createCareerArchive(),jobToken=a.startLocal({player:'Learner',permitted:true}).jobToken;
 try{a.appendPgn(jobToken,[pgn(1,{date:'2026.01.01'}),pgn(2,{date:'2026.01.01'}),pgn(3,{date:'2026.01.01',tc:'300+0'}),pgn(4,{date:'2026.01.01',tc:'300+0'})].join('\n'));const d=a.investigate(jobToken,{focus:'decision-time'}).decisionTimeEvidence;
 assert.equal(d.previousOpeningRecords.replayedGameCounts['fewer-than-3-known-earlier-records'],4);assert.equal(d.previousOpeningRecords.exactOpeningPositionSample.previouslyObserved,0);assert.equal(d.matchedComparisons.length,0);assert.ok(d.comparisonCoverage.contextsWithAnyMatchedGames>0);
 }finally{a.close();}
});
test('actual MCP/helper decision-time, shared cooldown and genuine typed response decoder',async t=>{
 const archive=createCareerArchive(),jobToken=archive.startLocal({player:'Learner',permitted:true}).jobToken;archive.appendPgn(jobToken,[pgn(1),pgn(2),pgn(3)].join('\n'));let now=0;const unused=()=>{throw Error('unexpected provider request');};
 const helper=createPublicHistoryServer({careerArchive:archive,allowEngineEvidence:false,fetchCareerHistory:unused,buildCareerReport:unused,now:()=>now});const listener=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);}),close=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});
 const call=(action,args)=>fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});
 const jobs={start:unused,status:unused,cancel:unused,archiveStart:unused,archiveStatus:unused,archiveResume:unused,archiveRefresh:unused,archiveCancel:unused,archiveReport:unused,archiveDelete:unused,archiveInvestigate:async args=>{const r=await call('investigate',args);assert.equal(r.status,200);return r.json();}};
 const service=createConsumerHttp({extension:createOvernightConsumerExtension({publicHistoryJobs:jobs}),requestsPerMinute:30});const client=new Client({name:'decision-time-qualification',version:'1'});
 try{try{await listener(helper);await listener(service);}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback unavailable');return;}throw e;}
 await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+service.address().port+'/mcp')));
 const tool=(await client.listTools()).tools.find(x=>x.name==='investigate_full_chess_history');assert.ok(tool.inputSchema.properties.focus.enum.includes('decision-time'));assert.equal(tool._meta?.ui?.resourceUri,undefined);
 const r=await client.callTool({name:'investigate_full_chess_history',arguments:{jobToken,focus:'decision-time'}});assert.ok(!r.isError,JSON.stringify(r));assert.equal(r.structuredContent.decisionTimeEvidence.coverage.measuredElapsedRoots,21);assert.match(r.content[0].text,/Decision-time sample: 21\/24/);assert.equal(r.structuredContent.visualReceipt,undefined);
 const bs=await call('investigate',{jobToken,focus:'style'});assert.equal(bs.status,429);const sb=new Uint8Array(await bs.arrayBuffer());assert.equal(decodeCareerReplayCooldown(429,'/career/archive/investigate','style',sb).kind,'career-style-wait');assert.equal(decodeCareerReplayCooldown(429,'/career/archive/investigate','decision-time',sb),null);
 assert.equal((await call('report',{jobToken})).status,200);assert.equal((await call('investigate',{jobToken,focus:'overview'})).status,200);now=10000;assert.equal((await call('investigate',{jobToken,focus:'style'})).status,200);
 const bt=await call('investigate',{jobToken,focus:'decision-time'});assert.equal(bt.status,429);assert.equal(bt.headers.get('retry-after'),'10');const tb=new Uint8Array(await bt.arrayBuffer()),wait=decodeCareerReplayCooldown(429,'/career/archive/investigate','decision-time',tb);assert.equal(wait.kind,'career-decision-time-wait');assert.equal(wait.decisionTimeEvidence,undefined);assert.match(wait.summary,/No new decision-time sample was run/);assert.equal(decodeCareerReplayCooldown(429,'/career/archive/investigate','style',tb),null);assert.equal(decodeCareerReplayCooldown(429,'/career/archive/investigate','decision-time',Buffer.from(JSON.stringify({...wait,retryAfterSeconds:999999}))),null);assert.doesNotMatch(decodeCareerReplayCooldown(429,'/career/archive/investigate','decision-time',Buffer.from(JSON.stringify({...wait,summary:'UNTRUSTED_SECRET'}))).summary,/UNTRUSTED_SECRET/);
 }finally{await client.close();if(service.listening)await close(service);if(helper.listening)await close(helper);else archive.close();}
});
test('actual local CLI accepts the explicit decision-time focus', t=>{
  const dir=mkdtempSync(join(tmpdir(),'decision-time-cli-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const entry=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url)),env={...process.env,OPENCHESS_DB:join(dir,'player.sqlite')};
  const run=(tool,args)=>{const r=spawnSync(process.execPath,[entry,tool,'-'],{env,input:JSON.stringify(args),encoding:'utf8',timeout:20000});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  const jobToken=run('start_pgn_career_archive',{player:'Learner',permitted:true}).jobToken;
  run('append_pgn_career_archive',{jobToken,pgn:pgn(1),permitted:true});
  const r=run('investigate_full_chess_history',{jobToken,focus:'decision-time'});
  assert.equal(r.decisionTimeEvidence.coverage.sampledRoots,8);assert.equal(r.decisionTimeEvidence.coverage.measuredElapsedRoots,7);
});
test('actual private Unix socket client shares cooldown between style and decision-time',async t=>{
  const a=createCareerArchive(),jobToken=a.startLocal({player:'Learner',permitted:true}).jobToken;a.appendPgn(jobToken,pgn(1));
  const dir=mkdtempSync(join(tmpdir(),'decision-unix-')),socketPath=join(dir,'helper.sock');
  const unused=()=>{throw Error('unexpected provider request');};let now=0;
  const helper=createPublicHistoryServer({careerArchive:a,fetchCareerHistory:unused,buildCareerReport:unused,now:()=>now});
  try{await new Promise((r,j)=>{helper.once('error',j);helper.listen(socketPath,r);});}catch(e){await a.close();rmSync(dir,{recursive:true,force:true});if(['EPERM','EACCES'].includes(e.code)){t.skip('Unix socket unavailable in this environment');return;}throw e;}
  t.after(async()=>{await new Promise(r=>{helper.close(r);helper.closeAllConnections();});rmSync(dir,{recursive:true,force:true});});
  const client=createPublicHistoryJobClient({socketPath,allowArchive:true});
  assert.ok((await client.archiveInvestigate({jobToken,focus:'style'})).styleEvidence);
  const waiting=await client.archiveInvestigate({jobToken,focus:'decision-time'});assert.equal(waiting.kind,'career-decision-time-wait');assert.equal(waiting.retryAfterSeconds,10);assert.equal(waiting.decisionTimeEvidence,undefined);
  assert.equal((await client.archiveReport({jobToken})).overall.games,1);now=10000;
  const measured=await client.archiveInvestigate({jobToken,focus:'decision-time'});assert.equal(measured.decisionTimeEvidence.coverage.measuredElapsedRoots,7);
  assert.equal((await client.archiveInvestigate({jobToken,focus:'style'})).kind,'career-style-wait');
});
