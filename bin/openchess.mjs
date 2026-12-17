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
  openchess study_memory_list '{"player":"name","source":"pgn","timeControl":"unclassified","rated":null}'
  openchess match_submit -                  # read private request JSON from stdin
  openchess benchmark_pack '{"mode":"unassisted","seed":12}'
  openchess benchmark-grade pack.json responses.json conditions.json
  openchess benchmark-key suite.json private-key.json
  openchess benchmark-packet private-key.json prompts.json [--mode unassisted] [--format fen]
  openchess benchmark-lock prompts.json replies.json locked.json
  openchess benchmark-score private-key.json prompts.json locked.json new-report.json
  openchess benchmark-evaluate private-key.json prompts.json locked.json conditions.json arm.json
  openchess benchmark-compare arm-a.json arm-b.json --vary model
  openchess export new-file.json [--include-private-study-notes]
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
    const {positionals,values}=parseArgs({args,allowPositionals:true,options:{'include-private-study-notes':{type:'boolean'}}});
    if(positionals.length!==1)throw Error('Usage: openchess export new-file.json [--include-private-study-notes]');
    const includePrivateStudyNotes=values['include-private-study-notes']===true;
    writeFileSync(positionals[0],JSON.stringify(state(db=>exportPlayer(db,{includePrivateStudyNotes})),null,2)+'\n',{flag:'wx',mode:0o600});
    print({file:positionals[0],includesPrivateStudyNotes:includePrivateStudyNotes,warning:'Plaintext export can contain private game and repertoire data.'});return;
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
  if(['benchmark-key','benchmark-packet','benchmark-lock','benchmark-score','benchmark-evaluate','benchmark-compare'].includes(command)){
    const get=path=>JSON.parse(read(path));
    const put=(path,value)=>writeFileSync(path,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
    const seal=await import('../src/sealed-benchmark.mjs');
    const pairs=await import('../src/paired-benchmark.mjs');
    if(command==='benchmark-key'){
      if(args.length!==2)throw Error('Use suite.json and a new owner-private key path.');
      const key=seal.createSealedKey(get(args[0]));put(args[1],key);
      print({file:args[1],suite:key.digest,private:true,share:'Never send this path or content to the participant.'});return;
    }
    if(command==='benchmark-packet'){
      const {positionals,values}=parseArgs({args,allowPositionals:true,options:{mode:{type:'string'},format:{type:'string'}}});
      if(positionals.length!==2)throw Error('Use private-key.json and a new prompts path.');
      const packet=seal.sealedPacket(get(positionals[0]),values);
      put(positionals[1],packet);print({file:positionals[1],packet:packet.digest,answerFree:true});return;
    }
    if(command==='benchmark-lock'){
      if(args.length!==3)throw Error('Use prompts.json, replies.json and a new lock path.');
      const locked=seal.lockSealedResponses(get(args[0]),get(args[1]));
      put(args[2],locked);print({file:args[2],locked:locked.digest});return;
    }
    if(command==='benchmark-score'){
      if(args.length!==4)throw Error('Use private-key.json, prompts.json, locked.json and a new report path.');
      const [key,packet,locked]=args.slice(0,3).map(get);
      const grade=seal.gradeSealedResponses(key,packet,locked);
      put(args[3],{...grade,comparisonEligible:false,conditions:'not attested'});
      print({file:args[3],totals:grade.totals,comparisonEligible:false,caveat:grade.caveat});return;
    }
    if(command==='benchmark-evaluate'){
      if(args.length!==5)throw Error('Use private-key.json, prompts.json, locked.json, conditions.json and a new arm path.');
      const [key,packet,locked,conditions]=args.slice(0,4).map(get);
      const grade=seal.gradeSealedResponses(key,packet,locked);
      if(conditions.assistance!==grade.mode||conditions.representation!==grade.format)throw Error('Conditions do not match the actual packet format or assistance mode.');
      const manifest=pairs.lockPairManifest({cases:grade.cases,provenance:grade.provenance,independentGroups:grade.independentGroups,source:key.source+' | '+key.digest});
      const arm=pairs.lockPairArm({manifest,conditions,attempts:grade.attempts});
      put(args[4],{manifest,arm,packet:grade.packet,locked:grade.locked,totals:grade.totals});
      print({file:args[4],totals:grade.totals,conditionsRecorded:true,caveat:grade.caveat});return;
    }
    const {positionals,values}=parseArgs({args,allowPositionals:true,options:{vary:{type:'string'}}});
    if(positionals.length!==2||!values.vary)throw Error('Use two locked arms and one explicit --vary field.');
    const [a,b]=positionals.map(get);if(a.manifest?.digest!==b.manifest?.digest)throw Error('Arms must be from the same manifest.');
    print(pairs.compareBenchmarkPairs({manifest:a.manifest,armA:a.arm,armB:b.arm,comparison:{vary:values.vary}}));return;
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
