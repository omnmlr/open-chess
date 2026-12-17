#!/usr/bin/env node
/** Optional helper for a deliberately isolated local/staged consumer deployment. */
import {chmodSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {fetchCareerHistory} from '../src/career-history.mjs';
import {buildCareerReport} from '../src/career.mjs';

const path=process.env.OPENCHESS_PUBLIC_HISTORY_SOCKET;
if(typeof path!=='string'||!isAbsolute(path)||path.length>100||path.includes('\0')) {
  process.stderr.write('Set an operator-controlled absolute Unix socket path in a private runtime directory.\n');process.exit(1);
}
process.umask(0o007);
const engineMode=process.env.OPENCHESS_PUBLIC_HISTORY_ENGINE;
if(engineMode!==undefined&&!['0','1'].includes(engineMode)){process.stderr.write('Invalid public history engine setting.\n');process.exit(1);}
const analyzeCareerGames=engineMode==='1'?(await import('../src/career-engine.mjs')).analyzeCareerGames:undefined;
const server=createPublicHistoryServer({fetchCareerHistory,buildCareerReport,...(analyzeCareerGames?{
  analyzeCareerGames:args=>analyzeCareerGames({...args,enginePath:process.env.OPENCHESS_STOCKFISH,
    maxGames:4,maxMoves:12,perGameMoves:3,nodes:4000,timeoutMs:20_000})
}:{})});
server.on('error',()=>{process.stderr.write('OpenChess public history helper failed to start.\n');process.exitCode=1;});
server.listen(path,()=>{
  chmodSync(path,0o660);
  process.stdout.write('OpenChess public history helper listening on its private local socket.\n');
});
for(const name of ['SIGINT','SIGTERM'])process.once(name,()=>server.close());
