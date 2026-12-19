import {DatabaseSync,backup} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
import {closeSync,existsSync,linkSync,lstatSync,openSync,unlinkSync} from 'node:fs';
import {dirname,isAbsolute,join,resolve} from 'node:path';
import {framePgn,parseFrame} from './history.mjs';
import {createReplay} from './rules.mjs';
import {checkPractice} from './consumer-practice.mjs';
import {ACCOUNT_SCOPES,AccountError} from './account-auth.mjs';
import {accountCareerReport} from './account-career.mjs';

const APP_ID=1329808209,BACKUP_APP_ID=1329808210,VERSION=4;
const LEARNING_TOKEN_BYTES=16384,LEARNING_EVIDENCE_BYTES=32*1024,ASSESSMENT_HISTORY_BYTES=128*1024;
const LEARNING_ATTRIBUTION='Service-graded actions in this authenticated profile. Assistance or identity of the person making an action outside this service is not observable; not proof of independent performance or rating.';
const MIB=1024*1024;
const LIMITS=Object.freeze({lines:256,practice:4096,gameBytes:256*1024});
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
const ownerOk=s=>process.platform==='win32'||(s.mode&0o077)===0&&(process.getuid===undefined||s.uid===process.getuid());
function checkDirectory(path){
  if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path)
    throw new TypeError('Choose an operator-controlled absolute account database path.');
  const dir=lstatSync(dirname(path));
  if(!dir.isDirectory()||!ownerOk(dir))
    throw new TypeError('Use a private, non-symlink account directory (0700 on Unix).');
}
function checkPath(path,create=false){
  checkDirectory(path);
  if(create)closeSync(openSync(path,'wx',0o600));
  const stat=lstatSync(path);
  if(!stat.isFile()||stat.nlink!==1||!ownerOk(stat))
    throw new TypeError('Use a private, regular account database file (0600 on Unix).');
}
/** Make SQLite copy behind a private sibling path. Publish only after the
 * copy is closed, marked and reconciled, with an atomic no-overwrite hardlink.
 * A crash before publication cannot leave a partly restored destination. */
