import {createHash} from 'node:crypto';
import {access,open,realpath,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {delimiter,isAbsolute,resolve} from 'node:path';
import {analyzePosition} from './engine.mjs';
import {runTournament} from './tournament.mjs';

const SCHEMA='openchess-local-tournament-plan-v1';
const MAX_PLAN=16_384, MAX_ENGINE=256*1024**2;
const MODEL='stockfish', BASELINE='seeded-legal';
const ENTRY=/^[a-z0-9][a-z0-9_-]{0,31}$/u;
import pkg from '../package.json' with {type:'json'};
const TOOLKIT_VERSION=pkg.version;
const own=(record,keys)=>record!==null&&typeof record==='object'&&!Array.isArray(record)&&
  Object.keys(record).every(key=>keys.includes(key));
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const hash=x=>createHash('sha256').update(x).digest('hex');

export function normalizeTournamentPlan(raw) {
  if(!own(raw,['schema','seed','starts','maxPlies','timeoutMs','totalMaxMs','participants'])||
    raw.schema!==SCHEMA||!Array.isArray(raw.participants)||raw.participants.length<2||raw.participants.length>6)
    throw new TypeError('Expected OpenChess local tournament v1 plan with two to six participants');
  const seed=raw.seed===undefined?1:raw.seed, maxPlies=raw.maxPlies===undefined?24:raw.maxPlies;
  const timeoutMs=raw.timeoutMs===undefined?5000:raw.timeoutMs;
  const totalMaxMs=raw.totalMaxMs===undefined?120000:raw.totalMaxMs;
  if(!int(seed,0,Number.MAX_SAFE_INTEGER)||!int(maxPlies,1,256)||!int(timeoutMs,100,30000)||
    !int(totalMaxMs,100,900000))
    throw new TypeError('Invalid or unsafe tournament plan limits');
  if(raw.starts!==undefined&&(!Array.isArray(raw.starts)||raw.starts.length<1||raw.starts.length>4||
    raw.starts.some(fen=>typeof fen!=='string'||fen.length>160)))
    throw new TypeError('Plan starts must be one to four valid standard chess FENs');
  const participants=raw.participants.map(member=>{
    if(!own(member,['id','kind','nodes'])||typeof member.id!=='string'||!ENTRY.test(member.id)||
      !(member.kind===MODEL&&int(member.nodes,1000,2_000_000)||member.kind===BASELINE&&member.nodes===undefined))
      throw new TypeError('Participant needs a distinct lowercase ID and stockfish nodes or seeded-legal kind');
    return Object.freeze({id:member.id,kind:member.kind,...(member.kind===MODEL?{nodes:member.nodes}:{})});
  }).sort((a,b)=>a.id<b.id?-1:1);
  if(new Set(participants.map(x=>x.id)).size!==participants.length)throw new TypeError('Duplicate participant ID');
  const upperNodes=participants.reduce((sum,x)=>sum+(x.nodes??0),0)*(participants.length-1)*
    (raw.starts?.length??1)*2*Math.ceil(maxPlies/2);
  if(upperNodes>800_000_000)throw new TypeError('Plan exceeds 800 million nominal requested-node cap');
  return Object.freeze({schema:SCHEMA,seed,maxPlies,timeoutMs,totalMaxMs,
    ...(raw.starts===undefined?{}:{starts:Object.freeze([...raw.starts])}),participants:Object.freeze(participants)});
}
async function readPlan(path) {
  const flags=constants.O_RDONLY|(constants.O_NONBLOCK??0);
  const handle=await open(path,flags);
  try{
    const meta=await handle.stat();
    if(!meta.isFile()||meta.size<1||meta.size>MAX_PLAN)throw Error('Tournament plan must be a bounded regular JSON file');
    const buf=Buffer.alloc(MAX_PLAN+1);
    let count=0;
    while(count<buf.length){
      const {bytesRead}=await handle.read(buf,count,buf.length-count,count);
      if(!bytesRead)break;
      count+=bytesRead;
    }
    if(count>MAX_PLAN)throw Error('Tournament plan exceeds size limit');
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,count)));}
    catch{throw Error('Tournament plan is not valid UTF-8 JSON');}
  }finally{await handle.close();}
}
async function resolveStockfish(selected) {
  if(selected!==undefined&&(typeof selected!=='string'||!isAbsolute(selected)))
    throw new TypeError('OPENCHESS_STOCKFISH must select a trusted absolute executable path');
  // Match the existing stockfish default, but resolve and fingerprint a single
  // executable before entering the tournament. The plan cannot set the path.
  const candidates=selected!==undefined?[selected]:[
    '/usr/games/stockfish',...(process.env.PATH??'').split(delimiter).filter(Boolean).map(p=>resolve(p,'stockfish')),
  ];
  for(const candidate of candidates){
    try{
      const path=await realpath(candidate);
      await access(path,constants.X_OK);
      const info=await stat(path);
      if(!info.isFile()||info.size<1||info.size>MAX_ENGINE)continue;
      const handle=await open(path,'r');
      try{
        const h=createHash('sha256');
        const buf=Buffer.alloc(256*1024);
        let bytesRead,total=0;
        do{
          ({bytesRead}=await handle.read(buf,0,buf.length,null));
          total+=bytesRead;if(total>MAX_ENGINE)throw Error('Executable too large');
          h.update(buf.subarray(0,bytesRead));
        }while(bytesRead);
        if(total!==info.size)throw Error('Executable changed during fingerprint');
        return {path,sha256:h.digest('hex'),bytes:total};
      }finally{await handle.close();}
    }catch{}
  }
  throw Error('No trusted Stockfish executable found. Install it separately or configure OPENCHESS_STOCKFISH.');
}
function seededLegal(plan,member,{initialFen,history,side,legalMoves}) {
  // Stable across color-swapped schedule ordering and across runs. The
  // participant itself (ID) does not change the policy.
  const d=hash(JSON.stringify([plan.seed,initialFen,history,side]));
  return legalMoves[Number(BigInt('0x'+d.slice(0,16))%BigInt(legalMoves.length))];
}

