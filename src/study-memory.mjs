import { randomBytes } from 'node:crypto';

const MAX_ENTRIES=512;
const LIMITS=new Map([['goal',512],['preference',512],['note',2000]]);
const TABLE='study_memory_v1';

export class StudyMemoryError extends Error {
  constructor(code,message){super(message);this.name='StudyMemoryError';this.code=code;}
}
const invalid=(message)=>{throw new StudyMemoryError('STUDY_MEMORY_INPUT',message);};

function scopeKey(value){
  if(typeof value!=='string'||!/^[a-f0-9]{64}$/u.test(value))invalid('Use a verified canonical study scope.');
  return value;
}
function entryKey(value){
  if(typeof value!=='string'||!/^[a-f0-9]{32}$/u.test(value))invalid('Use an OpenChess study memory entry ID.');
  return value;
}
function version(value) {
  if(!Number.isSafeInteger(value)||value<1||value>=Number.MAX_SAFE_INTEGER)invalid('Use the current positive entry version.');
  return value;
}
function clock(now){
  const time=now??Date.now();
  if(!Number.isSafeInteger(time)||time<0||time>8_640_000_000_000_000)invalid('Expected a valid server-local time.');
  return time;
}
function entryText(kind,text){
  const limit=LIMITS.get(kind);
  if(!limit||typeof text!=='string')invalid('Choose goal, preference, or note and provide text.');
  // Restrict input size before iterating it. Keep tab/newline for personal notes,
  // but refuse console controls, undefined Unicode scalars, and bidi overrides.
  if(text.length>limit*2||Buffer.byteLength(text,'utf8')>limit*4||
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text))invalid('Study text is too long or contains unsupported control characters.');
  const clean=text.trim();
  if(!clean||Array.from(clean).length>limit)invalid('Study text must contain 1 to '+limit+' characters.');
  return clean;
}
function noteFlag(value){
  if(typeof value!=='boolean')invalid('includeNotes must be boolean.');
  return value?1:0;
}
function hasTable(db){
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(TABLE);
}

export function initStudyMemory(db){
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    scope_id TEXT NOT NULL, id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('goal','preference','note')),
    text TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>=1),
    created_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL CHECK(updated_ms>=created_ms),
    PRIMARY KEY(scope_id,id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS study_memory_v1_by_scope_kind_age
    ON ${TABLE}(scope_id,kind,updated_ms DESC,id);
  `);
}
function view(row){
  return {
    id:row.id,kind:row.kind,text:row.text,version:row.version,
    createdAt:new Date(row.created_ms).toISOString(),
    updatedAt:new Date(row.updated_ms).toISOString(),
  };
}

/**
 * User-authored local data only, not model-generated inferred preferences.
 * Create with no id or expectedVersion; correct using both returned values.
 * The trusted application resolves scope and must authorize text writes.
 */
export function writeStudyEntry(db,{scopeId,id,kind,text,now,expectedVersion}={}){
  scopeId=scopeKey(scopeId);
  const clean=entryText(kind,text), at=clock(now);
  if(id===undefined){
    if(expectedVersion!==undefined)invalid('Omit expectedVersion when creating an entry.');
    initStudyMemory(db);
    // Single write statement so the cap survives concurrent creators.
    const fresh=randomBytes(16).toString('hex');
    const row=db.prepare(`INSERT INTO ${TABLE}(scope_id,id,kind,text,version,created_ms,updated_ms)
      SELECT ?,?,?,?,1,?,? WHERE (SELECT count(*) FROM ${TABLE} WHERE scope_id=?) < ?
      RETURNING id,kind,text,version,created_ms,updated_ms`).get(scopeId,fresh,kind,clean,at,at,scopeId,MAX_ENTRIES);
    if(!row)throw new StudyMemoryError('STUDY_MEMORY_CAPACITY','Study memory is full for this scope. Delete an entry before adding another.');
    return view(row);
  }
  id=entryKey(id);
  const expected=version(expectedVersion);
  const row=hasTable(db)?db.prepare(`UPDATE ${TABLE}
    SET text=?,version=version+1,updated_ms=max(updated_ms,?)
    WHERE scope_id=? AND id=? AND version=? AND kind=?
    RETURNING id,kind,text,version,created_ms,updated_ms`).get(clean,at,scopeId,id,expected,kind):undefined;
  // An immutable kind prevents a private note from silently becoming public.
  if(!row)throw new StudyMemoryError('STUDY_MEMORY_CONFLICT','This entry, kind or version does not match the current study scope.');
  return view(row);
}

export function listStudyEntries(db,{scopeId,includeNotes=false,limit=50}={}){
  scopeId=scopeKey(scopeId);
  const include=noteFlag(includeNotes);
  if(!Number.isInteger(limit)||limit<1||limit>MAX_ENTRIES)invalid('Study memory limit must be 1 to '+MAX_ENTRIES+'.');
  if(!hasTable(db))return [];
  return db.prepare(`SELECT id,kind,text,version,created_ms,updated_ms FROM ${TABLE}
    WHERE scope_id=? AND (? OR kind!='note')
    ORDER BY updated_ms DESC,id LIMIT ?`).all(scopeId,include,limit).map(view);
}

export function deleteStudyEntry(db,{scopeId,id,expectedVersion}={}){
  scopeId=scopeKey(scopeId);id=entryKey(id);
  const expected=version(expectedVersion);
  if(!hasTable(db))throw new StudyMemoryError('STUDY_MEMORY_CONFLICT','This entry or version does not match the current study scope.');
  db.exec('PRAGMA secure_delete=ON;');
  const result=db.prepare(`DELETE FROM ${TABLE} WHERE scope_id=? AND id=? AND version=?`).run(scopeId,id,expected);
  if(!result.changes)throw new StudyMemoryError('STUDY_MEMORY_CONFLICT','This entry or version does not match the current study scope.');
  return {deleted:true,id};
}

export function exportStudyMemory(db,{scopeId,includeNotes=false}={}){
  return {format:'openchess-study-memory-v1',scopeId:scopeKey(scopeId),includesNotes:!!noteFlag(includeNotes),
    entries:listStudyEntries(db,{scopeId,includeNotes,limit:MAX_ENTRIES})};
}

/** For an explicit local owner backup/export, never an assistant summary. */
export function exportAllStudyMemory(db,{includeNotes=false}={}){
  const include=noteFlag(includeNotes);
  const rows=hasTable(db)?db.prepare(`SELECT scope_id,id,kind,text,version,created_ms,updated_ms FROM ${TABLE}
    WHERE (? OR kind!='note') ORDER BY scope_id,updated_ms DESC,id`).all(include):[];
  return {format:'openchess-study-memory-all-v1',includesNotes:!!include,
    entries:rows.map(r=>({scopeId:r.scope_id,...view(r)}))};
}

export function eraseStudyMemory(db,{scopeId}={}){
  scopeId=scopeKey(scopeId);
  if(!hasTable(db))return {erased:0};
  db.exec('PRAGMA secure_delete=ON;');
  return {erased:db.prepare(`DELETE FROM ${TABLE} WHERE scope_id=?`).run(scopeId).changes};
}

/** For the independently confirmed all-player erase path only. */
export function eraseAllStudyMemory(db){
  if(!hasTable(db))return {erased:0};
  db.exec('PRAGMA secure_delete=ON;');
  return {erased:db.prepare(`DELETE FROM ${TABLE}`).run().changes};
}
