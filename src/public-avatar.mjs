// Narrow public profile-photo boundary. Only the exact Chess.com profile of
// a game participant may identify its own documented 200x200 JPEG CDN image;
// callers can't supply a URL or profile body. No remote UI fetch.
import {Worker} from 'node:worker_threads';
const ORIGIN='https://images.chesscomfiles.com';
const API='https://api.chess.com';
const JPEG_DATA='data:image/jpeg;base64,';
const HANDLE=/^[A-Za-z0-9_-]{1,32}$/u;
export const PUBLIC_AVATAR_LIMITS=Object.freeze({profileBytes:64*1024,imageBytes:128*1024,thumbnailBytes:2048,pixels:48,workerMs:900});
export function avatarLocator(profile,username){
  if(typeof username!=='string'||!HANDLE.test(username)||typeof profile?.username!=='string'||profile.username.toLowerCase()!==username.toLowerCase()||
    profile['@id']!==API+'/pub/player/'+username.toLowerCase()||!Number.isSafeInteger(profile.player_id)||profile.player_id<=0||
    typeof profile.avatar!=='string'||profile.avatar.length>256)return null;
  let u;try{u=new URL(profile.avatar);}catch{return null;}
  if(u.origin!==ORIGIN||u.username||u.password||u.port||u.search||u.hash||u.href!==profile.avatar)return null;
  // Require the official self profile's own player ID and a documented
  // thumbnail-sized representation. Never follow returned arbitrary URLs.
  const m=/^\/uploads\/v1\/user\/([0-9]{1,16})\.[A-Za-z0-9_-]{1,64}\.200x200[o]?\.[A-Za-z0-9_-]{1,64}\.(?:jpeg|jpg)$/u.exec(u.pathname);
  return m&&m[1]===String(profile.player_id)?u.href:null;
}
export async function makePublicAvatarThumbnail(bytes,{signal}={}){
  if(!(bytes instanceof Uint8Array)||bytes.length<16||bytes.length>PUBLIC_AVATAR_LIMITS.imageBytes||signal?.aborted)return null;
  return await new Promise(resolve=>{
    let finished=false,worker,timer;
    const finish=value=>{
      if(finished)return;finished=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
      // Await termination before letting the caller start another decoder.
      if(worker)worker.terminate().then(()=>resolve(value),()=>resolve(value));
      else resolve(value);
    };
    const abort=()=>finish(null);
    try{
      worker=new Worker(new URL('./public-avatar-thumbnail-worker.mjs',import.meta.url),{
        workerData:Uint8Array.from(bytes),execArgv:[],resourceLimits:{maxOldGenerationSizeMb:32,maxYoungGenerationSizeMb:8,stackSizeMb:1},
      });
    }catch{return finish(null);}
    timer=setTimeout(abort,PUBLIC_AVATAR_LIMITS.workerMs);
    worker.once('error',abort);worker.once('exit',()=>finish(null));
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted){abort();return;}
    worker.once('message',value=>{
      if(typeof value!=='string'||value.length>Math.ceil(PUBLIC_AVATAR_LIMITS.thumbnailBytes/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/u.test(value))return finish(null);
      const b=Buffer.from(value,'base64');
      if(b.length<16||b.length>PUBLIC_AVATAR_LIMITS.thumbnailBytes||b.toString('base64')!==value||b[0]!==0xff||b[1]!==0xd8||b.at(-2)!==0xff||b.at(-1)!==0xd9)return finish(null);
      finish(JPEG_DATA+value);
    });
  });
}
