// Private operator stage only: one documented public game, no account auth,
// ordinary review then explicit same-game photo enrichment, with no re-review.
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const url=new URL(process.env.OPENCHESS_STAGE_URL||'http://127.0.0.1:18787/mcp');
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.protocol,'http:');assert.equal(url.pathname,'/mcp');
const c=new Client({name:'Private public-game presentation acceptance',version:'1'});
const tokens=[],wait=ms=>new Promise(r=>setTimeout(r,ms));
const lookup={platform:'chess.com',game:'https://www.chess.com/game/daily/28103371',username:'erik',yearMonth:'2009-10',permitted:true};
const ask=async(name,args)=>{const r=await c.callTool({name,arguments:args});assert.ok(!r.isError,r.content?.[0]?.text);return r.structuredContent;};
async function find(includeAvatars){
 const start=performance.now(),q=await ask('find_completed_chess_game',{...lookup,includeAvatars});
 tokens.push(q.jobToken);let found;
 for(let i=0;i<24;i++){await wait(3000);found=await ask('get_completed_chess_game_status',{jobToken:q.jobToken});if(!['queued','running'].includes(found.status))break;}
 assert.equal(found.status,'complete',found.summary);assert.equal(found.game.totalPlies,178);assert.doesNotMatch(JSON.stringify(found),/data:image\//);
 return {token:q.jobToken,elapsedMs:Math.round(performance.now()-start)};
}
try{
 await c.connect(new StreamableHTTPClientTransport(url));
 const lookupStarted=Date.now(),regular=await find(false);
 const reviewed=await ask('review_chess_game_page',{jobToken:regular.token,pageSize:4,verifySpecialMoves:false,permitted:true});
 assert.ok(reviewed.reviewCoverage.reviewedPlies>=1&&reviewed.reviewCoverage.reviewedPlies<=4);
 assert.doesNotMatch(JSON.stringify({...reviewed,continuation:null,visualReceipt:null}),/jsssuperstar|erik|data:image\//i);
 const idx=reviewed.visualOptions.find(x=>x.type==='move-quality').index;
 const initial=(await ask('show_chess_visual',{receipt:reviewed.visualReceipt,index:idx})).visual.data.match;
 assert.equal(initial.white.name.toLowerCase(),'jsssuperstar');assert.equal(initial.black.name.toLowerCase(),'erik');
 assert.equal(initial.white.rating,1306);assert.equal(initial.black.rating,2061);
 assert.equal(initial.white.ratingBasis,'post-game');assert.equal(initial.black.ratingBasis,'post-game');
 assert.equal(initial.result,'0-1');assert.ok(initial.timeControl);
 assert.equal(initial.white.avatar,undefined);assert.equal(initial.black.avatar,undefined);
 // Respect the same 30-second provider admission interval as the public service.
 await wait(Math.max(0,31_000-(Date.now()-lookupStarted)));
 const photo=await find(true);
 const personalized=(await ask('show_chess_visual',{receipt:reviewed.visualReceipt,index:idx,publicGameToken:photo.token})).visual.data.match;
 // An unavailable or unsuitable photo is an honest supported outcome; for
 // this documented sample the current public black photo was independently
 // observed, so record whether native resource limits permit it here.
 const avatar=personalized.black.avatar;
 const bytes=avatar?Buffer.from(avatar.split(',')[1],'base64'):null;
 if(bytes){assert.match(avatar,/^data:image\/jpeg;base64,/);assert.ok(bytes.length<=2048);assert.equal(bytes[0],255);assert.equal(bytes[1],216);}
 const hidden=(await ask('show_chess_visual',{receipt:reviewed.visualReceipt,index:idx,publicGameToken:photo.token,showName:false})).visual.data.match;
 assert.equal(hidden.white.name,undefined);assert.equal(hidden.black.name,undefined);assert.equal(hidden.black.avatar,undefined);
 const shareIdx=reviewed.visualOptions.find(x=>x.title==='Black game performance')?.index;
 if(Number.isSafeInteger(shareIdx)){
  const share=(await ask('show_chess_visual',{receipt:reviewed.visualReceipt,index:shareIdx,publicGameToken:photo.token})).visual.data;
  assert.equal(share.player.anonymous,true);
  const shown=(await ask('show_chess_visual',{receipt:reviewed.visualReceipt,index:shareIdx,publicGameToken:photo.token,showName:true})).visual.data;
  assert.equal(shown.player.name.toLowerCase(),'erik');assert.equal(shown.player.anonymous,false);
 }
 console.log(JSON.stringify({source:'Chess.com documented single public example; profile photos explicit only',regularLookupMs:regular.elapsedMs,photoLookupMs:photo.elapsedMs,
   reviewedPlies:reviewed.reviewCoverage.reviewedPlies,totalPlies:reviewed.reviewCoverage.totalPlies,engine:reviewed.engine,
   sourceReported:{whiteName:initial.white.name,blackName:initial.black.name,whiteRating:initial.white.rating,blackRating:initial.black.rating,ratingBasis:initial.black.ratingBasis,result:initial.result,timeControl:initial.timeControl},
   optionalAvatar:{whiteAvailable:Boolean(personalized.white.avatar),blackAvailable:Boolean(avatar),blackBytes:bytes?.length??null},
   anonymousNamesAndPhotoHidden:true,additionalEngineSearch:false}));
}finally{
 for(const jobToken of tokens)try{await ask('cancel_completed_chess_game_lookup',{jobToken});}catch{}
 await c.close();
}
