#!/usr/bin/env node
// Trusted operator's offline account-management commands. Not an MCP tool.
import {lstatSync,openSync,closeSync,readFileSync,writeFileSync,unlinkSync,linkSync,mkdtempSync,rmSync} from 'node:fs';
import {dirname,isAbsolute,resolve,join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {accountStoreFromEnv,startAccountService} from '../src/account-service.mjs';
import {restoreAccountBackup} from '../src/account-store.mjs';

const USAGE=`OpenChess optional account service (staged)
Set OPENCHESS_ACCOUNT_DB to a private absolute database path.
  serve                       Start the opt-in loopback resource server (see docs/account-staging.md).
  create-local                Create a local operator-managed account; print its ID.
  issue-local ID TOKEN_FILE   Save a new local bearer to a fresh private file (never stdout).
  export TOKEN_FILE OUTPUT    Export the authenticated owner's private data to a fresh private file.
  erase TOKEN_FILE            Erase that profile after typed interactive confirmation.
  revoke-local TOKEN_FILE     Revoke that local bearer.
  backup BACKUP_FILE          Create a private session-free snapshot.
  list-ids OUTPUT             Save current account IDs to a private file for operator reconciliation.
  restore SOURCE DEST SURVIVOR_LIST
                              Restore offline into a fresh file using a reconciled JSON ID list.
Use export-oauth / erase-oauth with an external-provider manage-scoped access
token obtained through its supported human authorization flow.
TOKEN_FILE, OUTPUT and backup files must be absolute and inside a private directory.
Never paste these tokens or exports into an assistant conversation.`;

const ownerOk=s=>s.isFile()&&s.nlink===1&&(process.platform==='win32'||(s.mode&0o077)===0&&
  (process.getuid===undefined||s.uid===process.getuid()));
function privatePath(path){
  if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path)
    throw new TypeError('Choose an absolute private file path.');
  const dir=lstatSync(dirname(path));
  if(!dir.isDirectory()||process.platform!=='win32'&&((dir.mode&0o077)!==0||process.getuid!==undefined&&dir.uid!==process.getuid()))
    throw new TypeError('Use an existing operator-owned private directory.');
}
function readPrivate(path,max){
  privatePath(path);
  const stat=lstatSync(path);
  if(!ownerOk(stat)||stat.size>max)throw new TypeError('Use a small, private regular file.');
  const data=readFileSync(path);
  if(data.length>max)throw new TypeError('Input file exceeds its limit.');
  return new TextDecoder('utf-8',{fatal:true}).decode(data);
}
function newPrivate(path,make){
  privatePath(path);
  const fd=openSync(path,'wx',0o600);let done=false;
  try{const value=make();writeFileSync(fd,value);done=true;}
  finally{closeSync(fd);if(!done)unlinkSync(path);}
}
function outputJson(path,value){newPrivate(path,()=>JSON.stringify(value,null,2)+'\n');}
function outputPrivateExport(path,player){
  privatePath(path);
  const stage=mkdtempSync(join(dirname(path),'.openchess-export-'));
  try{
    const file=join(stage,'profile.json'),fd=openSync(file,'wx',0o600);
    try{player.writeProfileExport(chunk=>writeFileSync(fd,chunk));}finally{closeSync(fd);}
    linkSync(file,path); // atomic no-overwrite publication
  }finally{rmSync(stage,{recursive:true,force:true});}
}
const counts={serve:0,'create-local':0,'issue-local':2,export:2,'export-oauth':2,erase:1,'erase-oauth':1,'revoke-local':1,backup:1,'list-ids':1,restore:3};
async function main(args){
  const [cmd,...rest]=args;
  if(cmd===undefined||cmd==='--help'){console.log(USAGE);return;}
  if(!Object.hasOwn(counts,cmd)||rest.length!==counts[cmd])throw new TypeError('Invalid command; run with --help.');
  if(cmd==='serve'){
    const service=await startAccountService();
    console.log('Staged OpenChess accounts listening on private loopback port '+service.port+'. TLS/provider qualification remains required.');
    const close=()=>{service.close().then(()=>process.exitCode=0).catch(()=>process.exitCode=1);};
    process.once('SIGTERM',close);process.once('SIGINT',close);return;
  }
  if(cmd==='restore'){
    const keepAccountIds=JSON.parse(readPrivate(rest[2],1024*1024));
    const outcome=await restoreAccountBackup(rest[0],rest[1],{keepAccountIds});
    console.log(JSON.stringify(outcome));return;
  }
  const oauth=cmd.endsWith('-oauth');
  const store=accountStoreFromEnv(process.env,{oauth});
  try{
    if(cmd==='create-local'){console.log(store.createLocalAccount());return;}
    if(cmd==='issue-local'){
      let issued;
      try{
        newPrivate(rest[1],()=>{issued=store.issueLocalSession(rest[0]);return issued.token+'\n';});
      }catch(e){
        if(issued)store.authenticateLocal(issued.token).revokeLocalSession();
        throw e;
      }
      console.log('Local session saved privately; expires '+new Date(issued.expiresAt).toISOString()+'.');return;
    }
    if(cmd==='backup'){console.log(JSON.stringify(await store.backupTo(rest[0])));return;}
    if(cmd==='list-ids'){outputJson(rest[0],store.listAccountIds());console.log('Account IDs saved privately. Reconcile them before restoring.');return;}
    const token=readPrivate(rest[0],4100).trim();
    if(cmd==='erase'||cmd==='erase-oauth'){
      if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('Profile erasure requires interactive confirmation by the owner.');
      // Confirm before obtaining the short OAuth request handle.
      const reader=createInterface({input:process.stdin,output:process.stdout});
      let confirm;
      try{confirm=await reader.question('Type DELETE MY OPENCHESS PROFILE to erase the authenticated profile: ');}
      finally{reader.close();}
      if(confirm!=='DELETE MY OPENCHESS PROFILE')throw Error('Profile was not erased.');
      const player=oauth?await store.authenticateOAuth(token):store.authenticateLocal(token);
      player.eraseProfile({confirm});console.log('Profile erased from the current account DB. Earlier backups need their separate retention procedure.');return;
    }
    const player=oauth?await store.authenticateOAuth(token):store.authenticateLocal(token);
    if(cmd==='revoke-local'){player.revokeLocalSession();console.log('Local session revoked.');return;}
    if(cmd==='export'||cmd==='export-oauth'){
      outputPrivateExport(rest[1],player);console.log('Owner export saved privately.');return;
    }
  }finally{store.close();}
}
main(process.argv.slice(2)).catch(error=>{
  // SQLite/network failures can include private paths or provider contents.
  console.error(error instanceof TypeError||error?.name==='AccountError'?error.message:'Account command could not complete. Check the private configuration and service state.');
  process.exitCode=1;
});
