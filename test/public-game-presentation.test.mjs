import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {resolvePublicGame} from '../src/public-game-resolver.mjs';
import {avatarLocator,makePublicAvatarThumbnail,PUBLIC_AVATAR_LIMITS} from '../src/public-avatar.mjs';
import {parsePresentationTimeControl} from '../src/public-game-presentation.mjs';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {framePgn,parseFrame} from '../src/history.mjs';

const PGN='[White "Alice"]\n[Black "Bob"]\n[WhiteElo "1200"]\n[BlackElo "1400"]\n[TimeControl "300+2"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const lichess=(patch={})=>({id:'abcdefgh',variant:'standard',status:'mate',winner:'black',speed:'blitz',rated:true,
  players:{white:{user:{id:'alice',name:'Alice'},rating:1200},black:{user:{id:'bob',name:'BoB'},rating:1400}},clock:{initial:300,increment:2,totalTime:380},pgn:PGN,...patch});
const cc=(patch={})=>({url:'https://www.chess.com/game/live/123',rules:'chess',end_time:Date.UTC(2025,1,2)/1000,time_class:'blitz',time_control:'300+2',rated:true,
  white:{username:'Alice',rating:1200,result:'checkmated'},black:{username:'Bob',rating:1400,result:'win'},pgn:PGN,...patch});
const lReq={platform:'lichess',game:'abcdefgh',permitted:true};
const cReq={platform:'chess.com',game:'live/123',username:'alice',yearMonth:'2025-02',permitted:true};
const ccURL='https://api.chess.com/pub/player/alice/games/2025/02';
const profile=(u,id=41,patch={})=>({'@id':'https://api.chess.com/pub/player/'+u,username:u,player_id:id,
  avatar:`https://images.chesscomfiles.com/uploads/v1/user/${id}.5434c4ff.200x200o.5b102889d835.jpeg`,
  name:'PRIVATE_PERSON_NAME_CANARY',location:'PRIVATE_LOCATION_CANARY',...patch});
const offer=bytes=>new Response(bytes,{headers:{'content-type':'image/jpeg'}});
function image(width=200,height=200){
  const data=Buffer.alloc(width*height*4);
  for(let i=0;i<data.length;i+=4){data[i]=(i/4)%256;data[i+1]=Math.floor(i/width)%256;data[i+2]=128;data[i+3]=255;}
  return jpeg.encode({width,height,data},85).data;
}
function validateThumbnail(uri){
  assert.match(uri,/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/u);
  const bytes=Buffer.from(uri.split(',')[1],'base64');assert.ok(bytes.length<=PUBLIC_AVATAR_LIMITS.thumbnailBytes);
  const decoded=jpeg.decode(bytes,{tolerantDecoding:false,maxResolutionInMP:.003,maxMemoryUsageInMB:4});
  assert.equal(decoded.width,48);assert.equal(decoded.height,48);
  assert.ok(!bytes.includes(Buffer.from('PRIVATE_')));
  return bytes;
}

