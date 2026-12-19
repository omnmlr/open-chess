#!/usr/bin/env python3
"""Approximate published Backrank curves, not Backrank/Chess.com implementation."""
import gzip, hashlib, json, math, runpy, statistics
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LEDGER = ROOT / "accuracy-reference/primary.jsonl.gz"
PIN = "55db8ea53b92c003f43fe48f38341e22d5ce738004f4cd39756f7626b1583fd1"
# Read manually on the public PNG axes, on a 1363px browser viewport.
# Values are displayed screenshot pixels, NOT the author’s raw data.
WIN = [(-600,600),(-400,553),(-200,495),(0,431),(100,398),(200,367),(400,309),(500,285),(600,262)]
GRADE = [(0,150),(2,272),(5,405),(9,530),(10,555),(15,636),(20,687),(22,701),(25,714)]
def point(y): return 100*(714-y)/564
def mean(x): return statistics.fmean(x)
def rmse(x): return math.sqrt(mean([v*v for v in x]))
def fit_penalty(fn, pts): return rmse([fn(x)-y for x,y in pts])
def interp(x, anchors):
    if x <= anchors[0][0]: return anchors[0][1]
    for (a,u),(b,v) in zip(anchors,anchors[1:]):
        if x <= b: return u+(v-u)*(x-a)/(b-a)
    return anchors[-1][1]
def sigmoid(x, k): return 100/(1+math.exp(-k*min(2000,max(-2000,x))))
def shifted(d,k,a): return max(0.0, (100+a)*math.exp(-k*d)-a)
def pearson(x,y):
    if len(set(x)) < 2 or len(set(y)) < 2: return None
    return statistics.correlation(x,y)
def stats(x,y):
    diff=[a-b for a,b in zip(x,y)]
    return {"n":len(diff), "pearson":pearson(x,y), "signedError":mean(diff), "mae":mean([abs(d) for d in diff]),
            "within3":mean([abs(d)<=3 for d in diff])}
def rounded(x):
    if isinstance(x,float): return round(x,6)
    if isinstance(x,list): return [rounded(v) for v in x]
    if isinstance(x,dict): return {k:rounded(v) for k,v in x.items()}
    return x
def pmean(g,p,floor): return mean([max(floor,x)**p for x in g])**(1/p)
def exact_cp(x,side):
    r=(x or {}).get("score") or {}
    return r.get("value") if r.get("kind")=="cp" and r.get("bound")=="exact" and r.get("perspective")==side else None

