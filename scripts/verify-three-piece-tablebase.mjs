/* Independent Node query path compared with direct Python Syzygy probes. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {probeThreePieceEndgame} from '../src/local-three-piece-tablebase.mjs';
const checks=JSON.parse(readFileSync(process.argv[2],'utf8'));
const manifestBytes=readFileSync(new URL('../data/endgames/manifest.json',import.meta.url));
const manifest=JSON.parse(manifestBytes);
assert.equal(checks.sourceManifestSha256,createHash('sha256').update(manifestBytes).digest('hex'));
assert.equal(checks.sourcePayloadSha256,manifest.payloadSha256);
const counts={},started=performance.now();let positions=0,candidates=0;
for(const c of checks.checks){
  const actual=probeThreePieceEndgame({fen:c.fen,permitted:true});
  assert.equal(actual.status,'available',c.fen);
  assert.equal(actual.wdl5AtZero,c.wdl,c.fen);assert.equal(actual.dtz50Rounded,c.dtz,c.fen);
  assert.equal(actual.coverage.completeReferenceMoveMap,true,c.fen);
  const map=Object.fromEntries(actual.moves.map(m=>[m.uci,{wdl:m.wdl5AtZeroAfterMove,dtz:m.dtz50RoundedAfterMove}]));
  assert.deepEqual(map,c.moves,c.fen);
  const preserving=Object.keys(c.moves).filter(m=>-c.moves[m].wdl===c.wdl).sort();
  assert.deepEqual([...actual.referencePreservingMoves].sort(),preserving,c.fen);
  positions++;candidates+=Object.keys(c.moves).length;
  const key=c.material+'-'+c.strongColor;counts[key]=(counts[key]??0)+1;
}
console.log(JSON.stringify({kind:'three-piece-native-reference-crosscheck-v1',seed:checks.seed,samplePerMaterial:checks.samplePerMaterial,
  payloadSha256:manifest.payloadSha256,compressedBytes:manifest.compressedBytes,canonicalCounts:manifest.counts,
  testedPositions:positions,testedLegalChildEntries:candidates,counts,allRootWdlDtzAndChildMapsMatch:true,elapsedMs:Math.round(performance.now()-started),
  boundary:'Compared native Node lookup against direct pinned Python Syzygy WDL50/DTZ50 reader. Randomized legal starting orientations including both strong-side colors; not proof of arbitrary larger tablebases or current nonzero-clock outcome.'},null,2));
