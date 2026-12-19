/** Identity evidence derived solely from completed games already in one archive. */
import {archiveGameFilter} from './career-archive-report.mjs';

const INDEX_BATCH=512, FUZZY_CANDIDATES=6000, MAX_NAME=160;
const IDENT=/[\p{L}\p{N}]/u, UNSAFE=/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const normalize=s=>typeof s==='string'?s.trim().normalize('NFC').toLowerCase():'';
const safeName=s=>typeof s==='string'&&s.length<=MAX_NAME&&IDENT.test(s)&&!UNSAFE.test(s)&&!/^(?:unknown|anonymous|\?)$/i.test(s.trim());
const key=s=>safeName(s)?normalize(s):'';
const compact=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]/gu,'').slice(0,MAX_NAME);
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

function distance(a,b){
 const aa=[...a],bb=[...b];
 if(Math.abs(aa.length-bb.length)>3)return 4;
 let prev2=null,prev=Array.from({length:bb.length+1},(_,i)=>i);
 for(let i=1;i<=aa.length;i++){
  const next=[i];
  for(let j=1;j<=bb.length;j++){
   next.push(Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+(aa[i-1]===bb[j-1]?0:1)));
   if(i>1&&j>1&&aa[i-1]===bb[j-2]&&aa[i-2]===bb[j-1])next[j]=Math.min(next[j],prev2[j-2]+1);
  }
  prev2=prev;prev=next;
 }
 return prev.at(-1);
}
const rootPart=s=>s.replace(/\d+$/,'');
function matchRank(q,k){
 if(!q)return [0,'encounters'];
 if(k===q)return [0,'exact'];
 if(k.startsWith(q))return [1,'prefix'];
 if(k.includes(q))return [2,'substring'];
 const a=compact(q),b=compact(k), ar=rootPart(a),br=rootPart(b);
 if(!a||!b||ar.length<3||br.length<3)return null;
 if(a===b)return [2,'normalized'];
 if(a.length>36||b.length>36)return null;
 const d=distance(a,b),dr=distance(ar,br);
 if(d<=Math.min(3,Math.floor(a.length/3)))return [3+d,'spelling'];
 if(dr<=1&&(ar!==a||br!==b)&&ar.length>=4)return [7+dr,'name-part'];
 const sound=s=>s.replace(/[aeiouy]|h/gi,'').replace(/(.)\1+/g,'$1');
 if(ar.length>=4&&sound(ar).length>=3&&sound(ar)===sound(br))return [10,'phonetic-hint'];
 return null;
}

export function discoverArchiveOpponents(db,job,{filters={},query,limit=10,offset=0}={}){
 if(query!==undefined&&(!safeName(query)||query.trim().length<2))throw new TypeError('Give at least two characters from the opponent name, or omit it for most played.');
 if(!Number.isSafeInteger(limit)||limit<1||limit>25||!Number.isSafeInteger(offset)||offset<0||offset>6000)throw new RangeError('Invalid opponent candidate page.');
 const {where,params,coverage}=prepareScope(db,job,filters),q=query===undefined?'':key(query);
 const select="SELECT opponent_key username, source, min(opponent_name) displayName, count(*) encounters, max(played_at) lastPlayedAt, sum(outcome='win') wins,sum(outcome='draw') draws,sum(outcome='loss') losses FROM career_archive_games WHERE "+where+" AND opponent_key>''";
 const groups=' GROUP BY opponent_key,source';
 // Exact and literal prefix use the archive/name index independently of
 // the bounded fuzzy candidate set. Range endpoints are bound values.
 const exactRows=q?db.prepare(select+' AND opponent_key=?'+groups+' ORDER BY source').all(...params,q):[];
 const primary=q?db.prepare(select+' AND opponent_key>=? AND opponent_key<=?'+groups+' ORDER BY opponent_key,source LIMIT ?').all(...params,q,upperBound(q),FUZZY_CANDIDATES+1):[];
 const literal=q?db.prepare(select+" AND opponent_key LIKE ? ESCAPE '\\'"+groups+' ORDER BY opponent_key,source LIMIT ?').all(...params,'%'+escapeSearch(q)+'%',FUZZY_CANDIDATES+1):[];
 const raw=db.prepare(select+groups+' ORDER BY '+(q?'opponent_key,source':'encounters DESC,lastPlayedAt DESC,opponent_key,source')+' LIMIT ?').all(...params,FUZZY_CANDIDATES+1);
 const capped=raw.length>FUZZY_CANDIDATES||primary.length>FUZZY_CANDIDATES||literal.length>FUZZY_CANDIDATES;
 const rows=new Map([...exactRows,...primary.slice(0,FUZZY_CANDIDATES),...literal.slice(0,FUZZY_CANDIDATES),...raw.slice(0,FUZZY_CANDIDATES)].map(r=>[JSON.stringify([r.source,r.username]),r]));
 const ranked=[...rows.values()].flatMap(r=>{const match=matchRank(q,r.username);return match?[{...r,rank:match[0],match:match[1]}]:[];})
  .sort((a,b)=>a.rank-b.rank||b.encounters-a.encounters||(b.lastPlayedAt??0)-(a.lastPlayedAt??0)||(a.username<b.username?-1:a.username>b.username?1:a.source<b.source?-1:a.source>b.source?1:0));
 const exact=exactRows.length===1,ambiguousExact=exactRows.length>1,partial=coverage.pendingGames>0||capped;
 return {kind:'career-opponent-candidates',query:query??null,identityStatus:ambiguousExact?'needs-confirmation':exact?'exact-in-archive':partial?'partial':ranked.length?'needs-confirmation':'no-match-in-scope',
  coverage:{...coverage,searchTruncated:capped},candidates:ranked.slice(offset,offset+limit).map(({rank,...r})=>r),nextOffset:!coverage.pendingGames&&ranked.length>offset+limit?offset+limit:null,
  summary:ambiguousExact?'The same username appears in multiple sources; confirm the source first.':exact?'One exact, case-insensitive archived username was found.':query===undefined?'Opponents ranked by completed encounters in this archive scope.':partial?'Some archive evidence has not been searched yet; a missing match is not conclusive.':ranked.length?'Confirm the opponent before treating a spelling or sound match as an identity.':'No matching opponent was found in the selected archive scope.'};
}

