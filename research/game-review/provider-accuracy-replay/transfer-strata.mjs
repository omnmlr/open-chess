export function audit(g,c){
if(c.depth!==12||g.length!==30||c.games.length!==30)throw Error("Unexpected input");
const L=x=>1/(1+Math.exp(-Math.min(40,Math.max(-40,.005*x))));
let o={};
for(let i=0;i<g.length;i++){
 const a=g[i], b=c.games[i], tc=a.pgn.match(/^\[TimeControl "([^"]+)"\]/m)?.[1];
 if(a.timeClass!==b.timeClass||!tc)throw Error("Bad match");
 for(const s of ['white','black']){
 if(a[s].accuracy!==b[s].accuracy||a[s].rating!==b[s].rating)throw Error("Bad match");
 const m=b.moves.filter(x=>x.color===s[0]&&!x.forced);
 if(!m.length||!m.every(x=>Number.isFinite(x.evalBeforeCp)&&Number.isFinite(x.evalAfterCp)))throw Error("Bad features");
 const x=(m.reduce((z,v)=>z+Math.sqrt(Math.max(.1,100*Math.exp(-8*Math.max(0,L(v.evalBeforeCp)-L(v.evalAfterCp))))),0)/m.length)**2;
 for(const tag of ['all',s,'pool:'+a.timeClass,'clock:'+tc,'length:'+(b.moves.length<60?'36-59':b.moves.length<90?'60-89':'90-118')]){
 const v=o[tag]??={sides:0,absolute:0,bias:0};v.sides++;v.absolute+=Math.abs(x-a[s].accuracy);v.bias+=x-a[s].accuracy;}}
}
return Object.fromEntries(Object.entries(o).map(([k,v])=>[k,{sides:v.sides,mae:v.absolute/v.sides,bias:v.bias/v.sides}]));}
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const pins=[['mated-games','10c37405675c70da0036d4d42429509f31d0eb0c'],['mated-moves','d0ed0bd30a7419ca6e8dfefe438cca107cd9e27b']];
const dir=process.argv[2];if(!dir)throw Error('Usage: node transfer-strata.mjs DIRECTORY_WITH_PUBLIC_INPUTS');
const inputs=pins.map(([n,sha])=>{const b=readFileSync(join(dir,n+'.json'));if(createHash('sha1').update('blob '+b.length+String.fromCharCode(0)).update(b).digest('hex')!==sha)throw Error('Wrong blob: '+n);return JSON.parse(b);});
console.log(JSON.stringify(audit(...inputs),null,2));
