"""Independent standard-library recomputation (no model/AGPL imports).
Audit fit-only coefficients, held-out predictions, calibration and bootstrap.
Optionally compare to preserved aggregate receipt of the interrupted first run.
"""
import hashlib
import json
import math
import statistics as st
import sys
from pathlib import Path

selection, native, summary = map(Path, sys.argv[1:4])
s, r, z = (json.loads(f.read_text()) for f in (selection, native, summary))
sha = lambda f: hashlib.sha256(f.read_bytes()).hexdigest()
assert r["selectionSha256"] == sha(selection) == z["selectionSha256"]
assert r["nativeQueries"] == 8320 and r["failedGames"] == 0
assert r["maxLegalPolicyMassAbsError"] < 1e-10
assert z["resultsSha256"] == sha(native)
grid = r["grid"]
rows = []
assert len(s["rows"]) == len(r["rows"]) == 104
for a, b in zip(s["rows"], r["rows"]):
    assert (a["month"], a["ordinal"]) == (b["month"], b["ordinal"])
    assert len(b["positions"]) == 8
    for x, y in zip(a["positions"], b["positions"]):
        assert x["rootSha256"] == y["rootSha256"]
        assert x["ply"] == y["ply"] and x["legalCount"] == y["legalCount"]
        assert all(math.isfinite(v) and v <= 0 for v in
                   [*y["gridLogProb"], y["fixedLogProb"], y["actualLogProb"]])
    sums = [math.fsum(x["gridLogProb"][i] for x in b["positions"])
            for i in range(len(grid))]
    w = [math.exp(v-max(sums)) for v in sums]
    rows.append(dict(
        split=a["split"], ordinal=a["ordinal"], rating=a["subjectRating"],
        opp=a["opponentRating"], band=a["band"],
        center=math.fsum(k*p for k,p in zip(grid,w))/math.fsum(w),
        argmax=grid[sums.index(max(sums))], flatness=(max(sums)-min(sums))/8,
        fixed=-st.mean(x["fixedLogProb"] for x in b["positions"]),
        actual=-st.mean(x["actualLogProb"] for x in b["positions"])))

fit, cal, test = ([x for x in rows if x["split"] == q]
                  for q in ("fit", "calibration", "test"))
clip = lambda x: max(1000, min(2399, x))

def ols(key):
    y, x = [a["rating"] for a in fit], [a[key] for a in fit]
    slope = st.covariance(x,y)/st.variance(x)
    return st.mean(y)-slope*st.mean(x), slope

models = {name: ols(key) for name,key in (
    ("primary","center"), ("fixedNll","fixed"), ("opponentFit","opp"))}
for key,(a,b) in models.items():
    assert abs(a-z["models"][key]["intercept"]) < 1e-8
    assert abs(b-z["models"][key]["slope"]) < 1e-8

def predict(x):
    result = {name:clip(a+b*x[key]) for name,key in (
        ("primary","center"), ("fixedNll","fixed"), ("opponentFit","opp"))
        for a,b in [models[name]]}
    return {**result, "fitMedian":st.median(t["rating"] for t in fit),
            "fixed1500":1500,"rawOpponent":clip(x["opp"]),
            "rawArgmax":clip(x["argmax"]), "rawCenter":clip(x["center"])}

residuals = sorted(abs(predict(x)["primary"]-x["rating"]) for x in cal)
radius = residuals[math.ceil((len(cal)+1)*.9)-1]
assert abs(radius-z["calibration"]["radius"]) < 1e-8
by_method = {k:[] for k in predict(test[0])}
covered, widths, retained = 0, [], 0
for x,b in zip(test,z["testRows"]):
    assert x["ordinal"] == b["ordinal"] and x["rating"] == b["target"]
    values = predict(x)
    for k,v in values.items():
        assert abs(v-b["predictions"][k]) < 1e-8
        by_method[k].append(v-x["rating"])
    lo,hi = clip(values["primary"]-radius), clip(values["primary"]+radius)
    covered += lo <= x["rating"] <= hi
    widths.append(hi-lo)
    retained += x["flatness"] >= .05 and hi-lo <= 600
    for value,expected in zip(b["interval"],(lo,hi)):
        assert abs(value-expected) < 1e-8