def main():
    z=LEDGER.read_bytes(); assert hashlib.sha256(z).hexdigest()==PIN
    old=runpy.run_path(str(ROOT/"accuracy-reference/summarize-accuracy-reference.py"))
    games=[json.loads(l) for l in gzip.decompress(z).splitlines()]
    assert len(games)==35
    win_pts=[(cp,point(y)) for cp,y in WIN]
    grade_pts=[(d,point(y)) for d,y in GRADE]
    k=min((i/100_000 for i in range(140,341)),key=lambda k:fit_penalty(lambda x:sigmoid(x,k),win_pts))
    gk,offset=min(((i/1000,j/2) for i in range(50,201) for j in range(0,61)),
                  key=lambda pair:fit_penalty(lambda d:shifted(d,*pair),grade_pts))
    win_a=lambda x: sigmoid(x,k)
    # Independent symmetric softsign shape, fit to the same finite chart range.
    # No branch assumes that the plot shows underlying implementation constants.
    soft=lambda x,scale:50+50*x/math.sqrt(x*x+scale*scale)
    scale=min(range(500,1501),key=lambda s:fit_penalty(lambda x:soft(x,s),win_pts))
    win_b=lambda x:soft(x,scale)
    grade_a=lambda x:shifted(x,gk,offset)
    grade_b=lambda x:interp(x,grade_pts)
    cubic=lambda d,p,c:100*max(0,1-d/c)**p
    cubic_args=min(((i/100,j/10) for i in range(150,451) for j in range(232,271)),
                   key=lambda v:fit_penalty(lambda d:cubic(d,*v),grade_pts))
    # Exponent/floor are deliberately sensitivity scenarios, not fitted on reference games.
    models={"plotLogisticShifted_floor5_power025":(win_a,grade_a,.25,5),
            "plotSoftsignLinear_floor10_power050":(win_b,grade_b,.50,10)}
    pools=defaultdict(list); scoped=[]; local_glyph=defaultdict(Counter); known=0; anon=0
    for g in games:
        src={s["ply"]:s for s in g["sourceRows"]}
        by=defaultdict(list)
        for l in g["localRows"]:
            ply=l["ply"]; s=src[ply]; prev=src.get(ply-1) or {}
            current=s.get("annotation") or {}; previous=prev.get("annotation") or {}
            side=s["side"]
            if not s["reference"] or not l["quality"]["accuracyEligible"]: continue
            label=s.get("sourceErrorGlyph")
            local_glyph[label or "unlabeled"][l["quality"]["category"]]+=1
            if label: known+=1
            else: anon+=1
            if previous.get("kind")!="cp" or current.get("kind")!="cp": continue
            a,b=exact_cp(l.get("scoringBest"),side),exact_cp(l.get("scoringPlayed"),side)
            if a is None or b is None or a<b: continue
            by[side].append((ply,a,b,l["quality"]["expectedScoreLoss"],100*s["reference"]["loss"],s["reference"]["accuracy"]))
        for side, pairs in by.items():
            if len(pairs)<5: continue
            ids={row[0] for row in pairs}
            ref,n=old["style_score"](g["sourceRows"],side,selection=ids)
            assert n==len(ids)
            baseline=100*(1-rmse([p[3] for p in pairs]))
            result={"reference":ref,"OpenChessRMS":baseline}
            for name,(w,h,p,f) in models.items():
                result[name]=pmean([h(max(0,w(a)-w(b))) for _,a,b,_,_,_ in pairs],p,f)
            pools[g["pool"]].append(result); pools["combined"].append(result)
            scoped.extend(pairs)
    matrix=[]
    for label in ["inaccuracy","mistake","blunder"]:
        tp=local_glyph[label][label]
        pn=sum(v[label] for k,v in local_glyph.items() if k!="unlabeled")
        tn=sum(local_glyph[label].values())
        matrix.append({"glyph":label,"sourceSupport":tn,"localSupportRestrictedToExplicitGlyphs":pn,
          "localPrecisionConditionalOnExplicitGlyph":tp/pn if pn else None,
          "localRecallAgainstSourceGlyph":tp/tn if tn else None})
    return rounded({
        "ledgerSHA256":PIN, "games":len(games),
        "scope":"paired exact centipawn receipts; no official labels or score comparisons",
        "winChartAxis":{"y0":714,"y100":150,"xAt0":735,"pixelsPerPawn":87.5,"approxReadErrorPp":.9,"anchorsCPandY":WIN},
        "moveChartAxis":{"y0":714,"y100":150,"xAt0":123,"pixelsPerLossPoint":34.45,"approxReadErrorPp":.9,"anchorsLossAndY":GRADE},
        "fit":{"winLogistic":{"kPerCp":k,"chartRmse":fit_penalty(win_a,win_pts)},
               "winSoftsign":{"scaleCp":scale,"chartRmse":fit_penalty(win_b,win_pts)},
               "gradeShiftedExponential":{"kPerLossPoint":gk,"offset":offset,"chartRmse":fit_penalty(grade_a,grade_pts)},
               "gradeClippedPowerComparator":{"power":cubic_args[0],"cutoffLossPoints":cubic_args[1],
                 "chartRmse":fit_penalty(lambda d:cubic(d,*cubic_args),grade_pts)},
               "gradeLinearInterpolation":{"note":"fits knots by construction; no out-of-plot validation"}},
        "matchedDecisions":len(scoped),
        "matchedMoveBaselineWDLVsSourceLoss":stats([100*r[3] for r in scoped],[r[4] for r in scoped]),
        "pairedGameSideApproximationMinusOpenChess":{"byPool":{pool:{name:stats([r[name] for r in rows],[r["OpenChessRMS"] for r in rows]) for name in models} for pool,rows in sorted(pools.items())}},
        "perMoveVsLichessStyle":[{"model":name,
          "winChanceLoss":stats([max(0,w(r[1])-w(r[2])) for r in scoped],[r[4] for r in scoped]),
          "moveAccuracy":stats([h(max(0,w(r[1])-w(r[2]))) for r in scoped],[r[5] for r in scoped])}
          for name,(w,h,_,_) in models.items()],
        "gameSideScoresVsLichessStyle":{"byPool":{pool:{name:stats([r[name] for r in rows],[r["reference"] for r in rows])
                 for name in ["OpenChessRMS",*models]} for pool,rows in sorted(pools.items())}},
        "sourceGlyphAudit": {"basis":"frozen overlapping annotated/eligible decisions; explicit old Lichess error glyphs only for conditional precision; unlabeled is not known negative; no published Backrank category model",
           "explicitGlyphs":known,"unlabeled":anon,"OpenChessOnly":matrix,
           "sourceGlyphVsOpenChessCategory":{k:dict(v) for k,v in sorted(local_glyph.items())}}
    })

if __name__=="__main__":
    print(json.dumps(main(),indent=2))
