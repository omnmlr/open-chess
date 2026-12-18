import {reviewPresentationOf,withoutPresentationAvatars,normalizeReviewPresentation} from './review-presentation.mjs';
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
  const out=[],milestones=[];
  if([o.wins,o.draws,o.losses].every(integer)&&o.wins+o.draws+o.losses===o.games)
    out.push(visual('outcomes','Game outcomes',{wins:o.wins,draws:o.draws,losses:o.losses},coverage));
  for(const pool of (w.ratingSeries??[]).slice(0,8)){
    const times=new Map();
    for(const p of pool.points??[])if(Number.isSafeInteger(p.at)&&p.at>=0&&finite(p.rating)&&p.rating>=0&&p.rating<=10000&&Number.isFinite(new Date(p.at).getTime())){
      if(!times.has(p.at))times.set(p.at,p.rating);else if(times.get(p.at)!==p.rating)times.set(p.at,null);
    }
    const points=sample([...times].filter(([,rating])=>rating!==null).sort((a,b)=>a[0]-b[0]).map(([at,rating])=>({at,rating})),24);
    if(points.length<2)continue;
    const sourceLabel=pool.source==='pgn'?'Supplied games':pool.source==='lichess'?'Lichess':pool.source==='chess.com'?'Chess.com':short(pool.source,24);
    const timeLabel=short(pool.timeClass,24);const label=[sourceLabel,timeLabel.charAt(0).toUpperCase()+timeLabel.slice(1),pool.rated===true?'rated':pool.rated===false?'casual':'rating status unknown'].join(' · ');
    out.push(visual('rating-history','Rating history',{points,pool:label},coverage+' · recorded rating sample',label));
    // A new high is only established within this selected set when every
    // dated rating observation is present, unambiguous and unsampled. The
    // latest recorded rating is not the player's live current rating; the
    // career record does not qualify every provider's pre/post-game basis.
    const summary=(r.pools??[]).find(p=>p.source===pool.source&&p.timeClass===pool.timeClass&&p.rated===pool.rated)?.ratingSummary;
    const raw=pool.points??[];
    if(pool.rated!==false&&integer(summary?.observations)&&summary.observations===raw.length&&raw.length===times.size&&times.size===points.length&&
      summary.latest?.at===points.at(-1).at&&summary.latest?.rating===points.at(-1).rating&&
      points.slice(0,-1).every(p=>p.rating<points.at(-1).rating)){
      milestones.push(visual('share-card',`Rating high · ${label}`,{headline:'Recorded rating high',primary:{value:String(points.at(-1).rating),label:'Recorded rating'},
        period:label,emblem:'trophy',...(short(r.player?.name,80)?{playerName:short(r.player?.name,80)}:{}),
        qualification:`Highest among ${points.length} selected rating records`,layout:'square'},'Not an all-time or current live rating'));
    }
  }
  const secondary=[];
  if(integer(w.moves))secondary.push({value:String(w.moves),label:'Moves played'});
  if(integer(w.wins))secondary.push({value:String(w.wins),label:'Wins'});
  if(integer(w.streaks?.longestWin))secondary.push({value:String(w.streaks.longestWin),label:'Longest win streak'});
  out.push(visual('share-card','Chess Wrapped',{headline:'Your chess, in review.',primary:{value:String(o.games),label:'Completed games'},
    secondary:secondary.slice(0,3),period:period(w.period),...(short(r.player?.name,80)?{playerName:short(r.player?.name,80)}:{}),
    layout:'square'},r.archiveCoverage?.complete===true?'Completed games in selected archive':'Selected completed games · history may be incomplete'));
  const openings=(w.openings??[]).filter(x=>short(x.name,120)&&integer(x.games)&&x.games>0&&[x.wins,x.draws,x.losses].every(integer)&&x.wins+x.draws+x.losses===x.games&&finite(x.scorePercentage)&&x.scorePercentage>=0&&x.scorePercentage<=100&&Math.abs(x.scorePercentage-100*(x.wins+.5*x.draws)/x.games)<=.11)
    .slice(0,6).map(x=>({label:short(x.name,120),...(short(x.eco,8)?{eco:short(x.eco,8)}:{}),games:x.games,wins:x.wins,draws:x.draws,losses:x.losses,score:x.scorePercentage}));
  if(openings.length)out.push(visual('opening-performance','Opening performance',{openings},`${coverage} · ${openings.length} most-played ${openings.length===1?'opening':'openings'} shown`));
  out.push(...milestones.slice(0,4));
  return out;
}
function skillVisuals(r){
  const items=(r.dimensions??[]).slice(0,12).map(d=>{
    const a=d.assessment??{},v=finite(a.estimatePct)&&a.estimatePct>=0&&a.estimatePct<=100?a.estimatePct:null;
    let detail=integer(a.attempts)&&a.attempts>0&&integer(a.correct)&&a.correct<=a.attempts?`${a.correct}/${a.attempts} independent items${a.predictionStatus==='mixed-strata'?' · mixed items, no single estimate':v===null?' · no comparable estimate':''}`:'Insufficient independent evidence';
    if(v!==null&&integer(a.predictionScope?.difficulty))detail+=` · authored level ${a.predictionScope.difficulty}`;
    if(v!==null&&Array.isArray(a.interval95)&&a.interval95.length===2&&a.interval95.every(x=>finite(x)&&x>=0&&x<=100))
      detail+=` · observed 95% interval ${a.interval95[0]}–${a.interval95[1]}%`;
    return {label:short(d.label,60),value:v,...(v===null?{}:{max:100,unit:'%'}),detail:short(detail,100)};
  }).filter(i=>i.label);
  return items.length?[visual('skill-profile','Skill evidence',{items},'Comparable-item estimates, not Elo or population skill ratings',items.some(i=>i.value!==null)?'Estimated success on comparable diagnostic items':undefined)]:[];
}
const CLOCK_IDS=new Set(['move-time','budget-share','time-trouble','flag']);
function comparisonVisuals(r){
  if(!r.left||!r.right)return [];
  const sampleUnits={score:'games',wins:'games','rating-baseline':'games','move-time':'moves','budget-share':'moves','time-trouble':'games',flag:'games','engine-loss':'moves','large-engine-loss':'moves'};
  const metrics=(r.metrics??[]).filter(m=>finite(m.left)||finite(m.right));
  const rows=ms=>ms.slice(0,12).map(m=>({
    label:short(m.label,70),first:finite(m.left)?m.left:null,second:finite(m.right)?m.right:null,...(short(m.unit,20)?{unit:short(m.unit,20)}:{}),
    ...(Object.hasOwn(sampleUnits,m.id)?{sampleUnit:sampleUnits[m.id],firstN:integer(m.leftN)?m.leftN:null,secondN:integer(m.rightN)?m.rightN:null}:{}),
    ...(m.unit==='%'?{max:100}:{})}));
  const data=ms=>({rows:rows(ms),firstLabel:short(r.left.label,60)||'First cohort',secondLabel:short(r.right.label,60)||'Second cohort'});
  const clock=metrics.filter(m=>CLOCK_IDS.has(m.id));
  const coverage=`${r.left.games??0} vs ${r.right.games??0} selected games · observed, not causal`+
    (r.clockScope?.mixedPools&&clock.some(m=>m.id!=='flag')?' · Pooled clock values unadjusted':'')+
    (clock.some(m=>m.id==='time-trouble')?' · Trouble: pre-clock ≤ max(10s, min(60s, 10% initial))':'');
  if(!metrics.length)return [];
  const out=[visual('comparison','Performance comparison',data(metrics),coverage)];
  if(clock.length&&clock.length<metrics.length)out.push(visual('comparison','Time management',data(clock),coverage));
  return out;
}
function learningVisuals(r){
  // Active diagnostic results are deliberately withheld by the learning API.
  // Do not show even an interim count that might reveal their answers.
  if(r.withheld)return [];
  const keys=['assessmentFirstAttempts','assessmentFirstCorrect','practiceFirstAttempts','practiceFirstCorrect','guidedCompletions','assistedCompletions','familiarCompletions','delayedRecallSuccesses'];
  if(keys.some(k=>!integer(r[k]))||r.assessmentFirstCorrect>r.assessmentFirstAttempts||r.practiceFirstCorrect>r.practiceFirstAttempts||!keys.some(k=>r[k]>0))return [];
  const data=Object.fromEntries(keys.map(k=>[k,r[k]]));
  return [visual('training-progress','Training progress',data,(r.historyTruncated?'Recent retained learning history':'Retained learning history')+' · observed activity, not rated ability or a measured improvement trend')];
}
function gameReviewVisuals(r){
  const sides=r.quality?.sides,c=r.reviewCoverage;if(!sides||!c||!integer(c.reviewedPlies)||!integer(c.totalPlies))return [];
  const coverage=`${c.reviewedPlies} of ${c.totalPlies} half-moves reviewed`+(c.complete?'':' · partial review');
  const out=[];
  if(['white','black'].every(side=>sides[side]?.categories&&integer(sides[side].notAnalyzedPlies))){
    const labels=side=>Object.entries(sides[side].categories).filter(([,count])=>integer(count)).map(([label,count])=>({label:label[0].toUpperCase()+label.slice(1),count}));
    const accuracy=q=>({value:finite(q.accuracyRms)?q.accuracyRms:null,scored:q.eligibleScoredPlies??0,eligible:q.accuracyCoverage?.potentiallyEligibleChoices??null,sampleBased:q.sampleBased===true,tiny:q.reliability==='very-few-scored-decisions'});
    out.push(visual('move-quality','Move quality',{white:labels('white'),black:labels('black'),unreviewed:{white:sides.white.notAnalyzedPlies,black:sides.black.notAnalyzedPlies},match:{white:{accuracy:accuracy(sides.white)},black:{accuracy:accuracy(sides.black)},result:r.result}},coverage+' · OpenChess classifications'));
  }
  const points=sample((r.evaluationGraph?.points??[]).filter(x=>integer(x.ply)).map(x=>{
    const e=x.whiteEvaluation;
    if(e?.bound==='exact'&&e.kind==='cp'&&finite(e.value))return {ply:x.ply,value:e.value};
    if(e?.bound==='exact'&&e.kind==='mate'&&Number.isSafeInteger(e.value))return {ply:x.ply,value:null,mate:e.value};
    return {ply:x.ply,value:null};
  }),160);
  if(points.length)out.push(visual('evaluation','Game evaluation',{points,perspective:'White'},coverage+' · OpenChess engine estimates; gaps are unknown'));
  for(const side of ['white','black']){
    const q=sides[side];if(!q||!finite(q.accuracyRms)||!integer(q.eligibleScoredPlies)||!q.eligibleScoredPlies)continue;
    const label=side==='white'?'White':'Black',secondary=[];
    const highlights=keys=>keys.map(([category,label])=>({category,label,count:q.categories?.[category]})).filter(x=>integer(x.count)&&x.count>0).map(x=>({category:x.category,label:x.label,value:String(x.count)}));
    const positive=highlights([['brilliant','Brilliant'],['great','Great'],['best','Best moves'],['excellent','Excellent'],['good','Good']]);
    const errors=highlights([['blunder','Blunders'],['miss','Misses'],['mistake','Mistakes'],['inaccuracy','Inaccuracies']]);
    // Lead with meaningful accomplishments, but reserve a visible mistake
    // category when there is one; the complete breakdown remains available.
    secondary.push(...(errors.length&&positive.length?[...positive.slice(0,2),...errors,...positive.slice(2)]:[...positive,...errors]));
    out.push(visual('share-card',label+' game performance',{headline:'Game performance',player:{side},game:{result:r.result},accuracyScope:{scored:q.eligibleScoredPlies,eligible:integer(q.accuracyCoverage?.potentiallyEligibleChoices)?q.accuracyCoverage.potentiallyEligibleChoices:null,sampleBased:q.sampleBased===true,tiny:q.reliability==='very-few-scored-decisions',partial:!c.complete},primary:{value:String(q.accuracyRms)+'%',label:'OpenChess accuracy'},secondary:secondary.slice(0,3),qualification:`${q.reliability==='very-few-scored-decisions'?'Tiny sample':q.sampleBased?'Sample-based estimate':'Independent estimate'} · ${q.eligibleScoredPlies}${integer(q.accuracyCoverage?.potentiallyEligibleChoices)?'/'+q.accuracyCoverage.potentiallyEligibleChoices+' potential choices':' scored decisions'}`,layout:'reference'},`${c.reviewedPlies}/${c.totalPlies} half-moves reviewed${c.complete?'':' · partial review'}`,label+' game performance'));
  }
  return out;
}
export function projectVisualEvidence(result){
  if(result?.kind==='career-insights')return careerVisuals(result);
  if(result?.kind==='player-skill-profile')return skillVisuals(result);
  if(result?.kind==='career-comparison')return comparisonVisuals(result);
  if(result?.kind==='learning-evidence')return learningVisuals(result);
  if(result?.kind==='premium-game-review-page')return gameReviewVisuals(result);
  if(result?.kind==='premium-review-job'&&result.review)return gameReviewVisuals(result.review);
  return [];
}
export function createVisualEvidence({secret,now=Date.now}={}){
  const key=secret?createHash('sha256').update(AAD).update(String(secret)).digest():randomBytes(32);
  function issue(result){
    let views=projectVisualEvidence(result);
    if(!views.length)return result;
    let presentation=reviewPresentationOf(result.review??result);
    const payload=()=>({exp:now()+TTL,views,...(presentation?{presentation}:{})});
    // Keep one copy of private identity/avatar data, rather than duplicating it
    // in each card. Drop photos before sacrificing any chart or essential scope.
    if(Buffer.byteLength(JSON.stringify(payload()))>MAX_BYTES&&presentation)presentation=withoutPresentationAvatars(presentation);
    while(views.length&&Buffer.byteLength(JSON.stringify(payload()))>MAX_BYTES)views.splice(-1);
    if(!views.length)return result;
    const plaintext=Buffer.from(JSON.stringify(payload()));
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(AAD);
    const bytes=Buffer.concat([iv,cipher.update(plaintext),cipher.final(),cipher.getAuthTag()]);
    const receipt=PREFIX+bytes.toString('base64url');
    // A long report must not become an oversized response just to offer graphics.
    const extra={visualReceipt:receipt,visualOptions:views.map((v,i)=>({index:i,type:v.type,title:v.subtitle??v.title}))};
    if(Buffer.byteLength(JSON.stringify({...result,...extra}))>94*1024)return result;
    return {...result,...extra};
  }
  function show({receipt,index=0,showName,layout,enrichedPresentation}){
    if(typeof receipt!=='string'||!receipt.startsWith(PREFIX)||receipt.length>18_000||!Number.isSafeInteger(index)||index<0)throw TypeError('Invalid visual receipt');
    const encoded=receipt.slice(PREFIX.length),bytes=Buffer.from(encoded,'base64url');
    if(bytes.toString('base64url')!==encoded||bytes.length<29||bytes.length>MAX_BYTES+28)throw TypeError('Invalid visual receipt');
    const decrypt=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));decrypt.setAAD(AAD);decrypt.setAuthTag(bytes.subarray(-16));
    const data=JSON.parse(Buffer.concat([decrypt.update(bytes.subarray(12,-16)),decrypt.final()]).toString('utf8'));
    if(data.exp<now()||!data.views[index])throw TypeError('Expired or unknown visual receipt');
    const value=data.views[index];
    let p=data.presentation;
    if(enrichedPresentation!==undefined){
      const fresh=normalizeReviewPresentation(enrichedPresentation,p?.result);
      if(!p?.public||!fresh?.public||!p.sourceId||p.sourceId!==fresh.sourceId||p.platform!==fresh.platform)
        throw TypeError('The requested player photographs are not for this same selected public game.');
      const merge=side=>{
        const old=p[side]??{},candidate=fresh[side]??{};
        return {...old,...(old.name&&candidate.name?.toLowerCase()===old.name.toLowerCase()&&candidate.avatar?{avatar:candidate.avatar}:{})};
      };
      p={...p,white:merge('white'),black:merge('black')};
    }
    const gameInfo=p?{result:p.result,...(p.timeClass||p.timeControl?.timeClass?{timeClass:p.timeClass??p.timeControl.timeClass}:{}),...(p.timeControl?.label?{timeControl:p.timeControl.label}:{})}:{};
    const player=(side,reveal)=>{const x=p?.[side]??{};return {side,...(finite(x.rating)?{rating:x.rating,ratingBasis:x.ratingBasis}:{}),...(reveal&&x.name?{name:x.name}:{}),...(reveal&&x.avatar?{avatar:x.avatar.dataUri}:{}),...(p?{source:p.source}:{})};};
    if(value.type==='move-quality'&&value.data.match){
      const reveal=showName!==false;
      value.data.match={...value.data.match,...gameInfo,white:{...value.data.match.white,...player('white',reveal)},black:{...value.data.match.black,...player('black',reveal)},anonymous:!reveal};
    }
    if(value.type==='share-card'){
      // Career cards retain the prior explicit-reveal policy. Public review
      // identities may be locally toggled on an otherwise anonymous export;
      // supplied PGN names must be expressly requested to leave the receipt.
      if(value.data.player?.side){
        const reveal=showName===true||p?.public===true&&showName!==false;
        value.data.player={...value.data.player,...player(value.data.player.side,reveal),anonymous:showName!==true};
        value.data.game={...value.data.game,...gameInfo};
      }else if(showName!==true)delete value.data.playerName;
      if(layout&&['reference','square','portrait','landscape'].includes(layout))value.data.layout=layout;
    }
    return {kind:'openchess-visual',visual:value,summary:[value.title,value.coverage].filter(Boolean).join('. ')};
  }
  return {issue,show};
}
