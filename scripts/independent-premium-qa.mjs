/** Independent product QA. Real local Stockfish + MCP/Unix socket; provider
 * HTTP response is a clearly identified synthetic fixture, not live service.
 * --baseline expects the confirmed slot-reclamation defect in bb2d185.
 */
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {Chess,DEFAULT_POSITION} from 'chess.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createPremiumGameReviewer,PREMIUM_REVIEW_LIMITS} from '../src/premium-game-review.mjs';
import {createPublicHistoryServer,createPublicHistoryJobClient} from '../src/consumer-public-history.mjs';
import {resolvePublicGame} from '../src/public-game-resolver.mjs';
import {parsePgn} from '../src/history.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
assert.ok(enginePath?.startsWith('/'),'Supply the verified native Stockfish binary');
const secret='isolated independent premium QA fixture key';
const baseline=process.argv.includes('--baseline');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const pgn='[White "QA_PRIVATE_HEADER"]\n[Black "QA_OPPONENT_HEADER"]\n[TimeControl "300+2"]\n[Result "1-0"]\n\n1. e4 {[%clk 0:04:56] QA_PRIVATE_COMMENT} e5 {[%clk 0:04:55]} 2. Bc4 {[%clk 0:04:42]} Nc6 3. Qh5 {[%clk 0:04:30]} Nf6 {[%clk 0:04:22]} 4. Qxf7# 1-0';
const fool='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const parsed=parsePgn(pgn).games[0];assert.equal(parsed.plies.length,7);
const position=parsed.plies[5].before;
const uci=m=>m.from+m.to+(m.promotion??'');
function corrupt(s){const d=Buffer.from(s,'base64url');d[Math.floor(d.length/2)]^=1;return d.toString('base64url')}
function data(r){assert.ok(!r.isError,JSON.stringify(r));assert.ok(r.structuredContent);return r.structuredContent}
function unavailable(r){return r.isError||r.structuredContent?.kind==='premium-review-unavailable'||r.structuredContent?.status==='unavailable'}
async function open(extra={}){
  const server=createConsumerHttp({enginePath,reviewNodes:6000,requestsPerMinute:180,extension:createOvernightConsumerExtension({learningSecret:secret}),...extra});
  await new Promise((r,e)=>{server.once('error',e);server.listen(0,'127.0.0.1',r)});
  const c=new Client({name:'cold-product-qa',version:'1'});await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  const ask=(name,args)=>c.callTool({name,arguments:args});
  const close=async()=>{await c.close();await new Promise(r=>{server.close(r);server.closeAllConnections()})};
  return {c,ask,close};
}
async function until(get,predicate,ms=30000){
  const expiry=Date.now()+ms;let last;
  while(Date.now()<expiry){last=await get();if(predicate(last))return last;if(['failed','unavailable','cancelled'].includes(last.status))throw Error(JSON.stringify(last));await pause(750)}
  throw Error('Timed out: '+JSON.stringify(last));
}
const stats=(v)=>Number.isFinite(v)?Math.round(v*100)/100:null;
function validateActualMove(row,item){
  assert.equal(row.uci,item.uci);assert.equal(row.san,item.san);
  assert.equal(row.position.fen,item.before);assert.equal(row.positionAfterFen,item.after);
  const b=new Chess(item.before);assert.equal(row.quality.legalMoveCount,b.moves().length);
  for(const l of [row.best,row.played,...(row.scoringEvidence?[row.scoringEvidence.best,row.scoringEvidence.played]:[])]){
    const branch=new Chess(item.before);
    for(const m of l.pv){const played=branch.move({from:m.slice(0,2),to:m.slice(2,4),promotion:m[4]});assert.equal(uci(played),m)}
    assert.equal(l.pv[0],l.uci);
  }
  const q=row.quality;
  if(q.accuracyEligible){
    if(q.status==='same-returned-choice-no-exact-wdl'){
      assert.equal(q.expectedScoreLoss,0);assert.equal(row.best.uci,item.uci);assert.equal(row.played.uci,item.uci);
    }else{
      const a=row.scoringEvidence?.best??row.best,b=row.scoringEvidence?.played??row.played;
      assert.equal(a.score.bound,'exact');assert.equal(b.score.bound,'exact');
      const expected=l=>{const w=l.wdl;assert.equal(w.perspective,row.side);assert.equal(w.win+w.draw+w.loss,1000);return (2*w.win+w.draw)/2000};
      const loss=expected(a)-expected(b);assert.ok(Math.abs(loss-q.expectedScoreLoss)<1e-8);assert.equal(q.moveAccuracy,stats(100*(1-loss)));
    }
  }else assert.ok(q.category==='forced'||q.category==='unclassified');
}
const results=[];
let prior;
{
 const {c,ask,close}=await open();
 try{
   const catalog=(await c.listTools()).tools;
   for(const name of ['start_chess_game_review','get_chess_game_review_status','get_chess_game_review_move','review_chess_game_page','export_reviewed_chess_game']) {
     const t=catalog.find(x=>x.name===name);assert.ok(t);assert.equal(t._meta?.ui,undefined);assert.equal(t._meta?.['openai/outputTemplate'],undefined);
   }
   assert.ok(catalog.find(t=>t.name==='practice_reviewed_chess_mistake')._meta.ui.resourceUri);
   const start=data(await ask('start_chess_game_review',{pgn,permitted:true,pageSize:3,verifySpecialMoves:false}));
   const token=start.reviewJobToken;const get=async()=>data(await ask('get_chess_game_review_status',{reviewJobToken:token}));
   prior=await until(get,s=>s.reviewCoverage.reviewedPlies>0&&s.status!=='complete');
   const stopped=data(await ask('control_chess_game_review',{reviewJobToken:token,action:'pause'}));
   assert.equal(stopped.status,'paused');assert.ok(stopped.continuation);const committed=stopped.reviewCoverage.reviewedPlies;
   await pause(3500);const frozen=await get();assert.equal(frozen.status,'paused');assert.equal(frozen.reviewCoverage.reviewedPlies,committed);assert.equal(frozen.continuation,stopped.continuation);
   assert.ok(!(data(await ask('get_chess_game_review_move',{reviewJobToken:token,ply:7}))).available);
   const resumed=data(await ask('control_chess_game_review',{reviewJobToken:token,action:'resume'}));assert.ok(['queued','running','waiting-engine'].includes(resumed.status));
   const complete=await until(get,s=>s.status==='complete');
   assert.equal(complete.reviewCoverage.reviewedPlies,7);assert.ok(complete.reviewCoverage.complete);assert.equal(complete.retainedMoveDetails,7);
   assert.doesNotMatch(JSON.stringify(complete),/QA_PRIVATE_HEADER|QA_OPPONENT_HEADER|QA_PRIVATE_COMMENT/);
   const rows=[];
   for(let i=1;i<=7;i++){const d=data(await ask('get_chess_game_review_move',{reviewJobToken:token,ply:i}));assert.ok(d.available);validateActualMove(d.move,parsed.plies[i-1]);rows.push(d.move)}
   for(const side of ['white','black']){
     const rr=rows.filter(r=>r.side===side),eligible=rr.filter(r=>r.quality.accuracyEligible);
     const quality=complete.review.quality.sides[side];
     assert.equal(quality.analyzedPlies,rr.length);assert.equal(quality.eligibleScoredPlies,eligible.length);
     const rms=eligible.length?stats(100*(1-Math.sqrt(eligible.reduce((s,r)=>s+r.quality.expectedScoreLoss**2,0)/eligible.length))):null;
     assert.equal(quality.accuracyRms,rms);assert.equal(quality.gameRating.estimate,null);
   }
   const exportResult=data(await ask('export_reviewed_chess_game',{continuation:complete.continuation,atPly:5,permitted:true}));
   const roundTrip=parsePgn(exportResult.pgn).games[0];
   assert.deepEqual(roundTrip.plies,parsed.plies);assert.equal(roundTrip.result,parsed.result);
   assert.equal(exportResult.annotatedPlies,7);assert.equal(exportResult.selectedPosition.fen,position);
   assert.equal(exportResult.selectedPosition.lichessUrl,'https://lichess.org/analysis/standard/'+position.replaceAll(' ','_'));assert.match(exportResult.lichess.note,/Nothing has been uploaded/);
   assert.doesNotMatch(exportResult.pgn,/QA_PRIVATE_HEADER|QA_OPPONENT_HEADER|QA_PRIVATE_COMMENT/);
   const broken=corrupt(complete.continuation);
   assert.ok(unavailable(await ask('review_chess_game_page',{continuation:broken,permitted:true})));
   assert.ok(unavailable(await ask('export_reviewed_chess_game',{continuation:broken,permitted:true})));
   assert.ok(unavailable(await ask('practice_reviewed_chess_mistake',{continuation:broken,ply:6,permitted:true})));
   // Practice black's 3...Nf6? independently enumerate a defense. No grade is
   // allowed to use previously seen exercise as fresh independent evidence.
   assert.equal(rows[5].tactical.kind,'played-move-allows-immediate-mate');
   let exercise=data(await ask('practice_reviewed_chess_mistake',{continuation:complete.continuation,ply:6,permitted:true}));
   assert.ok(exercise.personalPractice.familiar);assert.match(exercise.goal,/opponent has no immediate checkmate/);
   assert.doesNotMatch(JSON.stringify({...exercise,session:'[sealed]'}),/solutions|answerKey|QA_PRIVATE/);
   const failed=data(await ask('advance_learning',{session:exercise.session,action:'move',move:'g8f6'}));assert.equal(failed.feedback.correct,false);
   const b=new Chess(position),safe=b.moves({verbose:true}).map(uci).find(m=>{
     const x=new Chess(position);x.move({from:m.slice(0,2),to:m.slice(2,4),promotion:m[4]});return !x.moves().some(s=>s.endsWith('#'))
   });
   assert.ok(safe&&safe!=='g8f6');exercise=data(await ask('advance_learning',{session:failed.session,action:'move',move:safe}));
   assert.equal(exercise.feedback.correct,true);assert.equal(exercise.evidence.independentFirstAttempts,0);assert.equal(exercise.evidence.assessmentFirstAttempts,0);
   assert.equal(exercise.evidence.familiarCompletions,1);
   const cancel=data(await ask('control_chess_game_review',{reviewJobToken:token,action:'cancel'}));
   assert.equal(cancel.status,'cancelled');assert.ok(!cancel.continuation);assert.equal(cancel.retainedMoveDetails??0,0);
   assert.ok(!data(await ask('get_chess_game_review_move',{reviewJobToken:token,ply:6})).available);
   results.push({test:'actual background/review/practice/export',pausedAt:committed,total:7,accuracy:{white:complete.review.quality.sides.white.accuracyRms,black:complete.review.quality.sides.black.accuracyRms},familiar:exercise.evidence.familiarCompletions,independentGraded:exercise.evidence.independentFirstAttempts,defense:safe,engine:complete.review.engine});
 }finally{await close()}
}
{
 const {ask,close}=await open();
 try{
  const r=data(await ask('start_chess_game_review',{continuation:prior.continuation,permitted:true,pageSize:4}));
  const complete=await until(async()=>data(await ask('get_chess_game_review_status',{reviewJobToken:r.reviewJobToken})),x=>x.status==='complete');
  assert.equal(complete.reviewCoverage.reviewedPlies,7);assert.ok(complete.reviewCoverage.complete);
  assert.equal(complete.review.gameFingerprint,prior.review.gameFingerprint);
  results.push({test:'restart from exact saved partial continuation',initial:prior.reviewCoverage.reviewedPlies,final:7,retainedNewDetails:complete.retainedMoveDetails});
 }finally{await close()}
}
{
 const {ask,close}=await open({reviewsPerMinute:2,now:()=>1000});
 try{
  const r=data(await ask('start_chess_game_review',{pgn:fool,permitted:true,pageSize:1,verifySpecialMoves:false}));
  const get=async()=>data(await ask('get_chess_game_review_status',{reviewJobToken:r.reviewJobToken}));
  const waiting=await until(get,s=>s.status==='waiting-engine'&&s.reviewCoverage.reviewedPlies===1,20000);assert.equal(waiting.reviewCoverage.reviewedPlies,1);
  const active=await ask('analyze_offline_position',{fen:DEFAULT_POSITION,permitted:true});
  assert.ok(!active.isError,JSON.stringify(active));const denied=await ask('analyze_offline_position',{fen:DEFAULT_POSITION,permitted:true});
  assert.ok(denied.isError);assert.match(denied.content[0].text,/limit/);
  assert.equal((await get()).reviewCoverage.reviewedPlies,1);
  await ask('control_chess_game_review',{reviewJobToken:r.reviewJobToken,action:'cancel'});
  results.push({test:'shared foreground quota reservation',backgroundPages:1,foregroundAllowed:true,secondForegroundRateLimited:true,budget:2});
 }finally{await close()}
}
{
 const {ask,close}=await open();
 try{
   for(let i=0;i<3;i++){
     const r=data(await ask('start_chess_game_review',{pgn:fool,permitted:true,pageSize:1,verifySpecialMoves:false}));assert.ok(r.reviewJobToken);
     const stopped=data(await ask('control_chess_game_review',{reviewJobToken:r.reviewJobToken,action:'cancel'}));
     assert.equal(stopped.status,'cancelled');assert.equal(stopped.retainedMoveDetails??0,0);assert.ok(!stopped.continuation);
   }
   const fourth=data(await ask('start_chess_game_review',{pgn:fool,permitted:true,pageSize:1,verifySpecialMoves:false}));
   if(baseline){assert.equal(fourth.status,'unavailable');assert.match(fourth.summary,/queue is full/)}
   else {assert.ok(fourth.reviewJobToken,JSON.stringify(fourth));await ask('control_chess_game_review',{reviewJobToken:fourth.reviewJobToken,action:'cancel'})}
   results.push({test:'cancelled slot reclamation',fourth:fourth.status,baselineKnownBug:baseline});
 }finally{await close()}
}
{
 const tmp=mkdtempSync(join(tmpdir(),'oc-premium-fixture-')),sock=join(tmp,'history.sock');
 let providerCalls=0;
 const resolveFixture=(args,{signal})=>resolvePublicGame(args,{signal,fetchImpl:async(url,options)=>{
   assert.ok(url.startsWith('https://lichess.org/'));assert.equal(options.credentials,'omit');providerCalls++;
   return Response.json({id:'abcdefgh',variant:'standard',rated:true,createdAt:Date.UTC(2025,1,1),lastMoveAt:Date.UTC(2025,1,1,0,2),status:'mate',winner:'black',speed:'blitz',players:{white:{user:{id:'fixtureqa'}},black:{user:{id:'fixtureopp'}}},pgn:'[White "FixtureQA"]\n[Black "FixtureOpp"]\n[Result "0-1"]\n\n1. f3 {QA_PRIVATE_PROVIDER_COMMENT} e5 2. g4 Qh4# 0-1'});
 }});
 const provider=createPublicHistoryServer({fetchCareerHistory:async()=>assert.fail('Unexpected career request'),buildCareerReport:()=>assert.fail('Unexpected career report'),resolvePublicGame:resolveFixture});
 let socketConnected=false,publicHistoryJobs;
 try{
   await new Promise((r,e)=>{provider.once('error',e);provider.listen(sock,r)});
   socketConnected=true;
   publicHistoryJobs=createPublicHistoryJobClient({socketPath:sock,allowGame:true});
 }catch(e){
   if(!['EPERM','EACCES'].includes(e.code))throw e;
   // Exact private transport is blocked by environment. Keep actual MCP and
   // real resolver (only HTTP fixture), but explicitly use a job adapter fixture.
   console.log('Unix socket listener blocked by environment '+e.code+'; using explicit fixture job adapter, not claiming actual socket evidence.');
   const token='a'.repeat(43);let game=null, status='unavailable';
   const unused=()=>assert.fail('Unexpected career action');
   const valid=args=>assert.equal(args.jobToken,token);
   publicHistoryJobs={start:unused,status:unused,cancel:unused,
     gameStart:async(args,ctx)=>{game=await resolveFixture(args,ctx);status='complete';return {kind:'public-game-job',jobToken:token,status:'running',summary:'fixture job starts'}},
     gameStatus:args=>{valid(args);return {kind:'public-game-job',jobToken:token,status,game:game?{totalPlies:game.totalPlies,result:game.result}:undefined,summary:'fixture status'}},
     gameEvidence:args=>{valid(args);if(status!=='complete')throw Error('unavailable');return game},
     gameCancel:args=>{valid(args);game=null;status='cancelled';return {kind:'public-game-job',status,summary:'fixture cancelled'}}
   };
 }
 const {ask,close}=await open({extension:createOvernightConsumerExtension({learningSecret:secret,publicHistoryJobs})});
 try{
   const lookup=data(await ask('find_completed_chess_game',{platform:'lichess',game:'abcdefgh',permitted:true}));
   const found=await until(async()=>data(await ask('get_completed_chess_game_status',{jobToken:lookup.jobToken})),s=>s.status==='complete');
   assert.equal(found.game.totalPlies,4);assert.doesNotMatch(JSON.stringify(found),/QA_PRIVATE_PROVIDER_COMMENT|"pgn"/i);
   const review=data(await ask('review_chess_game_page',{jobToken:lookup.jobToken,permitted:true,pageSize:4,verifySpecialMoves:false}));
   assert.equal(review.reviewCoverage.reviewedPlies,4);assert.ok(review.complete);assert.equal(review.moveEvidence[2].tactical.kind,'played-move-allows-immediate-mate');
   assert.doesNotMatch(JSON.stringify(review),/QA_PRIVATE_PROVIDER_COMMENT|FixtureQA|FixtureOpp/);
   const cancelled=data(await ask('cancel_completed_chess_game_lookup',{jobToken:lookup.jobToken}));
   assert.equal(cancelled.status,'cancelled');
   assert.ok(unavailable(await ask('export_reviewed_chess_game',{jobToken:lookup.jobToken,permitted:true})));
   assert.equal(providerCalls,1);results.push({test:'public game locator -> premium review',transport:socketConnected?'actual private socket':'fixture job adapter (EPERM on Unix socket bind)',provider:'explicit synthetic Lichess HTTP fixture',providerCalls,reviewed:4,engine:review.engine});
 }finally{await close();if(socketConnected)await new Promise(r=>{provider.close(r);provider.closeAllConnections()});else provider.close();rmSync(tmp,{recursive:true,force:true})}
}
{
 let clock=0;
 const r=createPremiumGameReviewer({secret,now:()=>clock});
 const fen='7k/8/5QK1/8/8/8/8/8 b - - 0 1';
 const game='[SetUp "1"]\n[FEN "'+fen+'"]\n[Result "1/2-1/2"]\n\n1... Kg8 1/2-1/2';
 const reviewed=await r.reviewPage({pgn:game,permitted:true,pageSize:1,verifySpecialMoves:false},{enginePath,nodes:6000,timeoutMs:10000});
 assert.equal(new Chess(fen).moves().length,1);assert.equal(reviewed.moveEvidence[0].quality.category,'forced');
 assert.equal(reviewed.quality.sides.black.accuracyRms,null);assert.equal(reviewed.quality.sides.white.totalPlies,0);
 assert.throws(()=>createPremiumGameReviewer({secret:'different independent QA key'}).exportGame({continuation:reviewed.continuation,permitted:true}),{code:'invalid_review_continuation'});
 clock=PREMIUM_REVIEW_LIMITS.tokenTtlMs;assert.throws(()=>r.exportGame({continuation:reviewed.continuation,permitted:true}),{code:'invalid_review_continuation'});
 results.push({test:'actual forced move excluded from accuracy; exact token expiry and wrong key',blackForced:1,blackAccuracy:null,whitePlies:0});
}
console.log(JSON.stringify(results,null,2));