test('Lichess source display casing and pre-game ratings, configured clock, result; canonical PGN unchanged',async()=>{
  let calls=0;
  const r=await resolvePublicGame({...lReq,includeAvatars:true},{fetchImpl:async(url)=>{calls++;assert.match(url,/^https:\/\/lichess\.org\/game\/export\/abcdefgh\?/);return Response.json(lichess());}});
  assert.equal(calls,1);
  assert.deepEqual(r.presentation,{source:'public-provider',public:true,platform:'lichess',sourceId:'abcdefgh',white:{name:'Alice',rating:1200,ratingBasis:'pre-game'},black:{name:'BoB',rating:1400,ratingBasis:'pre-game'},result:'0-1',timeClass:'blitz',timeControl:{label:'5+2',initialSeconds:300,incrementSeconds:2}});
  assert.equal(parseFrame(framePgn(r.pgn)[0]).headers.White,'alice'); // retain prior sanitized PGN representation
  assert.equal(parseFrame(framePgn(r.pgn)[0]).headers.Black,'bob');
});
test('Chess.com documented post-game ratings are not relabeled pre-game; disagreement uses PGN provenance',async()=>{
  let calls=0;
  const r=await resolvePublicGame(cReq,{fetchImpl:async(url)=>{calls++;assert.equal(url,ccURL);return Response.json({games:[cc()]});}});
  assert.equal(calls,1);assert.equal(r.presentation.sourceId,'live/123');assert.equal(r.presentation.timeClass,'blitz');assert.equal(r.presentation.white.rating,1200);assert.equal(r.presentation.white.ratingBasis,'post-game');
  assert.equal(r.presentation.black.ratingBasis,'post-game');assert.equal(r.presentation.result,'0-1');
  const distinct=await resolvePublicGame(cReq,{fetchImpl:async()=>Response.json({games:[cc({white:{username:'Alice',rating:1240,result:'checkmated'},time_control:'600+0'})]})});
  assert.deepEqual(distinct.presentation.white,{name:'Alice',rating:1200,ratingBasis:'pgn-header'});assert.equal(distinct.presentation.timeControl,undefined);
});
test('Contradictory or swapped PGN identities cannot assign a different participant’s ratings, or trigger avatar lookup',async()=>{
  const malicious=PGN.replace('[White "Alice"]','[White "Charlie"]').replace('[Black "Bob"]','[Black "Diana"]').replace('1200','2999').replace('1400','501');
  const swapped=PGN.replace('[White "Alice"]','[White "Bob"]').replace('[Black "Bob"]','[Black "Alice"]');
  const oneSide=PGN.replace('[Black "Bob"]','[Black "OTHER_PRIVATE_CANARY"]');
  for(const pgn of [malicious,swapped,oneSide]){
    let calls=0;
    await assert.rejects(resolvePublicGame({...cReq,includeAvatars:true},{fetchImpl:async(url)=>{
      calls++;assert.equal(url,ccURL);return Response.json({games:[cc({pgn})]});
    }}),e=>e.code==='invalid_provider_data'&&!e.message.includes('PRIVATE_CANARY'));
    assert.equal(calls,1);
    await assert.rejects(resolvePublicGame(lReq,{fetchImpl:async()=>Response.json(lichess({pgn}))}),{code:'invalid_provider_data'});
  }
});
test('Matching PGN handles are normalized case-insensitively, while original provider display and rating provenance are preserved',async()=>{
  const pgn=PGN.replace('[White "Alice"]','[White " ALICE "]').replace('[Black "Bob"]','[Black "bOb"]');
  const l=await resolvePublicGame(lReq,{fetchImpl:async()=>Response.json(lichess({pgn}))});
  assert.deepEqual(l.presentation.white,{name:'Alice',rating:1200,ratingBasis:'pre-game'});
  assert.equal(parseFrame(framePgn(l.pgn)[0]).headers.WhiteElo,'1200');
  const c=await resolvePublicGame(cReq,{fetchImpl:async()=>Response.json({games:[cc({pgn,white:{username:'Alice',rating:1210,result:'checkmated'}})]})});
  assert.deepEqual(c.presentation.white,{name:'Alice',rating:1200,ratingBasis:'pgn-header'});
  assert.equal(c.presentation.black.name,'Bob');
});
test('Missing or unbound PGN identity strips its Elo from canonical PGN and preserves only independently known provider rating',async()=>{
  const pgn=PGN.replace('[White "Alice"]\n','').replace('[Black "Bob"]','[Black "?"]').replace('1200','2999').replace('1400','501');
  const c=await resolvePublicGame(cReq,{fetchImpl:async()=>Response.json({games:[cc({pgn,white:{username:'Alice',rating:1200,result:'checkmated'},black:{username:'Bob',result:'win'}})]})});
  assert.deepEqual(c.presentation.white,{name:'Alice',rating:1200,ratingBasis:'post-game'});
  assert.deepEqual(c.presentation.black,{name:'Bob'});
  const cHeaders=parseFrame(framePgn(c.pgn)[0]).headers;
  assert.equal(cHeaders.WhiteElo,undefined);assert.equal(cHeaders.BlackElo,undefined);
  const l=await resolvePublicGame(lReq,{fetchImpl:async()=>Response.json(lichess({pgn,players:{white:{user:{id:'alice',name:'Alice'},rating:1200},black:{aiLevel:2,rating:1400}}}))});
  assert.deepEqual(l.presentation.white,{name:'Alice',rating:1200,ratingBasis:'pre-game'});
  assert.deepEqual(l.presentation.black,{name:null});
  const lHeaders=parseFrame(framePgn(l.pgn)[0]).headers;
  assert.equal(lHeaders.WhiteElo,undefined);assert.equal(lHeaders.BlackElo,undefined);assert.equal(lHeaders.Black,'?');
  const nameOnly=await resolvePublicGame(lReq,{fetchImpl:async()=>Response.json(lichess({pgn:PGN.replace('[WhiteElo "1200"]\n',''),players:{white:{user:{id:'alice'}},black:{user:{id:'bob'},rating:1400}}}))});
  assert.deepEqual(nameOnly.presentation.white,{name:'alice'});
  await assert.rejects(resolvePublicGame(cReq,{fetchImpl:async()=>Response.json({games:[cc({black:{result:'win',rating:1400}})]})}),{code:'invalid_provider_data'});
});
test('A legacy stable Lichess user ID takes priority over conflicting display name for both PGN and presentation',async()=>{
  const players={white:{user:{name:'Charlie'},userId:'alice',rating:1200},black:{user:{id:'bob'},rating:1400}};
  const r=await resolvePublicGame(lReq,{fetchImpl:async()=>Response.json(lichess({players}))});
  assert.deepEqual(r.presentation.white,{name:'alice',rating:1200,ratingBasis:'pre-game'});
  assert.equal(parseFrame(framePgn(r.pgn)[0]).headers.White,'alice');
  await assert.rejects(resolvePublicGame(lReq,{fetchImpl:async()=>Response.json(lichess({players,pgn:PGN.replace('[White "Alice"]','[White "Charlie"]')}))}),{code:'invalid_provider_data'});
});
test('Missing Lichess identity, conflicting rating/clock and unknown control degrade without invented metadata',async()=>{
  const r=await resolvePublicGame(lReq,{fetchImpl:async()=>Response.json(lichess({players:{white:{user:{id:'alice',name:'InjectedName'},rating:1300},black:{aiLevel:2}},clock:{initial:60,increment:0},speed:'UNKNOWN_CANARY',perf:'UNKNOWN_CANARY'}))});
  assert.deepEqual(r.presentation.white,{name:'alice'});assert.deepEqual(r.presentation.black,{name:null});assert.equal(r.presentation.timeControl,undefined);assert.equal(r.presentation.timeClass,undefined);
  assert.deepEqual(parsePresentationTimeControl('1/259200'),{label:'3 days/move',secondsPerMove:259200});
  assert.deepEqual(parsePresentationTimeControl('30+1'),{label:'30s+1s',initialSeconds:30,incrementSeconds:1});
  assert.deepEqual(parsePresentationTimeControl('0+1'),{label:'0+1',initialSeconds:0,incrementSeconds:1});
  for(const x of ['?','-','40/7200','0+0','1/999999999999','9000000','300+abc','PRIVATE_CANARY'])assert.equal(parsePresentationTimeControl(x),null);
});
test('A profile must confirm exact selected username, self URL, player ID and fixed thumbnail CDN path',()=>{
  const p=profile('alice');assert.equal(avatarLocator(p,'alice'),p.avatar);
  for(const patch of [
    {username:'mallory'},{'@id':'https://api.chess.com/pub/player/mallory'},{player_id:42},{player_id:'41'},
    {avatar:'https://images.chesscomfiles.com.evil.test/uploads/v1/user/41.a.200x200o.b.jpeg'},
    {avatar:p.avatar+'?secret=PRIVATE_CANARY'},{avatar:p.avatar+'#fragment'},{avatar:p.avatar.replace('https:','http:')},
    {avatar:p.avatar.replace('/41.','/42.')},{avatar:p.avatar.replace('200x200o','1000x1000o')},{avatar:p.avatar.replace('.jpeg','.svg')},
    {avatar:'https://images.chesscomfiles.com/other/path.jpeg'},{avatar:p.avatar.replace('https://','https://user:secret@')},
    {avatar:p.avatar.replace('images.chesscomfiles.com','images.chesscomfiles.com:444')},
  ])assert.equal(avatarLocator({...p,...patch},'alice'),null);
});
test('Real bounded worker decodes and reencodes a synthetic JPEG to metadata-free 48px; malformed, oversized and aborted inputs refused',async()=>{
  const bytes=image();
  const comment=Buffer.from('PRIVATE_ORIGINAL_METADATA_CANARY');
  const header=Buffer.alloc(4);header[0]=0xff;header[1]=0xfe;header.writeUInt16BE(comment.length+2,2);
  const withComment=Buffer.concat([bytes.subarray(0,2),header,comment,bytes.subarray(2)]);
  const thumbnail=await makePublicAvatarThumbnail(withComment);assert.ok(thumbnail);validateThumbnail(thumbnail);
  assert.equal(await makePublicAvatarThumbnail(image(513,32)),null);
  assert.equal(await makePublicAvatarThumbnail(Buffer.alloc(PUBLIC_AVATAR_LIMITS.imageBytes+1)),null);
  assert.equal(await makePublicAvatarThumbnail(Buffer.from('<svg><script>alert(1)</script></svg>')),null);
  assert.equal(await makePublicAvatarThumbnail(Buffer.concat([bytes.subarray(0,25),Buffer.from([0xff,0xd9])])),null);
  const a=new AbortController();a.abort();assert.equal(await makePublicAvatarThumbnail(bytes,{signal:a.signal}),null);
});
test('Explicit opt-in performs at most two fixed profile and image GETs, serially; private profile fields never leave helper',async()=>{
  let calls=[];
  const pa=profile('alice'),pb=profile('bob',42),bytes=image();
  const r=await resolvePublicGame({...cReq,includeAvatars:true},{fetchImpl:async(url,options)=>{
    calls.push(url);assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.equal(options.method,'GET');
    if(url===ccURL)return Response.json({games:[cc()]});
    if(url.endsWith('/player/alice'))return Response.json(pa);if(url.endsWith('/player/bob'))return Response.json(pb);
    if(url===pa.avatar||url===pb.avatar){assert.equal(options.headers.Accept,'image/jpeg');return offer(bytes);}
    assert.fail('Unexpected HTTP destination');
  }});
  assert.deepEqual(calls,[ccURL,pa['@id'],pa.avatar,pb['@id'],pb.avatar]);
  for(const side of ['white','black']){const a=r.presentation[side].avatar;assert.equal(a.source,'chess.com-public-profile');assert.ok(Number.isSafeInteger(a.observedAt));validateThumbnail(a.dataUri);}
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE_PERSON_NAME_CANARY|PRIVATE_LOCATION_CANARY|images\.chesscomfiles\.com/);
});
test('Optional avatar failures preserve the valid game; invalid paths, MIME, stream bound and redirects are not followed',async()=>{
  const pa=profile('alice'),pb=profile('bob',42);let calls=[];let cancelled=false;
  let r=await resolvePublicGame({...cReq,includeAvatars:true},{fetchImpl:async(url)=>{
    calls.push(url);if(url===ccURL)return Response.json({games:[cc()]});
    if(url===pa['@id'])return Response.json({...pa,avatar:'http://169.254.169.254/latest/meta-data'});
    if(url===pb['@id'])return Response.json(pb);
    if(url===pb.avatar)return new Response('<svg>invalid</svg>',{headers:{'content-type':'image/svg+xml'}});assert.fail('Unexpected fetch');
  }});
  assert.equal(r.result,'0-1');assert.equal(r.presentation.white.avatar,undefined);assert.equal(r.presentation.black.avatar,undefined);
  assert.deepEqual(calls,[ccURL,pa['@id'],pb['@id'],pb.avatar]);calls=[];
  r=await resolvePublicGame({...cReq,includeAvatars:true},{fetchImpl:async(url)=>{
    calls.push(url);if(url===ccURL)return Response.json({games:[cc()]});if(url===pa['@id'])return Response.json(pa);if(url===pb['@id'])return Response.json(pb);
    if(url===pa.avatar)return new Response('',{status:302,headers:{location:'http://169.254.169.254'}});
    if(url===pb.avatar)return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(PUBLIC_AVATAR_LIMITS.imageBytes+1));},cancel(){cancelled=true;}}),{headers:{'content-type':'image/jpeg'}});
    assert.fail('Unexpected fetch');
  }});
  assert.equal(r.presentation.white.avatar,undefined);assert.equal(r.presentation.black.avatar,undefined);assert.equal(cancelled,true);assert.equal(calls.length,5);
});
test('Public-game helper strips photo bytes from status but supplies verified metadata only on exact private evidence token',async t=>{
  const fakeImage='data:image/jpeg;base64,EXAMPLE';
  const helper=createPublicHistoryServer({fetchCareerHistory:async()=>({games:[]}),buildCareerReport:()=>({}),resolvePublicGame:async(args)=>{
    assert.equal(args.includeAvatars,true);
    return {kind:'public-completed-game',platform:'chess.com',sourceId:'live/123',sourceUrl:'https://www.chess.com/game/live/123',pgn:PGN,totalPlies:4,result:'0-1',presentation:{source:'public-provider',public:true,platform:'chess.com',white:{name:'Alice',rating:1200,ratingBasis:'post-game',avatar:{dataUri:fakeImage,source:'chess.com-public-profile',observedAt:1}},black:{name:'Bob'},result:'0-1'}};
  }});
  try{await new Promise((resolve,reject)=>{helper.once('error',reject);helper.listen(0,'127.0.0.1',resolve);});}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback unavailable');return;}throw e;}
  t.after(()=>new Promise(resolve=>helper.close(resolve)));
  const post=(path,args)=>fetch('http://127.0.0.1:'+helper.address().port+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});
  assert.equal((await post('/game/start',{...cReq,includeAvatars:'true'})).status,400);
  const started=await post('/game/start',{...cReq,includeAvatars:true});assert.equal(started.status,202);const {jobToken}=await started.json();
  let result;for(let n=0;n<8;n++){result=await (await post('/game/status',{jobToken})).json();if(result.status==='complete')break;await new Promise(r=>setTimeout(r,10));}
  assert.equal(result.status,'complete');assert.equal(result.game.presentation.white.name,'Alice');assert.equal(result.game.presentation.white.avatar,undefined);
  assert.equal((await post('/game/evidence',{jobToken:'a'.repeat(43)})).status,404);
  const evidence=await (await post('/game/evidence',{jobToken})).json();assert.equal(evidence.presentation.white.avatar.dataUri,fakeImage);
});
test('Optional explicit avatar 429 stops enrichment, keeps game, exposes bounded retry duration and no other requests',async()=>{
  let calls=[];
  const r=await resolvePublicGame({...cReq,includeAvatars:true},{fetchImpl:async(url)=>{
    calls.push(url);if(url===ccURL)return Response.json({games:[cc()]});
    if(url.endsWith('/player/alice'))return new Response('PRIVATE_CANARY',{status:429,headers:{'retry-after':'120'}});
    assert.fail('More requests after 429');
  }});
  assert.equal(r.result,'0-1');assert.equal(r.presentation.white.avatar,undefined);assert.ok(r.providerFreshness.avatarRetryDelayMs>=120000);assert.equal(calls.length,2);
});