function stageOutput(destination){
  checkDirectory(destination);
  try{
    lstatSync(destination);
    const error=Error('EEXIST: account output destination already exists');error.code='EEXIST';throw error;
  }catch(error){if(error.code!=='ENOENT')throw error;}
  const staging=join(dirname(destination),'.openchess-account-partial-'+randomId()+'.sqlite');
  checkPath(staging,true);
  return staging;
}
function publishOutput(staging,destination){
  linkSync(staging,destination); // fails if an unrelated file appeared
  unlinkSync(staging);
}
function discardStage(staging){
  try{unlinkSync(staging);}catch(e){if(e.code!=='ENOENT')throw e;}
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
    if(version<3){
      db.exec(`
        CREATE TABLE account_learning(
          account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE,
          continuation TEXT NOT NULL, evidence TEXT NOT NULL, archive TEXT NOT NULL,
          version INTEGER NOT NULL CHECK(version>=1), bytes INTEGER NOT NULL CHECK(bytes>=0),
          updated_ms INTEGER NOT NULL
        ) STRICT, WITHOUT ROWID;
        PRAGMA user_version=3;
      `);
    }
    if(version<4){
      // Physical byte quotas remain operator-controlled, with no arbitrary
      // game-count ceiling. Maintain aggregate bytes transactionally instead
      // of re-scanning all records on each import.
      db.exec(`
        CREATE TABLE IF NOT EXISTS account_usage(
          account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE,
          record_bytes INTEGER NOT NULL CHECK(record_bytes>=0)
        ) STRICT, WITHOUT ROWID;
        DELETE FROM account_usage;
        INSERT INTO account_usage SELECT a.id, coalesce(sum(r.bytes),0)
          FROM account a LEFT JOIN account_record r ON r.account_id=a.id GROUP BY a.id;
        CREATE TRIGGER IF NOT EXISTS account_usage_new AFTER INSERT ON account BEGIN
          INSERT INTO account_usage VALUES(new.id,0);
        END;
        CREATE TRIGGER IF NOT EXISTS account_usage_insert AFTER INSERT ON account_record BEGIN
          UPDATE account_usage SET record_bytes=record_bytes+new.bytes WHERE account_id=new.account_id;
        END;
        CREATE TRIGGER IF NOT EXISTS account_usage_update AFTER UPDATE OF bytes ON account_record BEGIN
          UPDATE account_usage SET record_bytes=record_bytes-old.bytes+new.bytes WHERE account_id=new.account_id;
        END;
        CREATE TRIGGER IF NOT EXISTS account_usage_delete AFTER DELETE ON account_record BEGIN
          UPDATE account_usage SET record_bytes=record_bytes-old.bytes WHERE account_id=old.account_id;
        END;
        PRAGMA user_version=4;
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
function normalizedGame(g){
  if(!g?.complete)return input();
  // Persist a compact legally replayed record, not a submitted file or its arbitrary comments.
  // Completion/result is reported by the user, not platform-verified.
  const headers=Object.fromEntries(Object.entries(g.headers).map(([k,v])=>[k,string(v,512,{empty:true})]));
  return {id:g.id,record:{headers,startFen:g.startFen,endFen:g.endFen,result:g.result,
    moves:g.plies.map(p=>p.uci),
    ...(g.plies.some(p=>Number.isFinite(p.clockSeconds))?
      {clockSeconds:g.plies.map(p=>Number.isFinite(p.clockSeconds)?p.clockSeconds:null)}:{}),
    provenance:'client-submitted-pgn',completion:'reported-not-platform-verified'}};
}
function normalizedBatch(pgn,maxGames){
  if(typeof pgn!=='string'||Buffer.byteLength(pgn)>48*1024)return input();
  let frames;
  try{frames=framePgn(pgn);}catch{return input();}
  if(!frames.length||frames.length>maxGames)return input();
  const games=[],rejected=[];
  for(let i=0;i<frames.length;i++){
    try{
      const parsed=parseFrame(frames[i]);
      if(!parsed.complete){rejected.push({game:i+1,reason:'Unfinished game'});continue;}
      games.push({index:i+1,...normalizedGame(parsed)});
    }catch{rejected.push({game:i+1,reason:'Invalid or unsupported game'});}
  }
  return {games,rejected};
}
/** Preserve the first reported evidence and enrich only missing observations of
 * an identical legal replay. A later disagreement marks ambiguous plies or
 * time/termination metadata; the career report abstains from those values. */
function mergeGameEvidence(previous,incoming){
  if(previous.startFen!==incoming.startFen||previous.endFen!==incoming.endFen||
    previous.result!==incoming.result||JSON.stringify(previous.moves)!==JSON.stringify(incoming.moves))return conflict();
  const out={...previous,headers:{...previous.headers}};
  const disagreements=new Set(previous.clockConflictPlies??[]);
  const clocks=previous.clockSeconds?.slice()??new Array(previous.moves.length).fill(null);
  if(incoming.clockSeconds){
    for(let i=0;i<clocks.length;i++){
      if(!Number.isFinite(incoming.clockSeconds[i]))continue;
      if(Number.isFinite(clocks[i])){
        if(clocks[i]!==incoming.clockSeconds[i])disagreements.add(i+1);
      }else if(!disagreements.has(i+1))clocks[i]=incoming.clockSeconds[i];
    }
  }
  if(clocks.some(Number.isFinite))out.clockSeconds=clocks;
  if(disagreements.size)out.clockConflictPlies=[...disagreements].sort((a,b)=>a-b);
  for(const [header,flag] of [['TimeControl','timeControlConflict'],['Termination','terminationConflict']]){
    const a=out.headers[header],b=incoming.headers[header];
    if(!a&&b)out.headers[header]=b;
    else if(a&&b&&a.trim().toLowerCase()!==b.trim().toLowerCase())out[flag]=true;
  }
  return out;
}

/** Private ledger of distinct service-observed diagnostic families. Current
 * lesson counters and archived aggregate snapshots are never summed. Existing
 * item-level evidence remains meaningful across curriculum/session reset. */
export function mergeAssessmentHistory(current,previous,archives=[]){
  const sources=[previous?.assessmentHistoryRecords,previous?.assessmentRecords,...archives.map(x=>x?.evidence?.assessmentRecords),current?.assessmentRecords];
  if(!sources.some(Array.isArray))return {};
  const seen=new Map(),families=new Map();
  let truncated=!!(previous?.assessmentHistoryTruncated||previous?.historyTruncated||current?.historyTruncated);
  for(const list of sources){
    if(list===undefined)continue;
    if(!Array.isArray(list))return input();
    for(const r of list){
      const validText=v=>typeof v==='string'&&v.length>0&&v.length<=160&&!/[\p{Cc}\p{Cf}]/u.test(v);
      if(!r||!validText(r.itemId)||!validText(r.family)||!validText(r.topic)||!Number.isSafeInteger(r.occurredAt)||r.occurredAt<0||r.occurredAt>253402300799999||
        typeof r.correct!=='boolean'||r.difficulty!==undefined&&r.difficulty!==null&&![1,2,3].includes(r.difficulty))
        return fail('learning_unavailable','Stored assessment evidence is invalid.');
      const receipt={itemId:r.itemId,family:r.family,topic:r.topic,difficulty:r.difficulty??null,occurredAt:r.occurredAt,
        correct:r.correct,afterRelatedPractice:r.afterRelatedPractice===true};
      const identity=JSON.stringify([receipt.itemId,receipt.occurredAt]),serialized=JSON.stringify(receipt);
      if(seen.has(identity)&&seen.get(identity)!==serialized)
        return fail('learning_unavailable','Stored diagnostic receipts disagree.');
      seen.set(identity,serialized);
      const first=families.get(receipt.family);
      if(!first||receipt.occurredAt<first.occurredAt||receipt.occurredAt===first.occurredAt&&receipt.itemId<first.itemId)families.set(receipt.family,receipt);
    }
  }
  const ordered=[...families.values()].sort((a,b)=>a.occurredAt-b.occurredAt||a.itemId.localeCompare(b.itemId));
  const records=[];let bytes=2;
  for(const receipt of ordered){const size=Buffer.byteLength(JSON.stringify(receipt))+1;
    if(bytes+size>ASSESSMENT_HISTORY_BYTES){truncated=true;break;}bytes+=size;records.push(receipt);}
  return {assessmentHistoryRecords:records,assessmentHistoryTruncated:truncated};
}


/**
 * A separate, bounded multi-tenant store. The operator, never an MCP client,
 * chooses the path, capacities and verifier. No raw account IDs appear in
 * assistant-callable tools. Account handles perform a fresh authorization
 * check against the DB and expiry before each operation.
 */
export function openAccountStore(path,{oauthVerifier=null,now=Date.now,maxAccounts=250,
  maxUserBytes=128*MIB,maxDbBytes=256*MIB,learningService=null,skillProfileBuilder=null}={}){
  asInt(maxAccounts,1,10000);asInt(maxUserBytes,65536,128*MIB);asInt(maxDbBytes,1*MIB,4*1024*MIB);
  if(maxUserBytes>maxDbBytes||typeof now!=='function'||oauthVerifier!==null&&typeof oauthVerifier.verify!=='function'||
    learningService!==null&&!['start','act','plan','getEvidence'].every(method=>typeof learningService[method]==='function')||
    skillProfileBuilder!==null&&typeof skillProfileBuilder!=='function')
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
  const savedLearning=id=>db.prepare('SELECT * FROM account_learning WHERE account_id=?').get(id);
  const usedRecordBytes=id=>db.prepare('SELECT record_bytes FROM account_usage WHERE account_id=?').get(id)?.record_bytes??0;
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
  async function authenticateOAuth(token,{requiredClientId}={}){
    ensureOpen();
    if(!oauthVerifier)return fail('auth_unavailable','OAuth account authorization is not configured.');
    const verified=await oauthVerifier.verify(token);
    ensureOpen();
    if(!verified||!DIGEST.test(verified.identity)||!Number.isSafeInteger(verified.expiresAt)||
        !Array.isArray(verified.scopes)||verified.expiresAt<=clock()||
        requiredClientId!==undefined&&verified.clientId!==requiredClientId)return unauthorized();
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
        updatedAt:new Date(a.updated_ms).toISOString(),learningSaved:!!savedLearning(id),
        counts:Object.fromEntries(['games','lines','practice'].map(k=>[k,db.prepare('SELECT count(*) AS n FROM account_record WHERE account_id=? AND kind=?').get(id,k).n]))};
    };
    const getRow=(id,kind,key)=>db.prepare('SELECT * FROM account_record WHERE account_id=? AND kind=? AND id=?').get(id,kind,key);
    const quota=(id,kind,bytes,previousBytes=null)=>{
      if(previousBytes===null&&LIMITS[kind]!==undefined&&db.prepare('SELECT count(*) AS n FROM account_record WHERE account_id=? AND kind=?').get(id,kind).n>=LIMITS[kind])return capacity();
      const used=usedRecordBytes(id)+(savedLearning(id)?.bytes??0);
      if(used+bytes-(previousBytes??0)>maxUserBytes)return capacity();
    };
    function insert(id,kind,key,record){
      const payload=JSON.stringify(record),bytes=Buffer.byteLength(payload),at=clock();
      if(bytes>LIMITS.gameBytes)return input();
      quota(id,kind,bytes);
      db.prepare('INSERT INTO account_record VALUES(?,?,?,?,1,?,?,?)').run(id,kind,key,payload,bytes,at,at);
      return rowView(getRow(id,kind,key));
    }
    function upsertGame(id,{id:key,record}){
      const prev=getRow(id,'games',key);
      if(!prev)return {duplicate:false,enriched:false,game:insert(id,'games',key,record)};
      const merged=mergeGameEvidence(JSON.parse(prev.payload),record);
      const payload=JSON.stringify(merged),enriched=payload!==prev.payload;
      if(enriched){
        const bytes=Buffer.byteLength(payload);if(bytes>LIMITS.gameBytes)return input();
        quota(id,'games',bytes,prev.bytes);
        db.prepare('UPDATE account_record SET payload=?,bytes=?,version=version+1,updated_ms=max(updated_ms,?) WHERE account_id=? AND kind=? AND id=? AND version=?')
          .run(payload,bytes,clock(),id,'games',key,prev.version);
      }
      return {duplicate:true,enriched,game:rowView(enriched?getRow(id,'games',key):prev)};
    }
    function list(kind,{after,limit=20}={}){
      const id=need(ACCOUNT_SCOPES.read);asInt(limit,1,50);
      if(after!==undefined)asId(after);
      const rows=db.prepare('SELECT * FROM account_record WHERE account_id=? AND kind=? AND id>? ORDER BY id LIMIT ?').all(id,kind,after??'',limit+1);
      const entries=[];let bytes=0;
      for(const r of rows.slice(0,limit)){
        let row=rowView(r);
        if(kind==='games'){
          const {moves,startFen,endFen,headers,clockSeconds,clockConflictPlies,...summary}=row;
          const headline=Object.fromEntries(['White','Black','UTCDate','Date','TimeControl','Termination','ECO','Opening','WhiteElo','BlackElo']
            .filter(k=>headers[k]!==undefined).map(k=>[k,Array.from(headers[k]).slice(0,128).join('')]));
          const conflicts=new Set(clockConflictPlies??[]);
          row={...summary,headers:headline,plies:moves.length,
            clockPlies:clockSeconds?.filter((v,i)=>Number.isFinite(v)&&!conflicts.has(i+1)).length??0,
            ...(conflicts.size?{clockConflicts:conflicts.size}:{})};
        }
        const size=Buffer.byteLength(JSON.stringify(row));
        if(entries.length&&bytes+size>56*1024)break;
        bytes+=size;entries.push(row);
      }
      return {entries,next:rows.length>entries.length?entries.at(-1).id:null};
    }
    function readCareer(id,request,details=true){
      const rows=db.prepare("SELECT id,payload,updated_ms FROM account_record WHERE account_id=? AND kind='games'").iterate(id);
      const unpack=function*(){for(const row of rows)yield {id:row.id,game:JSON.parse(row.payload),updatedMs:row.updated_ms};};
      const report=accountCareerReport(unpack(),JSON.parse(account(id).profile),request,{details});
      need(ACCOUNT_SCOPES.read);
      return report;
    }
    function writeExport(write){
      if(typeof write!=='function')return input();
      return transaction(()=>{
        const id=need(ACCOUNT_SCOPES.manage),learning=savedLearning(id);
        const head={format:'openchess-account-export-v1',profile:view(id),
          ...(learning?{learning:evidenceView(learning,{includeHistory:true})}:{})};
        write(JSON.stringify(head).slice(0,-1)+',"records":[');
        let first=true;
        for(const row of db.prepare('SELECT * FROM account_record WHERE account_id=? ORDER BY kind,id').iterate(id)){
          write((first?'':',')+JSON.stringify({kind:row.kind,...rowView(row)}));first=false;
        }
        write(']}\n');
        need(ACCOUNT_SCOPES.manage);
      });
    }
    const eraseRecord=(kind,id,version)=>transaction(()=>{
      const owner=need(ACCOUNT_SCOPES.write);
      if(!db.prepare('DELETE FROM account_record WHERE account_id=? AND kind=? AND id=? AND version=?').run(owner,kind,asId(id),asVersion(version)).changes)
        return conflict();
      return {deleted:true};
    });
    const requireLearning=()=>{
      if(!learningService)return fail('learning_unavailable','Saved account learning is not configured on this service.');
    };
    function learningCall(fn){
      try{return fn();}
      catch(e){
        if(e?.code==='INVALID_LEARNING_SESSION')return fail('learning_expired','The saved learning continuation expired or its verified curriculum revision changed.');
        if(e?.name==='ConsumerLearningError')return fail('learning_input',e.message);
        throw e;
      }
    }
    function publicLearning(result){
      const {session,...safe}=result;
      return {...safe,sessionNotice:'Saved within this authenticated profile. Keep no token in chat; use the current version to continue.',
        accountAttribution:LEARNING_ATTRIBUTION};
    }
    function evidenceView(row){
      return {saved:true,version:row.version,updatedAt:new Date(row.updated_ms).toISOString(),
        latestEvidence:JSON.parse(row.evidence),archivedEvidence:JSON.parse(row.archive),accountAttribution:LEARNING_ATTRIBUTION};
    }
    function persistLearning(id,result,previous,archived){
      const token=result?.session;
      if(typeof token!=='string'||Buffer.byteLength(token)>LEARNING_TOKEN_BYTES)
        return fail('learning_unavailable','The validated learning continuation is not usable.');
      const evidence=learningCall(()=>learningService.getEvidence({session:token}));
      const currentJson=JSON.stringify(evidence),history=mergeAssessmentHistory(evidence,previous?JSON.parse(previous.evidence):null,archived);
      const evidenceJson=JSON.stringify({...evidence,...history}),archiveJson=JSON.stringify(archived);
      if(typeof currentJson!=='string'||Buffer.byteLength(currentJson)>LEARNING_EVIDENCE_BYTES||
        Buffer.byteLength(evidenceJson)>LEARNING_EVIDENCE_BYTES+ASSESSMENT_HISTORY_BYTES+256||
        Buffer.byteLength(archiveJson)>LEARNING_EVIDENCE_BYTES*3)
        return fail('learning_unavailable','The validated learning evidence exceeded its bound.');
      const bytes=Buffer.byteLength(token)+Buffer.byteLength(evidenceJson)+Buffer.byteLength(archiveJson);
      if(usedRecordBytes(id)+bytes>maxUserBytes)return capacity();
      const at=clock();
      let version=1;
      if(!previous)db.prepare('INSERT INTO account_learning VALUES(?,?,?,?,1,?,?)').run(id,token,evidenceJson,archiveJson,bytes,at);
      else{
        version=previous.version+1;
        if(!db.prepare('UPDATE account_learning SET continuation=?,evidence=?,archive=?,version=?,bytes=?,updated_ms=max(updated_ms,?) WHERE account_id=? AND version=?')
          .run(token,evidenceJson,archiveJson,version,bytes,at,id,previous.version).changes)return conflict();
      }
      return {saved:true,version,learning:publicLearning(result)};
    }
    return Object.freeze({
      scopes:Object.freeze([...scopes]),rateLimitKey,learningEnabled:!!learningService,skillProfileEnabled:!!skillProfileBuilder,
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
        need(ACCOUNT_SCOPES.write);const parsed=normalizedBatch(pgn,1);
        if(parsed.rejected.length||parsed.games.length!==1)return input();
        return transaction(()=>upsertGame(need(ACCOUNT_SCOPES.write),parsed.games[0]));
      },
      saveCompletedGames(pgn){
        need(ACCOUNT_SCOPES.write);const parsed=normalizedBatch(pgn,20);
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.write);let inserted=0,duplicates=0,enriched=0;
          const saved=[];
          for(const g of parsed.games){
            const result=upsertGame(id,g);
            if(result.duplicate)duplicates++;else inserted++;
            if(result.enriched)enriched++;
            saved.push({game:g.index,id:result.game.id,duplicate:result.duplicate,enriched:result.enriched,
              ...(result.game.clockConflictPlies?.length?{clockConflicts:result.game.clockConflictPlies.length}:{})});
          }
          return {inserted,duplicates,enriched,rejected:parsed.rejected,saved};
        });
      },
      listGames(opts){return list('games',opts);},
      getGame(key){const row=getRow(need(ACCOUNT_SCOPES.read),'games',asId(key));if(!row)return missing();return rowView(row);},
      deleteGame(key,expectedVersion){return eraseRecord('games',key,expectedVersion);},
      careerReport(request){return readCareer(need(ACCOUNT_SCOPES.read),request);},
      careerTotals(request){return readCareer(need(ACCOUNT_SCOPES.read),request,false);},
      compareCareer({left,right}={}){
        shape({left,right},['left','right']);
        const id=need(ACCOUNT_SCOPES.read);
        if(!left||!right)return input();
        const a=readCareer(id,left,false),b=readCareer(id,right,false);
        if(a.player.trim().normalize('NFC').toLowerCase()!==b.player.trim().normalize('NFC').toLowerCase())return input();
        const diff=(x,y)=>typeof x==='number'&&typeof y==='number'?Math.round((x-y)*100)/100:null;
        return {kind:'saved-performance-comparison',left:a,right:b,differences:{scorePercentagePoints:diff(a.overall.scorePercentage,b.overall.scorePercentage),
          winPercentagePoints:diff(a.overall.winPercentage,b.overall.winPercentage),timeTroubleMovePercentagePoints:diff(a.overall.timeTroubleMovePercentage,b.overall.timeTroubleMovePercentage)},
          limitations:['Descriptive comparison of all matching saved records. Cohorts can overlap and are not randomized; opponent strength, era, pool and source may differ. These differences do not establish causal effects or playing strength.']};
      },
      skillProfile(request={}){
        if(!skillProfileBuilder)return fail('unavailable','Player skill assessment is not configured.');
        const id=need(ACCOUNT_SCOPES.read),row=savedLearning(id);
        shape(request,['player']);
        const pref=JSON.parse(account(id).profile);
        let careerReport;
        const aliases=[...new Set([pref.chessComUsername,pref.lichessUsername].filter(Boolean))];
        if(request.player!==undefined||aliases.length===1)
          careerReport=readCareer(id,request);
        let learningEvidence;
        if(row){
          const {assessmentHistoryRecords,assessmentHistoryTruncated,...current}=JSON.parse(row.evidence);
          const merged=mergeAssessmentHistory(current,{assessmentHistoryRecords,assessmentHistoryTruncated},JSON.parse(row.archive));
          learningEvidence=merged.assessmentHistoryRecords?{...current,assessmentRecords:merged.assessmentHistoryRecords,
            historyTruncated:merged.assessmentHistoryTruncated}:current;
        }
        const profile=skillProfileBuilder({learningEvidence,careerReport});
        need(ACCOUNT_SCOPES.read);
        return profile;
      },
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
      // A sealed continuation can never be submitted by a caller. This
      // service starts it after authenticating the existing account, retains
      // the latest token privately, and serializes changes with a CAS version.
      startLearning(options={},settings={}){
        requireLearning();
        shape(options,['mode','focus','minutes','exerciseId','timedSeconds','assessmentBand','diagnosticLevel']);
        shape(settings,['expectedVersion','resetExpired']);
        if(settings.resetExpired!==undefined)truth(settings.resetExpired);
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.write),old=savedLearning(id);
          if(old?asVersion(settings.expectedVersion)!==old.version:settings.expectedVersion!==undefined)return conflict();
          let response,archived=old?JSON.parse(old.archive):[];
          const priorAssessmentRecords=(options.assessmentBand||options.diagnosticLevel)&&old?(mergeAssessmentHistory({},JSON.parse(old.evidence),archived).assessmentHistoryRecords??[]):[];
          try{
            response=learningCall(()=>learningService.start({...options,...(old?{session:old.continuation}:{})},{priorAssessmentRecords}));
          }catch(e){
            if(!old||e.code!=='learning_expired'||settings.resetExpired!==true)throw e;
            const {assessmentHistoryRecords,assessmentHistoryTruncated,...snapshotEvidence}=JSON.parse(old.evidence);
            archived=[...archived,{evidence:snapshotEvidence,savedAt:new Date(old.updated_ms).toISOString(),
              reason:'expired-or-revised-curriculum'}].slice(-3);
            response=learningCall(()=>learningService.start(options,{priorAssessmentRecords}));
          }
          return persistLearning(id,response,old,archived);
        });
      },
      getLearning(){
        requireLearning();
        const id=need(ACCOUNT_SCOPES.read),row=savedLearning(id);
        if(!row)return {saved:false};
        try{
          return {saved:true,version:row.version,learning:publicLearning(learningCall(()=>learningService.act({session:row.continuation,action:'resume'})))};
        }catch(e){
          if(e.code!=='learning_expired')throw e;
          return {...evidenceView(row),continuationExpired:true,
            message:'Saved lesson cannot be resumed; explicitly start again with resetExpired=true and the current version. Earlier evidence is retained separately.'};
        }
      },
      advanceLearning(o){
        requireLearning();shape(o,['action','move','answer','expectedVersion']);
        if(o.action==='resume')return input();
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.write),row=savedLearning(id);
          if(!row||row.version!==asVersion(o.expectedVersion))return conflict();
          const {expectedVersion,...action}=o;
          const response=learningCall(()=>learningService.act({session:row.continuation,...action}));
          return persistLearning(id,response,row,JSON.parse(row.archive));
        });
      },
      planLearning(options={}){
        requireLearning();shape(options,['minutes','focus','days']);
        const id=need(ACCOUNT_SCOPES.read),row=savedLearning(id);
        const plan=learningCall(()=>learningService.plan({...options,...(row?{session:row.continuation}:{})}));
        return {...plan,accountAttribution:LEARNING_ATTRIBUTION};
      },
      getLearningEvidence(){
        const row=savedLearning(need(ACCOUNT_SCOPES.read));
        return row?evidenceView(row):{saved:false};
      },
      eraseLearning(expectedVersion){
        return transaction(()=>{
          const id=need(ACCOUNT_SCOPES.write);
          if(!db.prepare('DELETE FROM account_learning WHERE account_id=? AND version=?').run(id,asVersion(expectedVersion)).changes)return conflict();
          return {deleted:true};
        });
      },
      // Intentionally not assistant-callable: use an explicit human-controlled
      // local management interface. A manage-scoped authorization is required.
      managementSnapshot(){
        if(!scopes.includes(ACCOUNT_SCOPES.manage))return fail('insufficient_scope','Profile management authorization is required.');
        const id=authorize();
        return id===undefined?{enrolled:false,profileKey:null}:{enrolled:true,profileKey:id,profile:view(id)};
      },
      writeProfileExport(write){return writeExport(write);},
      exportProfile(){
        const chunks=[];writeExport(chunk=>chunks.push(chunk));return JSON.parse(chunks.join(''));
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
    const staging=stageOutput(destination);
    try{
      await backup(db,staging);
      const copy=new DatabaseSync(staging);
      try{
        copy.exec('PRAGMA secure_delete=ON;BEGIN IMMEDIATE;DELETE FROM local_session;PRAGMA application_id='+BACKUP_APP_ID+';COMMIT;VACUUM;');
      }finally{copy.close();}
      publishOutput(staging,destination);
      return {created:true,format:'openchess-account-backup-v4',sessionsIncluded:false};
    }finally{discardStage(staging);}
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
  checkPath(source);const read=new DatabaseSync(source,{readOnly:true});let staging;
  try{
    read.exec('PRAGMA trusted_schema=OFF;');
    if(![APP_ID,BACKUP_APP_ID].includes(read.prepare('PRAGMA application_id').get().application_id)||
      ![2,3,VERSION].includes(read.prepare('PRAGMA user_version').get().user_version)||
      read.prepare('PRAGMA quick_check').get().quick_check!=='ok'||
      read.prepare('PRAGMA foreign_key_check').get()||
      read.prepare('SELECT count(*) AS n FROM local_session').get().n!==0)
      throw Error('Not a valid session-free account backup.');
    staging=stageOutput(destination);
    await backup(read,staging);
    const copy=new DatabaseSync(staging);
    let outcome;
    try{
      copy.exec('PRAGMA foreign_keys=ON;PRAGMA secure_delete=ON;BEGIN IMMEDIATE;');
      const keep=new Set(keepAccountIds);
      const ids=copy.prepare('SELECT id FROM account').all();
      const present=new Set(ids.map(row=>row.id));
      if(keepAccountIds.some(id=>!present.has(id)))throw Error('An account on the survivor list is not present in this snapshot.');
      let restored=0;
      for(const {id} of ids){if(keep.has(id))restored++;else copy.prepare('DELETE FROM account WHERE id=?').run(id);}
      copy.exec('PRAGMA application_id='+APP_ID+';COMMIT;VACUUM;');
      outcome={restored,discarded:ids.length-restored,sessionsRestored:0};
    }finally{copy.close();}
    publishOutput(staging,destination);
    return outcome;
  }finally{read.close();if(staging)discardStage(staging);}
}
