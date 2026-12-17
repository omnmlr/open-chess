import {DatabaseSync,backup} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
import {closeSync,existsSync,lstatSync,openSync,unlinkSync} from 'node:fs';
import {dirname,isAbsolute,resolve} from 'node:path';
import {parsePgn} from './history.mjs';
import {createReplay} from './rules.mjs';
import {checkPractice} from './consumer-practice.mjs';
import {ACCOUNT_SCOPES,AccountError} from './account-auth.mjs';

const APP_ID=1329808209,VERSION=2;
const MIB=1024*1024;
const LIMITS=Object.freeze({games:1000,lines:256,practice:4096,gameBytes:256*1024});
const ID=/^[0-9a-f]{32}$/u, DIGEST=/^[0-9a-f]{64}$/u, SESSION=/^ocs_[0-9a-f]{64}$/u;
const fullScopes=Object.values(ACCOUNT_SCOPES);
const fail=(code,message)=>{throw new AccountError(code,message);};
const input=()=>fail('invalid_input','Provide supported, bounded account data.');
const unauthorized=()=>fail('invalid_token','A valid OpenChess account session is required.');
const missing=()=>fail('not_found','The requested record does not exist in this account.');
const capacity=()=>fail('capacity','The account or service storage limit was reached. Remove unused data or contact the operator.');
const conflict=()=>fail('conflict','This record has changed or does not match this account.');
const randomId=()=>randomBytes(16).toString('hex');
const digest=s=>createHash('sha256').update(s).digest('hex');
const asId=id=>typeof id==='string'&&ID.test(id)?id:input();
const asVersion=v=>Number.isSafeInteger(v)&&v>=1&&v<Number.MAX_SAFE_INTEGER?v:input();
const asInt=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max?n:input();
function shape(v,keys){
  if(!v||Object.getPrototypeOf(v)!==Object.prototype||Object.keys(v).some(k=>!keys.includes(k)))return input();
  return v;
}
function string(v,max,{empty=false}={}){
  if(typeof v!=='string'||v.length>max*2||Buffer.byteLength(v)>max*4||
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(v))return input();
  const s=v.trim();
  if((!empty&&!s)||Array.from(s).length>max)return input();
  return s;
}
function one(v,values){if(!values.includes(v))return input();return v;}
function truth(v){if(typeof v!=='boolean')return input();return v;}
function preferences(v){
  const o=shape(v,['experience','studyMinutes','goal','theme','boardOrientation','language','chessComUsername','lichessUsername','reducedMotion']);
  const out={};
  if(o.experience!==undefined)out.experience=one(o.experience,['beginner','intermediate','advanced','unspecified']);
  if(o.studyMinutes!==undefined)out.studyMinutes=asInt(o.studyMinutes,1,180);
  if(o.goal!==undefined)out.goal=string(o.goal,512,{empty:true});
  if(o.theme!==undefined)out.theme=one(o.theme,['light','dark','system']);
  if(o.boardOrientation!==undefined)out.boardOrientation=one(o.boardOrientation,['white','black','auto']);
  if(o.reducedMotion!==undefined)out.reducedMotion=truth(o.reducedMotion);
  if(o.language!==undefined){
    if(typeof o.language!=='string'||!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(o.language))return input();
    out.language=o.language;
  }
  for(const k of ['chessComUsername','lichessUsername']){
    if(o[k]!==undefined){
      if(typeof o[k]!=='string'||!/^[A-Za-z0-9_-]{0,40}$/.test(o[k]))return input();
      out[k]=o[k];
    }
  }
  return out;
}
function checkPath(path,create=false){
  if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path)
    throw new TypeError('Choose an operator-controlled absolute account database path.');
  const dir=lstatSync(dirname(path));
  const ownerOk=s=>process.platform==='win32'||(s.mode&0o077)===0&&(process.getuid===undefined||s.uid===process.getuid());
  if(!dir.isDirectory()||!ownerOk(dir))
    throw new TypeError('Use a private, non-symlink account directory (0700 on Unix).');
  if(create)closeSync(openSync(path,'wx',0o600));
  const stat=lstatSync(path);
  if(!stat.isFile()||stat.nlink!==1||!ownerOk(stat))
    throw new TypeError('Use a private, regular account database file (0600 on Unix).');
}
function init(db,{maxDbBytes}){
  db.exec('PRAGMA busy_timeout=3000;PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF;PRAGMA secure_delete=ON;BEGIN IMMEDIATE;');
  try{
    const app=db.prepare('PRAGMA application_id').get().application_id;
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if(app===0&&version===0&&!db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()){
      db.exec('PRAGMA application_id='+APP_ID);
    }else if(app!==APP_ID||version<1||version>VERSION)throw Error('Not a supported OpenChess account database.');
    if(version===0){
      db.exec(`
        CREATE TABLE account(
          id TEXT PRIMARY KEY, profile TEXT NOT NULL, profile_version INTEGER NOT NULL CHECK(profile_version>=1),
          created_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL
        ) STRICT, WITHOUT ROWID;
        CREATE TABLE identity(
          fingerprint TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES account(id) ON DELETE CASCADE
        ) STRICT, WITHOUT ROWID;
        CREATE TABLE local_session(
          fingerprint TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
          expires_ms INTEGER NOT NULL
        ) STRICT, WITHOUT ROWID;
        CREATE INDEX local_session_owner ON local_session(account_id);
        PRAGMA user_version=1;
      `);
    }
    if(version<2){
      db.exec(`
        CREATE TABLE account_record(
          account_id TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK(kind IN ('games','lines','practice')),
          id TEXT NOT NULL, payload TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>=1),
          bytes INTEGER NOT NULL CHECK(bytes>=0), created_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL,
          PRIMARY KEY(account_id,kind,id)
        ) STRICT, WITHOUT ROWID;
        PRAGMA user_version=2;
      `);
    }
    db.exec('COMMIT;');
    const pages=db.prepare('PRAGMA page_size').get().page_size;
    const ceiling=Math.floor(maxDbBytes/pages);
    if(db.prepare('PRAGMA page_count').get().page_count>ceiling)throw Error('Existing account database exceeds configured capacity.');
    db.exec('PRAGMA max_page_count='+ceiling+';PRAGMA journal_mode=DELETE;');
  }catch(error){try{db.exec('ROLLBACK');}catch{}throw error;}
}
const rowView=r=>({id:r.id,version:r.version,...JSON.parse(r.payload),
  createdAt:new Date(r.created_ms).toISOString(),updatedAt:new Date(r.updated_ms).toISOString()});