for k,v in by_method.items():
    for metric,value in (
        ("mae",st.mean(abs(e) for e in v)),
        ("rmse",math.sqrt(st.mean(e*e for e in v))),
        ("bias",st.mean(v))):
        assert abs(z["testMetrics"][k][metric]-value) < 1e-8
    for band in range(4):
        e = [v[i] for i,x in enumerate(test) if x["band"] == band]
        assert abs(z["perBand"][band]["metrics"][k]["mae"]-st.mean(map(abs,e)))<1e-8
assert covered/len(test) == z["calibration"]["actualTestCoverage"]
assert abs(st.median(widths)-z["calibration"]["medianTestWidth"]) < 1e-8
assert retained == z["abstention"]["retained"]

rng = 0x6d616961
deltas = {k:[] for k in z["improvements"]}
for _ in range(2000):
    indexes = []
    for _ in test:
        rng = (1664525*rng+1013904223) & 0xffffffff
        indexes.append((rng*len(test)) >> 32)
    for k in deltas:
        deltas[k].append(st.mean(abs(by_method[k][i])-abs(by_method["primary"][i])
                                 for i in indexes))
for k,d in deltas.items():
    d.sort()
    ci = [d[math.floor(.025*(len(d)-1))], d[math.floor(.975*(len(d)-1))]]
    assert all(abs(x-y)<1e-8 for x,y in zip(ci,z["improvements"][k]["bootstrap95"]))
for split,subset in (("fit",fit),("calibration",cal),("test",test)):
    d = z["nllComparison"][split]
    assert abs(st.mean(x["fixed"] for x in subset)-d["fixed1500MeanNll"])<1e-8
    assert abs(st.mean(x["actual"] for x in subset)-d["actualConditionMeanNll"])<1e-8
out = {
    "kind":"independent-rating-proxy-mathematical-recomputation",
    "selectionSha256":sha(selection),"nativeSha256":sha(native),
    "summarySha256":sha(summary),"verifiedGames":len(rows),
    "nativeQueries":r["nativeQueries"],"independentOlsModels":3,
    "heldOutGames":len(test),"testPredictionsPerGame":len(by_method),
    "verifiedPairedBootstrapMethods":len(deltas),"intervalsCovered":covered,
    "retained":retained,"minimumIntervalWidth":min(widths),
    "maximumIntervalWidth":max(widths),"gatePassed":z["gatePassed"]
}
if len(sys.argv) > 4:
    path = Path(sys.argv[4])
    old = json.loads(path.read_text())
    assert old["selectionSha256"] == sha(selection)
    assert old["wrapperSha256"] == r["wrapperSha256"]
    assert old["modelSha256"] == r["modelSha256"]
    diffs, mismatch = [], []
    def compare(name, x, y):
        if isinstance(x, dict):
            for k,v in x.items(): compare(name+"."+k,v,y[k])
        elif isinstance(x,list):
            assert len(x)==len(y)
            for i,(v,w) in enumerate(zip(x,y)): compare(name+"."+str(i),v,w)
        elif isinstance(x,bool) or x is None or isinstance(x,str):
            if x!=y: mismatch.append([name,x,y])
        else:
            d=abs(x-y);diffs.append(d)
            if d>1e-8:mismatch.append([name,x,y])
    for key in ("counts","models","fitMedian","testMetrics","improvements",
                "strongestBaseline","abstention","nllComparison","gate","gatePassed"):
        compare(key,old[key],z[key])
    for i,b in enumerate(old["primaryPerBand"]):
        for key in ("n","mae","bias"):
            compare(f"primaryPerBand.{i}.{key}",b[key],z["perBand"][i]["metrics"]["primary"][key])
    for key in ("rank","radius","nominalCoverage","actualTestCoverage","medianTestWidth"):
        compare("calibration."+key,old["calibration"][key],z["calibration"][key])
    compare("calibration.minimumTestWidth",old["calibration"]["minimumTestWidth"],min(widths))
    compare("calibration.maximumTestWidth",old["calibration"]["maximumTestWidth"],max(widths))
    out["recoveryComparison"]={"preservedOriginalReceiptSha256":sha(path),
        "numericAggregatesCompared":len(diffs),"maximumAbsoluteNumericDifference":max(diffs),
        "mismatchesOver1eMinus8Tolerance":mismatch,"matchesPreservedOriginalAggregates":not mismatch,
        "originalRawRowsUnavailable":True,
        "notClaimingOriginalRawDigestParity":True}
print(json.dumps(out,indent=2))
