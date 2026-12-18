// Source-reported metadata for one validated public completed game. No profile
// scraping, external URL, whole-person identity or engine rating estimates.
// Preserve a distinct rating basis: Chess.com archive ratings are post-game.
const HANDLE=/^[A-Za-z0-9_-]{1,32}$/u;
const TIME_CLASSES=new Set(['ultraBullet','bullet','blitz','rapid','classical','correspondence','daily']);
const timeClass=x=>typeof x==='string'&&TIME_CLASSES.has(x)?x:undefined;
const name=x=>typeof x==='string'&&HANDLE.test(x)?x:null;
const numeric=x=>Number.isSafeInteger(x)&&x>=1&&x<=9999?x:null;
const pgnRating=x=>typeof x==='string'&&/^[0-9]{1,4}$/u.test(x)?numeric(Number(x)):null;
const bounded=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
export function lichessPresentationName(player){
  const id=name(player?.user?.id)??name(player?.userId),display=name(player?.user?.name);
  if(display&&id&&display.toLowerCase()!==id.toLowerCase())return id;
  return display??id;
}
function clock(initialSeconds,incrementSeconds){
  if(!bounded(initialSeconds,0,86400)||!bounded(incrementSeconds,0,3600)||initialSeconds+incrementSeconds===0)return null;
  const label=initialSeconds%60===0?`${initialSeconds/60}+${incrementSeconds}`:`${initialSeconds}s+${incrementSeconds}s`;
  return {label,initialSeconds,incrementSeconds};
}
function perMove(secondsPerMove){
  if(!bounded(secondsPerMove,1,365*86400))return null;
  const [value,unit]=secondsPerMove%86400===0?[secondsPerMove/86400,'day']:secondsPerMove%3600===0?[secondsPerMove/3600,'hour']:secondsPerMove%60===0?[secondsPerMove/60,'minute']:[secondsPerMove,'second'];
  return {label:`${value} ${unit}${value===1?'':'s'}/move`,secondsPerMove};
}
/** Bounded single-stage PGN time control; unsupported/missing remains unknown.
 * Exported for supplied-PGN presentation; caller decides its provenance. */
export function parsePresentationTimeControl(value){
  if(typeof value!=='string'||value.length>16)return null;
  const tc=/^(\d{1,6})(?:\+(\d{1,4}))?$/u.exec(value);
  if(tc)return clock(Number(tc[1]),Number(tc[2]??0));
  const daily=/^1\/(\d{1,8})$/u.exec(value);
  return daily?perMove(Number(daily[1])):null;
}
function compatibleControl(provider,header){
  if(provider&&header&&JSON.stringify(provider)!==JSON.stringify(header))return undefined;
  return provider??header??undefined;
}
function playerPresentation(playerName,headerRating,providerRating,platform,registered=true){
  const out={name:playerName??null};
  if(!out.name)return out;
  const pgn=pgnRating(headerRating),provider=numeric(providerRating);
  if(platform==='lichess'){
    // lila Player.make stores the player's perf rating at creation; after
    // completion GameRepo.setRatingDiffs records the change separately.
    if(registered&&provider!==null&&(pgn===null||provider===pgn))return {...out,rating:provider,ratingBasis:'pre-game'};
    if(provider!==null&&pgn!==null&&provider!==pgn)return out; // conflicting source fields
    return pgn!==null?{...out,rating:pgn,ratingBasis:'pgn-header'}:out;
  }
  // Official Chess.com monthly PubAPI defines white.rating/black.rating as
  // AFTER the game. A PGN field agreeing with that number is not evidence of
  // pre-game strength. If differing, do not invent the missing semantics.
  if(provider!==null&&(pgn===null||provider===pgn))return {...out,rating:provider,ratingBasis:'post-game'};
  return pgn!==null?{...out,rating:pgn,ratingBasis:'pgn-header'}:out;
}
function build(platform,sourceId,parsed,result,white,black,providerPlayers,timeControl,providerTimeClass){
  const registered=side=>Boolean(name(providerPlayers?.[side]?.user?.id)??name(providerPlayers?.[side]?.userId));
  return {source:'public-provider',public:true,platform,sourceId,
    white:playerPresentation(white,parsed.headers.WhiteElo,providerPlayers?.white?.rating,platform,registered('white')),
    black:playerPresentation(black,parsed.headers.BlackElo,providerPlayers?.black?.rating,platform,registered('black')),
    result,...(providerTimeClass?{timeClass:providerTimeClass}:{}),...(timeControl?{timeControl}:{})};
}
export function lichessPublicPresentation(raw,parsed,white,black){
  const conventional=raw.clock?clock(raw.clock.initial,raw.clock.increment):null;
  const correspondence=bounded(raw.daysPerTurn,1,365)?perMove(raw.daysPerTurn*86400):null;
  const provider=conventional&&correspondence?null:conventional??correspondence;
  return build('lichess',raw.id,parsed,parsed.result,white,black,raw.players,compatibleControl(provider,parsePresentationTimeControl(parsed.headers.TimeControl)),timeClass(raw.speed)??timeClass(raw.perf));
}
export function chesscomPublicPresentation(raw,parsed,white,black,sourceId){
  return build('chess.com',sourceId,parsed,parsed.result,white,black,{white:raw.white,black:raw.black},
    compatibleControl(parsePresentationTimeControl(raw.time_control),parsePresentationTimeControl(parsed.headers.TimeControl)),timeClass(raw.time_class));
}
