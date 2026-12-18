#!/usr/bin/env python3
"""Aggregate frozen reference scoring after all 35 actual games attempted.
Stdlib-only research exploration. No engine/network, no private identities.
Do not invoke while scoring incomplete.
"""
import collections, hashlib, json, math, pathlib, random, statistics, sys
PIN='0195a24effcc54878b5125d77a4bd2b3c8e6e95ebe970da2efda4fd4245adcbd'
FROZEN='42ab1b93161a0c3316f23e01a607f038fd7a192d94d711765733cc46eeb5c9d0'
ENGINE='0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19'
SEED=2026121801
def mean(xs): return statistics.fmean(xs) if xs else None
def rms(xs): return math.sqrt(mean([x*x for x in xs])) if xs else None
def med(xs): return statistics.median(xs) if xs else None
def qtile(xs,p):
    if not xs:return None
    a=sorted(xs); pos=p*(len(a)-1); lo=math.floor(pos); hi=math.ceil(pos)
    return a[lo]+(pos-lo)*(a[hi]-a[lo])
def dist(xs):return {'n':len(xs),'mean':mean(xs),'median':med(xs),'p10':qtile(xs,.10),'p90':qtile(xs,.90),'min':min(xs) if xs else None,'max':max(xs) if xs else None}
def clamp(x,lo,hi):return max(lo,min(hi,x))
def win(cp):return 100/(1+math.exp(-.00368208*clamp(cp,-1000,1000)))
def accuracy(loss): return 100 if loss<=0 else clamp(103.1668100711649*math.exp(-.04354415386753951*100*loss)-3.166924740191411+1,0,100)
def ranks(xs):
    indexed=sorted(enumerate(xs),key=lambda v:v[1]); out=[0.]*len(xs); i=0
    while i<len(indexed):
        j=i+1
        while j<len(indexed) and indexed[j][1]==indexed[i][1]:j+=1
        rank=(i+j-1)/2+1
        for k in range(i,j):out[indexed[k][0]]=rank
        i=j
    return out
def spearman(a,b):
    if len(a)<2 or len(set(a))<2 or len(set(b))<2:return None
    x,y=ranks(a),ranks(b); xm,ym=mean(x),mean(y)
    num=sum((i-xm)*(j-ym) for i,j in zip(x,y))
    denom=math.sqrt(sum((i-xm)**2 for i in x)*sum((j-ym)**2 for j in y))
    return num/denom if denom else None
def bootstrap_game_means(pairs,key,seed=SEED):
    groups=collections.defaultdict(list)
    for p in pairs:groups[p['key']].append(key(p))
    values=[mean(v) for _,v in sorted(groups.items())]; n=len(values)
    if not n:return None
    rng=random.Random(seed)
    draws=[mean([values[rng.randrange(n)] for _ in range(n)]) for _ in range(1000)]
    return {'games':n,'equalGameMean':mean(values),'percentile95':[qtile(draws,.025),qtile(draws,.975)],'replicates':1000,'basis':'within-selected-cohort game-level resampling; not population inference'}
def threshold(pairs,t):
    c=collections.Counter()
    for x in pairs:
        r=x['referenceLoss']>=t;l=x['localLoss']>=t
        c['both' if r and l else 'referenceOnly' if r else 'localOnly' if l else 'neither']+=1
    return {k:c[k] for k in ['both','referenceOnly','localOnly','neither']}
def losses(pairs,boot=False):
    a=[p['referenceLoss'] for p in pairs]; b=[p['localLoss'] for p in pairs]
    gap=[y-x for x,y in zip(a,b)]
    out={'pairs':len(pairs),'games':len({p['key'] for p in pairs}),'sourceLoss':dist(a),'localLoss':dist(b),'localMinusSourceLoss':dist(gap),
        'absoluteGap':dist([abs(x) for x in gap]),'spearman':spearman(a,b),
        'thresholdCounts':{str(t):threshold(pairs,t) for t in [.1,.2,.3]}}
    if boot:out['clusterBootstrapSigned']=bootstrap_game_means(pairs,lambda x:x['localLoss']-x['referenceLoss']);out['clusterBootstrapAbsolute']=bootstrap_game_means(pairs,lambda x:abs(x['localLoss']-x['referenceLoss']),SEED+1)
    return out
