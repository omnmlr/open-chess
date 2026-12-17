import {DEFAULT_POSITION} from 'chess.js';
import {checkedBoard} from './rules.mjs';
import {createHash} from 'node:crypto';
const resultTokens = ['1-0','0-1','1/2-1/2','*'];
const relevant = ['Event','Site','Date','UTCDate','UTCTime','Round','White','Black','Result','WhiteElo','BlackElo','TimeControl','ECO','Opening','Termination','Variant','SetUp','FEN'];
export const digest = value => createHash('sha256').update(value).digest('hex');
export const uci = move => move.from + move.to + (move.promotion ?? '');
export const boundedPgn = 8*1024*1024;

// PGN clock tags are post-move remaining time, not elapsed thinking time. Keep
// only bounded, unambiguous top-level numeric clock data; never retain prose or
// evaluation claims from untrusted annotations.
function commentClock(text) {
  if (!text.includes('[%clk')) return undefined;
  const tags = text.match(/\[%clk[^\]]{0,128}\]/g) ?? [];
  if (tags.length !== 1 || text.split('[%clk').length !== 2) return null;
  const m = /^\[%clk\s+(\d{1,3}):([0-5]\d):([0-5]\d(?:\.\d{1,3})?)\s*\]$/.exec(tags[0]);
  if (!m) return null;
  const seconds = Number(m[1])*3600+Number(m[2])*60+Number(m[3]);
  return Number.isFinite(seconds) && seconds <= 86400 ? seconds : null;
}