function verifiedLine(o){
  shape(o,['label','startFen','moves','note']);
  if(!Array.isArray(o.moves)||o.moves.length<1||o.moves.length>80)return input();
  const moves=[];
  try{
    const replay=createReplay(string(o.startFen,160));
    const startFen=replay.board.fen();
    for(const move of o.moves){
      if(typeof move!=='string'||!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move))return input();
      replay.play(move);moves.push(move);
    }
    return {label:string(o.label,128),startFen,moves,note:string(o.note??'',512,{empty:true})};
  }catch{return input();}
}
function normalizedGame(pgn){
  if(typeof pgn!=='string'||Buffer.byteLength(pgn)>48*1024)return input();
  let parsed;
  try{parsed=parsePgn(pgn);}catch{return input();}
  if(parsed.rejected.length||parsed.games.length!==1||!parsed.games[0].complete)return input();
  const g=parsed.games[0];
  // Persist a compact legally replayed record, not a submitted file or its arbitrary comments.
  // Completion/result is reported by the user, not platform-verified.
  const headers=Object.fromEntries(Object.entries(g.headers).map(([k,v])=>[k,string(v,512,{empty:true})]));
  return {id:g.id,record:{headers,startFen:g.startFen,endFen:g.endFen,result:g.result,
    moves:g.plies.map(p=>p.uci),provenance:'client-submitted-pgn',completion:'reported-not-platform-verified'}};
}

