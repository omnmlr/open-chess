// Independent release QA. Actual SDK Streamable HTTP MCP, native engine, and
// where indicated an isolated helper route with a controlled provider result.
// Never use these synthetic accounts/photos as live provider evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {resolvePublicGame} from '../src/public-game-resolver.mjs';
import jpeg from 'jpeg-js';
import {createVisualEvidence} from '../src/consumer-visual-evidence.mjs';
const native=process.env.OPENCHESS_TEST_STOCKFISH;
const secret='independent synthetic presentation QA secret; no production key';
const pgn='[White "PRIVATE_DISPLAY_CANARY"]\n[Black "OTHER_DISPLAY_CANARY"]\n[WhiteElo "1527"]\n[BlackElo "1631"]\n[TimeControl "300+2"]\n[Event "UNTRUSTED_EVENT_CANARY"]\n[Result "0-1"]\n\n1. f3 {UNTRUSTED_COMMENT_CANARY} e5 2. g4 Qh4# 0-1';
const nameCheck=/PRIVATE_DISPLAY_CANARY|OTHER_DISPLAY_CANARY|UNTRUSTED_EVENT_CANARY|UNTRUSTED_COMMENT_CANARY/;
const noLeak=(r,regex=nameCheck)=>assert.doesNotMatch(JSON.stringify(r),regex);
const get=r=>{assert.ok(!r.isError,JSON.stringify(r));assert.ok(r.structuredContent,JSON.stringify(r));return r.structuredContent;};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const tamper=s=>s.slice(0,20)+(s[20]==='a'?'b':'a')+s.slice(21);
async function mcp(t,jobs){
 const server=createConsumerHttp({enginePath:native,reviewNodes:6000,reviewsPerMinute:20,requestsPerMinute:180,extension:createOvernightConsumerExtension({learningSecret:secret,publicHistoryJobs:jobs})});
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
 const client=new Client({name:'independent-presentation-qa',version:'1'});
 await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.address().port}/mcp`)));
 let closed=false;const close=async()=>{if(closed)return;closed=true;await client.close();await new Promise(r=>{server.close(r);server.closeAllConnections();});};
 t.after(close);return {close,ask:(name,arguments_)=>client.callTool({name,arguments:arguments_}),client};
}
async function waitJob(ask,reviewJobToken,condition){
 for(let i=0;i<24;i++){
   const r=await ask('get_chess_game_review_status',{reviewJobToken});const s=get(r);
   if(condition(s)||['failed','cancelled','unavailable'].includes(s.status))return r;
   await delay(500);
 }
 assert.fail('background job did not reach the expected checkpoint');
}
const opts=(r,type,title)=>r.visualOptions.find(o=>o.type===type&&(!title||o.title===title)).index;
const show=async(ask,r,type,options={})=>{const {title,...args}=options;return get(await ask('show_chess_visual',{receipt:r.visualReceipt,index:opts(r,type,title),...args})).visual.data;};

test('private completed game identities survive background checkpoint and restart without plaintext disclosure', {skip:!native}, async t=>{
 const a=await mcp(t);const tools=(await a.client.listTools()).tools;
 for(const n of ['start_chess_game_review','get_chess_game_review_status','review_chess_game_page','export_reviewed_chess_game'])assert.equal(tools.find(x=>x.name===n)._meta?.ui?.resourceUri,undefined);
 const initial=await a.ask('start_chess_game_review',{pgn,pageSize:2,permitted:true});noLeak(initial);
 const job=get(initial).reviewJobToken;const first=await waitJob(a.ask,job,s=>s.reviewCoverage.reviewedPlies>=2);noLeak(first);
 const firstData=get(first);assert.equal(firstData.reviewCoverage.reviewedPlies,2);assert.match(firstData.continuation,/^[\w-]+$/);assert.ok(first.content.some(x=>x.text.endsWith(firstData.continuation)));
 assert.ok(first.content.some(x=>x.text.includes(firstData.visualReceipt)));
 const paused=await a.ask('control_chess_game_review',{reviewJobToken:job,action:'pause'});noLeak(paused);assert.equal(get(paused).status,'paused');
 await a.close();
 const b=await mcp(t);assert.equal(get(await b.ask('get_chess_game_review_status',{reviewJobToken:job})).status,'unavailable');
 // An operator-stable key makes the exact preserved partial token and its
 // current visual receipt usable after the actual server has been stopped.
 const prv=await show(b.ask,firstData,'move-quality');assert.equal(prv.match.white.name,'PRIVATE_DISPLAY_CANARY');assert.equal(prv.match.black.name,'OTHER_DISPLAY_CANARY');assert.equal(prv.match.white.ratingBasis,'pgn-header');assert.equal(prv.match.black.rating,1631);assert.equal(prv.match.result,'0-1');assert.match(prv.match.timeControl,/5 min \+ 2 sec/);
 const second=await b.ask('review_chess_game_page',{continuation:firstData.continuation,pageSize:2,permitted:true});noLeak(second);const d=get(second);assert.equal(d.complete,true);assert.equal(d.reviewCoverage.reviewedPlies,4);
 const anon=await show(b.ask,d,'move-quality',{showName:false});assert.equal(anon.match.anonymous,true);assert.equal(anon.match.white.name,undefined);assert.equal(anon.match.black.avatar,undefined);
 const card=await show(b.ask,d,'share-card',{title:'White game performance'});assert.equal(card.player.name,undefined);assert.equal(card.player.anonymous,true);
 const named=await show(b.ask,d,'share-card',{title:'White game performance',showName:true,layout:'portrait'});assert.equal(named.player.name,'PRIVATE_DISPLAY_CANARY');assert.equal(named.player.anonymous,false);assert.equal(named.player.rating,1527);assert.equal(named.layout,'portrait');
 const exported=await b.ask('export_reviewed_chess_game',{continuation:d.continuation,permitted:true});noLeak(exported);assert.equal(get(exported).annotatedPlies,4);
 const tampered=await b.ask('show_chess_visual',{receipt:tamper(d.visualReceipt),index:0,showName:true});assert.ok(tampered.isError);noLeak(tampered);
 const badContinuation=await b.ask('review_chess_game_page',{continuation:tamper(d.continuation),permitted:true});assert.equal(get(badContinuation).code,'invalid_review_continuation');assert.equal(badContinuation.structuredContent.continuation,undefined);noLeak(badContinuation);
 const injected=await b.ask('show_chess_visual',{receipt:d.visualReceipt,index:0,enrichedPresentation:{white:{name:'INJECTED_CANARY'}}});assert.ok(injected.isError);noLeak(injected,/INJECTED_CANARY/);
});

test('untrusted PGN long/control/HTML labels and out-of-range ratings never become display identity',{skip:!native},async t=>{
 const c=await mcp(t);const samples=[['x'.repeat(65),'10001'],['CONTROL\u202E_CANARY','-1'],['<img src=evil>','123x'],['Échecs Player','1212']];
 for(const [name,rating] of samples){
  const text=`[White "${name}"]\n[Black "Safe Player"]\n[WhiteElo "${rating}"]\n[BlackElo "1431"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1`;
  const r=await c.ask('review_chess_game_page',{pgn:text,pageSize:4,permitted:true});const d=get(r);assert.ok(!JSON.stringify(r).includes(name));
  const v=await show(c.ask,d,'move-quality');assert.equal(v.match.black.name,'Safe Player');assert.equal(v.match.black.ratingBasis,'pgn-header');
  if(name==='Échecs Player'){assert.equal(v.match.white.name,name);assert.equal(v.match.white.rating,1212);}
  else {assert.equal(v.match.white.name,undefined);assert.equal(v.match.white.rating,undefined);}
 }
});

// 8x8 JPEG created locally from a solid RGB color. No person is depicted;
// its provider status, provenance and pairing are synthetic controlled data.
const jpg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAsICAoIBwsKCQoNDAsNERwSEQ8PESIZGhQcKSQrKigkJyctMkA3LTA9MCcnOEw5PUNFSElIKzZPVU5GVEBHSEX/2wBDAQwNDREPESESEiFFLicuRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUX/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCcAUxN/9k=';
const pres={source:'public-provider',public:true,platform:'chess.com',sourceId:'live/1001',result:'0-1',white:{name:'PUBLIC_W_CANARY',rating:1251,ratingBasis:'post-game'},black:{name:'PUBLIC_B_CANARY',rating:1422,ratingBasis:'post-game'},timeControl:{label:'5 min + 2 sec',timeClass:'blitz',initialSeconds:300,incrementSeconds:2}};
const pubLeak=/PUBLIC_W_CANARY|PUBLIC_B_CANARY|PUBLIC_WRONG_CANARY|evil\.test|data:image\/jpeg/;

test('actual MCP and resolver with synthetic provider HTTP responses: opt-in only, no raw identity leak or wrong-game photos',{skip:!native},async t=>{
 let mono=100_000,lookupMode='initial';const calls=[];
 const names={white:pres.white.name,black:pres.black.name};
 const idFor=name=>({[pres.white.name.toLowerCase()]:100,[pres.black.name.toLowerCase()]:101,public_wrong_canary:102})[name];
 const imageURL=id=>`https://images.chesscomfiles.com/uploads/v1/user/${id}.seed.200x200o.synthetic.jpeg`;
 const profileCanary=/PRIVATE_PROFILE_NAME_CANARY|PRIVATE_PROFILE_LOCATION_CANARY|PRIVATE_ORIGINAL_METADATA_CANARY|UNTRUSTED_EVENT_CANARY|UNTRUSTED_COMMENT_CANARY|images\.chesscomfiles\.com|evil\.test/;
 // Insert a real JPEG comment carrying a synthetic metadata canary; the
 // production worker must discard it during re-encoding.
 const raw=Buffer.from(jpg,'base64'),comment=Buffer.from('PRIVATE_ORIGINAL_METADATA_CANARY'),marker=Buffer.alloc(4);marker[0]=255;marker[1]=254;marker.writeUInt16BE(comment.length+2,2);
 const image=Buffer.concat([raw.subarray(0,2),marker,comment,raw.subarray(2)]);
 const helper=createPublicHistoryServer({now:()=>mono,fetchCareerHistory:async()=>assert.fail('unexpected career request'),buildCareerReport:()=>assert.fail('unexpected career report'),
  resolvePublicGame:async(args,ctx)=>resolvePublicGame(args,{...ctx,fetchImpl:async(url,options)=>{
    calls.push({url,mode:lookupMode});assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.equal(options.method,'GET');
    if(url==='https://api.chess.com/pub/player/'+pres.white.name.toLowerCase()+'/games/2026/12'){
      const id=args.game,black=lookupMode==='fresh'?'PUBLIC_WRONG_CANARY':names.black,whiteRating=lookupMode==='fresh'?7777:1251;
      const providerPgn=pgn.replace('PRIVATE_DISPLAY_CANARY',names.white).replace('OTHER_DISPLAY_CANARY',black).replace('1527',String(whiteRating)).replace('1631','1422');
      return Response.json({games:[{url:'https://www.chess.com/game/'+id,rules:'chess',end_time:Date.UTC(2026,11,17)/1000,time_class:'blitz',time_control:'300+2',white:{username:names.white,rating:whiteRating,result:'checkmated'},black:{username:black,rating:1422,result:'win'},pgn:providerPgn}]});
    }
    const m=/^https:\/\/api\.chess\.com\/pub\/player\/([a-z0-9_-]+)$/.exec(url);
    if(m){const username=m[1],id=idFor(username);assert.ok(id);return Response.json({'@id':url,username,player_id:id,avatar:lookupMode==='unsafe'?'https://evil.test/avatar':imageURL(id),name:'PRIVATE_PROFILE_NAME_CANARY',location:'PRIVATE_PROFILE_LOCATION_CANARY'});}
    if([100,101,102].map(imageURL).includes(url))return new Response(image,{headers:{'content-type':'image/jpeg'}});
    assert.fail('Unexpected provider destination '+url);
  }})});
 // Managed environment disallows Unix-socket listeners (EPERM). The actual
 // helper HTTP handlers are exercised via a loopback adapter, not a deployed
 // Unix-socket client or real external provider.
 await new Promise((r,j)=>{helper.once('error',j);helper.listen(0,'127.0.0.1',r);});
 t.after(()=>new Promise(r=>{helper.close(r);helper.closeAllConnections();}));
 const call=async(path,args)=>{const res=await fetch(`http://127.0.0.1:${helper.address().port}/${path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});assert.ok(res.ok,`helper status ${res.status}`);return res.json();};
 const unused=()=>assert.fail('unexpected career call');
 const jobs={start:unused,status:unused,cancel:unused,gameStart:args=>call('game/start',args),gameStatus:args=>call('game/status',args),gameCancel:args=>call('game/cancel',args),gameEvidence:args=>call('game/evidence',args)};const c=await mcp(t,jobs);
 const query=(game,includeAvatars)=>({platform:'chess.com',game,username:names.white,yearMonth:'2026-12',permitted:true,...(includeAvatars?{includeAvatars:true}:{})});
 // Explicit public lookup status can identify the chosen public players;
 // no photos, raw PGN or profile-private fields belong in that status.
 async function lookup(game,mode,avatars=false){lookupMode=mode;mono+=31_000;const out=await c.ask('find_completed_chess_game',query(game,avatars));noLeak(out,profileCanary);const token=get(out).jobToken;
   for(let i=0;i<16;i++){const status=await c.ask('get_completed_chess_game_status',{jobToken:token});noLeak(status,profileCanary);noLeak(status,/data:image\/jpeg|PRIVATE_DISPLAY_CANARY|OTHER_DISPLAY_CANARY/);if(get(status).status==='complete')return token;await delay(250);}assert.fail('lookup not completed');}
 const token=await lookup('live/1001','initial');assert.equal(calls.length,1);
 const r=await c.ask('review_chess_game_page',{jobToken:token,pageSize:4,permitted:true});noLeak(r,pubLeak);noLeak(r,profileCanary);const d=get(r);assert.equal(d.complete,true);assert.equal(calls.length,1);
 const v=await show(c.ask,d,'move-quality');assert.equal(v.match.white.name,pres.white.name);assert.equal(v.match.black.name,pres.black.name);assert.equal(v.match.white.rating,1251);assert.equal(v.match.white.ratingBasis,'post-game');assert.equal(v.match.white.avatar,undefined);assert.equal(v.match.timeClass,'blitz');assert.equal(v.match.timeControl,'5+2');assert.equal(calls.length,1);
 const second=await lookup('live/1001','fresh',true);assert.equal(calls.length,6);
 // Two valid photos came from a controlled same-game opt-in lookup. Only
 // the name that still matches the original side can be enriched, and the
 // original rating/clock evidence never changes during photo refresh.
 const enriched=await show(c.ask,d,'move-quality',{publicGameToken:second});assert.match(enriched.match.white.avatar,/^data:image\/jpeg;base64,/);assert.equal(enriched.match.black.avatar,undefined);assert.equal(enriched.match.white.rating,1251);assert.equal(enriched.match.white.ratingBasis,'post-game');assert.equal(enriched.match.black.name,pres.black.name);
 const decoded=Buffer.from(enriched.match.white.avatar.split(',')[1],'base64');assert.ok(decoded.length<=2048);assert.equal(jpeg.decode(decoded).width,48);assert.equal(jpeg.decode(decoded).height,48);assert.ok(!decoded.includes(comment));assert.equal(calls.length,6);
 const anon=await show(c.ask,d,'move-quality',{publicGameToken:second,showName:false});assert.equal(anon.match.white.avatar,undefined);assert.equal(anon.match.white.name,undefined);assert.equal(anon.match.black.name,undefined);
 // The MCP network admission is two retrievals/minute; these additional
 // isolated negative fixture tokens are generated on the actual helper
 // route rather than claiming that a consumer bypasses its quota.
 async function helperLookup(game,mode,avatars){lookupMode=mode;mono+=31_000;const start=await jobs.gameStart(query(game,avatars));for(let i=0;i<45;i++){if((await jobs.gameStatus({jobToken:start.jobToken})).status==='complete')return start.jobToken;await delay(100);}assert.fail('fixture lookup not completed');}
 const other=await helperLookup('live/1002','otherGame',false);const wrong=await c.ask('show_chess_visual',{receipt:d.visualReceipt,index:opts(d,'move-quality'),publicGameToken:other});assert.ok(wrong.isError);noLeak(wrong,pubLeak);
 const uri=await helperLookup('live/1001','unsafe',true);const safe=await show(c.ask,d,'move-quality',{publicGameToken:uri});assert.equal(safe.match.white.avatar,undefined);assert.ok(!calls.some(x=>x.url.includes('evil.test')));
 const exp=await c.ask('export_reviewed_chess_game',{continuation:d.continuation,permitted:true});noLeak(exp,pubLeak);noLeak(exp,profileCanary);assert.equal(get(exp).annotatedPlies,4);assert.equal(calls.length,10);
});

test('visual receipt expiry rejects the private presentation capability after fifteen minutes',async()=>{
 let now=100;const service=createVisualEvidence({secret,now:()=>now});
 const {attachReviewPresentation}=await import('../src/review-presentation.mjs');
 const q={categories:{best:1},notAnalyzedPlies:0,eligibleScoredPlies:1,accuracyRms:100};
 const r=service.issue(attachReviewPresentation({kind:'premium-game-review-page',result:'0-1',reviewCoverage:{reviewedPlies:2,totalPlies:2,complete:true},quality:{sides:{white:q,black:q}}},pres));
 assert.equal(service.show({receipt:r.visualReceipt}).visual.data.match.white.name,pres.white.name);
 now+=900_001;assert.throws(()=>service.show({receipt:r.visualReceipt}),/Expired/);
});
