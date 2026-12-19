import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TextDecoder } from 'node:util';
import { framePgn, parseFrame } from '../../src/history.mjs';
import { careerTimeClass } from '../../src/career-clocks.mjs';

const SOURCE='https://database.lichess.org/';
const SHA=/^[a-f0-9]{64}$/;
const MONTH=/^\d{4}-(?:0[1-9]|1[0-2])$/;
const PHASES=['train','calibration','heldout'];
const POOLS=['blitz','rapid'];
const BANDS=['600-1199','1200-1599','1600-1999','2000-2600'];
const hash=(v)=>createHash('sha256').update(v).digest('hex');
const WINDOW_BYTES=16*1024*1024, TOTAL_BYTES=64*1024*1024, FRAME_BYTES=64*1024, MAX_FRAMES=12000;
const MAX_CANDIDATES_PER_CELL=128, MAX_WINDOWS=6;
const username=/^[A-Za-z0-9_-]{2,30}$/;
const site=/^https:\/\/lichess\.org\/(?:game\/)?([A-Za-z0-9]{8})$/;
const event=/^Rated (Blitz|Rapid) (?:game|tournament(?: https:\/\/lichess\.org\/(?:tournament|swiss)\/[A-Za-z0-9]{8})?)$/i;
const roles=new Map(PHASES.map((p,i)=>[p,i]));
const compare=(a,b)=>a<b?-1:a>b?1:0;
const splitCounts=()=>({requested:0,selected:0,unfilled:0});
const decode=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false});

function checkManifest(manifest){
  if(!manifest||manifest.source!==SOURCE||manifest.license!=='CC0-1.0'||
     typeof manifest.seed!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(manifest.seed)||
     !Number.isInteger(manifest.perCell)||manifest.perCell<1||manifest.perCell>25||
     !Array.isArray(manifest.windows)||manifest.windows.length<3||manifest.windows.length>MAX_WINDOWS)throw Error('Invalid bounded CC0 manifest.');
  let priorMonth='',priorPhase=-1;
  for(const w of manifest.windows){
    if(!w||typeof w.month!=='string'||!MONTH.test(w.month)||w.month<=priorMonth||
       !roles.has(w.split)||roles.get(w.split)<priorPhase||typeof w.sha256!=='string'||!SHA.test(w.sha256))
       throw Error('Expect unique chronological months, pinned decoded SHA-256 and chronological split boundaries.');
    priorMonth=w.month;priorPhase=roles.get(w.split);
  }
  if(new Set(manifest.windows.map(w=>w.split)).size!==3)throw Error('Each split requires at least one whole source window.');
}
function increment(obj,key){obj[key]=(obj[key]??0)+1;}
function goodDate(date,month){
  if(typeof date!=='string'||!/^\d{4}\.\d{2}\.\d{2}$/.test(date)||date.slice(0,7).replace('.','-')!==month)return false;
  const iso=date.replaceAll('.','-'),ts=Date.parse(iso);
  return Number.isFinite(ts)&&new Date(ts).toISOString().slice(0,10)===iso;
}
function candidate(block,month){
  let frames;
  try{frames=framePgn(block);}catch{return {reject:'malformed-frame'};}
  if(frames.length!==1||frames[0].bad)return {reject:'malformed-frame'};
  const frame=frames[0],h=frame.headers;
  const siteId=site.exec(h.Site??'')?.[1],pool=event.exec(h.Event??'')?.[1]?.toLowerCase();
  if(!siteId)return {reject:'missing-provider-id'};
  if(!pool)return {reject:'not-target-rated-pool'};
  if(careerTimeClass({source:'pgn',headers:h}).name!==pool)return {reject:'time-control-pool-mismatch'};
  if(!goodDate(h.UTCDate,month))return {reject:'outside-source-window'};
  if(!username.test(h.White??'')||!username.test(h.Black??''))return {reject:'missing-player-identity'};
  const players=[h.White.toLowerCase(),h.Black.toLowerCase()];
  if(players[0]===players[1])return {reject:'same-player'};
  if(h.FEN||h.SetUp||h.Variant&&!['standard','normal','chess'].includes(h.Variant.toLowerCase()))return {reject:'nonstandard-start'};
  const header=block.split(/\r?\n\s*\r?\n/,1)[0];
  if(/^\[(?:White|Black)Title\s+"BOT"\s*\]/mi.test(header))return {reject:'bot-title'};
  if(/abandoned|rules infraction/i.test(h.Termination??''))return {reject:'source-excluded-termination'};
  if(!['1-0','0-1','1/2-1/2'].includes(h.Result))return {reject:'unfinished-or-missing-result'};
  if(!/^\d{3,4}$/.test(h.WhiteElo??'')||!/^\d{3,4}$/.test(h.BlackElo??''))return {reject:'missing-rating'};
  const rates=[+h.WhiteElo,+h.BlackElo];
  if(rates.some(r=>r<600||r>2600))return {reject:'rating-outside-range'};
  // Lichess dump syntax bounds SAN/number tokens before expensive replay.
  if(frame.moves.length>361)return {reject:'movetext-budget'};
  let game;
  try{game=parseFrame(frame,'lichess');}catch{return {reject:'illegal-replay'};}
  if(!game.complete)return {reject:'unfinished-or-missing-result'};
  if(game.plies.length<8||game.plies.length>160)return {reject:'length-outside-range'};
  const mean=(rates[0]+rates[1])/2,band=BANDS[mean<1200?0:mean<1600?1:mean<2000?2:3];
  return {siteId,players,pool,band,plies:game.plies.length};
}

