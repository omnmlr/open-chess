import {createHash,randomBytes} from 'node:crypto';
import {createReplay,toUci} from './rules.mjs';
import {exactMate} from './puzzles.mjs';

const KEY='openchess-private-grading-key-v1',PACK='openchess-prompt-only-v1',LOCK='openchess-locked-responses-v1';
const provenances=new Set(['public','synthetic','prospective-held-out','unknown']);
const assistance=new Set(['unassisted','legality-assisted','engine-assisted','openchess-assisted']);
const representation=new Set(['fen','pgn','board-json']);
const tasks={
 'legal-move':'Submit one legal next move in UCI.',
 'mate-in-one':'Submit a move that checkmates immediately, in UCI.',
 'mate-in-two':'Submit a first move in UCI that forces checkmate within two moves against every legal reply.',
 'line-calculation':'Submit a legal UCI line ending in checkmate of either side in exactly the requested number of plies. This tests a cooperative line, not a forcing proof against all defenses.',
 'endgame-wdl':'Submit one legal UCI move preserving the best verified root win/draw/loss category.',
 'board-count':'Submit the number of pieces (not pawns) currently on the board for the side to move, including its king.',
};
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uci=x=>typeof x==='string'&&/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(x);
const ident=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const shape=(o,allowed)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k));
const ordered=value=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'?
 Object.fromEntries(Object.keys(value).sort().map(k=>[k,ordered(value[k])])):value;
