#!/usr/bin/env python3
"""Exploratory OpenChess calibration on the existing published broad receipt.
No estimate of an unplayed line, external accuracy, or single-game Elo.
Usage: python scripts/research-rating-curve.py research/game-review/evidence/broad
Requires NumPy and SciPy; no network I/O or file writes.
"""
import gzip
import hashlib
import json
import sys
from pathlib import Path
import numpy as np
from scipy.optimize import minimize
from scipy.special import expit, logit

FILES = {
    "primary.jsonl.gz":"e39de10b4dbb1b9947da5216eb81eb507fc99e99f19767b62eb3fdaa7faa57a2",
    "outcome-labels.json":"7254d7040cae04a79443dac39c9928e63f86887482842ae102f5e719cf95607c",
    "selection.json":"4f4b537ad37f74ab0c67250a97bf09f6c996bea8f3b3efa31d948b7c0fd04362",
}
REGULARIZATION = (.001, .01, .05)
SPLITS = ("train", "validation", "test")
POOLS = ("bullet", "blitz", "rapid")
SEED = 20261219

def load(root):
    for name, digest in FILES.items():
        if hashlib.sha256((root/name).read_bytes()).hexdigest() != digest:
            raise ValueError("Unexpected frozen receipt: " + name)
    with gzip.open(root/"primary.jsonl.gz", "rt") as f:
        games = [json.loads(line) for line in f]
    labels = json.loads((root/"outcome-labels.json").read_text())
    manifest = json.loads((root/"selection.json").read_text())
    selected = {g["key"]:g for g in manifest["selection"]}
    if len(games) != len(selected) or len(games) != len({g["key"] for g in games}) or set(selected) != set(labels["results"]):
        raise ValueError("Incomplete game join")
    if labels["selectionHash"] != manifest["selectionHash"]:
        raise ValueError("Selection/label hash mismatch")
    observations = []
    for g in games:
        origin = selected[g["key"]]
        if (g["selectionHash"] != manifest["selectionHash"] or g["scoringSourceSha"] != manifest["scoringSourceSha"]
                or g["split"] != origin["split"]):
            raise ValueError("Selection or engine source mismatch")
        source = origin["source"]
        window = (source["path"], source["group"])
        outcome = {"1-0":1., "0-1":0., "1/2-1/2":.5}[labels["results"][g["key"]]]
        cohort = []
        for r in g["receipts"]:
            if not r["accuracyEligible"] or r["bestExpectedScore"] is None:
                continue
            if r["side"] not in ("white", "black") or r["legalMoveCount"] < 2:
                raise ValueError("Invalid eligible receipt")
            p = r["bestExpectedScore"] - r["expectedScoreLoss"]
            if not -1e-9 <= p <= 1+1e-9: raise ValueError("Invalid expected points")
            side = 0 if r["side"] == "white" else 1
            cohort.append((g["pool"],g["split"],g["key"],window,float(np.clip(p,0,1)),
                           outcome if side == 0 else 1-outcome,g["ratings"][side],g["ratings"][1-side],int(r["ply"]),side))
        observations.extend(r+(1/len(cohort),) for r in cohort)
    return observations

def arrays(rows,conditioned):
    p = np.array([v[4] for v in rows])
    y = np.array([v[5] for v in rows])
    w = np.array([v[10] for v in rows])
    gap = np.clip(np.array([(v[6]-v[7])/400 for v in rows]),-1,1)
    avg = np.clip(np.array([((v[6]+v[7])/2-1600)/1000 for v in rows]),-1,1)
    phase = np.clip(np.array([(v[8]-40)/50 for v in rows]),-1,1)
    color = np.array([1-2*v[9] for v in rows])
    z = logit(np.clip(p,.005,.995))/5
    features = [z,z*phase,gap,color]
    if conditioned: features.append(z*avg)
    return p,y,w,np.column_stack(features)