def style_score(source_rows, side, selection=None, initial_cp=15, sample_sd=False):
    # Covered source prefix only. Missing final is fine; interior gaps
    # prevent a style score, even if adjacent moves elsewhere can be measured.
    annotations=[r['annotation'] for r in source_rows]
    if annotations and annotations[-1] is None:annotations=annotations[:-1]
    if not annotations or any(v is None for v in annotations):return None,0
    values=[win(initial_cp)]+[win(a['cpForReference']) for a in annotations]
    n=len(annotations); width=clamp(n//10,2,8); windows=[values[i:i+width] for i in range(len(values)-width+1)]
    windows=[windows[0]]*(width-2)+windows
    assert len(windows)==n
    weights=[clamp((statistics.stdev(x) if sample_sd else statistics.pstdev(x)),.5,12) for x in windows]
    rows=[]
    for i in range(n):
        ply=i+1; col='white' if i%2==0 else 'black'
        if col!=side or (selection is not None and ply not in selection):continue
        before,after=values[i],values[i+1]
        loss=max(0,before-after if col=='white' else after-before)/100
        rows.append((accuracy(loss),weights[i]))
    if not rows:return None,0
    wm=sum(x*w for x,w in rows)/sum(w for x,w in rows)
    hm=0 if any(x==0 for x,w in rows) else len(rows)/sum(1/x for x,w in rows)
    return (wm+hm)/2,len(rows)
def main():
    frozen_path,ledger_path,out_path=map(pathlib.Path,sys.argv[1:])
    frozen_b=frozen_path.read_bytes(); assert hashlib.sha256(frozen_b).hexdigest()==FROZEN
    frozen=json.loads(frozen_b); assert frozen['selectionHash']==PIN
    recs=[json.loads(x) for x in ledger_path.read_text().splitlines() if x.strip()]
    expected={x['key']:x for x in frozen['selection']}; assert len(recs)==len(expected)==35
    assert len({x['key'] for x in recs})==35 and {x['key'] for x in recs}==set(expected)
    pairs=[]; sides=[]; coverage=collections.Counter(); glyphs=collections.defaultdict(collections.Counter); failures=0; resources=collections.Counter(); case_list=[]
    for g in recs:
        k=g['key']; spec=expected[k]
        assert g['selectionHash']==PIN and g['engineSHA']==ENGINE and g['nodes']==8000
        for name in ['month','pool','ratingBand','lengthBand','plies']:assert g[name]==spec[name]
        srows=g['sourceRows'];lrows=g['localRows'];assert len(srows)==g['plies']; assert len({r['ply'] for r in lrows})==len(lrows)
        s_by={r['ply']:r for r in srows}; l_by={r['ply']:r for r in lrows}
        assert set(s_by)==set(range(1,g['plies']+1));assert set(l_by)<=set(s_by)
        for i,r in s_by.items():
            assert r['side']==('white' if i%2 else 'black')
            if i==1:assert r['reference'] is None
        coverage['games']+=1;coverage['playedPlies']+=g['plies'];coverage['attemptedPlies']+=g['attempted'];coverage['localMeasuredPlies']+=len(lrows)
        coverage['localForcedPlies']+=sum(r['quality']['category']=='forced' for r in lrows)
        coverage['localUnclassifiedPlies']+=sum(r['quality']['category']=='unclassified' for r in lrows)
        coverage['localEligiblePlies']+=sum(r['quality']['accuracyEligible'] for r in lrows)
        coverage['sourceObservedPlies']+=sum(r['annotation'] is not None for r in srows)
        coverage['sourceAdjacentPairs']+=sum(r['reference'] is not None for r in srows)
        failures+=len(g['failures']);resources.update(g['resources'])
        gp=[]
        for i,r in s_by.items():
            l=l_by.get(i); r_eligible=r['reference'] is not None; l_eligible=l is not None and l['quality']['accuracyEligible']
            if r_eligible and not l_eligible: coverage['referenceOnlyPairs']+=1
            elif l_eligible and not r_eligible: coverage['localOnlyPairs']+=1
            elif not r_eligible and not l_eligible: coverage['neitherPair']+=1
            if not r_eligible or not l_eligible:continue
            prev=s_by[i-1]['annotation'];curr=r['annotation'];assert prev and curr
            q=l['quality']; assert q['expectedScoreLoss'] is not None
            p={'key':k,'ply':i,'side':r['side'],'month':g['month'],'pool':g['pool'],'ratingBand':g['ratingBand'],'lengthBand':g['lengthBand'],
               'referenceLoss':r['reference']['loss'],'localLoss':q['expectedScoreLoss'],'sourceKind':prev['kind']+'→'+curr['kind'],
               'sourceGlyph':r['sourceErrorGlyph'] or 'no-error-glyph','localCategory':q['category'],'localStatus':q['status']}
            glyphs[p['sourceGlyph']][p['localCategory']]+=1; pairs.append(p);gp.append(p)
            case_list.append({**p,'absoluteGap':abs(p['referenceLoss']-p['localLoss']),'sourceBefore':prev,'sourceAfter':curr,
               'scoringBest':l['scoringBest'],'scoringPlayed':l['scoringPlayed'],'evidenceSource':l['evidenceSource'],'scoringDepth':l['scoringDepth'],
               'legalMoveCount':l['legalMoveCount'],'finalLocalCategory':l['finalQuality']['category']})
        forced={r['ply'] for r in lrows if r['quality']['category']=='forced'}
        for side in ['white','black']:
            q=g['localSummary']['sides'][side]
            matched=[p for p in gp if p['side']==side]; ids={p['ply'] for p in matched}
            full,n=style_score(srows,side)
            zero,_=style_score(srows,side,initial_cp=0)
            sample,_=style_score(srows,side,sample_sd=True)
            match_ref,mn=style_score(srows,side,selection=ids)
            nonforced_ids={x['ply'] for x in srows if x['ply'] not in forced}
            nonforced,nf=style_score(srows,side,selection=nonforced_ids)
            a=[p['referenceLoss'] for p in matched]; b=[p['localLoss'] for p in matched]
            sides.append({'key':k,'side':side,'pool':g['pool'],'lengthBand':g['lengthBand'],'ratingBand':g['ratingBand'],
              'sourceStyleFull':full,'sourceStyleFullCount':n,'sourceStyleInitialZero':zero,'sourceStyleSampleSD':sample,
              'sourceStyleWithoutLocalForced':nonforced,'sourceStyleWithoutLocalForcedCount':nf,
              'sourceStyleMatched':match_ref,'sourceStyleMatchedCount':mn,'matched':len(matched),
              'sourceMatchedLossRMSAccuracy':100*(1-rms(a)) if a else None,
              'sourceMatchedLossMeanPreserved':100*(1-mean(a)) if a else None,
              'localMatchedLossRMSAccuracy':100*(1-rms(b)) if b else None,
              'localMatchedLossMeanPreserved':100*(1-mean(b)) if b else None,
              'localFullRMSAccuracy':q['accuracyRms'],'localFullScored':q['eligibleScoredPlies'],'totalOwnPlies':q['totalPlies'],
              'localForced':q['forcedPlies'],'localAccuracyCoverage':q['accuracyCoverage']['fraction']})
    coverage['matchedPairs']=len(pairs);assert coverage['matchedPairs']+coverage['referenceOnlyPairs']==coverage['sourceAdjacentPairs']
    assert coverage['matchedPairs']+coverage['localOnlyPairs']==coverage['localEligiblePlies']
    assert coverage['matchedPairs']+coverage['referenceOnlyPairs']+coverage['localOnlyPairs']+coverage['neitherPair']==coverage['playedPlies']
    def side_gap(x,a,b):
        values=[r[a]-r[b] for r in x if r[a] is not None and r[b] is not None]
        return {'signed':dist(values),'absolute':dist([abs(v) for v in values])}
    def side_stats(xs):
        return {'sides':len(xs),'fullLocalMinusRefStyle':side_gap(xs,'localFullRMSAccuracy','sourceStyleFull'),
            'matchedLocalMinusRefStyle':side_gap(xs,'localMatchedLossRMSAccuracy','sourceStyleMatched'),
            'matchedLocalMinusRefSameRMS':side_gap(xs,'localMatchedLossRMSAccuracy','sourceMatchedLossRMSAccuracy'),
            'fullRefForcedIncludedMinusExcluded':side_gap([r for r in xs if r['localForced']>0],'sourceStyleFull','sourceStyleWithoutLocalForced'),
            'referenceLegacy15MinusZero':side_gap(xs,'sourceStyleFull','sourceStyleInitialZero'),
            'referencePopulationMinusSampleSD':side_gap(xs,'sourceStyleFull','sourceStyleSampleSD'),
            'localAccuracyCoverage':dist([r['localAccuracyCoverage'] for r in xs if r['localAccuracyCoverage'] is not None]),
            'fewerThanFiveMatchedSides':sum(r['matched']<5 for r in xs)}
    out={'status':'all-frozen-games-attempted-not-all-plies-necessarily-scored','selectionHash':PIN,
       'scope':'Descriptive comparison of independently derived Lichess-style post-move source evals with actual bounded same-root OpenChess WDL measurements. Not official displayed accuracy, human win probability, causal attribution, rating or cheating assessment.',
       'coverage':dict(coverage),'engineFailures':failures,'resources':dict(resources),'primary':losses(pairs,True),
       'bySourceKind':{k:losses([p for p in pairs if p['sourceKind']==k]) for k in sorted({p['sourceKind'] for p in pairs})},
       'byLength':{k:losses([p for p in pairs if p['lengthBand']==k]) for k in sorted({p['lengthBand'] for p in pairs})},
       'byPool':{k:losses([p for p in pairs if p['pool']==k]) for k in sorted({p['pool'] for p in pairs})},
       'sourceGlyphVsLocalCategory':{k:dict(sorted(v.items())) for k,v in sorted(glyphs.items())},
       'gameStyle':side_stats(sides),'gameStyleByLength':{k:side_stats([s for s in sides if s['lengthBand']==k]) for k in sorted({s['lengthBand'] for s in sides})},
       'topAnonymousGaps':sorted(case_list,key=lambda x:(-x['absoluteGap'],x['key'],x['ply']))[:10],
       'sideSummaries':sides}
    out_path.write_text(json.dumps(out,indent=2,ensure_ascii=False,allow_nan=False)+'\n')
    print(json.dumps({'coverage':out['coverage'],'engineFailures':failures,'resources':out['resources'],'primary':out['primary'],'gameStyle':out['gameStyle']},indent=2))
if __name__=='__main__':
    if len(sys.argv)!=4:raise SystemExit('FROZEN_JSON PRIMARY_LEDGER OUT_JSON')
    main()

