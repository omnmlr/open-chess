import {openAccountStore} from './account-store.mjs';
import {createAccountTokenVerifier} from './account-auth.mjs';
import {createProtectedAccountServer} from './account-http.mjs';
import {createConsumerLearning} from './consumer-learning.mjs';

export function accountStoreFromEnv(env=process.env,{oauth=false}={}){
  if(typeof env.OPENCHESS_ACCOUNT_DB!=='string'||!env.OPENCHESS_ACCOUNT_DB)
    throw new TypeError('Set OPENCHESS_ACCOUNT_DB to a private absolute database path.');
  const oauthVerifier=oauth?createAccountTokenVerifier({
    issuer:env.OPENCHESS_ACCOUNT_ISSUER,resource:env.OPENCHESS_ACCOUNT_RESOURCE,
    introspectionEndpoint:env.OPENCHESS_ACCOUNT_INTROSPECTION_ENDPOINT,
    clientId:env.OPENCHESS_ACCOUNT_INTROSPECTION_CLIENT_ID,
    clientSecret:env.OPENCHESS_ACCOUNT_INTROSPECTION_CLIENT_SECRET,
  }):null;
  // Never reuse an anonymous continuation secret. The account service keeps
  // the signed/encrypted state server-side and does not accept learner tokens.
  const secret=env.OPENCHESS_ACCOUNT_LEARNING_SECRET;
  if(secret!==undefined&&secret===env.OPENCHESS_LEARNING_SECRET)
    throw new TypeError('Use a separate stable secret for optional account-owned learning.');
  const learningService=secret===undefined?null:createConsumerLearning({secret,sessionTtlDays:730});
  return openAccountStore(env.OPENCHESS_ACCOUNT_DB,{oauthVerifier,learningService});
}

/** Explicitly enabled, loopback-only, separate service. Caller manages TLS. */
export async function startAccountService({env=process.env}={}){
  if(env.OPENCHESS_ACCOUNT_PREVIEW!=='1')
    throw new TypeError('Staged account service is disabled; set OPENCHESS_ACCOUNT_PREVIEW=1 only for a reviewed preview.');
  const port=env.OPENCHESS_ACCOUNT_PORT===undefined?8766:Number(env.OPENCHESS_ACCOUNT_PORT);
  if(!Number.isSafeInteger(port)||port<1024||port>65535)
    throw new TypeError('Set a valid unprivileged account service port.');
  const store=accountStoreFromEnv(env,{oauth:true});let server;
  try{
    server=createProtectedAccountServer({store});
    await new Promise((resolve,reject)=>{
      const onError=e=>reject(e);
      server.once('error',onError);
      server.listen(port,'127.0.0.1',()=>{
        server.off('error',onError);resolve();
      });
    });
  }catch(e){store.close();throw e;}
  let stopping;
  return Object.freeze({port,server,close(){
    if(stopping)return stopping;
    stopping=new Promise(resolve=>{
      const deadline=setTimeout(()=>server.closeAllConnections(),6000);
      server.close(()=>{
        clearTimeout(deadline);store.close();resolve();
      });
      server.closeIdleConnections?.();
    });
    return stopping;
  }});
}
