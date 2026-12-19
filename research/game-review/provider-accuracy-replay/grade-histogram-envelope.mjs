// Offline grade-histogram sensitivity. No scoring changes, fitting, or reference calls.
import { readFileSync } from "node:fs";

function scoreIntervalTools(){
  const ORD={best:[0,0],excellent:[0,.02],good:[.02,.05],inaccuracy:[.05,.10],mistake:[.10,.20],blunder:[.20,1]};
  const name=s=>String(s).trim().toLowerCase();
  const assert=(x,m)=>{if(!x)throw new Error(m);};
  const near=(a,b)=>Math.abs(a-b)<1e-10;
  const average=(rows,use,transform)=>rows.reduce((s,x)=>s+x.n*transform(x[use]),0)/rows.reduce((s,x)=>s+x.n,0);
  const grade=d=>Math.max(.1,100*Math.exp(-8*d));
  const models={
    frozen_exp_power_half:(rows,use)=>average(rows,use,x=>Math.sqrt(grade(x)))**2,
    same_exp_arithmetic:(rows,use)=>average(rows,use,grade),
    generic_loss_rms_proxy:(rows,use)=>100*(1-Math.sqrt(average(rows,use,x=>x*x))),
    generic_linear_retention:(rows,use)=>100*(1-average(rows,use,x=>x)),
  };
  const rowsSum=rows=>rows.reduce((n,g)=>n+g.n,0);
  function groups(spec){
    assert(spec.counts&&typeof spec.counts==="object"&&!Array.isArray(spec.counts),"counts object required");
    const seen=new Set,rows=[],fMap=Object.create(null);
    for(const [raw,n] of Object.entries(spec.knownForcedWithin??{})){
      const band=name(raw);
      assert(band&&!Object.hasOwn(fMap,band),"duplicate or missing proven forced partition");
      fMap[band]=n;
    }
    for(const [raw,n] of Object.entries(spec.counts)){
      const band=name(raw);
      assert(band&&!seen.has(band)&&Number.isSafeInteger(n)&&n>=0,"invalid, negative, or duplicated bin");
      seen.add(band);
      const [lo,hi]=Object.hasOwn(ORD,band)?ORD[band]:[0,1];
      const explicit=band==="book"?"book":band==="forced"?"forced":band==="residual"?"residual":"regular";
      const nested=fMap[band]??0;
      assert(Number.isSafeInteger(nested)&&nested>=0&&nested<=n&&(!nested||explicit==="regular"),"invalid forced intersection");
      if(n-nested>0)rows.push({band,tag:explicit,n:n-nested,lo,hi});
      if(nested>0)rows.push({band,tag:"forced",n:nested,lo,hi});
    }
    assert(Object.keys(fMap).every(k=>seen.has(k)),"forced intersection has no parent band");
    assert(rowsSum(rows)>0&&Number.isSafeInteger(rowsSum(rows)),"empty/oversize count");
    if(spec.totalAsked!=null)assert(spec.totalAsked===rowsSum(rows),"histogram total mismatch; add separate missing/unknown bin only with independent count");
    return rows;
  }
  function matchedLossBounds(r,map){
    assert(r.matchingVerified===true&&r.sameLossAsGradeVerified===true,"match of same-mode engine inputs and common loss transform not verified");
    assert(typeof map==="function","missing independently justified loss transform");
    const b=r.bestCp,p=r.playedCp,qb=r.bestRadiusCp,qp=r.playedRadiusCp;
    assert([b,p,qb,qp].every(Number.isFinite)&&qb>=0&&qp>=0,"invalid CP box");
    const a=map(b-qb),c=map(b+qb),u=map(p-qp),v=map(p+qp);
    const endpointPairs=[[b-qb,a],[b+qb,c],[p-qp,u],[p+qp,v]].sort((e,g)=>e[0]-g[0]);
    assert(endpointPairs.every(([,x],i)=>Number.isFinite(x)&&x>=0&&x<=1&&(!i||endpointPairs[i-1][1]<=x)),
      "nonmonotone or invalid transform on boxes");
    return [Math.max(0,a-v),Math.max(0,c-u)];
  }
  function intervals(spec){
    const base=groups(spec), refined=base.map(x=>({...x}));
    const anchors=spec.matchedLossIntervals??[];
    assert(Array.isArray(anchors),"invalid matched bounds");
    const used=new Set;
    for(const a of anchors){
      const {id,lo,hi}=a;
      assert(a.matchingVerified===true&&a.sameLossAsGradeVerified===true,"unmatched loss: cannot tighten from display alone");
      assert(typeof id==="string"&&id.length>0&&!used.has(id),"duplicate/missing anchor id");used.add(id);
      assert([lo,hi].every(Number.isFinite)&&0<=lo&&lo<=hi&&hi<=1,"invalid matched loss bounds");
      const pool=refined.filter(x=>x.n>0&&!x.isAnchor&&x.band===name(a.band)&&(a.tag==null||x.tag===a.tag));
      assert(pool.length===1,"anchor membership missing or ambiguous");
      const g=pool[0];const narrowed={...g,n:1,lo:Math.max(g.lo,lo),hi:Math.min(g.hi,hi),isAnchor:true};
      assert(narrowed.lo<=narrowed.hi,"matched interval and ordinary band contradict");
      g.n--;refined.push(narrowed);
    }
    const y=spec.displayAccuracy??null,v=spec.displayHalfWidth??.05;
    assert(y==null||Number.isFinite(y)&&0<=y&&y<=100,"invalid displayed accuracy");assert(Number.isFinite(v)&&v>=0&&v<=100,"invalid display rounding");
    const obs=y==null?null:{lo:Math.max(0,y-v),hi:Math.min(100,y+v)};
    const withoutResidual=[["include_book_and_forced",false,false],["exclude_book",true,false],["exclude_explicitly_known_forced",false,true],["exclude_book_and_explicitly_known_forced",true,true]];
    const cases=withoutResidual.flatMap(([label,book,forced])=>[[label,book,forced,false],[label+"_exclude_residual",book,forced,true]]);
    function casesFor(rows){
      return Object.fromEntries(cases.map(([label,book,forced,residual])=>{
        const pool=rows.filter(x=>x.n>0&&!(book&&x.tag==="book")&&!(forced&&x.tag==="forced")&&!(residual&&x.tag==="residual"));
        if(!pool.length)return [label,{n:0,models:null}];
        const r={n:rowsSum(pool),models:Object.fromEntries(Object.entries(models).map(([key,f])=>{
          const lo=f(pool,"hi"),hi=f(pool,"lo");
          assert(lo<=hi+1e-10,"model isn't monotone in the declared boxes");
          const gap=obs==null?null:Math.max(0,obs.lo-hi,lo-obs.hi);
          return [key,{lo,hi,display:{gap,compatible:gap==null?null:gap<=1e-10}}];
        }))};return [label,r];
      }));
    }
    return {histogramN:rowsSum(base),displayInterval:obs,countsAlone:casesFor(base),matchedCount:anchors.length,
      matchedCase:anchors.length?casesFor(refined):null,condition:"Score and ordinary grade share a loss input; unweighted pooled included moves; no unmarked forced removal; closed interval envelopes."};
  }
  function tests(){
    const t=intervals({counts:{Best:1,Blunder:1,Book:1,Forced:1},totalAsked:4,displayAccuracy:50});
    assert(t.countsAlone.include_book_and_forced.n===4&&t.countsAlone.exclude_book.n===3,"case counts");
    const b=t.countsAlone.exclude_book_and_explicitly_known_forced.models;
    assert(near(b.generic_linear_retention.lo,50)&&near(b.generic_linear_retention.hi,90),"linear bounds");
    assert(near(b.generic_loss_rms_proxy.lo,100*(1-Math.sqrt(.5)))&&near(b.generic_loss_rms_proxy.hi,100*(1-.2/Math.sqrt(2))),"RMS bounds");
    assert(near(b.frozen_exp_power_half.lo,(10+Math.sqrt(.1))**2/4),"move floor counted once");
    assert(intervals({counts:{Mistake:3}}).countsAlone.exclude_explicitly_known_forced.n===3,"unmarked forced cannot be dropped");
    const known=intervals({counts:{Mistake:3},knownForcedWithin:{Mistake:1}});
    assert(known.countsAlone.exclude_explicitly_known_forced.n===2&&known.countsAlone.include_book_and_forced.n===3,"proven intersections counted once");
    const a=intervals({counts:{Mistake:1},matchedLossIntervals:[{id:"synthetic",band:"mistake",lo:.14,hi:.16,matchingVerified:true,sameLossAsGradeVerified:true}]});
    assert(a.matchedCase.include_book_and_forced.models.generic_linear_retention.lo===84,"tightened cost high");
    let rejected=false;try{intervals({counts:{Mistake:1},matchedLossIntervals:[{id:"synthetic",band:"mistake",lo:.14,hi:.16}]});}catch{rejected=true;}
    assert(rejected,"unverified displayed pair should not tighten");
    const f=matchedLossBounds({matchingVerified:true,sameLossAsGradeVerified:true,bestCp:20,playedCp:-80,bestRadiusCp:.5,playedRadiusCp:.5},x=>(x+100)/200);
    assert(near(f[0],.495)&&near(f[1],.505),"rounded same-root loss bounds");
    const residual=intervals({counts:{Best:1,Residual:2},totalAsked:3});
    assert(residual.countsAlone.include_book_and_forced.n===3&&residual.countsAlone.include_book_and_forced_exclude_residual.n===1,"residual accounting");
    let totalRejected=false;try{intervals({counts:{Best:3},totalAsked:4});}catch{totalRejected=true;}
    assert(totalRejected,"incomplete count cannot be silently used as expected total");
    return "10 synthetic checks passed (counts, partition, bounds, rounding and tightening guards)";
  }
  return {ORD,intervals,matchedLossBounds,tests};
}

const engine = scoreIntervalTools();
const arg = process.argv[2];
if (arg === "--self-test") {
  console.log(engine.tests());
} else if (arg === "--example") {
  const synthetic={counts:{Best:5,Excellent:2,Good:2,Inaccuracy:3,Mistake:4,Blunder:3,Miss:1,Book:4,Forced:2,Residual:1},totalAsked:27,displayAccuracy:70};
  console.log(JSON.stringify(engine.intervals(synthetic),null,2));
} else if (arg) {
  console.log(JSON.stringify(engine.intervals(JSON.parse(readFileSync(arg,"utf8"))),null,2));
} else {
  throw new Error("Usage: node grade-histogram-envelope.mjs --self-test | --example | INPUT.json");
}
