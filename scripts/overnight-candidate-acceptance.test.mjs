/** Independent candidate acceptance. Run explicitly once the feature branches
 * are integrated; missing required modules fail instead of silently skipping.
 * OPENCHESS_ACCEPTANCE_ROOT selects an isolated checkout (default this repo).
 * OPENCHESS_TEST_STOCKFISH must identify the verified native binary for engine
 * checks; no substitute mock or provider credentials are used.
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {request as httpRequest} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Chess} from 'chess.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const root=resolve(process.env.OPENCHESS_ACCEPTANCE_ROOT??join(dirname(fileURLToPath(import.meta.url)),'..'));
const load=path=>import(pathToFileURL(join(root,'src',path)).href);
const fixture=name=>readFileSync(new URL(`../test/fixtures/overnight-review/${name}.pgn`,import.meta.url),'utf8');
const quickGame='[Event "Anonymous synthetic fixture"]\n[White "QA Alpha"]\n[Black "QA Beta"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const replay=(positions)=>{
  assert.ok(positions.length);
  const board=new Chess(positions[0].fen);
  for(const next of positions.slice(1)){
    const uci=next.uci??next.lastMove;assert.match(uci,/^[a-h][1-8][a-h][1-8][qrbn]?$/);
    const played=board.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]});
    if(next.san)assert.equal(played.san,next.san);
    assert.equal(board.fen(),next.fen);
  }
  return board;
};
const scope=(x,keys)=>Object.fromEntries(keys.map(key=>[key,x[key]]));

test('career: deliberately controlled matched rapid/blitz sample yields exact score, clock, plan and Wrapped accounting',async()=>{
  const {normalizeCareerPgns}=await load('career-history.mjs');const {buildCareerReport}=await load('career.mjs');
  const {games,rejected}=normalizeCareerPgns(fixture('controlled-career'));
  assert.equal(games.length,12);assert.deepEqual(rejected,[]);
  const report=buildCareerReport({games,player:'ReviewStudent'}),[rapid,blitz]=['rapid','blitz'].map(x=>report.pools.find(p=>p.timeClass===x));
  assert.deepEqual([rapid.wins,rapid.draws,rapid.losses,rapid.scorePercentage],[4,1,1,75]);
  assert.deepEqual([blitz.wins,blitz.draws,blitz.losses,blitz.scorePercentage],[1,1,4,25]);
  for(const p of [rapid,blitz])assert.equal(p.rated,null,'untrusted Event label does not certify a rated source');
  const summaryKeys=['moves','playerMoves','estimatedThinkingSeconds','medianSeconds','timeTroubleMoves','observedRemainingMoves','flaggedLosses'];
  assert.deepEqual(scope(rapid.clock,summaryKeys),{moves:12,playerMoves:18,estimatedThinkingSeconds:150,medianSeconds:12.5,timeTroubleMoves:0,observedRemainingMoves:12,flaggedLosses:0});
  assert.deepEqual(scope(blitz.clock,summaryKeys),{moves:12,playerMoves:18,estimatedThinkingSeconds:1068,medianSeconds:89,timeTroubleMoves:6,observedRemainingMoves:12,flaggedLosses:1});
  assert.equal(report.rapidVsBlitz.length,1);assert.equal(report.rapidVsBlitz[0].matched.pairs,6);assert.equal(report.rapidVsBlitz[0].matched.scoreDifferencePoints,50);
  assert.match(report.rapidVsBlitz[0].matched.method,/1|one-to-one|pair/i);
  assert.ok(report.rapidVsBlitz[0].confounders.some(s=>/calcula|uncertain|unknown/i.test(s)),'clock alone cannot diagnose thoughts');
  assert.ok(report.trainingPlan.some(p=>/clock|time/i.test(p.title+' '+p.reason)));
  assert.deepEqual(scope(report.wrapped,['games','wins','draws','losses','moves','estimatedThinkingSeconds','sampleOnly']),{games:12,wins:5,draws:2,losses:5,moves:36,estimatedThinkingSeconds:1218,sampleOnly:true});
  assert.equal(report.wrapped.streaks.longestWin,2);assert.equal(report.wrapped.streaks.longestLoss,2);
  assert.equal(report.coverage.engineMoves,0);
  for(const d of report.skillDimensions.filter(d=>d.status==='insufficient-evidence'))assert.equal(d.value,null);
  assert.equal(report.skillDimensions.find(d=>d.id==='calculation').status,'insufficient-evidence');
  assert.equal(report.skillDimensions.find(d=>d.id==='tactical-awareness').status,'insufficient-evidence');
  assert.match(report.skillDimensions.find(d=>d.id==='time-management').unit,/trouble/);
  const duplicated=buildCareerReport({games:[...games,...games],player:'ReviewStudent'});
  assert.equal(duplicated.overall.games,12);assert.equal(duplicated.coverage.skipped.duplicate,12);
});

test('career: no interpolation through missing or adjusted clocks and no variation annotation leakage',async()=>{
  const {normalizeCareerPgns}=await load('career-history.mjs');const {careerClockRows}=await load('career-clocks.mjs');
  const {buildCareerReport}=await load('career.mjs');const {games,rejected}=normalizeCareerPgns(fixture('clock-edges'));
  assert.deepEqual(rejected,[]);const rows=careerClockRows(games[0],'w');
  assert.deepEqual(rows.map(x=>x.elapsed),[null,11,null,null,null,19,12]);
  assert.equal(rows[4].reason,'clock-adjustment');
  const first=buildCareerReport({games,player:'ReviewStudent'});assert.equal(first.overall.clock.estimatedThinkingSeconds,42);
  assert.equal(first.overall.clock.moves,3);assert.equal(first.overall.clock.missingElapsedMoves,4);
  const injected='[White "ReviewStudent"]\n[Black "FixtureOpponent"]\n[Result "1-0"]\n[TimeControl "180+2"]\n\n1. e4 { [%clk 0:02:59] } (1. d4 { [%clk 0:00:01] }) e5 2. Nf3 (2. Bc4 { [%clk 0:00:02] }) Nc6 1-0';
  const parsed=normalizeCareerPgns(injected);assert.deepEqual(parsed.rejected,[]);
  assert.equal(parsed.games[0].plies[0].clockSeconds,179);assert.ok(parsed.games[0].plies[2].clockSeconds==null);
  assert.deepEqual(careerClockRows(parsed.games[0],'w').map(x=>x.elapsed),[null,null]);
  const other=buildCareerReport({games,player:'NoSuchPlayer'});assert.equal(other.overall.games,0);
  assert.ok(other.skillDimensions.every(d=>d.value===null));
});

// The fixture represents a public service sample, not mocked personal history.
// It is intentionally optional because the actual responses are temporary; this
// check is independent of a new network request and does not silently fetch.
const publicPaths=process.env.OPENCHESS_REVIEW_PUBLIC_FILES?.split(',')??[];
test('career: captured official public sample agrees with independent game and clock ledger',{skip:publicPaths.length!==2},async()=>{
  const {normalizeCareerEntries}=await load('career-history.mjs');const {buildCareerReport}=await load('career.mjs');
  const entries=publicPaths.flatMap(f=>readFileSync(f,'utf8').trim().split('\n').map(x=>{
    const g=JSON.parse(x);return {pgn:g.pgn,source:'lichess',sourceId:g.id,playedAt:g.createdAt,timeClass:g.speed,rated:g.rated};
  }));
  const {games,rejected}=normalizeCareerEntries(entries);assert.equal(games.length,10);assert.deepEqual(rejected,[]);
  const {pools,rapidVsBlitz}=buildCareerReport({games,player:process.env.OPENCHESS_REVIEW_PUBLIC_USER??'thibault'});
  const [rapid,blitz]=['rapid','blitz'].map(c=>pools.find(p=>p.timeClass===c));
  assert.deepEqual([rapid.wins,rapid.draws,rapid.losses,rapid.clock.playerMoves,rapid.clock.moves,rapid.clock.estimatedThinkingSeconds,rapid.clock.flaggedLosses],[1,0,4,206,201,1980,1]);
  assert.deepEqual([blitz.wins,blitz.draws,blitz.losses,blitz.clock.playerMoves,blitz.clock.moves,blitz.clock.estimatedThinkingSeconds,blitz.clock.flaggedLosses],[2,0,3,168,163,1657,0]);
  assert.equal(rapidVsBlitz[0].matched.pairs,4);assert.match(rapidVsBlitz[0].matched.method,/30 days/i);
});

test('learning: first incorrect response, graduated hint, legal pieces, special moves and all four guided game moves',async()=>{
  const {createConsumerLearning}=await load('consumer-learning.mjs');
  const secret='QA synthetic secret only, not a credential';let at=Date.UTC(2026,0,1);
  let teacher=createConsumerLearning({secret,now:()=>at}),s=teacher.start({mode:'beginner',minutes:15});
  const action=(action,fields={})=>(s=teacher.act({session:s.session,action,...fields}));
  assert.equal(s.kind,'learning-step');assert.equal(s.interaction.type,'choice');assert.equal(s.progress.completed,0);
  assert.doesNotMatch(JSON.stringify(s),/"solutions"|"correctChoice"|"answerKey"/i);
  action('answer',{answer:'1'});assert.equal(s.feedback.correct,false);
  action('hint');assert.ok(s.hint.text);assert.equal(s.progress.completed,0);
  // The answer was independently chosen from the board, not the internal bank.
  action('answer',{answer:'0'});assert.equal(s.feedback.correct,true);assert.equal(s.evidence.independentFirstCorrect,0);
  action('next');action('answer',{answer:'1'});assert.equal(s.feedback.correct,true);action('next');
  const invalid=s.session.split('.');invalid[2]=(invalid[2][0]==='A'?'B':'A')+invalid[2].slice(1);
  assert.throws(()=>teacher.act({session:invalid.join('.'),action:'resume'}),/session/i);
  action('move',{move:'e2e5'});assert.equal(s.feedback.correct,false);assert.equal(s.feedback.legal,false);
  action('hint');action('move',{move:'e2e4'});assert.equal(s.feedback.correct,true);assert.equal(replay(s.positions).get('e4').type,'p');
  // A fresh service with the same approved test secret resumes this opaque
  // continuation; it is not evidence of a real remote OAuth user.
  teacher=createConsumerLearning({secret,now:()=>at});action('resume');assert.equal(s.interaction.type,'next');action('next');
  const sequence=[
    ['move','e4d5'],['move','c3e4'],['move','d1h5'],['move','a1a6'],['move','a1e5'],['move','e1e2'],['move','e2e8'],['move','e1d1'],
    ['answer','1'],['answer','2'],['move','e1g1'],['move','a7a8q'],['move','e5d6'],['answer','1'],['answer','2'],['answer','2'],
    ['move','d4e5'],['move','g1f3'],['move','e4f6'],['move','g6g7'],['move','a6a7'],
    ['move','e2e4'],['move','f1c4'],['move','d1h5'],['move','h5f7']
  ];
  const guided=[];
  for(const [op,value] of sequence){
    assert.equal(s.interaction.type,op==='answer'?'choice':'move',s.title);
    action(op,op==='answer'?{answer:value}:{move:value});assert.equal(s.feedback.correct,true,s.title);
    if(s.positions.length>1)replay(s.positions);
    if(op==='move'&&s.title.includes('Your first game'))assert.match(s.feedback.message,/scripted/i);
    if(sequence.length&&['e2e4','f1c4','d1h5','h5f7'].includes(value)&&s.progress.step>=25)guided.push(...s.positions.slice(1).map(x=>x.uci));
    if(value==='h5f7'){assert.equal(replay(s.positions).isCheckmate(),true);assert.equal(s.positions.at(-1).san,'Qxf7#');}
    action('next');
  }
  assert.deepEqual(guided,['e2e4','e7e5','f1c4','b8c6','d1h5','g8f6','h5f7']);
  assert.equal(s.interaction.type,'complete');assert.equal(s.progress.completed,s.progress.total);assert.ok(s.evidence.guidedCompletions>0);
  assert.throws(()=>teacher.act({session:s.session,action:'next'}),/complete/i);
  const plan=teacher.plan({session:s.session,minutes:15,focus:'time-pressure'});
  assert.equal(plan.plannedMinutes+plan.unfilledMinutes,15);assert.ok(plan.activities.length>0);
  let practice=teacher.start({mode:'practice',focus:'time-pressure',minutes:10,timedSeconds:15});
  at+=16000;practice=teacher.act({session:practice.session,action:'resume'});
  assert.equal(practice.timing.expired,true);assert.match(practice.timing.interpretation,/network|delay/i);
});

test('real engine: advanced alternatives, explicit perspective, paginated exact tactical review and abort',async()=>{
  const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;assert.ok(enginePath,'Set the independently verified native Stockfish path.');
  const {analyzeDeepPosition,reviewCompletedGamePage}=await load('consumer-advanced-analysis.mjs');
  const {playAdaptiveTrainingTurn}=await load('consumer-adaptive-play.mjs');
  const fen='rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2';
  await assert.rejects(analyzeDeepPosition({fen,permitted:false},{enginePath}),/completed|authorized|permit/i);
  const deep=await analyzeDeepPosition({fen,multiPv:3,permitted:true},{enginePath,nodes:8000});
  assert.match(deep.engine,/Stockfish/i);assert.equal(deep.actualBestMove.uci,'d8h4');assert.equal(deep.actualBestMove.san,'Qh4#');
  assert.equal(deep.actualBestMove.evidence.score.perspective,'black');assert.equal(deep.actualBestMove.evidence.score.value,1);
  assert.equal(deep.positions[0].evaluation.perspective,'white');assert.equal(deep.positions[0].evaluation.value,-1);
  assert.equal(replay(deep.actualBestMove.evidence.positions).isCheckmate(),true);
  assert.ok(deep.alternatives.length>=2&&deep.alternatives.length<=3);for(const alt of deep.alternatives)replay(alt.positions);
  await assert.rejects(reviewCompletedGamePage({pgn:'1. e4 e5 *',permitted:true},{enginePath}),/completed|recorded result/i);
  const first=await reviewCompletedGamePage({pgn:quickGame,fromPly:1,pageSize:2,permitted:true},{enginePath,nodes:4000,timeoutMs:15000});
  const next=await reviewCompletedGamePage({pgn:quickGame,fromPly:3,pageSize:2,permitted:true},{enginePath,nodes:4000,timeoutMs:15000});
  assert.equal(first.gameFingerprint,next.gameFingerprint);assert.equal(first.nextPly,3);assert.equal(next.nextPly,null);
  assert.deepEqual([...first.coverage.analyzedMovePlies,...next.coverage.analyzedMovePlies],[1,2,3,4]);
  assert.ok(next.criticalMoments.some(x=>x.ply===3&&x.kind==='played-move-allows-immediate-mate'),'Fool’s Mate entry must expose concrete tactical evidence');
  const ctrl=new AbortController();ctrl.abort();await assert.rejects(reviewCompletedGamePage({pgn:quickGame,permitted:true},{enginePath,signal:ctrl.signal}),/cancel/i);
  const reply=await playAdaptiveTrainingTurn({moves:[],move:'e2e4',difficulty:'gentle',permitted:true},{enginePath,nodes:6000});
  assert.equal(reply.moves[0],'e2e4');assert.equal(reply.moves.length,2);replay(reply.positions);assert.match(reply.qualification,/not a calibrated Elo/i);
});


test('real engine career: independently known missed mate becomes measured evidence and an answer-hidden practice item',async()=>{
  const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;assert.ok(enginePath);
  const {normalizeCareerPgns}=await load('career-history.mjs');const {analyzeCareerGames,extractCareerDrills}=await load('career-engine.mjs');
  const {buildCareerReport}=await load('career.mjs');
  const fen='7k/5K2/6Q1/8/8/8/8/8 w - - 0 1';
  const pgn=`[White "QA Alpha"]
[Black "QA Beta"]
[Result "1-0"]
[SetUp "1"]
[FEN "${fen}"]

1. Qg4 1-0`;
  const board=new Chess(fen);assert.ok(board.moves().includes('Qg7#'));assert.ok(!board.move('Qg4').san.includes('#'));
  const {games,rejected}=normalizeCareerPgns(pgn);assert.deepEqual(rejected,[]);
  const receipt=await analyzeCareerGames({games,player:'QA Alpha',enginePath,nodes:4000,maxGames:1,maxMoves:1,perGameMoves:1,timeoutMs:10000});
  assert.equal(receipt.measuredMoves,1);assert.ok(receipt.searches>=1);
  const report=buildCareerReport({games,player:'QA Alpha',engineEvidence:receipt});
  assert.equal(report.coverage.engineMoves,1);assert.equal(report.overall.engine.mateInOne.games,1);assert.equal(report.overall.engine.mateInOne.missed,1);
  assert.equal(report.overall.engine.mateInOne.handled,0);assert.throws(()=>buildCareerReport({games,player:'QA Alpha',engineEvidence:structuredClone(receipt)}),/actual|evidence/i);
  assert.equal(typeof extractCareerDrills,'function','candidate needs a real means to derive an exercise rather than only a recommendation');
  const drills=extractCareerDrills({games,player:'QA Alpha',engineEvidence:receipt});
  assert.ok(drills.some(x=>x.kind==='mate-in-one'));assert.ok(drills.every(x=>!('solutions'in x)&&!('reference'in x)));assert.equal(drills[0].fen,fen);
});

async function listen(server){await new Promise((res,rej)=>{server.once('error',rej);server.listen(0,'127.0.0.1',res);});return 'http://127.0.0.1:'+server.address().port;}
async function stop(server){await new Promise(r=>{server.close(r);server.closeAllConnections();});}
// Local test adapter preserves the exact proxy Host header, which Node's
// WHATWG fetch replaces. It connects only to the ephemeral loopback listener;
// it is not a workaround for real TLS, host policy or external authentication.
function loopbackFetch(url,init={}){
  const u=new URL(url);assert.equal(u.hostname,'127.0.0.1');assert.equal(u.protocol,'http:');
  return new Promise((resolve,reject)=>{
    const headers=Object.fromEntries(new Headers(init.headers).entries());
    const req=httpRequest(u,{method:init.method??'GET',headers,signal:init.signal??undefined},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);
      res.on('end',()=>resolve(new Response(res.statusCode===204||res.statusCode===205||res.statusCode===304?null:Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));
    });
    req.on('error',reject);req.end(init.body??undefined);
  });
}
async function connect(base,path,headers={},label='independent-QA'){
  const client=new Client({name:label,version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(base+path),{fetch:loopbackFetch,requestInit:{headers}}));return client;
}
const call=(client,name,args={})=>client.callTool({name,arguments:args});
const data=result=>{assert.ok(!result.isError,JSON.stringify(result));return result.structuredContent;};

test('account: separate OAuth transport, same-subject second client continuity, isolation, revocation and restart (fixture issuer)',async()=>{
  const {ACCOUNT_SCOPES,createAccountTokenVerifier}=await load('account-auth.mjs');
  const {openAccountStore}=await load('account-store.mjs');const {createProtectedAccountServer}=await load('account-http.mjs');
  const {createConsumerLearning}=await load('consumer-learning.mjs');
  const dir=mkdtempSync(join(tmpdir(),'oc-qa-accounts-'));const path=join(dir,'private.sqlite');
  let at=Date.UTC(2026,0,1);const map=new Map([['qa_alpha_1','subject-alpha'],['qa_alpha_2','subject-alpha'],['qa_beta','subject-beta']]);
  const issuer='https://id.test.invalid',resource='https://preview.test.invalid/account/mcp';
  const scope=Object.values(ACCOUNT_SCOPES).join(' ');
  // A local deterministic introspection fixture is used deliberately; no live
  // identity provider, actual auth credential or consumer client is involved.
  const verifier=createAccountTokenVerifier({issuer,resource,introspectionEndpoint:issuer+'/introspect',clientId:'qa-client',clientSecret:'qa-secret-not-valid',now:()=>at,fetcher:async(url,init)=>{
    assert.equal(url,issuer+'/introspect');const token=new URLSearchParams(init.body).get('token'),subject=map.get(token);
    return Response.json(subject?{active:true,iss:issuer,sub:subject,aud:resource,token_type:'Bearer',client_id:'qa-host-client',exp:Math.floor((at+3600000)/1000),scope}:{active:false});
  }});
  let store,server,base,clients=[];const host='preview.test.invalid';
  async function boot(){const learningService=createConsumerLearning({secret:'fixture account-owned learning only across requests',now:()=>at,sessionTtlDays:730});store=openAccountStore(path,{oauthVerifier:verifier,now:()=>at,learningService});server=createProtectedAccountServer({store,requestsPerMinute:600});base=await listen(server);}
  async function shutdown(){await Promise.allSettled(clients.map(c=>c.close()));clients=[];if(server){await stop(server);server=null;}store?.close();store=null;}
  try{
    await boot();
    const meta=await loopbackFetch(base+'/.well-known/oauth-protected-resource/account/mcp',{headers:{host}});assert.equal(meta.status,200);assert.equal((await meta.json()).resource,resource);
    const denied=await loopbackFetch(base+'/account/mcp',{method:'POST',headers:{host,'content-type':'application/json'},body:'{}'});assert.equal(denied.status,401);assert.match(denied.headers.get('www-authenticate'),/resource_metadata/);
    const a=await connect(base,'/account/mcp',{host,authorization:'Bearer qa_alpha_1'},'QA client A');clients.push(a);
    assert.equal(data(await call(a,'get_player_profile')).enrolled,false);
    data(await call(a,'create_player_profile',{preferences:{experience:'beginner',studyMinutes:15},saveConfirmed:true}));
    const saved=data(await call(a,'save_completed_game',{pgn:quickGame,completedAndPermitted:true,saveConfirmed:true}));
    assert.equal(saved.duplicate,false);const gameId=saved.game.id;
    const clockGame=data(await call(a,'save_completed_game',{pgn:fixture('clock-edges'),completedAndPermitted:true,saveConfirmed:true})).game;
    assert.deepEqual(clockGame.clockSeconds,[179,177,170,169,null,166,160,164,167,160,150,157,140,155]);
    assert.ok(!JSON.stringify(clockGame).includes('comment contains'));
    const profile=data(await call(a,'get_player_profile'));assert.equal(profile.profile.counts.games,2);
    let savedLesson=data(await call(a,'start_saved_learning',{options:{mode:'beginner'},saveConfirmed:true}));
    assert.equal(savedLesson.version,1);assert.equal(savedLesson.learning.progress.completed,0);
    assert.doesNotMatch(JSON.stringify(savedLesson),/oclearn1\.|"session":/);
    savedLesson=data(await call(a,'advance_saved_learning',{action:'answer',answer:'1',expectedVersion:1,saveConfirmed:true}));
    assert.equal(savedLesson.version,2);assert.equal(savedLesson.learning.feedback.correct,false);
    savedLesson=data(await call(a,'advance_saved_learning',{action:'hint',expectedVersion:2,saveConfirmed:true}));assert.equal(savedLesson.version,3);assert.ok(savedLesson.learning.hint.text);
    assert.doesNotMatch(JSON.stringify(savedLesson),/oclearn1\.|"session":/);
    const b=await connect(base,'/account/mcp',{host,authorization:'Bearer qa_beta'},'QA client B');clients.push(b);
    data(await call(b,'create_player_profile',{preferences:{studyMinutes:5},saveConfirmed:true}));
    assert.equal(data(await call(b,'list_player_games')).entries.length,0);assert.ok((await call(b,'get_saved_game',{id:gameId})).isError);
    assert.equal(data(await call(b,'resume_saved_learning')).saved,false);assert.ok((await call(b,'advance_saved_learning',{action:'answer',answer:'0',expectedVersion:3,saveConfirmed:true})).isError);
    assert.ok((await call(b,'delete_saved_game',{id:gameId,expectedVersion:1,deleteConfirmed:true})).isError);
    assert.equal(data(await call(a,'get_saved_game',{id:gameId})).result,'0-1');
    await shutdown();await boot();
    const a2=await connect(base,'/account/mcp',{host,authorization:'Bearer qa_alpha_2'},'QA second transport client same subject');clients.push(a2);
    assert.equal(data(await call(a2,'get_player_profile')).profile.preferences.studyMinutes,15);
    assert.equal(data(await call(a2,'get_saved_game',{id:gameId})).result,'0-1');
    assert.deepEqual(data(await call(a2,'get_saved_game',{id:clockGame.id})).clockSeconds,clockGame.clockSeconds);
    const resumed=data(await call(a2,'resume_saved_learning'));assert.equal(resumed.version,3);assert.ok(resumed.learning.hint.text);
    assert.ok((await call(a2,'advance_saved_learning',{action:'answer',answer:'0',expectedVersion:2,saveConfirmed:true})).isError,'reject stale client mutation');
    const corrected=data(await call(a2,'advance_saved_learning',{action:'answer',answer:'0',expectedVersion:3,saveConfirmed:true}));
    assert.equal(corrected.version,4);assert.equal(corrected.learning.feedback.correct,true);assert.doesNotMatch(JSON.stringify(corrected),/oclearn1\.|"session":/);
    assert.equal(data(await call(a2,'get_saved_learning_evidence')).latestEvidence.independentFirstCorrect,0);
    map.delete('qa_alpha_2');const revoked=await loopbackFetch(base+'/account/mcp',{method:'POST',headers:{host,authorization:'Bearer qa_alpha_2','content-type':'application/json'},body:'{}'});assert.equal(revoked.status,401);
  }finally{await shutdown();rmSync(dir,{recursive:true,force:true});}
});

test('MCP consumer: anonymous integrated capability discovery and real natural-task tool results, no protected route',async()=>{
  const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;assert.ok(enginePath);
  const {createConsumerHttp}=await load('consumer-http.mjs');
  const {createOvernightConsumerExtension}=await load('consumer-overnight.mjs');
  const extension=createOvernightConsumerExtension({learningSecret:'fixture only integration secret alpha beta gamma'});
  const server=createConsumerHttp({enginePath,extension,reviewsPerMinute:10,requestsPerMinute:180});
  let client;
  try{
    const base=await listen(server);client=await connect(base,'/mcp');
    const listed=(await client.listTools()).tools;const names=listed.map(x=>x.name);
    for(const name of ['start_learning','advance_learning','plan_chess_training','analyze_chess_history','compare_chess_performance','get_player_skill_profile','play_endgame_training_turn','review_completed_game_page','analyze_deep_position','play_adaptive_training_turn','explore_chess_opening'])assert.ok(names.includes(name),name);
    assert.ok(!names.includes('analyze_public_chess_history'),'without configured IPC, do not advertise network capability');
    assert.ok(!names.some(n=>/player_profile|saved_game|record_practice_attempt/.test(n)),'anonymous route must not expose authenticated state');
    const by=n=>listed.find(x=>x.name===n);
    assert.match(by('start_learning').description,/teach|new player/i);
    assert.match(by('analyze_chess_history').title+' '+by('analyze_chess_history').description,/rapid.*blitz/i);
    const insightsUri=by('show_career_overview')._meta.ui.resourceUri;
    for(const tool of [by('start_learning'),by('show_career_overview'),by('show_chess_visual')]){
      const result=await client.readResource({uri:tool._meta.ui.resourceUri});
      assert.equal(result.contents[0].mimeType,'text/html;profile=mcp-app');assert.deepEqual(result.contents[0]._meta.ui.csp.connectDomains,[]);
    }
    assert.match(insightsUri,/insights/);
    for(const name of ['analyze_chess_history','compare_chess_performance','get_player_skill_profile','plan_chess_training','review_completed_game_page','analyze_deep_position','explore_chess_opening'])assert.equal(by(name)._meta?.ui?.resourceUri,undefined,name+' must not automatically display graphics');

    let lesson=data(await call(client,'start_learning',{mode:'beginner'}));
    lesson=data(await call(client,'advance_learning',{session:lesson.session,action:'hint'}));assert.ok(lesson.hint.text);
    lesson=data(await call(client,'advance_learning',{session:lesson.session,action:'answer',answer:'0'}));assert.equal(lesson.feedback.correct,true);
    const plan=data(await call(client,'plan_chess_training',{session:lesson.session,minutes:15}));assert.equal(plan.plannedMinutes+plan.unfilledMinutes,15);
    assert.ok((await call(client,'analyze_chess_history',{pgn:fixture('controlled-career'),player:'ReviewStudent',permitted:false})).isError);
    const reportResult=await call(client,'analyze_chess_history',{pgn:fixture('controlled-career'),player:'ReviewStudent',permitted:true});
    const report=data(reportResult);assert.equal(report.wrapped.games,12);assert.match(reportResult.content[0].text,/rapid|blitz/i);assert.ok(report.trainingPlan.length);
    assert.ok(report.visualReceipt&&report.visualOptions.length>=2,'actual analytical evidence must offer optional visual receipt');
    const option=report.visualOptions.find(v=>v.type==='outcomes');assert.ok(option);
    const visual=data(await call(client,'show_chess_visual',{receipt:report.visualReceipt,index:option.index}));
    assert.deepEqual(visual.visual.data,{wins:5,draws:2,losses:5});
    assert.ok((await call(client,'show_chess_visual',{receipt:'ocv1.invalid',index:option.index})).isError);
    const overview=data(await call(client,'show_career_overview',{pgn:fixture('controlled-career'),player:'ReviewStudent',permitted:true}));
    assert.equal(overview.wrapped.games,12);
    const filtered=data(await call(client,'show_career_overview',{pgn:fixture('controlled-career'),player:'ReviewStudent',filters:{timeClasses:['rapid']},permitted:true}));assert.equal(filtered.wrapped.games,6);
    const filteredEvidence=data(await call(client,'analyze_chess_history',{pgn:fixture('controlled-career'),player:'ReviewStudent',filters:{timeClasses:['rapid']},permitted:true}));assert.equal(filteredEvidence.wrapped.games,6);
    const cohort=data(await call(client,'compare_chess_performance',{pgn:fixture('controlled-career'),player:'ReviewStudent',left:{timeClasses:['rapid']},right:{timeClasses:['blitz']},phase:'opening',permitted:true}));
    assert.equal(cohort.kind,'career-comparison');assert.equal(cohort.left.games,6);assert.equal(cohort.right.games,6);
    const skills=data(await call(client,'get_player_skill_profile',{pgn:fixture('controlled-career'),player:'ReviewStudent',permitted:true}));assert.equal(skills.coverage.careerGames,12);assert.ok(skills.dimensions.every(x=>x.assessment.estimatePct===null));
    const game=data(await call(client,'review_completed_game_page',{pgn:quickGame,permitted:true,pageSize:4}));
    assert.equal(game.complete,true);assert.ok(game.criticalMoments.some(x=>x.ply===3));
    const pos=data(await call(client,'analyze_deep_position',{fen:'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',permitted:true}));
    assert.equal(pos.actualBestMove.san,'Qh4#');assert.ok(pos.alternatives.length>=2);
    const opening=data(await call(client,'explore_chess_opening',{query:'Sicilian Defense',permitted:true}));assert.match(opening.positions[2].san,/c5/);
    const training=data(await call(client,'play_adaptive_training_turn',{move:'e2e4',permitted:true,difficulty:'gentle'}));assert.equal(training.moves.length,2);replay(training.positions);
    const account=await loopbackFetch(base+'/account/mcp',{method:'POST',headers:{authorization:'Bearer invalid','content-type':'application/json'},body:'{}'});assert.equal(account.status,404);
  }finally{await client?.close();await stop(server);}
});

test('MCP consumer: shared overload refusal followed by real engine recovery after budget refill',async()=>{
  const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;assert.ok(enginePath);
  const {createConsumerHttp}=await load('consumer-http.mjs');const {createOvernightConsumerExtension}=await load('consumer-overnight.mjs');
  let tick=0;const server=createConsumerHttp({enginePath,extension:createOvernightConsumerExtension(),reviewsPerMinute:1,now:()=>tick});let client;
  try{
    const base=await listen(server);client=await connect(base,'/mcp');
    const fen='rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2';
    assert.equal(data(await call(client,'analyze_deep_position',{fen,permitted:true})).actualBestMove.san,'Qh4#');
    const limited=await call(client,'analyze_offline_position',{fen,permitted:true});assert.ok(limited.isError);assert.match(limited.content[0].text,/limit/i);
    tick+=61_000;
    const recovered=data(await call(client,'analyze_offline_position',{fen,permitted:true}));assert.equal(recovered.positions[0].variation[0],'Qh4#');
  }finally{await client?.close();await stop(server);}
});


test('account: abrupt SQLite writer death rolls back uncommitted update; safe backup recovery cannot revive deleted user or old token',async()=>{
  const {openAccountStore,restoreAccountBackup}=await load('account-store.mjs');
  const dir=mkdtempSync(join(tmpdir(),'oc-qa-recovery-'));
  const path=join(dir,'live.sqlite'),snapshot=join(dir,'backup.sqlite'),restored=join(dir,'restored.sqlite');
  let store,child;
  try{
    store=openAccountStore(path);
    const a=store.createLocalAccount({studyMinutes:15});const b=store.createLocalAccount({studyMinutes:5});
    const tokenA=store.issueLocalSession(a).token,tokenB=store.issueLocalSession(b).token;
    const result=store.authenticateLocal(tokenA).saveCompletedGame(quickGame);assert.equal(result.duplicate,false);
    assert.equal(store.authenticateLocal(tokenB).getProfile().preferences.studyMinutes,5);
    // This process modifies only the new test fixture database, using SQLite
    // directly to interrupt an actual uncommitted writer at a precise point.
    // It never accesses a production file or real profile.
    store.close();store=null;
    const script=`import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync(process.argv[1]);db.exec('BEGIN IMMEDIATE');db.prepare('UPDATE account SET profile=? WHERE id=?').run(JSON.stringify({studyMinutes:99}),process.argv[2]);process.stdout.write('uncommitted\\n');setInterval(()=>{},1000);`;
    child=spawn(process.execPath,['--input-type=module','-e',script,path,a],{stdio:['ignore','pipe','ignore']});
    const exit=once(child,'exit');
    await Promise.race([once(child.stdout,'data').then(([buf])=>assert.match(String(buf),/uncommitted/)),exit.then(()=>{throw Error('Writer exited before interruption');}),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Writer did not signal')),3000);timer.unref();})]);
    child.kill('SIGKILL');const [,signal]=await exit;assert.equal(signal,'SIGKILL');child=null;
    store=openAccountStore(path);
    const owner=store.authenticateLocal(tokenA);
    assert.equal(owner.getProfile().preferences.studyMinutes,15);assert.equal(owner.getGame(result.game.id).result,'0-1');
    const updated=owner.updatePreferences({preferences:{studyMinutes:20},expectedVersion:owner.getProfile().version});assert.equal(updated.preferences.studyMinutes,20);
    await store.backupTo(snapshot);
    const oldB=store.authenticateLocal(tokenB);oldB.eraseProfile({confirm:'DELETE MY OPENCHESS PROFILE'});
    assert.throws(()=>oldB.getProfile(),/token|authorization|account/i);
    const survivors=store.listAccountIds();assert.ok(survivors.includes(a));assert.ok(!survivors.includes(b));store.close();store=null;
    const receipt=await restoreAccountBackup(snapshot,restored,{keepAccountIds:survivors});
    assert.equal(receipt.restored,1);assert.equal(receipt.discarded,1);assert.equal(receipt.sessionsRestored,0);
    store=openAccountStore(restored);assert.deepEqual(store.listAccountIds(),[a]);
    assert.throws(()=>store.authenticateLocal(tokenA),/token|authorization|session/i);assert.throws(()=>store.authenticateLocal(tokenB),/token|authorization|session/i);
    const renewed=store.issueLocalSession(a).token;const restoredA=store.authenticateLocal(renewed);
    assert.equal(restoredA.getProfile().preferences.studyMinutes,20);assert.equal(restoredA.getGame(result.game.id).result,'0-1');
    assert.throws(()=>store.issueLocalSession(b),/not found|unavailable|record/i);
  }finally{if(child)child.kill('SIGKILL');store?.close();rmSync(dir,{recursive:true,force:true});}
});


test('local MCP: actual stdio process imports and deduplicates career archive, reopens it and resumes a saved learning continuation',async()=>{
  const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;assert.ok(enginePath);
  const dir=mkdtempSync(join(tmpdir(),'oc-qa-stdio-'));const db=join(dir,'private.sqlite');let client;
  const boot=async()=>{
    client=new Client({name:'QA local SDK host',version:'1'});
    await client.connect(new StdioClientTransport({command:process.execPath,args:[join(root,'bin','openchess.mjs'),'mcp'],env:{PATH:process.env.PATH??'/usr/bin:/bin',OPENCHESS_DB:db,OPENCHESS_STOCKFISH:enginePath,OPENCHESS_LEARNING_SECRET:'fixture local continuation across two processes only'},stderr:'ignore'}));
  };
  async function request(name,args){const result=await call(client,name,args);assert.ok(!result.isError,JSON.stringify(result));return JSON.parse(result.content[0].text);}
  try{
    await boot();const tools=(await client.listTools()).tools;
    for(const name of ['import_pgn','career_report','analyze_public_chess_history','start_learning','advance_learning','analyze_deep_position'])assert.ok(tools.some(t=>t.name===name),name);
    const pgn=fixture('controlled-career');
    const first=await request('import_pgn',{pgn});assert.equal(first.inserted,12);
    const again=await request('import_pgn',{pgn});assert.equal(again.inserted,0);assert.equal(again.duplicates,12);
    const report=await request('career_report',{player:'ReviewStudent',permitted:true});assert.equal(report.wrapped.games,12);assert.equal(report.rapidVsBlitz[0].matched.pairs,6);
    const lesson=await request('start_learning',{mode:'beginner'});const saved=lesson.session;
    await client.close();client=null;await boot();
    const after=await request('career_report',{player:'ReviewStudent',timeClasses:['blitz'],permitted:true});assert.equal(after.overall.games,6);assert.equal(after.pools[0].timeClass,'blitz');assert.equal(after.coverage.skipped.otherTimeClass,6);
    const resumed=await request('advance_learning',{session:saved,action:'answer',answer:'0'});assert.equal(resumed.feedback.correct,true);
    const engine=await request('analyze_deep_position',{fen:'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',permitted:true});assert.equal(engine.actualBestMove.san,'Qh4#');
  }finally{await client?.close();rmSync(dir,{recursive:true,force:true});}
});