export function archiveOpponentGames(db,job,{filters={},opponent,limit=20,cursor=null}={}){
 const on=key(opponent);
 if(!on)throw new TypeError('Choose an exact opponent username from your archive.');
 if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new RangeError('Choose 1–50 opponent games per page.');
 if(cursor!==null&&(!cursor||Object.keys(cursor).some(k=>!['at','id'].includes(k))||typeof cursor.id!=='string'||cursor.id.length>160||
  cursor.at!==null&&(!Number.isSafeInteger(cursor.at)||cursor.at<0||cursor.at>Date.UTC(9999,11,31))))throw new TypeError('Invalid opponent game cursor.');
 const {where,params,coverage}=prepareScope(db,job,filters),args=[...params,on];
 const selection=where+" AND opponent_key>'' AND opponent_key=?";
 const sources=db.prepare('SELECT DISTINCT source FROM career_archive_games WHERE '+selection+' ORDER BY source').all(...args).map(r=>r.source);
 if(sources.length>1)return {kind:'career-opponent-games',opponent:on,identityStatus:'needs-confirmation',sources,coverage,totals:null,games:[],nextCursor:null,summary:'Choose a source for this username; separate provider names are not proof of the same person.'};
 const totals=db.prepare("SELECT count(*) encounters,coalesce(sum(outcome='win'),0) wins,coalesce(sum(outcome='draw'),0) draws,coalesce(sum(outcome='loss'),0) losses FROM career_archive_games WHERE "+selection).get(...args);
 const page=cursor===null?'':cursor.at===null?' AND played_at IS NULL AND gkey>?':' AND (played_at<? OR played_at IS NULL OR (played_at=? AND gkey>?))';
 if(cursor!==null)args.push(...(cursor.at===null?[cursor.id]:[cursor.at,cursor.at,cursor.id]));
 const rows=db.prepare('SELECT gkey gameId,source,source_id sourceId,played_at playedAt,time_class timeClass,rated,color,outcome,opening_name opening,rating playerRating,opponent_rating opponentRating FROM career_archive_games WHERE '+selection+page+' ORDER BY played_at DESC,gkey LIMIT ?').all(...args,limit+1);
 const more=rows.length>limit;if(more)rows.pop();
 const last=rows.at(-1);
 return {kind:'career-opponent-games',opponent:on,coverage,totals:{...totals},
  games:rows.map(r=>({...r,rated:r.rated===null?null:Boolean(r.rated)})),nextCursor:!coverage.pendingGames&&more?{at:last.playedAt,id:last.gameId}:null,
  summary:coverage.pendingGames?'Partial committed results; legacy opponent indexing is still in progress.':'Completed encounters with the exact archived opponent in this scope.'};
}
