// Standalone synthetic model discrimination. No reads, network, chess engines, or fitting.
// Run with Node.js. The emitted ranges are mathematical predictions, not provider observations.
function design(){
  const EPS=1e-10, ROUND=.05;
  const assert=(c,m)=>{if(!c)throw new Error(m)};
  const clamp=(x,l=0,h=1)=>Math.max(l,Math.min(h,x));
  const sum=xs=>xs.reduce((s,x)=>s+x,0);
  const mean=(xs,ws=xs.map(()=>1))=>sum(xs.map((x,i)=>x*ws[i]))/sum(ws);
  const power=(xs,p,ws)=>p===0?Math.exp(mean(xs.map(Math.log),ws)):mean(xs.map(x=>x**p),ws)**(1/p);
  const move=(d,opts={})=>({d,u:d===0?0:.002,phase:"mid",forced:false,book:false,vol:1,...opts});
  const moves=(xs,opts)=>xs.map(d=>move(d,opts));
  const zero=n=>Array(n).fill(0);
  const base=moves([0,.02,.09,.12,.16,.31,.05,0,.03,.18,0,0]);
  const smallPhase=[.30,.28,.26,.24,...zero(16)];
  const tail=moves([...zero(2),.25,.25,.25,...zero(7)]);
  const probes=[
    {id:"concentrated_vs_repeated_loss",A:moves([.40,...zero(19)]),B:moves([.10,.10,.10,.10,...zero(16)]),difficulty:1},
    {id:"floor_below_floor",A:moves([.45,...zero(11)]),B:moves([.80,...zero(11)]),difficulty:1},
    {id:"forced_padding",A:base,B:[...base,...moves(zero(12),{forced:true})],difficulty:2},
    {id:"book_padding",A:base,B:[...moves(zero(12),{book:true,phase:"opening"}),...base],difficulty:2},
    {id:"same_losses_phase_reassignment",A:smallPhase.map((d,i)=>move(d,{phase:i<4?"end":"mid"})),B:smallPhase.map((d,i)=>move(d,{phase:i>=16?"end":"mid"})),difficulty:3},
    {id:"nonforced_end_padding",A:[...base,move(0,{phase:"end"})],B:[...base,...moves(zero(11),{phase:"end"})],difficulty:2},
    {id:"ordered_tactical_run",A:tail,B:moves([0,.25,0,0,.25,0,0,.25,0,0,0,0]),difficulty:2},
    {id:"volatility_reassignment",A:[move(.29,{vol:6}),move(0),...base],B:[move(.29),move(0,{vol:6}),...base],difficulty:3},
    {id:"whole_game_duplication_control",A:base,B:[...base,...base],difficulty:3,control:true},
  ];
  const agg=[
    {id:"power_p_half"},
    {id:"arithmetic",p:1},
    {id:"harmonic",p:-1},
    {id:"power_floor_5",floor:5},
    {id:"exclude_forced",forced:true},
    {id:"exclude_book",book:true},
    {id:"exclude_forced_and_book",forced:true,book:true},
    {id:"exclude_end_phase",end:true},
    {id:"equal_weight_nonempty_phases",phase:true},
    {id:"volatility_harmonic_blend_shape",blend:true},
    {id:"adjacent_loss_run_penalty",repeat:true},
    {id:"loss_rms_shape",rms:true},
  ];
  function score(cfg,history,shift){
    const h=history.filter(q=>!(cfg.forced&&q.forced)&&!(cfg.book&&q.book)&&!(cfg.end&&q.phase==="end"));
    if(!h.length)return null;
    const d=h.map(m=>clamp(m.d+shift*m.u));
    const g=d.map(x=>Math.max(cfg.floor??.1,100*Math.exp(-8*x)));
    let weights=h.map(()=>1);
    if(cfg.phase)weights=h.map(m=>1/h.filter(q=>q.phase===m.phase).length);
    if(cfg.repeat){
      if(h.some(q=>q.d-q.u<.15&&q.d+q.u>=.15))return null;
      weights=h.map((m,i)=>i>0&&m.d>=.15&&h[i-1].d>=.15?2:1);
    }
    if(cfg.blend)return .5*mean(g,h.map(m=>m.vol))+.5*power(g,-1);
    if(cfg.rms)return 100*(1-Math.sqrt(mean(d.map(x=>x*x))));
    return power(g,cfg.p??.5,weights);
  }
  function band(cfg,history){
    const lo=score(cfg,history,+1),hi=score(cfg,history,-1),mid=score(cfg,history,0);
    if([lo,hi,mid].some(x=>x==null))return null;
    assert(lo<=mid+EPS&&mid<=hi+EPS,"non-monotone synthetic case");
    return {lo,hi,mid};
  }
  const disjoint=(x,y)=>!!x&&!!y&&(x.hi+EPS<y.lo||y.hi+EPS<x.lo);
  const gap=(x,y)=>Math.max(y.lo-x.hi,x.lo-y.hi);
  const pairs=agg.flatMap((a,i)=>agg.slice(i+1).map(b=>[a.id,b.id]));
  const contrasts=probes.map(q=>{
    const signatures=Object.fromEntries(agg.map(m=>{
      const a=band(m,q.A),b=band(m,q.B);
      return [m.id,!a||!b?null:{center:a.mid-b.mid,lo:a.lo-b.hi-2*ROUND,hi:a.hi-b.lo+2*ROUND}];
    }));
    const robust=pairs.filter(([a,b])=>disjoint(signatures[a],signatures[b]));
    return {id:q.id,difficulty:q.difficulty,control:!!q.control,countA:q.A.length,countB:q.B.length,signatures,robust};
  });
  const key=(a,b)=>[a,b].join("/");
  function priority(margin){
    const identified=new Set(),selected=[];
    function choose(){
      const candidates=contrasts.filter(x=>!x.control&&!selected.some(z=>z.id===x.id)).map(x=>{
        const added=x.robust.filter(([a,b])=>!identified.has(key(a,b))&&gap(x.signatures[a],x.signatures[b])>=margin);
        return {x,added,least:added.length?Math.min(...added.map(([a,b])=>gap(x.signatures[a],x.signatures[b]))):0};
      }).filter(a=>a.added.length>0);
      return candidates.sort((a,b)=>(b.added.length/b.x.difficulty)-(a.added.length/a.x.difficulty)||b.least-a.least||(a.x.id<b.x.id?-1:1))[0];
    }
    for(let c=choose();c;c=choose()){
      for(const [a,b] of c.added)identified.add(key(a,b));
      selected.push({id:c.x.id,newModelPairs:c.added.length,newPairsPerDifficulty:c.added.length/c.x.difficulty,minNewGap:c.least,totalCovered:identified.size});
    }
    return {margin,selected,distinguishedPairs:identified.size,unresolvedPairs:pairs.filter(([a,b])=>!identified.has(key(a,b)))};
  }

  const F=x=>1/(1+Math.exp(-.005*x));
  const rawDrop=(x,y)=>clamp((x-y)/1000);
  const saturate=[{id:"central",best:120,played:-120,wdl:[.65,.35]},{id:"positive_tail",best:680,played:440,wdl:[1,1]}];
  const names=["Excellent","Good","Inaccuracy","Mistake","Blunder"];
  const label=d=>d===0?"Best":names[[.02,.05,.10,.20].filter(x=>d>=x).length];
  const rangeLabels=(lo,hi)=>[label(lo),label(hi)];
  const saturation=saturate.map(({id,best,played,wdl})=>{
    const l=(f,x,y)=>clamp(f(x)-f(y));
    const result=(d,lo,hi)=>({loss:d,lo,hi,ordinaryBands:rangeLabels(lo,hi)});
    return {id,cpGap:best-played,
      centered:result(l(F,best,played),l(F,best-1,played+1),l(F,best+1,played-1)),
      plainCappedCentipawn:result(rawDrop(best,played),rawDrop(best-1,played+1),rawDrop(best+1,played-1)),
      collapsedWdl:result(clamp(wdl[0]-wdl[1]),clamp(clamp(wdl[0]-.001)-clamp(wdl[1]+.001)),clamp(clamp(wdl[0]+.001)-clamp(wdl[1]-.001)))};
  });
  const phase=[95,70,55],weights=[5,10,5];
  function stableMean(xs,p,ws){
    const logs=xs.map(Math.log),c=mean(logs,ws);
    return p===0?Math.exp(c):Math.exp(c+Math.log1p(mean(logs.map(x=>Math.expm1(p*(x-c))),ws))/p);
  }
  function phasedBand(p){
    return {p,center:stableMean(phase,p,weights),lo:stableMean(phase.map(a=>a-ROUND),p,weights)-ROUND,hi:stableMean(phase.map(a=>a+ROUND),p,weights)+ROUND};
  }
  const composition=[-1,.5,1].map(phasedBand);
  function firstTrue(test,a,z){
    if(test(a))return a;
    if(!test(z))return null;
    for(let i=0;i<60;i++){const m=(a+z)/2;if(test(m))z=m;else a=m;}
    return z;
  }
  const phaseObservation=71.8,pLimits=[-3,3];
  const low=firstTrue(p=>phasedBand(p).hi>=phaseObservation,...pLimits),
    high=firstTrue(p=>phasedBand(p).lo>phaseObservation,...pLimits)??pLimits[1];
  const exponentCompatibility=low!==null&&low<=high?[low,high]:null;
  assert(exponentCompatibility&&low<.5&&high>.5&&low>0&&high<1,"phase exponent bounds");
  assert(contrasts.at(-1).robust.length===0,"global duplication control failed");
  const keyContr=contrasts[0].signatures;
  assert(keyContr.power_p_half.center>0&&keyContr.loss_rms_shape.center<0,"concentration rank reversal");
  assert(contrasts.find(q=>q.id==="forced_padding").signatures.exclude_forced.center===0,"forced null");
  assert(Math.abs(contrasts.find(q=>q.id==="ordered_tactical_run").signatures.power_p_half.center)<1e-8,"order invariance");
  assert(disjoint(composition[0],composition[1])&&disjoint(composition[1],composition[2]),"phase composition overlap");
  return {displayHalfUnit:ROUND,candidates:agg.map(m=>m.id),contrasts,nominal:priority(0),buffered:priority(.5),totalPairs:pairs.length,saturation,composition,phaseExponentExample:{observedOverall:phaseObservation,pSearchDomain:pLimits,compatibleP:exponentCompatibility}};
}

console.log(JSON.stringify(design(),null,2));
