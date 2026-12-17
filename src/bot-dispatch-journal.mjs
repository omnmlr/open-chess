import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {openSync,closeSync,mkdirSync,lstatSync} from 'node:fs';
import {dirname} from 'node:path';

const APPLICATION_ID=1329808194, TTL=300_000, CREATE_SPACING=120_000;
const digestOf=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const name=/^[a-z0-9_-]{1,32}$/;
const id=/^[A-Za-z0-9]{8}$/;
const statusSet=new Set(['created','acknowledged','uncertain','refused','played']);

function scopeOf(i) {
  if(!name.test(i?.owner??'')||!name.test(i?.opponent??'')||i.owner===i.opponent) return null;
  if(i.action==='accept'&&id.test(i.challengeId??''))return 'accept:'+digestOf([i.owner,i.challengeId]);
  if(i.action==='create')return 'create:'+digestOf([i.owner,i.opponent]);
  if(id.test(i.gameId??'')&&Number.isInteger(i.expectedPly)&&i.expectedPly>=0&&i.expectedPly<1024)
    return 'move:'+digestOf([i.gameId,i.expectedPly]);
  return null;
}

export function openBotJournal(path) {
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  try {closeSync(openSync(path,'wx',0o600));} catch(error){if(error.code!=='EEXIST')throw error;}
  const meta=lstatSync(path);
  if(!meta.isFile() || process.platform!=='win32'&&(meta.mode&0o077)!==0)
    throw Error('BOT journal must be a private regular local file.');
  const db=new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=3000;PRAGMA trusted_schema=OFF;BEGIN IMMEDIATE;');
    const app=db.prepare('PRAGMA application_id').get().application_id;
    if(app!==APPLICATION_ID){
      if(app!==0||db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get())
        throw Error('This is not an OpenChess BOT journal.');
      db.exec('PRAGMA application_id='+APPLICATION_ID);
    }
    db.exec(`CREATE TABLE IF NOT EXISTS bot_dispatch_v1(
      scope TEXT NOT NULL, adapter_key TEXT PRIMARY KEY, approved_digest TEXT NOT NULL UNIQUE,
      started INTEGER NOT NULL, updated INTEGER NOT NULL, status TEXT NOT NULL, provider_id TEXT
    ) STRICT; CREATE INDEX IF NOT EXISTS bot_dispatch_scope_v1 ON bot_dispatch_v1(scope,started DESC);
    CREATE TABLE IF NOT EXISTS bot_wire_state_v1(
      slot INTEGER PRIMARY KEY CHECK(slot=1), cooling_until INTEGER NOT NULL,
      lease_until INTEGER NOT NULL, lease_owner TEXT
    ) STRICT;
    INSERT INTO bot_wire_state_v1 VALUES(1,0,0,NULL) ON CONFLICT DO NOTHING;
    COMMIT;`);
    return db;
  } catch(error){db.close();throw error;}
}

