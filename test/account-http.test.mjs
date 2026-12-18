import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request as httpRequest} from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {ACCOUNT_SCOPES,createAccountTokenVerifier,bearerToken} from '../src/account-auth.mjs';
import {openAccountStore} from '../src/account-store.mjs';
import {createProtectedAccountServer} from '../src/account-http.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createConsumerLearning} from '../src/consumer-learning.mjs';
import {buildPlayerSkillProfile} from '../src/player-intelligence.mjs';
const issuer='https://identity.example',resource='https://chess.example/account/mcp',endpoint=issuer+'/introspect';
const now=1_800_000_000_000;
const claims={active:true,iss:issuer,aud:resource,sub:'opaque-alice',client_id:'fixture-client',token_type:'Bearer',exp:now/1000+60,
  scope:ACCOUNT_SCOPES.read+' '+ACCOUNT_SCOPES.write};
const config={issuer,resource,introspectionEndpoint:endpoint,clientId:'test-client',clientSecret:'fake:credential',now:()=>now};
const pgn='[White "private-A"]\n[Black "private-B"]\n[Result "1-0"]\n\n1. e4 e5 1-0';
const byCode=code=>e=>e?.code===code;
test('issuer- and audience-bound introspection rejects forged/missing, stale and wrong-scope claims, no arbitrary token decoding',async()=>{
  let response=claims,seen;
  const verifier=createAccountTokenVerifier({...config,fetcher:async(url,opts)=>{
    seen={url,opts};return Response.json(response);
  }});
  const verified=await verifier.verify('fixture-token');
  assert.equal(verified.scopes.length,2);
  assert.equal(verified.identity.length,64);
  assert.equal(verified.expiresAt,(now/1000+60)*1000);
  assert.equal(seen.url,endpoint);
  assert.equal(seen.opts.method,'POST');assert.equal(seen.opts.redirect,'error');
  assert.equal(seen.opts.headers.authorization,'Basic '+Buffer.from('test-client:fake%3Acredential').toString('base64'));
  assert.equal(seen.opts.body.get('token'),'fixture-token');
  assert.equal(seen.opts.body.get('token_type_hint'),'access_token');
  for(const altered of [
    {active:false},{active:'true'},{iss:'https://malicious.example'},{aud:'https://chess.example/mcp'},
    {aud:[resource,'https://wrong.example']},{exp:now/1000},{exp:'123'},{nbf:now/1000+2},{sub:''},{sub:'a\u0000'},
    {scope:'wrong\n'+ACCOUNT_SCOPES.read},{token_type:'DPoP'},{token_type:['Bearer']},{token_type:null},
    {client_id:null},{client_id:'opaque-alice'},{grant_type:'client_credentials'},{cnf:{jkt:'sender-constrained'}},
  ]){
    response={...claims,...altered};
    await assert.rejects(verifier.verify('fixture-token'),byCode('invalid_token'));
  }
  response={...claims,aud:[resource],scope:'unknown profile:read'};assert.deepEqual((await verifier.verify('fixture-token')).scopes,[]);
  response={active:false};
  const unsigned='eyJhbGciOiJub25lIn0.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.';
  await assert.rejects(verifier.verify(unsigned),byCode('invalid_token'));
  assert.throws(()=>bearerToken('Basic dXNlcjpwYXNz'),byCode('invalid_token'));
  assert.throws(()=>bearerToken('Bearer x\ny'),byCode('invalid_token'));
  assert.throws(()=>bearerToken('Bearer x\n'),byCode('invalid_token'));
  assert.throws(()=>createAccountTokenVerifier({...config,introspectionEndpoint:'https://other.example/introspect'}),/pinned issuer/);
  assert.throws(()=>createAccountTokenVerifier({...config,introspectionEndpoint:'http://identity.example/introspect'}),/HTTPS/);
  assert.throws(()=>createAccountTokenVerifier({...config,resource:'https://chess.example'}),/path-qualified/);
});

