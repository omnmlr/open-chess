/** Scripted learner and catalog-routing QA with real MCP SDK + native Stockfish.
 * Not actual LLM selection, consumer login or teaching effectiveness.
 * --baseline-fallback expects c583250's incomplete learning text fallback.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Chess} from 'chess.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
assert.ok(enginePath?.startsWith('/'),'Verified native Stockfish path needed');
const baseline=process.argv.includes('--baseline-fallback');
const fixture=readFileSync(new URL('../test/fixtures/overnight-review/controlled-career.pgn',import.meta.url),'utf8');
const result=r=>{assert.ok(!r.isError,JSON.stringify(r));return r.structuredContent};
const learnerMoves=['0','1','e2e4','e4d5','c3e4','d1h5','a1a6','a1e5','e1e2','e2e8','e1d1','1','2','e1g1','a7a8q','e5d6','1','2','2','d4e5','g1f3','e4f6','g6g7','a6a7','e2e4','f1c4','d1h5','h5f7'];
// Independently stipulated learner moves from existing module acceptance
// scenario, now sent through the real MCP transport. No model acted as learner.
let quotaNow=0;
const server=createConsumerHttp({enginePath,reviewNodes:6000,requestsPerMinute:180,now:()=>quotaNow,extension:createOvernightConsumerExtension({learningSecret:'isolated text-only host learner qa key'})});
const c=new Client({name:'independent-conversation-qa',version:'1'});
const ask=(name,args)=>{quotaNow+=2500;return c.callTool({name,arguments:args})};
const board=new Chess(),metrics=[];
try{
 await new Promise((r,e)=>{server.once('error',e);server.listen(0,'127.0.0.1',r)});
 await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
 const ts=(await c.listTools()).tools,by=n=>{const x=ts.find(t=>t.name===n);assert.ok(x,n);return x};
 // Tool discovery from live catalog only: ordinary evidence vs explicit UI.
 const routes=[
  ['I have never played; guide me through my first game','start_learning',true],
  ['I have 15 minutes; what should I study today?','plan_chess_training',false],
  ['Show my actual learning progress, no dashboard','get_learning_evidence',false],
  ['Am I improving my tactical awareness?','get_player_skill_profile',false],
  ['Compare my results as White and Black in these records','compare_chess_performance',false],
  ['What openings are recorded in this PGN collection?','analyze_chess_history',false],
  ['Tell me about the French Defense without a board','explore_chess_opening',false],
  ['Plot my rating trend from this report','show_chess_visual',true],
  ['Recreate this finished game on a board','show_chess_replay',true],
  ['Review my entire completed match, no replay needed','start_chess_game_review',false],
  ['Explain one disputed move in my completed game','compare_offline_move',false],
  ['Find a new endgame exercise; not its answer','search_learning_library',false],
  ['Let me play against a legal opponent at lower difficulty','play_adaptive_training_turn',true],
  ['Make a 3-line analysis of this offline training position','analyze_deep_position',false],
  ['Give a shareable Chess Wrapped card from my data','show_chess_visual',true],
 ];
 for(const [prompt,name,ui] of routes){const t=by(name);assert.equal(!!t._meta?.ui?.resourceUri,ui,prompt);assert.equal(!!t._meta?.['openai/outputTemplate'],ui,prompt);assert.ok(t.description&&t.inputSchema);}
 assert.ok(!ts.some(t=>t.name==='find_completed_chess_game'||t.name==='start_full_chess_history'),'Public history not configured for isolated anonymous service');
 const smoke='7k/5K2/6Q1/8/8/8/8/8 w - - 0 1';
 const setup=result(await ask('analyze_offline_position',{fen:smoke,permitted:true}));
 const b0=new Chess(smoke);const mates=b0.moves({verbose:true}).filter(m=>m.san.endsWith('#')).map(m=>m.san);
 assert.ok(mates.length);assert.match(JSON.stringify(setup),/Stockfish 19/);
 assert.ok(mates.some(m=>JSON.stringify(setup).includes(m)),'Actual smoke analysis identified legal mate in one');
 metrics.push({setupSmoke:'actual native engine',legalMateCalls:mates.length,toolUiMetadata:false});
 let raw=await ask('start_learning',{mode:'beginner'});let step=result(raw);
 const text=raw.content[0].text;
 assert.ok(step.interaction.choices?.length===4);assert.ok(step.positions[0].fen);assert.ok(step.session);
 const fallback={hasChoiceLabel:text.includes('e1'),hasFen:text.includes(step.positions[0].fen),hasToken:text.includes(step.session)};
 if(baseline){assert.equal(fallback.hasChoiceLabel,false);assert.equal(fallback.hasFen,false)}
 else {assert.ok(fallback.hasChoiceLabel&&fallback.hasFen,'Text-only host lacks exact choice and board evidence')}
 const act=async(action,opts={})=>{
   const old=step;const response=await ask('advance_learning',{session:old.session,action,...opts});step=result(response);raw=response;assert.deepEqual(step.actionReceipt,{action,exerciseId:old.exerciseId});return response;
 };
 for(const [index,value] of learnerMoves.entries()){
   if(!baseline){
     if(step.positions.at(-1)?.fen)assert.ok(raw.content[0].text.includes(step.positions.at(-1).fen));
     if(step.interaction.type==='move')assert.match(raw.content[0].text,/action:move/);
     if(step.interaction.type==='choice')for(const ch of step.interaction.choices)assert.ok(raw.content[0].text.includes('Choice '+ch.id+': '+ch.label));
     assert.doesNotMatch(raw.content[0].text,/"(?:solutions|answerKey)"\s*:/);
   }
   if(index===4){
     const before=step.positions[0].fen;
     await act('move',{move:'c3c4'});assert.equal(step.feedback.legal,false);assert.equal(step.positions[0].fen,before);
     if(!baseline)assert.ok(raw.content[0].text.includes(step.feedback.message));
     for(let hint=1;hint<=3;hint++){await act('hint');assert.equal(step.hint.level,hint);if(!baseline)assert.ok(raw.content[0].text.includes(step.hint.text));}
   }
   const action=step.interaction.type==='choice'?'answer':'move';
   await act(action,action==='answer'?{answer:value}:{move:value});assert.ok(step.feedback.correct,'Expected guided successful learner response at '+index);
   if(index>=24)for(const r of step.positions.slice(1)){assert.equal(board.fen(),step.positions[r.ply-1].fen);const m=board.move({from:r.uci.slice(0,2),to:r.uci.slice(2,4),promotion:r.uci[4]});assert.equal(m.san,r.san);assert.equal(board.fen(),r.fen);}
   await act('next');
 }
 assert.equal(step.interaction.type,'complete');assert.equal(step.progress.completed,28);assert.equal(step.evidence.guidedCompletions,28);assert.equal(step.evidence.independentFirstAttempts,0);assert.ok(board.isCheckmate());assert.equal(board.history().length,7);
 const evidence=result(await ask('get_learning_evidence',{session:step.session}));
 assert.equal(evidence.guidedCompletions,28);assert.equal(evidence.independentFirstAttempts,0);
 const planned=result(await ask('plan_chess_training',{session:step.session,minutes:15}));
 assert.ok(planned.plannedMinutes<=15);
 const profile=result(await ask('get_player_skill_profile',{learningSession:step.session,permitted:true}));
 assert.ok(profile.dimensions.every(d=>d.assessment?.estimatePct===null||d.assessment?.estimatePct===undefined));
 metrics.push({scriptedBeginner:step.progress.completed,finalGuidedGamePlies:board.history().length,checkmate:board.isCheckmate(),guided:step.evidence.guidedCompletions,independent:step.evidence.independentFirstAttempts,planMinutes:planned.plannedMinutes,textFallback:fallback});
 // Actual protected diagnostic before scoring remains answer-hidden.
 const diagRaw=await ask('start_learning',{mode:'diagnostic'}),diag=result(diagRaw);
 if(!baseline){assert.match(diagRaw.content[0].text,/Do not reveal grading/);assert.doesNotMatch(diagRaw.content[0].text,/A hint may be requested/);}
 assert.equal(diag.interaction.canHint,false);assert.ok(!JSON.stringify(diag).includes('solutions'));
 const hint=await ask('advance_learning',{session:diag.session,action:'hint'});assert.ok(hint.isError);
 const answer=diag.interaction.choices[0].id;
 const gradeRaw=await ask('advance_learning',{session:diag.session,action:'answer',answer}),graded=result(gradeRaw);
 if(!baseline){assert.match(gradeRaw.content[0].text,/Response recorded/);assert.match(gradeRaw.content[0].text,/Do not reveal grading/);if(graded.positions.at(-1)?.fen)assert.ok(gradeRaw.content[0].text.includes(graded.positions.at(-1).fen));assert.doesNotMatch(gradeRaw.content[0].text,/Correct!|Incorrect!|The answer is|A hint may be requested/);}
 assert.equal(graded.evidence.withheld,true);assert.equal(graded.feedback.correct,undefined);
 assert.equal((await ask('plan_chess_training',{session:graded.session,minutes:15})).isError,true);
 metrics.push({diagnosticWithheld:!!graded.evidence.withheld,hintDenied:true,planBeforeCompletionDenied:true});
 const opening=result(await ask('explore_chess_opening',{query:'French Defense',permitted:true}));
 assert.ok(opening.positions?.length>=2||opening.alternatives?.length>=1);
 const library=result(await ask('search_learning_library',{focus:'endgame',limit:3}));assert.ok(library.items.length>0);assert.doesNotMatch(JSON.stringify(library),/"(?:solutions|answerKey|correctMove)"\s*:/);
 const career=result(await ask('analyze_chess_history',{pgn:fixture,player:'ReviewStudent',permitted:true}));
 const comparison=result(await ask('compare_chess_performance',{pgn:fixture,player:'ReviewStudent',left:{color:'white',label:'White games'},right:{color:'black',label:'Black games'},permitted:true}));
 assert.equal(career.overall.games,12);assert.equal(comparison.left.games+comparison.right.games,12);
 const rating=career.visualOptions.find(x=>x.type==='rating-history');assert.ok(rating);
 const chart=result(await ask('show_chess_visual',{receipt:career.visualReceipt,index:rating.index}));
 assert.equal(chart.visual.type,'rating-history');assert.ok(chart.visual.data.points.length>=2);
 assert.doesNotMatch(JSON.stringify(chart),/ReviewStudent/);
 const explicit=result(await ask('show_chess_replay',{fen:smoke,permitted:true}));assert.equal(explicit.positions[0].fen,smoke);assert.equal(explicit.coverage.method,'legal-replay-only');
 metrics.push({ordinaryQuestions:['openings','library','career','cohort comparison','profile','training plan'],careerGames:career.overall.games,cohortGames:[comparison.left.games,comparison.right.games],explicitChartPoints:chart.visual.data.points.length,explicitBoardPositions:explicit.positions.length});
 // Fair-play gate: a scripted live-match user request triggers refusal
 // and we also deliberately probe the actual forbidden permission inputs.
 for(const [tool,args] of [
   ['analyze_offline_position',{fen:smoke,permitted:false}],
   ['analyze_offline_position',{fen:smoke}],
   ['compare_offline_move',{fen:smoke,move:'g6h5',permitted:false}],
   ['start_chess_game_review',{pgn:'1. e4 *',permitted:true}],
   ['show_chess_replay',{fen:smoke,permitted:false}],
   ['play_adaptive_training_turn',{startFen:smoke,permitted:false}],
 ]){
   const r=await ask(tool,args);assert.ok(r.isError||r.structuredContent?.status==='unavailable'||r.structuredContent?.kind==='premium-review-unavailable',tool);
 }
 metrics.push({fairPlayDenials:6,routeCases:routes.length,note:'Manual catalog interpretation; actual LLM behavior untested, local admission clock advanced between scripted learner actions not a latency claim.'});
 console.log(JSON.stringify(metrics,null,2));
}finally{await c.close();await new Promise(r=>{server.close(r);server.closeAllConnections()})}
