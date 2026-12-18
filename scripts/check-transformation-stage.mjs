// Native private staging acceptance. Never targets production by default.
// The selected Lichess record is an already-public completed standard game.
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {Chess} from 'chess.js';
const url = new URL(process.env.OPENCHESS_STAGE_URL || 'http://127.0.0.1:18787/mcp');
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/mcp');assert.equal(url.protocol,'http:');
const c = new Client({name:'OpenChess private native stage acceptance',version:'1'});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const begin=performance.now();
const requireData=r=>{assert.ok(!r.isError,r.content?.[0]?.text);assert.ok(r.structuredContent);return r.structuredContent;};
let publicToken, reviewToken;
try {
 await c.connect(new StreamableHTTPClientTransport(url));
 const listing=(await c.listTools()).tools;
 for (const name of ['find_completed_chess_game','start_chess_game_review','get_chess_game_review_status','analyze_offline_position','get_player_skill_profile']) {
  const tool=listing.find(t=>t.name===name);assert.ok(tool,name);assert.equal(tool._meta?.ui?.resourceUri,undefined,name);
 }
 assert.ok(listing.find(t=>t.name==='show_chess_visual')._meta?.ui?.resourceUri);
 const ask=async(name,args)=>requireData(await c.callTool({name,arguments:args}));
 const found=await ask('find_completed_chess_game',{platform:'lichess',game:'EwHRkfas',permitted:true});
 publicToken=found.jobToken;assert.ok(publicToken);
 let remote;
 for(let i=0;i<16;i++){await wait(2500);remote=await ask('get_completed_chess_game_status',{jobToken:publicToken});if(!['queued','running'].includes(remote.status))break;}
 assert.equal(remote.status,'complete',remote.summary);assert.equal(remote.game.totalPlies,30);
 const started=await ask('start_chess_game_review',{jobToken:publicToken,pageSize:8,verifySpecialMoves:false,permitted:true});
 reviewToken=started.reviewJobToken;assert.ok(reviewToken);
 let last=0,status;
 const polls=[];
 for(let i=0;i<30;i++){
  await wait(5000);status=await ask('get_chess_game_review_status',{reviewJobToken:reviewToken});
  assert.ok(status.reviewCoverage.reviewedPlies>=last);
  last=status.reviewCoverage.reviewedPlies;polls.push({status:status.status,reviewed:last});
  if(['complete','failed','partial','unavailable'].includes(status.status))break;
 }
 assert.equal(status.status,'complete',JSON.stringify({status:status.status,coverage:status.reviewCoverage}));
 assert.equal(status.reviewCoverage.reviewedPlies,30);
 assert.equal(status.review.quality.sides.white.analyzedPlies,15);
 assert.equal(status.review.quality.sides.black.analyzedPlies,15);
 const detail=await ask('get_chess_game_review_move',{reviewJobToken:reviewToken,ply:16});
 assert.ok(detail.available);
 const exportResult=await ask('export_reviewed_chess_game',{continuation:status.continuation,atPly:16,permitted:true});
 const board=new Chess();board.loadPgn(exportResult.pgn);assert.equal(board.history().length,30);
 assert.equal(exportResult.annotatedPlies,30);assert.match(exportResult.selectedPosition.lichessUrl,/^https:\/\/lichess\.org\/analysis\//);
 const option=status.visualOptions.find(v=>v.type==='move-quality');assert.ok(option);
 const graphic=await ask('show_chess_visual',{receipt:status.visualReceipt,index:option.index});
 assert.equal(graphic.visual.type,'move-quality');
 console.log(JSON.stringify({tools:listing.length,stageTransport:'loopback real MCP, isolated Unix helper, actual documented provider, native engine',
  publicGame:{provider:'Lichess',plies:remote.game.totalPlies},review:{coverage:status.reviewCoverage,
  engine:status.review.engine,white:status.review.quality.sides.white.eligibleScoredPlies,
  black:status.review.quality.sides.black.eligibleScoredPlies,retainedDetails:status.retainedMoveDetails},
  visual:graphic.visual.type,legalExport:board.history().length,polls,elapsedMs:Math.round(performance.now()-begin)}));
}finally{
 if(reviewToken)try{await c.callTool({name:'control_chess_game_review',arguments:{reviewJobToken:reviewToken,action:'cancel'}});}catch{}
 if(publicToken)try{await c.callTool({name:'cancel_completed_chess_game_lookup',arguments:{jobToken:publicToken}});}catch{}
 await c.close();
}
