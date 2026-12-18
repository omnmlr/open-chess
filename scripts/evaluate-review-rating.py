#!/usr/bin/env python3
"""Research-only Lichess rating-label predictability and review stability.

Requires numpy 2.3.5 and scikit-learn 1.8.0 (tested); not a product dependency.
Input is the completed benchmark-review-rating.mjs artifact directory.
The target is PRE-GAME public Lichess rating, not latent single-game strength.
No model is deployed by this script. One observation per side/game, no player
or game overlap, temporal train/validation/test. Calibration uses a separate
validation half, by complete game, after choosing a model on the other half.
"""
import os
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
import sys
import math
import json
import hashlib
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import sklearn
from sklearn.dummy import DummyRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.ensemble import HistGradientBoostingRegressor

SEED = 20261218
ASSUMPTIONS = {
    "target": "Published pre-game Lichess pool rating; proxy only, not single-game performance or latent skill ground truth.",
    "ratinglessFeatures": "Own game-move receipt features only; no pregame rating, opponent rating, result, identity, date, or clock metadata used in fitting.",
    "minimumScoredChoices": 8,
    "minimumPotentialSelectedChoiceCoverage": 0.60,
    "minimumInformativeExactWdlChoices": 3,
    "informativeExpectedScoreWindow": [0.20, 0.80],
    "modelSelection": "Validation-selection MAE, tie-break simpler model; no test tuning.",
    "calibration": "Hash-selected calibration half of the chronological validation cohort (disjoint games), 90% empirical joint-game absolute-residual interval. Temporal exchangeability is not assumed, no formal coverage claim.",
    "numericalGate": "Pilot gates: held-out MAE <=200, >=20% improvement vs pool-median baseline, absolute subgroup MAE <=300 where n>=10, median interval width <=600 and empirical individual coverage >=85%. Even a passing pilot does not qualify this sampling frame or proxy label for release.",
    "abstention": "Insufficient engine evidence, forced choices, fewer than 8 scored decisions, low selected-coverage, or fewer than 3 informative exact WDL observations.",
}

def fnum(x):
    return round(float(x), 4) if np.isfinite(x) else None

def median_or_zero(xs):
    return float(np.median(xs)) if len(xs) else 0.0

def rms(xs):
    return float(np.sqrt(np.mean(np.square(xs))))

def read_lines(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]

def own_band(v):
    return "600–1199" if v < 1200 else "1200–1599" if v < 1600 else "1600–1999" if v < 2000 else "2000–2600"

def mean_or_none(xs):
    return float(np.mean(xs)) if len(xs) else None

def side_row(game, side):
    me = 0 if side == "white" else 1
    chosen = [p for p in game["selectedPlies"] if (p % 2 == 1) == (side == "white")]
    receipts = [r for r in game["receipts"] if r["side"] == side]
    legal_forced = sum(r["category"] == "forced" for r in receipts)
    potential = len(chosen) - legal_forced
    usable = [r for r in receipts if r["accuracyEligible"] and isinstance(r["expectedScoreLoss"], (int,float))]
    informative = [r for r in usable if r["bestExpectedScore"] is not None and 0.2 <= r["bestExpectedScore"] <= 0.8]
    n = len(usable)
    loss = np.array([r["expectedScoreLoss"] for r in usable], dtype=float)
    info_loss = np.array([r["expectedScoreLoss"] for r in informative], dtype=float)
    reasons = []
    if n < 8: reasons.append("too-few-scored-choices")
    if not potential or n / potential < 0.60: reasons.append("low-selected-choice-coverage")
    if len(informative) < 3: reasons.append("too-few-informative-exact-wdl")
    result = {
        "key": game["key"], "side": side, "pool": game["pool"], "split": game["split"],
        "targetRating": game["ratings"][me], "opponentRating": game["ratings"][1-me],
        "length": game["length"], "ownBand": own_band(game["ratings"][me]),
        "selected": len(chosen), "forced": legal_forced, "scored": n,
        "absoluteWdlScored": sum(r["bestExpectedScore"] is not None for r in usable),
        "informative": len(informative), "eligible": not reasons, "reasons": reasons,
        "accuracyRms": 100 * (1-rms(loss)) if n else None,
        "meanAccuracy": 100 * (1-float(np.mean(loss))) if n else None,
        "naiveForcedRmsInflation": (100 * (rms(loss)-rms(np.concatenate([loss, np.zeros(legal_forced)]))))
                                    if n and legal_forced else None,
    }
    if not reasons:
        result["categoricalMoves"] = [
           (("unknown" if r["bestExpectedScore"] is None else
             "competitive" if .20<=r["bestExpectedScore"]<=.80 else "lopsided"),
            "early" if r["ply"]<=20 else "later",
            "few" if r["legalMoveCount"]<=12 else "many",
            next((i for i,cut in enumerate([0,.02,.05,.10,.20,1.0]) if r["expectedScoreLoss"]<=cut),5))
           for r in usable
        ]
        # Frozen feature families; no labels or identifiers. A forced-move
        # count and game length are deliberately not predictive features.
        result["features"] = [
            float(np.mean(loss)), rms(loss),
            sum(r["category"]=="best" for r in usable)/n,
            float(np.mean(loss>=.10)), float(np.mean(loss>.20)),
            float(np.mean(info_loss)), rms(info_loss),
            float(np.mean([math.log1p(r["legalMoveCount"]) for r in usable])),
            len(informative)/n,
        ]
    return result

