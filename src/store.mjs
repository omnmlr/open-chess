import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,openSync,closeSync,lstatSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {parsePgn,digest} from './history.mjs';
import {initEvidenceStorage,exportEvidenceStorage,eraseEvidenceStorage} from './evidence-storage.mjs';
import {initRepertoire,exportRepertoire,eraseRepertoire} from './repertoire.mjs';
import {initStudyMemory,exportAllStudyMemory,eraseAllStudyMemory} from './study-memory.mjs';
import {initReviewJournal,exportReviews} from './review-journal.mjs';
import {initStudyJournal,exportStudyJournal,eraseStudyJournal} from './study-journal.mjs';
import {initArchiveIndex,upsertArchiveGame,queryArchiveIds,iterateArchiveIds,localArchivePage,localArchiveSnapshot,archivePlayedTime} from './archive-index.mjs';
const PLAYER_APPLICATION_ID=1329808208;
export const defaultDb=()=>resolve(process.env.OPENCHESS_DB||join(homedir(),'.openchess','player.sqlite'));
export function openStore(path=defaultDb()){
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  try {closeSync(openSync(path,'wx',0o600));} catch(error){ if(error.code!=='EEXIST')throw error; }
  if(!lstatSync(path).isFile())throw Error('Player database must be a regular local file');
  const db=new DatabaseSync(path);
  try{
    db.exec('PRAGMA busy_timeout=3000;PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF;BEGIN IMMEDIATE;');
    const app=db.prepare('PRAGMA application_id').get().application_id;
    if(app!==PLAYER_APPLICATION_ID){
      if(app!==0 || db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get())throw Error('This is not an OpenChess player database. Select a new path or a valid OpenChess backup.');
      db.exec('PRAGMA application_id='+PLAYER_APPLICATION_ID);
    }
    db.exec(`
    CREATE TABLE IF NOT EXISTS games(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sources(source TEXT NOT NULL, external_id TEXT NOT NULL, game TEXT NOT NULL REFERENCES games ON DELETE CASCADE, PRIMARY KEY(source,external_id));
    CREATE TABLE IF NOT EXISTS exercises(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts(id INTEGER PRIMARY KEY,payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS observations(id TEXT PRIMARY KEY,payload TEXT NOT NULL);`);
    initEvidenceStorage(db);
    initArchiveIndex(db);
    initRepertoire(db);
    initStudyJournal(db);
    initStudyMemory(db);
    initReviewJournal(db);
    db.exec('COMMIT');
    return db;
  }catch(error){db.close();throw error;}
}
const get=(db,table,id)=>{const row=db.prepare(`SELECT payload FROM ${table} WHERE id=?`).get(id);return row?JSON.parse(row.payload):null;};
const all=(db,table,limit=10000)=>db.prepare(`SELECT payload FROM ${table} ORDER BY rowid DESC LIMIT ?`).all(limit).map(r=>JSON.parse(r.payload));
const put=(db,table,id,payload)=>db.prepare(`INSERT OR IGNORE INTO ${table} VALUES (?,?)`).run(id,JSON.stringify(payload)).changes;
const joined=(db,g)=>{
  if(!g)return null;
  const provenance=db.prepare('SELECT source,external_id AS sourceId FROM sources WHERE game=? ORDER BY source,external_id').all(g.id);
  return {...g,provenance};
};
export const game=(db,id)=>joined(db,get(db,'games',id));
export const playedTime=archivePlayedTime;
export const filteredGames=(db,filters)=>queryArchiveIds(db,filters).map(id=>game(db,id));
/** Complete local traversal with one parsed replay in memory at a time. */
export function* iterateArchiveGames(db,filters={}){
  for(const id of iterateArchiveIds(db,filters)){
    const record=game(db,id);
    if(record)yield record;
  }
}
export const localCareerSnapshot=localArchiveSnapshot;
export function localCareerPage(db,filters,after,upper,limit){
  const page=localArchivePage(db,filters,after,upper,limit);
  return {...page,records:page.records.map(r=>({cursor:r.cursor,game:game(db,r.id)}))};
}
export const games=(db,limit=10000)=>filteredGames(db,{limit});
export const exercise=(db,id)=>get(db,'exercises',id);
export const exercises=db=>all(db,'exercises');
export const attempts=db=>all(db,'attempts');
export const observations=db=>all(db,'observations');
export function saveExercise(db,item){return put(db,'exercises',item.id,item);}
export function saveObservation(db,id,item){return put(db,'observations',id,item);}
export function addAttempt(db,item){db.prepare('INSERT INTO attempts(payload) VALUES (?)').run(JSON.stringify(item));}
// A source ID is a provenance key, not permission to merge unrelated games.
// Earlier archive schemas discarded clocks/termination; re-import may enrich
// only the same canonical replay and never overwrite already recorded data.
const normalizedHeader=x=>typeof x==='string'?x.trim().toLowerCase():'';
function sameCanonicalReplay(a,b){
  if(!a||!b||a.startFen!==b.startFen||a.result!==b.result||a.plies?.length!==b.plies?.length)return false;
  const x=a.headers??{},y=b.headers??{};
  const identity=h=>[h.White,h.Black,h.UTCDate??h.Date,h.UTCTime,h.Round].map(normalizedHeader);
  return JSON.stringify(identity(x))===JSON.stringify(identity(y))&&a.plies.every((move,i)=>move.uci===b.plies[i].uci&&move.turn===b.plies[i].turn);
}
function enrichArchiveReplay(db,previous,incoming){
  if(!sameCanonicalReplay(previous,incoming))return false;
  let changed=false;
  for(let i=0;i<previous.plies.length;i++){
    if(!Number.isFinite(previous.plies[i].clockSeconds)&&Number.isFinite(incoming.plies[i].clockSeconds)){
      previous.plies[i].clockSeconds=incoming.plies[i].clockSeconds;changed=true;
    }
  }
  if(!previous.headers?.Termination&&incoming.headers?.Termination){previous.headers??={};previous.headers.Termination=incoming.headers.Termination;changed=true;}
  if(previous.source==='pgn'&&incoming.source!=='pgn'&&incoming.sourceId){
    previous.source=incoming.source;previous.sourceId=incoming.sourceId;
    previous.timeClass=incoming.timeClass;previous.playedAt=incoming.playedAt;previous.rated=incoming.rated;changed=true;
  }else if(previous.source===incoming.source&&previous.sourceId&&previous.sourceId===incoming.sourceId){
    for(const key of ['timeClass','playedAt','rated'])if(previous[key]===undefined&&incoming[key]!==undefined){previous[key]=incoming[key];changed=true;}
  }
  if(changed){db.prepare('UPDATE games SET payload=? WHERE id=?').run(JSON.stringify(previous),previous.id);upsertArchiveGame(db,previous);}
  return true;
}
export function importHistory(db,entries){
  let inserted=0,duplicates=0;const rejected=[]; let index=0;
  db.exec('BEGIN IMMEDIATE');
  try{
    for(const e of entries){
      index++;
      const parsed=parsePgn(e.pgn,e.source??'pgn',e.sourceId??null);
      rejected.push(...parsed.rejected.map(x=>({input:index,...x})));
      if(e.sourceId && parsed.games.length!==1){if(parsed.games.length>1)rejected.push({input:index, reason:'One source ID must identify one game'});continue;}
      for(const g of parsed.games){
        if(e.timeClass)g.timeClass=e.timeClass;
        if(Number.isSafeInteger(e.playedAt) && e.playedAt>=0)g.playedAt=e.playedAt;
        if(typeof e.rated==='boolean')g.rated=e.rated;
        if(e.sourceId){
          const linked=db.prepare('SELECT game FROM sources WHERE source=? AND external_id=?').get(g.source,e.sourceId);
          if(linked){
            const previous=get(db,'games',linked.game);
            if(enrichArchiveReplay(db,previous,g))duplicates++;
            else rejected.push({input:index,reason:'Source ID already refers to a different replay'});
            continue;
          }
        }
        if(e.sourceId){
          const existing=get(db,'games',g.id);
          if(existing?.sourceId && (existing.source!==g.source||existing.sourceId!==g.sourceId)){
            g.id=digest(JSON.stringify([g.id,g.source,e.sourceId])).slice(0,32);
          }
        }

        const n=put(db,'games',g.id,g);inserted+=n;duplicates+=1-n;
        if(n)upsertArchiveGame(db,g);
        if(!n){
          const previous=get(db,'games',g.id);
          if(!enrichArchiveReplay(db,previous,g)){rejected.push({input:index,reason:'Game ID does not match existing replay'});continue;}
        }
        if(e.sourceId)db.prepare('INSERT INTO sources VALUES(?,?,?)').run(g.source,e.sourceId,g.id);
      }
    }
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  return {inserted,duplicates,rejected};
}
export function exportPlayer(db,{includePrivateStudyNotes=false}={}){
  const complete=(table,order='DESC')=>db.prepare(`SELECT payload FROM ${table} ORDER BY rowid ${order}`).all().map(r=>JSON.parse(r.payload));
  return {format:'openchess-player-v1',games:complete('games'),sources:db.prepare('SELECT source,external_id,game FROM sources ORDER BY source,external_id').all(),exercises:complete('exercises'),attempts:complete('attempts','ASC'),observations:complete('observations'),evidence:exportEvidenceStorage(db),repertoire:exportRepertoire(db),studyJournal:exportStudyJournal(db),reviews:exportReviews(db),studyMemory:exportAllStudyMemory(db,{includeNotes:includePrivateStudyNotes===true})};
}
export function erasePlayer(db){
  db.exec('PRAGMA secure_delete=ON;BEGIN IMMEDIATE;');
  try{
    db.exec('DELETE FROM games;DELETE FROM exercises;DELETE FROM attempts;DELETE FROM observations;');
    eraseEvidenceStorage(db);
    eraseRepertoire(db);
    eraseStudyJournal(db);
    eraseAllStudyMemory(db);
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  db.exec('VACUUM');
}

/** SQLite's consistent online backup; local output is explicitly created, never overwritten. */
export async function backupPlayer(db,destination){
  const {backup}=await import('node:sqlite');
  const fd=openSync(destination,'wx',0o600);closeSync(fd);
  try {await backup(db,destination);}
  catch(error){const {unlinkSync}=await import('node:fs');unlinkSync(destination);throw error;}
}
