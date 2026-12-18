import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request as httpRequest} from 'node:http';
import {createAccountTokenVerifier,ACCOUNT_SCOPES} from '../src/account-auth.mjs';
import {openAccountStore} from '../src/account-store.mjs';
import {createAccountManagement} from '../src/account-management.mjs';
import {createProtectedAccountServer} from '../src/account-http.mjs';
const issuer='https://provider.example',resource='https://openchess.example/account/mcp',origin=new URL(resource).origin;
const now=1_800_000_000_000,scope=Object.values(ACCOUNT_SCOPES).join(' ');
const claims={active:true,iss:issuer,aud:resource,sub:'alice',client_id:'assistant',exp:now/1000+3600,token_type:'Bearer',scope};
const byCode=k=>e=>e?.code===k;
test('management scope reserved for configured confidential client even after overbroad introspection; another client cannot use it',async()=>{
  let response=claims;
  const verifier=createAccountTokenVerifier({issuer,resource,introspectionEndpoint:issuer+'/introspect',clientId:'resource',clientSecret:'fixture-secret',
    managementClientId:'human-ui',now:()=>now,fetcher:async()=>Response.json(response)});
  assert.deepEqual((await verifier.verify('sample')).scopes,[ACCOUNT_SCOPES.read,ACCOUNT_SCOPES.write]);
  response={...claims,client_id:'human-ui'};
  assert.deepEqual((await verifier.verify('sample')).scopes,[ACCOUNT_SCOPES.manage]);
});

async function request(base,path,{method='GET',cookie,body,originOverride}={}){
  const headers={host:new URL(origin).host,...(cookie?{cookie}:{}),...(originOverride?{origin:originOverride}:{}),
    ...(body?{'content-type':'application/x-www-form-urlencoded'}:{})};
  return new Promise((resolve,reject)=>{
    const req=httpRequest(new URL(path,base),{method,headers},r=>{
      const data=[];r.on('data',c=>data.push(c));r.on('end',()=>resolve({status:r.statusCode,headers:r.headers,body:Buffer.concat(data).toString()}));r.on('error',reject);
    });
    req.on('error',reject);req.end(body);
  });
}