def fit(rows,conditioned,alpha):
    _,y,w,x=arrays(rows,conditioned)
    w=w/w.sum()
    def objective(beta):
        eta=x@beta
        return (np.dot(w,np.logaddexp(0,eta)-eta*y)+alpha*np.dot(beta,beta)/2,
                x.T@(w*(expit(eta)-y))+alpha*beta)
    # Nonnegative derivative over all phase and rating combinations.
    lim=np.array([[1,s,0,0,r] for s in (-1,1) for r in (-1,1)],float)
    if not conditioned: lim=lim[:,:4]
    out=minimize(objective,np.array([1.,0.,0.,0.]+([0.] if conditioned else [])),jac=True,method="SLSQP",
                 constraints={"type":"ineq","fun":lambda b:lim@b,"jac":lambda b:lim},
                 options={"maxiter":120,"ftol":1e-10})
    if not out.success or min(lim@out.x)<-1e-7: raise RuntimeError(out.message)
    return out.x

def stats(rows,pred):
    _,y,w,_=arrays(rows,False)
    bins=[]
    for i in range(10):
        m=((pred>=i/10)&((pred<(i+1)/10) if i<9 else (pred<=(i+1)/10)))
        if m.any():
            bins.append({"bin":i,"games":len({r[2] for r,yes in zip(rows,m) if yes}),
                         "weight":round(float(w[m].sum()),6),
                         "predicted":round(float(np.average(pred[m],weights=w[m])),6),
                         "observed":round(float(np.average(y[m],weights=w[m])),6)})
    return {"mse":round(float(np.average((pred-y)**2,weights=w)),6),
            "mae":round(float(np.average(abs(pred-y),weights=w)),6),
            "games":len({v[2] for v in rows}),"positions":len(rows),"calibration":bins}

def boot(rows,ref,pred,cluster_index):
    _,y,w,_=arrays(rows,False)
    labels=sorted({r[cluster_index] for r in rows})
    idx={k:i for i,k in enumerate(labels)}
    group=np.array([idx[r[cluster_index]] for r in rows])
    delta=np.bincount(group,weights=w*((ref-y)**2-(pred-y)**2))
    weight=np.bincount(group,weights=w)
    rng=np.random.default_rng(SEED)
    picks=rng.integers(len(labels),size=(2000,len(labels)))
    return {"clusters":len(labels),"ci":np.quantile(delta[picks].sum(axis=1)/weight[picks].sum(axis=1),[.025,.975]).round(6).tolist()}

def compare(rows,pool):
    train,val,test=([r for r in rows if r[0]==pool and r[1]==s] for s in SPLITS)
    p,y,w,_=arrays(test,False)
    raw=stats(test,p)
    base=stats(test,np.full(len(test),.5))
    out={"pool":pool,"baseline":base,"stockfish":raw}
    predictions={}
    for model,conditional in (("common",False),("ratingSlope",True)):
        candidates=[]
        _,yv,wv,xv=arrays(val,conditional)
        for alpha in REGULARIZATION:
            b=fit(train,conditional,alpha)
            mse=float(np.average((expit(xv@b)-yv)**2,weights=wv))
            candidates.append((mse,alpha,b))
        mse,alpha,b=min(candidates,key=lambda c:(c[0],-c[1]))
        x=arrays(test,conditional)[3]
        pred=expit(x@b)
        predictions[model]=pred
        out[model]={"alpha":alpha,"validationMSE":round(mse,6),"parameters":b.round(6).tolist(),
                    **stats(test,pred),"vsStockfishGameBootstrap":boot(test,p,pred,2)}
    ref,pred=predictions["common"],predictions["ratingSlope"]
    out["ratingSlopeVsCommonGameBootstrap"]=boot(test,ref,pred,2)
    out["ratingSlopeVsCommonSourceBootstrap"]=boot(test,ref,pred,3)
    out["sameModelSubgroups"]={}
    for name,keep in (("averageRatingBelow1400",lambda r:(r[6]+r[7])/2<1400),
                      ("averageRating1400To1799",lambda r:1400<=(r[6]+r[7])/2<1800),
                      ("averageRating1800Plus",lambda r:(r[6]+r[7])/2>=1800)):
        mask=np.array([keep(r) for r in test])
        narrow=[r for r,m in zip(test,mask) if m]
        out["sameModelSubgroups"][name]={k:{a:b for a,b in stats(narrow,v[mask]).items() if a!="calibration"}
                                         for k,v in predictions.items()}
    return out

if __name__ == "__main__":
    observations=load(Path(sys.argv[1]))
    print(json.dumps({"observations":len(observations),"internalReuse":True,"pools":[compare(observations,pool) for pool in POOLS]},indent=2))