export async function runTournamentCommand(argv,{enginePath=process.env.OPENCHESS_STOCKFISH}={}) {
  if(!Array.isArray(argv)||argv.length!==2||argv[0]!=='--plan'||!argv[1]||argv[1]==='-')
    throw Error('Usage: openchess tournament --plan file.json');
  const plan=normalizeTournamentPlan(await readPlan(argv[1]));
  const engine=plan.participants.some(x=>x.kind===MODEL)?await resolveStockfish(enginePath):null;
  const records=new Map();
  const participants=plan.participants.map(member=>member.kind===MODEL?{
    id:member.id,assistance:'engine-assisted',conditions:{
      model:'Stockfish',modelRevision:'sha256:'+engine.sha256,
      inferenceBudget:'nodes='+member.nodes,toolAvailability:'local Stockfish UCI',
      adapterIdentity:'openchess-stockfish-reference/v1',
    },
    async chooseMove(position,{signal}){
      const analysis=await analyzePosition({fen:position.initialFen,moves:position.history,nodes:member.nodes,
        multiPv:1,enginePath:engine.path,signal,timeoutMs:plan.timeoutMs});
      if(signal.aborted)throw Error('Move deadline elapsed');
      records.set(position.gameId+':'+position.history.length,{
        move:analysis.bestMove,player:member.id,engine:analysis.engine.name,
        requestedNodes:analysis.resources.requestedNodes,reportedNodes:analysis.resources.reportedNodes,
        depth:analysis.bestMoveEvidence.depth,searchWallMs:analysis.resources.wallMs,
      });
      return analysis.bestMove;
    },
  }:{
    id:member.id,assistance:'legality-assisted',conditions:{
      model:'Deterministic seeded legal-move control (not an AI model)',adapterIdentity:'openchess-seeded-legal/v1',
      toolAvailability:'legal move list only',
    },
    chooseMove:position=>seededLegal(plan,member,position),
  });
  const result=await runTournament({...plan,participants});
  const searchReceipts=result.games.flatMap(game=>game.moves.flatMap(({move},ply)=>{
    const search=records.get(game.id+':'+ply);
    return search?.move===move?[{gameId:game.id,ply,...search}]:[];
  }));
  return {
    ...result,plan,planDigest:hash(JSON.stringify(plan)),runtime:{node:process.version,platform:process.platform,
      arch:process.arch,openchess:TOOLKIT_VERSION,
      stockfish:engine?{sha256:engine.sha256,bytes:engine.bytes,threads:1,hashMiB:16,freshProcessPerTurn:true}:null},
    searchReceipts,
    qualification:'Offline reference/control only. Not a provider evaluation, model ranking, or skill estimate.',
  };
}
