import {createHash} from 'node:crypto';

const ORIGIN='https://lichess.org';
const AGENT='OpenChess (https://github.com/omnmlr/open-chess)';
const NAME=/^[A-Za-z0-9_-]{1,32}$/;
const NONCE=/^[A-Za-z0-9_-]{16,64}$/;
const ID=/^[A-Za-z0-9]{8}$/;
const DIGEST=/^[a-f0-9]{64}$/;
const TOKEN=/^[A-Za-z0-9._~-]{8,512}$/;
const COLORS=new Set(['white','black']);
const PRESET=new Set([15,30,45,60,90]);
const START='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const TYPE_JSON='application/json', TYPE_NDJSON='application/x-ndjson';
const sha=x=>createHash('sha256').update(x).digest('hex');
const lower=value=>typeof value==='string'&&NAME.test(value)?value.toLowerCase():null;
const safe=(status,code,fields)=>Object.freeze({status,code,...fields});
const no=code=>safe('refused',code);
const unknown=code=>safe('uncertain',code);
const isInt=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const isId=value=>typeof value==='string'&&ID.test(value);

export function prepareBotInvitation(input={}) {
  const {action,operationId,challengerColor,limitSeconds,incrementSeconds,challengeId}=input;
  const owner=lower(input.owner),opponent=lower(input.opponent);
  if(!['create','accept'].includes(action)||typeof operationId!=='string'||!NONCE.test(operationId)||
    !owner||!opponent||owner===opponent||!COLORS.has(challengerColor)||!isInt(limitSeconds,15,10800)||
    !(PRESET.has(limitSeconds)||limitSeconds%60===0)||!isInt(incrementSeconds,0,60)||
    (action==='accept'?!isId(challengeId):challengeId!==undefined))
    throw new TypeError('Require exact directed BOT invitation, operation ID, color and approved clock');
  const intent=Object.freeze({schema:'openchess-bot-invitation-v1',action,operationId,owner,opponent,
    challengerColor,limitSeconds,incrementSeconds,rated:false,variant:'standard',
    ...(action==='accept'?{challengeId,readsSingleActiveEventStream:true}:{})});
  return Object.freeze({intent,digest:sha(JSON.stringify(intent))});
}

function canonicalInvocation(input,action) {
  try {
    const {token,approvedDigest}=input;
    if(typeof token!=='string'||!TOKEN.test(token)||typeof approvedDigest!=='string'||!DIGEST.test(approvedDigest)) return null;
    const {intent,digest}=prepareBotInvitation(input.intent);
    if(input.intent.schema!==intent.schema||input.intent.rated!==false||input.intent.variant!=='standard'||
      intent.action!==action||approvedDigest!==digest||
      token.toLowerCase()===intent.owner||token.toLowerCase()===intent.opponent||
      token===intent.operationId||token===intent.challengeId)return null;
    return {intent,digest,token};
  } catch { return null; }
}
function matchesUser(x,expected) {
  return x&&lower(x.id)===expected&&lower(x.name)===expected&&
    (x.title===undefined||x.title==='BOT');
}
function exactChallenge(c,intent) {
  if(!c||!isId(c.id)||c.status!=='created'||c.rated!==false||c.variant?.key!=='standard'||
    c.open!=null||c.rematchOf!=null||
    c.initialFen!=null&&c.initialFen!=='startpos'&&c.initialFen!==START||
    c.rules!=null&&(!Array.isArray(c.rules)||c.rules.length)||
    c.color!==intent.challengerColor||c.finalColor!==intent.challengerColor||
    c.timeControl?.type!=='clock'||c.timeControl.limit!==intent.limitSeconds||
    c.timeControl.increment!==intent.incrementSeconds)
    return false;
  const incoming=intent.action==='accept';
  return (!incoming||c.id===intent.challengeId)&&(c.direction===undefined||c.direction===(incoming?'in':'out'))&&
    matchesUser(c.challenger,incoming?intent.opponent:intent.owner)&&
    matchesUser(c.destUser,incoming?intent.owner:intent.opponent);
}
function discard(reader) {try{if(reader)Promise.resolve(reader.cancel()).catch(()=>{});}catch{}}
async function bounded(fn,timeoutMs,caller) {
  const ctrl=new AbortController(), signal=caller?AbortSignal.any([caller,ctrl.signal]):ctrl.signal;
  if(signal.aborted)throw Error('bounded');
  let listener;
  const clock=setTimeout(()=>ctrl.abort(),timeoutMs);
  try{
    const block=new Promise((_,reject)=>{
      listener=()=>reject(Error('bounded'));
      signal.addEventListener('abort',listener,{once:true});
    });
    return await Promise.race([Promise.resolve().then(()=>fn(signal)),block]);
  }finally{
    clearTimeout(clock);
    if(listener)signal.removeEventListener('abort',listener);
    ctrl.abort();
  }
}
function eligible(response,transport,url,type) {
  return response?.status===200&&!response.redirected&&
    (response.url===url||!response.url&&transport!==globalThis.fetch)&&
    response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()===type&&response.body;
}

