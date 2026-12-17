import {createHash} from 'node:crypto';
import {createReadStream,lstatSync,readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {spawn} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {DEFAULT_POSITION} from 'chess.js';
import {checkedPosition,boundedInteger} from './engine.mjs';
import {pushUci} from './rules.mjs';

export const MAIA3_5M=Object.freeze({source:'https://github.com/CSSLab/maia3',sourceCommit:'1e13597c42d4858b7cfd7cfdae01e297263364b2',
  checkpoint:'https://huggingface.co/UofTCSSLab/Maia3-5M',checkpointRevision:'b6559de2398d7140b985f28fd2c19fb5e47ddabe',
  checkpointSha256:'ba14208b2992d85502f5fb501934abf6aaaeb355e9f3fdf90e326911f562524f',checkpointBytes:20968049});
const MAX_BATCH=64, MAX_OUTPUT=512*1024, MAX_LINE=8192;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
let active=false;
export class MaiaPolicyError extends Error{
  constructor(code,message){super(message);this.name='MaiaPolicyError';this.code=code;}
}
const fail=(code,message)=>new MaiaPolicyError(code,message);
const cancelled=signal=>{if(signal?.aborted)throw fail('cancelled','Local human-move prediction was cancelled.');};
const color=t=>t==='w'?'white':'black';
function prepared(input){
  if(input?.permitted!==true||input?.localModelOptIn!==true)throw fail('not_permitted','Use the optional local human-move model only with explicit opt-in in permitted offline study or training.');
  const {fen=DEFAULT_POSITION,moves=[],selfElo=1500,opponentElo=1500,topK=5,temperature=0}=input;
  if(!Array.isArray(moves)||moves.length>512||!Number.isSafeInteger(selfElo)||selfElo<500||selfElo>3000||
    !Number.isSafeInteger(opponentElo)||opponentElo<500||opponentElo>3000||!Number.isSafeInteger(topK)||topK<1||topK>5||![0,1].includes(temperature))
    throw fail('invalid_input','Use up to 512 legal history moves, rating conditions 500–3000, top one to five candidates, and temperature zero (argmax) or one (sample).');
  let position;
  try{position=checkedPosition(fen,moves);}catch{throw fail('invalid_position','Provide a legal standard-chess position and chronological UCI history.');}
  if(position.terminal())throw fail('terminal_position','There is no move to predict in a terminal position.');
  return {position,selfElo,opponentElo,topK:Math.min(topK,position.board.moves().length),temperature};
}
async function verifyOperator(runtime){
  if(runtime?.enabled!==true)throw fail('disabled','The optional local Maia-3 model is not configured or enabled. Stockfish remains available separately.');
  const {executable,checkpointPath}=runtime;
  if(typeof executable!=='string'||typeof checkpointPath!=='string'||!isAbsolute(executable)||!isAbsolute(checkpointPath))
    throw fail('configuration','The operator must configure the trusted installed Maia-3 UCI executable and pinned local checkpoint.');
  try{
    if(!lstatSync(executable).isFile()||!lstatSync(checkpointPath).isFile()||lstatSync(checkpointPath).size!==MAIA3_5M.checkpointBytes)throw Error();
    const digest=createHash('sha256');let bytes=0;
    for await(const part of createReadStream(checkpointPath)){
      cancelled(runtime.signal);bytes+=part.length;if(bytes>MAIA3_5M.checkpointBytes)throw Error();digest.update(part);
    }
    if(bytes!==MAIA3_5M.checkpointBytes||digest.digest('hex')!==MAIA3_5M.checkpointSha256)throw Error();
  }catch(e){if(e instanceof MaiaPolicyError)throw e;throw fail('configuration','The operator-supplied Maia-3 checkpoint did not match the pinned official file. Nothing was launched.');}
  // No arbitrary assistant-controlled flags, downloads, trusted-pickle switch,
  // scripts, shell or provider tokens. The operator must independently verify
  // the executable's installation/source and keep both files immutable.
  return {executable,args:['--model','maia3-5m','--checkpoint-path',checkpointPath,'--device','cpu','--no-use-amp',
    '--use-uci-history','--local-files-only','--temperature','0','--multipv','5']};
}
function legalSan(position,uci){
  if(typeof uci!=='string'||!UCI.test(uci))throw fail('invalid_engine_output','The local model returned an invalid move.');
  try{const m=pushUci(position.board,uci);position.board.undo();return m.san;}
  catch{throw fail('invalid_engine_output','The local model returned a move that is not legal in the supplied position.');}
}
/** Parse the documented Maia UCI policy-ranked line. Its GUI CP compatibility
 * field is deliberately ignored: Maia's WDL head predicts human game outcomes,
 * not searched Stockfish position value or move-policy probability. */
export function parseMaiaRankedLine(line,position){
  const match=/^info depth 1 multipv (\d+) score cp (-?\d+) wdl (\d+) (\d+) (\d+) pv (\S+)$/.exec(line);
  if(!match)return null;
  const rank=Number(match[1]),[win,draw,loss]=match.slice(3,6).map(Number),uci=match[6];
  if(!Number.isSafeInteger(rank)||rank<1||rank>5||![win,draw,loss].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=1000)||win+draw+loss!==1000)
    throw fail('invalid_engine_output','The local model returned an invalid policy rank or human-outcome distribution.');
  return {policyRank:rank,uci,san:legalSan(position,uci),humanOutcomeWdl:{win,draw,loss,units:'per-mille',
    perspective:color(position.board.turn()),basis:'Maia model predicts human-game outcomes for this candidate, not a search score or verified probability for this individual.'}};
}
function observedHwm(pid){
  if(process.platform!=='linux'||!pid)return null;
  try{return Number(/(?:^|\n)VmHWM:\s+(\d+)\s+kB/.exec(readFileSync(`/proc/${pid}/status`,'utf8'))?.[1])||null;}
  catch{return null;}
}
function childEnv(){
  // Deliberately do not inherit API keys, account tokens, arbitrary Python
  // module paths, model cache configuration or proxy environment variables.
  return {...Object.fromEntries(['PATH','SystemRoot','WINDIR','LANG','LC_ALL'].filter(k=>typeof process.env[k]==='string').map(k=>[k,process.env[k]])),
    HF_HUB_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',TRANSFORMERS_OFFLINE:'1',TORCH_FORCE_WEIGHTS_ONLY_LOAD:'1',
    PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1',OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1'};
}

