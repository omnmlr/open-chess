// A small OAuth client for a human-only management browser route. It is not
// an authorization server. Only a separately registered confidential client
// may use manage scope; the issuer remains responsible for account login.
import {createHash,randomBytes} from 'node:crypto';
import {createReadStream,closeSync,mkdtempSync,openSync,rmSync,writeSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pipeline} from 'node:stream/promises';
import {ACCOUNT_SCOPES,bearerToken} from './account-auth.mjs';
import {managementPage} from './account-management-view.mjs';

const ROOT='/account/manage',CALLBACK=ROOT+'/callback';
const COOKIE='__Host-OpenChessManagement',SESSION_TTL=10*60_000,PENDING_TTL=5*60_000,MAX_PENDING=64,MAX_SIGNED=64,MAX_FORM=4096;
// A public sign-in initiation allocates state before a user is authenticated.
// Bound creation globally rather than trusting client-supplied or forwarded IP.
const START_BURST=4,STARTS_PER_MINUTE=12,START_RETRY_SECONDS=Math.ceil(60/STARTS_PER_MINUTE);
class ManagementCapacityError extends Error{}
const random=()=>randomBytes(32).toString('base64url');
const hash=v=>createHash('sha256').update(v).digest('hex');
const cookiePattern=/^[A-Za-z0-9_-]{43}$/;
const simple=v=>typeof v==='string'&&v.length>0&&v.length<=1024&&!/[\u0000-\u0020\u007f-\u009f]/u.test(v);
const secretForm=v=>new URLSearchParams([['',v]]).toString().slice(1);
const headers={
  'cache-control':'no-store, private','pragma':'no-cache','x-content-type-options':'nosniff',
  'referrer-policy':'no-referrer','x-frame-options':'DENY','permissions-policy':'camera=(), microphone=(), geolocation=()',
  'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
function cookie(req){
  const items=(req.headers.cookie??'').split(';').map(x=>x.trim());
  const matches=items.filter(x=>x.startsWith(COOKIE+'='));
  if(matches.length!==1)return null;
  const raw=matches[0].slice(COOKIE.length+1);
  return cookiePattern.test(raw)?raw:null;
}
function cookieHeader(value,ttl){
  return COOKIE+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+Math.floor(ttl/1000);
}
function html(res,status,params={},extra={}){
  if(res.destroyed||res.headersSent)return;
  res.writeHead(status,{...headers,'content-type':'text/html; charset=utf-8',...extra});res.end(managementPage(params));
}
function redirect(res,url,extra={}){
  if(res.destroyed||res.headersSent)return;
  res.writeHead(303,{...headers,location:url,...extra});res.end();
}
function pinned(value,origin){
  let u;try{u=new URL(value);}catch{throw new TypeError('Configure a pinned HTTPS management provider endpoint.');}
  if(u.origin!==origin||u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.href!==value)
    throw new TypeError('Management provider endpoints must be exact HTTPS URLs on the configured issuer origin.');
  return u;
}
async function form(req){
  if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers['content-type']??'')||
    req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'||Number(req.headers['content-length']??0)>MAX_FORM)
    throw Error('Invalid form.');
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>MAX_FORM)throw Error('Invalid form.');chunks.push(chunk);}
  return new URLSearchParams(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
async function tokenResult(response){
  if(!response.ok||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')||!response.body)
    {await response.body?.cancel();throw Error('Provider exchange failed.');}
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
    if(size>16384){await reader.cancel();throw Error('Provider exchange failed.');}chunks.push(value);}}
  finally{reader.releaseLock();}
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  if(typeof data.token_type!=='string'||data.token_type.toLowerCase()!=='bearer'||typeof data.access_token!=='string')
    throw Error('Provider exchange failed.');
  return bearerToken('Bearer '+data.access_token);
}

/** Optional direct owner route, served only behind the same reviewed HTTPS
 * host. Short-lived state and bearer stay server-side and are not persisted. */
