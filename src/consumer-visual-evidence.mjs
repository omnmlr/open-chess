/** Conversation-first, local, stateless visual receipts.
 * Only server-produced, bounded projections are sealed. An assistant never
 * supplies numerical values to the renderer. A receipt is not identity.
 */
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
const PREFIX='ocv1.';
const AAD=Buffer.from('OpenChess visual evidence v1');
const TTL=15*60_000;
const MAX_BYTES=13_000;
const short=(value,max=100)=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,max):'';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const sample=(a,max)=>a.length<=max?a:Array.from({length:max},(_,i)=>a[Math.round(i*(a.length-1)/(max-1))]);
const visual=(type,title,data,coverage,subtitle)=>({type,title,data,...(coverage?{coverage}:{}),...(subtitle?{subtitle}:{})});
const period=p=>{
  const iso=v=>finite(v)&&Number.isFinite(new Date(v).getTime())?new Date(v).toISOString().slice(0,10):null;
  const a=iso(p?.from),b=iso(p?.through);
  return a&&b?a+' – '+b:undefined;
};
function careerVisuals(r){
  const o=r.overall,w=r.wrapped;
  if(!o||!w||!integer(o.games))return [];
  const coverage=r.archiveCoverage?.complete===true
    ?o.games+' eligible completed games in the selected archive'
    :o.games+' committed or supplied games; history may be incomplete';
  const out=[];
  if([o.wins,o.draws,o.losses].every(integer)&&o.wins+o.draws+o.losses===o.games)
    out.push(visual('outcomes','Game outcomes',{wins:o.wins,draws:o.draws,losses:o.losses},coverage));
  for(const pool of (w.ratingSeries??[]).slice(0,8)){
    const times=new Map();
    for(const p of pool.points??[])if(Number.isSafeInteger(p.at)&&p.at>=0&&finite(p.rating)&&p.rating>=0&&p.rating<=10000&&Number.isFinite(new Date(p.at).getTime())){
      if(!times.has(p.at))times.set(p.at,p.rating);else if(times.get(p.at)!==p.rating)times.set(p.at,null);
    }
    const points=sample([...times].filter(([,rating])=>rating!==null).sort((a,b)=>a[0]-b[0]).map(([at,rating])=>({at,rating})),24);
    if(points.length<2)continue;
    const label=[short(pool.source,24),short(pool.timeClass,24),pool.rated===true?'rated':pool.rated===false?'casual':'rating status unknown'].join(' · ');
    out.push(visual('rating-history','Rating history',{points,pool:label},coverage+'; recorded rating points, ambiguous timestamps omitted and downsampled if needed',label));
  }
  const secondary=[];
  if(integer(w.moves))secondary.push({value:String(w.moves),label:'Moves played'});
  if(integer(w.wins))secondary.push({value:String(w.wins),label:'Wins'});
  if(integer(w.streaks?.longestWin))secondary.push({value:String(w.streaks.longestWin),label:'Longest win streak'});
  out.push(visual('share-card','Chess Wrapped',{headline:'Your chess, in review.',primary:{value:String(o.games),label:'Completed games'},
    secondary:secondary.slice(0,3),period:period(w.period),...(short(r.player?.name,80)?{playerName:short(r.player?.name,80)}:{}),
    qualification:r.archiveCoverage?.complete===true?'Completed selected archive':'Selected games only',layout:'square'},coverage));
  return out;
}
function skillVisuals(r){
  const items=(r.dimensions??[]).slice(0,12).map(d=>{
    const a=d.assessment??{},v=finite(a.estimatePct)&&a.estimatePct>=0&&a.estimatePct<=100?a.estimatePct:null;
    return {label:short(d.label,60),value:v,...(v===null?{}:{max:100,unit:'%'}),detail:integer(a.attempts)&&a.attempts>0&&integer(a.correct)&&a.correct<=a.attempts?`${a.correct}/${a.attempts} independent items`:'Insufficient independent evidence'};
  }).filter(i=>i.label);
  return items.length?[visual('skill-profile','Skill evidence',{items},'Comparable-item estimates, not Elo or population skill ratings')]:[];
}
function comparisonVisuals(r){
  if(!r.left||!r.right)return [];
  const rows=(r.metrics??[]).slice(0,12).filter(m=>finite(m.left)||finite(m.right)).map(m=>({
    label:short(m.label,70),first:finite(m.left)?m.left:null,second:finite(m.right)?m.right:null,...(short(m.unit,20)?{unit:short(m.unit,20)}:{}),
    ...(m.unit==='%'?{max:100}:{})}));
  return rows.length?[visual('comparison','Performance comparison',{rows,firstLabel:short(r.left.label,60)||'First cohort',secondLabel:short(r.right.label,60)||'Second cohort'},
    `${r.left.games??0} vs ${r.right.games??0} selected completed games; observed, not causal`)]:[];
}
export function projectVisualEvidence(result){
  if(result?.kind==='career-insights')return careerVisuals(result);
  if(result?.kind==='player-skill-profile')return skillVisuals(result);
  if(result?.kind==='career-comparison')return comparisonVisuals(result);
  return [];
}
export function createVisualEvidence({secret,now=Date.now}={}){
  const key=secret?createHash('sha256').update(AAD).update(String(secret)).digest():randomBytes(32);
  function issue(result){
    let views=projectVisualEvidence(result);
    if(!views.length)return result;
    while(views.length&&Buffer.byteLength(JSON.stringify({exp:now()+TTL,views}))>MAX_BYTES)views.splice(-1);
    if(!views.length)return result;
    const plaintext=Buffer.from(JSON.stringify({exp:now()+TTL,views}));
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(AAD);
    const bytes=Buffer.concat([iv,cipher.update(plaintext),cipher.final(),cipher.getAuthTag()]);
    const receipt=PREFIX+bytes.toString('base64url');
    // A long report must not become an oversized response just to offer graphics.
    const extra={visualReceipt:receipt,visualOptions:views.map((v,i)=>({index:i,type:v.type,title:v.subtitle??v.title}))};
    if(Buffer.byteLength(JSON.stringify({...result,...extra}))>94*1024)return result;
    return {...result,...extra};
  }
  function show({receipt,index=0,showName=false,layout}){
    if(typeof receipt!=='string'||!receipt.startsWith(PREFIX)||receipt.length>18_000||!Number.isSafeInteger(index)||index<0)throw TypeError('Invalid visual receipt');
    const encoded=receipt.slice(PREFIX.length),bytes=Buffer.from(encoded,'base64url');
    if(bytes.toString('base64url')!==encoded||bytes.length<29||bytes.length>MAX_BYTES+28)throw TypeError('Invalid visual receipt');
    const decrypt=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));decrypt.setAAD(AAD);decrypt.setAuthTag(bytes.subarray(-16));
    const data=JSON.parse(Buffer.concat([decrypt.update(bytes.subarray(12,-16)),decrypt.final()]).toString('utf8'));
    if(data.exp<now()||!data.views[index])throw TypeError('Expired or unknown visual receipt');
    const value=data.views[index];
    if(value.type==='share-card'){
      if(!showName)delete value.data.playerName;
      if(layout&&['square','portrait','landscape'].includes(layout))value.data.layout=layout;
    }
    return {kind:'openchess-visual',visual:value,summary:[value.title,value.coverage].filter(Boolean).join('. ')};
  }
  return {issue,show};
}
