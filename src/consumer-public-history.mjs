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
const PRIVATE_EVIDENCE_LIMIT=3*1024*1024;
const PLATFORMS=new Set(['lichess','chess.com']);
const CLASSES=new Set(['ultraBullet','bullet','rapid','blitz','classical','correspondence','daily']);
const ARCHIVE_ROUTES=new Set(['/career/archive/start','/career/archive/status','/career/archive/resume','/career/archive/refresh','/career/archive/cancel','/career/archive/report','/career/archive/evidence','/career/archive/delete','/career/archive/engineProgress','/career/archive/recordEnginePage']);
const ARCHIVE_KEYS={start:['platform','username','permitted'],status:['jobToken'],resume:['jobToken'],refresh:['jobToken','full'],cancel:['jobToken'],
  report:['jobToken','filters'],evidence:['jobToken','filters','limit','cursor'],delete:['jobToken'],engineProgress:['jobToken','filters'],recordEnginePage:['jobToken','filters','page']};
function parseArchiveArgs(action,value){
  if(!value||Object.getPrototypeOf(value)!==Object.prototype||!ARCHIVE_KEYS[action]||Object.keys(value).some(k=>!ARCHIVE_KEYS[action].includes(k)))throw new TypeError('Invalid archive request.');
  if(action==='start'){
    if(value.permitted!==true||!PLATFORMS.has(value.platform)||typeof value.username!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(value.username))throw new TypeError('Choose a public provider and username.');
  }else if(typeof value.jobToken!=='string'||!JOB_TOKEN.test(value.jobToken))throw new TypeError('Provide the exact archive token.');
  if(action==='refresh'&&value.full!==undefined&&typeof value.full!=='boolean')throw new TypeError('Invalid refresh mode.');
  return {...value};
}
const FIELDS=new Set(['platform','username','perPoolLimit','timeClasses','since','through','permitted','engineSample','latestLimit']);
function parseArgs(value){
  if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).some(k=>!FIELDS.has(k))||
    value.permitted!==true||(value.engineSample!==undefined&&value.engineSample!==true)||!PLATFORMS.has(value.platform)||typeof value.username!=='string'||
    !/^[A-Za-z0-9_-]{1,32}$/.test(value.username))throw new TypeError('invalid public history request');
  const latest=value.latestLimit;
  const useLatest=latest!==undefined;
  let timeClasses,perPoolLimit,requestedTotal;
  if(useLatest){
    if(!Number.isSafeInteger(latest)||latest<1||latest>100||value.timeClasses!==undefined||value.perPoolLimit!==undefined)throw new TypeError('invalid latest public history limit');
    requestedTotal=latest;
  }else{
    timeClasses=value.timeClasses??['rapid','blitz'];
    perPoolLimit=value.perPoolLimit??10;
    if(!Array.isArray(timeClasses)||!timeClasses.length||timeClasses.length>2||
      new Set(timeClasses).size!==timeClasses.length||timeClasses.some(x=>!CLASSES.has(x))||
      !Number.isSafeInteger(perPoolLimit)||perPoolLimit<1||perPoolLimit*timeClasses.length>100)
      throw new TypeError('invalid public history limits');
    requestedTotal=perPoolLimit*timeClasses.length;
  }
  // Keep actual engine snapshots at the independently staged sample size.
  // A broader statistics-only report can still cover 100 games on approval.
  if(value.engineSample===true&&requestedTotal>40)throw new TypeError('engine snapshot exceeds 40 public games');
  const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=Date.UTC(9999,11,31);
  if(value.since!==undefined&&!time(value.since)||value.through!==undefined&&!time(value.through)||
    value.since!==undefined&&value.through!==undefined&&value.since>value.through)
    throw new TypeError('invalid time bounds');
  return {platform:value.platform,username:value.username,...(useLatest?{latestLimit:latest}:{perPoolLimit,timeClasses}),since:value.since,through:value.through,...(value.engineSample===true?{engineSample:true}:{})};
}
function json(res,status,object,maxBytes=OUTPUT_LIMIT){
  const bytes=Buffer.from(JSON.stringify(object));
  if(bytes.length>maxBytes){json(res,422,{error:'Report exceeded the pilot response bound; reduce the sample.'});return;}
  res.writeHead(status,{'content-type':'application/json','content-length':bytes.length,'cache-control':'no-store','x-content-type-options':'nosniff'});
  res.end(bytes);
}
async function input(req,maxBytes=INPUT_LIMIT){
  const chunks=[];let bytes=0;
  for await(const chunk of req){bytes+=chunk.length;if(bytes>maxBytes)throw new RangeError('too large');chunks.push(chunk);}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}

