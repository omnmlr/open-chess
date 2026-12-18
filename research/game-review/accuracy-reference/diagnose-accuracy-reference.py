#!/usr/bin/env python3
"""Post-primary descriptive diagnostic: change only probability transform,
compare matched exact cp→cp subgroup, no model fitting or new engine calls.
Invocation: python3 diagnose-accuracy-reference.py PRIMARY_LEDGER DIAGNOSTIC_JSON
"""
import collections, hashlib, json, math, pathlib, statistics, sys
PIN='0195a24effcc54878b5125d77a4bd2b3c8e6e95ebe970da2efda4fd4245adcbd'
def wp(cp):return 100/(1+math.exp(-.00368208*max(-1000,min(1000,cp))))
def stats(gaps):
    return {'n':len(gaps),'meanSignedPercentagePoints':100*statistics.fmean(gaps),'meanAbsolutePercentagePoints':100*statistics.fmean(abs(x) for x in gaps)}
def main():
    path,out=map(pathlib.Path,sys.argv[1:]); raw=path.read_bytes()
    rows=[json.loads(x) for x in raw.splitlines()]; assert len(rows)==35==len({x['key'] for x in rows});assert all(g['selectionHash']==PIN for g in rows)
    m=[]; candidates=[]; opts=collections.Counter()
    for g in rows:
        s={x['ply']:x for x in g['sourceRows']}
        for l in g['localRows']:
            i=l['ply'];r=s[i];q=l['quality']
            if not r['reference'] or not q['accuracyEligible']:continue
            prev=s[i-1]['annotation'];curr=r['annotation'];b=l['scoringBest']['score'];a=l['scoringPlayed']['score']
            assert b['perspective']==a['perspective']==l['side'];opts['matched']+=1
            if b['kind']==a['kind']=='cp' and b['bound']==a['bound']=='exact' and prev['kind']==curr['kind']=='cp':
                rc=r['reference']['loss'];lc=max(0,wp(b['value'])-wp(a['value']))/100;wdl=q['expectedScoreLoss'];m.append((rc,lc,wdl))
            if r['sourceErrorGlyph']=='blunder' and q['category'] in ('best','excellent'):
                candidates.append({'referenceMinusLocalLoss':r['reference']['loss']-q['expectedScoreLoss'],'key':g['key'],'ply':i,'referenceLoss':r['reference']['loss'],'localLoss':q['expectedScoreLoss'],'sourceBefore':prev,'sourceAfter':curr,'scoringBest':l['scoringBest'],'scoringPlayed':l['scoringPlayed'],'localCategory':q['category']})
    out.write_text(json.dumps({'status':'supplemental-descriptive-post-primary-not-a-new-hypothesis-test','selectionHash':PIN,'ledgerSHA256':hashlib.sha256(raw).hexdigest(),
      'scope':'Same matched exact cp→cp source and exact local same-root cp subgroup. Transforms are not estimates of the same physical probability; input values arise from different engine histories/budgets.',
      'matchedAll':opts['matched'],'exactCpPairSubgroup':len(m),
      'sameLogisticOnLocalCpMinusSourceCp':stats([y-x for x,y,z in m]),
      'localWDLMinusLocalCpLogistic':stats([z-y for x,y,z in m]),
      'totalLocalWDLMinusSourceCpLogistic':stats([z-x for x,y,z in m]),
      'sourceBlunderGlyphLocalBestOrExcellent':len(candidates),
      'topSourceBlunderGlyphLocalBestOrExcellent':sorted(candidates,key=lambda x:(-x['referenceMinusLocalLoss'],x['key'],x['ply']))[:3]},indent=2)+'\n')
if __name__=='__main__':
    if len(sys.argv)!=3:raise SystemExit('PRIMARY_LEDGER DIAGNOSTIC_JSON')
    main()

