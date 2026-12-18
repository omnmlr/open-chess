#!/usr/bin/env node
/** Optional helper for a deliberately isolated local/staged consumer deployment. */
import {chmodSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {createPublicHistoryServer} from '../src/consumer-public-history.mjs';
import {fetchCareerHistory} from '../src/career-history.mjs';
import {buildCareerReport} from '../src/career.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {resolvePublicGame} from '../src/public-game-resolver.mjs';

const path=process.env.OPENCHESS_PUBLIC_HISTORY_SOCKET;
if(typeof path!=='string'||!isAbsolute(path)||path.length>100||path.includes('\0')) {
  process.stderr.write('Set an operator-controlled absolute Unix socket path in a private runtime directory.\n');process.exit(1);
}
process.umask(0o007);
const engineMode=process.env.OPENCHESS_PUBLIC_HISTORY_ENGINE;
if(engineMode!==undefined&&!['0','1'].includes(engineMode)){process.stderr.write('Invalid public history engine setting.\n');process.exit(1);}
const archiveMode=process.env.OPENCHESS_PUBLIC_HISTORY_ARCHIVE;
const archiveDb=process.env.OPENCHESS_PUBLIC_HISTORY_ARCHIVE_DB;
const archiveMib=process.env.OPENCHESS_PUBLIC_HISTORY_ARCHIVE_MAX_MIB??'512';
if(archiveMode!==undefined&&!['0','1'].includes(archiveMode)||archiveMode==='1'&&(!archiveDb||!isAbsolute(archiveDb)||!/^\d{1,6}$/.test(archiveMib))){
  process.stderr.write('Full public history needs an explicitly enabled private durable database path and disk quota.\n');process.exit(1);
}
let careerArchive;
try{if(archiveMode==='1')careerArchive=createCareerArchive({path:archiveDb,maxBytes:Number(archiveMib)*1024*1024});}
catch{process.stderr.write('Full public history database is unavailable.\n');process.exit(1);}
const server=createPublicHistoryServer({fetchCareerHistory,buildCareerReport,allowEngineEvidence:engineMode==='1',careerArchive,resolvePublicGame});
server.on('error',()=>{process.stderr.write('OpenChess public history helper failed to start.\n');process.exitCode=1;});
server.listen(path,()=>{
  chmodSync(path,0o660);
  process.stdout.write('OpenChess public history helper listening on its private local socket.\n');
});
for(const name of ['SIGINT','SIGTERM'])process.once(name,()=>server.close());