class CategoricalEvidence:
    def fit(self, rows, y):
        self.bands=["600–1199","1200–1599","1600–1999","2000–2600"]
        self.counts=defaultdict(lambda:np.full(6,0.5))
        self.priors=Counter()
        self.labels=defaultdict(list)
        self.global_counts=defaultdict(lambda:np.full(6,1.0))
        for moves,target in zip(rows,y):
            band=own_band(target)
            self.priors[band]+=1
            self.labels[band].append(float(target))
            weight=1/max(1,len(moves))
            for *context,category in moves:
                context=tuple(context)
                self.counts[(band,context)][category]+=weight
                self.global_counts[context][category]+=weight
        self.centers=np.array([np.median(self.labels[b]) if self.labels[b] else mid
          for b,mid in zip(self.bands,[900,1400,1800,2300])])
        self.prior=np.array([self.priors[b]+1 for b in self.bands],dtype=float)
        self.prior/=self.prior.sum()
        return self
    def predict(self, rows):
        predictions=[]
        for moves in rows:
            logp=np.log(self.prior.copy())
            scale=min(8.,len(moves)/2)/max(1,len(moves))
            for *context,c in moves:
                context=tuple(context)
                global_prior=self.global_counts[context]
                global_prior=global_prior/global_prior.sum()
                for i,b in enumerate(self.bands):
                    local=self.counts[(b,context)] + 2*global_prior
                    logp[i]+=scale*math.log(local[c]/local.sum())
            posterior=np.exp(logp-max(logp));posterior/=posterior.sum()
            predictions.append(float(np.dot(posterior,self.centers)))
        return np.array(predictions)

def matrix(rows, family):
    if family == "categorical": return [r["categoricalMoves"] for r in rows]
    if family == "rms":
        return np.array([[r["features"][1]] for r in rows], dtype=float)
    if family == "mean":
        return np.array([[r["features"][0]] for r in rows], dtype=float)
    if family == "all":
        return np.array([r["features"] for r in rows], dtype=float)
    if family == "baseline":
        return np.zeros((len(rows),1), dtype=float)
    raise ValueError("unknown feature family")

def labels(rows):
    return np.array([r["targetRating"] for r in rows], dtype=float)

def evaluate(rows,pred):
    if len(rows)==0: return {"n":0}
    err=pred-labels(rows)
    a=np.abs(err)
    return {"n":len(rows), "games":len(set(r["key"] for r in rows)),
        "mae":fnum(np.mean(a)), "medianAbsoluteError":fnum(np.median(a)),
        "rmse":fnum(rms(err)), "bias":fnum(np.mean(err)),
        "p10SignedError":fnum(np.quantile(err,.1)), "p50SignedError":fnum(np.median(err)),
        "p90SignedError":fnum(np.quantile(err,.9)), "p90AbsoluteError":fnum(np.quantile(a,.9)),
        "within100":fnum(np.mean(a<=100)), "within200":fnum(np.mean(a<=200)),
        "within300":fnum(np.mean(a<=300))}

