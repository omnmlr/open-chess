import {openAccountStore} from './account-store.mjs';
import {createAccountTokenVerifier} from './account-auth.mjs';
import {createProtectedAccountServer} from './account-http.mjs';
import {createConsumerLearning} from './consumer-learning.mjs';
import {createAccountManagement} from './account-management.mjs';
import {buildPlayerSkillProfile} from './player-intelligence.mjs';
import {dirname} from 'node:path';

export function accountStoreFromEnv(env=process.env,{oauth=false,skillProfileBuilder=null}={}){
  if(typeof env.OPENCHESS_ACCOUNT_DB!=='string'||!env.OPENCHESS_ACCOUNT_DB)
    throw new TypeError('Set OPENCHESS_ACCOUNT_DB to a private absolute database path.');
  if(oauth&&env.OPENCHESS_ACCOUNT_MANAGEMENT==='1'&&!env.OPENCHESS_ACCOUNT_MANAGEMENT_CLIENT_ID)
    throw new TypeError('Configure the separately registered management client ID.');
  const oauthVerifier=oauth?createAccountTokenVerifier({
    issuer:env.OPENCHESS_ACCOUNT_ISSUER,resource:env.OPENCHESS_ACCOUNT_RESOURCE,
    introspectionEndpoint:env.OPENCHESS_ACCOUNT_INTROSPECTION_ENDPOINT,
    clientId:env.OPENCHESS_ACCOUNT_INTROSPECTION_CLIENT_ID,
    clientSecret:env.OPENCHESS_ACCOUNT_INTROSPECTION_CLIENT_SECRET,
    managementClientId:env.OPENCHESS_ACCOUNT_MANAGEMENT_CLIENT_ID,
  }):null;
  // Never reuse an anonymous continuation secret. The account service keeps
  // the signed/encrypted state server-side and does not accept learner tokens.
  const secret=env.OPENCHESS_ACCOUNT_LEARNING_SECRET;
  if(secret!==undefined&&secret===env.OPENCHESS_LEARNING_SECRET)
    throw new TypeError('Use a separate stable secret for optional account-owned learning.');
  const learningService=secret===undefined?null:createConsumerLearning({secret,sessionTtlDays:730});
  const number=(name,fallback)=>env[name]===undefined?fallback:Number(env[name]);
  return openAccountStore(env.OPENCHESS_ACCOUNT_DB,{oauthVerifier,learningService,skillProfileBuilder,
    maxAccounts:number('OPENCHESS_ACCOUNT_MAX_ACCOUNTS',250),
    maxUserBytes:number('OPENCHESS_ACCOUNT_MAX_USER_MIB',128)*1024*1024,
    maxDbBytes:number('OPENCHESS_ACCOUNT_MAX_DB_MIB',256)*1024*1024});
}

/** Explicitly enabled, loopback-only, separate service. Caller manages TLS. */
export async function startAccountService({env=process.env,skillProfileBuilder=buildPlayerSkillProfile}={}){
  if(env.OPENCHESS_ACCOUNT_PREVIEW!=='1')
    throw new TypeError('Staged account service is disabled; set OPENCHESS_ACCOUNT_PREVIEW=1 only for a reviewed preview.');
  const port=env.OPENCHESS_ACCOUNT_PORT===undefined?8766:Number(env.OPENCHESS_ACCOUNT_PORT);
  if(!Number.isSafeInteger(port)||port<1024||port>65535)
    throw new TypeError('Set a valid unprivileged account service port.');
  const store=accountStoreFromEnv(env,{oauth:true,skillProfileBuilder});let server;
  try{
    const management=env.OPENCHESS_ACCOUNT_MANAGEMENT==='1'?createAccountManagement({store,
      clientId:env.OPENCHESS_ACCOUNT_MANAGEMENT_CLIENT_ID,clientSecret:env.OPENCHESS_ACCOUNT_MANAGEMENT_CLIENT_SECRET,
      authorizationEndpoint:env.OPENCHESS_ACCOUNT_AUTHORIZATION_ENDPOINT,tokenEndpoint:env.OPENCHESS_ACCOUNT_TOKEN_ENDPOINT,
      revocationEndpoint:env.OPENCHESS_ACCOUNT_REVOCATION_ENDPOINT,exportDirectory:dirname(env.OPENCHESS_ACCOUNT_DB),
    }):null;
    server=createProtectedAccountServer({store,management});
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
