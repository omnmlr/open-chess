#!/usr/bin/env node
import {createConsumerHttp} from '../src/consumer-http.mjs';

try{
  const port=Number(process.env.OPENCHESS_CONSUMER_PORT??8787);
  if(!Number.isSafeInteger(port)||port<1||port>65535)throw Error('Invalid port');
  const server=createConsumerHttp({publicOrigin:process.env.OPENCHESS_CONSUMER_ORIGIN,
    allowedOrigins:process.env.OPENCHESS_CONSUMER_ALLOWED_ORIGINS?.split(',').map(x=>x.trim())??[],
    enginePath:process.env.OPENCHESS_STOCKFISH});
  server.on('error',()=>{process.stderr.write('OpenChess consumer server could not listen.\n');process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>{process.stdout.write('OpenChess consumer MCP listening on loopback only.\n');});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close());
}catch{
  process.stderr.write('OpenChess consumer server settings or assets are invalid.\n');
  process.exitCode=1;
}
