import {createHash} from 'node:crypto';

/** A resource server, not an identity provider. Never decode an unsigned JWT. */
export const ACCOUNT_SCOPES=Object.freeze({
  read:'openchess:profile:read',
  write:'openchess:profile:write',
  manage:'openchess:profile:manage',
});

export class AccountError extends Error{
  constructor(code,message){super(message);this.name='AccountError';this.code=code;}
}
const fail=(code,message)=>{throw new AccountError(code,message);};
const invalidToken=()=>fail('invalid_token','A valid OpenChess access token is required.');
const unavailable=()=>fail('auth_unavailable','Account authorization is temporarily unavailable.');
const tokenPattern=/^[A-Za-z0-9._~+/-]+=*$(?![\s\S])/;
export function bearerToken(value){
  if(typeof value!=='string'||value.length>4096+7)return invalidToken();
  const m=/^Bearer ([^ ]+)$/i.exec(value);
  if(!m||!tokenPattern.test(m[1])||m[1].length<1)return invalidToken();
  return m[1];
}
function httpsUrl(value,name,{path=false}={}){
  let url;
  try{url=new URL(value);}catch{throw new TypeError(name+' must be an exact HTTPS URL.');}
  if(url.protocol!=='https:'||url.username||url.password||url.hash||url.search||
    url.href!==value&&url.href!==value+'/'||(!path&&url.pathname!=='/'))
    throw new TypeError(name+' must be an exact HTTPS URL.');
  return url;
}
const formEncode=(value)=>new URLSearchParams([['',value]]).toString().slice(1);
const allowedText=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\u0000-\u0020\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(v);
const validTime=t=>Number.isSafeInteger(t)&&t>=0;
export function identityDigest(issuer,subject){
  // This digest is pseudonymous, not anonymous. It must stay in the account DB.
  if(!allowedText(issuer,512)||!allowedText(subject,512))return invalidToken();
  return createHash('sha256').update(JSON.stringify([issuer,subject])).digest('hex');
}
export function createAccountTokenVerifier({issuer,resource,introspectionEndpoint,clientId,clientSecret,
  managementClientId,fetcher=globalThis.fetch,now=Date.now,timeoutMs=3500}={}){
  httpsUrl(issuer,'issuer',{path:true});
  const resourceUrl=httpsUrl(resource,'resource',{path:true});
  const endpoint=httpsUrl(introspectionEndpoint,'introspectionEndpoint',{path:true});
  if(endpoint.origin!==new URL(issuer).origin)
    throw new TypeError('The introspection endpoint must be on the operator-pinned issuer origin.');
  if(!allowedText(clientId,256)||!allowedText(clientSecret,1024)||
      managementClientId!==undefined&&(!allowedText(managementClientId,512)||managementClientId===clientId)||
      !Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000||typeof fetcher!=='function')
    throw new TypeError('Configure an authenticated introspection client and a bounded timeout.');
  if(resourceUrl.pathname==='/'||resourceUrl.href!==resource)throw new TypeError('Use an exact path-qualified MCP resource URL.');
  const metadataUrl=resourceUrl.origin+'/.well-known/oauth-protected-resource'+resourceUrl.pathname;
  const metadata=Object.freeze({
    resource,authorization_servers:Object.freeze([issuer]),
    // Human-only management is not a discoverable MCP scope. The initial
    // challenge requests read; a write action can ask for read + write.
    scopes_supported:Object.freeze([ACCOUNT_SCOPES.read,ACCOUNT_SCOPES.write]),
    bearer_methods_supported:Object.freeze(['header']),
  });
  const auth='Basic '+Buffer.from(formEncode(clientId)+':'+formEncode(clientSecret)).toString('base64');
  const challenge=(error,scope)=>'Bearer resource_metadata="'+metadataUrl+'"'+
    (error?', error="'+error+'"':'')+(scope?', scope="'+scope+'"':'');
  async function verify(token){
    if(typeof token!=='string'||token.length>4096||!tokenPattern.test(token))return invalidToken();
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    let data;
    try{
      const response=await fetcher(endpoint.href,{
        method:'POST',redirect:'error',signal:controller.signal,
        headers:{authorization:auth,accept:'application/json','content-type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({token,token_type_hint:'access_token'}),
      });
      if(!response.ok||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')||
          Number(response.headers.get('content-length')??0)>16384||!response.body)
        {await response.body?.cancel();return unavailable();}
      const reader=response.body.getReader();let size=0;const chunks=[];
      try{
        while(true){
          const {done,value}=await reader.read();if(done)break;
          size+=value.byteLength;
          if(size>16384){await reader.cancel();return unavailable();}
          chunks.push(value);
        }
      }finally{reader.releaseLock();}
      data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    }catch{return unavailable();}
    finally{clearTimeout(timer);}
    const current=now();
    if(!validTime(current))return unavailable();
    if(!data||Array.isArray(data)||typeof data!=='object'||
      data.active!==true||data.iss!==issuer||!allowedText(data.sub,512)||!allowedText(data.client_id,512)||
      data.sub===data.client_id||data.grant_type==='client_credentials'||data.cnf!==undefined&&data.cnf!==null||
      (data.aud!==resource&&!(Array.isArray(data.aud)&&data.aud.length===1&&data.aud[0]===resource))||
      ((typeof data.token_type!=='string'||data.token_type.toLowerCase()!=='bearer'))||
      !Number.isSafeInteger(data.exp)||data.exp<=0||data.exp>Number.MAX_SAFE_INTEGER/1000||
      data.exp*1000<=current||
      data.nbf!==undefined&&(!Number.isSafeInteger(data.nbf)||data.nbf<0||data.nbf*1000>current)||
      typeof data.scope!=='string'||data.scope.length>2048||
      !/^[\x21\x23-\x5b\x5d-\x7e]+(?: [\x21\x23-\x5b\x5d-\x7e]+)*$/.test(data.scope))
      return invalidToken();
    const all=new Set(data.scope.split(' '));
    // Management is denied unless a separately registered human client is
    // explicitly configured. Neither missing configuration nor overbroad
    // introspection grants can pass management to an assistant client.
    const human=managementClientId!==undefined&&data.client_id===managementClientId;
    const scopes=(human?[ACCOUNT_SCOPES.manage]:[ACCOUNT_SCOPES.read,ACCOUNT_SCOPES.write]).filter(scope=>all.has(scope));
    // The operator's AS must issue these scopes only to human-delegated grants.
    // Introspection profile deliberately requires issuer, subject, client ID,
    // bearer type, exact resource, expiry and scopes, even though RFC 7662 lists some as optional.
    return Object.freeze({identity:identityDigest(issuer,data.sub),clientId:data.client_id,expiresAt:data.exp*1000,scopes:Object.freeze(scopes)});
  }
  return Object.freeze({verify,metadata,metadataUrl,challenge,resource});
}