/** Frame top-level movetext safely; keep unambiguous clock tags only. */
export function framePgn(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw)>boundedPgn) throw Error('PGN must be text, at most 8 MiB');
  const pgn = raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const frames=[]; let headers=Object.create(null), moves=[], clocks=new Map(), parens=0, i=0, bad=null, token='';
  const flush = () => {
    if (!moves.length && !Object.keys(headers).length && !bad) return;
    if (frames.length >= 10000) throw Error('PGN contains more than 10,000 games');
    frames.push({headers,moves,bad,clocks}); headers=Object.create(null); moves=[]; clocks=new Map(); bad=null;
  };
  const emit = () => {
    if (!token) return;
    const t=token; token='';
    if (parens) return;
    if (moves.length>=6000) {bad='Game exceeds move budget'; return;}
    moves.push(t);
    if(resultTokens.includes(t)) flush();
  };
  while(i<pgn.length){
    const ch=pgn[i];
    if (/\s/.test(ch)) { emit(); i++; continue; }
    if (ch===';' || (ch==='%' && (i===0 || pgn[i-1]==='\n'))) {emit();const end=pgn.indexOf('\n',i);i=end<0?pgn.length:end+1; continue;}
    if (ch==='{') {
      emit();const end=pgn.indexOf('}',i+1);if(end<0){bad='Unterminated comment';break;}
      if (!parens && moves.length && !/^\d+\.+$|^\.+$/.test(moves.at(-1)) ) {
        const candidate=pgn.indexOf('[%clk',i+1);
        const value=end-i<=8192?commentClock(pgn.slice(i+1,end)):candidate>=0&&candidate<end?null:undefined;
        if (value!==undefined) clocks.set(moves.length-1,clocks.has(moves.length-1)?null:value);
      }
      i=end+1;continue;
    }
    if(ch==='(' || ch===')'){emit(); if(ch==='(')parens++; else if(parens)parens--; else bad='Unexpected variation close'; i++;continue;}
    if(ch==='$'){emit();i++;const m=/^\d{1,8}/.exec(pgn.slice(i,i+9));if(m)i+=m[0].length;else if(!parens)bad='Invalid annotation';continue;}
    if(ch==='[' && !parens){
      emit(); if (moves.length) flush();
      const tag=/^\[\s*([A-Za-z][A-Za-z0-9_]*)\s+"((?:[^"\\\x00-\x1f]|\\["\\])*)"\s*\]/.exec(pgn.slice(i,i+3000));
      if(!tag){
        bad='Malformed PGN tag';const e=pgn.indexOf('\n',i);i=e<0?pgn.length:e+1;continue;
      }
      if(tag[1]==='Event' && (Object.hasOwn(headers,'Event')||bad)) {bad??='New Event tag before a completed game';flush();}
      if(Object.hasOwn(headers,tag[1])) bad='Duplicate PGN tag';
      else if(relevant.includes(tag[1])) headers[tag[1]]=tag[2].replace(/\\(["\\])/g,'$1').slice(0,512);
      i+=tag[0].length;continue;
    }
    if(token.length<100)token+=ch;else if(!parens)bad='Overlong token';
    i++;
  }
  if(parens) bad='Unterminated variation';
  emit();flush();return frames;
}

export function parseFrame({headers, moves, bad, clocks}, source='pgn', sourceId=null) {
  if(bad) throw Error(bad);
  if (!['pgn','lichess','chess.com'].includes(source)) throw Error('Unknown source');
  if (headers.Variant && !['standard','chess','normal'].includes(headers.Variant.toLowerCase())) throw Error('Only standard chess is supported');
  if(headers.SetUp==='1' && !headers.FEN) throw Error('SetUp requires a FEN');
  const board = checkedBoard(headers.FEN || DEFAULT_POSITION);
  const startFen=board.fen();
  const row=[];let result=null;const repetitions=new Map();
  const register=()=>{const k=board.fen().split(' ').slice(0,4).join(' ');const n=1+(repetitions.get(k)??0);repetitions.set(k,n);return n;};
  let occurrences=register();
  const drawn=()=>board.isStalemate()||board.isInsufficientMaterial()||(!board.isCheckmate()&&(Number(board.fen().split(' ')[4])>=150||occurrences>=5));
  for(const [index,raw] of moves.entries()){
    const m=raw.replace(/^\d+\.(?:\.\.)?/,'').replace(/^[.]+/,'').replace(/[!?]+$/,'');
    if(!m)continue;
    if(resultTokens.includes(m)){result=m;continue;}
    if(board.isCheckmate()||drawn())throw Error('Game contains a move after automatic termination');
    if(row.length>=1000)throw Error('Game exceeds 1,000 plies');
    const before=board.fen();const action=board.move(m,{strict:true});
    if(action.from===action.to)throw Error('Analysis-only null moves are not legal game moves');
    occurrences=register();
    const clockSeconds=clocks?.get(index);
    row.push({ply:row.length+1,turn:action.color,san:action.san,uci:uci(action),before,after:board.fen(),...(Number.isFinite(clockSeconds)?{clockSeconds}:{})});
  }
  if(!row.length) throw Error('No moves found');
  if(headers.Result && !resultTokens.includes(headers.Result)) throw Error('Invalid Result tag');
  if(result && headers.Result && result!==headers.Result)throw Error('Result does not match movetext');
  result??='*';
  if(board.isCheckmate() && result!=='*' && result!==(board.turn()==='w'?'0-1':'1-0')) throw Error('Result contradicts checkmate');
  if(drawn()&&result!=='*'&&result!=='1/2-1/2') throw Error('Result contradicts a drawn position');
  const line=row.map(x=>x.uci).join(' ');
  // Avoid collapsing distinct games that happen to play the same line.
  const identity=(headers.White && headers.Black) ? [headers.White,headers.Black,headers.UTCDate??headers.Date??'',headers.UTCTime??'',headers.Round??''].map(x=>x.trim().toLowerCase()) : ['anonymous'];
  const id=digest(JSON.stringify([startFen,line,result,identity])).slice(0,32);
  const clean=Object.fromEntries(Object.entries(headers).filter(([k])=>k!=='FEN'&&k!=='SetUp'));
  return {id,source,sourceId,startFen,endFen:board.fen(),headers:clean,result,plies:row,complete:result!=='*'};
}
export function parsePgn(raw,source='pgn',sourceId=null) {
  const games=[], rejected=[];
  framePgn(raw).forEach((frame,index)=>{
    try {games.push(parseFrame(frame,source,sourceId));}
    catch(error){rejected.push({game:index+1,reason:String(error.message).slice(0,160)});}
  });
  return {games,rejected};
}
