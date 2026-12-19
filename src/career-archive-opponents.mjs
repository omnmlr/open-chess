/** Identity evidence derived solely from completed games already in one archive. */
import {setImmediate as yieldToReads} from 'node:timers/promises';
import {archiveGameFilter} from './career-archive-report.mjs';
import {ARCHIVE_DATE_MAX} from './archive-index.mjs';

const INDEX_BATCH=512, FUZZY_CANDIDATES=6000, MAX_NAME=160;
const IDENT=/[\p{L}\p{N}]/u, SAFE=/^[\p{L}\p{M}\p{N} ._'’,()\-]+$/u;
const normalize=s=>typeof s==='string'?s.trim().normalize('NFC').toLowerCase():'';
const safeName=s=>typeof s==='string'&&s.length<=MAX_NAME&&IDENT.test(s)&&SAFE.test(s.trim())&&!/^(?:unknown|anonymous|\?)$/i.test(s.trim());
const key=s=>safeName(s)?normalize(s):'';
const compact=s=>/^[\x00-\x7f]+$/.test(s)?s.replace(/[^A-Za-z0-9]/g,'').slice(0,MAX_NAME):s.normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]/gu,'').slice(0,MAX_NAME);
const escapeSearch=s=>s.replace(/[\\_%]/g,'\\$&');
const upperBound=s=>s+'\u{10FFFF}';

export function archiveOpponentIdentity(name){
 const display=safeName(name)?name.trim().normalize('NFC'):null;
 return {display,key:display?key(display):''};
}

function fromStoredHeader(header,color){
 // careerRecordPgn sanitizes line breaks and escapes slash/quote. Parse only
 // the header prefix, never re-normalize games or invoke provider/engine.
 const tag=color==='white'?'[Black ':'[White ';
 const line=header.split('\n').find(l=>l.startsWith(tag)&&l.endsWith(']'));
 try{return archiveOpponentIdentity(line?JSON.parse(line.slice(tag.length,-1)):null);}
 catch{return archiveOpponentIdentity(null);}
}

export function initArchiveOpponents(db){
 const columns=new Set(db.prepare('PRAGMA table_info(career_archive_games)').all().map(c=>c.name));
 for(const name of ['opponent_name','opponent_key'])if(!columns.has(name))
  db.exec('ALTER TABLE career_archive_games ADD COLUMN '+name+' TEXT');
 // Null is a legacy row not yet indexed; '' is a deliberate unknown.
 db.exec(`CREATE INDEX IF NOT EXISTS career_archive_opponent_pending ON career_archive_games(job,gkey) WHERE opponent_key IS NULL;
 CREATE INDEX IF NOT EXISTS career_archive_opponent_seen ON career_archive_games(job,opponent_key,played_at DESC,gkey) WHERE opponent_key > '';`);
}
function prepareScope(db,job,filters={}){
 const {where,params}=archiveGameFilter(job,filters);
 // Legacy content is unchanged except two derived fields. A fixed bounded
 // batch can resume naturally; an interrupted txn leaves all its rows queued.
 const pending=db.prepare("SELECT gkey,color,substr(pgn,1,4096) header FROM career_archive_games WHERE "+where+" AND opponent_key IS NULL ORDER BY gkey LIMIT ?").all(...params,INDEX_BATCH);
 if(pending.length){
  const update=db.prepare('UPDATE career_archive_games SET opponent_name=?,opponent_key=? WHERE job=? AND gkey=? AND opponent_key IS NULL');
  db.exec('BEGIN IMMEDIATE');
  try{for(const row of pending){const o=fromStoredHeader(row.header.split('\n\n',1)[0],row.color);update.run(o.display,o.key,job,row.gkey);}db.exec('COMMIT');}
  catch(e){db.exec('ROLLBACK');throw e;}
 }
 const all=db.prepare("SELECT count(*) games, coalesce(sum(opponent_key IS NULL),0) pending, coalesce(sum(opponent_key=''),0) unidentified FROM career_archive_games WHERE "+where).get(...params);
 return {where,params,coverage:{selectedGames:all.games,indexedGames:all.games-all.pending,pendingGames:all.pending,unidentifiedGames:all.unidentified,backfilledThisCall:pending.length}};
}

