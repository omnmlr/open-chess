import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createReplay,automaticTermination,repetitionKey,pushUci,toUci} from './rules.mjs';

const MANIFEST=new URL('../data/endgames/manifest.json',import.meta.url);
const MATERIAL=['p','r','q'];
const STATE_COUNT=64**3*2, PAYLOAD_BYTES=MATERIAL.length*STATE_COUNT*2;
const CATEGORIES=new Map([[-2,'loss'],[-1,'blessed-loss'],[0,'draw'],[1,'cursed-win'],[2,'win']]);
const MAX_HISTORY=512;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const name=side=>side==='w'?'white':'black';
let dataset;
export class LocalTablebaseError extends Error{
  constructor(code,message){super(message);this.name='LocalTablebaseError';this.code=code;}
}
const fail=(code,message)=>new LocalTablebaseError(code,message);
function load(){
  if(dataset)return dataset;
  try{
    const meta=JSON.parse(readFileSync(MANIFEST,'utf8'));
    if(meta.format!==1||meta.statesPerMaterial!==STATE_COUNT||meta.bytesPerState!==2||meta.payloadBytes!==PAYLOAD_BYTES||
      meta.materialOrder?.join('')!==MATERIAL.join('')||MATERIAL.some(piece=>!Number.isSafeInteger(meta.counts?.[piece]?.canonicalLegalStates)||meta.counts[piece].canonicalLegalStates<1)||!Array.isArray(meta.chunks)||!meta.chunks.length||meta.chunks.length>40||
      meta.chunks.some((n,i)=>n!==`wdl-dtz-${String(i).padStart(2,'0')}.b64`))throw Error('manifest');
    const zipped=Buffer.from(meta.chunks.map(n=>{
      const raw=readFileSync(new URL(n,MANIFEST),'utf8').trim();
      if(!raw.length||raw.length>40000||!/^[A-Za-z0-9+/]+={0,2}$/.test(raw))throw Error('chunk');
      return raw;
    }).join(''),'base64');
    if(zipped.length!==meta.compressedBytes||sha(zipped)!==meta.compressedSha256)throw Error('compressed');
    const payload=gunzipSync(zipped,{maxOutputLength:PAYLOAD_BYTES});
    if(payload.length!==PAYLOAD_BYTES||sha(payload)!==meta.payloadSha256)throw Error('payload');
    dataset={payload,meta};return dataset;
  }catch{throw fail('tablebase_unavailable','The packaged local endgame table could not be verified. No remote lookup was made.');}
}
function transforms(square){
  const x=square%8,y=Math.floor(square/8);
  return [y*8+x,y*8+7-x,(7-y)*8+x,(7-y)*8+7-x,x*8+y,x*8+7-y,(7-x)*8+y,(7-x)*8+7-y];
}
const SQUARE_TRANSFORMS=Array.from({length:64},(_,i)=>transforms(i));
const squareIndex=s=>s.charCodeAt(0)-97+(Number(s[1])-1)*8;
function reference(board){
  const pieces=board.board().flat().filter(Boolean);
  if(pieces.length>3)return null;
  const extra=pieces.find(p=>p.type!=='k');
  if(!extra||['b','n'].includes(extra.type))return {wdl5AtZero:0,categoryAtZero:'draw',dtz50Rounded:0,material:'insufficient',source:'local-rules'};
  const materialIndex=MATERIAL.indexOf(extra.type);
  if(materialIndex<0)return null;
  const strong=pieces.find(p=>p.type==='k'&&p.color===extra.color),weak=pieces.find(p=>p.type==='k'&&p.color!==extra.color);
  if(!strong||!weak)return null;
  const indices=[strong.square,weak.square,extra.square].map(s=>{
    const idx=squareIndex(s);return extra.color==='b'?idx^56:idx;
  });
  const choices=extra.type==='p'?2:8;
  let representative=Infinity;
  for(let i=0;i<choices;i++){
    const [k,d,p]=indices.map(s=>SQUARE_TRANSFORMS[s][i]);
    representative=Math.min(representative,(k*64+d)*64+p);
  }
  const sideIndex=board.turn()===extra.color?0:1;
  const index=2*(materialIndex*STATE_COUNT+representative*2+sideIndex);
  const {payload}=load(),code=payload[index];
  if(code<1||code>5)return null;
  const wdl5AtZero=code-3,dtz50Rounded=payload.readInt8(index+1);
  if((wdl5AtZero===0)!==(dtz50Rounded===0)||wdl5AtZero*dtz50Rounded<0)
    throw fail('tablebase_unavailable','The packaged table returned an inconsistent reference. No remote lookup was made.');
  return {wdl5AtZero,categoryAtZero:CATEGORIES.get(wdl5AtZero),dtz50Rounded,material:extra.type,source:'packaged-syzygy'};
}
function clockEvidence(ref,clock){
  // DTZ50'' may be rounded by a ply. A strict margin before the 100th
  // half-move is a conservative useful indicator, not proof in an unknown
  // prior repetition history or a general clock-adjusted tablebase category.
  const upper=ref.dtz50Rounded===0?0:Math.abs(ref.dtz50Rounded)+1;
  return {halfmoveClock:clock,pliesBeforeFiftyMoveClaim:Math.max(0,100-clock),
    rootWdlProvedAtZero:clock===0,
    conservativeDtzUpperMagnitude:upper,
    conservativeDtzMargin:ref.wdl5AtZero===0?null:Math.abs(ref.wdl5AtZero)===2?clock+upper<100:false,
    claimThresholdReached:clock>=100,
    note:'WDL50 assumes a zero halfmove clock. DTZ is distance to next zeroing move or ending, may be rounded by one ply, and is not distance to mate. Margin ignores earlier repetition claims.'};
}
const materialLabel={p:'king and pawn versus king',r:'king and rook versus king',q:'king and queen versus king'};
function localTerminal(terminal){return terminal==='checkmate'?{wdl5:-2,category:'loss'}:{wdl5:0,category:'draw'};}

