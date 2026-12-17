import { createHash } from 'node:crypto';
import { DEFAULT_POSITION } from 'chess.js';
import { parsePgn } from './history.mjs';
import { createReplay } from './rules.mjs';

const ORIGIN='https://lichess.org';
const USER_AGENT='OpenChess (https://github.com/omnmlr/open-chess)';
const ID=/^[A-Za-z0-9]{8}$/;
const OWNER=/^[A-Za-z0-9_-]{1,32}$/;
const TOKEN=/^[A-Za-z0-9._~-]{8,512}$/;
const QUERY='?clocks=false&comments=false&variations=false';
const hash=x=>createHash('sha256').update(x).digest('hex');
const safe=(status,code,fields={})=>Object.freeze({status,code,...fields});
const link=(studyId,chapterId)=>ORIGIN+'/study/'+studyId+(chapterId?'/'+chapterId:'');
const refused=code=>safe('refused',code);
const uncertain=(code,fields)=>safe('uncertain',code,fields);
const validLabel=x=>typeof x==='string'&&x.length>=2&&x.length<=100&&x===x.trim()&&
  !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(x);

function auth(input) {
  const token=input.token??input.accessToken;
  if(typeof token!=='string'||!TOKEN.test(token)||input.token&&input.accessToken&&input.token!==input.accessToken)
    return null;
  const owner=input.owner;
  return typeof owner==='string'&&OWNER.test(owner)?{token,owner:owner.toLowerCase()}:null;
}
function fencedTitle(title,token){return validLabel(title)&&!title.includes(token);}

function awaitBounded(value,signal) {
  if(signal.aborted) return Promise.reject(new Error('aborted'));
  let abort;
  const stop=new Promise((_,reject)=>{abort=()=>reject(new Error('aborted'));signal.addEventListener('abort',abort,{once:true});});
  return Promise.race([value,stop]).finally(()=>signal.removeEventListener('abort',abort));
}

function discard(body){if(body) Promise.resolve(body.cancel()).catch(()=>{});}
async function receive(url,{fetchImpl,token,method='GET',form,accept,signal,timeoutMs,max}) {
  const deadline=signal?AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]):AbortSignal.timeout(timeoutMs);
  try {
    if(deadline.aborted)return null;
    const headers={Accept:accept,'User-Agent':USER_AGENT};
    if(token)headers.Authorization='Bearer '+token;
    if(form)headers['Content-Type']='application/x-www-form-urlencoded';
    const res=await awaitBounded(fetchImpl(url,{method,headers,body:form?.toString(),
      credentials:'omit',redirect:'error',cache:'no-store',signal:deadline}),deadline);
    if(!res||res.redirected||res.url&&res.url!==url||!res.url&&fetchImpl===globalThis.fetch||
      res.status<200||res.status>=600) {discard(res?.body);return null;}
    if(res.status!==200){discard(res.body);return {status:res.status};}
    const type=res.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase();
    if(type!==accept||Number(res.headers.get('content-length'))>max||!res.body){discard(res.body);return null;}
    const reader=res.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
    let bytes=0, text='';
    try {
      for(;;){
        const {done,value}=await awaitBounded(reader.read(),deadline);
        if(done)break;
        bytes+=value.byteLength;if(bytes>max)return null;
        text+=decoder.decode(value,{stream:true});
      }
      return {status:200,text:text+decoder.decode()};
    }finally{Promise.resolve(reader.cancel()).catch(()=>{});}
  }catch{return null;}
}

