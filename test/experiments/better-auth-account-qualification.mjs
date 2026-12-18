// Manual isolated provider qualification, not production login/consent UI.
// See docs/account-staging.md. Copy into a temp directory with pinned packages.
// All accounts, credentials, certs, DBs and callbacks are local/synthetic.
import assert from 'node:assert/strict';
import {betterAuth} from 'better-auth';
import {Agent,setGlobalDispatcher} from 'undici';
import {oauthProvider} from '@better-auth/oauth-provider';
import {getMigrations} from 'better-auth/db/migration';
import {toNodeHandler} from 'better-auth/node';
import {createServer as httpsServer} from 'node:https';
import {request as httpRequest} from 'node:http';
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';

const repo=resolve(process.env.OPENCHESS_REPO??'');
const {openAccountStore}=await import(pathToFileURL(join(repo,'src/account-store.mjs')));
const {createAccountTokenVerifier,ACCOUNT_SCOPES}=await import(pathToFileURL(join(repo,'src/account-auth.mjs')));
const {createProtectedAccountServer}=await import(pathToFileURL(join(repo,'src/account-http.mjs')));
const {createAccountManagement}=await import(pathToFileURL(join(repo,'src/account-management.mjs')));
const {createConsumerLearning}=await import(pathToFileURL(join(repo,'src/consumer-learning.mjs')));
const require=createRequire(join(repo,'package.json'));
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');