test('human management HTTP boundary: wrong state/issuer/client, CSRF, token stripping, stale account generation, private export and deletion',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'openchess-account-management-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const tokens=new Map([['alice-host',claims],['bob-host',{...claims,sub:'bob'}],
    ['alice-manage',{...claims,client_id:'human-ui',scope:ACCOUNT_SCOPES.manage}]]);
  let current=now,challenge,exchangeCalls=0,revoked=0;
  const verifier=createAccountTokenVerifier({issuer,resource,introspectionEndpoint:issuer+'/introspect',clientId:'resource',clientSecret:'fixture-secret',
    managementClientId:'human-ui',now:()=>current,fetcher:async(url,opts)=>Response.json(tokens.get(opts.body.get('token'))??{active:false})});
  const store=openAccountStore(join(dir,'profile.sqlite'),{oauthVerifier:verifier,now:()=>current});t.after(()=>store.close());
  let alice=await store.authenticateOAuth('alice-host');alice.enroll({goal:'Fixture A only'});
  const game=alice.saveCompletedGame('[White "A"]\n[Black "C"]\n[Result "1-0"]\n\n1. e4 e5 1-0').game;
  const bob=await store.authenticateOAuth('bob-host');bob.enroll({goal:'Fixture B only'});
  const management=createAccountManagement({store,clientId:'human-ui',clientSecret:'m-secret',authorizationEndpoint:issuer+'/authorize',tokenEndpoint:issuer+'/token',
    revocationEndpoint:issuer+'/revoke',exportDirectory:dir,now:()=>current,fetcher:async(url,opts)=>{
      assert.equal(opts.redirect,'error');assert.equal(opts.headers.authorization,'Basic '+Buffer.from('human-ui:m-secret').toString('base64'));
      if(url.endsWith('/revoke')){revoked++;return new Response(null,{status:200});}
      exchangeCalls++;
      assert.equal(opts.body.get('redirect_uri'),origin+'/account/manage/callback');assert.equal(opts.body.get('resource'),resource);
      assert.equal(createHash('sha256').update(opts.body.get('code_verifier')).digest('base64url'),challenge);
      const code=opts.body.get('code');return Response.json({access_token:code==='wrong-client'?'alice-host':'alice-manage',token_type:'Bearer'});
    }});
  const server=createProtectedAccountServer({store,management});await new Promise((ok,err)=>{server.once('error',err);server.listen(0,'127.0.0.1',ok);});
  t.after(()=>new Promise(ok=>{server.close(ok);server.closeAllConnections();}));
  const base='http://127.0.0.1:'+server.address().port;
  const path='/account/manage';
  async function pending(){
    const start=await request(base,path+'/sign-in');assert.equal(start.status,303);
    const h=start.headers['set-cookie'][0];assert.match(h,/Secure; HttpOnly; SameSite=Lax/);
    const location=new URL(start.headers.location);assert.equal(location.origin,issuer);challenge=location.searchParams.get('code_challenge');
    assert.equal(location.searchParams.get('scope'),ACCOUNT_SCOPES.manage);
    return {cookie:h.split(';')[0],state:location.searchParams.get('state')};
  }
  async function callback(p,{state=p.state,code='fixture-code',iss=issuer}={}){
    return request(base,path+'/callback?'+new URLSearchParams({state,code,iss}),{cookie:p.cookie});
  }
  assert.equal((await request(base,path)).status,200);
  assert.equal((await request(base,path+'/export')).status,405);
  let p=await pending();assert.equal((await callback(p,{state:'wrong'})).status,403);assert.equal(exchangeCalls,0);
  assert.equal((await callback(p)).status,403);
  p=await pending();assert.equal((await callback(p,{iss:'https://wrong.example'})).status,403);
  p=await pending();assert.equal((await callback(p,{code:'wrong-client'})).status,403);
  p=await pending();let success=await callback(p);assert.equal(success.status,303);
  const cookie=success.headers['set-cookie'][0].split(';')[0];
  assert.notEqual(cookie,p.cookie);assert.equal((await callback(p)).status,403);
  const page=await request(base,path,{cookie});assert.equal(page.status,200);assert.equal(page.headers['x-frame-options'],'DENY');
  const csrf=page.body.match(/name="csrf" value="([^"]+)"/)[1];
  assert.ok(!page.body.includes('alice-manage')&&!page.body.includes('Fixture B only'));
  const post=(route,options={})=>request(base,path+'/'+route,{method:'POST',cookie,originOverride:options.origin??origin,
    body:new URLSearchParams({csrf:options.csrf??csrf,...(options.confirm?{confirm:options.confirm}:{})}).toString()});
  assert.equal((await post('export',{origin:'https://other.example'})).status,403);
  assert.equal((await post('export',{csrf:'wrong'})).status,403);
  const exported=await post('export');assert.equal(exported.status,200);assert.match(exported.headers['content-disposition'],/attachment/);
  const exportJson=JSON.parse(exported.body);assert.equal(exportJson.records[0].id,game.id);assert.ok(!exported.body.includes('Fixture B only'));
  assert.ok(!readdirSync(dir).some(x=>x.startsWith('openchess-export-')));
  assert.equal((await post('erase',{confirm:'wrong'})).status,400);
  // A stale portal login must not be able to delete a newly enrolled profile.
  const m=await store.authenticateOAuth('alice-manage',{requiredClientId:'human-ui'});m.eraseProfile({confirm:'DELETE MY OPENCHESS PROFILE'});
  alice=await store.authenticateOAuth('alice-host');alice.enroll({goal:'New generation'});
  assert.equal((await post('erase',{confirm:'DELETE MY OPENCHESS PROFILE'})).status,401);
  assert.equal((await store.authenticateOAuth('alice-host')).getProfile().preferences.goal,'New generation');
  p=await pending();success=await callback(p);
  const cookie2=success.headers['set-cookie'][0].split(';')[0],page2=await request(base,path,{cookie:cookie2});
  const csrf2=page2.body.match(/name="csrf" value="([^"]+)"/)[1];
  const erased=await request(base,path+'/erase',{method:'POST',cookie:cookie2,originOverride:origin,
    body:new URLSearchParams({csrf:csrf2,confirm:'DELETE MY OPENCHESS PROFILE'}).toString()});
  assert.equal(erased.status,200);assert.ok(revoked>0);
  assert.equal((await store.authenticateOAuth('alice-host')).hasProfile(),false);
  assert.equal((await store.authenticateOAuth('bob-host')).hasProfile(),true);
  p=await pending();current+=5*60_000;assert.equal((await callback(p)).status,403);
  await assert.rejects(store.authenticateOAuth('alice-host',{requiredClientId:'human-ui'}),byCode('invalid_token'));
});
