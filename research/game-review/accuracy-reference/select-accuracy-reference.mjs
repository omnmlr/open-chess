/**
 * Research selector ONLY. No engine, network, model, or production UI work.
 * Usage: node select-accuracy-reference.mjs ROOT RAW_DIR OUTPUT_DIR
 * Archived source terms: https://database.lichess.org/ (CC0).
 * Retains only SHA-keyed source-frame locators and aggregate coverage, never
 * names, game IDs, FENs, PGNs, SAN, eval values or ratings in output.
 */
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const hash = v => createHash('sha256').update(v).digest('hex');
const jsonHash = v => hash(JSON.stringify(v));
const seed='openchess-annotated-reference-v1';
const months=[
  {month:'2026-07',compressed:'a7c5ec8f9070c8480f21e6e4d484ddc46bf9239316bc0e7f9b84ad60bb187b37',decoded:'f8627ed1c85cfe20113540080e4e5c1c1054ca840bdcc5328888ae472239a2f3'},
  {month:'2026-09',compressed:'ea2225ee27cabf15fb2a1aad3b71e5dea7f20fad53ab191aa192d4af0d5dec88',decoded:'cce009df6ddc441e7540fe332a9a8e957e1683cd8c479ca973d27ef8ae668aeb'},
  {month:'2026-11',compressed:'14c61c41022a47fbaef316d3452825ef16d89602c01ace5a22b815be741fc335',decoded:'98db2c233e0a9ba062279092a19be39038320ef1f818e8b31d5f88ac6e88d379'}
];
const pools=['blitz','rapid'];
const ratingBands=['600–1599','1600–2600'];
const lengthBands=['18–34','35–69','70–100'];
const who=s=>s.trim().toLowerCase();
const site=s=>s.replace('/game/','/');
const grade=s=>s.endsWith('??')?'blunder':s.endsWith('?!')?'inaccuracy':s.endsWith('?')?'mistake':null;
export function extractAnnotations(block,game){
  const sep=block.indexOf('\n\n');
  if(sep<0)throw Error('No movetext');
  const parts=block.slice(sep+2), toks=[...parts.matchAll(/\{[^}]*\}|[^\s{}]+/g)].map(x=>x[0]);
  if(toks.join('').length!==parts.replace(/\s/g,'').length+toks.filter(t=>t.startsWith('{')).reduce((a,t)=>a+(t.length-t.replace(/\s/g,'').length),0))throw Error('Malformed comment token');
  let ply=0,last=-1;const rows=[];
  for(const t of toks){
    if(t.startsWith('{')){
      if(last<0)continue;
      const n=(t.match(/\[%eval/g)??[]).length;
      if(!n)continue;
      const m=/\[%eval\s+(#[+-]?\d+|[+-]?\d+(?:\.\d{1,2})?)\s*\]/.exec(t);
      if(n!==1||!m||rows[last].value!==null)throw Error('Ambiguous eval tag');
      rows[last].value=m[1];continue;
    }
    if(/^\d+\.+$/.test(t))continue;
    if(/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)){last=-1;continue;}
    const san=t.replace(/^\d+\.(?:\.\.)?/,'').replace(/[!?]+$/,'');
    if(san!==game.plies[ply]?.san)throw Error('Source SAN does not align with legal replay');
    rows.push({value:null,sourceErrorGlyph:grade(t)});last=ply++;
  }
  if(rows.length!==game.plies.length)throw Error('Annotation/replay length mismatch');
  return rows;
}
export async function selectReference(root,rawDir){
  const {framePgn,parseFrame}=await import(pathToFileURL(join(resolve(root),'src/history.mjs')));
  const priorPath=join(root,'research/game-review/evidence/selection.json');
  const priorBytes=readFileSync(priorPath),prior=JSON.parse(priorBytes);
  const priorKeys=new Set(prior.selection.map(x=>x.key)),priorPlayers=new Set(),datasets=[],seenPlayers=new Set(),seenGames=new Set(),selected=[],counts={};
  for(const m of months){
    const z=readFileSync(join(rawDir,m.month+'.partial.zst')), bytes=readFileSync(join(rawDir,m.month+'.raw.pgn'));
    if(z.length!==1048576||hash(z)!==m.compressed||hash(bytes)!==m.decoded)throw Error('Pinned source mismatch: '+m.month);
    const data=bytes.toString('utf8'),frames=framePgn(data),blocks=data.split(/(?=^\[Event )/m).filter(x=>x.startsWith('[Event '));
    if(frames.length!==blocks.length)throw Error('Source frame alignment failed');
    for(const p of prior.selection.filter(x=>x.month===m.month)){
      const h=frames[p.sourceFrame]?.headers;
      if(!h||hash(prior.seed+'-game:'+site(h.Site))!==p.key)throw Error('Prior frame identity mismatch');
      priorPlayers.add(who(h.White));priorPlayers.add(who(h.Black));
    }
    datasets.push({month:m.month,frames,blocks});
  }
  if(priorKeys.size!==367||priorPlayers.size!==734)throw Error('Prior disjoint cohort changed');
  for(const {month,frames,blocks} of datasets){
    const t={rawFrames:frames.length,metadataEligible:0,sourceAnnotationsEligible:0,invalidReplayOrAlignment:0,missingInteriorExclusions:0,priorIdentityRejected:0,priorGameRejected:0,cells:{}};
    counts[month]=t;
    const byCell=new Map();
    for(let i=0;i<frames.length;i++){
      const f=frames[i],h=f.headers,block=blocks[i],pool=/^Rated (Blitz|Rapid)(?:\s|$)/i.exec(h.Event??'')?.[1].toLowerCase();
      if(!pool||f.bad||!(/^https:\/\/lichess\.org\/(?:game\/)?[A-Za-z0-9]{8}$/.test(h.Site??''))||!h.White||!h.Black||!h.UTCDate?.startsWith(month.replace('-','.'))||
        !/^\d{3,4}$/.test(h.WhiteElo??'')||!/^\d{3,4}$/.test(h.BlackElo??'')||!/^(1-0|0-1|1\/2-1\/2)$/.test(h.Result??'')||h.Termination==='Abandoned'||h.Termination==='Rules infraction'||h.SetUp==='1'||h.FEN||
        /\[(?:White|Black)Title "BOT"\]/.test(block)||!block.includes('[%eval'))continue;
      const rates=[+h.WhiteElo,+h.BlackElo];if(rates.some(r=>r<600||r>2600)||Math.abs(rates[0]-rates[1])>400)continue;
      const participants=[who(h.White),who(h.Black)];
      if(participants[0]===participants[1])continue;
      if(priorKeys.has(hash(prior.seed+'-game:'+site(h.Site)))){t.priorGameRejected++;continue;}
      if(participants.some(v=>priorPlayers.has(v))){t.priorIdentityRejected++;continue;}
      t.metadataEligible++;
      let game, annotations;
      try{game=parseFrame(f,'lichess');if(!game.complete||game.plies.length<18||game.plies.length>100)continue;annotations=extractAnnotations(block,game);}
      catch{t.invalidReplayOrAlignment++;continue;}
      // Across all moves, no interior missing post-position evaluation. A
      // missing final source annotation is allowed, but never back-filled.
      if(annotations.slice(0,-1).some(a=>a.value===null)){t.missingInteriorExclusions++;continue;}
      const n=game.plies.length, mean=(rates[0]+rates[1])/2;
      const ratingBand=mean<1600?ratingBands[0]:ratingBands[1],lengthBand=n<35?lengthBands[0]:n<70?lengthBands[1]:lengthBands[2];
      const cell=pool+':'+ratingBand+':'+lengthBand,key=hash(seed+'-game:'+site(h.Site)),rank=hash(seed+'-rank:'+month+':'+key);
      const entry={month,pool,ratingBand,lengthBand,key,rank,participants,sourceFrame:i,game,annotations};
      byCell.set(cell,[...(byCell.get(cell)??[]),entry]);t.sourceAnnotationsEligible++;
    }
    for(const pool of pools)for(const ratingBand of ratingBands)for(const lengthBand of lengthBands){
      const cell=pool+':'+ratingBand+':'+lengthBand,candidates=(byCell.get(cell)??[]).sort((a,b)=>a.rank.localeCompare(b.rank));
      const c=t.cells[cell]={available:candidates.length,selected:0,disjointRejected:0};
      for(const x of candidates){
        if(seenGames.has(x.key)||x.participants.some(p=>seenPlayers.has(p))){c.disjointRejected++;continue;}
        seenGames.add(x.key);for(const p of x.participants)seenPlayers.add(p);
        selected.push(x);c.selected=1;break; // exactly one per cell; leave a vacancy if unavailable.
      }
    }
  }
  const rows=selected.map(({key,month,pool,ratingBand,lengthBand,sourceFrame,game,annotations})=>({
    key,month,pool,ratingBand,lengthBand,sourceFrame,plies:game.plies.length,sourceAnnotatedPlies:annotations.filter(a=>a.value!==null).length,
    sourceFirstPlyHasNoInitialEvaluation:true,sourceLastPlyMissing:annotations.at(-1).value===null
  }));
  const manifest={version:1,seed,source:'Lichess standard rated CC0 retained prefixes; exact post-move eval tags, White POV',
    analysisOfficialSources:{lilaCommit:'9cf06b07014e8f741ede548dca4be8625cac5f98',accuracyBlob:'a46b4e6d9d80a100c2a617db8bbc558bcec918d5',scalachessCommit:'4bba46262eeac56734b1037f63e802aeaab13146',evaluationBlob:'e318e5ed9218140b37c344796592b18955d0e04d',legacyInitialBlob:'c1b8ddc029bb6361a631200b597a0cdd72c211ab'},
    sourceHashes:months,priorSelectionSHA256:hash(priorBytes),priorGamesExcluded:priorKeys.size,priorDistinctPlayersExcluded:priorPlayers.size,
    selectionRule:'One deterministic SHA-ranked legal standard rated completed game per month/pool/rating-band/length-band cell; no backfill. Ratings each 600–2600, absolute gap<=400; annotation on each played ply except optional missing final. No explicit bots, abandoned, infraction or custom starts. Globally disjoint participants and games, including 367 pilot games / 734 persons.',
    cellsPlanned:months.length*pools.length*ratingBands.length*lengthBands.length,selectedGames:rows.length,selectedDistinctPlayers:seenPlayers.size,
    plannedPlies:rows.reduce((n,r)=>n+r.plies,0),sourceAnnotatedPlies:rows.reduce((n,r)=>n+r.sourceAnnotatedPlies,0),expectedPrimaryAdjacentPairs:rows.reduce((n,r)=>n+r.sourceAnnotatedPlies-1,0),
    counts,selection:rows,selectionHash:jsonHash(rows)};
  return {manifest,selected};
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(new URL(import.meta.url).pathname)){
 const [root,rawDir,out]=process.argv.slice(2);
 if(!root||!rawDir||!out)throw Error('Usage: ROOT RAW_DIR OUT_DIR');
 const {manifest}=await selectReference(root,rawDir);
 mkdirSync(out,{recursive:true});writeFileSync(join(out,'selection.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({games:manifest.selectedGames,players:manifest.selectedDistinctPlayers,plies:manifest.plannedPlies,annotations:manifest.sourceAnnotatedPlies,adjacentPairs:manifest.expectedPrimaryAdjacentPairs,selectionHash:manifest.selectionHash,vacant:manifest.cellsPlanned-manifest.selectedGames}));
}
