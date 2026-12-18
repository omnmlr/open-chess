#!/usr/bin/env python3
"""Independent read-only reconstruction of the frozen 367-game pilot.

No new model/parameters, no broad-cohort access, no per-player output, no
production dependency. Uses closed-form standardized/weighted ridge and
separately implemented categorical likelihood/interval/cluster calculations;
scikit-learn supplies the identical frozen gradient/isotonic algorithms only.
Run on decompressed artifacts from research/game-review/evidence, with the
optional three exact decoded/compressed source-prefix files for header audit.
"""
import os
os.environ.setdefault('OMP_NUM_THREADS','1')
os.environ.setdefault('OPENBLAS_NUM_THREADS','1')
os.environ.setdefault('MKL_NUM_THREADS','1')
import sys, json, hashlib, math, re
from pathlib import Path
from collections import Counter, defaultdict
import numpy as np
import sklearn
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.isotonic import IsotonicRegression

SEED=20261218
BANDS=['600–1199','1200–1599','1600–1999','2000–2600']
POOLS=['blitz','rapid']
FILES={'2026-07':'f8627ed1c85cfe20113540080e4e5c1c1054ca840bdcc5328888ae472239a2f3',
       '2026-09':'cce009df6ddc441e7540fe332a9a8e957e1683cd8c479ca973d27ef8ae668aeb',
       '2026-11':'98db2c233e0a9ba062279092a19be39038320ef1f818e8b31d5f88ac6e88d379'}

def digest(b): return hashlib.sha256(b).hexdigest()
def rounded(x,d=4): return round(float(x),d)
def readlines(p): return [json.loads(line) for line in p.read_text().splitlines() if line.strip()]
def close(a,b,tol=.00011):
    if a is None or b is None: assert a is b
    elif abs(float(a)-float(b))>tol: raise AssertionError(f'Mismatch: {a} != {b}')
