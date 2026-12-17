import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { DEFAULT_POSITION } from 'chess.js';
import { createReplay, pushUci } from './rules.mjs';

const manifests = new URL('../data/openings/manifest.json', import.meta.url);
const openingLimit = 256;
let index;
const key = fen => fen.split(' ').slice(0,4).join(' ');
const searchable = text => text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
const lexical = (a,b) => a<b?-1:a>b?1:0;

function getIndex(){
  if(index)return index;
  const model=JSON.parse(readFileSync(manifests,'utf8'));
  if(model.format!==1 || !Array.isArray(model.chunks) || !model.chunks.length || model.chunks.length>30 ||
    model.chunks.some((chunk,i)=>chunk!=='index-'+String(i).padStart(2,'0')+'.b64'))throw Error('Invalid packaged opening index manifest');
  const compressed=model.chunks.map(name=>{
    const raw=readFileSync(new URL(name,manifests),'utf8').trim();
    if(raw.length>42000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw))throw Error('Invalid packaged opening index chunk');
    return raw;
  }).join('');
  const payload=gunzipSync(Buffer.from(compressed,'base64'),{maxOutputLength:8*1024*1024});
  if(createHash('sha256').update(payload).digest('hex')!==model.payloadSha256)throw Error('Packaged opening index checksum mismatch');
  const data=JSON.parse(payload.toString('utf8'));
  if(data.format!==1 || data.entries.length!==model.entries || data.nodes.length!==model.positions)throw Error('Invalid packaged opening index data');
  const source=Object.freeze({repository:model.source,commit:model.commit,license:model.license,lines:model.entries});
  index={source,entries:data.entries,nodes:new Map(data.nodes.map(([epd,names,branches])=>[epd,{names,branches}]))};
  return index;
}
function cap(limit, defaultLimit=12){
  const value=limit??defaultLimit;
  if(!Number.isInteger(value)||value<1||value>50)throw new TypeError('Limit must be an integer from 1 to 50.');
  return value;
}
function buildStart(fen){
  if(fen!==undefined && typeof fen!=='string')throw new TypeError('Use a standard-chess FEN with six fields.');
  return createReplay(fen??DEFAULT_POSITION);
}
function movesOf(moves){
  if(!Array.isArray(moves)||moves.length>openingLimit)throw new TypeError('Use an array of up to 256 UCI moves.');
  return moves;
}
function definition(entry){
  const [eco,name,uci]=entry;
  return {eco,name,moves:uci.split(' ')};
}
function describe(data,node,preferred){
  const ordered=node.names.slice().sort((x,y)=>{
    const a=data.entries[x],b=data.entries[y];
    if(preferred && (a[2]===preferred)!==(b[2]===preferred))return a[2]===preferred?-1:1;
    return lexical(a[0],b[0])||lexical(a[1],b[1])||lexical(a[2],b[2]);
  });
  return {primary:definition(data.entries[ordered[0]]),aliases:ordered.slice(1).map(i=>definition(data.entries[i]))};
}

/** Recognize the latest named position anywhere on a strict UCI replay. */
export function identifyOpening({moves=[],fen}={}){
  const replay=buildStart(fen),board=replay.board, sequence=movesOf(moves), data=getIndex();
  const standard=board.fen()===DEFAULT_POSITION;
  let last=null;
  function visit(ply){
    const epd=key(board.fen()), node=data.nodes.get(epd);
    if(node?.names.length)last={ply,epd,...describe(data,node,standard?sequence.slice(0,ply).join(' '):null)};
  }
  visit(0);
  for(let i=0;i<sequence.length;i++){replay.play(sequence[i]);visit(i+1);}
  return {currentFen:board.fen(),plies:sequence.length,latest:last,source:data.source};
}

/** Return only named-dataset continuations legal from the exact current board. */
export function lookupOpening({fen,moves=[],limit}={}){
  const n=cap(limit), replay=buildStart(fen),board=replay.board, sequence=movesOf(moves);
  for(const move of sequence)replay.play(move);
  const data=getIndex(), epd=key(board.fen()), node=data.nodes.get(epd);
  const named=node?.names.length?describe(data,node,undefined):null;
  const terminal=replay.terminal();
  const next=(terminal?[]:node?.branches??[]).slice().sort((a,b)=>b[1]-a[1]||lexical(a[0],b[0]));
  const continuations=next.slice(0,n).map(([uci,namedLineCount])=>{
    const move=pushUci(board,uci), after=data.nodes.get(key(board.fen()));
    board.undo();
    return {uci,san:move.san,namedLineCount,nextNames:after?.names.slice(0,5).map(i=>data.entries[i][1])??[]};
  });
  return {fen:board.fen(),epd,named,terminal,continuations,omittedContinuations:next.length-continuations.length,source:data.source,
    note:'Named dataset lines, not game frequency, engine ranking, or a preparation recommendation.'};
}

/** Find legal reference rows by ECO or name, accent/case insensitive. */
export function findOpenings({query,limit}={}){
  const n=cap(limit);
  if(typeof query!=='string'||query.length>120||/[\p{Cc}\p{Cf}]/u.test(query)||!query.trim())throw new TypeError('Enter a plain opening name or ECO code (1–120 characters).');
  const phrase=searchable(query).trim(), tokens=phrase.split(/\s+/u), data=getIndex();
  const matches=data.entries.map(entry=>{
    const [eco,name]=entry, normalized=searchable(name);
    if(eco.toLowerCase()===phrase||normalized===phrase)return {entry,rank:0};
    if(normalized.startsWith(phrase))return {entry,rank:1};
    return tokens.every(token=>(eco.toLowerCase()+' '+normalized).includes(token))?{entry,rank:2}:null;
  }).filter(Boolean).sort((a,b)=>a.rank-b.rank||lexical(a.entry[1],b.entry[1])||lexical(a.entry[0],b.entry[0]));
  return {matches:matches.slice(0,n).map(x=>definition(x.entry)),omitted:Math.max(0,matches.length-n),source:data.source};
}
