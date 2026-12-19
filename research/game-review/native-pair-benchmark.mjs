import {createHash} from 'node:crypto';

const hex = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const uci = x => typeof x === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(x);
const positiveInt = x => Number.isSafeInteger(x) && x > 0;

// Root must come from trusted full legal replay, not be inferred from a FEN
// displayed by the host. The same board can have different repetition history.
export function rootDigest(startFen, prefix) {
  if (typeof startFen !== 'string' || !startFen.length || !Array.isArray(prefix) || !prefix.every(uci))
    throw TypeError('invalid replay receipt');
  return createHash('sha256').update(JSON.stringify([startFen, prefix])).digest('hex');
}

function cp(line, mover) {
  const sc = line?.score;
  if (!sc || sc.kind !== 'cp' || sc.bound !== 'exact' || !Number.isSafeInteger(sc.value) ||
      !['white','black'].includes(sc.perspective)) return null;
  const value = sc.perspective === mover ? sc.value : -sc.value;
  return value === 0 ? 0 : value;
}

function moverWdl(w, mover) {
  if (!w || w.units !== 'per-mille' || !['white','black'].includes(w.perspective)) return null;
  const {win,draw,loss} = w;
  if (![win,draw,loss].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1000) || win+draw+loss!==1000)
    return null;
  return w.perspective === mover ? [win,draw,loss] : [loss,draw,win];
}

export function benchmarkPair({root, mover, playedUci, best, played, provenance, sameReturnedMove=false} = {}) {
  const omit = reason => ({ok:false,reason});
  if (!hex(root)||!['white','black'].includes(mover)||!uci(playedUci)||!provenance||
      !hex(provenance.engineSha256)||!hex(provenance.networkSha256)||!hex(provenance.profileSha256)) return omit('unknown-provenance');
  if (!best||!played||best.root!==root||played.root!==root||
      !uci(best.uci)||played.uci!==playedUci) return omit('wrong-root-or-move');
  if ([best,played].some(line=>['engineSha256','networkSha256','profileSha256'].some(k=>line.provenance?.[k]!==provenance[k]))) return omit('mismatched-search-provenance');
  if ((best.uci===playedUci)!==sameReturnedMove) return omit('incoherent-reused-choice');
  if (!positiveInt(best.depth)||best.depth<5||best.depth!==played.depth) return omit('unmatched-depth');
  const a=cp(best,mover), b=cp(played,mover);
  if(a===null||b===null) return omit('non-exact-centipawns');
  if(b>a||(sameReturnedMove&&a!==b)) return omit('unstable-or-incoherent-order');
  const aw=moverWdl(best.wdl,mover),bw=moverWdl(played.wdl,mover);
  const units = w => w && 2*w[0]+w[1];
  const u = units(aw), v = units(bw);
  if (u!==null&&v!==null&&(v>u||(sameReturnedMove&&u!==v))) return omit('incoherent-wdl-order');
  const wdlLossUnits = u===null||v===null ? null : u-v;
  return {ok:true,version:1,root,mover,depth:best.depth,provenance:{
    engineSha256:provenance.engineSha256,networkSha256:provenance.networkSha256,
    profileSha256:provenance.profileSha256,
  },cp:[a,b],wdl:aw&&bw?[aw,bw]:null,wdlLossUnits,
  saturated:wdlLossUnits===0&&a>b&&(u===0||u===2000)};
}