def band(x): return BANDS[sum(x>=c for c in (1200,1600,2000))]
def length(n): return 'short' if n<30 else 'middle' if n<80 else 'long'
def rms(x): return np.sqrt(np.dot(x,x)/len(x))
def picks(n,start):
    plies=list(range(start,n+1,2))
    if len(plies)<=16: return plies
    # Exact positive JS-style nearest index, including endpoints.
    return [plies[(2*k*(len(plies)-1)+15)//30] for k in range(16)]

def source_header_audit(manifest,outcomes,root):
    if root is None:return {'checked':False}
    handles=set();keys=set();ranges={};counts=Counter();hashes={}
    for period in manifest['periods']:
        m=period['month'];b=(root/(m+'.partial.zst')).read_bytes();raw=(root/(m+'.raw.pgn')).read_bytes()
        assert len(b)==1048576 and digest(b)==period['sha'] and digest(raw)==FILES[m]
        hashes[m]={'compressed':digest(b),'decoded':digest(raw)}
        # Parse Event-led source headers independently, ignoring movetext.
        frames=[];headers=None;in_headers=False
        for line in raw.decode('utf-8').splitlines():
            if line.startswith('[Event '):
                headers={};frames.append(headers);in_headers=True
            if headers is None or not in_headers:continue
            match=re.fullmatch(r'\[(\w+) "(.*)"\]',line)
            if match:headers[match[1]]=match[2]
            elif not line.strip():in_headers=False
        times=[]
        for s in [r for r in manifest['selection'] if r['month']==m]:
            h=frames[s['sourceFrame']]
            assert re.match('^Rated '+s['pool']+r'(?:\s|$)',h['Event'],re.I)
            assert h['UTCDate'].startswith(m.replace('-','.')) and h['Result']==outcomes[s['key']]
            assert [int(h['WhiteElo']),int(h['BlackElo'])]==s['ratings']
            assert h.get('Termination') not in ('Abandoned','Rules infraction') and h.get('SetUp')!='1' and 'FEN' not in h
            k=digest((manifest['seed']+'-game:'+h['Site'].replace('/game/','/',1)).encode())
            assert k==s['key'] and k not in keys;keys.add(k)
            names=[h['White'].strip().lower(),h['Black'].strip().lower()]
            assert names[0]!=names[1] and all(n and n not in handles for n in names)
            handles.update(names);times.append(h['UTCDate']+' '+h['UTCTime']);counts[s['split']+'/'+s['pool']]+=1
        ranges[m]={'first':min(times),'last':max(times),'selected':len(times)}
    assert len(handles)==2*len(keys)==manifest['globalDistinctPlayers']
    return {'checked':True,'selectedGames':len(keys),'distinctNormalizedHandles':len(handles),'sourceRanges':ranges,
            'splitPoolCounts':dict(counts),'sourceHashes':hashes,'independentHeaderOnly':True}

def validate(manifest,games,repeats,labels):
    selection=manifest['selection'];by={x['key']:x for x in selection};pinned=set(by)
    assert len(selection)==len(by)==len(games)==367 and set(g['key'] for g in games)==pinned
    assert len({(s['month'],s['sourceFrame']) for s in selection})==len(selection)
    assert digest(json.dumps(selection,separators=(',',':'),ensure_ascii=False).encode())==manifest['selectionHash']
    assert labels['selectionHash']==manifest['selectionHash'] and set(labels['results'])==pinned
    period_split={x['month']:x['split'] for x in manifest['periods']}
    for s in selection:
        assert s['split']==period_split[s['month']] and s['pool'] in POOLS
        assert 18<=s['plies']<=150 and s['length']==length(s['plies'])
        assert all(600<=x<=2600 for x in s['ratings']) and abs(s['ratings'][0]-s['ratings'][1])<=400
        assert band(sum(s['ratings'])/2)==s['band']
    actual_repeat=set()
    for pool in POOLS:
        for group in ['short','middle','long']:
            actual_repeat.update(sorted(s['key'] for s in selection if s['split']=='test' and s['pool']==pool and s['length']==group)[:4])
    assert len(repeats)==len(actual_repeat)==24 and {g['key'] for g in repeats}==actual_repeat
    counts=Counter(); depths=Counter(); statuses=Counter(); covered=0
    for group,nodes in ((games,8000),(repeats,32000)):
        for g in group:
            sel=by[g['key']]
            assert all(g[k]==sel[k] for k in ('split','month','pool','band','ratings','length','plies'))
            assert g['nodes']==nodes and g['selectionHash']==manifest['selectionHash'] and g['engineSha']==manifest['engineSha'] and g['scoringSourceSha']==manifest['scoringSourceSha']
            selected=sorted(picks(g['plies'],1)+picks(g['plies'],2));assert selected==g['selectedPlies']
            receipts=g['receipts']; measured=[r['ply'] for r in receipts]
            assert len(measured)==len(set(measured)) and set(measured)<=set(selected)
            # No failed selected moves in this particular persisted pilot.
            assert not g['failures'] and measured==selected
            assert g['coverage']['analyzedPlies']==len(measured)
            for r in receipts:
                p=r['ply'];legal=r['legalMoveCount'];loss=r['expectedScoreLoss'];best=r['bestExpectedScore'];category=r['category']
                assert r['side']==('white' if p%2 else 'black') and isinstance(legal,int) and legal>=1
                if group is games:statuses[r['status']]+=1
                if r['accuracyEligible']:
                    assert isinstance(loss,(float,int)) and 0<=loss<=1 and legal>1
                    assert abs(round(loss*2000)-loss*2000)<1e-7
                    if best is not None:
                        assert isinstance(best,(float,int)) and 0<=best<=1 and -1e-9<=best-loss<=1+1e-9
                        assert abs(round(best*2000)-best*2000)<1e-7
                    else:assert category=='best' and loss==0 and r['status']=='same-returned-choice-no-exact-wdl'
                    if category=='best':assert loss==0
                    elif category=='excellent':assert 0<=loss<=.02
                    elif category=='good':assert .02<loss<=.05
                    elif category=='inaccuracy':assert .05<loss<=.10
                    elif category=='mistake':assert .10<loss<=.20
                    elif category=='blunder':assert loss>.20
                    elif category=='miss':assert best>=.65 and loss>=.10
                    else:raise AssertionError('unexpected eligible quality: '+category)
                    if group is games:
                        counts['scoreable']+=1;counts['absolute' if best is not None else 'relativeOnly']+=1
                else:assert category in ('forced','unclassified') and loss is None
                if category=='forced':assert legal==1
                if legal==1:assert category=='forced'
                if group is games:
                    counts[category]+=1;counts['measured']+=1
                    if r['qualitySource']=='common-exact-frame':depths[r['scoringDepth']]+=1
            # Recompute the numerical aggregate on each side independently.
            for seat in ['white','black']:
                rr=[x for x in receipts if x['side']==seat];valid=[x for x in rr if x['accuracyEligible']]
                agg=g['accuracy'][seat];assert agg['eligibleScoredPlies']==len(valid)
                assert agg['forcedPlies']==sum(x['category']=='forced' for x in rr)
                if valid:
                    ls=np.array([x['expectedScoreLoss'] for x in valid]);close(100*(1-rms(ls)),agg['accuracyRms'],.005000001)
                    close(100*(1-np.mean(ls)),agg['meanExpectedScorePreserved'],.005000001)
                else:assert agg['accuracyRms'] is None and agg['meanExpectedScorePreserved'] is None
    return {'receiptCounts':dict(counts),'statusCounts':dict(statuses),'primaryCommonExactDepthRange':[min(depths),max(depths)],
            'primaryCommonExactDepthMedian':float(np.median([d for d,n in depths.items() for _ in range(n)])),
            'repeatPlanExactlyMatched':True,'selectionHashVerified':True,'allSelectedNativeReceiptsPresent':True}

def sample_sides(games):
    result=[]
    for g in games:
        for i,seat in enumerate(['white','black']):
            chosen=[x for x in g['selectedPlies'] if x%2==1-i]
            rr=[r for r in g['receipts'] if r['side']==seat];eligible=[r for r in rr if r['accuracyEligible']]
            potential=len(chosen)-sum(r['category']=='forced' for r in rr)
            competitive=[r for r in eligible if r['bestExpectedScore'] is not None and .2<=r['bestExpectedScore']<=.8]
            n=len(eligible)
            item={'g':g['key'],'pool':g['pool'],'split':g['split'],'rating':g['ratings'][i],'opponent':g['ratings'][1-i],
                  'band':band(g['ratings'][i]),'length':g['length'],'accepted':n>=8 and potential>0 and n/potential>=.60 and len(competitive)>=3}
            if item['accepted']:
                losses=np.array([r['expectedScoreLoss'] for r in eligible]);mid=np.array([r['expectedScoreLoss'] for r in competitive]);
                item['features']=[losses.mean(),rms(losses),sum(r['category']=='best' for r in eligible)/n,
                  np.mean(losses>=.10),np.mean(losses>.20),mid.mean(),rms(mid),
                  np.mean([math.log1p(r['legalMoveCount']) for r in eligible]),len(mid)/n]
                item['moves']=[(('unknown' if r['bestExpectedScore'] is None else 'competitive' if .2<=r['bestExpectedScore']<=.8 else 'lopsided',
                                 'early' if r['ply']<=20 else 'later','few' if r['legalMoveCount']<=12 else 'many'),
                                np.searchsorted([0,.02,.05,.10,.20,1],r['expectedScoreLoss'],side='left')) for r in eligible]
            result.append(item)
    return result

def y_rating(rows): return np.array([r['rating'] for r in rows],dtype=float)
def mat(rows,inds):return np.array([[r['features'][i] for i in inds] for r in rows],dtype=float)
def weighted_ridge(train_x,labels,alpha,weights=None,standard=False):
    # Independent closed-form ridge with an unpenalized intercept.
    w=np.ones(len(labels)) if weights is None else np.asarray(weights)
    cx=np.average(train_x,axis=0,weights=w);cy=np.average(labels,weights=w)
    z=train_x-cx
    scale=np.sqrt(np.mean(z*z,axis=0)) if standard else np.ones(z.shape[1]);scale[scale==0]=1
    z=z/scale
    coef=np.linalg.solve(z.T@(w[:,None]*z)+alpha*np.eye(z.shape[1]),z.T@(w*(labels-cy)))
    return lambda X: (X-cx)/scale@coef+cy

def categorical(train):
    # Separate implementation of the frozen per-side-smoothed category
    # model. No evaluation labels enter the distribution or priors.
    local={};pooled={};band_ratings={b:[] for b in BANDS}
    for row in train:
        b=row['band'];band_ratings[b].append(row['rating']);w=1/len(row['moves'])
        for ctx,cat in row['moves']:
            local.setdefault((b,ctx),np.repeat(.5,6))[cat]+=w
            pooled.setdefault(ctx,np.ones(6))[cat]+=w
    pri=np.array([len(band_ratings[b])+1 for b in BANDS],dtype=float);pri/=pri.sum()
    centers=np.array([np.median(band_ratings[b]) if band_ratings[b] else v for b,v in zip(BANDS,[900,1400,1800,2300])])
    def pred(rows):
        out=[]
        for r in rows:
            log=np.log(pri.copy());strength=min(8,len(r['moves'])/2)/len(r['moves'])
            for ctx,cat in r['moves']:
                glob=pooled.get(ctx,np.ones(6));glob=glob/glob.sum()
                vals=np.array([local.get((b,ctx),np.repeat(.5,6))+2*glob for b in BANDS])
                log+=strength*np.log(vals[:,cat]/vals.sum(axis=1))
            post=np.exp(log-log.max());post/=post.sum();out.append(post@centers)
        return np.array(out)
    return pred

def group_bootstrap_rating(rows,model,median):
    diff=np.abs(median-y_rating(rows))-np.abs(model-y_rating(rows));group=defaultdict(list)
    for row,x in zip(rows,diff):group[row['g']].append(x)
    keys=sorted(group);samples=np.random.default_rng(SEED).integers(len(keys),size=(1000,len(keys)))
    sums=np.array([sum(group[k]) for k in keys]);sizes=np.array([len(group[k]) for k in keys]);rep=sums[samples].sum(axis=1)/sizes[samples].sum(axis=1)
    return np.quantile(rep,[.025,.975])

def rating_audit(manifest,games,reported):
    sides=sample_sides(games);out=[]
    for pool in POOLS:
        keys=sorted((s['key'] for s in manifest['selection'] if s['pool']==pool and s['split']=='validation'),key=lambda k:digest(('validation-halves:'+k).encode()))
        selkeys=set(keys[::2]);calkeys=set(keys[1::2]);assert len(selkeys)==len(calkeys)==20 and not selkeys&calkeys
        poolrows=[r for r in sides if r['pool']==pool];good=[r for r in poolrows if r['accepted']]
        train=[r for r in good if r['split']=='train'];val=[r for r in good if r['g'] in selkeys];cal=[r for r in good if r['g'] in calkeys];test=[r for r in good if r['split']=='test']
        partitions=[set(r['g'] for r in rr) for rr in [train,val,cal,test]]
        assert not any(partitions[i]&partitions[j] for i in range(4) for j in range(i+1,4))
        labels=y_rating(train);families={'pool-median':lambda rows:np.full(len(rows),np.median(labels))}
        for name,inds in [('ridge-mean-loss',[0]),('ridge-rms-loss',[1]),('ridge-detailed-evidence',list(range(9)))]:
            fit=weighted_ridge(mat(train,inds),labels,10,standard=True)
            families[name]=lambda rows,fn=fit,ii=inds:fn(mat(rows,ii))
        families['categorical-move-evidence']=categorical(train)
        boost=HistGradientBoostingRegressor(max_iter=80,learning_rate=.05,max_depth=3,min_samples_leaf=12,l2_regularization=5,random_state=SEED)
        boost.fit(mat(train,range(9)),labels);families['gradient-detailed-evidence']=lambda rows:boost.predict(mat(rows,range(9)))
        mae=lambda rows,p:np.mean(abs(p-y_rating(rows)))
        validation={name:rounded(mae(val,fn(val))) for name,fn in families.items()}
        win=min(families,key=lambda key:validation[key]);predict=families[win]
        pred=predict(test);base=families['pool-median'](test)
        by_cal=defaultdict(list)
        for r,e in zip(cal,np.abs(predict(cal)-y_rating(cal))):by_cal[r['g']].append(e)
        maxima=sorted(max(vals) for vals in by_cal.values());rank=math.ceil((len(maxima)+1)*.90);assert rank<=len(maxima)
        half=maxima[rank-1];covers=np.abs(pred-y_rating(test))<=half;group=defaultdict(list)
        for r,c in zip(test,covers):group[r['g']].append(bool(c))
        ci=group_bootstrap_rating(test,pred,base);a=next(p for p in reported['pools'] if p['pool']==pool)
        assert a['selected']==win;assert all(validation[v['name']]==v['validation']['mae'] for v in a['validationCandidates'])
        assert [a['splitCounts'][k] for k in ['trainEligible','validationSelectionEligible','validationCalibrationEligible','testEligible']]==list(map(len,[train,val,cal,test]))
        close(mae(test,pred),a['testMetric']['mae']);close(mae(test,base),a['poolMedianBaseline']['mae'])
        close(half,a['interval']['halfWidth']);close(2*half,a['interval']['medianWidth']);close(np.mean(covers),a['interval']['individualCoverage']);close(np.mean([all(v) for v in group.values()]),a['interval']['jointGameCoverage'])
        for l,r in zip(ci,a['sampledGameClusterBootstrapMaEImprovement95']):close(l,r)
        for field,val_expected in [('medianAbsoluteError',np.median(abs(pred-y_rating(test)))),('rmse',rms(pred-y_rating(test))),('bias',np.mean(pred-y_rating(test))),('p90AbsoluteError',np.quantile(abs(pred-y_rating(test)),.9))]:close(val_expected,a['testMetric'][field])
        worst={}
        for field,report_key in [('band','ownBand'),('length','length')]:
            for name,rpt in a['testSubgroups'][report_key].items():
                ix=[i for i,x in enumerate(test) if x[field]==name];assert len(ix)==rpt['n']
                if ix:close(mae([test[i] for i in ix],pred[ix]),rpt['mae'])
                if len(ix)>=10:worst[f'{report_key}/{name}']=rpt['mae']
        opp=np.array([r['opponent'] for r in test]);close(mae(test,opp),a['contextualOpponentRatingBaselineNotForPerformanceModel']['mae'])
        out.append({'pool':pool,'trainSides':len(train),'selectionSides':len(val),'calibrationSides':len(cal),'testSides':len(test),'allTestSides':sum(r['split']=='test' for r in poolrows),
          'validationGameOverlap':len(selkeys&calkeys),'allEligibleGamePartitionsDisjoint':True,'validationMAE':validation,'selected':win,'testGames':len(group),
          'testMAE':rounded(mae(test,pred)),'testMedianBaselineMAE':rounded(mae(test,base)),
          'improvementFraction':rounded((mae(test,base)-mae(test,pred))/mae(test,base)),
          'matchedSampleGameBootstrap95':list(map(rounded,ci)),'calibrationGames':len(maxima),'residualOrderStatistic':rank,
          'intervalHalfWidth':rounded(half),'intervalWidth':rounded(2*half),'individualCoverage':rounded(np.mean(covers)),
          'jointGameCoverage':rounded(np.mean([all(v) for v in group.values()])),
          'opponentContextBaselineMAE':rounded(mae(test,opp)),'subgroupsTenOrMoreMAE':worst})
    return out

def depth_audit(games,repeats,reported):
    original={g['key']:g for g in games};pairs=[];side_changes=[];by_group=defaultdict(list)
    for hi in repeats:
        lo=original[hi['key']];assert lo['selectedPlies']==hi['selectedPlies']
        low={r['ply']:r for r in lo['receipts']};high={r['ply']:r for r in hi['receipts']};assert set(low)==set(high)
        local=[(low[k],high[k]) for k in sorted(low)];assert all(a['side']==b['side'] for a,b in local)
        pairs.extend(local);by_group[hi['pool']+'/'+hi['length']].extend(local)
        for side in ['white','black']:
            valid=[(a,b) for a,b in local if a['side']==side and a['accuracyEligible'] and b['accuracyEligible']]
            if valid:side_changes.append(100*abs(rms(np.array([a['expectedScoreLoss'] for a,b in valid]))-rms(np.array([b['expectedScoreLoss'] for a,b in valid]))))
    def stats(rows):
        valid=[(a,b) for a,b in rows if a['accuracyEligible'] and b['accuracyEligible']]
        shifts=np.array([abs(a['expectedScoreLoss']-b['expectedScoreLoss']) for a,b in valid]);transition=Counter(a['category']+'→'+b['category'] for a,b in valid)
        s1=sum(a['expectedScoreLoss']>.20 for a,b in valid);s2=sum(b['expectedScoreLoss']>.20 for a,b in valid);both=sum(a['expectedScoreLoss']>.20 and b['expectedScoreLoss']>.20 for a,b in valid)
        return {'matchedReceipts':len(rows),'scoreableBoth':len(valid),'lowNodeScoreable':sum(a['accuracyEligible'] for a,b in rows),
          'highNodeScoreable':sum(b['accuracyEligible'] for a,b in rows),'lowNodeOnlyScoreable':sum(a['accuracyEligible'] and not b['accuracyEligible'] for a,b in rows),
          'highNodeOnlyScoreable':sum(b['accuracyEligible'] and not a['accuracyEligible'] for a,b in rows),'categoryAgreementAmongJointlyScored':rounded(np.mean([a['category']==b['category'] for a,b in valid])),
          'meanAbsoluteLossChange':rounded(shifts.mean()),'medianAbsoluteLossChange':rounded(np.median(shifts)),'p90AbsoluteLossChange':rounded(np.quantile(shifts,.9)),
          'fractionLossChangeAbove10ExpectedPoints':rounded(np.mean(shifts>.10)),'severeLossAbove20Points':{'lowNode':s1,'highNode':s2,'both':both,'agreementOfSevereLowAtHigh':rounded(both/s1) if s1 else None,'agreementOfSevereHighAtLow':rounded(both/s2) if s2 else None},'categoryTransitions':dict(transition)}
    summary=stats(pairs);a=reported['depthRepeat']
    assert all(v==a[k] for k,v in summary.items())
    subgroup={g:stats(r) for g,r in sorted(by_group.items())}
    assert subgroup==a['subgroups']
    matched={'sides':len(side_changes),'mean':rounded(np.mean(side_changes)),'median':rounded(np.median(side_changes)),
             'p90':rounded(np.quantile(side_changes,.9)),'max':rounded(max(side_changes))}
    assert matched==a['matchedSideAccuracyRmsAbsoluteChange']
    return {'games':len(repeats),**summary,'matchedSideAccuracyRmsAbsoluteChange':matched,'allSubgroupStatsMatch':True}

def outcome_audit(games,labels,reported):
    by=defaultdict(list)
    for g in games:
        white={'1-0':1.,'0-1':0.,'1/2-1/2':.5}[labels[g['key']]]
        valid=[r for r in g['receipts'] if r['accuracyEligible'] and r['bestExpectedScore'] is not None]
        for r in valid:
            i=0 if r['side']=='white' else 1
            p=r['bestExpectedScore']-r['expectedScoreLoss'];assert -1e-9<=p<=1+1e-9
            by[(g['pool'],g['split'])].append((g['key'],min(1.,max(0.,p)),white if i==0 else 1-white,1/len(valid),g['ratings'][i]-g['ratings'][1-i],r['ply']))
    assert sum(map(len,by.values()))==reported['observations']
    out=[]
    for pool in POOLS:
        train,val,test=[by[(pool,x)] for x in ['train','validation','test']]
        def arrays(rows):
            a=np.array([x[1:] for x in rows]);return a[:,0],a[:,1],a[:,2],a[:,3],a[:,4]
        for rows in (train,val,test):
            weights=defaultdict(float)
            for r in rows:weights[r[0]]+=r[3]
            assert all(abs(x-1)<1e-9 for x in weights.values())
        def f(rows):
            p,_,_,diff,ply=arrays(rows);q=p.clip(.001,.999)
            return np.column_stack((p,np.clip(np.log(q/(1-q))/6,-1.2,1.2),diff/400,np.log1p(ply)/5))
        p,y,w,_,_=arrays(train);iso=IsotonicRegression(y_min=0,y_max=1,out_of_bounds='clip').fit(p,y,sample_weight=w)
        ridge=weighted_ridge(f(train),y,1,weights=w)
        models={'constant-half':lambda rr:np.full(len(rr),.5),'stockfish-selfplay':lambda rr:arrays(rr)[0],
                'isotonic-calibration':lambda rr:iso.predict(arrays(rr)[0]),'ridge-context':lambda rr:np.clip(ridge(f(rr)),0,1)}
        def metrics(rows,pred):
            _,y,w,_,_=arrays(rows);return {'weightedSquaredError':rounded(np.average((pred-y)**2,weights=w),5),
                  'weightedMeanAbsoluteError':rounded(np.average(abs(pred-y),weights=w),5)}
        val_scores={k:metrics(val,fn(val)) for k,fn in models.items()};win=min(models,key=lambda k:val_scores[k]['weightedSquaredError'])
        actual=next(p for p in reported['pools'] if p['pool']==pool);assert win==actual['selected']
        for k,s in val_scores.items():assert all(v==actual['validationCandidates'][k][m] for m,v in s.items())
        test_scores={k:metrics(test,fn(test)) for k,fn in models.items()}
        for k,s in test_scores.items():assert all(v==actual['heldOutMetrics'][k][m] for m,v in s.items())
        p,y,w,_,_=arrays(test);pred=models[win](test);group=defaultdict(float)
        for r,d,weight in zip(test,(p-y)**2-(pred-y)**2,w):group[r[0]]+=d*weight
        values=np.array([group[k] for k in sorted(group)]);draw=np.random.default_rng(SEED).integers(len(values),size=(1000,len(values)))
        ci=np.quantile(values[draw].mean(axis=1),[.025,.975]);assert list(map(lambda x:rounded(x,5),ci))==actual['sampledGameClusterBootstrapSquaredErrorImprovement95']
        bins=[]
        for mask in [p<.1,p>=.9]:bins.append({'weightedPredicted':rounded(np.average(p[mask],weights=w[mask]),5),'weightedObserved':rounded(np.average(y[mask],weights=w[mask]),5)})
        for ours,rpt in zip(bins,[actual['stockfishCalibrationBins'][0],actual['stockfishCalibrationBins'][-1]]):assert all(v==rpt[k] for k,v in ours.items())
        out.append({'pool':pool,'selected':win,'testGames':len(group),'testObservations':len(test),'gameTotalWeightOne':True,
                    'rawMetrics':test_scores['stockfish-selfplay'],'selectedMetrics':test_scores[win],
                    'sampledGameClusterBootstrapSquaredErrorImprovement95':list(map(lambda x:rounded(x,5),ci)),
                    'extremeRawBins':bins})
    return out

def main():
    root=Path(sys.argv[1]);raw=Path(sys.argv[2]) if len(sys.argv)>2 else None
    files=['selection.json','primary.jsonl','depth-repeat.jsonl','evaluation.json','outcome-labels.json','outcome-evaluation.json']
    manifest=json.loads((root/files[0]).read_text());games=readlines(root/files[1]);repeats=readlines(root/files[2]);reported=json.loads((root/files[3]).read_text());labels=json.loads((root/files[4]).read_text());outcomes=json.loads((root/files[5]).read_text())
    result={'schema':1,'numpy':np.__version__,'sklearn':sklearn.__version__,'artifactSHA256':{f:digest((root/f).read_bytes()) for f in files},
      'sourceAudit':source_header_audit(manifest,labels['results'],raw),'receiptAudit':validate(manifest,games,repeats,labels),
      'rating':rating_audit(manifest,games,reported),'depth':depth_audit(games,repeats,reported),'outcome':outcome_audit(games,labels['results'],outcomes),
      'scope':'Frozen 367-game pilot only; no new predictors, tuning, future/broad holdout access, or population-level inference.'}
    print(json.dumps(result,indent=2,ensure_ascii=False,allow_nan=False))
if __name__=='__main__':main()
