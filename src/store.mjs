import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,openSync,closeSync,lstatSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {parsePgn} from './history.mjs';
export const defaultDb=()=>resolve(process.env.OPENCHESS_DB||join(homedir(),'.openchess','player.sqlite'));
export function openStore(path=defaultDb()){
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  try {closeSync(openSync(path,'wx',0o600));} catch(error){ if(error.code!=='EEXIST')throw error; }
  if(!lstatSync(path).isFile())throw Error('Player database must be a regular local file');
  const db=new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=3000;PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF;
    CREATE TABLE IF NOT EXISTS games(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sources(source TEXT NOT NULL, external_id TEXT NOT NULL, game TEXT NOT NULL REFERENCES games ON DELETE CASCADE, PRIMARY KEY(source,external_id));
    CREATE TABLE IF NOT EXISTS exercises(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts(id INTEGER PRIMARY KEY,payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS observations(id TEXT PRIMARY KEY,payload TEXT NOT NULL);`);
  return db;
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
export function playedTime(g){
  if(Number.isFinite(g.playedAt)&&g.playedAt>=0)return g.playedAt;
  const date=(g.headers.UTCDate??g.headers.Date??'').replaceAll('.','-');
  const time=/^\d{2}:\d{2}:\d{2}$/.test(g.headers.UTCTime??'')?g.headers.UTCTime:'00:00:00';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
  const t=Date.parse(date+'T'+time+'Z');
  return Number.isFinite(t)&&new Date(t).toISOString().startsWith(date+'T')?t:null;
}
export const games=(db,limit=10000)=>all(db,'games',10000).sort((a,b)=>(playedTime(b)??-Infinity)-(playedTime(a)??-Infinity)).slice(0,limit).map(g=>joined(db,g));
export const exercise=(db,id)=>get(db,'exercises',id);
export const exercises=db=>all(db,'exercises');
export const attempts=db=>all(db,'attempts');
export const observations=db=>all(db,'observations');
export function saveExercise(db,item){return put(db,'exercises',item.id,item);}
export function saveObservation(db,id,item){return put(db,'observations',id,item);}
export function addAttempt(db,item){db.prepare('INSERT INTO attempts(payload) VALUES (?)').run(JSON.stringify(item));}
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
        if(e.sourceId && db.prepare('SELECT game FROM sources WHERE source=? AND external_id=?').get(g.source,e.sourceId)){duplicates++;continue;}
        if(e.timeClass)g.timeClass=e.timeClass;
        if(e.playedAt)g.playedAt=e.playedAt;
        const n=put(db,'games',g.id,g);inserted+=n;duplicates+=1-n;
        if(!n && e.sourceId){
          const previous=get(db,'games',g.id);
          if(previous.source==='pgn' && g.source!=='pgn'){
            previous.source=g.source;previous.sourceId=g.sourceId;
            previous.timeClass=g.timeClass;previous.playedAt=g.playedAt;
            db.prepare('UPDATE games SET payload=? WHERE id=?').run(JSON.stringify(previous),g.id);
          }
        }
        if(e.sourceId)db.prepare('INSERT INTO sources VALUES(?,?,?)').run(g.source,e.sourceId,g.id);
      }
    }
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  return {inserted,duplicates,rejected};
}
export function exportPlayer(db){
  const complete=(table,order='DESC')=>db.prepare(`SELECT payload FROM ${table} ORDER BY rowid ${order}`).all().map(r=>JSON.parse(r.payload));
  return {format:'openchess-player-v1',games:complete('games'),sources:db.prepare('SELECT source,external_id,game FROM sources ORDER BY source,external_id').all(),exercises:complete('exercises'),attempts:complete('attempts','ASC'),observations:complete('observations')};
}
export function erasePlayer(db){
  db.exec('PRAGMA secure_delete=ON;BEGIN IMMEDIATE;DELETE FROM games;DELETE FROM exercises;DELETE FROM attempts;DELETE FROM observations;COMMIT;VACUUM;');
}

/** SQLite's consistent online backup; local output is explicitly created, never overwritten. */
export async function backupPlayer(db,destination){
  const {backup}=await import('node:sqlite');
  const fd=openSync(destination,'wx',0o600);closeSync(fd);
  try {await backup(db,destination);}
  catch(error){const {unlinkSync}=await import('node:fs');unlinkSync(destination);throw error;}
}
