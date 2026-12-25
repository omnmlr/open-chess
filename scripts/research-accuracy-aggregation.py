#!/usr/bin/env python3
"""Fixed analytical aggregation contrasts; not a reconstruction of proprietary accuracy.
The reference rail is explicitly a proxy from archived Lichess annotations.
Run from repo: python scripts/research-accuracy-aggregation.py
"""
from collections import defaultdict
import gzip, hashlib, json, math, statistics
from pathlib import Path

LEDGER=Path("research/game-review/accuracy-reference/primary.jsonl.gz")
SHA="55db8ea53b92c003f43fe48f38341e22d5ce738004f4cd39756f7626b1583fd1"

def scores(losses):
    if not losses or any(not 0 <= x <= 1 for x in losses):
        raise ValueError("Nonempty comparable losses in [0,1] required")
    # Fixed independent sensitivity examples. k=2 / q=-2 / floor=.05 are
    # assumed experiment settings, not fitted or reverse-engineered values.
    lower=math.exp(-2)
    a=[max(.05,(math.exp(-2*x)-lower)/(1-lower)) for x in losses]
    return {"linear":100*(1-statistics.mean(losses)),
            "rms":100*(1-math.sqrt(statistics.mean(x*x for x in losses))),
            "exponentialMean":100*statistics.mean(a),
            "flooredPowerMean":100*statistics.mean(x**-2 for x in a)**-.5}

def check():
    r=scores([0,0,0,0])
    assert all(abs(v-100)<1e-8 for v in r.values())
    equal=scores([.2]*4)
    tails=scores([0,0,0,.8])
    assert abs(equal["linear"]-tails["linear"])<1e-10
    assert tails["rms"]<equal["rms"] and tails["flooredPowerMean"]<equal["flooredPowerMean"]
    losses=[.35,.08,.02]
    assert scores(losses)==scores(list(reversed(losses)))
    flat_repeat=scores([.35,.08,.02,0,0,0,0,0,0,0])
    dilution=flat_repeat["rms"]>scores(losses)["rms"]
    assert dilution
    # A rule-derived mate/forced designation must not be inferred from WDL or
    # encoded as a synthetic zero. Bounded or unresolved moves remain absent.
    return {"allZerosBehavior":r,"sameMeanBalancedLosses":equal,
            "sameMeanConcentratedLosses":tails,"threeComparableChoices":scores(losses),
            "threeChoicesPlusSevenZeros":flat_repeat,
            "warning":"Zero padding changes game scores. Exclude forced/unclassified rows instead of using zero; repeated saturated losses need separate tactical flags."}

def summarize(values):
    x,y=zip(*values)
    return {"meanAbsoluteGap":round(statistics.mean(abs(a-b) for a,b in values),5),
            "signedGap":round(statistics.mean(a-b for a,b in values),5),
            "pearson":round(statistics.correlation(x,y),5)}

def main():
    if hashlib.sha256(LEDGER.read_bytes()).hexdigest()!=SHA:
        raise ValueError("Unexpected independently retained receipt")
    out=defaultdict(list);n=0;games=0;mate_transitions=0
    with gzip.open(LEDGER,"rt") as f:
        for l in f:
            g=json.loads(l);games+=1
            loc={r["ply"]:r for r in g["localRows"]}
            src={r["ply"]:r for r in g["sourceRows"]}
            groups=defaultdict(lambda:([],[],[]))
            for i, s in src.items():
                r=loc[i]; q=r["quality"]; ref=s["reference"]
                if ref is None or not q["accuracyEligible"] or r["legalMoveCount"]<=1: continue
                loss=q["expectedScoreLoss"]
                if loss is None: raise ValueError("Eligible loss missing value")
                assert r["side"]==s["side"]
                x,y,z=groups[r["side"]]
                x.append(loss);y.append(ref["loss"]);z.append(ref["accuracy"])
                mate_transitions+=int(src.get(i-1,{}).get("annotation",{}).get("kind")=="mate" or s.get("annotation",{}).get("kind")=="mate")
                n+=1
            for losses,ref_losses,ref_acc in groups.values():
                if len(losses)<5: continue
                source_agg=scores(ref_losses)
                # Recomputed proxy on the same available matched moves,
                # not Lichess's event-weighted game accuracy or Chess.com.
                proxy=statistics.harmonic_mean(ref_acc) if all(a>0 for a in ref_acc) else 0.
                for name,v in scores(losses).items():
                    out[name].append((v,proxy))
                    out["matchedTransform:"+name].append((v,source_agg[name]))
    print(json.dumps({"games":games,"positions":n,"sides":len(out["rms"]),
                      "referenceMateAdjacentPairs":mate_transitions,
                      "comparisons":{k:summarize(v) for k,v in out.items()},
                      "syntheticChecks":check()},indent=2))
if __name__=="__main__": main()
