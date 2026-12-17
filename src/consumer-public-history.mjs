/** Local Unix-socket bridge for opt-in retrieval of expressly selected PUBLIC
 * completed games. It is never a general HTTP proxy, account provider or
 * caller-selected network URL. Deploy in a separate, least-privilege service. */
import {createServer,request as httpRequest} from 'node:http';
import {isAbsolute} from 'node:path';
import {performance} from 'node:perf_hooks';
import {createHash,randomBytes} from 'node:crypto';

const JOB_TTL=10*60_000,MAX_JOBS=4,JOB_TOKEN=/^[A-Za-z0-9_-]{43}$/;
const tokenHash=(token)=>createHash('sha256').update(token).digest('hex');
const INPUT_LIMIT=4096;
const OUTPUT_LIMIT=96*1024;
const PLATFORMS=new Set(['lichess','chess.com']);
const CLASSES=new Set(['ultraBullet','bullet','rapid','blitz','classical','correspondence','daily']);
const FIELDS=new Set(['platform','username','perPoolLimit','timeClasses','since','through','permitted','engineSample']);
function parseArgs(value){
  if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).some(k=>!FIELDS.has(k))||
    value.permitted!==true||(value.engineSample!==undefined&&value.engineSample!==true)||!PLATFORMS.has(value.platform)||typeof value.username!=='string'||
    !/^[A-Za-z0-9_-]{1,32}$/.test(value.username))throw new TypeError('invalid public history request');
  const timeClasses=value.timeClasses??['rapid','blitz'];
  const perPoolLimit=value.perPoolLimit??10;
  if(!Array.isArray(timeClasses)||!timeClasses.length||timeClasses.length>2||
    new Set(timeClasses).size!==timeClasses.length||timeClasses.some(x=>!CLASSES.has(x))||
    !Number.isSafeInteger(perPoolLimit)||perPoolLimit<1||perPoolLimit>20)
    throw new TypeError('invalid public history limits');
  const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=Date.UTC(9999,11,31);
  if(value.since!==undefined&&!time(value.since)||value.through!==undefined&&!time(value.through)||
    value.since!==undefined&&value.through!==undefined&&value.since>value.through)
    throw new TypeError('invalid time bounds');
  return {platform:value.platform,username:value.username,perPoolLimit,timeClasses,since:value.since,through:value.through,...(value.engineSample===true?{engineSample:true}:{})};
}
function json(res,status,object){
  const bytes=Buffer.from(JSON.stringify(object));
  if(bytes.length>OUTPUT_LIMIT){json(res,422,{error:'Report exceeded the pilot response bound; reduce the sample.'});return;}
  res.writeHead(status,{'content-type':'application/json','content-length':bytes.length,'cache-control':'no-store','x-content-type-options':'nosniff'});
  res.end(bytes);
}
async function input(req){
  const chunks=[];let bytes=0;
  for await(const chunk of req){bytes+=chunk.length;if(bytes>INPUT_LIMIT)throw new RangeError('too large');chunks.push(chunk);}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}

