// Operator-run private native stage: actual documented Chess.com public sample
// and restart halfway through. It intentionally never logs a private token.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {Chess} from 'chess.js';
const url=new URL(process.env.OPENCHESS_STAGE_URL||'http://127.0.0.1:18787/mcp');
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/mcp');
assert.equal(url.protocol,'http:');
const phase=process.env.OPENCHESS_STAGE_PHASE;
assert.ok(['start','resume'].includes(phase));
const safeDir=process.env.OPENCHESS_STAGE_RUNTIME;
assert.ok(typeof safeDir==='string'&&/^\/run\/openchess-transform-[a-z0-9-]+$/.test(safeDir),'Specify isolated stage runtime directory.');
const receiptPath=safeDir+'/private-review-checkpoint.json';
const client=new Client({name:'OpenChess private long review restart acceptance',version:'1'});
const pause=ms=>new Promise(r=>setTimeout(r,ms));const started=performance.now();
let job,lookup;
const ask=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,r.content?.[0]?.text);return r.structuredContent;};
try{
 await client.connect(new StreamableHTTPClientTransport(url));
 let before=0;
 if(phase==='start'){
  let source=await ask('find_completed_chess_game',{platform:'chess.com',game:'https://www.chess.com/game/daily/28103371',username:'erik',yearMonth:'2009-10',permitted:true});
  lookup=source.jobToken;assert.ok(lookup);
  for(let i=0;i<20;i++){await pause(2500);source=await ask('get_completed_chess_game_status',{jobToken:lookup});if(!['queued','running'].includes(source.status))break;}
  assert.equal(source.status,'complete',source.summary);assert.equal(source.game.totalPlies,178);
  const q=await ask('start_chess_game_review',{jobToken:lookup,permitted:true,pageSize:8,verifySpecialMoves:false});
  job=q.reviewJobToken;
 }else{
  const saved=JSON.parse(readFileSync(receiptPath,'utf8'));
  assert.equal(saved.totalPlies,178);assert.ok(saved.reviewedPlies>=16&&saved.reviewedPlies<178);
  before=saved.reviewedPlies;
  const unavailable=await ask('get_chess_game_review_status',{reviewJobToken:saved.oldJobToken});
  assert.equal(unavailable.status,'unavailable','Prior in-memory job should not persist across process restart.');
  const q=await ask('start_chess_game_review',{continuation:saved.continuation,permitted:true,pageSize:8});
  job=q.reviewJobToken;assert.ok(job);assert.notEqual(job,saved.oldJobToken);
  assert.equal(q.reviewCoverage.reviewedPlies,before);
 }
 assert.ok(job);
 let status,last=before;const observations=[];
 for(let n=0;n<125;n++){
  await pause(5000);status=await ask('get_chess_game_review_status',{reviewJobToken:job});
  assert.ok(status.reviewCoverage.reviewedPlies>=last);last=status.reviewCoverage.reviewedPlies;
  if(observations.at(-1)?.reviewed!==last||observations.at(-1)?.status!==status.status)observations.push({status:status.status,reviewed:last});
  if(['failed','partial','unavailable'].includes(status.status))throw Error(status.summary);
  if(phase==='start'&&last>=16){
    const paused=await ask('control_chess_game_review',{reviewJobToken:job,action:'pause'});
    assert.equal(paused.status,'paused');assert.ok(paused.continuation);
    assert.ok(paused.reviewCoverage.reviewedPlies>=16&&paused.reviewCoverage.reviewedPlies<178);
    writeFileSync(receiptPath,JSON.stringify({continuation:paused.continuation,oldJobToken:job,totalPlies:178,reviewedPlies:paused.reviewCoverage.reviewedPlies}),{mode:0o600,flag:'wx'});
    console.log(JSON.stringify({phase,publicProvider:'Chess.com Published-Data API',total:178,checkpoint:paused.reviewCoverage.reviewedPlies,observations,elapsedMs:Math.round(performance.now()-started)}));
    break;
  }
  if(status.status==='complete')break;
 }
 if(phase==='resume'){
  assert.equal(status.status,'complete',status.summary);assert.equal(status.reviewCoverage.reviewedPlies,178);
  const white=status.review.quality.sides.white,black=status.review.quality.sides.black;
  assert.equal(white.analyzedPlies,89);assert.equal(black.analyzedPlies,89);
  const exported=await ask('export_reviewed_chess_game',{continuation:status.continuation,atPly:160,permitted:true});
  const board=new Chess();board.loadPgn(exported.pgn);assert.equal(board.history().length,178);assert.equal(exported.annotatedPlies,178);
  const move=await ask('get_chess_game_review_move',{reviewJobToken:job,ply:160});assert.ok(move.available);
  console.log(JSON.stringify({phase,resumedFrom:before,total:178,whiteChoices:white.eligibleScoredPlies,blackChoices:black.eligibleScoredPlies,
   legalExport:board.history().length,observations,elapsedMs:Math.round(performance.now()-started)}));
  unlinkSync(receiptPath);
 }else assert.ok(last>=16,'first phase did not produce durable checkpoint');
}finally{
 if(lookup)try{await ask('cancel_completed_chess_game_lookup',{jobToken:lookup});}catch{}
 if(phase==='resume'&&job)try{await ask('control_chess_game_review',{reviewJobToken:job,action:'cancel'});}catch{}
 await client.close();
}