/** Programmatic server; the executable must bind a private Unix socket. */
export function createPublicHistoryServer({fetchCareerHistory,buildCareerReport,allowEngineEvidence=false,careerArchive,now=()=>performance.now()}={}){
  if(typeof fetchCareerHistory!=='function'||typeof buildCareerReport!=='function')throw new TypeError('Public history capability missing.');
  let active=false,last=-Infinity;
  const jobs=new Map();
  function cleanJobs(){for(const [k,v] of jobs)if(now()-v.created>JOB_TTL){v.controller.abort();jobs.delete(k);}}
  async function report(args,signal){
    const retrieved=await fetchCareerHistory({...args,signal});
    if(signal.aborted)throw new Error('cancelled');
    const selection={games:retrieved.games,player:args.username,from:args.since,through:args.through,timeClasses:args.timeClasses};
    const out=buildCareerReport(selection);
    const result={...out,importCoverage:retrieved.coverage,importRejections:retrieved.rejected?.length??0};
    if(Buffer.byteLength(JSON.stringify(result))>OUTPUT_LIMIT-1024)throw new RangeError('report exceeds bound');
    // The data-only helper never launches Stockfish. Explicit engine jobs
    // retain a short-lived bounded snapshot for the consumer's existing
    // global engine admission. Raw public PGN stays inside the private socket.
    let engineInput;
    if(args.engineSample&&Array.isArray(retrieved.entries)&&retrieved.entries.length){
      const entries=retrieved.entries.map(({pgn,source,sourceId,playedAt,timeClass,rated})=>({pgn,source,sourceId,playedAt,timeClass,rated}));
      const candidate={kind:'public-career-input',entries,selection:{player:args.username,from:args.since,through:args.through,timeClasses:args.timeClasses},
        importCoverage:retrieved.coverage,importRejections:retrieved.rejected?.length??0};
      if(Buffer.byteLength(JSON.stringify(candidate))<=PRIVATE_EVIDENCE_LIMIT)engineInput=candidate;
    }
    if(args.engineSample)result.engineSampleAvailable=!!engineInput;
    return {result,engineInput};
  }
  function beginJob(args){
    const token=randomBytes(32).toString('base64url'),key=tokenHash(token);
    const controller=new AbortController();
    const entry={created:now(),status:'running',controller};
    jobs.set(key,entry);active=true;last=now();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(55_000)]);
    void (async()=>{
      try{
        const {result,engineInput}=await report(args,signal);
        if(!signal.aborted&&entry.status==='running'){entry.report=result;entry.engineInput=engineInput;entry.status='complete';}
      }catch(e){if(careerArchive&&e?.retryDelayMs)try{careerArchive.noteProviderDelay(args.platform,e.retryDelayMs);}catch{/* In-process provider cooldown still applies. */}if(entry.status==='running')entry.status=signal.aborted?'timed-out':'failed';}
      finally{if(entry.status==='running')entry.status='failed';active=false;}
    })();
    return {kind:'career-import-job',status:'running',jobToken:token,expiresInSeconds:Math.round(JOB_TTL/1000),pollAfterSeconds:5,summary:'Public completed-game analysis started. Preserve the opaque job token and check status after a short interval.'};
  }
  function getJob(raw,res,{cancel=false,evidence=false}={}){
    if(!raw||Array.isArray(raw)||typeof raw!=='object'||Object.keys(raw).length!==1||
      typeof raw.jobToken!=='string'||!JOB_TOKEN.test(raw.jobToken)){json(res,400,{error:'Provide the opaque job token.'});return;}
    cleanJobs();
    const entry=jobs.get(tokenHash(raw.jobToken));
    if(!entry){json(res,404,{error:'This analysis job is unavailable or expired.'});return;}
    if(cancel&&entry.status==='running'){entry.status='cancelled';entry.controller.abort();}
    if(cancel&&entry.status==='complete'){delete entry.report;delete entry.engineInput;entry.status='cancelled';}
    if(evidence){if(entry.status!=='complete'||!entry.engineInput){json(res,404,{error:'The private engine snapshot is unavailable or expired.'});return;}json(res,200,entry.engineInput,PRIVATE_EVIDENCE_LIMIT);return;}
    if(entry.status==='complete'){json(res,200,{...entry.report,jobStatus:'complete'});return;}
    const summary=entry.status==='running'?'Still retrieving completed public games. Check again shortly.':entry.status==='cancelled'?'Analysis cancelled.':entry.status==='timed-out'?'Provider request timed out; try fewer games or supply completed PGN.':'The bounded public-game request could not complete; retry later or provide PGN.';
    json(res,200,{kind:'career-import-job',status:entry.status,jobToken:raw.jobToken,pollAfterSeconds:entry.status==='running'?5:null,summary});
  }
  function archiveOperation(path,raw,res){
    if(!careerArchive){json(res,404,{error:'Full-history archive is not configured.'});return;}
    const action=path.split('/').at(-1);
    let args;try{args=parseArchiveArgs(action,raw);}catch{json(res,400,{error:'Invalid full-history request.'});return;}
    if(['evidence','engineProgress','recordEnginePage'].includes(action)&&!allowEngineEvidence){json(res,422,{error:'Archive engine evidence is not configured.'});return;}
    const starting=['start','resume','refresh'].includes(action);
    if(starting&&(active||careerArchive.busy||now()-last<30_000)){
      json(res,429,{error:'Public history is busy. Try again in 30 seconds.'});return;
    }
    try{
      const {jobToken,filters,limit,cursor,full}=args;
      // All raw evidence flows only along this operator-selected private
      // socket, never the visible MCP archive report.
      let result;
      if(action==='start')result=careerArchive.start(args);
      else if(action==='resume')result=careerArchive.resume(jobToken);
      else if(action==='refresh')result=careerArchive.refresh(jobToken,{full});
      else if(action==='status')result=careerArchive.status(jobToken);
      else if(action==='cancel')result=careerArchive.cancel(jobToken);
      else if(action==='report')result=careerArchive.report(jobToken,filters);
      else if(action==='evidence')result=careerArchive.page(jobToken,{filters,limit,cursor});
      else if(action==='engineProgress')result=careerArchive.engineProgress(jobToken,filters);
      else if(action==='recordEnginePage')result=careerArchive.recordEnginePage(jobToken,{filters,page:args.page});
      else result=careerArchive.delete(jobToken);
      if(starting)last=now();
      json(res,starting?202:200,result,action==='evidence'?PRIVATE_EVIDENCE_LIMIT:OUTPUT_LIMIT);
    }catch(e){
      const unavailable=e instanceof RangeError&&/expired|unavailable/.test(e.message);
      const busy=e instanceof RangeError&&/slot|synchronizing|running job|rate limited/i.test(e.message);
      json(res,unavailable?404:busy?429:400,{error:unavailable?'Archive expired or unavailable.':busy?'Archive storage or synchronization is busy. Pause or delete an unused archive.':'Invalid archive state or filter; inspect status.'});
    }
  }
  const server=createServer({requestTimeout:12_000,headersTimeout:4_000,keepAliveTimeout:1_000,maxHeaderSize:4096},async(req,res)=>{
    if(!['/career','/career/start','/career/status','/career/cancel','/career/evidence'].includes(req.url)&&!ARCHIVE_ROUTES.has(req.url)||req.method!=='POST'){json(res,404,{error:'No such operation.'});return;}
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')||
      req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'){
      json(res,415,{error:'Use uncompressed JSON.'});return;
    }
    const maxInput=req.url==='/career/archive/recordEnginePage'?12*1024:INPUT_LIMIT;
    if(req.headers['content-length']&&Number(req.headers['content-length'])>maxInput){json(res,413,{error:'Request too large.'});return;}
    let raw;const bodyTimer=setTimeout(()=>req.destroy(),2_000);try{raw=await input(req,maxInput);}catch{if(!res.destroyed)json(res,400,{error:'Provide a public chess username, allowed platform and small sample.'});return;}finally{clearTimeout(bodyTimer);}
    if(ARCHIVE_ROUTES.has(req.url)){archiveOperation(req.url,raw,res);return;}
    if(['/career/status','/career/cancel','/career/evidence'].includes(req.url)){getJob(raw,res,{cancel:req.url.endsWith('/cancel'),evidence:req.url.endsWith('/evidence')});return;}
    let args;try{args=parseArgs(raw);}catch{json(res,400,{error:'Provide a public chess username, allowed platform and small sample.'});return;}
    if(careerArchive?.retryUntil(args.platform)!=null){json(res,429,{error:'The public provider has rate limited requests; respect the saved retry interval.'});return;}
    if(args.engineSample&&(!allowEngineEvidence||req.url!=='/career/start')){json(res,422,{error:'Public engine evidence is not enabled for this job. Use a supplied completed PGN for analysis.'});return;}
    // Check after waiting for body; no overlap.
    if(active||careerArchive?.busy||now()-last<30_000){json(res,429,{error:'Public history is busy. Try again in 30 seconds.'});return;}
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
      json(res,200,(await report(args,signal)).result);
    }catch(e){if(careerArchive&&e?.retryDelayMs)try{careerArchive.noteProviderDelay(args.platform,e.retryDelayMs);}catch{/* In-process provider cooldown still applies. */}if(!res.destroyed)json(res,502,{error:'Public games could not be retrieved within the pilot budget. Try fewer games or provide a completed PGN.'});}
    finally{res.off('close',aborted);active=false;}
  });
  server.maxConnections=3;
  const sweep=setInterval(cleanJobs,60_000);sweep.unref();
  server.once('close',()=>{clearInterval(sweep);for(const entry of jobs.values())entry.controller.abort();jobs.clear();if(careerArchive)void careerArchive.close();});
  return server;
}