test('introspection malformed/large/unavailable response fails closed and never exposes provider contents',async()=>{
  for(const fetcher of [
    ()=>Promise.reject(new Error('Private error text')),
    async()=>new Response('private-response',{status:502}),
    async()=>new Response('bad-json',{headers:{'content-type':'application/json'}}),
    async()=>Response.json({...claims,oversized:'x'.repeat(17*1024)}),
  ]){
    const verifier=createAccountTokenVerifier({...config,fetcher});
    await assert.rejects(verifier.verify('fixture-token'),e=>e.code==='auth_unavailable'&&!e.message.includes('Private'));
  }
});
async function runServer(t,server){
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return new URL('http://127.0.0.1:'+server.address().port);
}
async function fixture(t,{learningService=null,skillProfileBuilder=null,...opts}={}){
  const dir=mkdtempSync(join(tmpdir(),'openchess-protected-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let checks=0;
  const tokens=new Map([
    ['client-a-token',claims],['same-player-other-client',{...claims}],['client-b-token',{...claims,sub:'opaque-bob'}],
    ['read-only',{...claims,scope:ACCOUNT_SCOPES.read}],['write-only',{...claims,scope:ACCOUNT_SCOPES.write}],
    ['no-profile-scope',{...claims,scope:'unrelated'}],
  ]);
  const verifier=createAccountTokenVerifier({...config,fetcher:async(url,o)=>{
    checks++;assert.equal(url,endpoint);
    return Response.json(tokens.get(o.body.get('token'))??{active:false});
  }});
  const store=openAccountStore(join(dir,'profiles.sqlite'),{oauthVerifier:verifier,now:()=>now,learningService,skillProfileBuilder});
  t.after(()=>store.close());
  const base=await runServer(t,createProtectedAccountServer({store,...opts}));
  return {base,store,tokens,checks:()=>checks};
}
// The test transport emulates a trusted proxy's preserved public Host header
// over loopback. Node's undici fetch overrides Host. No TLS or real issuer is
// exercised by this adapter.
async function fixedHostFetch(url,init={}){
  return new Promise((resolve,reject)=>{
    const req=httpRequest(url,{method:init.method??'GET',headers:Object.fromEntries(new Headers(init.headers)),signal:init.signal},
      res=>{
        const chunks=[];res.on('data',c=>chunks.push(c));res.once('error',reject);
        res.on('end',()=>resolve(new Response([204,205,304].includes(res.statusCode)?null:Buffer.concat(chunks),
          {status:res.statusCode,headers:res.headers})));
      });
    req.once('error',reject);req.end(init.body??undefined);
  });
}
const header={host:'chess.example','content-type':'application/json',accept:'application/json, text/event-stream'};
const mcpURL=base=>new URL('/account/mcp',base);
async function sdkClient(t,base,token){
  const c=new Client({name:'account-protocol-test',version:'1.0.0'});
  await c.connect(new StreamableHTTPClientTransport(mcpURL(base),{fetch:fixedHostFetch,requestInit:{headers:{host:'chess.example',authorization:'Bearer '+token}}}));
  t.after(()=>c.close());
  return c;
}
const call=(c,name,args={})=>c.callTool({name,arguments:args});
test('real SDK MCP clients, fixture issuer: private scopes, saved games, cross-client continuity, IDOR denied',async t=>{
  const {base,tokens,checks}=await fixture(t);
  const c1=await sdkClient(t,base,'client-a-token');
  const list=(await c1.listTools()).tools;
  assert.ok(list.some(t=>t.name==='create_player_profile'));
  assert.ok(list.every(t=>t._meta.securitySchemes[0].type==='oauth2'));
  assert.ok(list.every(t=>t._meta.ui.visibility.length===1&&t._meta.ui.visibility[0]==='model'&&t._meta['openai/widgetAccessible']===false));
  const profileTool=list.find(t=>t.name==='get_player_profile'),careerTool=list.find(t=>t.name==='analyze_saved_career');
  const insightsUri=list.find(t=>t.name==='show_saved_profile')._meta.ui.resourceUri;
  assert.equal(profileTool._meta.ui.resourceUri,undefined);
  assert.equal(insightsUri,'ui://openchess/account-insights-v1.html');
  assert.equal(careerTool._meta.ui.resourceUri,undefined);
  assert.equal(list.find(t=>t.name==='show_saved_career_overview')._meta.ui.resourceUri,insightsUri);
  const resources=(await c1.listResources()).resources;
  assert.deepEqual(resources.map(r=>r.uri),[insightsUri]);
  const insights=(await c1.readResource({uri:insightsUri})).contents[0];
  assert.equal(insights.mimeType,'text/html;profile=mcp-app');
  assert.deepEqual(insights._meta.ui.csp,{connectDomains:[],resourceDomains:[],frameDomains:[]});
  assert.deepEqual(insights._meta['openai/widgetCSP'].redirect_domains,[]);
  assert.ok(insights.text.includes('ui/initialize'));
  assert.ok(!insights.text.includes('client-a-token'));
  assert.ok(!list.some(t=>/token|export|erase|account_id/i.test(t.name)));
  assert.ok(!list.some(t=>JSON.stringify(t.inputSchema).includes('accountId')));
  assert.deepEqual((await call(c1,'get_player_profile')).structuredContent,{kind:'account-profile',readOnly:true,enrolled:false});
  assert.deepEqual((await call(c1,'show_saved_profile')).structuredContent,{kind:'account-profile',readOnly:true,enrolled:false});
  assert.ok((await call(c1,'create_player_profile',{preferences:{goal:'Practice'},saveConfirmed:false})).isError);
  assert.equal((await call(c1,'create_player_profile',{preferences:{goal:'Practice'},saveConfirmed:true})).structuredContent.version,1);
  const saved=await call(c1,'save_completed_game',{pgn,saveConfirmed:true,completedAndPermitted:true});
  assert.equal(saved.isError,undefined);const game=saved.structuredContent.game;
  assert.equal(game.headers.White,'private-A');
  const c2=await sdkClient(t,base,'same-player-other-client');
  const selectedProfile=await call(c2,'get_player_profile');
  assert.equal(selectedProfile.structuredContent.profile.preferences.goal,'Practice');
  assert.equal(selectedProfile.structuredContent.kind,'account-profile');
  assert.match(selectedProfile.content[0].text,/Saved games: 1/);
  assert.equal((await call(c2,'get_saved_game',{id:game.id})).structuredContent.id,game.id);
  const other=await sdkClient(t,base,'client-b-token');
  await call(other,'create_player_profile',{saveConfirmed:true});
  assert.equal((await call(other,'list_player_games')).structuredContent.entries.length,0);
  const idor=await call(other,'get_saved_game',{id:game.id});assert.ok(idor.isError);assert.ok(!JSON.stringify(idor).includes('private-A'));
  const forbidden=await call(other,'delete_saved_game',{id:game.id,expectedVersion:1,deleteConfirmed:true});assert.ok(forbidden.isError);
  assert.ok((await call(other,'get_player_profile',{accountId:'opaque-alice'})).isError);
  assert.equal((await call(c1,'list_player_games')).structuredContent.entries.length,1);
  const otherResource=(await other.readResource({uri:insightsUri})).contents[0];
  assert.equal(otherResource.text,insights.text);
  assert.ok(!otherResource.text.includes('private-A'));
  const reader=await sdkClient(t,base,'read-only');
  assert.ok((await reader.listTools()).tools.every(tool=>tool.annotations.readOnlyHint));
  assert.equal((await call(reader,'get_player_profile')).structuredContent.profile.preferences.goal,'Practice');
  const n=checks();
  tokens.delete('same-player-other-client');
  await assert.rejects(()=>call(c2,'get_player_profile'),/401|authorization/i);
  assert.ok(checks()>n);
});

test('OAuth discovery and 401/403 challenges are on the exact resource; reject cross-origin, missing bearer, malformed input and insufficient scope',async t=>{
  const {base}=await fixture(t);
  const meta=await fixedHostFetch(new URL('/.well-known/oauth-protected-resource/account/mcp',base),{headers:header});
  assert.equal(meta.status,200);assert.equal(meta.headers.get('cache-control'),'no-store');
  assert.deepEqual(await meta.json(),{resource,authorization_servers:[issuer],scopes_supported:[ACCOUNT_SCOPES.read,ACCOUNT_SCOPES.write],bearer_methods_supported:['header']});
  const post=(headers={},body={jsonrpc:'2.0',method:'tools/list',id:1})=>fixedHostFetch(mcpURL(base),{method:'POST',headers:{...header,...headers},body:JSON.stringify(body)});
  const missing=await post();assert.equal(missing.status,401);
  assert.match(missing.headers.get('www-authenticate'),/resource_metadata="https:\/\/chess.example\/\.well-known\/oauth-protected-resource\/account\/mcp"/);
  const invalid=await post({authorization:'Bearer invalid'});assert.equal(invalid.status,401);
  assert.match(invalid.headers.get('www-authenticate'),/invalid_token/);
  for(const token of ['no-profile-scope','write-only']){
    const restricted=await post({authorization:'Bearer '+token});assert.equal(restricted.status,403);
    assert.match(restricted.headers.get('www-authenticate'),/insufficient_scope/);
  }
  const denied=await post({authorization:'Bearer read-only'},{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'create_player_profile',arguments:{saveConfirmed:true}}});
  assert.equal(denied.status,403);assert.match(denied.headers.get('www-authenticate'),/openchess:profile:write/);
  assert.equal((await post({origin:'https://untrusted.example',authorization:'Bearer client-a-token'})).status,403);
  assert.equal((await post({host:'wrong.example',authorization:'Bearer client-a-token'})).status,403);
  assert.equal((await post({authorization:'Bearer client-a-token'},{pgn:'x'.repeat(66*1024)})).status,413);
  assert.equal((await post({authorization:'Bearer client-a-token'},[])).status,400);
  assert.equal((await fixedHostFetch(mcpURL(base),{headers:header})).status,401);
});
test('the separate anonymous service remains functional without credentials and exposes no account APIs',async t=>{
  const base=await runServer(t,createConsumerHttp());
  const c=new Client({name:'anonymous-check',version:'1.0.0'});
  await c.connect(new StreamableHTTPClientTransport(new URL('/mcp',base)));
  t.after(()=>c.close());
  const list=await c.listTools();
  assert.ok(list.tools.some(x=>x.name==='review_completed_game'));
  assert.ok(!list.tools.some(x=>/(player_profile|saved_game|account|repertoire_line)/.test(x.name)));
  assert.equal((await fetch(new URL('/account/mcp',base))).status,404);
});

test('authenticated lesson actions and career reports remain account-bound in real MCP SDK sessions',async t=>{
  const learningService=createConsumerLearning({secret:'private-account-fixture-secret'.repeat(2),now:()=>now,sessionTtlDays:730});
  const {base}=await fixture(t,{learningService,perSubjectRequestsPerMinute:100});
  const [a,b,same,read]=await Promise.all([
    sdkClient(t,base,'client-a-token'),sdkClient(t,base,'client-b-token'),
    sdkClient(t,base,'same-player-other-client'),sdkClient(t,base,'read-only'),
  ]);
  await call(a,'create_player_profile',{preferences:{chessComUsername:'FixturePlayer'},saveConfirmed:true});
  await call(b,'create_player_profile',{preferences:{chessComUsername:'FixturePlayer'},saveConfirmed:true});
  const lessonResult=await call(a,'start_saved_learning',{options:{mode:'beginner'},saveConfirmed:true});
  const lesson=lessonResult.structuredContent;
  const plain=lessonResult.content[0].text;
  assert.ok(plain.includes(lesson.positions[0].fen));
  assert.match(plain,/Choice 0: e1/);assert.match(plain,/action:answer/);assert.match(plain,/Current saved version: 1/);
  assert.doesNotMatch(JSON.stringify(lessonResult),/oclearn1\.|client-a-token|fixture-only/);
  assert.equal(lesson.saved,true);assert.equal(lesson.version,1);assert.ok(!JSON.stringify(lesson).includes('oclearn1.'));
  assert.equal(lesson.kind,'learning-step');assert.equal(lesson.readOnly,true);
  assert.deepEqual(lesson.positions,lesson.learning.positions);
  assert.deepEqual(lesson.interaction,lesson.learning.interaction);
  assert.equal((await call(same,'resume_saved_learning')).structuredContent.version,1);
  const unavailable=(await call(b,'resume_saved_learning')).structuredContent;
  assert.equal(unavailable.saved,false);assert.equal(unavailable.kind,'account-learning-unavailable');
  assert.equal(unavailable.readOnly,true);
  assert.ok((await call(b,'advance_saved_learning',{action:'skip',expectedVersion:1,saveConfirmed:true})).isError);
  assert.ok((await call(a,'advance_saved_learning',{action:'skip',expectedVersion:1,session:'copied-token',saveConfirmed:true})).isError);
  const advance=await call(same,'advance_saved_learning',{action:'skip',expectedVersion:1,saveConfirmed:true});
  assert.ok(!advance.isError);assert.equal(advance.structuredContent.version,2);
  assert.ok((await call(a,'advance_saved_learning',{action:'next',expectedVersion:1,saveConfirmed:true})).isError);
  assert.equal((await call(read,'resume_saved_learning')).structuredContent.version,2);
  const tools=(await read.listTools()).tools;
  assert.ok(!tools.some(t=>t.name==='advance_saved_learning'));
  assert.ok(tools.some(t=>t.name==='plan_saved_learning'));
  assert.ok(tools.every(t=>t._meta.ui.visibility[0]==='model'&&t._meta['openai/widgetAccessible']===false));
  const lessonUri=tools.find(t=>t.name==='resume_saved_learning')._meta.ui.resourceUri;
  assert.equal(lessonUri,'ui://openchess/account-learning-v1.html');
  assert.ok((await read.listResources()).resources.some(r=>r.uri===lessonUri));
  const board=(await read.readResource({uri:lessonUri})).contents[0];
  assert.equal(board.mimeType,'text/html;profile=mcp-app');
  assert.deepEqual(board._meta.ui.csp,{connectDomains:[],resourceDomains:[],frameDomains:[]});
  assert.equal(board.text,(await b.readResource({uri:lessonUri})).contents[0].text);
  assert.ok(!board.text.includes('client-a-token'));
  const lessonTool=(await a.listTools()).tools.find(t=>t.name==='advance_saved_learning');
  assert.equal(lessonTool._meta.ui.resourceUri,lessonUri);
  assert.deepEqual(lessonTool._meta.ui.visibility,['model']);
  assert.equal(lessonTool._meta['openai/widgetAccessible'],false);
  const evidence=(await call(a,'get_saved_learning_evidence')).structuredContent;
  assert.equal(evidence.kind,'learning-evidence');assert.equal(evidence.readOnly,true);
  assert.match(evidence.limitation,/not proof of independent performance/);
  assert.equal(evidence.independentFirstAttempts,evidence.latestEvidence.independentFirstAttempts);
  assert.ok(!JSON.stringify(await call(a,'get_saved_learning_evidence')).includes('oclearn1.'));
  const rapid='[White "FixturePlayer"]\n[Black "Opponent"]\n[Date "2026.10.01"]\n[TimeControl "600+0"]\n[Result "1-0"]\n\n1. e4 {[%clk 0:09:55]} e5 2. Nf3 {[%clk 0:09:49]} Nc6 1-0';
  const blitz='[White "Opponent"]\n[Black "FixturePlayer"]\n[Date "2026.10.02"]\n[TimeControl "180+0"]\n[Result "1-0"]\n\n1. d4 d5 {[%clk 0:02:48]} 2. c4 e6 {[%clk 0:02:39]} 1-0';
  for(const data of [rapid,blitz])assert.ok(!(await call(a,'save_completed_game',{pgn:data,completedAndPermitted:true,saveConfirmed:true})).isError);
  const report=await call(same,'analyze_saved_career',{timeClasses:['rapid','blitz'],balanced:true,limit:2});
  assert.ok(!report.isError,JSON.stringify(report));
  assert.equal(report.structuredContent.coverage.eligibleGames,2);
  assert.equal(report.structuredContent.coverage.clockMoves,2);
  assert.equal(report.structuredContent.coverage.engineMoves,0);
  assert.equal(report.structuredContent.rapidVsBlitz.length,1);
  assert.equal(report.structuredContent.savedCollection.totalSaved,2);
  assert.equal(report.structuredContent.readOnly,true);
  assert.match(report.content[0].text,/2 eligible saved games/);
  assert.match(report.content[0].text,/Rapid versus blitz/);
  const unrelated=await call(b,'analyze_saved_career',{player:'FixturePlayer'});
  assert.equal(unrelated.structuredContent.coverage.eligibleGames,0);
  assert.equal(unrelated.structuredContent.savedCollection.totalSaved,0);
});

test('actual authenticated skill tool consumes only saved service-graded diagnostic actions and never another profile',async t=>{
  const service=createConsumerLearning({secret:'skill-evidence-fixture-secret'.repeat(2),now:()=>now,sessionTtlDays:730});
  const {base}=await fixture(t,{learningService:service,skillProfileBuilder:buildPlayerSkillProfile,perSubjectRequestsPerMinute:100});
  const a=await sdkClient(t,base,'client-a-token'),same=await sdkClient(t,base,'same-player-other-client'),b=await sdkClient(t,base,'client-b-token');
  await call(a,'create_player_profile',{saveConfirmed:true});
  await call(b,'create_player_profile',{saveConfirmed:true});
  const step=(await call(a,'start_saved_learning',{options:{mode:'diagnostic',focus:'beginner'},saveConfirmed:true})).structuredContent;
  assert.equal(step.interaction.type,'choice');
  const answered=await call(a,'advance_saved_learning',{action:'answer',answer:step.interaction.choices[0].id,expectedVersion:step.version,saveConfirmed:true});
  assert.ok(!answered.isError,JSON.stringify(answered));
  // A live diagnostic correctly withholds results until completion. Continue
  // through its actual approved state machine; skip remaining fixture items.
  let current=answered.structuredContent;
  for(let i=0;i<60&&current.title!=='Diagnostic complete';i++){
    const next=await call(a,'advance_saved_learning',{action:current.interaction.type==='next'?'next':'skip',expectedVersion:current.version,saveConfirmed:true});
    assert.ok(!next.isError,JSON.stringify(next));current=next.structuredContent;
  }
  assert.equal(current.title,'Diagnostic complete');
  const profile=(await call(same,'get_player_skill_profile')).structuredContent;
  assert.equal(profile.kind,'player-skill-profile');
  assert.equal(profile.coverage.assessmentAttempts,1);
  assert.ok(profile.dimensions.every(d=>d.assessment.estimatePct===null));
  const other=(await call(b,'get_player_skill_profile')).structuredContent;
  assert.equal(other.coverage.assessmentAttempts,0);
  assert.ok((await call(a,'get_player_skill_profile',{learningEvidence:{assessmentFirstAttempts:100,assessmentFirstCorrect:100}})).isError);
  assert.ok(!JSON.stringify(profile).includes('oclearn1.'));
});
