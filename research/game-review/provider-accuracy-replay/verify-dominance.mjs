import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const pins = [
  ["calibration-games", "3fd157e733e730938179211d23a68b1c015477f8"],
  ["calibration-moves", "740f79cd11298af5a82be7364f66efa58c042c2c"],
  ["mated-games", "10c37405675c70da0036d4d42429509f31d0eb0c"],
  ["mated-moves", "d0ed0bd30a7419ca6e8dfefe438cca107cd9e27b"],
];

function load(directory, [name, expected]) {
  const bytes = readFileSync(join(directory, name + ".json"));
  const digest = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  if (digest !== expected) throw new Error("Unexpected Git blob: " + name);
  return JSON.parse(bytes.toString("utf8"));
}

// Witnesses are computed in-memory; only cohort-level aggregates are printed.
function dominanceReplay([calGames,calMoves,mateGames,mateMoves]){
  const check=(x,m)=>{if(!x)throw new Error(m)};
  const groupHash=s=>{let h=2166136261;for(const c of 'Ginzoh-v1:'+s)h=Math.imul(h^c.charCodeAt(0),16777619);return(h>>>0)%10;};
  function join(games,input){
    check(input.depth===12&&games.length===input.games.length,'cache mismatch');
    return games.map((g,i)=>{
      const c=input.games[i];
      const id=g.pgn.match(/^\[Link "[^"]*\/(\d+)"\]/m)?.[1],names=['White','Black'].map(k=>g.pgn.match(new RegExp('^\\['+k+' "([^"]+)"\\]','m'))?.[1].toLowerCase());
      check(id&&names.every(Boolean)&&g.timeClass===c.timeClass,'metadata mismatch');
      return {id,names, sides:['white','black'].map(side=>{
        check(g[side].rating===c[side].rating&&g[side].accuracy===c[side].accuracy&&Number.isFinite(g[side].accuracy),'side metadata');
        const moves=c.moves.filter(m=>m.color===side[0]&&!m.forced);
        check(moves.length&&moves.every(m=>Number.isFinite(m.evalBeforeCp)&&Number.isFinite(m.evalAfterCp)),'invalid eval');
        return {y:g[side].accuracy,moves,mate:moves.some(m=>m.mateBefore!=null||m.mateAfter!=null)};
      })};
    });
  }
  function flow(n,s,t,edges){
    const g=Array.from({length:n},()=>[]);
    for(const [u,v,c] of edges){
      g[u].push({v,c,r:g[v].length});
      g[v].push({v:u,c:0,r:g[u].length-1});
    }
    let total=0;
    while(1){
      const parent=Array(n).fill(null),queue=[s];
      parent[s]=[-1,-1];
      for(let i=0;i<queue.length&&parent[t]==null;i++)g[queue[i]].forEach((e,j)=>{
        if(e.c>0&&parent[e.v]==null){parent[e.v]=[queue[i],j];queue.push(e.v);}
      });
      if(parent[t]==null)return total;
      let cap=Infinity;
      for(let v=t;v!==s;){const [u,i]=parent[v];cap=Math.min(cap,g[u][i].c);v=u;}
      for(let v=t;v!==s;){const [u,i]=parent[v],e=g[u][i];e.c-=cap;g[v][e.r].c+=cap;v=u;}
      total+=cap;
    }
  }
  const interval=(m,z)=>((z&&m.isBest)||m.evalBeforeCp<=m.evalAfterCp)?null:[m.evalAfterCp,m.evalBeforeCp];
  function covers(a,b){
    const p=a.length,q=b.length,n=p+q,s=n,t=n+1;
    const edges=[];
    for(let i=0;i<p;i++)edges.push([s,i,q]);
    for(let j=0;j<q;j++)edges.push([p+j,t,p]);
    for(let i=0;i<p;i++)for(let j=0;j<q;j++)if(!b[j]||(a[i]&&a[i][0]<=b[j][0]&&a[i][1]>=b[j][1]))edges.push([i,p+j,p*q]);
    return flow(n+2,s,t,edges)===p*q;
  }
  const E=c=>1/(1+Math.exp(-Math.min(40,Math.max(-40,0.005*c))));
  const frozen=a=>a?Math.max(0,E(a[1])-E(a[0])):0;
  function stochasticOrder(a,b){
    let i=0,j=0,x=b.length,y=a.length;
    while(i<a.length&&j<b.length){
      if(a[i]<b[j])return false;
      const z=Math.min(x,y);x-=z;y-=z;
      if(x===0){i++;x=b.length;} if(y===0){j++;y=a.length;}
    }
    return i===a.length&&j===b.length;
  }
  function absBound(y,orders){
    const n=y.length,s=n,t=n+1,points=[...new Set(y)].sort((a,b)=>a-b);
    let sum=0;
    for(let k=1;k<points.length;k++){
      const mid=(points[k]+points[k-1])/2;
      const edges=orders.map(([i,j])=>[i,j,n+1]);
      for(let i=0;i<n;i++)edges.push(y[i]>mid?[s,i,1]:[i,t,1]);
      sum+=(points[k]-points[k-1])*flow(n+2,s,t,edges);
    }
    return sum/(n||1);
  }
  function measure(games,{bestZero=false,excludeMateSides=false,frozenCurve=false}={}){
    const sides=games.flatMap(g=>g.sides).filter(s=>!excludeMateSides||!s.mate),rows=sides.map(s=>s.moves.map(m=>interval(m,bestZero)));
    const strengths=frozenCurve?rows.map(row=>row.map(frozen).sort((a,b)=>a-b)):null;
    const order=[],contradictions=[];
    for(let i=0;i<rows.length;i++)for(let j=0;j<rows.length;j++){
      if(i===j||!(frozenCurve?stochasticOrder(strengths[i],strengths[j]):covers(rows[i],rows[j])))continue;
      order.push([i,j]);const d=sides[i].y-sides[j].y;
      if(d>0.1)contradictions.push(d);
    }
    return {games:games.length,sides:sides.length,orders:order.length,contradictionsOver0_1:contradictions.length,maxReversal:Math.max(0,...contradictions),necessaryMAE:sides.length?absBound(sides.map(s=>s.y),order):null};
  }
  check(covers([[0,4],null],[null,[1,2]])&&!covers([[1,2],null],[null,[0,4]]),'containment');
  check(covers([[0,4],null],[null,null,[1,2]])&&!covers([[0,4],null,null],[null,[1,2]]),'unequal weights');
  check(absBound([88,77],[[0,1]])===5.5&&absBound([88,77],[[1,0]])===0&&absBound([2,7,1],[[1,0],[0,2]])===2,'absolute bound');
  const cal=join(calGames,calMoves),mate=join(mateGames,mateMoves),tr=cal.filter(g=>groupHash(g.id)>=3),te=cal.filter(g=>groupHash(g.id)<3);
  check(tr.length===20&&te.length===14&&mate.length===30,'unexpected cohort sizes');
  const ids=new Set(cal.map(x=>x.id)),players=new Set(cal.flatMap(g=>g.names)),trainNames=new Set(tr.flatMap(g=>g.names));
  check(ids.size===cal.length&&new Set(mate.map(x=>x.id)).size===mate.length&&!te.some(g=>g.names.some(n=>trainNames.has(n)))&&!mate.some(g=>ids.has(g.id)||g.names.some(n=>players.has(n))),'cohort overlap');
  return Object.fromEntries([['calibrationTrain',tr],['miniaturesHoldout',te],['matedTransfer',mate]].map(([k,cohort])=>[k,{primary:measure(cohort),bestZero:measure(cohort,{bestZero:true}),onlyNoMateSides:measure(cohort,{excludeMateSides:true}),frozenCurve:measure(cohort,{frozenCurve:true}),frozenCurveOnlyNoMateSides:measure(cohort,{frozenCurve:true,excludeMateSides:true})}]));
}

const directory = process.argv[2];
if (!directory) throw new Error("Usage: node verify-dominance.mjs INPUT_DIR");
console.log(JSON.stringify(dominanceReplay(pins.map(pin => load(directory, pin))), null, 2));
