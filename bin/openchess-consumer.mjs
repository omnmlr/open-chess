#!/usr/bin/env node
import {createConsumerHttp} from '../src/consumer-http.mjs';

try{
  const port=Number(process.env.OPENCHESS_CONSUMER_PORT??8787);
  if(!Number.isSafeInteger(port)||port<1||port>65535)throw Error('Invalid port');
  const budget=(key)=>process.env[key]===undefined?undefined:Number(process.env[key]);
  const extensionsFlag=process.env.OPENCHESS_CONSUMER_EXTENSIONS;
  if(extensionsFlag!==undefined&&!['0','1'].includes(extensionsFlag))throw Error('Invalid extension flag');
  const archiveFlag=process.env.OPENCHESS_PUBLIC_HISTORY_ARCHIVE;
  if(archiveFlag!==undefined&&!['0','1'].includes(archiveFlag))throw Error('Invalid full history flag');
  let extension=null;
  if(extensionsFlag==='1'){
    const {createOvernightConsumerExtension}=await import('../src/consumer-overnight.mjs');
    const socket=process.env.OPENCHESS_PUBLIC_HISTORY_SOCKET;
    if(archiveFlag==='1'&&!socket)throw Error('Configure an isolated history socket before enabling complete career sync.');
    const publicHistoryJobs=socket?(await import('../src/consumer-public-history.mjs')).createPublicHistoryJobClient({socketPath:socket,allowArchive:archiveFlag==='1',allowGame:true}):undefined;
    extension=createOvernightConsumerExtension({learningSecret:process.env.OPENCHESS_LEARNING_SECRET,publicHistoryJobs,publicHistoryEngine:process.env.OPENCHESS_PUBLIC_HISTORY_ENGINE==='1'});
  }else if(process.env.OPENCHESS_PUBLIC_HISTORY_SOCKET||archiveFlag==='1')throw Error('Enable the candidate extensions before configuring public history.');
  const server=createConsumerHttp({extension,publicOrigin:process.env.OPENCHESS_CONSUMER_ORIGIN,
    alternatePublicOrigins:process.env.OPENCHESS_CONSUMER_ALTERNATE_ORIGINS?.split(',').map(x=>x.trim())??[],
    allowedOrigins:process.env.OPENCHESS_CONSUMER_ALLOWED_ORIGINS?.split(',').map(x=>x.trim())??[],
    requestsPerMinute:budget('OPENCHESS_CONSUMER_REQUESTS_PER_MINUTE'),
    reviewsPerMinute:budget('OPENCHESS_CONSUMER_REVIEWS_PER_MINUTE'),
    maxConcurrentReviews:budget('OPENCHESS_CONSUMER_MAX_CONCURRENT_REVIEWS'),
    reviewNodes:budget('OPENCHESS_CONSUMER_REVIEW_NODES'),
    deepNodes:budget('OPENCHESS_CONSUMER_DEEP_NODES'),
    trainingNodes:budget('OPENCHESS_CONSUMER_TRAINING_NODES'),
    positionCacheEntries:budget('OPENCHESS_CONSUMER_POSITION_CACHE_ENTRIES'),
    enginePath:process.env.OPENCHESS_STOCKFISH});
  server.on('error',()=>{process.stderr.write('OpenChess consumer server could not listen.\n');process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>{process.stdout.write('OpenChess consumer MCP listening on loopback only.\n');});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close());
}catch{
  process.stderr.write('OpenChess consumer server settings or assets are invalid.\n');
  process.exitCode=1;
}