/**
 * A separate, bounded multi-tenant store. The operator, never an MCP client,
 * chooses the path, capacities and verifier. No raw account IDs appear in
 * assistant-callable tools. Account handles perform a fresh authorization
 * check against the DB and expiry before each operation.
 */
export function openAccountStore(path,{oauthVerifier=null,now=Date.now,maxAccounts=250,
  maxUserBytes=16*MIB,maxDbBytes=256*MIB}={}){
  asInt(maxAccounts,1,10000);asInt(maxUserBytes,65536,128*MIB);asInt(maxDbBytes,1*MIB,4*1024*MIB);
  if(maxUserBytes>maxDbBytes||typeof now!=='function'||oauthVerifier!==null&&typeof oauthVerifier.verify!=='function')
    throw new TypeError('Invalid account store configuration.');
  if(!existsSync(path))checkPath(path,true);else checkPath(path);
  const db=new DatabaseSync(path);let closed=false;
  try{init(db,{maxDbBytes});}catch(error){db.close();throw error;}
  const clock=()=>asInt(now(),0,8_640_000_000_000_000);
  const ensureOpen=()=>{if(closed)fail('unavailable','Account store is closed.');};
  const transaction=fn=>{
    ensureOpen();db.exec('BEGIN IMMEDIATE');
    try{const out=fn();db.exec('COMMIT');return out;}
    catch(error){try{db.exec('ROLLBACK');}catch{}if(error.errcode===13)return capacity();throw error;}
  };
  const account=id=>db.prepare('SELECT * FROM account WHERE id=?').get(id);
  const ownerFor=d=>db.prepare('SELECT account_id FROM identity WHERE fingerprint=?').get(d)?.account_id;
  function makeAccount(pref={}){
    if(db.prepare('SELECT count(*) AS n FROM account').get().n>=maxAccounts)return capacity();
    const id=randomId(),at=clock();
    db.prepare('INSERT INTO account VALUES(?,?,1,?,?)').run(id,JSON.stringify(preferences(pref)),at,at);
    return id;
  }
  function createLocalAccount(pref={}){
    return transaction(()=>makeAccount(pref));
  }
  function issueLocalSession(accountId,{ttlMs=8*3600_000}={}){
    accountId=asId(accountId);asInt(ttlMs,1,7*24*3600_000);
    return transaction(()=>{
      if(!account(accountId))return missing();
      const at=clock();
      db.prepare('DELETE FROM local_session WHERE expires_ms<=?').run(at);
      if(db.prepare('SELECT count(*) AS n FROM local_session WHERE account_id=?').get(accountId).n>=16)return capacity();
      const token='ocs_'+randomBytes(32).toString('hex');
      db.prepare('INSERT INTO local_session VALUES(?,?,?)').run(digest(token),accountId,at+ttlMs);
      return {token,expiresAt:at+ttlMs};
    });
  }
  const localFingerprint=token=>typeof token==='string'&&SESSION.test(token)?digest(token):unauthorized();
  function authenticateLocal(token){
    ensureOpen();
    const fingerprint=localFingerprint(token);
    const authorize=()=>{
      ensureOpen();
      const row=db.prepare('SELECT account_id,expires_ms FROM local_session WHERE fingerprint=?').get(fingerprint);
      if(!row||row.expires_ms<=clock())return unauthorized();
      return row.account_id;
    };
    authorize();
    return scoped({authorize,scopes:fullScopes,revoke:()=>db.prepare('DELETE FROM local_session WHERE fingerprint=?').run(fingerprint)});
  }
  async function authenticateOAuth(token){
    ensureOpen();
    if(!oauthVerifier)return fail('auth_unavailable','OAuth account authorization is not configured.');
    const verified=await oauthVerifier.verify(token);
    ensureOpen();
    if(!verified||!DIGEST.test(verified.identity)||!Number.isSafeInteger(verified.expiresAt)||
        !Array.isArray(verified.scopes)||verified.expiresAt<=clock())return unauthorized();
    const fingerprint=verified.identity;
    const requestExpiresAt=Math.min(verified.expiresAt,clock()+10_000);
    // A request handle binds to the identity's current account, never switches
    // to an account subsequently enrolled after deletion.
    let accountId=ownerFor(fingerprint),invalidated=false;
    const authorize=()=>{
      ensureOpen();
      if(invalidated||requestExpiresAt<=clock())return unauthorized();
      const current=ownerFor(fingerprint);
      if(accountId!==undefined&&current!==accountId){invalidated=true;return unauthorized();}
      if(accountId===undefined&&current!==undefined){invalidated=true;return unauthorized();}
      return accountId;
    };
    const enroll=pref=>transaction(()=>{
      if(!verified.scopes.includes(ACCOUNT_SCOPES.write)||!verified.scopes.includes(ACCOUNT_SCOPES.read))return fail('insufficient_scope','Profile write authorization is required.');
      if(authorize()!==undefined)return conflict();
      const id=makeAccount(pref);
      db.prepare('INSERT INTO identity VALUES(?,?)').run(fingerprint,id);
      return id;
    });
    return scoped({authorize,scopes:verified.scopes,rateLimitKey:fingerprint,enroll:pref=>{
      const id=enroll(pref);accountId=id;return id;
    }});
  }
  function scoped({authorize,scopes,enroll,revoke,rateLimitKey}){
    const need=(scope)=>{
      ensureOpen();
      if(!scopes.includes(scope)||scope===ACCOUNT_SCOPES.write&&!scopes.includes(ACCOUNT_SCOPES.read))return fail('insufficient_scope','The current token does not authorize this account action.');
      const id=authorize();if(id===undefined)return fail('no_account','Create a profile before saving account data.');
      if(!account(id))return unauthorized();
      return id;
    };
    const view=id=>{
      const a=account(id);
      return {preferences:JSON.parse(a.profile),version:a.profile_version,createdAt:new Date(a.created_ms).toISOString(),
        updatedAt:new Date(a.updated_ms).toISOString(),
        counts:Object.fromEntries(['games','lines','practice'].map(k=>[k,db.prepare('SELECT count(*) AS n FROM account_record WHERE account_id=? AND kind=?').get(id,k).n]))};
    };
    const getRow=(id,kind,key)=>db.prepare('SELECT * FROM account_record WHERE account_id=? AND kind=? AND id=?').get(id,kind,key);
    const quota=(id,kind,bytes,previousBytes=null)=>{
      if(previousBytes===null&&db.prepare('SELECT count(*) AS n FROM account_record WHERE account_id=? AND kind=?').get(id,kind).n>=LIMITS[kind])return capacity();
      const used=db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM account_record WHERE account_id=?').get(id).n;
      if(used+bytes-(previousBytes??0)>maxUserBytes)return capacity();
    };
    function insert(id,kind,key,record){
      const payload=JSON.stringify(record),bytes=Buffer.byteLength(payload),at=clock();
      if(bytes>LIMITS.gameBytes)return input();
      quota(id,kind,bytes);
      db.prepare('INSERT INTO account_record VALUES(?,?,?,?,1,?,?,?)').run(id,kind,key,payload,bytes,at,at);
      return rowView(getRow(id,kind,key));
    }
    function list(kind,{after,limit=20}={}){
      const id=need(ACCOUNT_SCOPES.read);asInt(limit,1,50);
      if(after!==undefined)asId(after);
      const rows=db.prepare('SELECT * FROM account_record WHERE account_id=? AND kind=? AND id>? ORDER BY id LIMIT ?').all(id,kind,after??'',limit+1);
      const entries=[];let bytes=0;
      for(const r of rows.slice(0,limit)){
        let row=rowView(r);
        if(kind==='games'){
          const {moves,startFen,endFen,headers,...summary}=row;
          const headline=Object.fromEntries(['White','Black','UTCDate','Date','TimeControl','ECO','Opening','WhiteElo','BlackElo']
            .filter(k=>headers[k]!==undefined).map(k=>[k,Array.from(headers[k]).slice(0,128).join('')]));
          row={...summary,headers:headline,plies:moves.length};
        }
        const size=Buffer.byteLength(JSON.stringify(row));
        if(entries.length&&bytes+size>56*1024)break;
        bytes+=size;entries.push(row);
      }
      return {entries,next:rows.length>entries.length?entries.at(-1).id:null};
    }
    const eraseRecord=(kind,id,version)=>transaction(()=>{
      const owner=need(ACCOUNT_SCOPES.write);
      if(!db.prepare('DELETE FROM account_record WHERE account_id=? AND kind=? AND id=? AND version=?').run(owner,kind,asId(id),asVersion(version)).changes)
        return conflict();
      return {deleted:true};
    });
    return Object.freeze({
      scopes:Object.freeze([...scopes]),rateLimitKey,
      hasProfile(){if(!scopes.includes(ACCOUNT_SCOPES.read))return fail('insufficient_scope','Read authorization is required.');return authorize()!==undefined;},
      enroll(pref={}){if(!enroll)return conflict();const id=enroll(pref);return view(id);},
      getProfile(){return view(need(ACCOUNT_SCOPES.read));},
      updatePreferences({preferences:pref,expectedVersion}={}){
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.write);
          const payload=JSON.stringify(preferences(pref)),version=asVersion(expectedVersion);
          if(!db.prepare('UPDATE account SET profile=?,profile_version=profile_version+1,updated_ms=max(updated_ms,?) WHERE id=? AND profile_version=?').run(payload,clock(),id,version).changes)return conflict();
          return view(id);
        });
      },
      saveCompletedGame(pgn){
        // Validate only after authorization so malformed requests reveal no account data.
        need(ACCOUNT_SCOPES.write);const {id:key,record}=normalizedGame(pgn);
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.write),prev=getRow(id,'games',key);
          return prev?{duplicate:true,game:rowView(prev)}:{duplicate:false,game:insert(id,'games',key,record)};
        });
      },
      listGames(opts){return list('games',opts);},
      getGame(key){const row=getRow(need(ACCOUNT_SCOPES.read),'games',asId(key));if(!row)return missing();return rowView(row);},
      deleteGame(key,expectedVersion){return eraseRecord('games',key,expectedVersion);},
      saveRepertoire(line,{id:key,expectedVersion}={}){
        need(ACCOUNT_SCOPES.write);const record=verifiedLine(line);
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.write);
          if(key===undefined){if(expectedVersion!==undefined)return input();return insert(id,'lines',randomId(),record);}
          const old=getRow(id,'lines',asId(key));const version=asVersion(expectedVersion);
          if(!old||old.version!==version)return conflict();
          const payload=JSON.stringify(record),bytes=Buffer.byteLength(payload);quota(id,'lines',bytes,old.bytes);
          db.prepare('UPDATE account_record SET payload=?,bytes=?,version=version+1,updated_ms=max(updated_ms,?) WHERE account_id=? AND kind=? AND id=? AND version=?')
            .run(payload,bytes,clock(),id,'lines',key,version);
          return rowView(getRow(id,'lines',key));
        });
      },
      listRepertoire(opts){return list('lines',opts);},
      deleteRepertoire(key,expectedVersion){return eraseRecord('lines',key,expectedVersion);},
      recordPractice(o){
        need(ACCOUNT_SCOPES.write);
        shape(o,['exerciseId','move','requestId','assisted']);
        const requestId=asId(o.requestId);
        const assisted=o.assisted===undefined?null:truth(o.assisted);
        let grade;try{grade=checkPractice({exerciseId:o.exerciseId,move:o.move});}catch{return input();}
        const record={exerciseId:grade.exerciseId,move:grade.move,playedSan:grade.playedSan,correct:grade.correct,
          assistanceReported:assisted,provenance:'client-submitted-attempt',independentPerformanceVerified:false};
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.write),prev=getRow(id,'practice',requestId);
          if(prev){
            if(prev.payload!==JSON.stringify(record))return conflict();
            return {duplicate:true,attempt:rowView(prev)};
          }
          return {duplicate:false,attempt:insert(id,'practice',requestId,record)};
        });
      },
      listPractice(opts){return list('practice',opts);},
      deletePractice(key,expectedVersion){return eraseRecord('practice',key,expectedVersion);},
      // Intentionally not assistant-callable: use an explicit human-controlled
      // local management interface. A manage-scoped authorization is required.
      exportProfile(){
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.manage);
          return {format:'openchess-account-export-v1',profile:view(id),
            records:db.prepare('SELECT * FROM account_record WHERE account_id=? ORDER BY kind,id').all(id).map(r=>({kind:r.kind,...rowView(r)}))};
        });
      },
      eraseProfile({confirm}={}){
        if(confirm!=='DELETE MY OPENCHESS PROFILE')return input();
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.manage);
          db.prepare('DELETE FROM account WHERE id=?').run(id);
          return {deleted:true};
        });
      },
      revokeLocalSession(){if(!revoke)return fail('insufficient_scope','Revoke this external token at its authorization server.');ensureOpen();revoke();return {revoked:true};},
    });
  }
  async function backupTo(destination){
    ensureOpen();
    if(destination===path)throw Error('Choose a distinct backup destination.');
    checkPath(destination,true);
    try{
      await backup(db,destination);
      const copy=new DatabaseSync(destination);
      try{copy.exec('PRAGMA secure_delete=ON;DELETE FROM local_session;VACUUM;');}
      finally{copy.close();}
      return {created:true,format:'openchess-account-backup-v2',sessionsIncluded:false};
    }catch(error){unlinkSync(destination);throw error;}
  }
  return Object.freeze({createLocalAccount,issueLocalSession,authenticateLocal,authenticateOAuth,backupTo,
    listAccountIds(){ensureOpen();return db.prepare('SELECT id FROM account ORDER BY id').all().map(row=>row.id);},
    oauthMetadata:oauthVerifier?Object.freeze({metadata:oauthVerifier.metadata,metadataUrl:oauthVerifier.metadataUrl,challenge:oauthVerifier.challenge,resource:oauthVerifier.resource}):null,
    close(){if(!closed){db.close();closed=true;}}});
}

