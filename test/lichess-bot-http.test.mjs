import assert from 'node:assert/strict';
import test from 'node:test';
import {createLichessBotHttp,botPrefixHash} from '../src/lichess-bot-http.mjs';

const origin='https://lichess.org',token='lip_test_only_never_live',owner='TestBot',opponent='OtherBot',gameId='aB09cdEF';
const base={token,owner,opponent,gameId};
const state=(moves='',other={})=>({type:'gameState',moves,wtime:300000,btime:299999,winc:0,binc:0,status:'started',...other});
const full=(moves='',other={})=>({type:'gameFull',id:gameId,variant:{key:'standard'},rated:false,initialFen:'startpos',
  white:{id:'testbot',name:'TestBot',title:'BOT'},black:{id:'otherbot',name:'OtherBot',title:'BOT'},
  clock:{initial:300000,increment:0},state:state(moves),fullId:'aB09cdEFsecret',...other});
const json=(x,scopes)=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json',...(scopes?{'x-oauth-scopes':scopes}:{})}});
const me=(scope='bot:play')=>json({id:'testbot',username:'TestBot',title:'BOT',other:token},scope);
const other=(title='BOT')=>json({id:'otherbot',username:'OtherBot',title});
const stream=(...frames)=>new Response(frames.map(x=>JSON.stringify(x)).join('\n')+'\n',
  {headers:{'content-type':'application/x-ndjson'}});

function mock(queue,{mockPosts=null,...opts}={}){
  const calls=[];
  const use=(q,kind)=>async (url,init)=>{
    calls.push({url,...init,kind});
    const x=q.shift();
    if(typeof x==='function')return x(url,init);
    if(!x)throw new Error('Unexpected request including '+token);
    return x;
  };
  const api=createLichessBotHttp({fetchImpl:use(queue,'read'),...(mockPosts?{mockMoveTransport:use(mockPosts,'mock-post')}:{}),...opts});
  return {api,calls};
}
test('verified-only bot pair, exact existing casual standard game, safe state projection',async()=>{
 const {api,calls}=mock([me(),other(),stream(full(),{type:'chatLine',text:token,fullId:'aB09cdEFsecret'},state('e2e4'))]);
 const out=await api.observeGame({...base,maxSnapshots:2});
 assert.equal(out.status,'observed');assert.equal(out.game.ply,1);
 assert.equal(out.game.ownerSide,'white');assert.equal(out.game.turn,'black');
 assert.equal(out.game.prefixHash,botPrefixHash(['e2e4']));
 assert.equal(out.game.clock.whiteMs,300000);
 assert.deepEqual(calls.map(x=>x.url),[origin+'/api/account',origin+'/api/user/otherbot?profile=false',origin+'/api/bot/game/stream/'+gameId]);
 assert.equal(calls[0].headers.Authorization,'Bearer '+token);
 assert.equal(calls[1].headers.Authorization,undefined);
 assert.equal(calls[2].headers.Authorization,'Bearer '+token);
 assert.ok(calls.every(x=>x.redirect==='error'&&x.credentials==='omit'&&x.method==='GET'));
 assert.doesNotMatch(JSON.stringify(out),/fullId|secret|lip_test|chatLine/);
 assert.equal((await api.postMove({...base})).code,'bot-move-disabled-outside-mock');
 assert.equal(calls.length,3);
});

test('reject extra scope, non-bot accounts, wrong game projections and malformed chess',async()=>{
 for(const queue of [
   [me('bot:play,board:play')],
   [json({id:'somebody',title:'BOT'},'bot:play')],
   [me(),other(null)],
   [me(),other(),stream(full('',{rated:true}))],
   [me(),other(),stream(full('',{id:'12345678'}))],
   [me(),other(),stream(full('',{variant:{key:'chess960'}}))],
   [me(),other(),stream(full('',{black:{id:'otherbot',title:null}}))],
   [me(),other(),stream(full('e2e5'))],
   [me(),other(),stream(full('e2e4q'))],
   [me(),other(),stream(state())],
 ]){
   const {api,calls}=mock(queue);
   const got=await api.openGame(base);
   assert.equal(got.status,'refused');assert.equal(got.game,undefined);
   assert.ok(calls.every(c=>c.method==='GET'));
 }
});