/** Single explicitly opted-in request-local process. Batched mode is for local
 * public-archive evaluation, not a shared cross-user hosted model pool. */
function session(tasks,configuration,signal,timeoutMs){
  cancelled(signal);
  if(active)throw fail('busy','The optional local Maia model is already running.');
  active=true;
  return new Promise((resolve,reject)=>{
    let child;
    try{child=spawn(configuration.executable,configuration.args,{shell:false,windowsHide:true,env:childEnv(),stdio:['pipe','pipe','pipe']});}
    catch{active=false;reject(fail('unavailable','The local Maia model could not start.'));return;}
    const started=performance.now();let stage='uci',index=0,buffer='',error=null,outputBytes=0,stderrTail='',readyMs=null,
      goStarted=0,peakRssKiB=null,name=null,author=null,ranked=[],results=[];
    const options=new Set();
    const hwm=()=>{const v=observedHwm(child.pid);if(v!==null)peakRssKiB=Math.max(peakRssKiB??0,v);};
    const samples=setInterval(hwm,25);samples.unref?.();
    const timer=setTimeout(()=>die(fail('timeout','The local Maia model exceeded its configured wall-clock budget.')),timeoutMs);
    const abort=()=>die(fail('cancelled','Local human-move prediction was cancelled.'));
    const send=line=>child.stdin.write(line+'\n');
    function die(e){if(error)return;error=e;child.kill('SIGKILL');}
    signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    child.once('error',()=>die(fail('unavailable','The local Maia model could not start.')));
    child.stdin.on('error',()=>die(fail('unavailable','The local Maia model stopped responding.')));
    child.stderr.setEncoding('utf8');child.stderr.on('data',chunk=>{
      outputBytes+=Buffer.byteLength(chunk);stderrTail=(stderrTail+chunk).slice(-MAX_LINE);
      if(outputBytes>MAX_OUTPUT)die(fail('invalid_engine_output','The local model exceeded its output limit.'));
      else if(/warning:\s*(?:missing|unexpected) keys/i.test(stderrTail))
        die(fail('invalid_checkpoint','The local model did not load the expected checkpoint structure.'));
    });
    child.once('close',(code,exitSignal)=>{
      active=false;clearTimeout(timer);clearInterval(samples);signal?.removeEventListener('abort',abort);
      if(error)return reject(error);
      if(stage!=='quit'||code!==0||exitSignal||results.length!==tasks.length)
        return reject(fail('unavailable','The local Maia model did not return a complete verified response.'));
      resolve({queries:results,resources:{coldReadyMs:readyMs,totalWallMs:Math.round(performance.now()-started),
        observedKernelPeakRssKiB:peakRssKiB,cpuThreadsRequested:1,processes:1,queryCount:results.length,
        note:'Linux VmHWM sampled while process lived; null elsewhere. One CPU request-local model process. Maia is policy inference, not a node-bounded search.'}});
    });
    function setupTask(reset){
      const task=tasks[index];ranked=[];
      if(reset)send('ucinewgame');
      send(`setoption name SelfElo value ${task.selfElo}`);send(`setoption name OppoElo value ${task.opponentElo}`);
      send(`setoption name Temperature value ${task.temperature}`);send('setoption name TopP value 1');
      send(`setoption name MultiPV value ${task.topK}`);stage='ready';send('isready');
    }
    function line(value){
      if(stage==='uci'){
        if(value.startsWith('id name '))name=value.slice(8);if(value.startsWith('id author '))author=value.slice(10);
        const option=/^option name (.+) type \w/.exec(value)?.[1];if(option)options.add(option);
        if(value==='uciok'){
          if(name!=='Maia3'||author!=='CSSLab'||!['SelfElo','OppoElo','Temperature','TopP','MultiPV'].every(x=>options.has(x)))
            throw fail('configuration','The trusted executable did not advertise the expected Maia3 UCI interface.');
          setupTask(false);
        }
      }else if(stage==='ready'&&value==='readyok'){
        hwm();readyMs??=Math.round(performance.now()-started);const p=tasks[index].position;
        send(`position fen ${p.start}${p.moves.length?' moves '+p.moves.join(' '):''}`);stage='go';goStarted=performance.now();send('go nodes 1');
      }else if(stage==='go'){
        const task=tasks[index],row=parseMaiaRankedLine(value,task.position);
        if(row){if(row.policyRank!==ranked.length+1||row.policyRank>task.topK||ranked.some(r=>r.uci===row.uci))
          throw fail('invalid_engine_output','The local model returned incomplete or duplicate policy ranks.');ranked.push(row);}
        const best=/^bestmove (\S+)$/.exec(value)?.[1];if(best){
          const san=legalSan(task.position,best);
          if(ranked.length!==task.topK||(task.temperature===0&&ranked[0]?.uci!==best))
            throw fail('invalid_engine_output','The local model returned a mismatched or incomplete policy list.');
          hwm();results.push({kind:'maia3-human-move-policy',model:'Maia-3 5M',checkpointSha256:MAIA3_5M.checkpointSha256,
            fen:task.position.board.fen(),sideToMove:color(task.position.board.turn()),ratingCondition:{self:task.selfElo,opponent:task.opponentElo,
              note:'Rating-conditioned model input, not a certified opponent Elo.'},rankedMoves:ranked,
            selection:{uci:best,san,policyRank:ranked.find(r=>r.uci===best)?.policyRank??null,method:task.temperature===0?'policy-argmax':'policy-sampling'},
            resources:{queryWallMs:Math.round(performance.now()-goStarted)},sentExternal:false,
            boundary:'Human-move prediction using the operator-supplied local Maia-3 CPU process. UCI returns policy ranks, not move probabilities; its WDL is a human-outcome model, not Stockfish analysis, proof of strength, or a guarantee of this player’s behavior.'});
          index++;if(index<tasks.length)setupTask(true);else{stage='quit';child.stdin.end('quit\n');}
        }
      }
    }
    child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{
      if(error)return;
      try{outputBytes+=Buffer.byteLength(chunk);if(outputBytes>MAX_OUTPUT)throw fail('invalid_engine_output','The local model exceeded its output limit.');
        buffer+=chunk;let end;while((end=buffer.indexOf('\n'))>=0){if(end>MAX_LINE)throw fail('invalid_engine_output','The local model exceeded its line limit.');
          const value=buffer.slice(0,end).trim();buffer=buffer.slice(end+1);line(value);}
        if(buffer.length>MAX_LINE)throw fail('invalid_engine_output','The local model exceeded its line limit.');
      }catch(e){die(e instanceof MaiaPolicyError?e:fail('invalid_engine_output','The local model returned malformed output.'));}
    });
    if(!error)send('uci');
  });
}

/** Local opt-in policy experiment; no automatic install, network, hosted or
 * account registration. The runtime configuration is operator-controlled. */
export async function predictMaiaPolicyBatch(inputs,runtime={}){
  cancelled(runtime.signal);
  if(!Array.isArray(inputs)||inputs.length<1||inputs.length>MAX_BATCH)throw fail('invalid_input','Provide one to 64 explicitly opted-in local evaluation positions.');
  const tasks=inputs.map(prepared),configuration=await verifyOperator(runtime);
  const timeout=boundedInteger(runtime.timeoutMs??(tasks.length===1?15000:120000),'timeoutMs',1,120000);
  return session(tasks,configuration,runtime.signal,timeout);
}
export async function predictMaiaPolicy(input,runtime={}){
  const result=await predictMaiaPolicyBatch([input],runtime);
  return {...result.queries[0],processResources:result.resources};
}
