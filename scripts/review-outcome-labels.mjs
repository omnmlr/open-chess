/** Resolve observed final outcomes for the exact fixed CC0 review sample.
 * These human outcomes are held-out research labels only. Never use them as
 * features for the intrinsic rating-label experiment or claim an unplayed
 * alternative's outcome was observed. No names, raw PGN or source links saved.
 */
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {framePgn,parseFrame} from '../src/history.mjs';
const [rawDir,artifactDir]=process.argv.slice(2);
if(!rawDir||!artifactDir)throw Error('Usage: RAW_DIR ARTIFACT_DIR');
const digest=v=>createHash('sha256').update(v).digest('hex');
const m=JSON.parse(readFileSync(join(artifactDir,'selection.json'),'utf8'));
if(digest(JSON.stringify(m.selection))!==m.selectionHash)throw Error('Selection hash mismatch');
const decodedSha = {
  '2026-07':'f8627ed1c85cfe20113540080e4e5c1c1054ca840bdcc5328888ae472239a2f3',
  '2026-09':'cce009df6ddc441e7540fe332a9a8e957e1683cd8c479ca973d27ef8ae668aeb',
  '2026-11':'98db2c233e0a9ba062279092a19be39038320ef1f818e8b31d5f88ac6e88d379'
};
const results={};
for(const spec of m.periods) {
  const prefix=readFileSync(join(rawDir,spec.month+'.partial.zst'));
  if(prefix.length!==1048576||digest(prefix)!==spec.sha)throw Error('Invalid source prefix');
  const bytes=readFileSync(join(rawDir,spec.month+'.raw.pgn'));
  if(digest(bytes)!==decodedSha[spec.month])throw Error('Mismatched decoded prefix: '+spec.month);
  const raw=bytes.toString('utf8');
  const frames=framePgn(raw);
  for(const s of m.selection.filter(x=>x.month===spec.month)){
    const f=frames[s.sourceFrame];
    const key=digest(m.seed+'-game:'+f.headers.Site.replace('/game/','/'));
    if(key!==s.key||results[key])throw Error('Invalid selected frame or duplicate');
    const g=parseFrame(f,'lichess');
    if(!g.complete||g.plies.length!==s.plies)throw Error('Incomplete or different game');
    results[key]=g.result;
  }
}
if(Object.keys(results).length!==m.selection.length)throw Error('Missing outcome labels');
writeFileSync(join(artifactDir,'outcome-labels.json'),JSON.stringify({selectionHash:m.selectionHash,results},null,2)+'\n');
console.log('Resolved '+Object.keys(results).length+' exact completed-game outcomes; no private data saved.');
