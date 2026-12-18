#!/usr/bin/env python3
"""Research-only calibration probe: can raw SF expected points predict human
final outcomes on this bounded sample at the actual played positions?

This is not an opportunity to infer the counterfactual outcome of unplayed
alternatives. Repeated observations from a game are clustered; game-total
weight is one, temporal splits and selected players are disjoint. Labels are
the recorded final results, not used by the separate rating-label estimator.
"""
import os
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
import sys
import math
import json
from pathlib import Path
from collections import Counter,defaultdict
import numpy as np
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import Ridge

def num(x):return round(float(x),5) if np.isfinite(x) else None

def rows_from(games,labels):
    rows=[]
    for g in games:
        label=labels[g["key"]]
        white={"1-0":1.,"0-1":0.,"1/2-1/2":.5}[label]
        cohort=[]
        for r in g["receipts"]:
            if not r["accuracyEligible"] or r["bestExpectedScore"] is None:continue
            p=r["bestExpectedScore"]-r["expectedScoreLoss"]
            if p < -1e-9 or p>1+1e-9:raise ValueError("invalid played expected score")
            p=max(0.,min(1.,p))
            i=0 if r["side"]=="white" else 1
            cohort.append({"key":g["key"],"split":g["split"],"pool":g["pool"],"side":r["side"],"p":p,
                "y":white if i==0 else 1-white,"rating":g["ratings"][i],"ratingDiff":g["ratings"][i]-g["ratings"][1-i],
                "ply":r["ply"]})
        for row in cohort:
            row["weight"]=1/len(cohort)
        rows.extend(cohort)
    return rows

def arrays(rows):
    return np.array([r["p"] for r in rows]),np.array([r["y"] for r in rows]),np.array([r["weight"] for r in rows])

def features(rows):
    p,_,_=arrays(rows)
    return np.column_stack([p,np.clip(np.log(np.clip(p,.001,.999)/(1-np.clip(p,.001,.999)))/6,-1.2,1.2),
        np.array([r["ratingDiff"]/400 for r in rows]),np.array([math.log1p(r["ply"])/5 for r in rows])])

def score(rows,pred):
    _,y,w=arrays(rows)
    if not len(rows):return {"n":0}
    return {"n":len(rows),"games":len(set(r["key"] for r in rows)),
        "weightedSquaredError":num(np.average((pred-y)**2,weights=w)),
        "weightedMeanAbsoluteError":num(np.average(np.abs(pred-y),weights=w)),
        "weightedPredicted":num(np.average(pred,weights=w)),
        "weightedObserved":num(np.average(y,weights=w))}

def calibration(rows,pred):
    _,y,w=arrays(rows);bins=[]
    for i in range(10):
        lo=i/10; hi=(i+1)/10
        mask=(pred>=lo)&((pred<hi) if i<9 else (pred<=hi))
        if not np.any(mask):continue
        item={"range":[lo,hi],"n":int(mask.sum()),"weightedPredicted":num(np.average(pred[mask],weights=w[mask])),
            "weightedObserved":num(np.average(y[mask],weights=w[mask])),"weight":num(w[mask].sum())}
        bins.append(item)
    return bins

def cluster_mse_improvement(rows,raw,selected):
    _,y,w=arrays(rows)
    groups=defaultdict(float)
    for r,d,weight in zip(rows,(raw-y)**2-(selected-y)**2,w):
        groups[r["key"]]+=float(d)*float(weight)
    values=np.array([groups[k] for k in sorted(groups)],dtype=float)
    if not len(values):return None
    rng=np.random.default_rng(20261218)
    samples=values[rng.integers(len(values),size=(1000,len(values)))].mean(axis=1)
    return [num(np.quantile(samples,.025)),num(np.quantile(samples,.975))]

