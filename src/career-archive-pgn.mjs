/**
 * Local file/stream import for a PGN archive. This is not a remote tool and
 * never resolves a caller-supplied network path. A user-approved file stream
 * can contain arbitrarily many complete games; memory is bounded by one
 * bounded game and a small commit batch. Replay still happens in SQLite
 * archive admission via the existing legal PGN parser.
 */
import {createReadStream} from 'node:fs';
const MAX_GAME=2*1024*1024, BATCH_BYTES=1024*1024, BATCH_GAMES=100;
const RESULT=/^(?:\d+\.(?:\.\.)?)?[.]*(?:1-0|0-1|1\/2-1\/2|\*)$/;
export async function appendCareerPgnStream(archive,token,chunks,{signal}={}){
  if(typeof archive?.appendPgn!=='function'||!chunks||typeof chunks[Symbol.asyncIterator]!=='function')throw new TypeError('Choose a local PGN archive and an async input stream.');
  let game='',move='',batch=[],bytes=0,committed=0;
  let brace=false,lineComment=false,tag=false,quoted=false,escape=false,variation=0,bol=true;
  function flushBatch(){
    if(!batch.length)return;
    archive.appendPgn(token,batch.join('\n'));committed+=batch.length;batch=[];bytes=0;
  }
  function flushGame(){
    if(!game.trim()){game='';return;}
    const size=Buffer.byteLength(game);
    if(size>MAX_GAME)throw new RangeError('A single PGN game exceeds the parser bound; previous batches remain saved.');
    if(batch.length&&(bytes+size>BATCH_BYTES||batch.length>=BATCH_GAMES))flushBatch();
    if(size>BATCH_BYTES){archive.appendPgn(token,game);committed++;}
    else{batch.push(game);bytes+=size+1;}
    game='';
  }
  function finishMove(){
    if(move&&variation===0&&RESULT.test(move)){move='';flushGame();return;}
    move='';
  }
  const decoder=new TextDecoder('utf-8',{fatal:true});
  function ingest(text){
    for(const c of text){
      // A top-level result token belongs to the preceding game, while a
      // comment after the token can be carried as harmless leading trivia.
      if(!brace&&!lineComment&&!tag&&(/[\s{}()[\];]/.test(c)||c==='$'))finishMove();
      game+=c;
      if(game.length>MAX_GAME)throw new RangeError('A PGN game or malformed segment exceeds the parser bound; previous batches remain saved.');
      if(lineComment){if(c==='\n')lineComment=false;}
      else if(brace){if(c==='}')brace=false;}
      else if(tag){
        if(quoted){if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')quoted=false;}
        else if(c==='"')quoted=true;else if(c===']')tag=false;
      }else if(c==='{')brace=true;
      else if(c===';'||c==='%'&&bol)lineComment=true;
      else if(c==='['&&variation===0)tag=true;
      else if(c==='(')variation++;
      else if(c===')')variation=Math.max(0,variation-1);
      else if(!/\s/.test(c)&&variation===0){if(move.length<100)move+=c;else move='!overlong-token';}
      bol=c==='\n';
    }
  }
  for await(const chunk of chunks){
    signal?.throwIfAborted();ingest(typeof chunk==='string'?chunk:decoder.decode(chunk,{stream:true}));
  }
  ingest(decoder.decode());finishMove();flushGame();flushBatch();
  return {...archive.status(token),committedSegments:committed};
}
export async function appendCareerPgnFile(archive,token,path,{signal}={}){
  // Only trusted local CLI/operator calls this; there is intentionally no
  // consumer-network bridge to local files.
  if(typeof path!=='string'||!path)throw new TypeError('Choose a local PGN file.');
  return appendCareerPgnStream(archive,token,createReadStream(path,{highWaterMark:64*1024}),{signal});
}
