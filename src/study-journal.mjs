import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {createReplay} from './rules.mjs';

const accountOk=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{2,30}$/.test(s);
const providerId=s=>typeof s==='string'&&/^[a-zA-Z0-9]{8}$/.test(s);
const localId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const iso=t=>new Date(t).toISOString();
const version='openchess-private-study-v1',TTL=15*60*1000,RECOVER_DELAY=45_000;
const states=new Set(['draft','approved','creating','created','importing','completed','uncertain-create','uncertain-import','privacy-not-confirmed','refused']);
function humanLabel(input,name){
 if(typeof input!=='string'||!/^[A-Za-z0-9][A-Za-z0-9 .,'!?()-]{0,45}$/.test(input.trim()))throw new TypeError(name+' must be 1 to 46 plain characters.');
 return input.trim();
}
function time(now){
 if(!Number.isSafeInteger(now)||now<0||now>8_640_000_000_000_000-TTL)throw new TypeError('Invalid local time.');
 return now;
}
function exactDigest(one,two){
 return typeof two==='string'&&/^[a-f0-9]{64}$/.test(two)&&timingSafeEqual(Buffer.from(one,'hex'),Buffer.from(two,'hex'));
}
export function initStudyJournal(db){
 db.exec(`CREATE TABLE IF NOT EXISTS oc_lichess_study_journal_v1(
   id TEXT PRIMARY KEY, state TEXT NOT NULL, payload TEXT NOT NULL
 ) STRICT`);
}
function stateOf(db,id){
 if(!localId(id))throw new TypeError('Use the local study plan ID.');
 const row=db.prepare('SELECT payload FROM oc_lichess_study_journal_v1 WHERE id=?').get(id);
 if(!row)throw new Error('Study plan not found.');
 const record=JSON.parse(row.payload);
 if(!states.has(record.state)||record.digest!==hash(record.manifest))throw new Error('The study plan no longer matches its approved contents.');
 return {record,old:row.payload};
}
function advance(db,prev,state,details){
 const record={...prev.record,...details,state};
 if(db.prepare('UPDATE oc_lichess_study_journal_v1 SET state=?,payload=? WHERE id=? AND payload=?')
  .run(state,JSON.stringify(record),record.id,prev.old).changes!==1)throw new Error('The study plan changed; inspect its status rather than retrying.');
 return record;
}
const statusView=r=>({id:r.id,state:r.state,digest:r.digest,approvedUntil:r.approvedUntil??null,
  studyId:r.studyId??null,chapterId:r.chapterId??null,
  studyUrl:r.studyId?'https://lichess.org/study/'+r.studyId:null,
  note:r.state.startsWith('uncertain')||['creating','importing'].includes(r.state)?
    'Do not repeat the write. An earlier request may already have taken effect; inspect the owner account.':undefined});
export const studyPlanStatus=(db,id)=>statusView(stateOf(db,id).record);

export function draftStudy(db,{owner,title,chapterTitle,fen,moves,permitted,now=Date.now()}={}){
 if(permitted!==true)throw new TypeError('Use only synthetic or authorized positions.');
 if(!accountOk(owner))throw new TypeError('Supply the expected local Lichess account name.');
 if(!Array.isArray(moves)||moves.length<1||moves.length>24)throw new TypeError('Provide one legal chapter line of 1 to 24 UCI moves.');
 const replay=createReplay(fen),canonicalFen=replay.board.fen();
 for(const move of moves)replay.play(move);
 const marker=randomBytes(5).toString('hex');
 const manifest={version,owner:owner.toLowerCase(),visibility:'private',title:humanLabel(title,'Study title')+' [OC-'+marker+']',
  chapterTitle:humanLabel(chapterTitle,'Chapter title')+' [OC-'+marker+']',mode:'gamebook',fen:canonicalFen,moves:[...moves]};
 const record={id:randomUUID(),state:'draft',manifest,digest:hash(manifest),createdAt:time(now)};
 db.prepare('INSERT INTO oc_lichess_study_journal_v1 VALUES (?,?,?)').run(record.id,record.state,JSON.stringify(record));
 return {...statusView(record),preview:{...manifest,externalDestination:'Lichess',automaticRetry:false,
  privacy:'Lichess receives this exact position and line and may add the account name to study exports. A blank private chapter is checked before uploading the lesson.'}};
}
export function previewStudyPlan(db,id){
 const r=stateOf(db,id).record;
 return {...statusView(r),preview:{...r.manifest,externalDestination:'Lichess',automaticRetry:false,
   privacy:'Lichess receives this position and move line; study exports can add the account attribution.'}};
}
export function approveStudy(db,{id,expectedDigest,owner,now=Date.now()}={}){
 const prev=stateOf(db,id), at=time(now);
 if(prev.record.state!=='draft'||at<prev.record.createdAt||at-prev.record.createdAt>TTL||
    !accountOk(owner)||owner.toLowerCase()!==prev.record.manifest.owner||!exactDigest(prev.record.digest,expectedDigest))
    throw new Error('The selected owner, plan digest or approval window does not match the draft.');
 return statusView(advance(db,prev,'approved',{approvedUntil:iso(at+TTL)}));
}

// 'auth' exists only in the caller's memory. No token or raw provider body is
// persisted. Adapters use fixed verified origins and report safe dispositions.
export async function runApprovedStudy(db,{id,auth,http,signal,now=()=>Date.now()}={}){
 let prev=stateOf(db,id);const m=prev.record.manifest;
 if(!['approved','created'].includes(prev.record.state))return statusView(prev.record);
 const t=time(now()), expires=Date.parse(prev.record.approvedUntil??'');
 if(!Number.isFinite(expires)||t<prev.record.createdAt||t>expires)throw new Error('Study approval expired; do not repeat a write.');
 if(typeof auth?.accessToken!=='string'||!auth.accessToken||auth.account?.id?.toLowerCase()!==m.owner||
   !Array.isArray(auth.account.scopes)||!['study:read','study:write'].every(s=>auth.account.scopes.includes(s)))throw new Error('Connect the approved Lichess account with only the required study scopes.');
 const token=auth.accessToken;
 signal?.throwIfAborted();
 if(prev.record.state==='approved'){
  advance(db,prev,'creating',{writeStartedAt:t});
  prev=stateOf(db,id);
  let result;
  try{result=await http.createPrivateStudy({token,owner:m.owner,title:m.title,signal});}catch{}
  if(result?.status==='created'&&providerId(result.studyId))advance(db,prev,'created',{studyId:result.studyId});
  else return statusView(advance(db,prev,result?.status==='refused'?'refused':'uncertain-create',{}));
  prev=stateOf(db,id);
 }
 // Privacy checking makes reads only. Don't send the chapter after conflicting
 // state, an expired approval, or an unconfirmed destination.
 let privacy;
 try{privacy=await http.verifyPrivateBlank({token,owner:m.owner,studyId:prev.record.studyId,title:m.title,signal});}catch{}
 if(signal?.aborted)return statusView(prev.record);
 if(privacy?.status!=='verified'||!providerId(privacy.chapterId))return statusView(advance(db,prev,'privacy-not-confirmed',{}));
 if(time(now())>Date.parse(prev.record.approvedUntil))return statusView(prev.record);
 advance(db,prev,'importing',{blankChapterId:privacy.chapterId,writeStartedAt:time(now())});
 prev=stateOf(db,id);
 let result;
 try{result=await http.importPrivateChapter({token,owner:m.owner,studyId:prev.record.studyId,
     chapterId:privacy.chapterId,privacyReceipt:privacy,chapterTitle:m.chapterTitle,mode:m.mode,fen:m.fen,moves:m.moves,signal});}catch{}
 if(result?.status==='imported'&&providerId(result.chapterId)&&result.chapterId!==privacy.chapterId){
   let check;
   try{check=await http.readImportedChapter({token,owner:m.owner,studyId:prev.record.studyId,
     blankChapterId:privacy.chapterId,chapterTitle:m.chapterTitle,fen:m.fen,moves:m.moves,signal});}catch{}
   if(check?.status==='imported'&&check.chapterId===result.chapterId)
     return statusView(advance(db,prev,'completed',{chapterId:result.chapterId}));
 }
 return statusView(advance(db,prev,result?.status==='refused'?'refused':'uncertain-import',{}));
}

// Explicit operator reconciliation. It sends GETs only and cannot approve or
// repeat a write based on missing data. Positive exact correlation required.
export async function recoverStudy(db,{id,auth,http,signal,now=()=>Date.now()}={}){
 const prev=stateOf(db,id), r=prev.record,m=r.manifest;
 if(!['creating','uncertain-create','importing','uncertain-import'].includes(r.state))return statusView(r);
 if(time(now())-(r.writeStartedAt??0)<RECOVER_DELAY)throw new Error('Wait at least 45 seconds from dispatch before reconciling.');
 if(typeof auth?.accessToken!=='string'||auth.account?.id?.toLowerCase()!==m.owner||
     !auth.account.scopes?.includes('study:read'))throw new Error('Connect the approved Lichess account with study read access.');
 const token=auth.accessToken;
 if(r.state==='creating'||r.state==='uncertain-create'){
   const result=await http.readCreatedByMarker({token,owner:m.owner,title:m.title,signal});
   if(result?.status==='found'&&providerId(result.studyId))
     return statusView(advance(db,prev,'created',{studyId:result.studyId}));
 }else{
   const result=await http.readImportedChapter({token,owner:m.owner,studyId:r.studyId,
     blankChapterId:r.blankChapterId,chapterTitle:m.chapterTitle,fen:m.fen,moves:m.moves,signal});
   if(result?.status==='imported'&&providerId(result.chapterId)&&result.chapterId!==r.blankChapterId)
     return statusView(advance(db,prev,'completed',{chapterId:result.chapterId}));
 }
 return statusView(r);
}
export function exportStudyJournal(db){
 return db.prepare('SELECT payload FROM oc_lichess_study_journal_v1 ORDER BY id').all().map(x=>JSON.parse(x.payload));
}
export function eraseStudyJournal(db){
 db.exec('DELETE FROM oc_lichess_study_journal_v1');
}