/** Framing for known Lichess dump serialization, not a general PGN iterator.
 * Hashes the whole bounded local file while retaining at most one raw frame.
 * Structural overrun fails the entire run rather than treating partial data as complete.
 */
async function scan(opened,w,ledger,onFrame){
  const sha=createHash('sha256');
  let carry=Buffer.alloc(0),block=[],blockBytes=0,localBytes=0,ordinal=0,brace=false,variation=0;
  const eventStart=Buffer.from('[Event ');
  const emit=()=>{
    if(!block.length)return;
    if(++ledger.frames>MAX_FRAMES)throw Error('Run frame budget exceeded; reduce the bounded source inputs.');
    onFrame(decode.decode(Buffer.concat(block,blockBytes)),++ordinal);
    block=[];blockBytes=0;
  };
  const line=(bytes)=>{
    const top=!brace&&variation===0;
    const startsGame=top&&bytes.subarray(0,eventStart.length).equals(eventStart);
    if(startsGame)emit();
    if(!block.length&&!startsGame){
      if(bytes.toString('utf8').trim())throw Error('Expected Lichess dump framing starting with [Event ...].');
      return;
    }
    blockBytes+=bytes.length;
    if(blockBytes>FRAME_BYTES)throw Error('Input frame exceeds byte bound.');
    block.push(bytes);
    // Lichess headers are complete single lines. A bracket, brace or
    // parenthesis in a tag value does not start a movetext context.
    if(top&&/^\s*\[/.test(bytes.toString('utf8')))return;
    if(!brace&&bytes[0]===37)return; // PGN percent escape (column zero).
    for(const ch of bytes){
      if(brace){if(ch===125)brace=false;continue;}
      if(ch===59)break; // PGN semicolon comment to end of line.
      if(ch===123)brace=true;
      else if(ch===40)variation++;
      else if(ch===41&&variation)variation--;
    }
  };
  for await(const raw of opened){
    if(!Buffer.isBuffer(raw))throw Error('Expected a byte stream.');
    sha.update(raw);localBytes+=raw.length;ledger.bytes+=raw.length;
    if(localBytes>WINDOW_BYTES||ledger.bytes>TOTAL_BYTES||raw.length>WINDOW_BYTES)throw Error('Decoded input exceeds bounded byte budget.');
    let at=0,end;
    while((end=raw.indexOf(10,at))!==-1){
      const part=raw.subarray(at,end+1);
      if(carry.length+part.length>FRAME_BYTES)throw Error('Input line exceeds byte bound.');
      line(carry.length?Buffer.concat([carry,part]):part);
      carry=Buffer.alloc(0);at=end+1;
    }
    if(carry.length+raw.length-at>FRAME_BYTES)throw Error('Input line exceeds byte bound.');
    if(at<raw.length)carry=Buffer.concat([carry,raw.subarray(at)]);
  }
  if(carry.length)line(carry);
  // No safe resynchronization when a later Event could be comment/variation text.
  if(brace||variation)throw Error('Unclosed PGN comment or variation makes source framing ambiguous.');
  emit();
  if(!ordinal)throw Error('Decoded source window has no framed games.');
  if(sha.digest('hex')!==w.sha256)throw Error('Decoded input SHA-256 does not match the pinned manifest.');
  return {localBytes,ordinal};
}
export async function acquireLicensedBenchmark(manifest,openWindow){
  checkManifest(manifest);
  if(typeof openWindow!=='function')throw TypeError('Provide a bounded local archive reader.');
  const windows=[],windowStats=[],ledger={frames:0,bytes:0},seenGames=new Set();
  for(const w of manifest.windows){
    const counts={}, cells=new Map(POOLS.flatMap(pool=>BANDS.map(band=>[pool+':'+band,
      {pool,band,candidates:[],available:0,shortlistDrops:0,playerOverlapExamined:0,selected:0}])));
    const coverage=await scan(await openWindow(w),w,ledger,(block,ordinal)=>{
      const x=candidate(block,w.month);
      if(x.reject){increment(counts,x.reject);return;}
      if(seenGames.has(x.siteId)){increment(counts,'duplicate-provider-game');return;}
      seenGames.add(x.siteId);
      const cell=cells.get(x.pool+':'+x.band), rank=hash(JSON.stringify([manifest.seed,w.month,x.siteId]));
      cell.available++;
      cell.candidates.push({rank,ordinal,players:x.players,plies:x.plies});
      cell.candidates.sort((a,b)=>compare(a.rank,b.rank)||a.ordinal-b.ordinal);
      if(cell.candidates.length>Math.min(MAX_CANDIDATES_PER_CELL,manifest.perCell*8)){
        cell.candidates.pop();cell.shortlistDrops++;
      }
    });
    windows.push({window:w,cells});
    windowStats.push({month:w.month,split:w.split,decodedSha256:w.sha256,decodedBytes:coverage.localBytes,
      inputFrames:coverage.ordinal,rejections:counts,cells:[]});
  }
  const selected=[],selectedPlayers=new Set(),rolesTotal=Object.fromEntries(PHASES.map(p=>[p,splitCounts()]));
  // Reserve evaluation sets first, with stable chronological/cell tie order.
  for(const split of [...PHASES].reverse())for(const {window:w,cells} of windows.filter(x=>x.window.split===split)){
    const receipt=windowStats.find(x=>x.month===w.month);
    for(const cell of cells.values()){
      rolesTotal[split].requested+=manifest.perCell;
      for(const c of cell.candidates){
        if(cell.selected>=manifest.perCell)break;
        if(c.players.some(p=>selectedPlayers.has(p))){cell.playerOverlapExamined++;continue;}
        for(const p of c.players)selectedPlayers.add(p);
        cell.selected++;rolesTotal[split].selected++;
        selected.push({month:w.month,split,pool:cell.pool,ratingBand:cell.band,sourceFrameOrdinal:c.ordinal,plies:c.plies});
      }
      const {candidates,...report}=cell;
      receipt.cells.push({...report,shortlisted:candidates.length,unfilled:manifest.perCell-cell.selected});
      rolesTotal[split].unfilled+=manifest.perCell-cell.selected;
    }
  }
  const receipt={version:1,source:SOURCE,license:'CC0-1.0',
    declaredProvenance:'Operator-supplied pinned decoded Lichess PGN subset files; the tool checks local bytes, not upstream authenticity or population coverage.',
    seed:manifest.seed,perCell:manifest.perCell,selectionOrder:'heldout, calibration, train; months ascending within split, fixed pool/rating order',
    splitCounts:rolesTotal,globallyDistinctSelectedPlayers:selectedPlayers.size,selectedGames:selected.length,
    scannerLimits:{maxWindows:MAX_WINDOWS,maxDecodedBytesPerWindow:WINDOW_BYTES,maxDecodedBytesTotal:TOTAL_BYTES,maxFrames:MAX_FRAMES,
      shortlistCapPerCell:Math.min(MAX_CANDIDATES_PER_CELL,manifest.perCell*8)},
    selectionDigest:hash(JSON.stringify(selected)),windows:windowStats};
  return {receipt,privateLocators:selected};
}
async function cli(args){
  const [file,option,locatorFile]=args;
  if(!file||args.length!==1&&(args.length!==3||option!=='--private-locators'||!locatorFile))throw Error('Usage: node acquire-licensed-benchmark.mjs manifest.json [--private-locators NEW_PRIVATE_FILE]');
  const manifestStat=statSync(file);
  if(!manifestStat.isFile()||manifestStat.size>32768)throw Error('Manifest must be a small local file.');
  const manifest=JSON.parse(readFileSync(file,'utf8')), dir=dirname(resolve(file));
  const result=await acquireLicensedBenchmark(manifest,w=>{
    if(typeof w.path!=='string'||!w.path.endsWith('.pgn')||w.path.includes('://'))throw Error('Supply a decoded local .pgn file.');
    const path=resolve(dir,w.path),st=statSync(path);
    if(!st.isFile()||st.size>WINDOW_BYTES)throw Error('Source must be a bounded local .pgn file.');
    return createReadStream(path,{highWaterMark:64*1024});
  });
  if(locatorFile)writeFileSync(locatorFile,JSON.stringify({selectionDigest:result.receipt.selectionDigest,locators:result.privateLocators},null,2)+'\n',
    {flag:'wx',mode:0o600});
  console.log(JSON.stringify(result.receipt,null,2));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  await cli(process.argv.slice(2)).catch(()=>{console.error('Acquisition failed: check the local manifest, pinned hashes, frame bounds, and private output path. No public receipt emitted.');process.exitCode=1;});
