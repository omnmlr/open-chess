import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { get } from 'node:http';
import { test } from 'node:test';
import { authorizeLichess, lichessAccountPreflight, LichessAuthError } from '../src/lichess-auth.mjs';

const token='lip_fixture_opaque_secret';
const expectedAccount='TestUser';
const scopes='study:read,study:write';
function reply(data, headers={}) {return Response.json(data,{headers});}
function account(id='testuser',scope=scopes) {
  return reply({id,username:id==='testuser'?'TestUser':id,email:'omitted@invalid'},scope===null?{}:{'X-OAuth-Scopes':scope});
}
function localhost(url,headers) {
  return new Promise((resolve,reject)=>{
    get(url,{headers,timeout:1000},res=>{
      let content='';
      res.on('data',d=>content+=d);
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,content}));
    }).on('error',reject);
  });
}
function assertCode(code) {
  return e=>e instanceof LichessAuthError&&e.code===code&&!e.message.includes(token);
}

test('mock provider + real bounded loopback callback: verify PKCE and exact account scope',async()=>{
  const requests=[]; let auth,browser;
  const authResult=await authorizeLichess({expectedAccount,timeoutMs:3000,fetchImpl:async(url,options)=>{
    requests.push([url,options]);
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    if(url.endsWith('/api/token'))return reply({token_type:'Bearer',access_token:token,expires_in:86400});
    assert.equal(url,'https://lichess.org/api/account');
    assert.equal(options.headers.Authorization,'Bearer '+token);
    return account();
  },onAuthorizationUrl:url=>(browser=(async()=>{
    auth=new URL(url);
    assert.equal(auth.origin,'https://lichess.org');
    assert.equal(auth.pathname,'/oauth');
    assert.equal(auth.searchParams.get('response_type'),'code');
    assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
    assert.equal(auth.searchParams.get('scope'),'study:read study:write');
    assert.equal(auth.searchParams.get('username'),expectedAccount);
    assert.ok(!auth.searchParams.has('code_verifier'));
    const callback=new URL(auth.searchParams.get('redirect_uri'));
    assert.equal(callback.hostname,'127.0.0.1');
    assert.ok(Number(callback.port)>0);
    const valid=auth.searchParams.get('state');
    callback.search=new URLSearchParams({code:'fixture_auth_code',state:'X'.repeat(43)}).toString();
    assert.equal((await localhost(callback)).status,400);
    callback.search=new URLSearchParams({code:'fixture_auth_code',state:valid}).toString()+'&state='+valid;
    assert.equal((await localhost(callback)).status,400);
    callback.search=new URLSearchParams({code:'fixture_auth_code',state:valid}).toString();
    assert.equal((await localhost(callback,{host:'untrusted.test'})).status,400);
    const captured=await localhost(callback);
    assert.equal(captured.status,200);
    assert.equal(captured.headers['cache-control'],'no-store');
    assert.equal(captured.headers['referrer-policy'],'no-referrer');
    assert.doesNotMatch(captured.content,/fixture_auth_code|lip_fixture/);
  })())});
  await browser;
  assert.equal(authResult.accessToken,token);
  assert.deepEqual(authResult.account,{id:'testuser',username:'TestUser',scopes:['study:read','study:write']});
  assert.equal(requests.length,2);
  assert.equal(requests[0][0],'https://lichess.org/api/token');
  const form=requests[0][1].body;
  assert.equal(form.get('code'),'fixture_auth_code');
  assert.equal(form.get('grant_type'),'authorization_code');
  assert.equal(form.get('client_id'),auth.searchParams.get('client_id'));
  assert.equal(form.get('redirect_uri'),auth.searchParams.get('redirect_uri'));
  assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'),auth.searchParams.get('code_challenge'));
  assert.ok(!requests[0][1].headers.Authorization);
  assert.equal(requests[1][1].method,'GET');
});
test('scope absent, overbroad, duplicate and wrong account all fail closed without credential echo',async()=>{
  for(const [id,header,code] of [
    ['someoneelse',scopes,'ACCOUNT_MISMATCH'],['testuser',null,'SCOPE_MISMATCH'],
    ['testuser','study:write','SCOPE_MISMATCH'],['testuser',scopes+',bot:play','SCOPE_MISMATCH'],
    ['testuser','study:write,study:write','SCOPE_MISMATCH']]){
    await assert.rejects(lichessAccountPreflight({accessToken:token,expectedAccount,fetchImpl:async()=>account(id,header)}),assertCode(code));
  }
  await assert.rejects(lichessAccountPreflight({accessToken:'not valid',expectedAccount,fetchImpl:async()=>assert.fail()}),assertCode('BAD_TOKEN'));
});
test('unexpected JSON, oversized response, redirect and provider network error redact raw contents',async()=>{
  const replies=[
    [()=>new Response(token,{headers:{'Content-Type':'text/plain'}}),'BAD_RESPONSE'],
    [()=>new Response(JSON.stringify({key:token.repeat(3000)}),{headers:{'Content-Type':'application/json'}}),'BAD_RESPONSE'],
    [()=>new Response(token,{status:401}),'REJECTED'],
    [()=>Response.redirect('https://untrusted.example/'),'REJECTED'],
    [()=>{throw new Error(token)},'NETWORK']
  ];
  for(const [result,code] of replies) await assert.rejects(
    lichessAccountPreflight({accessToken:token,expectedAccount,fetchImpl:async()=>result()}),assertCode(code));
});
test('valid-state denial does not call a provider',async()=>{
  await assert.rejects(authorizeLichess({expectedAccount,timeoutMs:3000,
    fetchImpl:async()=>assert.fail('No provider request should occur'),onAuthorizationUrl:async url=>{
      const auth=new URL(url),callback=new URL(auth.searchParams.get('redirect_uri'));
      callback.search=new URLSearchParams({error:'access_denied',state:auth.searchParams.get('state')}).toString();
      assert.equal((await localhost(callback)).status,200);
    }}),assertCode('DENIED'));
});
test('short deadline and operator cancellation shut down without provider calls',async()=>{
  const never=async()=>assert.fail('No provider request should occur');
  await assert.rejects(authorizeLichess({expectedAccount,timeoutMs:100,fetchImpl:never,onAuthorizationUrl:()=>{}}),assertCode('TIMEOUT'));
  const ac=new AbortController();
  await assert.rejects(authorizeLichess({expectedAccount,fetchImpl:never,signal:ac.signal,onAuthorizationUrl:()=>ac.abort()}),assertCode('ABORTED'));
});

