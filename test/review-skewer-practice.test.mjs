import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createReplay} from '../src/rules.mjs';
import {parsePgn} from '../src/history.mjs';
import {proveCheckingKingSkewers,reviewMoveMotifs} from '../src/review-tactical-geometry.mjs';
import {createPremiumGameReviewer} from '../src/premium-game-review.mjs';
import {createConsumerLearning} from '../src/consumer-learning.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {verifiedReviewPracticeDrills,verifiedPersonalMates,personalPositionKey} from '../src/personal-learning.mjs';
import {normalizeCareerPgns} from '../src/career-history.mjs';
import {analyzeCareerGames,readCareerEngineEvidence} from '../src/career-engine.mjs';

// Authored legal position studies, not real player data, not actual game
// histories, and not a strength benchmark. The held review fixture below
// explicitly supplies synthetic engine scores to exercise the trusted path.
const fen='8/8/5q2/4k3/8/2P1B3/7P/7K w - - 0 1';
const capturable='8/8/5q2/4k3/8/4B3/7P/7K w - - 0 1';
const dead='8/8/5q2/4k3/8/2K1B3/8/8 w - - 0 1';
const mirror='7k/7p/2p1b3/8/4K3/5Q2/8/8 b - - 0 1';
const repeatStart='8/8/5q2/4k3/3B4/2P5/7P/7K b - - 1 1';
const cycle=['e5d6','d4e3','d6e5','e3d4'];
const history=[...cycle,...cycle,...cycle,...cycle.slice(0,3)];
const secret='test-only-skewer-practice-review-secret';
const pgn=(position)=>'[SetUp "1"]\n[FEN "'+position+'"]\n[White "Learner"]\n[Black "PRIVATE_OPPONENT"]\n[Result "0-1"]\n\n1. h3 Qe6 0-1';
const keys=p=>p.solutions.map(x=>x.uci).sort();
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const REAL={skip:!enginePath&&'A verified native Stockfish binary was not configured'};

test('exact all-reply skewer, gain, mirrored board, capturable/draw negatives and historical repetition',()=>{
 const out=proveCheckingKingSkewers({fen});
 assert.equal(out.status,'exact-enumeration');assert.equal(out.legalMoveCount,16);
 assert.deepEqual(keys(out),['e3d4']);assert.equal(out.checkedBranches,8);
 const move=out.solutions[0];assert.deepEqual(move.target,{square:'f6',piece:'q'});
 assert.equal(move.opponentReplies,6);assert.equal(move.minimumNominalGainCp,600);
 assert.deepEqual(move.witnesses.map(x=>x.reply).sort(),['Kd5','Kd6','Ke4','Ke6','Kf4','Kf5'].sort());
 assert.ok(move.witnesses.every(x=>x.capture==='Bxf6'));
 assert.deepEqual(move.witnesses.filter(x=>x.recaptures.includes('Kxf6')).map(x=>x.reply).sort(),['Ke6','Kf5']);
 const black=proveCheckingKingSkewers({fen:mirror});
 assert.deepEqual(keys(black),['e6d5']);assert.equal(black.solutions[0].opponentReplies,6);
 assert.equal(black.solutions[0].minimumNominalGainCp,600);
 for(const position of [capturable,dead,fen.replace(' 0 1',' 149 1')]){
   assert.ok(reviewMoveMotifs({fen:position,line:['e3d4']}).motifs.some(x=>x.kind==='king-skewer-geometry'));
   assert.deepEqual(keys(proveCheckingKingSkewers({fen:position})),[]);
 }
 const root=createReplay(repeatStart);for(const move of history)root.play(move);
 assert.deepEqual(keys(proveCheckingKingSkewers({fen:root.board.fen()})),['e3d4']);
 assert.deepEqual(keys(proveCheckingKingSkewers({fen:repeatStart,moves:history})),[]);
 root.play('e3d4');assert.equal(root.terminal(),'fivefold-repetition');
});

// Additional authored multiple-answer study; verify on restored host before
// asserting its exact set in release CI. Two same-color bishops are possible
// via promotion, no claim that this is a played historical game.
test('all qualifying legal root solutions, not merely one engine recommendation',()=>{
 const multi='8/8/5q2/4k3/8/1N2B3/7P/4B2K w - - 0 1';
 const proof=proveCheckingKingSkewers({fen:multi});
 assert.equal(proof.status,'exact-enumeration');
 assert.deepEqual(keys(proof),['e1c3','e3d4']);
});

