#!/usr/bin/env node
// Opt-in documented API smoke; one explicitly selected completed public game
// or published latest. Never stores/logs PGN or the upstream archive.
import {resolvePublicGame} from '../../src/public-game-resolver.mjs';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';

const [input,receiptPath]=process.argv.slice(2);
if(!input||!receiptPath){console.error('Usage: node qualify-public-game.mjs <one explicit resolver JSON request> <receipt output path>');process.exitCode=2;}
else{
  let receipt;
  let args;
  try{args=JSON.parse(input);}catch{console.error('Supply valid JSON matching the resolver contract.');process.exit(2);}
  const start=performance.now();let fetches=0;
  try{
    const r=await resolvePublicGame(args,{fetchImpl:async (...f)=>{fetches++;return fetch(...f);}});
    // Include evidence for a single explicitly retrieved game, never the
    // remaining month/archive rows, identities, access credentials or PGN.
    const {pgn,...meta}=r;
    receipt={platform:meta.platform,mode:args.game?'exact-id':args.yearMonth?'latest-month':'latest-published',
      status:'verified',sourceId:meta.sourceId,sourceUrl:meta.sourceUrl,result:meta.result,totalPlies:meta.totalPlies,
      selection:meta.selection,providerFreshness:meta.providerFreshness,completedAt:meta.completedAt,
      pgnBytes:Buffer.byteLength(pgn),pgnSha256:createHash('sha256').update(pgn).digest('hex'),fetches,wallMs:Math.round(performance.now()-start)};
  }catch(e){
    receipt={status:'unqualified',errorCode:e.code??'unknown',message:e.name==='PublicGameError'?e.message:'Public request failed.',
      fetches,wallMs:Math.round(performance.now()-start)};
    process.exitCode=1;
  }
  // Keep the output private until its public data is reviewed for sharing.
  writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt,null,2));
}