def calibrate(rows,pred):
    grouped=defaultdict(list)
    for row,e in zip(rows,np.abs(pred-labels(rows))):
        grouped[row["key"]].append(float(e))
    maxima=sorted(max(es) for es in grouped.values())
    n=len(maxima)
    rank=math.ceil((n+1)*.90)
    if not n or rank>n: return None,n
    return maxima[rank-1],n

def intervals(rows,pred,q):
    if q is None or not rows: return {"available":False}
    # Report untruncated interval width; artificial clipping would improve
    # width at the edge of the study without actually reducing uncertainty.
    cover=np.abs(pred-labels(rows))<=q
    groups=defaultdict(list)
    for row,c in zip(rows,cover):groups[row["key"]].append(bool(c))
    return {"available":True,"halfWidth":fnum(q),"medianWidth":fnum(2*q),
        "individualCoverage":fnum(np.mean(cover)),
        "jointGameCoverage":fnum(np.mean([all(v) for v in groups.values()]))}

def clustered_delta_bootstrap(rows,pred,base,cluster_of=None):
    """Within-test sampled-game bootstrap, not a population confidence claim."""
    if len(rows)<2:return None
    by=defaultdict(list)
    delta=np.abs(base-labels(rows))-np.abs(pred-labels(rows))
    for row,val in zip(rows,delta):
        k=row["key"] if cluster_of is None else cluster_of[row["key"]]
        by[k].append(float(val))
    groups=[by[k] for k in sorted(by)]
    sums=np.array([sum(x) for x in groups]); lengths=np.array([len(x) for x in groups])
    rng=np.random.default_rng(SEED)
    picks=rng.integers(len(groups),size=(1000,len(groups)))
    sampled=sums[picks].sum(axis=1)/lengths[picks].sum(axis=1)
    return [fnum(np.quantile(sampled,.025)),fnum(np.quantile(sampled,.975))]

def stratified_groups(all_rows,pools):
    return {key:{"total":len(rows),"eligible":sum(r["eligible"] for r in rows),
        "abstained":sum(not r["eligible"] for r in rows),
        "reasons":dict(Counter(reason for r in rows for reason in r["reasons"]))}
        for key,rows in ((f"{split}/{pool}",[r for r in all_rows if r["split"]==split and r["pool"]==pool])
            for split in ("train","validation","test") for pool in pools)}