// A production-shaped HTTPS web callback cannot use a loopback IP as
// hostname under the provider's web-client rules. This isolated fixture maps
// the reserved .example hostname to loopback ONLY in this process; TLS still
// verifies the trusted ephemeral matching certificate normally.
const fixtureHost='openchess.example';
setGlobalDispatcher(new Agent({connect:{lookup(host,opts,cb){
  if(host!==fixtureHost)return cb(Error('Only the isolated fixture host is permitted.'));
  if(opts.all)return cb(null,[{address:'127.0.0.1',family:4}]);
  return cb(null,'127.0.0.1',4);
}}}));
const tmp=mkdtempSync(join(tmpdir(),'openchess-auth-provider-'));
const authDb=new DatabaseSync(':memory:');
const records=join(tmp,'private.sqlite');
let handler,backend,store;
const activeClients=[];
const outcomes={provider:'better-auth + @better-auth/oauth-provider 1.7.30',profile:'OAuth2.1 opaque user access token; no JWT plugin',tls:'trusted ephemeral loopback certificate'};
const edge=httpsServer({key:readFileSync('key.pem'),cert:readFileSync('cert.pem')},(req,res)=>{
  if(req.url==='/account/mcp'||req.url==='/.well-known/oauth-protected-resource/account/mcp'||req.url.startsWith('/account/manage')){
    const forward=httpRequest({hostname:'127.0.0.1',port:backend.address().port,path:req.url,method:req.method,headers:req.headers},
      answer=>{res.writeHead(answer.statusCode,answer.headers);answer.pipe(res);});
    forward.once('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(forward);return;
  }
  // Only the local mature provider handles auth routes. No public access.
  handler(req,res);
});
const listen=server=>new Promise((ok,err)=>{server.once('error',err);server.listen(0,'127.0.0.1',ok);});
const close=server=>new Promise(ok=>{if(!server)return ok();server.close(ok);server.closeAllConnections?.();});
try{
  await listen(edge);
  const origin='https://'+fixtureHost+':'+edge.address().port,issuer=origin+'/api/auth',resource=origin+'/account/mcp',otherResource=origin+'/other-api';
  const scopes=[...Object.values(ACCOUNT_SCOPES),'offline_access'],all=scopes.join(' '),readWrite=[ACCOUNT_SCOPES.read,ACCOUNT_SCOPES.write].join(' ');
  const learningSecret=randomBytes(48);
  const learning=()=>createConsumerLearning({secret:learningSecret,sessionTtlDays:730});
  const operatorEmail='fixture-operator@example.test';
  const operator=({user})=>user?.email===operatorEmail; // known seeded operator in this isolated fixture ONLY
  const auth=betterAuth({
    baseURL:origin,basePath:'/api/auth',secret:randomBytes(32).toString('base64url'),database:authDb,
    emailAndPassword:{enabled:true},rateLimit:{enabled:false}, // fixture only, never production config
    plugins:[oauthProvider({loginPage:'/login',consentPage:'/consent',disableJwtPlugin:true,scopes,
      grantTypes:['authorization_code','refresh_token'],clientPrivileges:operator,resourcePrivileges:operator,
      resources:[{identifier:resource,allowedScopes:scopes},{identifier:otherResource,allowedScopes:scopes}],
      allowDynamicClientRegistration:false,
    })],
  });
  const migration=await getMigrations(auth.options);await migration.runMigrations();
  handler=toNodeHandler(auth);
  const metaResponse=await fetch(origin+'/.well-known/oauth-authorization-server/api/auth');
  assert.equal(metaResponse.status,200);
  const metadata=await metaResponse.json();
  assert.equal(metadata.issuer,issuer);
  assert.ok(metadata.code_challenge_methods_supported.includes('S256'));
  assert.equal(metadata.authorization_endpoint,issuer+'/oauth2/authorize');
  outcomes.providerDiscovery=true;
  async function signup(name,email){
    const response=await fetch(issuer+'/sign-up/email',{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({name,email,password:randomBytes(20).toString('hex')})});
    assert.equal(response.status,200,'fixture signup');
    const cookie=response.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
    assert.ok(cookie);return cookie;
  }
  const admin=await signup('Fixture operation',operatorEmail);
  const alice=await signup('Fixture A','fixture-a@example.test'),bob=await signup('Fixture B','fixture-b@example.test');
  const makeClient=async(name,{server=false,resources=[resource],scope=readWrite,redirect='https://'+name+'.example/callback'}={})=>{
    const data=await auth.api.adminCreateOAuthClient({headers:new Headers({cookie:admin}),body:{
      redirect_uris:[redirect],scope,client_name:'Fixture '+name,token_endpoint_auth_method:server?'client_secret_basic':'none',
      grant_types:['authorization_code','refresh_token'],resources,require_pkce:true,subject_type:'public'}});
    return {id:data.client_id,secret:data.client_secret,redirect,scope};
  };
  const host1=await makeClient('host-one',{scope:readWrite+' offline_access'}),host2=await makeClient('host-two'),readHost=await makeClient('read-host',{scope:ACCOUNT_SCOPES.read});
  const otherHost=await makeClient('other-resource',{resources:[otherResource]});
  const manageHost=await makeClient('management-ui',{scope:ACCOUNT_SCOPES.manage,server:true,redirect:origin+'/account/manage/callback'});
  const resourceClient=await makeClient('resource-server',{server:true,scope:all});
  assert.ok(resourceClient.secret);
  const verifier=createAccountTokenVerifier({issuer,resource,introspectionEndpoint:issuer+'/oauth2/introspect',
    clientId:resourceClient.id,clientSecret:resourceClient.secret,managementClientId:manageHost.id});
  const createManagement=()=>createAccountManagement({store,clientId:manageHost.id,clientSecret:manageHost.secret,
    authorizationEndpoint:issuer+'/oauth2/authorize',tokenEndpoint:issuer+'/oauth2/token',revocationEndpoint:issuer+'/oauth2/revoke',exportDirectory:tmp});
  store=openAccountStore(records,{oauthVerifier:verifier,learningService:learning()});
  backend=createProtectedAccountServer({store,management:createManagement(),requestsPerMinute:300,perSubjectRequestsPerMinute:150});await listen(backend);
  const resourceMeta=await fetch(verifier.metadataUrl);
  assert.equal(resourceMeta.status,200);assert.equal((await resourceMeta.json()).resource,resource);

  async function authorize(client,cookie,{forResource=resource,requestScopes=client.scope,wrongVerifier=false,checkReplay=false,returnResponse=false}={}){
    const pkce=randomBytes(48).toString('base64url'),challenge=createHash('sha256').update(pkce).digest('base64url'),state=randomBytes(16).toString('hex');
    const q=new URLSearchParams({client_id:client.id,response_type:'code',redirect_uri:client.redirect,scope:requestScopes,
      resource:forResource,code_challenge:challenge,code_challenge_method:'S256',state});
    const response=await fetch(issuer+'/oauth2/authorize?'+q,{headers:{cookie},redirect:'manual'});
    const redir=response.headers.get('location')??(await response.json()).url;
    assert.ok(redir,'missing consent/redirect');
    let loc=new URL(redir,origin);
    if(loc.origin===origin&&loc.pathname==='/consent'){
      assert.equal(loc.pathname,'/consent');
      const signed=loc.searchParams.get('oauth_query')??loc.search.slice(1);
      const consent=await fetch(issuer+'/oauth2/consent',{method:'POST',headers:{cookie,origin,'content-type':'application/json'},
        body:JSON.stringify({accept:true,scope:requestScopes,oauth_query:signed})});
      assert.equal(consent.status,200,'fixture user consent');
      loc=new URL((await consent.json()).url);
    }
    assert.equal(loc.origin,new URL(client.redirect).origin);assert.equal(loc.pathname,new URL(client.redirect).pathname);
    assert.equal(loc.searchParams.get('state'),state);
    const code=loc.searchParams.get('code');assert.ok(code);
    // The redirect is deliberately not followed; fixture code exchange is real.
    const body={grant_type:'authorization_code',client_id:client.id,redirect_uri:client.redirect,code,
      code_verifier:wrongVerifier?randomBytes(48).toString('base64url'):pkce,resource:forResource};
    const exchange=()=>fetch(issuer+'/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',
      ...(client.secret?{authorization:'Basic '+Buffer.from(client.id+':'+client.secret).toString('base64')}:{})},body:new URLSearchParams(body)});
    const token=await exchange();const result=await token.json();
    if(wrongVerifier){assert.ok(!token.ok&&!result.access_token,'wrong PKCE verifier unexpectedly accepted');return null;}
    assert.equal(token.status,200,'authorization code exchange failed');
    assert.equal(result.token_type,'Bearer');assert.ok(result.access_token);
    if(checkReplay){const replay=await exchange();assert.ok(!replay.ok,'authorization code reused');}
    return returnResponse?result:result.access_token;
  }
  await authorize(host1,alice,{wrongVerifier:true});
  await authorize(host1,alice,{checkReplay:true});
  const refreshGrant=await authorize(host1,alice,{returnResponse:true});
  assert.ok(refreshGrant.refresh_token,'fixture provider did not issue refresh credential');
  const refreshIdentity=(await verifier.verify(refreshGrant.access_token)).identity;
  const refreshed=await fetch(issuer+'/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'refresh_token',client_id:host1.id,refresh_token:refreshGrant.refresh_token,resource})});
  assert.equal(refreshed.status,200,'authorized refresh');
  const newAccess=(await refreshed.json()).access_token;
  assert.equal((await verifier.verify(newAccess)).identity,refreshIdentity);
  outcomes.refreshGrant=true;
  const a1=await authorize(host1,alice),a2=await authorize(host2,alice),b1=await authorize(host1,bob),
    read=await authorize(readHost,alice),wrong=await authorize(otherHost,alice,{forResource:otherResource}),manageToken=await authorize(manageHost,alice);
  outcomes.pkceAndReplayProtection=true;
  const a1Claim=await verifier.verify(a1),a2Claim=await verifier.verify(a2),b1Claim=await verifier.verify(b1);
  assert.equal(a1Claim.identity,a2Claim.identity);assert.notEqual(a1Claim.identity,b1Claim.identity);
  assert.deepEqual(a1Claim.scopes,[ACCOUNT_SCOPES.read,ACCOUNT_SCOPES.write]);assert.deepEqual((await verifier.verify(read)).scopes,[ACCOUNT_SCOPES.read]);
  assert.deepEqual((await verifier.verify(manageToken)).scopes,[ACCOUNT_SCOPES.manage]);
  await assert.rejects(verifier.verify(wrong),e=>e.code==='invalid_token');
  outcomes.audienceAndIdentityBinding=true;
  const sdk=async token=>{
    const c=new Client({name:'local-provider-qualification',version:'1'});
    activeClients.push(c);
    await c.connect(new StreamableHTTPClientTransport(new URL(resource),{requestInit:{headers:{authorization:'Bearer '+token}}}));
    return c;
  };
  const call=(client,name,args={})=>client.callTool({name,arguments:args});
  const c1=await sdk(a1),c2=await sdk(a2),cB=await sdk(b1),cRead=await sdk(read);
  assert.deepEqual((await call(c1,'get_player_profile')).structuredContent,{kind:'account-profile',readOnly:true,enrolled:false});
  assert.equal((await call(c1,'create_player_profile',{preferences:{goal:'Endgame study',chessComUsername:'FixtureA'},saveConfirmed:true})).structuredContent.version,1);
  const rapid='[White "FixtureA"]\n[Black "Fictional opponent"]\n[Date "2026.10.01"]\n[TimeControl "600+0"]\n[Result "1-0"]\n\n1. e4 {[%clk 0:09:55]} e5 2. Nf3 {[%clk 0:09:49]} Nc6 1-0';
  const blitz='[White "Fictional opponent"]\n[Black "FixtureA"]\n[Date "2026.10.02"]\n[TimeControl "180+0"]\n[Result "1-0"]\n\n1. d4 d5 {[%clk 0:02:48]} 2. c4 e6 {[%clk 0:02:39]} 1-0';
  const saved=(await call(c1,'save_completed_game',{pgn:rapid,completedAndPermitted:true,saveConfirmed:true})).structuredContent.game;
  await call(c1,'save_completed_game',{pgn:blitz,completedAndPermitted:true,saveConfirmed:true});
  assert.deepEqual(saved.clockSeconds,[595,null,589,null]);
  assert.equal((await call(c2,'get_saved_game',{id:saved.id})).structuredContent.id,saved.id);
  assert.equal((await call(c2,'get_player_profile')).structuredContent.profile.preferences.goal,'Endgame study');
  assert.ok((await call(cB,'create_player_profile',{saveConfirmed:true})).structuredContent);
  assert.equal((await call(cB,'list_player_games')).structuredContent.entries.length,0);
  assert.ok((await call(cB,'get_saved_game',{id:saved.id})).isError);
  assert.ok((await cRead.listTools()).tools.every(tool=>tool.annotations.readOnlyHint));
  const report=(await call(c2,'analyze_saved_career',{limit:2,timeClasses:['rapid','blitz'],balanced:true})).structuredContent;
  assert.equal(report.coverage.eligibleGames,2);assert.equal(report.coverage.clockMoves,2);assert.equal(report.rapidVsBlitz.length,1);
  const lesson=(await call(c1,'start_saved_learning',{options:{mode:'beginner'},saveConfirmed:true})).structuredContent;
  assert.equal(lesson.version,1);assert.ok(!JSON.stringify(lesson).includes('oclearn1.'));
  const progress=(await call(c2,'advance_saved_learning',{action:'skip',expectedVersion:1,saveConfirmed:true})).structuredContent;
  assert.equal(progress.version,2);assert.equal((await call(cRead,'resume_saved_learning')).structuredContent.version,2);
  assert.equal((await call(cB,'resume_saved_learning')).structuredContent.saved,false);
  assert.ok((await call(cB,'advance_saved_learning',{action:'next',expectedVersion:2,saveConfirmed:true})).isError);
  outcomes.twoHostsAndTwoUsers=true;
  // Same provider tokens, entirely new resource server and store instance.
  await Promise.all(activeClients.splice(0).map(c=>c.close()));await close(backend);store.close();
  store=openAccountStore(records,{oauthVerifier:verifier,learningService:learning()});
  backend=createProtectedAccountServer({store,management:createManagement(),requestsPerMinute:300,perSubjectRequestsPerMinute:150});await listen(backend);
  const resumed=await sdk(a2);
  assert.equal((await call(resumed,'get_player_profile')).structuredContent.profile.counts.games,2);
  assert.equal((await call(resumed,'resume_saved_learning')).structuredContent.version,2);
  assert.equal((await call(resumed,'get_saved_game',{id:saved.id})).structuredContent.id,saved.id);
  outcomes.durableReconnect=true;
  const revoke=await fetch(issuer+'/oauth2/revoke',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:host2.id,token:a2,token_type_hint:'access_token'})});
  assert.equal(revoke.status,200);
  await assert.rejects(verifier.verify(a2),e=>e.code==='invalid_token');
  await assert.rejects(()=>call(resumed,'get_player_profile'),/401|authorization/i);
  outcomes.providerRevocation=true;
  const hostScope=await store.authenticateOAuth(a1);
  assert.throws(()=>hostScope.exportProfile(),e=>e.code==='insufficient_scope');
  const manage=await store.authenticateOAuth(manageToken,{requiredClientId:manageHost.id});
  assert.equal(manage.exportProfile().records.length,2);
  assert.equal(manage.exportProfile().learning.version,2);
  assert.equal(manage.exportProfile().learning.sealedServiceContinuation,undefined);

  async function managementLogin(userCookie,{tamperState=false}={}){
    const start=await fetch(origin+'/account/manage/sign-in',{redirect:'manual'});
    assert.equal(start.status,303);
    const pending=start.headers.get('set-cookie');
    assert.ok(pending.includes('__Host-OpenChessManagement=')&&pending.includes('Secure')&&pending.includes('HttpOnly')&&pending.includes('SameSite=Lax'));
    const startLocation=start.headers.get('location');
    assert.equal(new URL(startLocation).searchParams.get('code_challenge_method'),'S256');
    const authResponse=await fetch(startLocation,{headers:{cookie:userCookie},redirect:'manual'});
    let location=new URL(authResponse.headers.get('location')??(await authResponse.json()).url,origin);
    if(location.pathname==='/consent'){
      const q=location.searchParams.get('oauth_query')??location.search.slice(1);
      const consent=await fetch(issuer+'/oauth2/consent',{method:'POST',headers:{cookie:userCookie,origin,'content-type':'application/json'},
        body:JSON.stringify({accept:true,scope:ACCOUNT_SCOPES.manage,oauth_query:q})});
      assert.equal(consent.status,200);
      location=new URL((await consent.json()).url);
    }
    assert.equal(location.pathname,'/account/manage/callback');
    assert.equal(location.searchParams.get('iss'),issuer);
    if(tamperState)location.searchParams.set('state','wrong');
    const callback=await fetch(location,{headers:{cookie:pending.split(';')[0]},redirect:'manual'});
    if(tamperState){assert.equal(callback.status,403);return;}
    assert.equal(callback.status,303,'real management callback');
    assert.equal(callback.headers.get('location'),'/account/manage');
    const signed=callback.headers.get('set-cookie');
    assert.notEqual(signed.split(';')[0],pending.split(';')[0]);
    assert.equal((await fetch(location,{headers:{cookie:pending.split(';')[0]},redirect:'manual'})).status,403,'callback replay denied');
    return signed.split(';')[0];
  }
  await managementLogin(alice,{tamperState:true});
  const signed=await managementLogin(alice);
  const page=await fetch(origin+'/account/manage',{headers:{cookie:signed}});
  assert.equal(page.status,200);
  assert.equal(page.headers.get('cache-control'),'no-store, private');
  assert.equal(page.headers.get('x-frame-options'),'DENY');
  const pageHtml=await page.text(),csrf=pageHtml.match(/name="csrf" value="([^"]+)"/)?.[1];
  assert.ok(csrf&&pageHtml.includes('Download my data')&&pageHtml.includes('Delete my profile'));
  if(process.env.OPENCHESS_MANAGEMENT_SCREEN_HTML)writeFileSync(process.env.OPENCHESS_MANAGEMENT_SCREEN_HTML,pageHtml,{mode:0o600});
  const post=(path,{originOverride=origin,csrfOverride=csrf,confirm='',cookie=signed}={})=>fetch(origin+'/account/manage/'+path,
    {method:'POST',redirect:'manual',headers:{origin:originOverride,cookie,'content-type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({csrf:csrfOverride,...(confirm?{confirm}:{})})});
  assert.equal((await post('export',{originOverride:'https://other.example'})).status,403);
  assert.equal((await post('export',{csrfOverride:'wrong'})).status,403);
  const exp=await post('export');assert.equal(exp.status,200);
  assert.match(exp.headers.get('content-disposition'),/attachment/);
  const exported=await exp.json();assert.equal(exported.records.length,2);assert.equal(exported.learning.sealedServiceContinuation,undefined);
  assert.equal((await post('erase',{confirm:'wrong'})).status,400);
  assert.equal((await store.authenticateOAuth(a1)).hasProfile(),true);
  const deleted=await post('erase',{confirm:'DELETE MY OPENCHESS PROFILE'});assert.equal(deleted.status,200);
  assert.match(await deleted.text(),/removed from the current database/);
  assert.equal((await store.authenticateOAuth(a1)).hasProfile(),false);
  assert.equal((await store.authenticateOAuth(b1)).hasProfile(),true);
  assert.equal((await post('export')).status,403,'erased browser session unusable');
  outcomes.scopedManagement=true;outcomes.managementBrowserPkceCsrfAndExport=true;
  console.log(JSON.stringify(outcomes,null,2));
}finally{
  await Promise.all(activeClients.splice(0).map(c=>c.close().catch(()=>{})));
  await close(backend);await close(edge);
  store?.close();authDb.close();rmSync(tmp,{recursive:true,force:true});
}
