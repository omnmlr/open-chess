import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {assessSaturationScalar} from './wdl-saturation-evidence.mjs';

const receipt=readFileSync(new URL('./accuracy-reference/primary.jsonl.gz',import.meta.url));
assert.equal(createHash('sha256').update(receipt).digest('hex'),'55db8ea53b92c003f43fe48f38341e22d5ce738004f4cd39756f7626b1583fd1');
const tally=(o,k)=>o[k]=(o[k]??0)+1;
const out={games:0,scoredRows:0,screenedRows:0,priorGate:{},dispositions:{},flags:{},flaggedGrade:{},flaggedGlyph:{},flaggedSource:{},indexRange:{}};
for(const line of gunzipSync(receipt).toString().trim().split('\n')){
  const {localRows,sourceRows}=JSON.parse(line);
  out.games++;
  const source=new Map(sourceRows.map(r=>[r.ply,r.sourceErrorGlyph??'none-observed']));
  for(const r of localRows){
    out.scoredRows++;
    if(!r.quality.accuracyEligible||r.quality.category==='best'||r.quality.status!=='classified'){
      tally(out.priorGate,r.quality.category==='best'?'returned-best':r.quality.status);continue;
    }
    out.screenedRows++;
    const a=assessSaturationScalar({side:r.side,best:r.scoringBest,played:r.scoringPlayed});
    tally(out.dispositions,a.status);
    if(!a.evidence)continue;
    const {tail,scoreIndexLoss}=a.evidence;
    tally(out.flags,tail);
    tally(out.flaggedGrade,tail+':'+r.quality.category);
    tally(out.flaggedGlyph,tail+':'+(source.get(r.ply)??'row-missing'));
    tally(out.flaggedSource,r.evidenceSource);
    const range=out.indexRange[tail]??[1,0];out.indexRange[tail]=[Math.min(range[0],scoreIndexLoss),Math.max(range[1],scoreIndexLoss)];
  }
}
console.log(JSON.stringify(out,null,2));
