import { createHash } from 'node:crypto';
import { DEFAULT_POSITION } from 'chess.js';
import { checkedBoard, pushUci } from './rules.mjs';

const GAME = /^[A-Za-z0-9]{8}$/;
const ID = /^[A-Za-z0-9_-]{1,32}$/;
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const HASH = /^[a-f0-9]{64}$/;
const COLORS = new Set(['white','black']);
const ACTIVE = new Set(['created','started']);
const TERMINAL = new Set(['aborted','mate','resign','stalemate','timeout','draw','outoftime','cheat','noStart','unknownFinish','insufficientMaterialClaim']);
const DRAW = new Set(['stalemate','draw','insufficientMaterialClaim']);
const UNSCORED = new Set(['aborted','noStart','unknownFinish']);
const ASSISTANCE = new Set(['unassisted','legality-assisted','engine-assisted','openchess-assisted']);
const MAX_PLIES = 512;
const MAX_CLOCK = 2_147_483_647;
const MAX_AGE = 30_000;
const message = Object.freeze({
 INVALID_PLAN:'Invalid fixed Lichess Bot match plan.',
 INVALID_CHECKPOINT:'Invalid Lichess Bot checkpoint.',
 GENERATION:'This Lichess Bot stream generation is not current.',
 FIRST_FULL:'Expected a new verified gameFull snapshot before state changes.',
 PROTOCOL:'Unexpected Lichess Bot game event.',
 IDENTITY:'Lichess game identity, participants, or terms do not match the plan.',
 PREFIX:'Remote moves shortened or diverged from the verified prefix.',
 CHESS:'Remote state contains an unplayable standard chess move sequence.',
 FINISHED:'The Lichess Bot session is terminal.',
 QUARANTINED:'The Lichess Bot session is quarantined; operator review is required.',
 STALE:'No fresh verified Lichess Bot state is available.',
 TURN:'It is not this Bot seat’s turn.',
 ILLEGAL_MOVE:'The proposed move is not strict legal UCI in the verified position.',
 RECEIPT:'Invalid move intent receipt for this Lichess Bot game.'
});

