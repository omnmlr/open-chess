import test from 'node:test';import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';import {DEFAULT_POSITION} from 'chess.js';
import {checkedPosition} from '../src/engine.mjs';
import {compareOfflineMove} from '../src/consumer-review.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH??process.env.OPENCHESS_STOCKFISH??'/usr/games/stockfish',REAL={skip:!existsSync(enginePath)};
const repeatingStart='8/4k3/3q4/5N2/8/8/6PP/7K b - - 1 1',cycle=['e7d7','f5e3','d7e7','e3f5'],history=[...cycle,...cycle,...cycle,...cycle.slice(0,3)],candidate='e3f5';
const root=checkedPosition(repeatingStart,history).board.fen(),seventyFive='8/4k3/3q4/8/8/4N3/6PP/7K w - - 149 99';
test('invalid and terminal prefixes fail before launching Stockfish',async()=>{
 const unavailableEngine='/nonexistent/openchess-no-search';const reject=(x,code,pattern)=>assert.rejects(compareOfflineMove({...x,enginePath:unavailableEngine}),e=>e.code===code&&pattern.test(e.message));
 await reject({fen:DEFAULT_POSITION,moves:['e2e5'],move:'b8c6'},'invalid_history',/legal chronological/);
 await reject({fen:DEFAULT_POSITION,moves:Array(1001).fill('e2e4'),move:'e2e4'},'invalid_history',/1,000/);
 await reject({fen:repeatingStart,moves:[...history,candidate],move:'e7d7'},'terminal_position',/fivefold repetition.*No engine search/);
 await reject({fen:repeatingStart,moves:[...history,candidate,'e7d7'],move:'f5e3'},'invalid_history',/fivefold repetition.*No engine search/);
 await reject({fen:root,move:'e3e4'},'invalid_candidate',/legal candidate/);
});
test('genuine MCP same historical root, automatic repetition, 75-move rule, legacy standalone',REAL,async()=>{
 const server=createConsumerHttp({enginePath,reviewNodes:6000,reviewsPerMinute:20,extension:createOvernightConsumerExtension({learningSecret:'history comparison local fixture secret'.repeat(2)})});const client=new Client({name:'historical-compare',version:'1'});
 try{await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
 const tool=(await client.listTools()).tools.find(x=>x.name==='compare_offline_move');assert.equal(tool._meta?.ui?.resourceUri,undefined);assert.equal(tool.inputSchema.properties.moves.maxItems,1000);assert.match(tool.description,/starting FEN/);
 const ask=async(args)=>{const r=await client.callTool({name:'compare_offline_move',arguments:{...args,permitted:true}});assert.ok(!r.isError,JSON.stringify(r));return r.structuredContent;};
 const ordinaryMoves=['f2f3','e7e5','g2g4'];const ordinary=await ask({fen:DEFAULT_POSITION,moves:ordinaryMoves,move:'b8c6'});assert.equal(ordinary.coverage.historyPlies,3);assert.equal(ordinary.positions[0].fen,checkedPosition(DEFAULT_POSITION,ordinaryMoves).board.fen());assert.equal(ordinary.candidate.san,'Nc6');assert.equal(ordinary.candidate.evaluation.perspective,'black');assert.equal(ordinary.alternative.terminal,'checkmate');assert.equal(ordinary.positions.at(-1).san,'Qh4#');assert.equal(ordinary.coverage.searches,2);
 const completedPgn=`[SetUp "1"]\n[FEN "${repeatingStart}"]\n[Result "0-1"]\n\n1... Kd7 2.Ne3 Ke7 3.Nf5+ Kd7 4.Ne3 Ke7 5.Nf5+ Kd7 6.Ne3 Ke7 7.Nf5+ Kd7 8.Ne3 Ke7 9.h3 Qc6 0-1`;
 const exported=await client.callTool({name:'export_reviewed_chess_game',arguments:{pgn:completedPgn,atPly:15,permitted:true}});assert.ok(!exported.isError,JSON.stringify(exported));const exact=exported.structuredContent.selectedPosition.history;assert.deepEqual(exact.moves,history);assert.equal(exact.startFen,repeatingStart);assert.ok(exported.content[0].text.includes('Selected position exact prefix'));
 const draw=await ask({fen:exact.startFen,moves:exact.moves,move:candidate});assert.equal(draw.coverage.historyPlies,15);assert.equal(draw.positions[0].fen,root);assert.equal(draw.candidate.terminal,'fivefold-repetition');assert.equal(draw.candidate.shownLineTerminal,'fivefold-repetition');assert.deepEqual(draw.candidate.variation,['Nf5+']);assert.match(draw.summary,/Draw by fivefold repetition immediately by rule/);assert.match(draw.summary,/15 supplied chronological/);assert.equal(draw.coverage.searches,draw.alternative.san==='Nf5+'?1:2);if(draw.alternative.san==='Nf5+'){assert.equal(draw.positions.length,2);assert.equal(draw.positions[1].terminal,'fivefold-repetition');}
 const missed=await ask({fen:repeatingStart,moves:history,move:'h2h3'});assert.equal(missed.candidate.terminal,null);assert.equal(missed.alternative.san,'Nf5+');assert.equal(missed.alternative.terminal,'fivefold-repetition');assert.equal(missed.positions.length,2);assert.equal(missed.coverage.searches,2);
 const standalone=await ask({fen:root,move:candidate});assert.equal(standalone.positions[0].fen,draw.positions[0].fen);assert.equal(standalone.coverage.historyPlies,0);assert.equal(standalone.coverage.historyScope,'standalone-fen');assert.equal(standalone.candidate.terminal,null);assert.match(standalone.summary,/no earlier repetition history was supplied/i);assert.ok(standalone.candidate.variation.length>1);assert.ok(standalone.candidate.evaluation.kind==='cp'&&standalone.candidate.evaluation.value>0);
 const clock=await ask({fen:seventyFive,move:candidate});assert.equal(clock.candidate.terminal,'seventy-five-moves');assert.deepEqual(clock.candidate.variation,['Nf5+']);assert.match(clock.summary,/seventy-five-move rule immediately by rule/);assert.ok(clock.coverage.searches<=2);
 const denied=await client.callTool({name:'compare_offline_move',arguments:{fen:root,move:candidate,permitted:false}});assert.ok(denied.isError);
 }finally{await client.close();if(server.listening)await new Promise(r=>{server.close(r);server.closeAllConnections();});}
});
