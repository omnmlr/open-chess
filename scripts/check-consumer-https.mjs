#!/usr/bin/env node
/** Operator acceptance through the real TLS edge. Run once against an authorized pilot. */
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {Chess} from 'chess.js';
import metadata from '../package.json' with {type:'json'};

function requireCheck(ok,message){if(!ok)throw Error(message);}
export function verifyRelease(serverInfo){
  requireCheck(serverInfo?.name==='OpenChess','Unexpected server identity.');
  requireCheck(serverInfo.version===metadata.version,'Expected OpenChess '+metadata.version+' at the HTTPS endpoint.');
  return serverInfo.version;
}
function endpoint(args){
  requireCheck(args.length===2&&args[0]==='--authorized-test',
    'Usage: node scripts/check-consumer-https.mjs --authorized-test https://APPROVED_HOST/mcp');
  let url;
  try{url=new URL(args[1]);}catch{throw Error('A valid HTTPS MCP URL is required.');}
  requireCheck(url.protocol==='https:'&&url.pathname==='/mcp'&&url.href===url.origin+'/mcp',
    'Use an HTTPS /mcp URL without credentials, a query or a fragment.');
  requireCheck(process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0','TLS checks must not be disabled.');
  return url;
}
const game='[Event "OpenChess synthetic privacy canary"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const mates=[
  {fen:'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',side:'black'},
  {fen:'7k/5K2/6Q1/8/8/8/8/8 w - - 0 1',side:'white'},
];
const resourceUri='ui://openchess/game-review-v1.html';

// Only an explicit admission refusal may accompany a verified parallel mate.
// Keep capacity contention distinct from the longer review rate limit.
export function admissionStatus(result){
  if(result?.isError!==true || result.structuredContent || result.content?.length!==1 ||
    result.content[0]?.type!=='text')return null;
  switch(result.content[0].text){
    case 'OpenChess is temporarily busy with another bounded operation. Retry in a few seconds; non-engine chess questions can continue.':
      return 'engine-busy';
    case 'OpenChess is at its review limit. Wait one minute and try again.':
      return 'engine-limit';
    default: return null;
  }
}