// Scratch is allocated once per synchronous lookup, not for each candidate.
const scratch=()=>[new Uint8Array(38),new Uint8Array(38),new Uint8Array(38)];
// Banded optimal-string-alignment. Outside the tolerance band the length
// difference alone proves rejection; preserve all in-band swaps and edits.
function distance(a,b,limit,buffers){
 const out=limit+1;
 if(Math.abs(a.length-b.length)>limit)return out;
 let [prev2,prev,next]=buffers;
 prev.fill(out);
 for(let j=0;j<=Math.min(b.length,limit);j++)prev[j]=j;
 for(let i=1;i<=a.length;i++){
  const lo=Math.max(1,i-limit),hi=Math.min(b.length,i+limit);
  next[lo-1]=lo===1?i:out;
  next[hi+1]=out;
  const x=a.charCodeAt(i-1),last=a.charCodeAt(i-2);
  for(let j=lo;j<=hi;j++){
   const y=b.charCodeAt(j-1);
   let value=Math.min(out,next[j-1]+1,prev[j]+1,prev[j-1]+(x===y?0:1));
   if(i>1&&j>1&&x===b.charCodeAt(j-2)&&last===y)value=Math.min(value,prev2[j-2]+1);
   next[j]=value;
  }
  const reuse=prev2;prev2=prev;prev=next;next=reuse;
 }
 return prev[b.length];
}
const rootPart=s=>s.replace(/\d+$/,'');
const sound=s=>s.replace(/[aeiouy]|h/gi,'').replace(/(.)\1+/g,'$1');
function ranker(q){
 if(!q)return ()=>[0,'encounters'];
 const a=compact(q),ar=rootPart(a),spoken=sound(ar),bounds=scratch();
 return k=>{
  if(k===q)return [0,'exact'];
  if(k.startsWith(q))return [1,'prefix'];
  if(k.includes(q))return [2,'substring'];
  const b=compact(k),br=rootPart(b);
  if(!a||!b||ar.length<3||br.length<3)return null;
  if(a===b)return [2,'normalized'];
  if(a.length>36||b.length>36)return null;
  const threshold=Math.min(3,Math.floor(a.length/3)),d=distance(a,b,threshold,bounds);
  if(d<=threshold)return [3+d,'spelling'];
  if((ar!==a||br!==b)&&ar.length>=4){
   const dr=distance(ar,br,1,bounds);
   if(dr<=1)return [7+dr,'name-part'];
  }
  if(ar.length>=4&&spoken.length>=3&&spoken===sound(br))return [10,'phonetic-hint'];
  return null;
 };
}

export function discoverArchiveOpponents(db,job,options={}){
 return discover(db,job,options,false).next().value;
}
export async function discoverArchiveOpponentsCooperative(db,job,options,verify){
 const steps=discover(db,job,options,true);
 try{
  let step=steps.next();
  while(!step.done){
   await yieldToReads();
   verify(step.value);
   step=steps.next();
  }
  return step.value;
 }finally{steps.return();}
}
function* discover(db,job,{filters={},query,limit=10,offset=0},allowYield){
 if(query!==undefined&&(!safeName(query)||query.trim().length<2))throw new TypeError('Give at least two characters from the opponent name, or omit it for most played.');
 if(!Number.isSafeInteger(limit)||limit<1||limit>25||!Number.isSafeInteger(offset)||offset<0||offset>6000)throw new RangeError('Invalid opponent candidate page.');
 const {where,params,coverage}=prepareScope(db,job,filters),q=query===undefined?'':key(query);
 // Keep legacy migration reads synchronous: a partial scope need not pin
 // mutable index batches across yields. Completed scopes are checked by the
 // caller before every continuation. Never keep a SQLite txn over a yield.
 const cooperate=allowYield&&coverage.pendingGames===0;
 if(cooperate)yield 'read';
 const select="SELECT opponent_key username, source, count(*) encounters, max(played_at) lastPlayedAt FROM career_archive_games WHERE "+where+" AND opponent_key>''";
 const groups=' GROUP BY opponent_key,source';
 // Exact and literal prefix use the archive/name index independently of
 // the bounded fuzzy candidate set. Range endpoints are bound values.
 const exactRows=q?db.prepare(select+' AND opponent_key=?'+groups+' ORDER BY source').all(...params,q):[];
 // Keep only the deduplicated union between phases. The statement is
 // completely materialized before each yield so no SQLite reader remains.
 const rows=new Map(),add=r=>rows.set(r.source+'\0'+r.username,r);
 let capped=false;
 const collect=(sql,args)=>{
  let count=0;
  for(const r of db.prepare(sql).all(...args)){
   if(count++===FUZZY_CANDIDATES){capped=true;break;}
   add(r);
  }
 };
 for(const r of exactRows)add(r);
 if(q)collect(select+' AND opponent_key>=? AND opponent_key<=?'+groups+' ORDER BY opponent_key,source LIMIT ?',[...params,q,upperBound(q),FUZZY_CANDIDATES+1]);
 if(cooperate)yield 'read';
 if(q)collect(select+" AND opponent_key LIKE ? ESCAPE '\\'"+groups+' ORDER BY opponent_key,source LIMIT ?',[...params,'%'+escapeSearch(q)+'%',FUZZY_CANDIDATES+1]);
 if(cooperate)yield 'read';
 collect(select+groups+' ORDER BY '+(q?'opponent_key,source':'encounters DESC,lastPlayedAt DESC,opponent_key,source')+' LIMIT ?',[...params,FUZZY_CANDIDATES+1]);
 if(cooperate)yield 'read';
 const matchRank=ranker(q),ranked=[];let processed=0;
 for(const r of rows.values()){
  const match=matchRank(r.username);
  if(match)ranked.push({r,rank:match[0],match:match[1]});
  if(cooperate&&++processed%512===0)yield 'rank';
 }
 ranked.sort(({r:a,rank:ar},{r:b,rank:br})=>ar-br||b.encounters-a.encounters||(b.lastPlayedAt??0)-(a.lastPlayedAt??0)||
  (a.username<b.username?-1:a.username>b.username?1:a.source<b.source?-1:a.source>b.source?1:0));
 const pagingTruncated=ranked.length>FUZZY_CANDIDATES, pageEnd=Math.min(FUZZY_CANDIDATES,ranked.length), pendingIdentity=coverage.pendingGames>0&&!filters.source,exact=exactRows.length===1&&!pendingIdentity,ambiguousExact=exactRows.length>1,partial=coverage.pendingGames>0||capped||pagingTruncated;
 // W/D/L and display spelling do not affect rank: gather them only for
 // the actual page using the same source, identity and cohort.
 if(cooperate)yield 'read';
 const detail=db.prepare("SELECT min(opponent_name) displayName,sum(outcome='win') wins,sum(outcome='draw') draws,sum(outcome='loss') losses FROM career_archive_games WHERE "+where+" AND opponent_key>'' AND opponent_key=? AND source=?");
 const candidates=ranked.slice(offset,Math.min(offset+limit,pageEnd)).map(({r,match})=>({...r,
  ...detail.get(...params,r.username,r.source),match}));
 return {kind:'career-opponent-candidates',query:query??null,identityStatus:ambiguousExact?'needs-confirmation':exact?'exact-in-archive':partial?'partial':ranked.length?'needs-confirmation':'no-match-in-scope',
  coverage:{...coverage,searchTruncated:capped||pagingTruncated,pagingTruncated},candidates,nextOffset:!coverage.pendingGames&&pageEnd>offset+limit?offset+limit:null,
  summary:ambiguousExact?'The same username appears in multiple sources; confirm the source first.':exact?'One exact, case-insensitive archived username was found.':query===undefined?'Opponents ranked by completed encounters in this archive scope.':partial?'Some archive evidence has not been searched yet; a missing match is not conclusive.':ranked.length?'Confirm the opponent before treating a spelling or sound match as an identity.':'No matching opponent was found in the selected archive scope.'};
}