// Independent native legality, not a model evaluation. Native search is
// separately optional for the career integration below.
test('native Stockfish perft verifies positive legal replies and recapture sets',REAL,()=>{
 const replies=['e5d6','e5e6','e5f5','e5f4','e5e4','e5d5'];
 const states=[{fen,moves:[]},{fen,moves:['e3d4']},...replies.flatMap(reply=>[
   {fen,moves:['e3d4',reply]},{fen,moves:['e3d4',reply,'d4f6']}]),{fen:capturable,moves:['e3d4']}];
 const commands=states.flatMap(s=>['position fen '+s.fen+(s.moves.length?' moves '+s.moves.join(' '):''),'go perft 1']);
 const run=spawnSync(enginePath,{input:[...commands,'quit',''].join('\n'),encoding:'utf8',timeout:20_000,maxBuffer:256_000});
 assert.equal(run.status,0,run.error??run.stderr);
 const sets=[];let set=[];
 for(const line of run.stdout.split(/\r?\n/)){
   const m=/^([a-h][1-8][a-h][1-8][qrbn]?):\s+1$/.exec(line.trim());if(m)set.push(m[1]);
   if(/^Nodes searched:/.test(line)){sets.push(set.sort());set=[];}
 }
 assert.equal(sets.length,states.length);assert.equal(sets[0].length,16);
 assert.deepEqual(sets[1],replies.slice().sort());
 for(let i=0;i<replies.length;i++){
   assert.ok(sets[2+i*2].includes('d4f6'),replies[i]);
   assert.deepEqual(sets[3+i*2].filter(m=>m.slice(2,4)==='f6'),['e5e6','e5f5'].includes(replies[i])?[replies[i].slice(2,4)+'f6']:[]);
 }
 assert.ok(sets.at(-1).includes('e5d4'));
});

function fixtureLine(position,pv,win,draw,loss,value){
 const root=createReplay(position),san=pv.map(u=>root.play(u).san);
 return {uci:pv[0],san:san[0],pv,sanLine:san,depth:10,nodes:4000,
   score:{kind:'cp',value,bound:'exact',perspective:'white'},
   wdl:{units:'per-mille',perspective:'white',win,draw,loss}};
}
async function fixturePage(input){
 const game=parsePgn(input.pgn).games[0],m=game.plies[0];
 assert.equal(input.fromPly,1);assert.equal(m.uci,'h2h3');
 const after=fixtureLine(m.before,['h2h3','f6e6'],20,80,900,-700);
 const best=fixtureLine(m.before,['e3d4','e5d6','d4f6'],900,60,40,600);
 const hash=createHash('sha256').update(JSON.stringify([game.startFen,game.plies.map(x=>x.uci),game.result])).digest('hex');
 return {gameFingerprint:hash,totalPlies:game.plies.length,fromPly:1,moveEvidence:[{
   ply:1,side:'white',turn:'w',uci:m.uci,san:m.san,before:m.before,after:m.after,
   best,played:after,comparison:{status:'exact-estimates',cpLoss:1300,expectedScoreLoss:.87,critical:'large-centipawn-loss'},tactical:null,criticalEvidence:null,resources:{}
 }],engine:'Authored synthetic fixture; no native inference',pageComplete:true,stopReason:null,resources:{searches:0,requestedNodes:0,reportedNodes:0}};
}

test('authenticated synthetic review fixture only becomes practice after exact proof, real MCP answer-hidden familiar exercise',async t=>{
 const fixtureReviewer=createPremiumGameReviewer({secret,reviewPage:fixturePage});
 const r=await fixtureReviewer.reviewPage({pgn:pgn(fen),permitted:true,pageSize:1,verifySpecialMoves:false},{nodes:4000});
 assert.match(r.criticalMoments[0].practiceGoal,/checking king skewer/);
 const receipt=fixtureReviewer.createPracticeReceipt({continuation:r.continuation,ply:1,permitted:true});
 const descriptor=verifiedReviewPracticeDrills(receipt).rows[0];
 assert.equal(descriptor.kind,'checking-king-skewer');assert.deepEqual(descriptor.solutions,['e3d4']);
 assert.notEqual(descriptor.id,personalPositionKey(fen));
 assert.throws(()=>createConsumerLearning({secret}).startReviewPractice({reviewReceipt:{}}),{code:'invalid_review_practice_receipt'});
 const negative=await fixtureReviewer.reviewPage({pgn:pgn(capturable),permitted:true,pageSize:1,verifySpecialMoves:false},{nodes:4000});
 assert.throws(()=>fixtureReviewer.createPracticeReceipt({continuation:negative.continuation,ply:1,permitted:true}),{code:'no_review_practice'});

 // Same key; actual public MCP practice route consumes the authenticated
 // synthetic fixture's private review continuation. This is not a real
 // Stockfish review or evidence of a consumer-model selecting the tool.
 const server=createConsumerHttp({extension:createOvernightConsumerExtension({learningSecret:secret})});
 const c=new Client({name:'checking-skewer-actual-mcp-fixture',version:'1'});
 try{
   await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
   await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
   const tools=(await c.listTools()).tools;
   assert.match(tools.find(x=>x.name==='practice_reviewed_chess_mistake').description,/checking king skewer/);
   const call=async(name,args)=>{const r=await c.callTool({name,arguments:args});assert.ok(!r.isError,r.content?.[0]?.text);return r;};
   const started=await call('practice_reviewed_chess_mistake',{continuation:r.continuation,ply:1,permitted:true});
   let step=started.structuredContent;
   assert.equal(step.personalPractice.familiar,true);assert.match(step.goal,/skewers a piece behind/);
   assert.doesNotMatch(JSON.stringify({...step,session:'[sealed]'}),/Bd4\+|e3d4|solutions|PRIVATE_OPPONENT/);
   assert.doesNotMatch(started.content[0].text.replace(step.session,'[sealed]'),/Bd4\+|e3d4|solutions|PRIVATE_OPPONENT/);
   step=(await call('advance_learning',{session:step.session,action:'move',move:'h2h3'})).structuredContent;
   assert.equal(step.feedback.correct,false);assert.equal(step.feedback.legal,true);
   step=(await call('advance_learning',{session:step.session,action:'move',move:'e3d4'})).structuredContent;
   assert.equal(step.feedback.correct,true);assert.match(step.feedback.message,/every legal answer/);
   assert.equal(step.evidence.familiarCompletions,1);assert.equal(step.evidence.personalPracticeCompletions,1);
   assert.equal(step.evidence.assessmentFirstAttempts,0);assert.equal(step.evidence.independentFirstAttempts,0);
 }finally{await c.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});}
});

