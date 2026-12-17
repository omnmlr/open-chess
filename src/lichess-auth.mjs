import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const ORIGIN = 'https://lichess.org';
const CLIENT_ID = 'openchess-cli';
const AGENT = 'OpenChess (https://github.com/omnmlr/open-chess)';
const PATH = '/openchess/lichess/callback';
const SCOPE = Object.freeze(['study:read', 'study:write']);
const BOT_SCOPE=Object.freeze(['bot:play']);
const TOKEN = /^[A-Za-z0-9_]{1,1024}$/;
const ACCOUNT = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_REPLY = 32 * 1024;
const MSG = Object.freeze({
  BAD_INPUT: 'Lichess authorization requires a valid expected account and local operator callback.',
  BAD_TOKEN: 'The Lichess authorization credential is invalid.',
  NOT_BOT: 'This workflow requires an existing Lichess BOT account; OpenChess does not upgrade accounts.',
  BOT_SCOPE_MISMATCH: 'Use a credential scoped to exactly bot:play.',
  BAD_RESPONSE: 'Lichess returned an unexpected authorization response.',
  NETWORK: 'Lichess authorization could not reach the official endpoint.',
  REJECTED: 'Lichess did not accept the authorization request.',
  ACCOUNT_MISMATCH: 'The authorized Lichess account is not the expected account.',
  SCOPE_MISMATCH: 'Use a credential scoped to exactly study:read and study:write.',
  TIMEOUT: 'The Lichess authorization did not finish in time.',
  ABORTED: 'Lichess authorization was cancelled.',
  DENIED: 'The operator did not grant Lichess authorization.',
  LOOPBACK: 'Could not start the local Lichess authorization callback.',
  PRESENT: 'Could not present the Lichess authorization link to the local operator.'
});

export class LichessAuthError extends Error {
  constructor(code) {
    super(MSG[code] ?? 'Lichess authorization failed.');
    this.name = 'LichessAuthError';
    this.code = code;
  }
}

const fail = code => { throw new LichessAuthError(code); };
const random = () => randomBytes(32).toString('base64url');
const callbackURI = port => 'http://127.0.0.1:' + port + PATH;
const validAccount = value => typeof value === 'string' && ACCOUNT.test(value);
const validToken = value => typeof value === 'string' && TOKEN.test(value);

function sameState(expected, received) {
  if (typeof received !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(received)) return false;
  return timingSafeEqual(Buffer.from(expected, 'ascii'), Buffer.from(received, 'ascii'));
}
function deadline(external, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = external ? AbortSignal.any([external, timeout]) : timeout;
  const reason = () => external?.aborted ? 'ABORTED' : 'TIMEOUT';
  return { signal, reason };
}

async function bounded(value,signal){
  if(signal.aborted)throw new Error('cancelled');
  let abort;
  const rejectOnAbort=new Promise((_,reject)=>{
    abort=()=>reject(new Error('cancelled'));
    signal.addEventListener('abort',abort,{once:true});
  });
  try{return await Promise.race([value,rejectOnAbort]);}
  finally{signal.removeEventListener('abort',abort);}
}
const discard=body=>{if(body)void Promise.resolve().then(()=>body.cancel()).catch(()=>{});};
async function json(path, { fetchImpl, signal, reason, options }) {
  if (signal.aborted) fail(reason());
  let response;
  try {
    response = await bounded(fetchImpl(ORIGIN + path, {
      ...options, credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
      headers: { 'User-Agent': AGENT, Accept: 'application/json', ...options.headers }
    }),signal);
  } catch {
    fail(signal.aborted ? reason() : 'NETWORK');
  }
  if (signal.aborted) fail(reason());
  if (!response || response.redirected || (response.url && response.url !== ORIGIN + path)) {
    discard(response?.body);
    fail('BAD_RESPONSE');
  }
  if (!response.ok) {
    discard(response.body);
    fail('REJECTED');
  }
  const kind = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  const length = response.headers.get('content-length');
  if (kind !== 'application/json' || !response.body || (length && (!/^\d+$/.test(length) || Number(length) > MAX_REPLY))) {
    discard(response.body);
    fail('BAD_RESPONSE');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let data = '', bytes = 0;
  try {
    for (;;) {
      const {done,value} = await bounded(reader.read(),signal);
      if (signal.aborted) fail(reason());
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_REPLY) fail('BAD_RESPONSE');
      data += decoder.decode(value, {stream:true});
    }
    data += decoder.decode();
    return { body: JSON.parse(data), headers: response.headers };
  } catch (e) {
    if (signal.aborted) fail(reason());
    if (e instanceof LichessAuthError) throw e;
    fail('BAD_RESPONSE');
  } finally {
    discard(reader);
  }
}

/** Read only the authenticated public account id and the narrow scope header. */
async function accountPreflight({accessToken,expectedAccount,fetchImpl=globalThis.fetch,signal}={},bot=false) {
  if (!validAccount(expectedAccount) || typeof fetchImpl !== 'function') fail('BAD_INPUT');
  if (!validToken(accessToken)) fail('BAD_TOKEN');
  const over = deadline(signal, 8000);
  const {body,headers} = await json('/api/account',{
    fetchImpl, ...over,
    options: {method:'GET', headers:{Authorization:'Bearer '+accessToken}}
  });
  if (!body || !validAccount(body.id) || !validAccount(body.username) ||
      body.id.toLowerCase() !== body.username.toLowerCase()) fail('BAD_RESPONSE');
  if (body.id.toLowerCase() !== expectedAccount.toLowerCase()) fail('ACCOUNT_MISMATCH');
  const expected=bot?BOT_SCOPE:SCOPE;
  const list = headers.get('x-oauth-scopes')?.split(',').map(x=>x.trim());
  if (!list || list.length !== expected.length || !expected.every(scope=>list.includes(scope))) fail(bot?'BOT_SCOPE_MISMATCH':'SCOPE_MISMATCH');
  if(bot&&body.title!=='BOT')fail('NOT_BOT');
  return {id:body.id.toLowerCase(),username:body.username,scopes:[...expected],...(bot?{title:'BOT'}:{})};
}

