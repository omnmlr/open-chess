// Metadata for explicit, local game-review presentation only. Source labels
// are untrusted data; no profile ID proves account ownership. The symbol keeps
// display identity out of ordinary analysis output and sanitized PGN exports.
import {careerTimeControl} from './career-clocks.mjs';
export const REVIEW_PRESENTATION=Symbol('OpenChess private presentation metadata');
const RESULTS=new Set(['1-0','0-1','1/2-1/2']);
const BASES=new Set(['pre-game','post-game','pgn-header']);
const TIME_CLASSES=new Set(['ultrabullet','bullet','blitz','rapid','classical','correspondence','daily','unclassified']);
const finiteInt=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
function displayName(s,publicName){
 if(typeof s!=='string'||s.length>64||s.trim()!==s||/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s))return null;
 if(publicName?!/^[A-Za-z0-9_-]{1,32}$/.test(s):!/^[\p{L}\p{N} ._'’()\-]+$/u.test(s))return null;
 return s&&s!=='?'?s:null;
}
function inlineAvatar(a){
 if(!a||a.source!=='chess.com-public-profile'||typeof a.dataUri!=='string'||a.dataUri.length>2800)return null;
 const m=/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(a.dataUri);if(!m)return null;
 const bytes=Buffer.from(m[1],'base64');
 if(bytes.toString('base64')!==m[1]||bytes.length<16||bytes.length>2048||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes.at(-2)!==255||bytes.at(-1)!==217)return null;
 return {dataUri:a.dataUri,source:a.source,...(finiteInt(a.observedAt,0,253402300799999)?{observedAt:a.observedAt}:{})};
}
function player(raw,publicName){
 const v=raw??{},name=displayName(v.name,publicName),out={};
 if(name)out.name=name;
 if(finiteInt(v.rating,1,10000)&&BASES.has(v.ratingBasis)){out.rating=v.rating;out.ratingBasis=v.ratingBasis;}
 const a=publicName&&name?inlineAvatar(v.avatar):null;if(a)out.avatar=a;
 return out;
}
function timeControl(raw){
 if(!raw||typeof raw.label!=='string'||raw.label.length>56||!/^[\p{L}\p{N} +:./·()\-]+$/u.test(raw.label))return null;
 const out={label:raw.label};
 for(const key of ['initialSeconds','incrementSeconds','secondsPerMove'])if(finiteInt(raw[key],0,31_536_000))out[key]=raw[key];
 if(typeof raw.timeClass==='string'&&TIME_CLASSES.has(raw.timeClass.toLowerCase()))out.timeClass=raw.timeClass.toLowerCase();
 return out;
}
export function normalizeReviewPresentation(value,result){
 if(!value||!RESULTS.has(result)||value.result!==result||!['public-provider','supplied-pgn'].includes(value.source))return null;
 const publicName=value.source==='public-provider'&&value.public===true&&['lichess','chess.com'].includes(value.platform);
 if(value.source==='public-provider'&&!publicName)return null;
 const tc=timeControl(value.timeControl);
 const resultValue={source:value.source,public:publicName,result,white:player(value.white,publicName),black:player(value.black,publicName)};
 if(publicName){
   resultValue.platform=value.platform;
   const id=value.sourceId;
   if(typeof id==='string'&&(value.platform==='lichess'?/^[A-Za-z0-9]{8}$/.test(id):/^(?:daily|live)\/[0-9]{1,20}$/.test(id)))resultValue.sourceId=id;
 }
 if(tc)resultValue.timeControl=tc;
 if(typeof value.timeClass==='string'&&TIME_CLASSES.has(value.timeClass.toLowerCase()))resultValue.timeClass=value.timeClass.toLowerCase();
 return resultValue;
}
export function presentationFromPgnHeaders(headers,result){
 if(!RESULTS.has(result))return null;
 const read=(name,rating)=>({name:headers?.[name],rating:/^[0-9]{1,5}$/.test(headers?.[rating]??'')?Number(headers[rating]):null,ratingBasis:'pgn-header'});
 const tc=careerTimeControl(headers?.TimeControl);
 const format=n=>n%60===0?String(n/60)+' min':String(n)+' sec';
 const control=tc?{label:format(tc.base)+(tc.increment?' + '+tc.increment+' sec':''),initialSeconds:tc.base,incrementSeconds:tc.increment}:undefined;
 return normalizeReviewPresentation({source:'supplied-pgn',public:false,result,white:read('White','WhiteElo'),black:read('Black','BlackElo'),timeControl:control},result);
}
export function withoutPresentationAvatars(p){
 if(!p)return p;
 const {avatar:a,...white}=p.white??{}, {avatar:b,...black}=p.black??{};
 return {...p,white,black};
}
export function attachReviewPresentation(result,p){
 if(p)Object.defineProperty(result,REVIEW_PRESENTATION,{value:p,enumerable:false,configurable:false});
 return result;
}
export const reviewPresentationOf=result=>result?.[REVIEW_PRESENTATION]??null;
