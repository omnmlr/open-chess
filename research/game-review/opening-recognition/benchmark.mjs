import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [repo,...files]=process.argv.slice(2);
if(!repo||!files.length)throw Error('Usage: node benchmark.mjs REPO PGN...');
const {identifyOpening,findOpenings}=await import(pathToFileURL(resolve(repo,'src/openings.mjs')));
const {Chess}=await import(pathToFileURL(resolve(repo,'node_modules/chess.js/dist/esm/chess.js')));
const hash=s=>createHash('sha256').update(s).digest('hex');
const pools=['Bullet','Blitz','Rapid','Classical','UltraBullet'];
const norm=s=>s.normalize('NFKC').toLowerCase().trim();
const pinnedInputPrefixes={
  '2026-07':'f8627ed1c85cfe20113540080e4e5c1c1054ca840bdcc5328888ae472239a2f3',
  '2026-09':'cce009df6ddc441e7540fe332a9a8e957e1683cd8c479ca973d27ef8ae668aeb',
  '2026-11':'98db2c233e0a9ba062279092a19be39038320ef1f818e8b31d5f88ac6e88d379'
};
const rows=[],input=[];
for(const file of files){
  const raw=readFileSync(file,'utf8'),month=file.match(/\d{4}-\d{2}/)?.[0]??'unknown';
  if(hash(raw)!==pinnedInputPrefixes[month])throw Error('Unrecognized input prefix hash for '+month);
  const blocks=raw.split(/(?=^\[Event )/m).filter(x=>x.startsWith('[Event '));
  const strata=new Map();
  for(let i=0;i<blocks.length;i++){
    const block=blocks[i], tag=k=>block.match(new RegExp('^\\['+k+' "([^"]*)"\\]$','m'))?.[1];
    const pool=pools.find(p=>tag('Event')?.startsWith('Rated '+p+' '));
    const eco=tag('ECO'),opening=tag('Opening'),result=tag('Result');
    if(!pool||!eco?.match(/^[A-E]\d\d$/)||!opening||!['1-0','0-1','1/2-1/2'].includes(result)||tag('FEN')||tag('Variant')&&!['Standard','Chess'].includes(tag('Variant')))continue;
    const movetext=block.replace(/^\[.*\]\s*$/gm,'').trim();
    if(!movetext.endsWith(result))continue;
    if(!strata.has(pool))strata.set(pool,new Map());
    const ecos=strata.get(pool); if(!ecos.has(eco))ecos.set(eco,[]);
    ecos.get(eco).push({month,pool,eco,opening,movetext,order:hash(month+':'+pool+':'+i)});
  }
  input.push({month,prefixSha256:hash(raw),bytes:Buffer.byteLength(raw),candidateRecords:blocks.length,eligibleByPool:Object.fromEntries([...strata].map(([p,ecos])=>[p,[...ecos.values()].reduce((n,a)=>n+a.length,0)]))});
  for(const ecos of strata.values()){
    const lists=[...ecos.values()].map(a=>a.sort((a,b)=>a.order.localeCompare(b.order))).sort((a,b)=>a[0].order.localeCompare(b[0].order));
    const chosen=[];
    for(let round=0;chosen.length<48&&lists.some(a=>a.length>round);round++){
      for(const a of lists){if(chosen.length>=48)break;if(a[round])chosen.push(a[round]);}
    }
    rows.push(...chosen);
  }
}
const results=[],errors={};
let source=null;
for(const x of rows){
  try{
    const b=new Chess();
    // Full legal parsing of already selected completed movetext with names/tags removed.
    b.loadPgn(x.movetext.replace(/{[^}]*}/g,' '));
    const moves=b.history({verbose:true}).map(m=>m.from+m.to+(m.promotion??''));
    if(!moves.length)throw Error('empty');
    const analyses={};
    for(const limit of [30,32,64]){
      const prefix=moves.slice(0,limit);
      const start=performance.now(), r=identifyOpening({moves:prefix});
      const ms=performance.now()-start,latest=r.latest;
      source=r.source;
      analyses[limit]={eco:latest?.primary.eco??null,name:latest?.primary.name??null,ply:latest?.ply??null,ms,
        transposition:!!latest&&latest.primary.moves.join(' ')!==prefix.slice(0,latest.ply).join(' '),canonical:latest?.primary.moves??null};
    }
    const exactProviderName=findOpenings({query:x.opening,limit:50}).matches.filter(m=>norm(m.name)===norm(x.opening)&&m.eco===x.eco).length;
    results.push({...x,movetext:undefined,moves:moves.slice(0,64),analyses,exactProviderName});
  }catch(e){const reason=e.name+":"+String(e.message).slice(0,140);errors[reason]=(errors[reason]??0)+1;}
}
const summarize=rs=>{
  const n=rs.length, limits={};
  for(const l of [30,32,64]){
    const ts=rs.map(r=>r.analyses[l].ms).sort((a,b)=>a-b), q=p=>Math.round((ts[Math.floor((ts.length-1)*p)]??0)*1000)/1000;
    limits[l]={recognized:rs.filter(r=>r.analyses[l].eco).length,ecoAgreement:rs.filter(r=>r.analyses[l].eco===r.eco).length,
      nameAgreement:rs.filter(r=>r.analyses[l].name&&norm(r.analyses[l].name)===norm(r.opening)).length,
      bothAgreement:rs.filter(r=>r.analyses[l].eco===r.eco&&norm(r.analyses[l].name)===norm(r.opening)).length,
      transposed:rs.filter(r=>r.analyses[l].transposition).length,latencyMs:{median:q(.5),p95:q(.95),max:q(1)}};
  }
  return {n,distinctEco:new Set(rs.map(r=>r.eco)).size,pinnedExactProviderRows:rs.filter(r=>r.exactProviderName).length,limits};
};
const grouping=field=>Object.fromEntries([...new Set(results.map(r=>r[field]))].sort().map(k=>[k,summarize(results.filter(r=>r[field]===k))]));
const disagree=results.filter(r=>r.analyses[32].eco!==r.eco||norm(r.analyses[32].name??'')!==norm(r.opening))
  .sort((a,b)=>a.order.localeCompare(b.order));
const examples=disagree.slice(0,12).map(r=>({month:r.month,pool:r.pool,provider:{eco:r.eco,name:r.opening,exactPinnedRow:!!r.exactProviderName},reference:Object.fromEntries([30,32,64].map(l=>[l,{eco:r.analyses[l].eco,name:r.analyses[l].name,ply:r.analyses[l].ply}])),legalPrefix:r.moves.slice(0,Math.min(32,Math.max(8,(r.analyses[32].ply??0)+2))),canonical:r.analyses[32].canonical}));
const capEffects=results.filter(r=>r.analyses[30].name!==r.analyses[32].name||r.analyses[32].name!==r.analyses[64].name);
console.log(JSON.stringify({kind:'opening-recognition-public-prefix-audit-v1',selection:'Up to 48 records per month and rated pool, one per ECO per round; deterministic ordinal SHA-256 ranks; full legal parse then bounded reference recognition. Nonrepresentative diversity sample.',corpusProvenance:{publisher:'Lichess public rated standard database',license:'CC0-1.0',licenseReference:'https://database.lichess.org/',archivePattern:'https://database.lichess.org/standard/lichess_db_standard_rated_YYYY-MM.pgn.zst',scope:'Already-local decompressed partial prefixes; no retrieval performed.'},input,source,selected:rows.length,errors,overall:summarize(results),byMonth:grouping('month'),byPool:grouping('pool'),capChanged:capEffects.length,disagreements:disagree.length,examples},null,2));
