import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join as joinPath } from "node:path";

const pins = [
  ["calibration-games", "3fd157e733e730938179211d23a68b1c015477f8"],
  ["calibration-moves", "740f79cd11298af5a82be7364f66efa58c042c2c"],
  ["mated-games", "10c37405675c70da0036d4d42429509f31d0eb0c"],
  ["mated-moves", "d0ed0bd30a7419ca6e8dfefe438cca107cd9e27b"],
];
const directory=process.argv[2];
if(!directory)throw new Error("Usage: node clustered-sensitivity.mjs INPUT_DIR");
const inputs=pins.map(([name,digest])=>{
  const buf=readFileSync(joinPath(directory,name+".json"));
  const actual=createHash("sha1").update("blob "+buf.length+"\0").update(buf).digest("hex");
  if(actual!==digest)throw new Error("Unexpected Git blob: "+name);
  return JSON.parse(buf.toString("utf8"));
});

// Offline sensitivity analysis. No per-game or identifying rows are output.
function clustered([calGames,calCache,mateGames,mateCache]){
  const require=(p,m)=>{if(!p)throw new Error(m)};
  const mean=x=>x.reduce((s,v)=>s+v,0)/x.length;
  const sigmoid=x=>1/(1+Math.exp(-Math.min(40,Math.max(-40,x))));
  const frozen=moves=>{
    const roots=moves.map(m=>{
      const d=Math.max(0,sigmoid(.005*m.evalBeforeCp)-sigmoid(.005*m.evalAfterCp));
      return Math.sqrt(Math.max(.1,100*Math.exp(-8*d)));
    });
    return mean(roots)**2;
  };
  const rms=moves=>100*(1-Math.sqrt(mean(moves.map(m=>(Math.max(0,m.winBefore-m.winAfter)/100)**2))));
  function join(games,cache){
    require(cache.depth===12&&games.length===cache.games.length,"mismatched input");
    return games.map((game,i)=>{
      const c=cache.games[i];
      const id=game.pgn.match(/^\[Link "[^"]*\/(\d+)"\]/m)?.[1];
      const names=["White","Black"].map(k=>game.pgn.match(new RegExp('^\\['+k+' "([^"]+)"\\]','m'))?.[1].toLowerCase());
      require(id&&names.every(Boolean)&&game.timeClass===c.timeClass,"unverified game");
      const sides=["white","black"].map(k=>{
        const y=game[k].accuracy;
        const moves=c.moves.filter(m=>m.color===k[0]&&!m.forced);
        require(y===c[k].accuracy&&game[k].rating===c[k].rating&&Number.isFinite(y)&&y>=0&&y<=100&&moves.length>0,"unverified side");
        require(moves.every(m=>["evalBeforeCp","evalAfterCp","winBefore","winAfter"].every(f=>Number.isFinite(m[f]))),"invalid cache measure");
        return {a:frozen(moves)-y,b:rms(moves)-y,c:74.5205-y};
      });
      return {id,names,sides};
    });
  }
  const fold=id=>{let h=2166136261;for(const c of "Ginzoh-v1:"+id)h=Math.imul(h^c.charCodeAt(0),16777619);return(h>>>0)%10};
  function rename(rows){
    const seen=new Map, groups=rows.map((_,i)=>i);
    function root(i){while(i!==groups[i])i=groups[i];return i;}
    for(let i=0;i<rows.length;i++)for(const n of rows[i].names){
      if(seen.has(n))groups[root(i)]=root(seen.get(n));else seen.set(n,i);
    }
    const components=new Map;
    for(let i=0;i<rows.length;i++){const r=root(i);const c=components.get(r)||[];c.push(i);components.set(r,c);}
    const repeated=new Map;
    for(const x of rows)for(const n of new Set(x.names))repeated.set(n,(repeated.get(n)||0)+1);
    const clusters=[...components.values()];
    return {clusters, summary:{distinctPlayers:seen.size,repeatedPlayers:[...repeated.values()].filter(n=>n>1).length,connectedComponents:clusters.length,largestComponent:Math.max(...clusters.map(c=>c.length))}};
  }
  const F={
    candidateMAE:({sides})=>mean(sides.map(x=>Math.abs(x.a))),
    candidateBias:({sides})=>mean(sides.map(x=>x.a)),
    cachedWinRmsMAE:({sides})=>mean(sides.map(x=>Math.abs(x.b))),
    cachedWinRmsBias:({sides})=>mean(sides.map(x=>x.b)),
    maeGainOverCachedWinRms:({sides})=>mean(sides.map(x=>Math.abs(x.b)-Math.abs(x.a))),
    maeGainOverLockedTrainMean:({sides})=>mean(sides.map(x=>Math.abs(x.c)-Math.abs(x.a)))
  };
  const metrics=Object.keys(F);
  const pct=(s,q)=>{const x=(s.length-1)*q,j=Math.floor(x);return s[j]+(x-j)*(s[Math.ceil(x)]-s[j]);};
  const range=x=>[Math.min(...x),Math.max(...x)];
  const total=x=>x.reduce((s,v)=>s+v,0);
  function report(games,seed){
    const n=games.length,trials=20000;
    const vals=Object.fromEntries(metrics.map(k=>[k,games.map(F[k])]));
    let state=seed>>>0;
    function index(limit){
      let y;const threshold=4294967296-(4294967296%limit);
      do{state^=state<<13;state^=state>>>17;state^=state<<5;y=state>>>0;}while(y>=threshold);
      return y%limit;
    }
    const acc=Object.fromEntries(metrics.map(k=>[k,[]]));
    for(let b=0;b<trials;b++){
      const draw=Array.from({length:n},()=>index(n));
      for(const k of metrics)acc[k].push(total(draw.map(j=>vals[k][j]))/n);
    }
    const blocks=Object.fromEntries(metrics.map(k=>{
      const x=vals[k],t=total(x),sc=acc[k].sort((a,b)=>a-b),d2=[];
      for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)d2.push((t-x[i]-x[j])/(n-2));
      return [k,{point:t/n,clusterBootstrap95:[pct(sc,.025),pct(sc,.975)],leaveOneRange:range(x.map(a=>(t-a)/(n-1))),leaveTwoRange:range(d2)}];
    }));
    const {clusters,summary}=rename(games);
    const componentKeys=['candidateMAE','candidateBias','maeGainOverCachedWinRms','maeGainOverLockedTrainMean'];
    const componentCalcs={};
    if(summary.repeatedPlayers>0){
      const nc=clusters.length, sums=Object.fromEntries(componentKeys.map(k=>[k,clusters.map(c=>total(c.map(j=>vals[k][j])))]));
      const boot=Object.fromEntries(componentKeys.map(k=>[k,[]]));
      const componentSeed=(seed^0xa5299c83)>>>0;
      state=componentSeed;
      for(let b=0;b<trials;b++){
        const draw=Array.from({length:nc},()=>index(nc));
        const denominator=total(draw.map(i=>clusters[i].length));
        for(const k of componentKeys)boot[k].push(total(draw.map(i=>sums[k][i]))/denominator);
      }
      componentCalcs.trials=trials;componentCalcs.seed=componentSeed;
      for(const k of componentKeys){
        const sc=boot[k].sort((a,b)=>a-b),t=total(vals[k]),d2=[];
        for(let i=0;i<nc;i++)for(let j=i+1;j<nc;j++)d2.push((t-sums[k][i]-sums[k][j])/(n-clusters[i].length-clusters[j].length));
        componentCalcs[k]={clusterBootstrap95:[pct(sc,.025),pct(sc,.975)],leaveTwoComponentsRange:range(d2)};
      }
    }
    const errors=vals.candidateMAE.slice().sort((a,b)=>b-a);
    const signed=vals.candidateBias.slice().sort((a,b)=>b-a);
    const top2Abs=(errors[0]+errors[1])/total(errors);
    const top2Positive=(Math.max(0,signed[0])+Math.max(0,signed[1]))/total(signed.map(x=>Math.max(0,x)));
    const side=games.flatMap(g=>g.sides);
    return {games:n,bootstrap:{trials,seed},dependence:summary,blocks,playerComponentSensitivity:summary.repeatedPlayers>0?componentCalcs:null,direction:{
      positiveResidualSides:side.filter(s=>s.a>0).length,negativeResidualSides:side.filter(s=>s.a<0).length,
      positiveResidualGames:signed.filter(x=>x>0).length,negativeResidualGames:signed.filter(x=>x<0).length,
      candidateBetterPerGame:vals.maeGainOverCachedWinRms.filter(x=>x>0).length,candidateWorsePerGame:vals.maeGainOverCachedWinRms.filter(x=>x<0).length,
      top2ShareAbsoluteError:Number.isFinite(top2Abs)?top2Abs:null,top2SharePositiveGameBiasMass:Number.isFinite(top2Positive)?top2Positive:null}};
  }
  const cal=join(calGames,calCache),mate=join(mateGames,mateCache);
  const train=cal.filter(g=>fold(g.id)>=3),test=cal.filter(g=>fold(g.id)<3);
  const ids=new Set(cal.map(g=>g.id)),calNames=new Set(cal.flatMap(g=>g.names)),trainNames=new Set(train.flatMap(g=>g.names));
  require(train.length===20&&test.length===14&&mate.length===30&&ids.size===cal.length&&new Set(mate.map(x=>x.id)).size===mate.length,"unexpected cohort");
  require(!test.some(g=>g.names.some(n=>trainNames.has(n)))&&!mate.some(g=>ids.has(g.id)||g.names.some(n=>calNames.has(n))),"cohort overlap");
  require(Math.abs(mean(train.flatMap(g=>g.sides).map(x=>74.5205-x.c))-74.5205)<1e-10,"constant pin no longer matches");
  const a=report(test,0xdec2a14),b=report(mate,0xdec2a30);
  require(Math.abs(a.blocks.candidateMAE.point-8.4677024)<1e-6&&Math.abs(b.blocks.candidateMAE.point-7.3694783)<1e-6,"frozen result mismatch");
  return {miniatureHoldout:a,matedTransfer:b};
}

console.log(JSON.stringify(clustered(inputs),null,2));