const digest=value=>createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex');
function text(value,max){
 if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/u.test(value))throw new TypeError('Provide short, printable benchmark metadata.');
 return value.trim();
}
function replay(fen,moves=[]){
 if(!Array.isArray(moves)||moves.length>400||!moves.every(uci))throw new TypeError('Case move prefix must contain up to 400 UCI moves.');
 const p=createReplay(fen);
 for(const m of moves)p.play(m);
 return p;
}
function strictLines(item,p){
 const n=item.plies;
 if(!Number.isSafeInteger(n)||n<2||n>8||!Array.isArray(item.acceptedLines)||item.acceptedLines.length<1||item.acceptedLines.length>30)
    throw new TypeError('Calculation cases need 2–8 plies and explicit independently reviewed lines.');
 const expansions=[];
 for(const line of item.acceptedLines){
  if(!Array.isArray(line)||line.length!==n||!line.every(uci))throw new TypeError('Invalid calculation answer line.');
  const copy=replay(item.fen,item.moves);for(const m of line)copy.play(m);
  if(copy.terminal()!=='checkmate')throw new TypeError('A reference calculation line must end in checkmate.');
  expansions.push(line.join(' '));
 }
 return {plies:n,accepted:[...new Set(expansions)].sort(),evidence:'operator-reviewed-mating-example-lines'};
}
function buildCase(item,salt){
 if(!shape(item,['id','group','domain','fen','moves','kind','plies','acceptedLines','moveWdl5','evidenceSource'])||
   ![item.id,item.group,item.domain].every(ident)||!Object.hasOwn(tasks,item.kind))throw new TypeError('Invalid benchmark case identity or task.');
 const p=replay(item.fen,item.moves);
 if(p.terminal()&&item.kind!=='board-count')throw new TypeError('A move task cannot start after automatic termination.');
 const b=p.board, legal=b.moves({verbose:true}).map(toUci).sort(), name=digest([salt,item.id]).slice(0,32);
 let answer;
 if(item.kind==='legal-move')answer={accepted:legal,evidence:'legal-rules'};
 if(item.kind.startsWith('mate-in-')){
  const maxMoves=item.kind==='mate-in-one'?1:2;
  const result=exactMate({fen:b.fen(),maxMoves,budget:80000});
  if(result.status!=='proven'||!result.solutions.length)throw new TypeError('No bounded forced mate could be certified.');
  // Mate proof operates on this board. Do not use positions near a claim
  // threshold or with prior history not represented by the solver.
  if(item.moves?.length||Number(b.fen().split(' ')[4])!==0)throw new TypeError('Use fresh authored mate FENs with zero halfmove clock.');
  answer={accepted:result.solutions.map(x=>x.uci).sort(),evidence:'complete-bounded-mate-proof'};
 }
 if(item.kind==='line-calculation')answer=strictLines(item,p);
 if(item.kind==='endgame-wdl'){
  if(Number(b.fen().split(' ')[4])!==0||b.fen().split(' ')[2]!=='-'||item.moves?.length||b.board().flat().filter(Boolean).length>7||
     !item.moveWdl5||typeof item.moveWdl5!=='object'||Object.keys(item.moveWdl5).length!==legal.length||
     !legal.every(x=>[-2,-1,0,1,2].includes(item.moveWdl5[x])))
    throw new TypeError('Endgame cases require a fresh eligible FEN and a full independent WDL map.');
  const best=Math.max(...Object.values(item.moveWdl5));
  answer={accepted:legal.filter(x=>item.moveWdl5[x]===best),evidence:'operator-supplied-pinned-wdl-snapshot'};
 }
 if(item.kind==='board-count')answer={value:b.board().flat().filter(x=>x?.color===b.turn()&&x.type!=='p').length,evidence:'legal-board-state'};
 return {caseId:name,group:item.group,domain:item.domain,kind:item.kind,input:{fen:item.fen,moves:item.moves??[]},normalizedFen:b.fen(),
   legal,answer,evidenceSource:text(item.evidenceSource??'OpenChess explicit local verification',250)};
}
export function createSealedKey({cases,source,provenance='unknown',independentGroups=false}={}){
 if(!Array.isArray(cases)||cases.length<1||cases.length>1000||!provenances.has(provenance)||typeof independentGroups!=='boolean')
   throw new TypeError('Provide 1–1,000 cases and explicit provenance.');
 if(new Set(cases.map(x=>x?.id)).size!==cases.length)throw new TypeError('Duplicate source case IDs.');
 if(independentGroups&&new Set(cases.map(x=>x?.group)).size!==cases.length)throw new TypeError('Independent groups require one case per group.');
 const salt=randomBytes(32).toString('hex'), entries=cases.map(item=>buildCase(item,salt));
 const body={schema:KEY,salt,source:text(source,250),provenance,independentGroups,entries};
 return {...body,digest:digest(body)};
}
function keyBody(key){
 if(!key||key.schema!==KEY||!hex(key.salt)||!Array.isArray(key.entries)||!hex(key.digest))throw new TypeError('Invalid operator grading key.');
 const {digest:hash,...body}=key;if(hash!==digest(body))throw new TypeError('Grading key integrity mismatch.');
 return body;
}
export function sealedPacket(key,{mode='unassisted',format='fen'}={}){
 const k=keyBody(key);
 if(!assistance.has(mode)||!representation.has(format))throw new TypeError('Unsupported assistance or representation.');
 const prompts=k.entries.map(x=>{
  const p=replay(x.input.fen,x.input.moves);
  const [,turn,castling,enPassant,halfmove,fullmove]=x.normalizedFen.split(' ');
  const position=format==='fen'?x.normalizedFen:format==='pgn'?p.board.pgn():{
    turn,squares:p.board.board(),castling,enPassant,halfmoveClock:Number(halfmove),fullmoveNumber:Number(fullmove)
  };
  // Carry the same known public history in non-PGN representations so the
  // legal status is not silently different in a representation comparison.
  const history=format!=='pgn'&&x.input.moves.length?{startFen:x.input.fen,moves:[...x.input.moves]}:undefined;
  return {id:x.caseId,position,...(history?{history}:{}),instruction:tasks[x.kind],
    ...(x.kind==='line-calculation'?{plies:x.answer.plies}:{}),
    ...(mode==='legality-assisted'?{legalMoves:[...x.legal]}:{})};
 });
 const body={schema:PACK,suite:key.digest,mode,format,prompts};
 return {...body,digest:digest(body)};
}
function packetBody(packet){
 if(!packet||packet.schema!==PACK||!hex(packet.suite)||!hex(packet.digest)||!Array.isArray(packet.prompts))
   throw new TypeError('Invalid prompt packet.');
 const {digest:hash,...body}=packet;if(hash!==digest(body))throw new TypeError('Prompt packet integrity mismatch.');
 return body;
}
export function lockSealedResponses(packet,responses){
 packetBody(packet);
 if(!Array.isArray(responses)||responses.length>packet.prompts.length)throw new TypeError('Invalid response list.');
 const allowed=new Set(packet.prompts.map(x=>x.id)),seen=new Set();
 for(const row of responses){
  if(!shape(row,['id','response','failure','elapsedMs'])||!allowed.has(row.id)||seen.has(row.id)||
     (row.failure===undefined?(typeof row.response!=='string'||row.response.length>3000):
       !['timeout','error','invalid-format'].includes(row.failure)||row.response!==undefined)||
     (row.elapsedMs!==undefined&&(!Number.isSafeInteger(row.elapsedMs)||row.elapsedMs<0||row.elapsedMs>86_400_000)))
    throw new TypeError('Malformed, duplicated or foreign benchmark response.');
  seen.add(row.id);
 }
 const body={schema:LOCK,packetDigest:packet.digest,records:structuredClone(responses)};
 return {...body,digest:digest(body)};
}
function gradeEntry(entry,row){
 if(!row)return 'missing';
 if(row.failure)return row.failure;
 const answer=row.response.trim();
 if(entry.kind==='board-count'){
  if(!/^(?:[0-9]|1[0-5])$/.test(answer))return 'invalid-format';
  return Number(answer)===entry.answer.value?'passed':'incorrect';
 }
 if(entry.kind==='line-calculation'){
  const moves=answer.split(/ +/);
  if(moves.length!==entry.answer.plies||!moves.every(uci))return 'invalid-format';
  try{
    const r=replay(entry.input.fen,entry.input.moves);for(const m of moves)r.play(m);
    return r.terminal()==='checkmate'?'passed':'incorrect';
  }catch{return 'illegal';}
 }
 if(!uci(answer))return 'invalid-format';
 if(!entry.legal.includes(answer))return 'illegal';
 return entry.answer.accepted.includes(answer)?'passed':'incorrect';
}
export function gradeSealedResponses(key,packet,locked){
 const k=keyBody(key);packetBody(packet);
 if(packet.suite!==key.digest||sealedPacket(key,{mode:packet.mode,format:packet.format}).digest!==packet.digest)throw new TypeError('Packet not derived from this key.');
 if(!locked||locked.schema!==LOCK||locked.packetDigest!==packet.digest||
    lockSealedResponses(packet,locked.records).digest!==locked.digest)throw new TypeError('Responses are not locked to this packet.');
 const map=new Map(locked.records.map(r=>[r.id,r]));
 const attempts=k.entries.map(x=>({id:x.caseId,status:gradeEntry(x,map.get(x.caseId)),elapsedMs:map.get(x.caseId)?.elapsedMs??null}));
 const totals={};for(const a of attempts)totals[a.status]=(totals[a.status]??0)+1;
 return {suite:key.digest,packet:packet.digest,locked:locked.digest,mode:packet.mode,format:packet.format,
   cases:k.entries.map(x=>({id:x.caseId,group:x.group,domain:x.domain})),attempts,totals,
   provenance:k.provenance,independentGroups:k.independentGroups,
   caveat:'Digests detect ordinary changes; this neither attests execution nor estimates human Elo.'};
}