export function createAccountManagement({store,clientId,clientSecret,authorizationEndpoint,tokenEndpoint,revocationEndpoint,
  fetcher=globalThis.fetch,now=Date.now,exportDirectory=tmpdir()}={}){
  const oauth=store?.oauthMetadata,issuer=oauth?.metadata?.authorization_servers?.[0],resource=oauth?.resource;
  if(typeof store?.authenticateOAuth!=='function'||!issuer||!resource||!simple(clientId)||!simple(clientSecret)||typeof fetcher!=='function'||typeof now!=='function')
    throw new TypeError('Configure a dedicated management OAuth client and provider.');
  const origin=new URL(resource).origin,issuerOrigin=new URL(issuer).origin,redirectUri=origin+CALLBACK;
  const authorization=pinned(authorizationEndpoint,issuerOrigin),token=pinned(tokenEndpoint,issuerOrigin),
    revoke=revocationEndpoint===undefined?null:pinned(revocationEndpoint,issuerOrigin);
  const basic='Basic '+Buffer.from(secretForm(clientId)+':'+secretForm(clientSecret)).toString('base64');
  const sessions=new Map();let active=0,starts=START_BURST,lastStart=now();
  function takeStart(){
    const time=now();if(time>lastStart){starts=Math.min(START_BURST,starts+(time-lastStart)*STARTS_PER_MINUTE/60_000);lastStart=time;}
    if(starts<1)return false;starts--;return true;
  }
  const countKind=kind=>{let n=0;for(const s of sessions.values())if(s.kind===kind)n++;return n;};
  function expire(){const time=now();for(const [key,session] of sessions)if(session.expires<=time)sessions.delete(key);}
  function clear(sessionKey){if(sessionKey)sessions.delete(sessionKey);}
  function add(session,ttl){
    if(countKind(session.kind)>=(session.kind==='pending'?MAX_PENDING:MAX_SIGNED))throw new ManagementCapacityError('Management service busy.');
    const raw=random();sessions.set(hash(raw),{...session,expires:now()+ttl});return raw;
  }
  async function provider(url,body){
    return fetcher(url.href,{method:'POST',redirect:'error',signal:AbortSignal.timeout(3500),
      headers:{authorization:basic,'content-type':'application/x-www-form-urlencoded',accept:'application/json'},body:new URLSearchParams(body)});
  }
  async function revokeToken(access){
    if(!revoke||!access)return;
    try{const r=await provider(revoke,{token:access,token_type_hint:'access_token'});await r.body?.cancel();}catch{/* local logout succeeds; provider revoke not guaranteed */}
  }
  async function authenticate(access){
    const player=await store.authenticateOAuth(access,{requiredClientId:clientId});
    // A dedicated human client must not act as an assistant client.
    if(!player.scopes.includes(ACCOUNT_SCOPES.manage)||player.scopes.includes(ACCOUNT_SCOPES.read)||player.scopes.includes(ACCOUNT_SCOPES.write))
      throw Error('Wrong management scope.');
    return {player,snapshot:player.managementSnapshot()};
  }
  const paths=new Set([ROOT,ROOT+'/sign-in',CALLBACK,ROOT+'/export',ROOT+'/erase',ROOT+'/sign-out']);
  const matches=req=>typeof req.url==='string'&&(req.url===ROOT||req.url.startsWith(ROOT+'/')||req.url.startsWith(ROOT+'?'));
  async function handle(req,res){
    if(active>=4)return html(res,429,{message:'Management is busy. Try again shortly.'},{'retry-after':'30'});
    active++;
    try{
      expire();
      if(req.headers.host!==new URL(origin).host||!matches(req)||req.url.length>4096)
        return html(res,403,{message:'This request could not be authorized.'});
      const url=new URL(req.url,origin);
      if(!paths.has(url.pathname)||url.pathname!==CALLBACK&&url.search||url.origin!==origin)
        return html(res,404,{message:'Page not found.'});
      const raw=cookie(req),key=raw?hash(raw):null,session=key?sessions.get(key):null;
      if(req.method==='GET'&&url.pathname===ROOT+'/sign-in'){
        // Rate-limit only new OAuth initiations, not callbacks or signed-in
        // users' management actions. Keep pending and authenticated quotas
        // separate so anonymous starts cannot consume signed-in capacity.
        if(!takeStart())return html(res,429,{message:'Too many sign-in starts. Try again shortly.'},{'retry-after':String(START_RETRY_SECONDS)});
        if(countKind('pending')-(session?.kind==='pending'?1:0)>=MAX_PENDING){
          const earliest=Math.min(...[...sessions.values()].filter(s=>s.kind==='pending').map(s=>s.expires));
          return html(res,429,{message:'Sign-in is temporarily busy. Try again shortly.'},{'retry-after':String(Math.max(START_RETRY_SECONDS,Math.ceil((earliest-now())/1000)))});
        }
        clear(key);
        const state=random(),verifier=random(),newRaw=add({kind:'pending',state,verifier},PENDING_TTL),u=new URL(authorization);
        u.search=new URLSearchParams({client_id:clientId,response_type:'code',redirect_uri:redirectUri,scope:ACCOUNT_SCOPES.manage,
          resource,state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'});
        return redirect(res,u.href,{'set-cookie':cookieHeader(newRaw,PENDING_TTL)});
      }
      if(req.method==='GET'&&url.pathname===CALLBACK){
        // Consume state exactly once; require issuer identifier per RFC 9207.
        clear(key);
        const values=name=>url.searchParams.getAll(name),state=values('state'),code=values('code'),iss=values('iss');
        if(session?.kind!=='pending'||state.length!==1||state[0]!==session.state||code.length!==1||!simple(code[0])||
          iss.length!==1||iss[0]!==issuer||url.searchParams.has('error'))
          return html(res,403,{message:'Sign-in could not be verified. Start again.'},{'set-cookie':cookieHeader('',0)});
        let access;
        try{
          access=await tokenResult(await provider(token,{grant_type:'authorization_code',code:code[0],redirect_uri:redirectUri,
            code_verifier:session.verifier,resource}));
          const {snapshot}=await authenticate(access);
          const newRaw=add({kind:'signed-in',access,profileKey:snapshot.profileKey,csrf:random()},SESSION_TTL);
          return redirect(res,ROOT,{'set-cookie':cookieHeader(newRaw,SESSION_TTL)});
        }catch(e){
          await revokeToken(access);
          if(e instanceof ManagementCapacityError)return html(res,429,{message:'Management sign-in capacity is busy. Try again shortly.'},{'retry-after':'60','set-cookie':cookieHeader('',0)});
          return html(res,403,{message:'Sign-in could not be verified. Start again.'},{'set-cookie':cookieHeader('',0)});
        }
      }
      if(req.method==='GET'&&url.pathname===ROOT){
        if(session?.kind!=='signed-in')return html(res,200);
        try{const {snapshot}=await authenticate(session.access);
          if(snapshot.profileKey!==session.profileKey)throw Error('Profile changed.');
          return html(res,200,{csrf:session.csrf,profile:snapshot.profile});
        }catch{clear(key);return html(res,401,{message:'Your management session ended. Sign in again.'},{'set-cookie':cookieHeader('',0)});}
      }
      if(req.method!=='POST'||![ROOT+'/export',ROOT+'/erase',ROOT+'/sign-out'].includes(url.pathname))
        return html(res,405,{message:'Unsupported request.'});
      if(req.headers.origin!==origin||session?.kind!=='signed-in')
        return html(res,403,{message:'Sign in again to manage your profile.'});
      let payload;
      const watchdog=setTimeout(()=>req.destroy(),3500);
      try{payload=await form(req);}catch{return html(res,400,{message:'Invalid form.'});}
      finally{clearTimeout(watchdog);}
      const csrf=payload.getAll('csrf'),confirmation=payload.getAll('confirm');
      if(sessions.get(key)!==session||session.expires<=now()||csrf.length!==1||csrf[0]!==session.csrf||
        [...payload.keys()].some(k=>!['csrf','confirm'].includes(k)))
        return html(res,403,{message:'This request could not be authorized.'});
      if(url.pathname===ROOT+'/sign-out'){
        clear(key);await revokeToken(session.access);
        return redirect(res,ROOT,{'set-cookie':cookieHeader('',0)});
      }
      let player,snapshot;
      try{({player,snapshot}=await authenticate(session.access));if(snapshot.profileKey!==session.profileKey||sessions.get(key)!==session||session.expires<=now())throw Error('Profile changed.');}
      catch{clear(key);return html(res,401,{message:'Your management session ended. Sign in again.'},{'set-cookie':cookieHeader('',0)});}
      if(!snapshot.enrolled)return html(res,404,{csrf:session.csrf,message:'No saved profile to manage.'});
      if(url.pathname===ROOT+'/erase'){
        if(confirmation.length!==1||confirmation[0]!=='DELETE MY OPENCHESS PROFILE')
          return html(res,400,{profile:snapshot.profile,csrf:session.csrf,message:'Type the confirmation phrase exactly to delete.'});
        player.eraseProfile({confirm:confirmation[0]});
        clear(key);await revokeToken(session.access);
        return html(res,200,{deleted:true},{'set-cookie':cookieHeader('',0)});
      }
      // Snapshot to a private temporary file; never aggregate the entire
      // history into a per-request string or hold a DB lock while a browser
      // downloads over a slow connection. Remove on completion or disconnect.
      const dir=mkdtempSync(join(exportDirectory,'openchess-export-'));
      try{
        const path=join(dir,'profile.json'),fd=openSync(path,'wx',0o600);
        try{player.writeProfileExport(chunk=>{const bytes=Buffer.from(chunk);let offset=0;while(offset<bytes.length)offset+=writeSync(fd,bytes,offset,bytes.length-offset);});}
        finally{closeSync(fd);}
        if(res.destroyed)return;
        const fdRead=openSync(path,'r');
        // On Unix unlink before writing response headers. The open FD retains
        // the snapshot, while a slow reader or process crash cannot leave its
        // name in storage. On Windows the final cleanup follows stream close.
        try{if(process.platform!=='win32')rmSync(dir,{recursive:true,force:true});}
        catch(e){closeSync(fdRead);throw e;}
        const stream=createReadStream(path,{fd:fdRead,autoClose:true});
        res.writeHead(200,{...headers,'content-type':'application/json; charset=utf-8','content-disposition':'attachment; filename="openchess-profile.json"'});
        const deadline=setTimeout(()=>res.destroy(),60_000);
        try{await pipeline(stream,res);}finally{clearTimeout(deadline);stream.destroy();}
      }finally{rmSync(dir,{recursive:true,force:true});}
    }catch{return html(res,503,{message:'Management is temporarily unavailable. Try again.'});}
    finally{active--;}
  }
  return Object.freeze({matches,handle,close(){sessions.clear();}});
}