test('cancellation settles even if provider fetch or body ignores the signal without leaking credentials',async()=>{
 for(const fetchImpl of [
   ()=>new Promise(()=>{}),
   ()=>new Response(new ReadableStream({pull(){return new Promise(()=>{});}}),{
     headers:{'content-type':'application/json','x-oauth-scopes':scopes},
   }),
 ]){
   const ac=new AbortController();
   const pending=lichessAccountPreflight({accessToken:token,expectedAccount,fetchImpl,signal:ac.signal});
   setTimeout(()=>ac.abort(),8);
   await assert.rejects(pending,assertCode('ABORTED'));
 }
});

test('the separate BOT authorization profile never upgrades a human account or accepts extra scopes',async()=>{
 const {lichessBotPreflight}=await import('../src/lichess-auth.mjs');
 const make=(title,scope)=>async()=>new Response(JSON.stringify({id:'testuser',username:'TestUser',title}),{
    headers:{'content-type':'application/json','x-oauth-scopes':scope},
 });
 const x=await lichessBotPreflight({accessToken:token,expectedAccount,fetchImpl:make('BOT','bot:play')});
 assert.equal(x.title,'BOT');assert.deepEqual(x.scopes,['bot:play']);
 await assert.rejects(lichessBotPreflight({accessToken:token,expectedAccount,fetchImpl:make('GM','bot:play')}),assertCode('NOT_BOT'));
 await assert.rejects(lichessBotPreflight({accessToken:token,expectedAccount,fetchImpl:make('BOT','bot:play,study:write')}),assertCode('BOT_SCOPE_MISMATCH'));
});
