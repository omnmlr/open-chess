// Research only: deliberately no process, network, or workflow entry point.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Chess} from 'chess.js';

export const official=Object.freeze({
  18:Object.freeze({tag:'cb3d4ee9b47d0c5aae855b12379378ea1439675c',asset:348676728,bytes:114401280,sha256:'536c0c2c0cf06450df0bfb5e876ef0d3119950703a8f143627f990c7b5417964'}),
  19:Object.freeze({tag:'edb0d9db6731067ec50ce619ff372b463bc4dd5d',asset:545574859,bytes:81388977,sha256:'9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f'})
});
export const settings=Object.freeze({threads:1,hashMiB:16,multiPV:1,showWDL:true,tablebases:false,
  limitStrength:false,evaluateDefaultNetwork:true,nodes:8000,searchMs:3000,maxSearches:48,jobMs:600000});
const pins={
  fixture:'fe9fa62e8f1e4a57ff8ea48411e0955b4e24702558aa1de54cc21e7f4576eb9a',
  manifest:'49910644851817e60c775e6abab39b0bdb4f83f605e40495cd40472837de3390'
};
const frozen='2:23,6:7,20:9,3:38,11:58,16:18,1:29,10:23,14:19,8:36,31:50,34:56';
const sha=b=>createHash('sha256').update(b).digest('hex');
const uci=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
function play(c,m) {
  if(typeof m!=='string'||!uci.test(m))throw Error('invalid move');
  return c.move({from:m.slice(0,2),to:m.slice(2,4),promotion:m[4]});
}
function root(history) {const c=new Chess();for(const m of history)play(c,m);return c;}
export function verifyArchive(version,bytes) {
  const pin=official[version];
  if(!pin||!Buffer.isBuffer(bytes)||bytes.length!==pin.bytes||sha(bytes)!==pin.sha256)throw Error('archive-pin-mismatch');
  return pin.sha256;
}
export function preflight() {
  const source=readFileSync(new URL('../../examples/overnight-maia-eval-fixtures.json',import.meta.url));
  const receipts=readFileSync(new URL('./native-consequence-source-holdout.json',import.meta.url));
  assert.equal(sha(source),pins.fixture);
  assert.equal(sha(receipts),pins.manifest);
  const s=JSON.parse(source),m=JSON.parse(receipts);
  assert.equal(s.source.license,'CC0-1.0');
  assert.equal(s.source.url,m.source.original);
  assert.equal(m.source.sha256,pins.fixture);
  const seen=new Set(), selected=[];
  assert.equal(s.bands.length,4);
  for(const [i,b] of s.bands.entries()){
    assert.equal(b.games.length,6);
    for(const [j,g] of [...b.games].sort((a,b)=>a.archiveRecordOrdinal-b.archiveRecordOrdinal).entries()){
      assert.equal(g.positions.length,2);
      const p=g.positions.find(p=>p.turn===((i+j)%2?'b':'w'));
      assert.ok(p&&p.history.length===p.ply-1&&p.ply<=g.totalPlies);
      const board=root(p.history);assert.equal(board.turn(),p.turn);
      assert.ok(board.moves().length>1&&!board.isGameOver());
      const epd=board.fen().split(' ').slice(0,4).join(' ');assert.ok(!seen.has(epd));seen.add(epd);
      play(board,p.observed);
      if(j%2===0)selected.push({ordinal:g.archiveRecordOrdinal,ply:p.ply,history:p.history,played:p.observed,side:p.turn});
    }
  }
  assert.equal(selected.map(x=>[x.ordinal,x.ply].join(':')).join(','),frozen);
  assert.equal(m.cases.filter((_,i)=>i%2===0).map(x=>[x.archiveRecordOrdinal,x.ply].join(':')).join(','),frozen);
  assert.equal(selected.filter(p=>p.side==='w').length,6);
  return selected;
}
export function requests(cases) {
  assert.equal(cases.length,12);
  const rows=cases.flatMap((c,slot)=>[18,19].flatMap(engine=>['best','played'].map(kind=>({
    slot,engine,kind,history:c.history,required:kind==='played'?c.played:null,
    position:'position startpos moves '+c.history.join(' '),
    // searchmoves last; independent transaction even when bestmove equals played.
    go:'go nodes '+settings.nodes+(kind==='played'?' searchmoves '+c.played:''),
    reset:['ucinewgame','isready'],deadlineMs:settings.searchMs
  }))));
  assert.equal(rows.length,settings.maxSearches);
  assert.equal(new Set(rows.map(x=>[x.slot,x.engine,x.kind].join(':'))).size,settings.maxSearches);
  return rows;
}
const statuses=new Set(['exact-cp','exact-mate','bound','missing-frame','invalid-pv','missing-bestmove','invalid-bestmove','restricted-root-mismatch','timeout','missing-wall-time','engine-error','setup-invalid','not-attempted']);
const nil=status=>({status});
const uint=x=>typeof x==='string'&&/^\d+$/.test(x)&&Number.isSafeInteger(+x);
export function interpret(req,transport) {
  if(transport?.status!=='complete')return nil(statuses.has(transport?.status)&&['timeout','engine-error','setup-invalid','not-attempted'].includes(transport.status)?transport.status:'engine-error');
  // A complete transcript without a trustworthy monotonic duration is not
  // a qualifying result. Reject before consuming score or telemetry.
  if(!Number.isFinite(transport.wallMs)||transport.wallMs<0)return nil('missing-wall-time');
  if(transport.wallMs>settings.searchMs)return nil('timeout');
  if(!Array.isArray(transport.lines)||transport.lines.length>1000||transport.lines.some(l=>typeof l!=='string'||l.length>4096))return nil('engine-error');
  const lines=transport.lines.map(x=>x.trim());
  const best=lines.filter(x=>/^bestmove(?:\s|$)/.test(x));
  if(best.length===0)return nil('missing-bestmove');
  if(best.length!==1||lines.at(-1)!==best[0])return nil('invalid-bestmove');
  const bestmove=best[0].split(/\s+/)[1];
  if(!uci.test(bestmove??''))return nil('invalid-bestmove');
  try {play(root(req.history),bestmove);}catch{return nil('invalid-bestmove');}
  if(req.required&&req.required!==bestmove)return nil('restricted-root-mismatch');
  // Use latest primary score line, never lift stale WDL out of an earlier depth.
  const frame=lines.filter(l=>/^info depth\s/.test(l)&&/\bscore\s/.test(l)).at(-1);
  if(!frame)return nil('missing-frame');
  const t=frame.split(/\s+/), at=k=>t[t.indexOf(k)+1], score=t.indexOf('score'), pv=t.indexOf('pv');
  const mp=t.indexOf('multipv');
  if(pv<0||(mp!==-1&&at('multipv')!=='1')||t[pv+1]!==bestmove)return nil('invalid-pv');
  try{const chess=root(req.history);for(const m of t.slice(pv+1))play(chess,m);}catch{return nil('invalid-pv');}
  if(t.includes('lowerbound')||t.includes('upperbound'))return nil('bound');
  const kind=t[score+1], value=t[score+2];
  if(!['cp','mate'].includes(kind)||!/^[-+]?\d+$/.test(value??'')||!Number.isSafeInteger(+value))return nil('missing-frame');
  const w=t.indexOf('wdl'), slice=w<0?[]:t.slice(w+1,w+4);
  const wdl=slice.length===3&&slice.every(uint)&&slice.reduce((a,x)=>a+Number(x),0)===1000?slice.map(Number):null;
  return {status:'exact-'+kind,bestmove,value:+value,wdl,depth:t.includes('depth')&&uint(at('depth'))?+at('depth'):null,
    nodes:t.includes('nodes')&&uint(at('nodes'))?+at('nodes'):null,wallMs:transport.wallMs};
}
const S=x=>1/(1+Math.exp(-x));
const wdlPts=r=>r.wdl===null?null:2*r.wdl[0]+r.wdl[1];
const noScore=(status)=>({status,loss:null,category:null});
export function compare(best,played) {
  if(best.status!=='exact-cp'||played.status!=='exact-cp'){
    const a=best.status,b=played.status;
    const status=[a,b].every(x=>x==='exact-mate'||x==='exact-cp')?'mate-pair':'missing-pair';
    return {status,cpRegret:null,wdl:noScore(status),sigmoid:noScore(status)};
  }
  const cpRegret=best.value-played.value, a=wdlPts(best),b=wdlPts(played);
  const preferred=best.bestmove===played.bestmove;
  const scored=(loss,category)=>({status:'scored',loss,category});
  const lensLoss=S(.00368*best.value)-S(.00368*played.value);
  const sigmoid=cpRegret<0||preferred&&cpRegret!==0?noScore('unstable-cp'):scored(lensLoss,lensLoss<=0?'best':lensLoss<=.02?'excellent':lensLoss<=.05?'good':lensLoss<.10?'inaccuracy':lensLoss<.20?'mistake':'blunder');
  if(a===null||b===null)return {status:'cp-pair',cpRegret,wdl:noScore('missing-wdl'),sigmoid};
  const d=a-b;
  const wdl=cpRegret<0||d<0||preferred&&d!==0?noScore('unstable-wdl'):scored(d/2000,preferred?'best':d<=40?'excellent':d<=100?'good':d<=200?'inaccuracy':d<=400?'mistake':'blunder');
  return {status:'cp-pair',cpRegret,wdl,sigmoid};
}
const add=(m,k)=>{m[k]=(m[k]??0)+1;};
export function aggregate(cases,measurements) {
  const req=requests(cases); assert.equal(measurements.length,req.length);
  const byEngine={18:{status:{},wdl:{},sigmoid:{},cpRegret:[],recordedCp:[],wdlRegret:[],sigmoidRegret:[],depth:[],nodes:[],wallMs:[]},19:{status:{},wdl:{},sigmoid:{},cpRegret:[],recordedCp:[],wdlRegret:[],sigmoidRegret:[],depth:[],nodes:[],wallMs:[]}};
  let joint=0,sameBest=0,jointBest=0,sameEngineRuleDiff={18:0,19:0},sameRuleEngineDiff={wdl:0,sigmoid:0};
  for(let i=0;i<req.length;i+=4){
    const rows=measurements.slice(i,i+4).map((v,j)=>interpret(req[i+j],v));
    const [a,b,c,d]=rows;
    if(a.bestmove&&c.bestmove){jointBest++;sameBest+=+(a.bestmove===c.bestmove);}
    const scores=[compare(a,b),compare(c,d)];
    for(const [j,engine] of [18,19].entries()){
      const x=byEngine[engine], q=scores[j];
      for(const z of rows.slice(j*2,j*2+2)){
        add(x.status,z.status);
        for(const f of ['depth','nodes','wallMs'])if(Number.isFinite(z[f]))x[f].push(z[f]);
      }
      if(q.cpRegret!==null)x.cpRegret.push(q.cpRegret);
      if(rows[j*2+1].status==='exact-cp')x.recordedCp.push(rows[j*2+1].value);
      if(q.wdl.loss!==null)x.wdlRegret.push(q.wdl.loss);
      if(q.sigmoid.loss!==null)x.sigmoidRegret.push(q.sigmoid.loss);
      for(const f of ['wdl','sigmoid'])add(x[f],q[f].category??q[f].status);
    }
    if(scores.every(q=>q.wdl.category&&q.sigmoid.category)){
      joint++;
      for(const [j,e] of [18,19].entries())sameEngineRuleDiff[e]+=+(scores[j].wdl.category!==scores[j].sigmoid.category);
      for(const f of ['wdl','sigmoid'])sameRuleEngineDiff[f]+=+(scores[0][f].category!==scores[1][f].category);
    }
  }
  const summary=a=>a.length?{n:a.length,min:Math.min(...a),max:Math.max(...a),mean:a.reduce((x,y)=>x+y,0)/a.length}:{n:0,min:null,max:null,mean:null};
  for(const e of [18,19])for(const k of ['depth','nodes','wallMs','cpRegret','recordedCp','wdlRegret','sigmoidRegret'])byEngine[e][k]=summary(byEngine[e][k]);
  return {cases:cases.length,requested:req.length,weightPerCase:1/cases.length,jointExactCpWdlScored:joint,
    jointBest,jointBestSameMove:sameBest,comparisonDenominator:joint,sameEngineRuleDiff,sameRuleEngineDiff,byEngine};
}

/** Transport adapter is injected by a separately reviewed runner; this module cannot spawn. */
export async function collect(execute, now=()=>performance.now()) {
  assert.equal(typeof execute,'function');
  const cases=preflight(), plan=requests(cases), out=[], start=now();
  for(const request of plan){
    const remaining=settings.jobMs-(now()-start);
    if(!Number.isFinite(remaining)||remaining<settings.searchMs){out.push({status:'not-attempted'});continue;}
    // Adapter must enforce a per-search process deadline incl. termination and wait for exit.
    try {out.push(await execute(request,settings));}
    catch {out.push({status:'engine-error'});}
  }
  return aggregate(cases,out);
}