/** Low-level, user-consented caller primitives. Does not find or accept challenges automatically. */
export function createLichessBotInvitations({
  fetchImpl=globalThis.fetch,verifyBotAccounts,claimDispatch,
  timeoutMs=3000,eventTimeoutMs=1500,acceptProofMs=1000,maxResponseBytes=32768,
}={}) {
  if(typeof fetchImpl!=='function'||typeof verifyBotAccounts!=='function'||typeof claimDispatch!=='function'||
    !isInt(timeoutMs,25,10000)||!isInt(eventTimeoutMs,25,5000)||!isInt(acceptProofMs,50,2000)||
    !isInt(maxResponseBytes,1024,65536))throw new TypeError('Invitation adapter requires a verified BOT preflight and an atomic consent journal');
  let rateUntil=0;
  const attempted=new Set();
  function rate(response) {
    if(response?.status!==429)return;
    const retry=response.headers?.get('retry-after');
    const ms=retry&&/^\d{1,8}$/.test(retry)?Number(retry)*1000:retry?Date.parse(retry)-Date.now():0;
    rateUntil=Date.now()+Math.max(60000,Number.isFinite(ms)?ms:0);
  }
  function fetchAt(path,{token,signal,type,method='GET',form}) {
    const headers={Accept:type,Authorization:'Bearer '+token,'User-Agent':AGENT};
    if(form)headers['Content-Type']='application/x-www-form-urlencoded';
    return fetchImpl(ORIGIN+path,{method,signal,headers,body:form?.toString(),
      credentials:'omit',cache:'no-store',redirect:'error'});
  }
  async function check(binding,signal) {
    try{
      const proof=await bounded(s=>verifyBotAccounts({token:binding.token,owner:binding.intent.owner,
        opponent:binding.intent.opponent,signal:s}),Math.max(timeoutMs,5000),signal);
      return proof?.status==='verified'&&proof.owner===binding.intent.owner&&proof.opponent===binding.intent.opponent;
    }catch{return false;}
  }
  async function confirmIncoming({intent,token},caller) {
    const path='/api/stream/event';
    try{
      return await bounded(async signal=>{
        const response=await fetchAt(path,{token,signal,type:TYPE_NDJSON});
        rate(response);
        if(!eligible(response,fetchImpl,ORIGIN+path,TYPE_NDJSON)){discard(response?.body);return null;}
        const reader=response.body.getReader(), close=()=>discard(reader);
        signal.addEventListener('abort',close,{once:true});
        const decoder=new TextDecoder('utf-8',{fatal:true});
        let buffer='',bytes=0,frames=0;
        try{
          while(!signal.aborted){
            const {done,value}=await reader.read();
            if(done||signal.aborted)return null;
            bytes+=value.byteLength;if(bytes>maxResponseBytes*4)return null;
            buffer+=decoder.decode(value,{stream:true});
            let found=false,eol;
            while((eol=buffer.indexOf('\n'))>=0){
              if(++frames>64||Buffer.byteLength(buffer.slice(0,eol))>maxResponseBytes)return null;
              const line=buffer.slice(0,eol).trim();buffer=buffer.slice(eol+1);
              if(!line)continue;
              const event=JSON.parse(line);
              if(event?.challenge?.id===intent.challengeId){
                if(event.type!=='challenge'||event.compat?.bot!==true||!exactChallenge(event.challenge,intent))
                  return null; // Cancel/decline or conflicting frame already buffered.
                found=true;
              }
              if(event?.type==='gameStart'&&(event.game?.id===intent.challengeId||event.game?.gameId===intent.challengeId))return null;
            }
            if(Buffer.byteLength(buffer)>maxResponseBytes)return null;
            if(found)return buffer.trim()?null:{expiresAt:performance.now()+acceptProofMs};
          }
          return null;
        }finally{signal.removeEventListener('abort',close);close();}
      },eventTimeoutMs,caller);
    }catch{return null;}
  }
  async function submit(path,{token,signal:caller,form}) {
    try{
      return await bounded(async signal=>{
        const response=await fetchAt(path,{method:'POST',token,signal,type:TYPE_JSON,form});
        rate(response);
        if(!eligible(response,fetchImpl,ORIGIN+path,TYPE_JSON)||
          Number(response.headers.get('content-length'))>maxResponseBytes){discard(response?.body);return null;}
        const reader=response.body.getReader(),close=()=>discard(reader);
        signal.addEventListener('abort',close,{once:true});
        const decoder=new TextDecoder('utf-8',{fatal:true});
        let n=0,text='';
        try{
          while(!signal.aborted){
            const {done,value}=await reader.read();
            if(done)return signal.aborted?null:JSON.parse(text+decoder.decode());
            n+=value.byteLength;if(n>maxResponseBytes)return null;
            text+=decoder.decode(value,{stream:true});
          }
          return null;
        }finally{signal.removeEventListener('abort',close);close();}
      },timeoutMs,caller);
    }catch{return null;}
  }
  const keyOf=({intent,digest})=>intent.action==='accept'
    ?'accept:'+sha(JSON.stringify([intent.owner,intent.challengeId])):'create:'+digest;
  async function claim(binding,caller) {
    const dispatchKey=keyOf(binding);
    if(attempted.has(dispatchKey)||attempted.size>=256)return false;
    attempted.add(dispatchKey); // Never locally re-admit a raced/unknown journal claim.
    try{return await bounded(signal=>claimDispatch({intent:binding.intent,digest:binding.digest,dispatchKey,signal}),
      timeoutMs,caller)===true;}catch{return false;}
  }
  async function createInvitation(input={}) {
    const b=canonicalInvocation(input,'create');
    if(!b)return no('exact-create-approval-required');
    if(input.signal?.aborted||Date.now()<rateUntil||attempted.has(keyOf(b)))return no('create-not-dispatched');
    if(!await check(b,input.signal))return no('exact-bot-preflight-required');
    if(input.signal?.aborted||Date.now()<rateUntil||!await claim(b,input.signal))return no('create-dispatch-not-claimed');
    if(input.signal?.aborted||Date.now()<rateUntil)return no('create-not-dispatched');
    const c=b.intent;
    const form=new URLSearchParams({rated:'false',variant:'standard',color:c.challengerColor,
      'clock.limit':String(c.limitSeconds),'clock.increment':String(c.incrementSeconds),keepAliveStream:'false'});
    const response=await submit('/api/challenge/'+c.opponent,{token:b.token,signal:input.signal,form});
    if(!exactChallenge(response,c)||response.id===b.token)return unknown('create-dispatched-unconfirmed-no-retry');
    return safe('created','exact-directed-challenge-created',{challengeId:response.id});
  }
  async function acceptInvitation(input={}) {
    const b=canonicalInvocation(input,'accept');
    if(!b)return no('exact-accept-approval-required');
    if(input.signal?.aborted||Date.now()<rateUntil||attempted.has(keyOf(b)))return no('accept-not-dispatched');
    if(!await check(b,input.signal))return no('exact-bot-preflight-required');
    if(input.signal?.aborted||Date.now()<rateUntil)return no('accept-not-dispatched');
    const proof=await confirmIncoming(b,input.signal);
    if(!proof)return no('fresh-exact-created-incoming-event-required');
    if(input.signal?.aborted||Date.now()<rateUntil||!await claim(b,input.signal))return no('accept-dispatch-not-claimed');
    if(input.signal?.aborted||Date.now()<rateUntil||performance.now()>=proof.expiresAt)
      return no('fresh-accept-proof-expired-before-dispatch');
    const response=await submit('/api/challenge/'+b.intent.challengeId+'/accept',{token:b.token,signal:input.signal});
    if(response?.ok!==true||Object.keys(response).length!==1)return unknown('accept-dispatched-unconfirmed-no-retry');
    return safe('acknowledged','accept-acknowledged-exact-game-observation-required',{challengeId:b.intent.challengeId});
  }
  return Object.freeze({createInvitation,acceptInvitation});
}