async function accept(url){
  let id=0;
  const request=(target,options={})=>fetch(target,{
    ...options,redirect:'error',signal:AbortSignal.timeout(15_000),
    headers:{connection:'close',...options.headers},
  });
  async function rpc(method,params,notification=false){
    const requestId=notification?undefined:++id;
    const response=await request(url,{method:'POST',
      headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),
    });
    try{
      if(notification){requireCheck(response.status===202,method+' must return HTTP 202.');return;}
      requireCheck(response.status===200,method+' returned HTTP '+response.status+'.');
      requireCheck(response.headers.get('cache-control')?.includes('no-store'),method+' is missing no-store.');
      requireCheck(!response.headers.has('mcp-session-id'),method+' unexpectedly set a persistent session.');
      requireCheck(response.headers.get('content-type')?.startsWith('application/json'),method+' did not return JSON.');
      const reader=response.body?.getReader();
      requireCheck(reader,method+' did not return a response body.');
      const parts=[];let bytes=0;
      try{
        for(;;){
          const {value,done}=await reader.read();
          if(done)break;
          bytes+=value.byteLength;
          requireCheck(bytes<=256*1024,method+' exceeded the receipt size limit.');
          parts.push(value);
        }
      }finally{if(bytes>256*1024)await reader.cancel();reader.releaseLock();}
      let body;
      try{body=JSON.parse(Buffer.concat(parts).toString());}catch{throw Error(method+' returned invalid JSON.');}
      requireCheck(body?.jsonrpc==='2.0'&&body.id===requestId&&body.result&&!body.error,
        method+' did not return the expected JSON-RPC result.');
      return body.result;
    }finally{if(!response.bodyUsed)await response.body?.cancel();}
  }
  const call=(name,args)=>rpc('tools/call',{name,arguments:args});
  const initialize=async()=>{
    const init=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},
      clientInfo:{name:'OpenChess HTTPS acceptance',version:'1.0.0'}});
    const serverVersion=verifyRelease(init.serverInfo);
    await rpc('notifications/initialized',{},true);
    return {protocol:init.protocolVersion,serverVersion};
  };
  const engine=(result,label)=>{
    const data=result.structuredContent;
    requireCheck(!result.isError&&/^Stockfish(?:[ -]|$)/i.test(data?.engine??''),
      label+' did not return a Stockfish receipt.');
    return data;
  };
  async function checkRoute(path,code,allow){
    const response=await request(new URL(path,url));
    try{
      requireCheck(response.status===code,path+' returned HTTP '+response.status+' instead of '+code+'.');
      if(allow)requireCheck(response.headers.get('allow')===allow,path+' does not advertise '+allow+'.');
    }finally{await response.body?.cancel();}
  }
  await checkRoute('/mcp',405,'POST');
  await checkRoute('/healthz',404);
  const {protocol,serverVersion}=await initialize();
  const listing=await rpc('tools/list',{});
  requireCheck(['review_completed_game','analyze_offline_position','play_training_turn'].every(name=>
    listing.tools?.some(tool=>tool.name===name&&tool.annotations?.readOnlyHint===true)),
  'Required read-only chess tools are not discoverable.');
  const board=await rpc('resources/read',{uri:resourceUri});
  requireCheck(board.contents?.some(item=>item.uri===resourceUri&&item.mimeType==='text/html;profile=mcp-app'
    &&item.text?.includes('ui/initialize')),'The MCP board resource was not returned.');

  const refused=await call('analyze_offline_position',{fen:mates[0].fen,permitted:false});
  requireCheck(refused.isError===true&&!refused.structuredContent,'The declared-not-permitted analysis was not refused.');
  const reviewed=await call('review_completed_game',{pgn:game,permitted:true});
  const review=engine(reviewed,'Completed-game review');
  const independent=new Chess();independent.loadPgn(game,{strict:true});
  requireCheck(independent.isCheckmate()&&review.positions?.at(-1)?.fen===independent.fen()
    &&review.positions.at(-1).san==='Qh4#'&&review.coverage?.analyzedPlies?.length>0,
  'Completed-game review did not reach the independently reconstructed checkmate.');
  requireCheck(!JSON.stringify(reviewed).includes('synthetic privacy canary'),'PGN metadata was reflected.');

  const train=async(prior,move)=>{
    const data=engine(await call('play_training_turn',{moves:prior,move,permitted:true}),'Training turn');
    requireCheck(data.moves?.length===prior.length+2&&prior.every((x,i)=>x===data.moves[i])
      &&data.moves[prior.length]===move&&data.engineReceipt?.reportedNodes>0,
    'Training did not preserve the submitted move/history or returned no searched nodes.');
    const replay=new Chess();
    for(const uci of data.moves){
      requireCheck(typeof uci==='string'&&/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci),'Training returned invalid coordinates.');
      replay.move(uci);
    }
    requireCheck(replay.fen()===data.positions?.at(-1)?.fen,'Training history does not replay to the returned FEN.');
    return {moves:data.moves,board:replay};
  };
  const first=await train([],'e2e4');

  const concurrency=await Promise.all(mates.map(async ({fen,side})=>{
    const began=performance.now();
    const result=await call('analyze_offline_position',{fen,permitted:true});
    const ms=Math.round(performance.now()-began);
    const status=admissionStatus(result);
    if(status)return {status,ms};
    const data=engine(result,'Parallel position analysis');
    const row=data.positions?.[0],replay=new Chess(fen);
    requireCheck(row?.evaluation?.perspective===side&&row.evaluation.label==='Mate +1'
      &&row.variation?.length>0,'Known mate receipt or evaluation perspective did not match.');
    replay.move(row.variation[0],{strict:true});
    requireCheck(replay.isCheckmate(),'The returned move did not result in legal checkmate.');
    return {status:'verified-mate',ms};
  }));
  requireCheck(concurrency.some(x=>x.status==='verified-mate'),
    'Neither concurrent request completed with a verified engine result.');

  // Every request used a fresh TCP connection. Re-initialize and reconstruct
  // the legal game from the prior UCI sequence rather than trusting server state.
  requireCheck((await initialize()).protocol===protocol,'Protocol changed after reconnect.');
  const next=first.board.moves({verbose:true})[0];
  requireCheck(next,'The starter training game unexpectedly ended.');
  const resumed=await train(first.moves,next.from+next.to+(next.promotion??''));
  return {status:'passed',endpoint:url.href,protocol,serverVersion,engine:review.engine,
    publicHealthRoute:'not exposed',mcpGet:'POST only',boardResource:'discovered',
    unpermittedAnalysis:'refused',syntheticCompletedReview:'verified',
    boundedConcurrency:concurrency,connectionRecovery:{kind:'fresh connection and MCP initialization',
      reconstructedPlies:resumed.moves.length},
    limitations:'Not a host restart, quota saturation, port scan, load test, or named assistant verification.'};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{console.log(JSON.stringify(await accept(endpoint(process.argv.slice(2))),null,2));}
  catch(error){
    console.error('HTTPS acceptance failed:',error.message,
      error.cause?.code?'('+error.cause.code+')':'');
    process.exitCode=1;
  }
}
