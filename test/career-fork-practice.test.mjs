import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {normalizeCareerEntries,normalizeCareerPgns} from '../src/career-history.mjs';
import {analyzeCareerGames,readCareerEngineEvidence} from '../src/career-engine.mjs';
import {verifiedPersonalMates,personalPositionKey} from '../src/personal-learning.mjs';
import {proveCheckingKnightForks} from '../src/review-tactical-geometry.mjs';
import {createConsumerLearning} from '../src/consumer-learning.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {buildCareerReport} from '../src/career.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH??process.env.OPENCHESS_STOCKFISH??process.env.STOCKFISH_PATH??'/usr/games/stockfish';
const REAL={skip:!existsSync(enginePath)},secret='test-career-fork-secret-'.repeat(3),player='Learner';
const fen='8/4k3/3q4/8/8/4N3/6PP/7K w - - 0 1',repeatStart='8/4k3/3q4/5N2/8/8/6PP/7K b - - 1 1';
const pgn=(f,m)=>`[SetUp "1"]\n[FEN "${f}"]\n[White "${player}"]\n[Black "PRIVATE_OPPONENT"]\n[Result "0-1"]\n\n${m} 0-1`;
const positive=pgn(fen,'1. h3 Qc6'),defense=pgn(fen,'1. Nc4 Qd1#'),repeat=pgn(repeatStart,'1... Kd7 2.Ne3 Ke7 3.Nf5+ Kd7 4.Ne3 Ke7 5.Nf5+ Kd7 6.Ne3 Ke7 7.Nf5+ Kd7 8.Ne3 Ke7 9.h3 Qc6');
async function measure(text,maxMoves=8){const {games,rejected}=normalizeCareerPgns(text);assert.equal(games.length,1,JSON.stringify(rejected));const engineEvidence=await analyzeCareerGames({games,player,enginePath,nodes:4000,maxGames:1,maxMoves,perGameMoves:maxMoves,timeoutMs:15000});return {games,player,engineEvidence};}
function reviewRows(receipt){return [...readCareerEngineEvidence(receipt.engineEvidence,receipt).values()].flat();}
function hidden(s){assert.match(s.goal,/checking knight move/);assert.equal(s.personalPractice.familiar,true);assert.doesNotMatch(JSON.stringify({...s,session:'[sealed]'}),/Nf5|e3f5|solutions|PRIVATE_OPPONENT/);}
test('genuine career proof upgrades only exact missed fork; no answer leakage or fresh assessment',REAL,async()=>{
 const passed=await measure(positive,1),row=reviewRows(passed)[0];assert.equal(row.bestUci,'e3f5');assert.ok(row.cpLoss>=100||row.expectedScoreLoss>=.1);assert.ok(row.motifCandidates.includes('fork-geometry'));
 const out=verifiedPersonalMates(passed);assert.equal(out.rows.length,1);assert.equal(out.rows[0].kind,'checking-knight-fork');assert.deepEqual(out.rows[0].solutions,['e3f5']);assert.equal(out.comparisonOnly,0);assert.notEqual(out.rows[0].id,personalPositionKey(fen));
 const service=createConsumerLearning({secret}),first=await measure(defense,1);let s=service.startPersonal({...first});assert.match(s.goal,/opponent has no immediate checkmate/);s=service.act({session:s.session,action:'move',move:'e3f5'});assert.equal(s.feedback.correct,true);
 s=service.startPersonal({...passed,session:s.session,timedSeconds:30});hidden(s);assert.equal(s.evidence.familiarCompletions,1);const saved=s.session;s=service.act({session:saved,action:'move',move:'h2h3'});assert.equal(s.feedback.legal,true);assert.equal(s.feedback.correct,false);s=service.act({session:s.session,action:'move',move:'e3f5'});assert.equal(s.feedback.correct,true);assert.equal(s.evidence.familiarCompletions,2);assert.equal(s.evidence.assessmentFirstAttempts,0);const e=createConsumerLearning({secret}).getEvidence({session:s.session});assert.equal(e.independentFirstAttempts,0);assert.equal(e.topics.find(x=>x.topic==='defense').familiarCompletions,1);assert.equal(e.topics.find(x=>x.topic==='tactics').familiarCompletions,1);
});
test('genuine measured standalone fork must abstain when historical repetition draws',REAL,async()=>{const receipt=await measure(repeat);const g=receipt.games[0],row=reviewRows(receipt).find(x=>x.ply===16);assert.equal(row.bestUci,'e3f5');assert.ok(row.cpLoss>=100||row.expectedScoreLoss>=.1);assert.ok(row.motifCandidates.includes('fork-geometry'));assert.deepEqual(proveCheckingKnightForks({fen:row.fen}).solutions.map(x=>x.uci),['e3f5']);assert.deepEqual(proveCheckingKnightForks({fen:g.startFen,moves:g.plies.slice(0,15).map(x=>x.uci)}).solutions,[]);const out=verifiedPersonalMates(receipt);assert.ok(!out.rows.some(x=>x.kind==='checking-knight-fork'));assert.ok(out.comparisonOnly>=1);});
test('actual MCP pasted, cached public-fixture and full archive workflows all open same exact familiar fork practice',REAL,async t=>{
 const a=createCareerArchive();const archiveToken=a.startLocal({player,permitted:true}).jobToken;a.appendPgn(archiveToken,positive);a.finishLocal(archiveToken);
 const entries=[{pgn:positive,source:'lichess',sourceId:'fixture1',timeClass:'blitz',rated:true}],games=normalizeCareerEntries(entries).games;
 let providerCalls=0;const helper=createPublicHistoryServer({allowEngineEvidence:true,careerArchive:a,fetchCareerHistory:async()=>{providerCalls++;return {entries,games,coverage:{eligible:1,scope:'authored provider fixture, no network'},rejected:[]};},buildCareerReport});
 const listen=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);}),stop=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});
 const request=path=>async args=>{const r=await fetch('http://127.0.0.1:'+helper.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});assert.ok([200,202].includes(r.status),await r.clone().text());return r.json();};
 const jobs={start:request('/career/start'),status:request('/career/status'),cancel:request('/career/cancel'),evidence:request('/career/evidence'),archiveStart:request('/career/archive/start'),archiveStatus:request('/career/archive/status'),archiveResume:request('/career/archive/resume'),archiveRefresh:request('/career/archive/refresh'),archiveCancel:request('/career/archive/cancel'),archiveReport:request('/career/archive/report'),archiveDelete:request('/career/archive/delete'),archiveEvidence:request('/career/archive/evidence')};
 const server=createConsumerHttp({enginePath,extension:createOvernightConsumerExtension({learningSecret:secret,publicHistoryJobs:jobs,publicHistoryEngine:true})});const client=new Client({name:'career-fork-practice-mcp',version:'1'});
 const ask=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r));return r;};
 try{await listen(helper);await listen(server);await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));const all=(await client.listTools()).tools;for(const name of ['start_personal_practice','start_public_personal_practice','start_full_history_personal_practice'])assert.match(all.find(x=>x.name===name).description,/checking knight fork/);
 const p=(await ask('start_personal_practice',{pgn:positive,player,permitted:true}));hidden(p.structuredContent);assert.doesNotMatch(p.content[0].text.replace(p.structuredContent.session,'[sealed]'),/Nf5|e3f5|solutions|PRIVATE_OPPONENT/);
 const c=(await ask('analyze_public_chess_history',{platform:'lichess',username:player,latestLimit:1,engineSample:true,permitted:true})).structuredContent;const r=(await ask('get_public_chess_history',{jobToken:c.jobToken})).structuredContent;assert.equal(r.jobStatus,'complete');assert.equal(r.engineSampleAvailable,true);
 const q=(await ask('start_public_personal_practice',{jobToken:c.jobToken}));hidden(q.structuredContent);assert.doesNotMatch(q.content[0].text.replace(q.structuredContent.session,'[sealed]'),/Nf5|e3f5|solutions|PRIVATE_OPPONENT/);assert.equal(q.structuredContent.exerciseId,p.structuredContent.exerciseId);
 const f=(await ask('start_full_history_personal_practice',{jobToken:archiveToken}));hidden(f.structuredContent);assert.doesNotMatch(f.content[0].text.replace(f.structuredContent.session,'[sealed]'),/Nf5|e3f5|solutions|PRIVATE_OPPONENT/);assert.equal(f.structuredContent.exerciseId,p.structuredContent.exerciseId);const solved=(await ask('advance_learning',{session:f.structuredContent.session,action:'move',move:'e3f5'})).structuredContent;assert.equal(solved.feedback.correct,true);assert.equal(solved.evidence.familiarCompletions,1);assert.equal(solved.evidence.assessmentFirstAttempts,0);assert.equal(providerCalls,1);
 }finally{await client.close();if(server.listening)await stop(server);if(helper.listening)await stop(helper);else await a.close();}
});