test('typed stream rejects oversized, truncated, malformed, or contradictory game frames without leaking them',async()=>{
 for(const last of [
   new Response(' '.repeat(19000)+'\n'+JSON.stringify(full())+'\n',{headers:{'content-type':'application/x-ndjson'}}),
   new Response(JSON.stringify(full()),{headers:{'content-type':'application/x-ndjson'}}),
   stream(full('e2e4 e7e5'),state('e2e4 c7c5')),
   stream(full('e2e4'),{type:'parseThisInstruction',text:token}),
 ]){
   const {api}=mock([me(),other(),last]);
   const got=await api.observeGame({...base,maxSnapshots:2});
   assert.notEqual(got.status,'observed');
   assert.doesNotMatch(JSON.stringify(got),/lip_test/);
 }
});

test('opening and idle time limits are bounded without extra polling or leaked data',async()=>{
 const endless=(initial,cancel)=>new Response(new ReadableStream({
   start(controller){if(initial)controller.enqueue(new TextEncoder().encode(initial));},
   cancel,
 }),{headers:{'content-type':'application/x-ndjson'}});
 let cancelled=0;
 const opts={openingTimeoutMs:40,idleTimeoutMs:40,maxStreamMs:200};
 let fixture=mock([me(),other(),endless(null,()=>cancelled++)],opts);
 assert.equal((await fixture.api.openGame(base)).status,'refused');
 assert.equal(fixture.calls.length,3);
 fixture=mock([me(),other(),endless(JSON.stringify(full())+'\n',()=>cancelled++)],opts);
 const got=await fixture.api.observeGame({...base,maxSnapshots:2});
 assert.equal(got.status,'uncertain');
 assert.equal(got.game.ply,0);
 assert.equal(fixture.calls.length,3);
 assert.equal(cancelled,2);
});

test('mock post requires fresh journal-compatible seat, exact observed prefix and legal UCI; acknowledgement is not played',async()=>{
 const {api,calls}=mock([me(),other(),stream(full()),me(),other(),stream(full('e2e4'))],{mockPosts:[json({ok:true})]});
 const move={...base,seat:'white',expectedPly:0,prefixHash:botPrefixHash([]),uci:'e2e4'};
 assert.equal((await api.postMove(move)).status,'refused');
 assert.equal((await api.openGame(base)).status,'observed');
 for(const invalid of [{seat:'black'},{expectedPly:1},{uci:'e2e5'},{uci:'e2e4q'},{prefixHash:'a'.repeat(64)}])
   assert.equal((await api.postMove({...move,...invalid})).status,'refused');
 const ack=await api.postMove(move);
 assert.equal(ack.status,'acknowledged');assert.match(ack.code,/stream-required/);
 assert.equal((await api.postMove(move)).status,'refused');
 const posts=calls.filter(x=>x.method==='POST');
 assert.equal(posts.length,1);
 assert.equal(posts[0].url,origin+'/api/bot/game/'+gameId+'/move/e2e4');
 assert.equal(posts[0].kind,'mock-post');
 const later=await api.openGame(base);
 assert.deepEqual(later.game.moves,['e2e4']);
});

test('an uncertain post stays single-dispatch even after a fresh read of the same prefix; stale remote rewinds refused',async()=>{
 const {api,calls}=mock([me(),other(),stream(full()),me(),other(),stream(full()),me(),other(),stream(full('e2e4')),me(),other(),stream(full())],
   {mockPosts:[()=>{throw new Error(token);}]});
 const move={...base,seat:'white',expectedPly:0,prefixHash:botPrefixHash([]),uci:'e2e4'};
 assert.equal((await api.openGame(base)).status,'observed');
 const out=await api.postMove(move);
 assert.equal(out.status,'uncertain');assert.doesNotMatch(JSON.stringify(out),/lip_test/);
 assert.equal((await api.openGame(base)).status,'observed');
 assert.equal((await api.postMove(move)).status,'refused');
 assert.equal(calls.filter(x=>x.method==='POST').length,1);
 assert.equal((await api.openGame(base)).status,'observed');
 assert.equal((await api.openGame(base)).status,'refused');
});

test('normal chess castling is king-to-destination, not king-to-rook',async()=>{
 const before='e2e4 e7e5 g1f3 b8c6 f1e2 g8f6';
 const {api,calls}=mock([me(),other(),stream(full(before))],{mockPosts:[json({ok:true})]});
 const at=await api.openGame(base);
 const move={...base,seat:'white',expectedPly:6,prefixHash:at.game.prefixHash};
 assert.equal((await api.postMove({...move,uci:'e1h1'})).status,'refused');
 assert.equal((await api.postMove({...move,uci:'e1g1'})).status,'acknowledged');
 assert.ok(calls.some(c=>c.url.endsWith('/move/e1g1')));
});