export const lichessAccountPreflight=input=>accountPreflight(input,false);
export const lichessBotPreflight=input=>accountPreflight(input,true);
function reply(res,status,body){
  res.writeHead(status, {
    'Content-Type':'text/plain; charset=utf-8', 'Content-Length':Buffer.byteLength(body),
    'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'", Connection:'close'
  });
  res.end(body);
}
function receiveCode({expectedAccount,onAuthorizationUrl,state,verifier,signal,reason,scopes}){
  return new Promise((resolve,reject)=>{
    let issuedPort, settled=false;
    const abort = () => settle(reason());
    const error = () => settle('LOOPBACK');
    const server = createServer({maxHeaderSize:8192,requestTimeout:5000,headersTimeout:5000},(req,res)=>{
      if (settled) return reply(res,409,'This authorization request is closed.');
      if (req.method!=='GET' || req.headers.host!=='127.0.0.1:'+issuedPort ||
          typeof req.url!=='string' || req.url.length>4096 ||
          !req.url.startsWith(PATH+'?') || req.headers['content-length'] && req.headers['content-length']!=='0' ||
          req.headers['transfer-encoding']) return reply(res,400,'Invalid callback request.');
      let query;
      try {query = new URL(req.url,callbackURI(issuedPort)).searchParams;}
      catch {return reply(res,400,'Invalid callback request.');}
      if (query.getAll('state').length!==1 || !sameState(state,query.get('state'))) {
        return reply(res,400,'Invalid callback request.');
      }
      if (query.getAll('error').length===1 && !query.has('code')) {
        reply(res,200,'Authorization was not granted. You can close this window.');
        settle('DENIED');
        return;
      }
      if (query.has('error') || query.getAll('code').length!==1 || !validToken(query.get('code'))) {
        return reply(res,400,'Invalid callback request.');
      }
      reply(res,200,'Callback received. Return to OpenChess to see the authorization result.');
      settle(null,{code:query.get('code'),redirectUri:callbackURI(issuedPort)});
    });
    function settle(code,result) {
      if (settled) return;
      settled=true;
      signal.removeEventListener('abort',abort);
      server.close();
      if (code) {
        server.closeAllConnections();
        reject(new LichessAuthError(code));
      } else resolve(result);
    }
    server.on('error',error);
    server.maxConnections=16;
    server.setTimeout(5000, socket=>socket.destroy());
    if(signal.aborted) {settle(reason());return;}
    signal.addEventListener('abort',abort,{once:true});
    server.listen({host:'127.0.0.1',port:0,exclusive:true},()=>{
      if(settled) { server.close(); return; }
      issuedPort = server.address().port;
      const url = new URL('/oauth',ORIGIN);
      url.search = new URLSearchParams({
        response_type:'code',client_id:CLIENT_ID,redirect_uri:callbackURI(issuedPort),
        code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url'),
        scope:scopes.join(' '),state,username:expectedAccount
      }).toString();
      try {
        Promise.resolve(onAuthorizationUrl(url.href)).catch(()=>settle('PRESENT'));
      } catch {settle('PRESENT');}
    });
  });
}

/**
 * Start operator-only browser consent. Secrets live only in process memory.
 * Do not place this helper or its result on an agent/MCP tool surface.
 */
async function authorize({expectedAccount,onAuthorizationUrl,fetchImpl=globalThis.fetch,signal,timeoutMs=120000}={},bot=false) {
  if (!validAccount(expectedAccount) || typeof onAuthorizationUrl!=='function' || typeof fetchImpl!=='function' ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs<50 || timeoutMs>300000) fail('BAD_INPUT');
  const over = deadline(signal,timeoutMs), state = random(), verifier = random();
  const {code,redirectUri} = await receiveCode({expectedAccount,onAuthorizationUrl,state,verifier,scopes:bot?BOT_SCOPE:SCOPE,...over});
  const {body} = await json('/api/token',{
    fetchImpl,...over,
    options:{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:redirectUri,client_id:CLIENT_ID})}
  });
  if (!body || typeof body.token_type !== 'string' || body.token_type.toLowerCase() !== 'bearer' || !validToken(body.access_token) ||
      !Number.isSafeInteger(body.expires_in) || body.expires_in<1 || body.expires_in>2*366*24*3600){
    fail('BAD_RESPONSE');
  }
  const account = await accountPreflight({expectedAccount,accessToken:body.access_token,fetchImpl,signal:over.signal},bot)
    .catch(error=>{
      if (over.signal.aborted) fail(over.reason());
      throw error;
    });
  return {accessToken:body.access_token,expiresAt:Date.now()+body.expires_in*1000,account};
}

export const authorizeLichess=input=>authorize(input,false);
export const authorizeLichessBot=input=>authorize(input,true);