def fit_pool(rows,pool):
    train=[r for r in rows if r["pool"]==pool and r["split"]=="train"]
    val=[r for r in rows if r["pool"]==pool and r["split"]=="validation"]
    test=[r for r in rows if r["pool"]==pool and r["split"]=="test"]
    tp,ty,tw=arrays(train)
    iso=IsotonicRegression(y_min=0,y_max=1,out_of_bounds="clip").fit(tp,ty,sample_weight=tw)
    ridge=Ridge(alpha=1.).fit(features(train),ty,sample_weight=tw)
    candidates={
      "constant-half":lambda x:np.full(len(x),.5),
      "stockfish-selfplay":lambda x:arrays(x)[0],
      "isotonic-calibration":lambda x:iso.predict(arrays(x)[0]),
      "ridge-context":lambda x:np.clip(ridge.predict(features(x)),0,1)
    }
    val_metrics={k:score(val,fn(val)) for k,fn in candidates.items()}
    chosen=min(candidates,key=lambda k:val_metrics[k]["weightedSquaredError"])
    test_metrics={k:score(test,fn(test)) for k,fn in candidates.items()}
    subgroups={}
    p_raw=candidates["stockfish-selfplay"](test);p_model=candidates[chosen](test)
    for name,ix in {
      "rating<1200":[i for i,r in enumerate(test) if r["rating"]<1200],
      "rating1200–1599":[i for i,r in enumerate(test) if 1200<=r["rating"]<1600],
      "rating1600–1999":[i for i,r in enumerate(test) if 1600<=r["rating"]<2000],
      "rating>=2000":[i for i,r in enumerate(test) if r["rating"]>=2000],
      "earlyPlies":[i for i,r in enumerate(test) if r["ply"]<=20],
      "middlePlies":[i for i,r in enumerate(test) if 20<r["ply"]<=60],
      "laterPlies":[i for i,r in enumerate(test) if r["ply"]>60],
    }.items():
        sub=[test[i] for i in ix]
        subgroups[name]={"stockfish":score(sub,p_raw[ix]),"selected":score(sub,p_model[ix])}
    return {"pool":pool,"training":len(train),"validation":len(val),"heldOut":len(test),
      "validationCandidates":val_metrics,"selected":chosen,"heldOutMetrics":test_metrics,
      "stockfishCalibrationBins":calibration(test,p_raw),"selectedCalibrationBins":calibration(test,p_model),
      "sampledGameClusterBootstrapSquaredErrorImprovement95":cluster_mse_improvement(test,p_raw,p_model),
      "heldOutSubgroups":subgroups}

def main():
    root=Path(sys.argv[1])
    m=json.loads((root/"selection.json").read_text())
    labels=json.loads((root/"outcome-labels.json").read_text())
    games=[json.loads(x) for x in (root/"primary.jsonl").read_text().splitlines() if x.strip()]
    if len(games)!=len(m["selection"]) or {g["key"] for g in games}!=set(labels["results"]) or labels["selectionHash"]!=m["selectionHash"]:
        raise ValueError("Complete matching selection and outcome label receipts required")
    if any(g["selectionHash"]!=m["selectionHash"] or g["scoringSourceSha"]!=m["scoringSourceSha"] for g in games):
        raise ValueError("Scoring source mismatch")
    rows=rows_from(games,labels["results"])
    out={"selectionHash":m["selectionHash"],"metric":m["metric"],
      "interpretation":"Observed human final score from actual played positions, not unplayed counterfactuals. WDL is a self-play reference. Game-level weights and distinct temporal pools; no product human odds claim.",
      "observations":len(rows),"pools":[fit_pool(rows,p) for p in m.get("pools",["blitz","rapid"])]}
    (root/"outcome-evaluation.json").write_text(json.dumps(out,indent=2,ensure_ascii=False,allow_nan=False)+"\n")
    print(json.dumps({"n":len(rows),"pools":[{k:v for k,v in p.items() if k in ("pool","selected","heldOutMetrics")} for p in out["pools"]]},indent=2))
if __name__=="__main__":main()
