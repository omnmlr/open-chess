#!/usr/bin/env python3
"""Exploratory pre-game rating-label prediction; never an in-game Elo estimate."""
import gzip
import hashlib
import json
import math
import random
from collections import defaultdict
from pathlib import Path
from statistics import mean, median

ROOT = Path("research/game-review/evidence")
KAPPA = 8  # Fixed prior weight, comparable to the eligibility floor.
LOSS_CONTEXTS = ((False, False), (False, True), (True, False), (True, True))


def game_sides(g):
    for index, side in enumerate(("white", "black")):
        receipts = [r for r in g["receipts"] if r["side"] == side]
        potential = sum(p % 2 == (1 - index) for p in g["selectedPlies"]) - sum(
            r["category"] == "forced" for r in receipts
        )
        usable = [r for r in receipts if r["accuracyEligible"] and isinstance(r["expectedScoreLoss"], (int, float))]
        exact = [r for r in usable if r["bestExpectedScore"] is not None]
        informative = sum(0.2 <= r["bestExpectedScore"] <= 0.8 for r in exact)
        move_features = [
            ((0.2 <= r["bestExpectedScore"] <= 0.8, r["legalMoveCount"] > 12), r["expectedScoreLoss"])
            for r in exact
        ]
        yield g["ratings"][index], move_features if len(usable) >= 8 and potential > 0 and len(usable) / potential >= .60 and informative >= 3 else None


def model(train):
    valid = [(rating, moves) for _, rating, moves in train if moves is not None]
    all_losses = [loss for _, moves in valid for _, loss in moves]
    losses = {c: [loss for _, moves in valid for key, loss in moves if key == c] for c in LOSS_CONTEXTS}
    prior = {c: mean(values) if values else mean(all_losses) for c, values in losses.items()}
    def feature(moves):
        return sum(loss - prior[c] for c, loss in moves) / (len(moves) + KAPPA)
    xs, ys = [feature(moves) for _, moves in valid], [rating for rating, _ in valid]
    xbar, ybar = mean(xs), mean(ys)
    # Monotone least squares; negative centered loss cannot lower prediction.
    xx = sum((x-xbar)**2 for x in xs)
    beta = min(0.0, sum((x-xbar)*(y-ybar) for x, y in zip(xs, ys))/xx) if xx else 0.0
    return lambda moves: ybar + beta*(feature(moves)-xbar), median(ys), beta


def absolute(rows, predict):
    return [(k, abs(predict(moves) - rating)) for k, rating, moves in rows if moves is not None]


def grouped(values, groups):
    out = defaultdict(list)
    for key, value in values:
        out[groups.get(key, key)].append(value)
    return out


def interval(cal, test):
    cal_max = sorted(max(v) for v in grouped(cal, {}).values())
    rank = math.ceil(.9*(len(cal_max)+1))
    if not cal_max or rank > len(cal_max):
        return {"calibrationGames": len(cal_max), "width": None}
    half = cal_max[rank-1]
    return {"calibrationGames": len(cal_max), "width": round(2*half, 2),
            "individualCoverage": round(mean(e<=half for _, e in test), 4),
            "jointGameCoverage": round(mean(max(v)<=half for v in grouped(test, {}).values()), 4)}


def bootstrap(test, base, groups):
    buckets = sorted(grouped([(k, b-e) for (k, e), (_, b) in zip(test, base)], groups).items())
    vals = [(sum(v), len(v)) for _, v in buckets]
    if len(vals) < 2:
        return None
    rng = random.Random(20261219)
    sims = []
    for _ in range(2000):
        draw = rng.choices(vals, k=len(vals))
        sims.append(sum(v for v,_ in draw)/sum(n for _,n in draw))
    sims.sort()
    return [round(sims[49], 2), round(sims[1949], 2)]


def study(path):
    with gzip.open(path/"primary.jsonl.gz", "rt") as f:
        games = [json.loads(line) for line in f if line.strip()]
    selection = json.loads((path/"selection.json").read_text())
    previous = {p["pool"]: p for p in json.loads((path/"evaluation.json").read_text())["pools"]}
    windows = {s["key"]: s["source"]["path"]+":"+str(s["source"]["group"])
               for s in selection["selection"] if isinstance(s.get("source"), dict) and "group" in s["source"]}
    tests = {}
    for pool in sorted({g["pool"] for g in games}):
        by = defaultdict(list)
        for g in games:
            if g["pool"] == pool:
                for rating, moves in game_sides(g):
                    by[g["split"]].append((g["key"], rating, moves))
        predict, base, beta = model(by["train"])
        base_predict = lambda _: base
        cal = by["validation"]  # One fixed model; no selection on validation.
        test = by["test"]
        mp, bp = absolute(test, predict), absolute(test, base_predict)
        mw, bw = interval(absolute(cal, predict), mp), interval(absolute(cal, base_predict), bp)
        old = previous[pool]
        assert old["testMetric"]["n"] == len(mp) and abs(mean(e for _,e in bp) - old["poolMedianBaseline"]["mae"]) < 0.001
        tests[pool] = {
            "trainEligibleSides": sum(m is not None for _,_,m in by["train"]),
            "calibrationEligibleSides": sum(m is not None for _,_,m in cal),
            "testEligibleSides": len(mp), "testAllSides": len(test), "testEligibleGames": len({k for k,_ in mp}),
            "modelMAE": round(mean(e for _,e in mp), 2), "poolMedianMAE": round(mean(e for _,e in bp), 2),
            "previousValidationSelectedMAE": round(old["testMetric"]["mae"], 2),
            "modelCalibration": mw, "medianCalibration": bw, "lossSlope": round(beta, 2),
            "withinSampleGameBootstrapGain95": bootstrap(mp, bp, {}),
            "sourceWindows": len({windows[k] for k,_ in mp}) if windows else None,
            "withinSampleWindowBootstrapGain95": bootstrap(mp, bp, windows) if windows else None
        }
    return {"games":len(games), "ledgerSHA256":hashlib.sha256((path/"primary.jsonl.gz").read_bytes()).hexdigest(),
            "selectionHash":selection["selectionHash"], "pools":tests}


if __name__ == "__main__":
    print(json.dumps({"study": "exploratory contextual shrinkage; target is pre-game Lichess pool rating",
                      "narrow": study(ROOT), "broad": study(ROOT/"broad")}, indent=2))