/** Programmatic server; the executable must bind a private Unix socket. */
export function createPublicHistoryServer({fetchCareerHistory,buildCareerReport,analyzeCareerGames,now=()=>performance.now()}={}){
  if(typeof fetchCareerHistory!=='function'||typeof buildCareerReport!=='function')throw new TypeError('Public history capability missing.');
  let active=false,last=-Infinity;
  const jobs=new Map();
  function cleanJobs(){for(const [k,v] of jobs)if(now()-v.created>JOB_TTL){v.controller.abort();jobs.delete(k);}}
  async function report(args,signal){
    const retrieved=await fetchCareerHistory({...args,signal});
    if(signal.aborted)throw new Error('cancelled');
    const selection={games:retrieved.games,player:args.username,from:args.since,through:args.through,timeClasses:args.timeClasses};
    const evidence=args.engineSample?await analyzeCareerGames({...selection,signal}):undefined;
    if(signal.aborted)throw new Error('cancelled');
    const out=buildCareerReport({...selection,engineEvidence:evidence});
    const result={...out,importCoverage:retrieved.coverage,importRejections:retrieved.rejected?.length??0};
    if(Buffer.byteLength(JSON.stringify(result))>OUTPUT_LIMIT-1024)throw new RangeError('report exceeds bound');
    return result;
  }
  function beginJob(args){
    const token=randomBytes(32).toString('base64url'),key=tokenHash(token);
    const controller=new AbortController();
    const entry={created:now(),status:'running',controller};
    jobs.set(key,entry);active=true;last=now();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(55_000)]);
    void (async()=>{
      try{
        const out=await report(args,signal);
        if(!signal.aborted&&entry.status==='running'){entry.report=out;entry.status='complete';}
      }catch{if(entry.status==='running')entry.status=signal.aborted?'timed-out':'failed';}
      finally{if(entry.status==='running')entry.status='failed';active=false;}
    })();
    return {kind:'career-import-job',status:'running',jobToken:token,expiresInSeconds:Math.round(JOB_TTL/1000),pollAfterSeconds:5,summary:'Public completed-game analysis started. Preserve the opaque job token and check status after a short interval.'};
  }
  function getJob(raw,res,cancel=false){
    if(!raw||Array.isArray(raw)||typeof raw!=='object'||Object.keys(raw).length!==1||
      typeof raw.jobToken!=='string'||!JOB_TOKEN.test(raw.jobToken)){json(res,400,{error:'Provide the opaque job token.'});return;}
    cleanJobs();
    const entry=jobs.get(tokenHash(raw.jobToken));
    if(!entry){json(res,404,{error:'This analysis job is unavailable or expired.'});return;}
    if(cancel&&entry.status==='running'){entry.status='cancelled';entry.controller.abort();}
    if(cancel&&entry.status==='complete'){delete entry.report;entry.status='cancelled';}
    if(entry.status==='complete'){json(res,200,{...entry.report,jobStatus:'complete'});return;}
    const summary=entry.status==='running'?'Still retrieving completed public games. Check again shortly.':entry.status==='cancelled'?'Analysis cancelled.':entry.status==='timed-out'?'Provider request timed out; try fewer games or supply completed PGN.':'The bounded public-game request could not complete; retry later or provide PGN.';
    json(res,200,{kind:'career-import-job',status:entry.status,jobToken:raw.jobToken,pollAfterSeconds:entry.status==='running'?5:null,summary});
  }
  const server=createServer({requestTimeout:12_000,headersTimeout:4_000,keepAliveTimeout:1_000,maxHeaderSize:4096},async(req,res)=>{
    if(!['/career','/career/start','/career/status','/career/cancel'].includes(req.url)||req.method!=='POST'){json(res,404,{error:'No such operation.'});return;}
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')||
      req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'){
      json(res,415,{error:'Use uncompressed JSON.'});return;
    }
    if(req.headers['content-length']&&Number(req.headers['content-length'])>INPUT_LIMIT){json(res,413,{error:'Request too large.'});return;}
    let raw;const bodyTimer=setTimeout(()=>req.destroy(),2_000);try{raw=await input(req);}catch{if(!res.destroyed)json(res,400,{error:'Provide a public chess username, allowed platform and small sample.'});return;}finally{clearTimeout(bodyTimer);}
    if(req.url==='/career/status'||req.url==='/career/cancel'){getJob(raw,res,req.url.endsWith('/cancel'));return;}
    let args;try{args=parseArgs(raw);}catch{json(res,400,{error:'Provide a public chess username, allowed platform and small sample.'});return;}
    if(args.engineSample&&typeof analyzeCareerGames!=='function'){json(res,422,{error:'Public engine sampling is not enabled on this helper. Use a supplied completed PGN for analysis.'});return;}
    // Check after waiting for body; no overlap.
    if(active||now()-last<30_000){json(res,429,{error:'Public history is busy. Try again in 30 seconds.'});return;}
    if(req.url==='/career/start'){
      cleanJobs();
      if(jobs.size>=MAX_JOBS){json(res,429,{error:'Job capacity reached; retry later.'});return;}
      json(res,202,beginJob(args));return;
    }
    active=true;last=now();
    const disconnect=new AbortController();
    const aborted=()=>disconnect.abort();
    res.once('close',aborted);
    const timeout=AbortSignal.timeout(10_500);
    const signal=AbortSignal.any([disconnect.signal,timeout]);
    try{
      json(res,200,await report(args,signal));
    }catch{if(!res.destroyed)json(res,502,{error:'Public games could not be retrieved within the pilot budget. Try fewer games or provide a completed PGN.'});}
    finally{res.off('close',aborted);active=false;}
  });
  server.maxConnections=3;
  const sweep=setInterval(cleanJobs,60_000);sweep.unref();
  server.once('close',()=>{clearInterval(sweep);for(const entry of jobs.values())entry.controller.abort();jobs.clear();});
  return server;
}

/** Read a bounded aggregate through an operator-selected local socket. */
function socketRequest(socketPath,path,args,{signal}={}){
  if(typeof socketPath!=='string'||!isAbsolute(socketPath)||socketPath.includes('\0')||socketPath.length>100)
    throw new TypeError('Use an absolute local Unix socket path.');
  return new Promise((resolve,reject)=>{
    const body=Buffer.from(JSON.stringify(args));
    const abort=AbortSignal.any([AbortSignal.timeout(11_500),...(signal?[signal]:[])]);
    const req=httpRequest({socketPath,method:'POST',path,headers:{'content-type':'application/json','content-length':body.length},signal:abort},res=>{
      let n=0;const chunks=[];
      res.on('data',chunk=>{n+=chunk.length;if(n>OUTPUT_LIMIT){res.destroy(new Error('Report response too large.'));return;}chunks.push(chunk);});
      res.on('error',reject);
      res.on('end',()=>{
        if(![200,202].includes(res.statusCode)){reject(new Error('Public history retrieval failed.'));return;}
        try{resolve(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));}catch{reject(new Error('Invalid public history response.'));}
      });
    });
    req.on('error',reject);req.end(body);
  });
}
export function createPublicHistoryClient({socketPath}={}){
  return (args,ctx)=>socketRequest(socketPath,'/career',{...parseArgs(args),permitted:true},ctx);
}
export function createPublicHistoryJobClient({socketPath}={}){
  const token=args=>{if(!args||Object.keys(args).length!==1||!JOB_TOKEN.test(args.jobToken??''))throw new TypeError('Invalid job token.');return {jobToken:args.jobToken};};
  return Object.freeze({
    start:(args,ctx)=>socketRequest(socketPath,'/career/start',{...parseArgs(args),permitted:true},ctx),
    status:(args,ctx)=>socketRequest(socketPath,'/career/status',token(args),ctx),
    cancel:(args,ctx)=>socketRequest(socketPath,'/career/cancel',token(args),ctx)
  });
}
