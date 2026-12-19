import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
const pins=[
["calibration-games","3fd157e733e730938179211d23a68b1c015477f8"],
["calibration-moves","740f79cd11298af5a82be7364f66efa58c042c2c"],
["mated-games","10c37405675c70da0036d4d42429509f31d0eb0c"],
["mated-moves","d0ed0bd30a7419ca6e8dfefe438cca107cd9e27b"]];
const root=process.argv[2];if(!root)throw Error("Usage: node replay.mjs DIRECTORY_WITH_PUBLIC_INPUTS");
function loadPinned([name,expected]){
const bytes=readFileSync(root+"/"+name+".json");
const sha=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex");
if(sha!==expected)throw Error("Unexpected Git blob for "+name);
return JSON.parse(bytes.toString("utf8"));
}
function replay([cg,cm,mg,mm]){
const exact=(z,m)=>{if(!z)throw Error(m)};
const id=x=>x.pgn.match(/^\[Link "[^"]*\/(\d+)"\]/m)?.[1];
const names=x=>["White","Black"].map(k=>x.pgn.match(new RegExp('^\\['+k+' "([^"]+)"\\]','m'))?.[1].toLowerCase());
const fold=x=>{let h=2166136261;for(const c of 'Ginzoh-v1:'+x)h=Math.imul(h^c.charCodeAt(0),16777619);return (h>>>0)%10};
const avg=x=>x.reduce((a,b)=>a+b,0)/x.length;
const join=(games,cache)=>{exact(cache.depth===12&&games.length===cache.games.length,'invalid cache');return games.map((g,i)=>{const z=cache.games[i];exact(g.timeClass===z.timeClass&&id(g)&&names(g).every(Boolean),'invalid meta');return {id:id(g),names:names(g),plies:z.moves.length,sides:['white','black'].map((k)=>{exact(g[k].rating===z[k].rating&&g[k].accuracy===z[k].accuracy,'unmatched row');const rows=z.moves.filter(m=>m.color===k[0]&&!m.forced);exact(rows.length>0&&rows.every(m=>['winBefore','winAfter','evalBeforeCp','evalAfterCp'].every(f=>Number.isFinite(m[f]))),'empty or invalid moves');return {y:g[k].accuracy,r:g[k].rating,rows}})}})};
const cal=join(cg,cm), mate=join(mg,mm), tr=cal.filter(x=>fold(x.id)>=3), te=cal.filter(x=>fold(x.id)<3);
const ids=new Set(cal.map(x=>x.id)), players=new Set(cal.flatMap(x=>x.names)), trainNames=new Set(tr.flatMap(x=>x.names));
exact(ids.size===cal.length&&new Set(mate.map(x=>x.id)).size===mate.length,'duplicate ids');
exact(!te.some(x=>x.names.some(n=>trainNames.has(n)))&&!mate.some(x=>ids.has(x.id)||x.names.some(n=>players.has(n))),'overlap');
const cohorts=[tr,te,mate], sides=cohorts.map(xs=>xs.flatMap(x=>x.sides));
const loss=(m,z)=>!z?Math.max(0,m.winBefore-m.winAfter)/100:Math.max(0,expit(z*m.evalBeforeCp)-expit(z*m.evalAfterCp));
const expit=x=>1/(1+Math.exp(-Math.min(40,Math.max(-40,x))));
const pred=([kp,s,k,b,p],{r,rows})=>avg(rows.map(m=>Math.max(.1,100*Math.exp(-k*loss(m,s*Math.exp(kp*(r-1200)/1200))**b))**p))**(1/p);
const error=(rows,f)=>avg(rows.map(x=>Math.abs(f(x)-x.y)));
function fit(kps){let e=Infinity,best;for(const kp of kps)for(const s of [0,.0015,.0025,.00368,.005,.0075])for(const k of [.5,1,2,3,4,6,8])for(const b of [.5,.75,1,1.25,1.5])for(const p of [-2,-1,-.5,.5,1,2]){if(!s&&kp)continue;const pars=[kp,s,k,b,p],v=error(sides[0],x=>pred(pars,x));if(v<e){e=v;best=pars}}return best}
const pearson=(x,y)=>{if(x.every(v=>v===x[0])||y.every(v=>v===y[0]))return null;const a=avg(x),b=avg(y);const dx=x.map(v=>v-a),dy=y.map(v=>v-b);const v=avg(dx.map(t=>t*t))*avg(dy.map(t=>t*t));return v>0?avg(dx.map((t,i)=>t*dy[i]))/Math.sqrt(v):null};
const tools={centered:fit([0]),rated:fit([-.8,-.4,.4,.8]),frozen:[0,.005,4,1,-.5]};
const models=Object.fromEntries(Object.entries(tools).map(([k,p])=>[k,x=>pred(p,x)]));
models.constant=()=>avg(sides[0].map(x=>x.y));
models.rms=({rows})=>100*(1-Math.sqrt(avg(rows.map(m=>loss(m,0)**2))));
return {cohorts:cohorts.map(xs=>[xs.length,...xs.map(x=>x.plies).reduce(([a,b],v)=>[Math.min(a,v),Math.max(b,v)],[Infinity,0])]),params:tools,metrics:Object.fromEntries(Object.entries(models).map(([k,f])=>[k,sides.map(xs=>({MAE:error(xs,f),r:pearson(xs.map(f),xs.map(x=>x.y))}))]))}
}
console.log(JSON.stringify(replay(pins.map(loadPinned)),null,2));