// Native candidate selection has not yet been observed; when the authorized
// Stockfish path is restored, this exact assertion is a real acceptance gate.
// If another candidate is legitimately returned, do not loosen proof to force
// exercise. Investigate another authored positive case before claiming it.
test('real native career receipt can upgrade exactly measured missed king skewer',REAL,async()=>{
 const {games,rejected}=normalizeCareerPgns(pgn(fen));assert.equal(games.length,1,JSON.stringify(rejected));
 const player='Learner',engineEvidence=await analyzeCareerGames({games,player,enginePath,nodes:12000,maxGames:1,maxMoves:1,perGameMoves:1,timeoutMs:15000});
 const row=[...readCareerEngineEvidence(engineEvidence,{games,player}).values()].flat()[0];
 assert.equal(row.bestUci,'e3d4');assert.ok(row.cpLoss>=100||row.expectedScoreLoss>=.1);assert.ok(row.motifCandidates.includes('king-skewer-geometry'));
 const out=verifiedPersonalMates({games,player,engineEvidence});
 assert.equal(out.rows.length,1);assert.equal(out.rows[0].kind,'checking-king-skewer');assert.deepEqual(out.rows[0].solutions,['e3d4']);
 const learning=createConsumerLearning({secret});let step=learning.startPersonal({games,player,engineEvidence});
 assert.equal(step.personalPractice.familiar,true);assert.doesNotMatch(JSON.stringify({...step,session:'[sealed]'}),/Bd4\+|e3d4|solutions/);
 step=learning.act({session:step.session,action:'move',move:'e3d4'});
 assert.equal(step.feedback.correct,true);assert.equal(step.evidence.personalPracticeCompletions,1);
 assert.equal(step.evidence.assessmentFirstAttempts,0);
});

test('real native MCP individual game review to exact missed king-skewer practice',REAL,async t=>{
 const server=createConsumerHttp({enginePath,reviewNodes:12000,extension:createOvernightConsumerExtension({learningSecret:secret})});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const client=new Client({name:'review-skewer-native-mcp-test',version:'1'});
 await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
 t.after(()=>client.close());
 const ask=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r.content));return r;};
 const tools=(await client.listTools()).tools;
 assert.equal(tools.find(x=>x.name==='review_chess_game_page')._meta?.ui?.resourceUri,undefined);
 assert.ok(tools.find(x=>x.name==='practice_reviewed_chess_mistake')._meta?.ui?.resourceUri);
 const first=await ask('review_chess_game_page',{pgn:pgn(fen),permitted:true,pageSize:1,verifySpecialMoves:false});
 const r=first.structuredContent;assert.match(r.engine,/Stockfish 19\b/);
 const m=r.criticalMoments.find(x=>x.ply===1);assert.ok(m);
 assert.match(m.practiceGoal,/checking king skewer/);
 assert.equal(m.explanationEvidence.alternative.san[0],'Bd4+');
 const full=(await ask('review_chess_game_page',{continuation:r.continuation,permitted:true})).structuredContent;
 assert.equal(full.complete,true);assert.ok(full.criticalMoments.some(x=>x.ply===1&&x.explanationEvidence));
 const started=await ask('practice_reviewed_chess_mistake',{continuation:full.continuation,ply:1,permitted:true});
 const step=started.structuredContent;assert.equal(step.personalPractice.familiar,true);assert.match(step.goal,/skewers a piece behind/);
 assert.doesNotMatch(JSON.stringify({...step,session:'[sealed]'}),/Bd4\+|e3d4|solutions|PRIVATE_OPPONENT/);
 assert.doesNotMatch(started.content[0].text.replace(step.session,'[sealed]'),/Bd4\+|e3d4|solutions|PRIVATE_OPPONENT/);
 const solved=(await ask('advance_learning',{session:step.session,action:'move',move:'e3d4'})).structuredContent;
 assert.equal(solved.feedback.correct,true);assert.equal(solved.evidence.familiarCompletions,1);
 assert.equal(solved.evidence.assessmentFirstAttempts,0);
});
