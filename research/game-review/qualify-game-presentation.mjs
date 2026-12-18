#!/usr/bin/env node
// Explicit opt-in one public completed game only. Like the resolver smoke,
// prints no upstream archive, PGN, profile body, external photo URL or pixels.
import {resolvePublicGame} from '../../src/public-game-resolver.mjs';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import jpeg from 'jpeg-js';
const [input]=process.argv.slice(2);
if(!input){console.error('Usage: node qualify-game-presentation.mjs <one explicit completed public game JSON request>');process.exit(2);}
try{
  const request=JSON.parse(input);let fetches=0;const started=performance.now();
  const g=await resolvePublicGame(request,{fetchImpl:async (...args)=>{fetches++;return fetch(...args);}});
  const {white,black,...rest}=g.presentation;
  function participant(x){
    const {avatar,...info}=x;if(!avatar)return info;
    const b=Buffer.from(avatar.dataUri.split(',')[1],'base64');const decoded=jpeg.decode(b,{useTArray:true,tolerantDecoding:false,maxResolutionInMP:.003,maxMemoryUsageInMB:4});
    if(decoded.width!==48||decoded.height!==48||b.length>2048)throw Error('Invalid normalized avatar.');
    return {...info,avatar:{source:avatar.source,observedAt:avatar.observedAt,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex'),width:decoded.width,height:decoded.height}};
  }
  console.log(JSON.stringify({selection:g.selection,source:g.sourceUrl,result:g.result,totalPlies:g.totalPlies,
    pgnSha256:createHash('sha256').update(g.pgn).digest('hex'),presentation:{...rest,white:participant(white),black:participant(black)},
    fetches,wallMs:Math.round(performance.now()-started),avatarRequested:request.includeAvatars===true},null,2));
}catch(error){console.error(error.name==='PublicGameError'?error.code:'qualification-failed');process.exitCode=1;}
