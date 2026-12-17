#!/usr/bin/env node
import {closeSync,openSync,readFileSync,readSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {parseArgs} from 'node:util';
import {defaultDb,openStore,exportPlayer,erasePlayer,importHistory,backupPlayer} from '../src/store.mjs';
import {boundedPgn} from '../src/history.mjs';

const usage=`OpenChess — Give your AI a chess brain.

  openchess doctor
  openchess import games.pgn
  openchess history '{"player":"name","result":"loss"}'
  openchess fetch-history lichess username [--limit 30]
  openchess analyze_position '{"fen":"…","permitted":true}'
  openchess analyze_game '{"id":"…","plies":[24,40],"permitted":true}'
  openchess coach_evidence '{"player":"name","source":"pgn","timeControl":"unclassified","rated":null}'
  openchess training_assign '{"player":"name","source":"pgn","timeControl":"unclassified","rated":null}'
  openchess coach_assess '{"player":"name"}'
  openchess coach_next '{"player":"name"}'
  openchess coach_attempt '{"id":"…","player":"name","move":"a1a8","hintsUsed":0}'
  openchess study exercise-id new-file.pgn
  openchess study-preview plan.json         # local only (exact private upload preview)
  openchess study-status plan-id            # local only
  openchess study-publish plan-id           # owner-local interactive approval
  openchess study-reconcile plan-id         # owner-local read-only provider check
  openchess match_create '{"match":"training"}'
  openchess match_view '{"match":"training"}'
  openchess bot-inspect bot-plan.json     # owner-local, reads an existing BOT game only
  openchess match_submit -                  # read private request JSON from stdin
  openchess benchmark_pack '{"mode":"unassisted","seed":12}'
  openchess benchmark-grade pack.json responses.json conditions.json
  openchess export new-file.json
  openchess backup new-file.sqlite
  openchess mcp-config claude-code
  openchess erase --confirm
  openchess mcp

Outputs JSON except help. OPENCHESS_DB selects locally owned state;
OPENCHESS_STOCKFISH selects a trusted local engine executable.
Use analysis only in settings where assistance is allowed.`;
function read(path,max=boundedPgn){
  const fd=path==='-'?0:openSync(path,'r');
  try{
    let count=0; const all=[];const buf=Buffer.alloc(32*1024);
    for(let n;(n=readSync(fd,buf,0,buf.length,null));){
      count+=n;if(count>max)throw Error('Input exceeds size limit');
      all.push(Buffer.from(buf.subarray(0,n)));
    }
    return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(all,count));
  } finally {if(fd!==0)closeSync(fd);}
}
function state(fn){const db=openStore();try{return fn(db);}finally{db.close();}}
function matchPath(id){const base=process.env.OPENCHESS_MATCH_DIR?resolve(process.env.OPENCHESS_MATCH_DIR):join(dirname(defaultDb()),'matches');mkdirSync(base,{recursive:true,mode:0o700});return join(base,id+'.sqlite');}
function print(x){process.stdout.write(JSON.stringify(x,null,2)+'\n');}
const args=process.argv.slice(2);const command=args.shift()??'help';
async function main(){
  if(['help','--help','-h'].includes(command)){console.log(usage);return;}
  if(command==='doctor'){
    const {doctor}=await import('../src/service.mjs');
    print({...doctor(),state:defaultDb()});return;
  }
  if(command==='import'){
    if(args.length!==1)throw Error('Usage: openchess import file.pgn');
    const pgn=read(args[0]);print(state(db=>importHistory(db,[{pgn}])));return;
  }
  if(command==='backup'){
    if(args.length!==1)throw Error('Usage: openchess backup new-file.sqlite');
    const db=openStore();
    try {await backupPlayer(db,args[0]);} finally {db.close();}
    print({file:args[0],restore:'Set OPENCHESS_DB to this copy to use it.'});return;
  }
  if(command==='mcp-config'){
    const {previewMcpConfig}=await import('../src/mcp.mjs');
    if(args.length!==1)throw Error('Usage: openchess mcp-config client');
    print(previewMcpConfig({client:args[0],node:process.execPath,entry:resolve(process.argv[1])}));return;
  }
  if(command==='export'){
    if(args.length!==1)throw Error('Usage: openchess export new-file.json');
    writeFileSync(args[0],JSON.stringify(state(exportPlayer),null,2)+'\n',{flag:'wx',mode:0o600});print({file:args[0]});return;
  }
  if(command==='erase'){
    if(args.length!==1||args[0]!=='--confirm')throw Error('Review openchess export first; erase requires --confirm');
    state(erasePlayer);print({playerDataCleared:true,notRemoved:['matches','backups','export files','external copies']});return;
  }
  if(command==='fetch-history'){
    const {fetchHistory}=await import('../src/platforms.mjs');
    const {positionals,values}=parseArgs({args,allowPositionals:true,options:{limit:{type:'string'}}});
    if(positionals.length!==2)throw Error('Usage: openchess fetch-history lichess|chess.com username [--limit 30]');
    const [platform,username]=positionals;const entries=await fetchHistory({platform,username,...(values.limit?{limit:Number(values.limit)}:{})});
    print({retrieved:entries.length,...state(db=>importHistory(db,entries))});return;
  }
  if(command==='bot-inspect'){
    if(args.length!==1)throw Error('Supply one local bot-plan JSON file. Never pass credentials.');
    const input=JSON.parse(read(args[0],16000));
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['owner','opponent','gameId','permitted'].includes(k))||
      input.permitted!==true||!['owner','opponent'].every(k=>typeof input[k]==='string'&&/^[A-Za-z0-9_-]{2,30}$/.test(input[k]))||
      input.owner.toLowerCase()===input.opponent.toLowerCase()||typeof input.gameId!=='string'||!/^[A-Za-z0-9]{8}$/.test(input.gameId))
      throw Error('Specify the existing BOT owner, distinct BOT opponent, eight-character game ID, and permission.');
    if(!process.stdin.isTTY||!process.stderr.isTTY)throw Error('Run this read in the BOT account owner’s local terminal.');
    const {createInterface}=await import('node:readline/promises');
    const {authorizeLichessBot}=await import('../src/lichess-auth.mjs');
    const {createLichessBotHttp}=await import('../src/lichess-bot-http.mjs');
    const rl=createInterface({input:process.stdin,output:process.stderr});
    const abort=new AbortController(), cancel=()=>abort.abort();process.once('SIGINT',cancel);
    try{
      const command='READ '+input.gameId;
      const asked=await rl.question('Read only BOT '+input.owner+' vs '+input.opponent+' in Lichess game '+input.gameId+'. Type '+command+' to continue: ',{signal:abort.signal});
      if(asked!==command)throw Error('BOT read cancelled.');
      const auth=await authorizeLichessBot({expectedAccount:input.owner,signal:abort.signal,
        onAuthorizationUrl:url=>process.stderr.write('Open this URL in the browser on this same computer. Never paste credentials in chat.\n'+url+'\n')});
      print(await createLichessBotHttp().openGame({token:auth.accessToken,owner:input.owner,opponent:input.opponent,gameId:input.gameId,signal:abort.signal}));return;
    }finally{process.removeListener('SIGINT',cancel);rl.close();}
  }
  if(['study-preview','study-status','study-publish','study-reconcile'].includes(command)){
    if(args.length!==1)throw Error('Use one local plan file or plan ID. Never pass credentials.');
    const ledger=await import('../src/study-journal.mjs');
    if(command==='study-preview'){
      const data=JSON.parse(read(args[0],32768));
      if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>!['owner','title','chapterTitle','fen','moves','permitted'].includes(k)))
        throw Error('Use only owner, title, chapterTitle, fen, moves and permitted in a study preview.');
      print(state(db=>ledger.draftStudy(db,data)));return;
    }
    if(command==='study-status'){print(state(db=>ledger.studyPlanStatus(db,args[0])));return;}
    if(!process.stdin.isTTY||!process.stderr.isTTY)throw Error("Run this command in the account owner's local terminal, not a connector or pipe.");
    const db=openStore();
    const {createInterface}=await import('node:readline/promises');
    const rl=createInterface({input:process.stdin,output:process.stderr});
    const abort=new AbortController();
    const cancel=()=>abort.abort();
    process.once('SIGINT',cancel);
    try{
      const plan=ledger.previewStudyPlan(db,args[0]);
      const isPublish=command==='study-publish';
      const actionable=isPublish?['draft','approved','created']:['creating','uncertain-create','importing','uncertain-import'];
      if(!actionable.includes(plan.state)){print(ledger.studyPlanStatus(db,args[0]));return;}
      const preview=JSON.stringify(plan.preview,null,2);
      process.stderr.write(preview+'\n');
      if(isPublish){
        const answer=await rl.question('Approve exactly this private study payload. Paste its local digest '+plan.digest+' or press Enter to cancel: ',{signal:abort.signal});
        if(answer!==plan.digest)throw Error('Study was not approved.');
      }else{
        const answer=await rl.question('Reconcile the earlier operation using read-only requests. Type RECONCILE to continue: ',{signal:abort.signal});
        if(answer!=='RECONCILE')throw Error('Reconciliation cancelled.');
      }
      const {authorizeLichess}=await import('../src/lichess-auth.mjs');
      const {createLichessStudyHttp}=await import('../src/lichess-study-http.mjs');
      const auth=await authorizeLichess({expectedAccount:plan.preview.owner,signal:abort.signal,
        onAuthorizationUrl:url=>process.stderr.write('Open this URL in the browser on this same computer. No secret belongs in chat.\n'+url+'\n')});
      if(isPublish&&plan.state==='draft')ledger.approveStudy(db,{id:args[0],expectedDigest:plan.digest,owner:plan.preview.owner});
      const execute=isPublish?ledger.runApprovedStudy:ledger.recoverStudy;
      print(await execute(db,{id:args[0],auth,http:createLichessStudyHttp(),signal:abort.signal}));return;
    }finally{process.removeListener('SIGINT',cancel);rl.close();db.close();}
  }
  if(command==='study'){
    const {buildStudyPgn}=await import('../src/platforms.mjs');
    const {exercise}=await import('../src/store.mjs');
    if(args.length!==2)throw Error('Usage: openchess study exercise-id new-file.pgn');
    const item=state(db=>exercise(db,args[0]));
    if(!item)throw Error('Exercise not found');
    const pgn=buildStudyPgn([{fen:item.fen,solution:[item.solutions[0]],title:'OpenChess training'}]);
    writeFileSync(args[1],pgn,{flag:'wx',mode:0o600});print({file:args[1],externalUpload:false});return;
  }
  if(command==='benchmark-grade'){
    if(args.length!==3)throw Error('Usage: openchess benchmark-grade pack.json responses.json conditions.json');
    const {gradeBenchmark}=await import('../src/benchmark.mjs');
    const [pack,responses,conditions]=args.map(x=>JSON.parse(read(x)));
    print(gradeBenchmark({pack,responses,conditions}));return;
  }
  const {service}=await import('../src/service.mjs');
  const handlers=service({withDb:state,matchPath});
  if(command==='mcp'){
    if(args.length)throw Error('Usage: openchess mcp');
    const {startMcp}=await import('../src/mcp.mjs');
    await startMcp({handlers});return;
  }
  if(!Object.hasOwn(handlers,command)||args.length>1)throw Error('Unknown command or extra arguments. Run openchess help.');
  if(command==='match_submit'&&args[0]!=='-')throw Error('Use stdin (-) for seat credentials; do not put them in process arguments');
  const input=JSON.parse(args[0]==='-'?read('-'):args[0]??'{}');
  print(await handlers[command].run(handlers[command].schema.parse(input)));
}
try{await main();}catch(error){console.error('OpenChess: '+error.message);process.exitCode=1;}