export function archiveOpponentGames(db,job,{filters={},opponent,limit=20,cursor=null}={}){
 const on=key(opponent);
 if(!on)throw new TypeError('Choose an exact opponent username from your archive.');
 if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new RangeError('Choose 1–50 opponent games per page.');
 if(cursor!==null&&(!cursor||Object.keys(cursor).some(k=>!['at','id'].includes(k))||typeof cursor.id!=='string'||cursor.id.length>160||
  cursor.at!==null&&(!Number.isSafeInteger(cursor.at)||Math.abs(cursor.at)>ARCHIVE_DATE_MAX)))throw new TypeError('Invalid opponent game cursor.');
 const {where,params,coverage}=prepareScope(db,job,filters),args=[...params,on];
 const selection=where+" AND opponent_key>'' AND opponent_key=?";
 if(coverage.pendingGames>0&&!filters.source)return {kind:'career-opponent-games',opponent:on,identityStatus:'partial',coverage,totals:null,games:[],nextCursor:null,summary:'Legacy opponent indexing is incomplete. Continue the lookup before identifying the opponent, or scope the search to a confirmed source.'};
 const sources=db.prepare('SELECT DISTINCT source FROM career_archive_games WHERE '+selection+' ORDER BY source').all(...args).map(r=>r.source);
 if(sources.length>1)return {kind:'career-opponent-games',opponent:on,identityStatus:'needs-confirmation',sources,coverage,totals:null,games:[],nextCursor:null,summary:'Choose a source for this username; separate provider names are not proof of the same person.'};
 const totals=db.prepare("SELECT count(*) encounters,coalesce(sum(outcome='win'),0) wins,coalesce(sum(outcome='draw'),0) draws,coalesce(sum(outcome='loss'),0) losses FROM career_archive_games WHERE "+selection).get(...args);
 const page=cursor===null?'':cursor.at===null?' AND played_at IS NULL AND gkey>?':' AND (played_at<? OR played_at IS NULL OR (played_at=? AND gkey>?))';
 if(cursor!==null)args.push(...(cursor.at===null?[cursor.id]:[cursor.at,cursor.at,cursor.id]));
 const rows=db.prepare('SELECT gkey gameId,source,source_id sourceId,played_at playedAt,time_class timeClass,rated,color,outcome,opening_name opening,rating playerRating,opponent_rating opponentRating FROM career_archive_games WHERE '+selection+page+' ORDER BY played_at DESC,gkey LIMIT ?').all(...args,limit+1);
 const more=rows.length>limit;if(more)rows.pop();
 const last=rows.at(-1);
 return {kind:'career-opponent-games',opponent:on,identityStatus:totals.encounters?'exact-in-archive':coverage.pendingGames?'partial':'no-match-in-scope',coverage,totals:{...totals},
  games:rows.map(r=>({...r,rated:r.rated===null?null:Boolean(r.rated)})),nextCursor:!coverage.pendingGames&&more?{at:last.playedAt,id:last.gameId}:null,
  summary:coverage.pendingGames?'Partial committed results; legacy opponent indexing is still in progress.':'Completed encounters with the exact archived opponent in this scope.'};
}