def evaluate_pool(pool,all_rows,selection):
    vkeys=sorted([x["key"] for x in selection if x["pool"]==pool and x["split"]=="validation"],
        key=lambda k:hashlib.sha256(("validation-halves:"+k).encode()).hexdigest())
    choose_keys=set(vkeys[::2]); calib_keys=set(vkeys[1::2])
    poolrows=[r for r in all_rows if r["pool"]==pool]
    train=[r for r in poolrows if r["split"]=="train" and r["eligible"]]
    choose=[r for r in poolrows if r["key"] in choose_keys and r["eligible"]]
    calibr=[r for r in poolrows if r["key"] in calib_keys and r["eligible"]]
    test=[r for r in poolrows if r["split"]=="test" and r["eligible"]]
    gate={"status":"not-qualified-for-release","reason":"Representative population data and intrinsic game-strength labels are unavailable; this benchmark is a bounded stratified pilot."}
    summary={
        "pool":pool,"splitCounts":{"trainEligible":len(train),"validationSelectionEligible":len(choose),
          "validationCalibrationEligible":len(calibr),"testEligible":len(test),
          "allTestSides":sum(r["split"]=="test" for r in poolrows),
          "validationSelectionGames":len(choose_keys),"validationCalibrationGames":len(calib_keys)},
        "releaseGate":gate
    }
    if min(len(train),len(choose),len(test))<12:
        summary["empiricalStatus"]="too-few-eligible-observations-to-fit"
        return summary
    choices=[
        ("pool-median","baseline",DummyRegressor(strategy="median")),
        ("ridge-mean-loss","mean",make_pipeline(StandardScaler(),Ridge(alpha=10))),
        ("ridge-rms-loss","rms",make_pipeline(StandardScaler(),Ridge(alpha=10))),
        ("ridge-detailed-evidence","all",make_pipeline(StandardScaler(),Ridge(alpha=10))),
        ("categorical-move-evidence","categorical",CategoricalEvidence()),
        ("gradient-detailed-evidence","all",HistGradientBoostingRegressor(max_iter=80,
          learning_rate=.05,max_depth=3,min_samples_leaf=12,l2_regularization=5,random_state=SEED)),
    ]
    selection_scores=[]
    for name,family,model in choices:
        model.fit(matrix(train,family),labels(train))
        predicted=model.predict(matrix(choose,family))
        e=evaluate(choose,predicted)
        selection_scores.append({"name":name,"featureFamily":family,"validation":e})
    winner_index=min(range(len(choices)),key=lambda i:selection_scores[i]["validation"]["mae"])
    name,family,model=choices[winner_index]
    # Test is used only to report; it did not decide the winner, features,
    # split membership, calibration residual or qualification thresholds.
    predictions=model.predict(matrix(test,family))
    base=choices[0][2].predict(matrix(test,"baseline"))
    if calibr:
        calpred=model.predict(matrix(calibr,family))
        q,calgroups=calibrate(calibr,calpred)
    else:q,calgroups=None,0
    test_metric=evaluate(test,predictions);baseline_metric=evaluate(test,base)
    summary.update({
        "empiricalStatus":"evaluated","validationCandidates":selection_scores,"selected":name,
        "calibrationGameCount":calgroups,
        "testMetric":test_metric,"poolMedianBaseline":baseline_metric,
        "interval":intervals(test,predictions,q),
        "maeImprovementVsMedian":fnum((baseline_metric["mae"]-test_metric["mae"])/baseline_metric["mae"])
            if baseline_metric["mae"] else None,
        "sampledGameClusterBootstrapMaEImprovement95":clustered_delta_bootstrap(test,predictions,base),
        "contextualOpponentRatingBaselineNotForPerformanceModel":evaluate(test,np.array([r["opponentRating"] for r in test])),
        "testSubgroups":{},
    })
    for key in ("ownBand","length"):
        group={}
        for value in sorted(set(r[key] for r in poolrows if r["split"]=="test")):
            ix=[i for i,r in enumerate(test) if r[key]==value]
            subset=[test[i] for i in ix]
            group[value]={
                **evaluate(subset,predictions[ix]),
                "allSides":sum(r["split"]=="test" and r[key]==value for r in poolrows),
                "interval":intervals(subset,predictions[ix],q)
            }
        summary["testSubgroups"][key]=group
    # More conservative source-window clustering for the separately
    # predeclared multi-window Parquet study. It supplements the per-game
    # bootstrap and is not used in model selection or rating gates.
    window_of={s["key"]:s["source"]["path"]+":"+str(s["source"]["group"])
               for s in selection if "source" in s}
    if window_of:
        summary["sampledWindowClusterCount"]=len({window_of[r["key"]] for r in test})
        summary["sampledWindowClusterBootstrapMaEImprovement95"]=clustered_delta_bootstrap(test,predictions,base,window_of)
    ints=summary["interval"]
    g={
      "testMAEatMost200":test_metric["mae"]<=200,
      "relativeImprovementAtLeast20Percent":summary["maeImprovementVsMedian"] is not None
        and summary["maeImprovementVsMedian"]>=.20,
      "intervalWidthAtMost600":ints.get("available",False) and ints["medianWidth"]<=600,
      "intervalIndividualCoverageAtLeast85Percent":ints.get("available",False) and ints["individualCoverage"]>=.85,
      "subgroupsWithAtLeast10AtMost300MAE":all(g["mae"]<=300 for family in summary["testSubgroups"].values()
        for g in family.values() if g["n"]>=10),
      "representativeExternalCohort":False,
      "validatedIntrinsicPerformanceTarget":False
    }
    summary["releaseGate"]["criteria"]=g
    summary["releaseGate"]["allPassed"]=all(g.values())
    return summary