// Adapter callbacks receive a single in-memory approval. A UNIQUE insert is
// committed before the POST. Crash/abort/unknown responses never erase the row.
export function botDispatchApproval(db,{intent,digest,now=()=>Date.now()}) {
  const scope=scopeOf(intent), approvedAt=now();
  if(!scope||!Number.isSafeInteger(approvedAt)||approvedAt<0||digestOf(intent)!==digest)
    throw Error('Invalid BOT dispatch approval.');
  const adapterKey=scope.startsWith('create:')?'create:'+digest:scope.startsWith('accept:')?scope:
    'lichess-bot-move:'+intent.gameId+':'+intent.expectedPly;
  function claimDispatch(p) {
    const at=now();
    if(p.signal?.aborted||!Number.isSafeInteger(at)||at<approvedAt||at-approvedAt>TTL||
      p.dispatchKey!==adapterKey||
      p.digest!==digest||digestOf(p.intent)!==digest)return false;
    db.exec('BEGIN IMMEDIATE');
    try{
      const canRepeat=scope.startsWith('create:');
      const previous=db.prepare(`SELECT 1 FROM bot_dispatch_v1 WHERE scope=?
        AND (?=0 OR status<>'created' OR ?-updated<?) LIMIT 1`)
        .get(scope,canRepeat?1:0,at,CREATE_SPACING);
      const claimed=!previous&&db.prepare(`INSERT INTO bot_dispatch_v1 VALUES(?,?,?,?,?,'dispatch-reserved',NULL)
        ON CONFLICT DO NOTHING`).run(scope,p.dispatchKey,digest,at,at).changes===1;
      db.exec('COMMIT');
      return claimed;
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  function receipt(r) {
    if(!statusSet.has(r?.status))return;
    const p=r.challengeId??r.gameId??null;
    // A refusal after reservation could be an interrupted caller. Preserve the hold.
    const status=r.status==='refused'?'uncertain':r.status;
    db.prepare(`UPDATE bot_dispatch_v1 SET status=?,provider_id=?,updated=?
      WHERE scope=? AND approved_digest=? AND status<>'played'`)
      .run(status,typeof p==='string'&&id.test(p)?p:null,now(),scope,digest);
  }
  function inspect(){
    return db.prepare(`SELECT status,started,updated,provider_id AS providerId,approved_digest=? AS matchingApproval
      FROM bot_dispatch_v1 WHERE scope=? ORDER BY started DESC,rowid DESC LIMIT 1`).get(digest,scope)??null;
  }
  return {claimDispatch,receipt,inspect};
}

export function botWirePause(db,now=Date.now()){
  const wire=db.prepare('SELECT cooling_until,lease_until FROM bot_wire_state_v1 WHERE slot=1').get();
  if(wire.cooling_until>now)return {status:'refused',code:'provider-cooldown',retryAfterSeconds:Math.ceil((wire.cooling_until-now)/1000)};
  if(wire.lease_until>now)return {status:'refused',code:'provider-operation-in-progress'};
  return null;
}

// Lichess documents serial requests and a minimum minute after 429. A shared
// same-machine lease covers response consumption across the operation's calls.
// Its expiry is crash recovery, not an automatic network retry.
export function guardedBotWire(db,{fetchImpl=globalThis.fetch,now=()=>Date.now(),signal}={}){
  const lease=randomUUID(), at=now(), horizon=45_000;
  const grant=db.prepare(`UPDATE bot_wire_state_v1 SET lease_owner=?,lease_until=?
    WHERE slot=1 AND cooling_until<=? AND lease_until<=?`).run(lease,at+horizon,at,at).changes===1;
  if(!grant)return null;
  const limit=AbortSignal.timeout(horizon-1000);
  const release=()=>db.prepare(`UPDATE bot_wire_state_v1 SET lease_until=0,lease_owner=NULL
    WHERE slot=1 AND lease_owner=?`).run(lease);
  const request=async(url,options)=>{
    const current=now();
    if(limit.aborted||signal?.aborted||options.signal?.aborted||
      !db.prepare(`SELECT 1 FROM bot_wire_state_v1 WHERE slot=1 AND lease_owner=? AND lease_until>? AND cooling_until<=?`)
        .get(lease,current,current))throw Error('Provider request is paused or busy.');
    const active=AbortSignal.any([limit,signal,options.signal].filter(Boolean));
    const response=await fetchImpl(url,{...options,signal:active});
    if(response?.status===429){
      const t=now(), raw=response.headers?.get('retry-after')??'';
      const provider=/^\d{1,9}$/.test(raw)?Number(raw)*1000:Date.parse(raw)-t;
      db.prepare('UPDATE bot_wire_state_v1 SET cooling_until=max(cooling_until,?) WHERE slot=1')
        .run(t+Math.max(60_000,Number.isFinite(provider)?provider:0));
    }
    return response;
  };
  const cooldown=()=>{
    const pause=botWirePause(db,now());
    return pause?.code==='provider-cooldown'?pause:null;
  };
  return {request,release,cooldown};
}
