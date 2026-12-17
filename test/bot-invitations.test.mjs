import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareBotInvitation,createLichessBotInvitations} from '../src/bot-invitations.mjs';

const origin='https://lichess.org', token='lip_bot_invite_mock_only', challengeId='a89zFu21';
const owner={id:'ownerbot',name:'OwnerBot',title:'BOT'},opponent={id:'otherbot',name:'OtherBot',title:'BOT'};
const formInput={operationId:'operation-mock-0001',owner:owner.name,opponent:opponent.name,
  challengerColor:'black',limitSeconds:300,incrementSeconds:2};
const plan=action=>prepareBotInvitation({...formInput,action,...(action==='accept'?{challengeId}:{})});
const args=p=>({token,intent:p.intent,approvedDigest:p.digest});
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}});
const stream=(...frames)=>new Response(frames.map(x=>JSON.stringify(x)).join('\n')+'\n',
  {headers:{'content-type':'application/x-ndjson'}});
function challenge(incoming,extra={}){
  return {id:challengeId,status:'created',rated:false,origin:token,url:'https://redirect.invalid/'+token,
    variant:{key:'standard'},color:'black',finalColor:'black',
    timeControl:{type:'clock',limit:300,increment:2},challenger:incoming?opponent:owner,destUser:incoming?owner:opponent,
    ...(incoming?{}:{direction:'out'}),...extra};
}
const incoming=(extra={})=>({type:'challenge',challenge:challenge(true,extra),compat:{bot:true}});
function fixture(queue,custom={}){
  const events=[];
  const api=createLichessBotInvitations({
    verifyBotAccounts:async x=>{
      events.push(['verified',x]);return {status:'verified',owner:x.owner,opponent:x.opponent};
    },
    claimDispatch:async x=>{events.push(['claimed',x]);return true;},
    fetchImpl:async(url,request)=>{
      events.push(['request',{url,...request}]);const x=queue.shift();
      if(typeof x==='function')return x();
      if(!x)throw new Error(token);
      return x;
    },
    ...custom,
  });
  return {api,events,calls:()=>events.filter(([k])=>k==='request').map(([,v])=>v)};
}
test('deterministic separately approved capability; lock scope before any preflight or dispatch',async()=>{
  const create=plan('create');
  const same=prepareBotInvitation({...formInput,owner:'OWNERBOT',action:'create'});
  assert.equal(create.digest,same.digest);
  assert.notEqual(create.digest,plan('accept').digest);
  assert.throws(()=>prepareBotInvitation({...formInput,action:'create',challengerColor:'random'}),/color/);
  assert.throws(()=>prepareBotInvitation({...formInput,action:'create',limitSeconds:67}),/clock/);
  assert.throws(()=>prepareBotInvitation({...formInput,action:'accept',challengeId:'123456781234'}),/exact/);
  const f=fixture([]);
  assert.equal((await f.api.createInvitation({...args(create),approvedDigest:'a'.repeat(64)})).status,'refused');
  assert.equal((await f.api.createInvitation({...args(create),intent:{...create.intent,rated:true}})).status,'refused');
  assert.equal(f.events.length,0);
});
test('directed private approval only posts the exact public BOT target, protected clock and color',async()=>{
  const f=fixture([json(challenge(false))]);
  const result=await f.api.createInvitation(args(plan('create')));
  assert.deepEqual(result,{status:'created',code:'exact-directed-challenge-created',challengeId});
  assert.deepEqual(f.events.map(([k])=>k),['verified','claimed','request']);
  assert.ok(!JSON.stringify(f.events[1][1]).includes(token));
  assert.doesNotMatch(JSON.stringify(result),/lip_|redirect|origin/);
  const [wire]=f.calls();
  assert.equal(wire.url,origin+'/api/challenge/otherbot');
  assert.equal(wire.headers.Authorization,'Bearer '+token);
  assert.equal(wire.redirect,'error');assert.equal(wire.credentials,'omit');
  const params=new URLSearchParams(wire.body);
  assert.deepEqual(Object.fromEntries(params),{rated:'false',variant:'standard',color:'black','clock.limit':'300','clock.increment':'2',keepAliveStream:'false'});
  assert.equal((await f.api.createInvitation(args(plan('create')))).status,'refused');
  assert.equal(f.calls().length,1);
});
test('receiver must confirm fresh created exact invite before one accept; an acknowledgement only requests observation',async()=>{
 const f=fixture([stream({type:'challenge',challenge:{id:'12345678'},fullId:token},incoming()),json({ok:true})]);
 const result=await f.api.acceptInvitation(args(plan('accept')));
 assert.equal(result.status,'acknowledged');assert.equal(result.challengeId,challengeId);
 assert.match(result.code,/observation-required/);
 assert.deepEqual(f.events.map(([k])=>k),['verified','request','claimed','request']);
 assert.deepEqual(f.calls().map(x=>[x.method,x.url]),[['GET',origin+'/api/stream/event'],['POST',origin+'/api/challenge/'+challengeId+'/accept']]);
 assert.equal(f.calls()[1].body,undefined);
 assert.equal((await f.api.acceptInvitation(args(plan('accept')))).status,'refused');
 assert.equal(f.calls().length,2);
});
test('wrong participant, rated, rematch, unverified BOT event, stale status or buffered gameStart/cancel never dispatch',async()=>{
  for(const frames of [
    [incoming({destUser:opponent})],[incoming({rated:true})],[incoming({rematchOf:'12345678'})],
    [{...incoming(),compat:{board:true}}],[incoming({status:'accepted'})],[incoming({direction:'out'})],
    [incoming({timeControl:{type:'clock',limit:180,increment:0}})],
    [incoming(),{type:'gameStart',game:{gameId:challengeId,fullId:token}}],
    [incoming(),{type:'challengeCanceled',challenge:{id:challengeId}}],
  ]){
    const f=fixture([stream(...frames)]);
    const got=await f.api.acceptInvitation(args(plan('accept')));
    assert.equal(got.status,'refused');
    assert.ok(f.calls().every(x=>x.method==='GET'));
    assert.ok(!f.events.some(([k])=>k==='claimed'));
    assert.doesNotMatch(JSON.stringify(got),/lip_/);
  }
});
test('recognized API errors and partial/unexpected success after dispatch remain uncertain and are never blindly retried',async()=>{
  for(const post of [json({error:token},404),json({ok:true,extra:token}),()=>{throw new Error(token);}]){
    const f=fixture([stream(incoming()),post]);
    const got=await f.api.acceptInvitation(args(plan('accept')));
    assert.equal(got.status,'uncertain');
    assert.doesNotMatch(JSON.stringify(got),/lip_/);
    const second=prepareBotInvitation({...formInput,operationId:'operation-mock-0002',action:'accept',challengeId});
    assert.equal((await f.api.acceptInvitation(args(second))).status,'refused');
    assert.equal(f.calls().filter(x=>x.method==='POST').length,1);
  }
  const f=fixture([json(challenge(false,{status:'offline'}))]);
  assert.equal((await f.api.createInvitation(args(plan('create')))).status,'uncertain');
});
test('journal denial, exact preflight denial, expired incoming proof, and mid-request timeout never authorize an accept retry',async()=>{
 const denied=fixture([stream(incoming())],{claimDispatch:async()=>false});
 assert.equal((await denied.api.acceptInvitation(args(plan('accept')))).status,'refused');
 assert.deepEqual(denied.calls().map(x=>x.method),['GET']);
 const pre=fixture([],{verifyBotAccounts:async()=>({status:'verified',owner:'different',opponent:'otherbot'})});
 assert.equal((await pre.api.createInvitation(args(plan('create')))).status,'refused');assert.equal(pre.calls().length,0);
 const expired=fixture([stream(incoming())],
   {acceptProofMs:50,claimDispatch:()=>new Promise(r=>setTimeout(()=>r(true),75))});
 assert.match((await expired.api.acceptInvitation(args(plan('accept')))).code,/expired/);
 assert.deepEqual(expired.calls().map(x=>x.method),['GET']);
 const slow=fixture([stream(incoming()),()=>new Promise(()=>{})],{timeoutMs:50});
 assert.equal((await slow.api.acceptInvitation(args(plan('accept')))).status,'uncertain');
 assert.equal((await slow.api.acceptInvitation(args(plan('accept')))).status,'refused');
 assert.equal(slow.calls().filter(x=>x.method==='POST').length,1);
});
