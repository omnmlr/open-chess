import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {projectCareerSummary,CAREER_SUMMARY_PROFILE} from '../src/career-summary.mjs';
import {attachArchiveEngineObservations} from '../src/archive-engine-progress.mjs';
import {createVisualEvidence} from '../src/consumer-visual-evidence.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const pgn=readFileSync(new URL('../examples/qualification/synthetic-career-timing.pgn',import.meta.url),'utf8');
const bytes=x=>Buffer.byteLength(JSON.stringify(x));
const omitReceipt=({visualReceipt,...r})=>r;
function setup(){
 const blocked=()=>{throw Error('External provider disabled.');};
 const archive=createCareerArchive({fetchImpl:blocked}),{jobToken}=archive.startLocal({player:'Sample Learner',permitted:true});
 archive.appendPgn(jobToken,pgn);archive.finishLocal(jobToken);
 return {archive,jobToken,blocked};
}
function parity(summary,full){
 assert.equal(summary.kind,'career-insights');assert.equal(summary.detailProfile,CAREER_SUMMARY_PROFILE);
 for(const field of ['coverage','archiveCoverage','filters','skillDimensions','trainingPlan','engineProgress','limitations','player','visualOptions'])
  assert.deepEqual(summary[field],full[field],field);
 for(const field of ['clock','engine']){
  const expected={...full.overall[field]};for(const k of ['longestObservedMoves','examples','tacticalExamples','measuredOutcomeExamples'])delete expected[k];
  assert.deepEqual(summary.overall[field],expected,field);
 }
 for(const field of ['games','wins','draws','losses','scorePercentage','scoreInterval95','moves','datedGames','colors','streaks','familiarity','styleMeasurements'])
  assert.deepEqual(summary.overall[field],full.overall[field],field);
 assert.deepEqual(summary.overall.openingHighlights.rows,full.overall.openings.slice(0,3));
 assert.equal(summary.overall.openingHighlights.availableRowsInBoundedReport,full.overall.openings.length);
 assert.equal(summary.pools.length,full.pools.length);
 for(const [i,p] of summary.pools.entries()){
  const f=full.pools[i],clock={...f.clock};for(const k of ['longestObservedMoves','method','timeTroubleRule'])delete clock[k];
  for(const field of ['source','timeClass','timeClassOrigin','rated','games','wins','draws','losses','scorePercentage','scoreInterval95','ratingSummary','ratingMeaning','medianRelativeOpponentRating'])
   assert.deepEqual(p[field],f[field],field);
  assert.deepEqual(p.clock,clock);
  assert.ok(!Object.hasOwn(p,'ratings'));assert.ok(!Object.hasOwn(p,'trends'));assert.ok(!Object.hasOwn(p,'engine'));
 }
 for(const field of ['period','games','moves','streaks','sampleOnly','engineHighlights'])assert.deepEqual(summary.wrapped[field],full.wrapped[field],field);
 for(const path of ['overall.openings','overall.trends','pools[].ratings','pools[].clock.longestObservedMoves','wrapped.ratingSeries','wrapped.trends','trainingDrills','pools[].engine'])
  assert.ok(summary.omittedFields.includes(path),path);
 assert.match(summary.detailGuidance,/does not establish whether evidence exists, is unavailable, or equals zero/);
 assert.match(summary.detailGuidance,/detail:"full"/);
 assert.equal(summary.wrapped.ratingSeries,undefined);
 assert.equal(summary.wrapped.trends,undefined);
 assert.equal(summary.trainingDrills,undefined);
 assert.ok(bytes(summary)<bytes(full));
}
test('summary projects only visible details; full source, aggregate quantities and exact visual receipt survive',()=>{
 const {archive,jobToken}=setup();
 try{
  const report=attachArchiveEngineObservations(archive.report(jobToken),archive.engineProgress(jobToken)),visual=createVisualEvidence();
  const full=visual.issue(report);assert.ok(full.visualReceipt);
  const original=JSON.stringify(full),summary=projectCareerSummary(full);
  assert.equal(JSON.stringify(full),original);assert.equal(projectCareerSummary(full,'full'),full);
  parity(summary,full);assert.equal(summary.visualReceipt,full.visualReceipt);
  const options=summary.visualOptions;assert.ok(options.some(x=>x.type==='rating-history'));assert.ok(options.some(x=>x.title==='Chess Wrapped'));
  for(const o of options)assert.deepEqual(visual.show({receipt:summary.visualReceipt,index:o.index}),visual.show({receipt:full.visualReceipt,index:o.index}));
  // An intentionally incomplete scan/withheld engine attachment is not
  // rewritten as complete or a successful measurement.
  const partial={...full,archiveCoverage:{...full.archiveCoverage,complete:false,status:'paused'},
   engineProgress:{...full.engineProgress,attachmentStatus:'archive-incomplete-or-changed',ready:false,selectedGames:20}};
  const s=projectCareerSummary(partial);assert.deepEqual(s.archiveCoverage,partial.archiveCoverage);assert.deepEqual(s.engineProgress,partial.engineProgress);
 }finally{archive.close();}
});
test('actual MCP default summary/full parity, exact optional rating and Wrapped visuals, other tools unchanged',async t=>{
 const {archive,jobToken,blocked}=setup();
 const helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:blocked,buildCareerReport:blocked,allowEngineEvidence:true});
 const invoke=action=>async args=>{
  assert.ok(!Object.hasOwn(args,'detail'));
  const res=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});
  assert.equal(res.status,200);return res.json();
 };
 const jobs={start:blocked,status:blocked,cancel:blocked,archiveStart:blocked,archiveStatus:blocked,archiveResume:blocked,archiveRefresh:blocked,archiveCancel:blocked,archiveDelete:blocked,
  archiveReport:invoke('report'),archiveEngineProgress:invoke('engineProgress')};
 const service=createConsumerHttp({extension:createOvernightConsumerExtension({publicHistoryJobs:jobs,publicHistoryEngine:true})});
 const client=new Client({name:'career summary QA',version:'1'});
 const listen=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});
 const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});
 try{
  try{await listen(helper);await listen(service);}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback unavailable');return;}throw e;}
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+service.address().port+'/mcp')));
  const tool=(await client.listTools()).tools.find(t=>t.name==='analyze_full_chess_history');
  assert.deepEqual(tool.inputSchema.properties.detail.enum,['summary','full']);assert.equal(tool._meta?.ui,undefined);
  const call=(args)=>client.callTool({name:'analyze_full_chess_history',arguments:{jobToken,...args}});
  const a=await call({}),b=await call({detail:'full'}),c=await call({detail:'summary'});
  for(const r of [a,b,c])assert.ok(!r.isError);
  const summary=a.structuredContent,full=b.structuredContent;
  parity(summary,full);assert.deepEqual(omitReceipt(c.structuredContent),omitReceipt(summary));
  // Full is exactly the existing trusted report plus ordinary generated visuals.
  const source=attachArchiveEngineObservations(archive.report(jobToken),archive.engineProgress(jobToken));
  const {visualReceipt,visualOptions,attribution,...fullPayload}=full;
  assert.deepEqual(attribution,{label:'Analyzed with OpenChess',url:'https://github.com/omnmlr/open-chess'});
  assert.deepEqual(fullPayload,JSON.parse(JSON.stringify(source)));
  assert.match(a.content[0].text,/Omitted fields/);assert.match(a.content[0].text,/detail:"full"/);
  assert.ok(a.content.some(x=>x.type==='text'&&x.text.includes(summary.visualReceipt)));
  for(const option of summary.visualOptions.filter(x=>x.type==='rating-history'||x.title==='Chess Wrapped')){
   const show=(receipt)=>client.callTool({name:'show_chess_visual',arguments:{receipt,index:option.index}});
   const x=await show(summary.visualReceipt),y=await show(full.visualReceipt);
   assert.ok(!x.isError&&!y.isError);assert.deepEqual(x.structuredContent.visual,y.structuredContent.visual);
  }
  assert.ok(bytes(a)<bytes(b));
  // Internal uses of the complete report remain unprojected.
  const comparison=await client.callTool({name:'compare_full_chess_history',arguments:{jobToken,left:{timeClasses:['blitz']},right:{timeClasses:['rapid']}}});
  assert.equal(comparison.structuredContent.left.games,12);assert.equal(comparison.structuredContent.right.games,8);
  const skill=await client.callTool({name:'get_full_history_skill_profile',arguments:{jobToken}});
  assert.equal(skill.structuredContent.coverage.careerGames,20);
  const view=await client.callTool({name:'show_career_overview',arguments:{jobToken,permitted:true}});
  assert.ok(Array.isArray(view.structuredContent.wrapped.ratingSeries));assert.equal(view.structuredContent.detailProfile,undefined);
 }finally{await client.close();if(service.listening)await close(service);if(helper.listening)await close(helper);else archive.close();}
});
