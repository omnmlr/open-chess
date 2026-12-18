// Pure shared user-supplied Chess.com locator syntax. No provider access.
const CHESSCOM_ID=/^(live|daily)\/([0-9]{1,20})$/u;

export function normalizeChesscomId(value){
  if(typeof value!=='string'||value.length>256)return null;
  const direct=CHESSCOM_ID.exec(value);
  if(direct)return direct[1]+'/'+direct[2];
  const m=/^https:\/\/(?:www\.)?chess\.com\/(?:game\/(live|daily)|(live|daily)\/game)\/([0-9]{1,20})\/?$/u.exec(value);
  return m?(m[1]??m[2])+'/'+m[3]:null;
}
export const CHESSCOM_LOCATOR_HELP='The documented Chess.com archive requires one participant’s public username. The UTC completion month helps locate older games but is optional. Alternatively send the completed PGN.';

export function chesscomGameLocatorPreflight(args){
  if(args.platform!=='chess.com')return null;
  if(args.game!==undefined&&!normalizeChesscomId(args.game))
    return {kind:'public-game-job',status:'failed',code:'invalid_request',pollAfterSeconds:null,summary:'Use a canonical public Chess.com game link or live/ID or daily/ID, without query parameters.'};
  if(!args.username)
    return {kind:'public-game-job',status:'failed',code:'needs_locator',pollAfterSeconds:null,summary:CHESSCOM_LOCATOR_HELP};
  return null;
}