/** Read provider-generated study PGN headers locally. Never return them or follow their URLs. */
function sections(raw) {
  const normalized=raw.replace(/\r\n/g,'\n').trim();
  if(!normalized)return [];
  const blocks=normalized.split(/\n{2,}(?=\[Event\s)/u);
  return blocks.map(text=>{
    const rows=text.split('\n'), tags=Object.create(null);
    let i=0;
    for(;i<rows.length&&rows[i].startsWith('[');i++){
      const m=/^\[([A-Za-z][A-Za-z0-9_]*) "((?:[^"\\\x00-\x1f]|\\["\\])*)"\]$/u.exec(rows[i].trim());
      if(!m||Object.hasOwn(tags,m[1]))return null;
      tags[m[1]]=m[2].replace(/\\(["\\])/g,'$1');
    }
    if(!i||rows[i]?.trim()!=='')return null;
    return {tags,body:rows.slice(i).join('\n').trim(),text};
  });
}
function chapter(section,studyId,owner) {
  if(!section||section.tags.Variant!=='Standard'||section.tags.Annotator?.toLowerCase()!==ORIGIN+'/@/'+owner)return null;
  const url=section.tags.ChapterURL;
  const chapterId=typeof url==='string'&&url.startsWith(link(studyId)+'/')?url.slice(link(studyId).length+1):'';
  return typeof chapterId==='string'&&ID.test(chapterId)?{...section,chapterId}:null;
}
function isBlank(x) {
  return x?.tags.Result==='*'&&x.body==='*'&&(!x.tags.FEN||x.tags.FEN===DEFAULT_POSITION)&&
    (x.tags.SetUp===undefined||x.tags.SetUp==='0');
}
function canonicalChapter(input) {
  try{
    let {fen,moves}=input;
    if(input.pgn!==undefined){
      if(fen!==undefined||moves!==undefined||typeof input.pgn!=='string'||Buffer.byteLength(input.pgn)>16384)
        return null;
      const parsed=parsePgn(input.pgn);
      if(parsed.rejected.length||parsed.games.length!==1)return null;
      const g=parsed.games[0];
      fen=g.startFen;
      moves=g.plies.map(x=>x.uci);
    }
    if(typeof fen!=='string'||!Array.isArray(moves)||moves.length<1||moves.length>40)return null;
    const replay=createReplay(fen);
    const startFen=replay.board.fen(),san=[];
    for(const move of moves){
      const before=replay.board.fen().split(' '),label=before[5]+(before[1]==='w'?'.':'...');
      san.push(label+' '+replay.play(move).san);
    }
    // Deliberately omit every identity, original date/site and annotation.
    const pgn='[Event "OpenChess practice"]\n[SetUp "1"]\n[FEN "'+startFen+'"]\n[Result "*"]\n\n'+san.join(' ')+' *';
    return {startFen,moves:[...moves],pgn,orientation:startFen.split(' ')[1]==='w'?'white':'black'};
  }catch{return null;}
}

export function createLichessStudyHttp({fetchImpl=globalThis.fetch,timeoutMs=5000}={}) {
  if(typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<50||timeoutMs>15000)
    throw new TypeError('Invalid Lichess study transport configuration');
  const receipts=new WeakMap();
  const request=(path,input,values)=>receive(ORIGIN+path,{
    fetchImpl:input.fetchImpl??fetchImpl,signal:input.signal,timeoutMs,max:16384,...values,
  });
  const read=(input,studyId,chapterId,token)=>request('/api/study/'+studyId+(chapterId?'/'+chapterId:'')+'.pgn'+QUERY,input,
    {token,accept:'application/x-chess-pgn',max:65536});
  function writeFailure(r,phase,studyId){
    // Once a POST was attempted, this adapter cannot prove no server write.
    return uncertain(r&&[400,401,403,404,429].includes(r.status)
      ?phase+'-http-'+r.status:phase+'-unconfirmed',studyId?{studyId}:{});
  }
  async function createPrivateStudy(input={}) {
    const a=auth(input);if(!a||!fencedTitle(input.title,a.token))return refused('bad-create-input');
    if(input.signal?.aborted)return refused('aborted-before-create');
    const form=new URLSearchParams({name:input.title,visibility:'private',computer:'owner', explorer:'owner',
      cloneable:'owner',shareable:'owner',chat:'owner',sticky:'false',description:'false'});
    const r=await request('/api/study',input,{method:'POST',token:a.token,form,accept:'application/json'});
    if(r?.status!==200)return writeFailure(r,'create');
    try{
      const x=JSON.parse(r.text);
      if(typeof x.id==='string'&&ID.test(x.id)&&x.id!==a.token)
        return safe('created','created',{studyId:x.id,studyUrl:link(x.id)});
    }catch{}
    return uncertain('create-signature-unknown');
  }
  async function provePrivateStudy(input={}) {
    const a=auth(input),{studyId}=input;
    if(!a||typeof studyId!=='string'||!ID.test(studyId)||a.token===studyId)return refused('bad-proof-input');
    const all=await read(input,studyId,null,a.token);
    if(all?.status!==200)return refused('study-read-unconfirmed');
    const parsed=sections(all.text);
    const initial=parsed.length===1?chapter(parsed[0],studyId,a.owner):null;
    if(!isBlank(initial)||initial.chapterId===a.token||
      input.title!==undefined&&initial.tags.StudyName!==input.title||
      input.chapterId!==undefined&&initial.chapterId!==input.chapterId)return refused('exact-blank-unconfirmed');
    const exact=await read(input,studyId,initial.chapterId,a.token);
    if(exact?.status!==200)return refused('chapter-read-unconfirmed');
    const one=sections(exact.text);
    const unit=one.length===1?chapter(one[0],studyId,a.owner):null;
    if(!isBlank(unit)||unit.chapterId!==initial.chapterId||unit.tags.StudyName!==initial.tags.StudyName)
      return refused('exact-blank-unconfirmed');
    const anonymous=await read(input,studyId,initial.chapterId,null);
    if(anonymous?.status!==401)return refused('anonymous-denial-unconfirmed');
    const receipt=safe('verified','auth-exact-blank-then-anonymous-401',
      {studyId,chapterId:initial.chapterId,blankChapterId:initial.chapterId,anonymousStatus:401});
    receipts.set(receipt,{studyId,owner:a.owner,tokenHash:hash(a.token),transport:input.fetchImpl??fetchImpl,expiresAt:performance.now()+10000});
    return receipt;
  }
  async function importPrivateChapter(input={}) {
    const a=auth(input),{studyId,privacyReceipt}=input, proof=receipts.get(privacyReceipt);
    if(!a||!fencedTitle(input.chapterTitle,a.token)||input.mode!==undefined&&input.mode!=='gamebook')
      return refused('bad-import-input');
    if(!proof||proof.studyId!==studyId||proof.owner!==a.owner||proof.tokenHash!==hash(a.token)||
      proof.expiresAt<=performance.now()||proof.transport!==(input.fetchImpl??fetchImpl)||
      input.chapterId!==undefined&&privacyReceipt.chapterId!==input.chapterId||
      input.blankChapterId!==undefined&&privacyReceipt.chapterId!==input.blankChapterId)
      return refused('fresh-privacy-proof-required');
    const content=canonicalChapter(input);
    if(!content||content.pgn.includes(a.token))return refused('bad-chapter-pgn');
    if(input.signal?.aborted)return refused('aborted-before-import');
    receipts.delete(privacyReceipt); // One write submission maximum per proof.
    const form=new URLSearchParams({pgn:content.pgn,name:input.chapterTitle,orientation:content.orientation,
      variant:'standard',mode:'gamebook'});
    const r=await request('/api/study/'+studyId+'/import-pgn',input,{method:'POST',token:a.token,form,
      accept:'application/json'});
    if(r?.status!==200)return writeFailure(r,'import',studyId);
    try{
      const x=JSON.parse(r.text);
      const returnedId=x.chapters?.[0]?.id;
      if(x.error===null&&Array.isArray(x.chapters)&&x.chapters.length===1&&
        typeof returnedId==='string'&&ID.test(returnedId)&&returnedId!==privacyReceipt.chapterId&&returnedId!==a.token&&
        x.chapters[0].name===input.chapterTitle)
        return safe('imported','import-confirmed',{studyId,chapterId:returnedId,chapterUrl:link(studyId,returnedId)});
    }catch{}
    // The service may have committed something despite an error/ambiguous response.
    return uncertain('import-signature-unknown',{studyId});
  }
  async function readCreatedByMarker(input={}) {
    const a=auth(input);if(!a||!fencedTitle(input.title,a.token))return refused('bad-reconcile-input');
    const r=await request('/api/study/by/'+a.owner,input,{token:a.token,accept:'application/x-ndjson',max:524288});
    if(r?.status!==200)return uncertain('owner-list-unconfirmed');
    try{
      const matches=[];
      for(const line of r.text.split('\n')){
        if(!line.trim())continue;
        const x=JSON.parse(line);
        if(typeof x.name!=='string'||typeof x.id!=='string'||!ID.test(x.id))return uncertain('owner-list-unconfirmed');
        if(x.name===input.title&&x.id!==a.token)matches.push(x.id);
      }
      if(matches.length===1)return safe('found','unique-owner-list-marker',
        {studyId:matches[0],studyUrl:link(matches[0])});
    }catch{}
    return uncertain('unique-owner-list-marker-unconfirmed');
  }
  async function readImportedChapter(input={}) {
    const a=auth(input), {studyId,blankChapterId}=input;
    if(!a||typeof studyId!=='string'||!ID.test(studyId)||a.token===studyId||
      typeof blankChapterId!=='string'||!ID.test(blankChapterId)||!fencedTitle(input.chapterTitle,a.token))
      return refused('bad-reconcile-input');
    const g=canonicalChapter(input);
    if(!g)return refused('bad-chapter-pgn');
    const all=await read(input,studyId,null,a.token);
    if(all?.status!==200)return uncertain('import-read-unconfirmed',{studyId});
    const chapters=sections(all.text).map(x=>chapter(x,studyId,a.owner));
    if(chapters.length!==2||chapters.some(x=>!x)||
      !chapters.some(x=>x.chapterId===blankChapterId&&isBlank(x)))return uncertain('import-shape-unconfirmed',{studyId});
    const matches=chapters.filter(x=>x.chapterId!==blankChapterId&&x.chapterId!==a.token&&x.tags.ChapterName===input.chapterTitle);
    if(matches.length!==1)return uncertain('import-marker-unconfirmed',{studyId});
    const match=matches[0];
    if(match.tags.ChapterMode!=='gamebook')return uncertain('import-gamebook-mode-unconfirmed',{studyId});
    const parsed=parsePgn(match.text);
    if(parsed.rejected.length||parsed.games.length!==1||parsed.games[0].startFen!==g.startFen||
      JSON.stringify(parsed.games[0].plies.map(x=>x.uci))!==JSON.stringify(g.moves))return uncertain('import-content-unconfirmed',{studyId});
    if((await read(input,studyId,match.chapterId,null))?.status!==401)return uncertain('import-privacy-unconfirmed',{studyId});
    return safe('imported','import-content-and-anonymous-denial-confirmed',
      {studyId,chapterId:match.chapterId,chapterUrl:link(studyId,match.chapterId)});
  }
  return Object.freeze({createPrivateStudy,provePrivateStudy,verifyPrivateBlank:provePrivateStudy,
    importPrivateChapter,readCreatedByMarker,readImportedChapter});
}

const api=createLichessStudyHttp();
export const {createPrivateStudy,provePrivateStudy,verifyPrivateBlank,importPrivateChapter,
  readCreatedByMarker,readImportedChapter}=api;