def summarize_depth_pairs(paired):
    valid=[(a,b) for a,b in paired if a["accuracyEligible"] and b["accuracyEligible"]]
    shifts=[abs(a["expectedScoreLoss"]-b["expectedScoreLoss"]) for a,b in valid]
    severe_a=[(a,b) for a,b in valid if a["expectedScoreLoss"]>.20]
    severe_b=[(a,b) for a,b in valid if b["expectedScoreLoss"]>.20]
    overlap=sum(a["expectedScoreLoss"]>.20 and b["expectedScoreLoss"]>.20 for a,b in valid)
    return {"matchedReceipts":len(paired),"scoreableBoth":len(valid),
        "lowNodeScoreable":sum(a["accuracyEligible"] for a,b in paired),
        "highNodeScoreable":sum(b["accuracyEligible"] for a,b in paired),
        "lowNodeOnlyScoreable":sum(a["accuracyEligible"] and not b["accuracyEligible"] for a,b in paired),
        "highNodeOnlyScoreable":sum(b["accuracyEligible"] and not a["accuracyEligible"] for a,b in paired),
        "categoryAgreementAmongJointlyScored":fnum(np.mean([a["category"]==b["category"] for a,b in valid])) if valid else None,
        "meanAbsoluteLossChange":fnum(np.mean(shifts)) if shifts else None,
        "medianAbsoluteLossChange":fnum(np.median(shifts)) if shifts else None,
        "p90AbsoluteLossChange":fnum(np.quantile(shifts,.9)) if shifts else None,
        "fractionLossChangeAbove10ExpectedPoints":fnum(np.mean(np.array(shifts)>.10)) if shifts else None,
        "severeLossAbove20Points": {"lowNode":len(severe_a),"highNode":len(severe_b),
          "both":overlap,"agreementOfSevereLowAtHigh":fnum(overlap/len(severe_a)) if severe_a else None,
          "agreementOfSevereHighAtLow":fnum(overlap/len(severe_b)) if severe_b else None},
        "categoryTransitions":dict(Counter(a["category"]+"→"+b["category"] for a,b in valid))}

def benchmark_depth(primary,repeats):
    bykey={g["key"]:g for g in primary}
    paired=[]
    by_cell=defaultdict(list)
    accuracies=[]
    matched_accuracies=[]
    for other in repeats:
        original=bykey[other["key"]]
        initial={r["ply"]:r for r in original["receipts"]}
        if original["selectedPlies"]!=other["selectedPlies"]:raise ValueError("depth selection mismatch")
        game_pairs=[]
        seen=set()
        for r in other["receipts"]:
            a=initial.get(r["ply"])
            if r["ply"] in seen:raise ValueError("duplicate depth receipt")
            seen.add(r["ply"])
            if a is None:continue
            if a["side"]!=r["side"]:raise ValueError("misaligned depth repeat")
            game_pairs.append((a,r))
        paired.extend(game_pairs)
        by_cell[other["pool"]+"/"+other["length"]].extend(game_pairs)
        for side in ("white","black"):
            a=original["accuracy"][side]
            b=other["accuracy"][side]
            if a["accuracyRms"] is not None and b["accuracyRms"] is not None:
                accuracies.append(abs(a["accuracyRms"]-b["accuracyRms"]))
            common=[(x,y) for x,y in game_pairs if x["side"]==side and x["accuracyEligible"] and y["accuracyEligible"]]
            if common:
                low=[x["expectedScoreLoss"] for x,y in common]
                high=[y["expectedScoreLoss"] for x,y in common]
                matched_accuracies.append(100*abs(rms(low)-rms(high)))
    return {"games":len(repeats),**summarize_depth_pairs(paired),
      "accuracyRmsChangeAcrossSideSamplesNotMatchedCoverage":fnum(np.mean(accuracies)) if accuracies else None,
      "matchedSideAccuracyRmsAbsoluteChange":{"sides":len(matched_accuracies),
        "mean":fnum(np.mean(matched_accuracies)) if matched_accuracies else None,
        "median":fnum(np.median(matched_accuracies)) if matched_accuracies else None,
        "p90":fnum(np.quantile(matched_accuracies,.9)) if matched_accuracies else None,
        "max":fnum(max(matched_accuracies)) if matched_accuracies else None},
      "subgroups":{cell:summarize_depth_pairs(group) for cell,group in sorted(by_cell.items())}}

