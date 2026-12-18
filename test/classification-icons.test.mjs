import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readdirSync,readFileSync} from 'node:fs';
const root=new URL('../',import.meta.url),directory=new URL('assets/classifications/',root);
test('standalone original icons and both embedded resources share one generated SVG path system',()=>{
 execFileSync(process.execPath,['scripts/sync-classification-icons.mjs','--check'],{cwd:root});
 const names=readdirSync(directory).filter(s=>s.endsWith('.svg'));
 for(const category of ['brilliant','great','best','excellent','good','inaccuracy','mistake','miss','blunder','forced','book','tricky','unclassified','not-reviewed','unknown'])assert.ok(names.includes(category+'.svg'));
 for(const name of names){const svg=readFileSync(new URL(name,directory),'utf8');assert.match(svg,/viewBox="0 0 32 32"/);assert.match(svg,/<circle/);assert.match(svg,/<path/);assert.doesNotMatch(svg,/<image|<use|<text|<script|href=/i);}
});