export class LichessBotStateError extends Error {
  constructor(code){super(message[code]??'Lichess Bot state rejected.');this.name='LichessBotStateError';this.code=code;}
}
const reject = code=>{throw new LichessBotStateError(code);};
const object = x=>x!==null && typeof x==='object' && !Array.isArray(x);
const bounded = (x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const asUci = m=>m.from+m.to+(m.promotion??'');
const clock = x=>bounded(x,0,MAX_CLOCK);
const time = x=>bounded(x,0,8_640_000_000_000_000);
const opposite = c=>c==='white'?'black':'white';
const botId = x=>typeof x==='string' && ID.test(x)?x.toLowerCase():null;
const sha = s=>createHash('sha256').update(s).digest('hex');
const prefixHash = moves=>sha(moves.join(' '));

function normalizePlan(raw){
  if(!object(raw))reject('INVALID_PLAN');
  const {gameId,seat,initialMs,incrementMs,assistance}=raw;
  const owner=botId(raw.owner),peer=botId(raw.peer);
  if(typeof gameId!=='string'||!GAME.test(gameId)||!owner||!peer||owner===peer||!COLORS.has(seat)||
     !bounded(initialMs,60_000,10_800_000)||initialMs%1000||!bounded(incrementMs,0,60_000)||incrementMs%1000||
     !ASSISTANCE.has(assistance))reject('INVALID_PLAN');
  // A deliberately limited v1 time-control contract: 60 or 90 s, or multiples of a minute.
  if(initialMs!==90_000&&initialMs%60_000!==0)reject('INVALID_PLAN');
  return Object.freeze({gameId,owner,peer,seat,initialMs,incrementMs,assistance});
}

function moveList(value){
  if(typeof value!=='string'||value.length>MAX_PLIES*6)reject('PROTOCOL');
  if(value==='')return [];
  const out=value.split(' ');
  if(out.length>MAX_PLIES||out.some(m=>!UCI.test(m)))reject('PROTOCOL');
  return out;
}

function replay(moves){
  const board=checkedBoard(DEFAULT_POSITION), occurrences=new Map();
  const key=()=>board.fen().split(' ').slice(0,4).join(' ');
  let repeats=1;
  occurrences.set(key(),1);
  const automatic=()=>board.isStalemate()||board.isInsufficientMaterial()||
    Number(board.fen().split(' ')[4])>=150||repeats>=5;
  for(const move of moves){
    if(board.isCheckmate()||automatic())reject('CHESS');
    try {pushUci(board,move);}catch{reject('CHESS');}
    const k=key();
    repeats=(occurrences.get(k)??0)+1;
    occurrences.set(k,repeats);
  }
  return {board,automatic:automatic()};
}
function outcome(status,winner){
  if(ACTIVE.has(status)) return null;
  if(UNSCORED.has(status))return {status,result:null};
  if(winner)return {status,result:winner==='white'?'1-0':'0-1'};
  return {status,result:DRAW.has(status)?'1/2-1/2':null};
}

function normalizeState(raw,expected,previous){
  if(!object(raw)||raw.type!=='gameState'||(!ACTIVE.has(raw.status)&&!TERMINAL.has(raw.status)))reject('PROTOCOL');
  const moves=moveList(raw.moves);
  if(previous&&(moves.length<previous.moves.length||previous.moves.some((m,i)=>m!==moves[i])))reject('PREFIX');
  for(const name of ['wtime','btime','winc','binc'])if(!clock(raw[name]))reject('PROTOCOL');
  if(raw.winc!==expected.incrementMs||raw.binc!==expected.incrementMs)reject('IDENTITY');
  if(raw.winner!==undefined&&!COLORS.has(raw.winner))reject('PROTOCOL');
  if(raw.winner&&(ACTIVE.has(raw.status)||DRAW.has(raw.status)||UNSCORED.has(raw.status)))reject('PROTOCOL');
  for(const flag of ['wdraw','bdraw'])if(raw[flag]!==undefined&&typeof raw[flag]!=='boolean')reject('PROTOCOL');
  let expiration=null;
  if(raw.expiration!==undefined){
    if(!object(raw.expiration)||!clock(raw.expiration.idleMillis)||!clock(raw.expiration.millisToMove))reject('PROTOCOL');
    expiration={idleMillis:raw.expiration.idleMillis,millisToMove:raw.expiration.millisToMove};
  }
  const {board,automatic}=replay(moves);
  if(raw.status==='created'&&moves.length)reject('PROTOCOL');
  if(raw.status==='mate'&&(!board.isCheckmate()||raw.winner!==opposite(board.turn()==='w'?'white':'black')))reject('PROTOCOL');
  if(raw.status==='stalemate'&&!board.isStalemate())reject('PROTOCOL');
  // A provider might first send a position and then its terminal status. Never
  // offer another move in the interim; only the provider declares the result.
  return {
    moves,status:raw.status,winner:raw.winner??null,expiration:expiration,
    clocks:{whiteMs:raw.wtime,blackMs:raw.btime,whiteIncrementMs:raw.winc,blackIncrementMs:raw.binc},
    drawOffers:{white:raw.wdraw===true,black:raw.bdraw===true},
    fen:board.fen(),turn:board.turn()==='w'?'white':'black',chessTerminal:board.isCheckmate()||automatic
  };
}
function validateFull(raw,expected){
  if(!object(raw)||raw.type!=='gameFull')reject('FIRST_FULL');
  if(raw.id!==expected.gameId||raw.variant?.key!=='standard'||raw.rated!==false||
     (raw.initialFen!=='startpos'&&raw.initialFen!==DEFAULT_POSITION)||raw.tournamentId!==undefined||raw.daysPerTurn!==undefined||
     raw.clock?.initial!==expected.initialMs||raw.clock?.increment!==expected.incrementMs||
     !time(raw.createdAt))reject('IDENTITY');
  const own=raw[expected.seat],peer=raw[opposite(expected.seat)];
  if(botId(own?.id)!==expected.owner||own?.title!=='BOT'||botId(peer?.id)!==expected.peer||peer?.title!=='BOT')reject('IDENTITY');
}

function providerState(snapshot){
  return {type:'gameState',moves:snapshot.moves.join(' '),status:snapshot.status,...(snapshot.winner?{winner:snapshot.winner}:{}),
    wtime:snapshot.clocks.whiteMs,btime:snapshot.clocks.blackMs,winc:snapshot.clocks.whiteIncrementMs,binc:snapshot.clocks.blackIncrementMs,
    wdraw:snapshot.drawOffers.white,bdraw:snapshot.drawOffers.black,...(snapshot.expiration?{expiration:{...snapshot.expiration}}:{})};
}

/** Purely local state, no tokens, API calls or provider side effects. */
export function createLichessBotSession(rawPlan,{checkpoint,now=Date.now}={}){
  const plan=normalizePlan(rawPlan), planKey=sha(JSON.stringify(plan));
  if(typeof now!=='function')reject('INVALID_PLAN');
  let verified=null, confirmedAt=null, createdAt=null, generation=0, connection='offline', quarantine=null;
  if(checkpoint!==undefined){
    try{
      if(!object(checkpoint)||checkpoint.version!==1||checkpoint.planKey!==planKey||
         !bounded(checkpoint.generation,0,Number.MAX_SAFE_INTEGER-1))reject('INVALID_CHECKPOINT');
      generation=checkpoint.generation;
      if(checkpoint.quarantine!==null){
        if(!['IDENTITY','PREFIX','CHESS','PROTOCOL','FIRST_FULL'].includes(checkpoint.quarantine))reject('INVALID_CHECKPOINT');
        quarantine=checkpoint.quarantine;
      }
      if(checkpoint.providerState!==null){
        if(!time(checkpoint.createdAt))reject('INVALID_CHECKPOINT');
        verified=normalizeState(checkpoint.providerState,plan,null);
        createdAt=checkpoint.createdAt;
      }else if(checkpoint.createdAt!==null)reject('INVALID_CHECKPOINT');
    }catch{reject('INVALID_CHECKPOINT');}
  }
  const clockNow=()=>{const t=now();if(!time(t))reject('STALE');return t;};
  const current=g=>{if(g!==generation||connection==='offline')reject('GENERATION');};
  const available=()=>connection==='ready'&&verified&&confirmedAt!==null&&!quarantine;
  function view(){
    const base={gameId:plan.gameId,seat:plan.seat,assistance:{
      configured:plan.assistance,scope:'Operator declaration; not an attestation of model behavior.'
    },generation,connection,quarantine};
    if(!verified)return {...base,state:null};
    const age=clockNow()-(confirmedAt??0);
    return {...base,state:{
      status:verified.status,outcome:outcome(verified.status,verified.winner),winner:verified.winner,fen:verified.fen,
      turn:verified.turn,moves:[...verified.moves],clocks:{...verified.clocks},drawOffers:{...verified.drawOffers},
      ...(plan.assistance!=='unassisted'&&available()&&verified.status==='started'&&!verified.chessTerminal ?
        {legalMoves:checkedBoard(verified.fen).moves({verbose:true}).map(asUci).sort()} : {}),
      expiration:verified.expiration?{...verified.expiration}:null,
      snapshotAgeMs:available()&&age>=0?age:null,moveReady:Boolean(available()&&age>=0&&age<=MAX_AGE&&
        verified.status==='started'&&!verified.chessTerminal&&verified.turn===plan.seat)
    }};
  }
  return Object.freeze({
    begin(){
      if(quarantine)reject('QUARANTINED');
      if(verified&&TERMINAL.has(verified.status))reject('FINISHED');
      if(generation>=Number.MAX_SAFE_INTEGER-1)reject('GENERATION');
      generation++;
      connection='awaiting-full';
      confirmedAt=null;
      return generation;
    },
    observe(g,event){
      current(g);
      if(quarantine)reject('QUARANTINED');
      if(verified&&TERMINAL.has(verified.status))reject('FINISHED');
      if(event===null)return view(); // heartbeat, not authoritative new state
      if(connection==='ready'&&(event?.type==='chatLine'||event?.type==='opponentGone'))return view();
      let next;
      try{
        if(connection==='awaiting-full'){
          validateFull(event,plan);
          if(createdAt!==null&&createdAt!==event.createdAt)reject('IDENTITY');
          next=normalizeState(event.state,plan,verified);
        } else next=normalizeState(event,plan,verified);
        if(verified?.status==='started'&&next.status==='created')reject('PROTOCOL');
      }catch(error){
        quarantine=error instanceof LichessBotStateError?error.code:'PROTOCOL';
        connection='offline';confirmedAt=null;
        reject(quarantine);
      }
      const t=clockNow();
      if(connection==='awaiting-full')createdAt=event.createdAt;
      verified=next;confirmedAt=t;connection='ready';
      return view();
    },
    disconnect(g){
      current(g);
      connection='offline';confirmedAt=null;
      return view();
    },
    view,
    checkpoint(){
      return {version:1,planKey,generation,createdAt,quarantine,providerState:verified?providerState(verified):null};
    },
    prepareMove(uci){
      if(quarantine)reject('QUARANTINED');
      if(verified&&TERMINAL.has(verified.status))reject('FINISHED');
      if(!available()||!view().state.moveReady){
        if(available()&&verified.status==='started'&&!verified.chessTerminal&&verified.turn!==plan.seat)reject('TURN');
        reject('STALE');
      }
      if(typeof uci!=='string'||!UCI.test(uci))reject('ILLEGAL_MOVE');
      try{pushUci(checkedBoard(verified.fen),uci);}catch{reject('ILLEGAL_MOVE');}
      return {version:1,planKey,gameId:plan.gameId,seat:plan.seat,generation,nextIndex:verified.moves.length,
        prefixSha256:prefixHash(verified.moves),uci};
    },
    reconcileMove(intent){
      if(!object(intent)||intent.version!==1||intent.gameId!==plan.gameId||intent.planKey!==planKey||intent.seat!==plan.seat||
         !bounded(intent.generation,1,generation)||!bounded(intent.nextIndex,0,MAX_PLIES-1)||
         typeof intent.prefixSha256!=='string'||!HASH.test(intent.prefixSha256)||typeof intent.uci!=='string'||!UCI.test(intent.uci))
         reject('RECEIPT');
      if(quarantine||(!available()&&!(verified&&TERMINAL.has(verified.status))))return {status:'unavailable'};
      const {moves,status}=verified;
      if(moves.length<intent.nextIndex||prefixHash(moves.slice(0,intent.nextIndex))!==intent.prefixSha256)
        return {status:'conflict'};
      if(moves.length>intent.nextIndex)return {status:moves[intent.nextIndex]===intent.uci?'confirmed':'conflict'};
      return {status:TERMINAL.has(status)?'terminal-unconfirmed':'pending'};
    }
  });
}