/** Read a bounded aggregate through an operator-selected local socket. */
function socketRequest(socketPath,path,args,{signal}={}){
  const maxBytes=path.endsWith('/evidence')?PRIVATE_EVIDENCE_LIMIT:OUTPUT_LIMIT;
  if(typeof socketPath!=='string'||!isAbsolute(socketPath)||socketPath.includes('\0')||socketPath.length>100)
    throw new TypeError('Use an absolute local Unix socket path.');
  return new Promise((resolve,reject)=>{
    const body=Buffer.from(JSON.stringify(args));
    const abort=AbortSignal.any([AbortSignal.timeout(path==='/career/archive/report'?30_000:11_500),...(signal?[signal]:[])]);
    const req=httpRequest({socketPath,method:'POST',path,headers:{'content-type':'application/json','content-length':body.length},signal:abort},res=>{
      let n=0;const chunks=[];
      res.on('data',chunk=>{n+=chunk.length;if(n>maxBytes){res.destroy(new Error('Report response too large.'));return;}chunks.push(chunk);});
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
export function createPublicHistoryJobClient({socketPath,allowArchive=false}={}){
  const token=args=>{if(!args||Object.keys(args).length!==1||!JOB_TOKEN.test(args.jobToken??''))throw new TypeError('Invalid job token.');return {jobToken:args.jobToken};};
  return Object.freeze({
    start:(args,ctx)=>socketRequest(socketPath,'/career/start',{...parseArgs(args),permitted:true},ctx),
    status:(args,ctx)=>socketRequest(socketPath,'/career/status',token(args),ctx),
    cancel:(args,ctx)=>socketRequest(socketPath,'/career/cancel',token(args),ctx),
    evidence:(args,ctx)=>socketRequest(socketPath,'/career/evidence',token(args),ctx),
    ...(allowArchive?Object.fromEntries(Object.keys(ARCHIVE_KEYS).map(action=>['archive'+action[0].toUpperCase()+action.slice(1),(args,ctx)=>socketRequest(socketPath,'/career/archive/'+action,parseArchiveArgs(action,args),ctx)])):{})
  });
}
