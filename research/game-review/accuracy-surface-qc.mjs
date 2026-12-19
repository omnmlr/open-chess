// Offline research gate. Surface labels never imply producer mode.
const surfaces = new Set(['history', 'walkthrough']);
const modes = new Set(['quick','full']);
const known = x => typeof x==='string' && x.length>0 && x.length<=128 && x!=='unknown';

// Coordinates are half units of the last displayed decimal at scale 10^-6.
// Use conservative closed endpoints: this rules out only disjoint intervals
// even if the tie-breaking rule is unknown. Support display precision 0–6.
export function roundedInterval(display) {
  const m=typeof display==='string'&&/^(0|[1-9]\d{0,2})(?:\.(\d{1,6}))?$/.exec(display);
  if(!m) return null;
  const frac=m[2]??'';
  const value=Number(m[1]+frac);
  const factor=10**(6-frac.length);
  const center=2*value*factor, max=200_000_000;
  return center>max ? null : [Math.max(0,center-factor),Math.min(max,center+factor)];
}

export function accuracySurfaceQc(rows) {
  const groups=new Map();
  let quarantined=0,validRows=0;
  for(const r of rows) {
    const interval=roundedInterval(r?.display);
    // Context and mode are independent provenance claims, obtained prior to joining.
    if(!interval||!surfaces.has(r.surface)||!modes.has(r.mode)||
      ![r.fixture,r.inputProfile,r.producerVersion].every(known)||
      !['white','black'].includes(r.side)||r.rounding!=='nearest') { quarantined++;continue; }
    const key=JSON.stringify([r.fixture,r.side,r.inputProfile,r.producerVersion,r.mode]);
    const g=groups.get(key)??new Map();
    const state=g.get(r.surface)??{low:0,high:200_000_000};
    g.set(r.surface,{low:Math.max(state.low,interval[0]),high:Math.min(state.high,interval[1])});
    groups.set(key,g);validRows++;
  }
  let comparablePairs=0,infeasiblePairs=0,unresolvedPairs=0,withinSurfaceConflicts=0;
  for(const g of groups.values()){
    if([...g.values()].some(({low,high})=>low>high)){withinSurfaceConflicts++;continue;}
    const h=g.get('history'), w=g.get('walkthrough');
    if(!h||!w) continue;
    comparablePairs++;
    if(Math.max(h.low,w.low)>Math.min(h.high,w.high))infeasiblePairs++;
    else unresolvedPairs++;
  }
  return {validRows,quarantined,comparablePairs,infeasiblePairs,unresolvedPairs,withinSurfaceConflicts};
}