/** Offline operator recovery; never reactivate old sessions or restore deleted
 * accounts without reconciling an authoritative post-backup survivor list. */
export async function restoreAccountBackup(source,destination,{keepAccountIds}={}){
  if(!Array.isArray(keepAccountIds)||keepAccountIds.length>10000||
    new Set(keepAccountIds).size!==keepAccountIds.length||!keepAccountIds.every(id=>typeof id==='string'&&ID.test(id)))
    throw new TypeError('Supply a reconciled list of surviving account IDs before offline restore.');
  checkPath(source);const read=new DatabaseSync(source,{readOnly:true});let reserved=false;
  try{
    read.exec('PRAGMA trusted_schema=OFF;');
    if(read.prepare('PRAGMA application_id').get().application_id!==APP_ID||
      read.prepare('PRAGMA user_version').get().user_version!==VERSION||
      read.prepare('PRAGMA quick_check').get().quick_check!=='ok'||
      read.prepare('PRAGMA foreign_key_check').get()||
      read.prepare('SELECT count(*) AS n FROM local_session').get().n!==0)
      throw Error('Not a valid session-free account backup.');
    checkPath(destination,true);reserved=true;
    await backup(read,destination);
    const copy=new DatabaseSync(destination);
    try{
      copy.exec('PRAGMA foreign_keys=ON;PRAGMA secure_delete=ON;BEGIN IMMEDIATE;');
      const keep=new Set(keepAccountIds);
      const ids=copy.prepare('SELECT id FROM account').all();
      const present=new Set(ids.map(row=>row.id));
      if(keepAccountIds.some(id=>!present.has(id)))throw Error('An account on the survivor list is not present in this snapshot.');
      let restored=0;
      for(const {id} of ids){if(keep.has(id))restored++;else copy.prepare('DELETE FROM account WHERE id=?').run(id);}
      copy.exec('COMMIT;VACUUM;');
      return {restored,discarded:ids.length-restored,sessionsRestored:0};
    }finally{copy.close();}
  }catch(error){if(reserved)unlinkSync(destination);throw error;}
  finally{read.close();}
}