def main():
    root=Path(sys.argv[1])
    manifest=json.loads((root/"selection.json").read_text())
    pools=manifest.get("pools",["blitz","rapid"])
    if not pools or len(set(pools))!=len(pools) or any(p not in {"bullet","blitz","rapid","classical"} for p in pools):
        raise ValueError("Unknown time-control cohorts")
    games=read_lines(root/"primary.jsonl")
    keys={g["key"] for g in games}
    if len(keys)!=len(games) or keys!={r["key"] for r in manifest["selection"]}:
        raise ValueError("Finish all selected games with no duplicate receipts before evaluating")
    if any(g["selectionHash"]!=manifest["selectionHash"] or g["engineSha"]!=manifest["engineSha"] or g["scoringSourceSha"]!=manifest["scoringSourceSha"] or g["nodes"]!=manifest["primaryNodes"] for g in games):
        raise ValueError("Mixed selection or engine provenance")
    all_rows=[side_row(g,s) for g in games for s in ("white","black")]
    counts=Counter(r["category"] for g in games for r in g["receipts"])
    scoreable=sum(r["accuracyEligible"] for g in games for r in g["receipts"])
    absolute=sum(r["absoluteWdlScored"] for r in all_rows)
    chosen=sum(len(g["selectedPlies"]) for g in games)
    measured=sum(len(g["receipts"]) for g in games)
    inflation=[r["naiveForcedRmsInflation"] for r in all_rows if r["naiveForcedRmsInflation"] is not None]
    out={
      "assumptions":ASSUMPTIONS, "selectionHash":manifest["selectionHash"],"metric":manifest["metric"],
      "engineSha256":manifest["engineSha"],"scoringSourceSha":manifest["scoringSourceSha"],"numpy":np.__version__,"scikitLearn":sklearn.__version__,
      "summary":{"games":len(games),"distinctPlayers":manifest["globalDistinctPlayers"],
        "playerSides":len(all_rows),"selectedPlies":chosen,"measuredPlies":measured,
        "scoreablePlies":scoreable,"exactAbsoluteWdlScoreable":absolute,
        "finalOnlyScoreablePlies":sum(r["finalQuality"]["accuracyEligible"] for g in games for r in g["receipts"]),
        "fallbackReceiptSources":dict(Counter(r["qualitySource"] for g in games for r in g["receipts"])),
        "newlyScoreableByCommonDepthOrMateEvidence":sum(r["accuracyEligible"] and not r["finalQuality"]["accuracyEligible"] for g in games for r in g["receipts"]),
        "lostScoreableByCommonDepthEvidence":sum(not r["accuracyEligible"] and r["finalQuality"]["accuracyEligible"] for g in games for r in g["receipts"]),
        "sameReturnedChoiceWithoutExactWdl":scoreable-absolute,"categories":dict(counts),
        "engineFailures":sum(len(g["failures"]) for g in games),
        "requestedNodes":sum(g["requestedNodes"] for g in games),
        "reportedNodes":sum(g["reportedNodes"] for g in games),
        "searches":sum(g["searches"] for g in games),
        "sumPerGameWallMs":sum(g["timeMs"] for g in games),
        "meanGameWallMs":fnum(np.mean([g["timeMs"] for g in games])),
        "forcedMoveInflation":{"sideSamplesWithAtLeastOneMeasuredForcedChoice":len(inflation),
          "meanRmsAccuracyInflationIfWronglyCountedAsPerfect":fnum(np.mean(inflation)) if inflation else None,
          "maximumInflation":fnum(max(inflation)) if inflation else None}},
      "eligibleCoverage":stratified_groups(all_rows,pools),
      "pools":[evaluate_pool(pool,all_rows,manifest["selection"]) for pool in pools],
      "depthRepeat":{"status":"not-run"}
    }
    rep=root/"depth-repeat.jsonl"
    if rep.exists():
        repeats=read_lines(rep)
        if any(g["selectionHash"]!=manifest["selectionHash"] or g["engineSha"]!=manifest["engineSha"] or g["scoringSourceSha"]!=manifest["scoringSourceSha"] or g["nodes"]!=manifest["repeatNodes"] for g in repeats):
            raise ValueError("Mismatched repeat evidence")
        if len({g["key"] for g in repeats})!=len(repeats):raise ValueError("duplicate repeat game")
        out["depthRepeat"]=benchmark_depth(games,repeats)
    dest=root/"evaluation.json"
    dest.write_text(json.dumps(out,indent=2,ensure_ascii=False,allow_nan=False)+"\n")
    print(json.dumps({"games":len(games),"scoreablePlies":scoreable,"pools":[{
      "pool":p["pool"],"status":p["empiricalStatus"],"selected":p.get("selected"),
      "test":p.get("testMetric"),"interval":p.get("interval"),"baseline":p.get("poolMedianBaseline")
    } for p in out["pools"]],"depthRepeat":out["depthRepeat"]},indent=2,ensure_ascii=False))

if __name__=="__main__":
    main()