/** Actual local lookup for arbitrary legal three-piece KPK/KRK/KQK boards.
 * No user-controlled paths, subprocesses, requests, credentials, or fetch.
 * Exact WDL50 reference at clock zero and rounded DTZ, not a DTM solver.
 */
export function probeThreePieceEndgame(input){
  if(input?.permitted!==true)throw fail('not_permitted','Endgame study is for permitted offline positions, not competitive games in progress.');
  const {fen,moves=[]}=input;
  if(typeof fen!=='string'||!Array.isArray(moves)||moves.length>MAX_HISTORY)
    throw fail('invalid_position','Provide a legal standard-chess starting board and at most 512 chronological UCI moves.');
  let replay;
  try{replay=createReplay(fen);for(const move of moves)replay.play(move);}catch{
    throw fail('invalid_position','The supplied position or move history is not legal standard chess.');
  }
  const board=replay.board,clean=board.fen(),pieces=board.board().flat().filter(Boolean).length;
  const halfmoveClock=Number(clean.split(' ')[4]),terminal=replay.terminal();
  const common={kind:'three-piece-endgame',fen:clean,pieces,sideToMove:name(board.turn()),halfmoveClock,
    repetitionHistory:moves.length?'supplied-prefix-only; earlier play unknown':'unknown-from-FEN',
    suppliedPositionOccurrences:replay.repetitions.get(repetitionKey(board))??1,sentExternal:false};
  if(terminal)return {...common,status:'terminal',terminal,...localTerminal(terminal),source:'local-rules',moves:[],
    summary:`The supplied legal history or position has ended (${terminal}). No tablebase or external lookup is necessary.`};
  if(pieces>3||clean.split(' ')[2]!=='-')return {...common,status:'unsupported',source:'local-rules',moves:[],
    summary:'The packaged table covers king and a single pawn, rook or queen against a king, without castling rights. Arbitrary larger endgames are not covered. No external lookup was made.'};
  const root=reference(board);
  if(!root||root.source!=='packaged-syzygy')return {...common,status:'unavailable',source:'local-tablebase',moves:[],
    summary:'No verified local table entry was found. No external lookup was made.'};
  const {meta}=load(),candidates=[];
  for(const m of board.moves({verbose:true})){
    const uci=toUci(m),played=pushUci(board,uci);
    try{
      const childFen=board.fen(),childClock=Number(childFen.split(' ')[4]);
      const childTerminal=automaticTermination(board,1+(replay.repetitions.get(repetitionKey(board))??0));
      const child=reference(board);
      const childAtZero=child?.wdl5AtZero??null,rootAtZero=childAtZero===null?null:childAtZero===0?0:-childAtZero;
      candidates.push({uci,san:played.san,zeroing:played.piece==='p'||!!played.captured,
        wdl5AtZeroAfterMove:childAtZero,categoryAtZeroAfterMove:childAtZero===null?null:CATEGORIES.get(childAtZero),
        rootPerspectiveWdl5AtZero:rootAtZero,preservesRootZeroClockClass:rootAtZero===root.wdl5AtZero,
        dtz50RoundedAfterMove:child?.dtz50Rounded??null,childPerspective:'side-to-move-after-move',
        halfmoveClockAfterMove:childClock,clockAfterMove:child?clockEvidence(child,childClock):null,
        localTerminalAfterMove:childTerminal,actualTerminalWdl5AfterMove:childTerminal?localTerminal(childTerminal).wdl5:null});
    }finally{board.undo();}
  }
  const classified=candidates.filter(x=>x.rootPerspectiveWdl5AtZero!==null);
  const max=classified.length?Math.max(...classified.map(x=>x.rootPerspectiveWdl5AtZero)):null;
  // The 3-piece package has no missing legal captures/promotions: king-only,
  // minor piece and all pawn promotion transitions are supported. If an
  // unexpected gap occurs, do not advertise complete best-move alternatives.
  const complete=classified.length===candidates.length&&max===root.wdl5AtZero;
  const preserving=complete?classified.filter(x=>x.preservesRootZeroClockClass).map(x=>x.uci):[];
  const clock=clockEvidence(root,halfmoveClock);
  return {...common,status:'available',source:'packaged-syzygy-three-piece',material:materialLabel[root.material],
    wdl5:halfmoveClock===0?root.wdl5AtZero:null,category:halfmoveClock===0?root.categoryAtZero:null,
    wdl5AtZero:root.wdl5AtZero,categoryAtZero:root.categoryAtZero,dtz50Rounded:root.dtz50Rounded,
    perspective:'root-side-to-move',clock,
    coverage:{legalMoves:candidates.length,classifiedMoves:classified.length,completeReferenceMoveMap:complete},
    referencePreservingMoves:preserving,moves:candidates,
    provenance:{datasetFormat:meta.format,payloadSha256:meta.payloadSha256,canonicalStates:meta.counts[root.material].canonicalLegalStates,
      source:'https://tablebase.lichess.ovh/tables/standard/',terms:meta.redistributionTerms,checkedSource:'Syzygy WDL and DTZ tables, locally generated reference pack'},
    summary:`${materialLabel[root.material]}. ${name(board.turn())} has a ${root.categoryAtZero} tablebase reference at halfmove clock zero; signed rounded DTZ ${root.dtz50Rounded}. ${complete?`${preserving.length} legal move(s) preserve the root's zero-clock WDL class.`:'The legal candidate reference map is incomplete.'} ${halfmoveClock!==0?'The current nonzero clock outcome is not asserted. ':''}No network request was made.`};
}
