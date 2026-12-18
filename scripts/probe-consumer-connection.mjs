#!/usr/bin/env node
/** Single, bounded anonymous protocol diagnosis. No account login, no upstream
 * game imports, no tokens, no private games, no TLS bypass, no retries. */
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {isIP} from 'node:net';
import {Chess} from 'chess.js';

const MAX_BODY=1024*1024;
const ACCEPT='application/json, text/event-stream';
const MODERN='2025-11-25', EARLIER='2025-03-26';
const PGN='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const FEN='7k/5K2/6Q1/8/8/8/8/8 w - - 0 1';
const assert=(truth,message)=>{if(!truth)throw Error(message);};
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const describeTool=t=>({name:t.name,visual:typeof t._meta?.ui?.resourceUri==='string',alias:typeof t._meta?.['openai/outputTemplate']==='string',
  resourceUri:t._meta?.ui?.resourceUri??null,authSchemes:t._meta?.securitySchemes?.map(x=>x.type)??[],
  inputSchema:Boolean(t.inputSchema),outputSchema:Boolean(t.outputSchema),annotations:t.annotations??{}});

function parseArgs(args){
  assert(args.length===2&&['--authorized-test','--local-test'].includes(args[0]),
    'Usage: node scripts/probe-consumer-connection.mjs --authorized-test https://APPROVED_HOST/mcp (or --local-test http://127.0.0.1:PORT/mcp).');
  let url;try{url=new URL(args[1]);}catch{throw Error('Provide a valid MCP endpoint.');}
  assert(url.href===url.origin+'/mcp','Endpoint must be exactly /mcp without credentials, query or fragment.');
  assert(args[0]==='--local-test'?url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port:url.protocol==='https:',
    'Use HTTPS for an authorized server; HTTP is restricted to an explicit loopback endpoint.');
  assert(process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0','TLS verification is required.');
  return {url,scope:args[0]==='--local-test'?'loopback candidate':'anonymous public HTTPS'};
}

async function boundedBody(response){
  if(!response.body)return '';
  const reader=response.body.getReader();let total=0;const parts=[];
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;assert(total<=MAX_BODY,'Response exceeded diagnostic limit.');parts.push(value);}
    return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts));
  }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
}

async function diagnose({url,scope}){
  const receipt={observedAt:new Date().toISOString(),scope,endpoint:scope==='loopback candidate'?'loopback':url.href,
    endpointIdentity:isIP(url.hostname)?'ip-literal':'hostname',node:process.version,tlsVerification:url.protocol==='https:',
    proxyEnvironmentPresent:Boolean(process.env.HTTPS_PROXY||process.env.https_proxy||process.env.ALL_PROXY||process.env.all_proxy),
    status:'incomplete',checks:[],failures:[]};
  let id=0;
  async function request(label,{path='/mcp',method='POST',headers={},body}={}){
    const t=performance.now();
    let res;
    try{res=await fetch(new URL(path,url),{method,redirect:'error',credentials:'omit',signal:AbortSignal.timeout(16_000),
      headers:{accept:ACCEPT,connection:'close',...headers},body:body===undefined?undefined:JSON.stringify(body)});}
    catch(error){receipt.checks.push({label,transport:'failed-before-HTTP-response',wallMs:Math.round(performance.now()-t),
      errorCode:error.cause?.code??error.name??'unknown'});throw Error('No HTTP response for '+label+'; inspect network path and TLS before drawing application-level conclusions.');}
    let text='';
    // Capture only status/header metadata on non-JSON or non-success paths.
    // Never record data from a proxy/service error body or WWW-Authenticate content.
    try{
      const header=res.headers.get('content-type')??'';
      if(res.ok&&res.status!==202&&header.split(';',1)[0].trim().toLowerCase()==='application/json')text=await boundedBody(res);
      else if(res.status===202)text=await boundedBody(res);
      const row={label,statusCode:res.status,mime:header.split(';',1)[0]||null,bodyBytes:text?Buffer.byteLength(text):0,
        hasSessionId:res.headers.has('mcp-session-id'),hasAuthChallenge:res.headers.has('www-authenticate'),
        cacheNoStore:res.headers.get('cache-control')?.includes('no-store')??false,allowPost:(res.headers.get('allow')??'').split(/\s*,\s*/u).includes('POST'),
        wallMs:Math.round(performance.now()-t)};
      receipt.checks.push(row);
      assert(res.status!==429,'Server rate limited this probe. Stop; respect Retry-After before another authorized test.');
      return {row,text};
    }finally{if(!res.bodyUsed)await res.body?.cancel().catch(()=>{});}
  }
  const expect=(ok,message)=>{if(!ok)receipt.failures.push(message);};
  async function rpc(method,params,version,notification=false){
    const rpcId=notification?undefined:++id;
    const {row,text}=await request(method+(version?' '+version:''),{headers:{'content-type':'application/json',...(version?{'mcp-protocol-version':version}:{})},body:{jsonrpc:'2.0',id:rpcId,method,params}});
    if(notification){assert(row.statusCode===202&&text==='','Initialized notification was not accepted with an empty HTTP 202.');return;}
    assert(row.statusCode===200&&row.mime==='application/json','Unexpected status or media type for '+method+'.');
    assert(!row.hasSessionId,'Unexpected session ID on an anonymous stateless request.');
    assert(!row.hasAuthChallenge,'Unexpected authorization challenge on an anonymous request.');
    expect(row.cacheNoStore,method+' response is missing no-store.');
    let data;try{data=JSON.parse(text);}catch{throw Error('Invalid JSON-RPC envelope in '+method+'.');}
    assert(data.jsonrpc==='2.0'&&data.id===rpcId&&data.result&&!data.error,'No matching JSON-RPC result for '+method+'.');
    return data.result;
  }
  try{
    const stream=await request('optional GET stream',{method:'GET',headers:{accept:'text/event-stream'}});
    expect(stream.row.statusCode===405&&stream.row.allowPost,'Expected stateless optional GET to return 405 with Allow: POST.');
    for(const path of ['/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-protected-resource']){
      const {row}=await request('anonymous auth discovery '+path,{path,method:'GET'});
      expect(row.statusCode===404&&!row.hasAuthChallenge,'Unexpected protected-resource discovery for the anonymous preview: '+path+'.');
    }
    const listings=[];
    for(const offered of [MODERN,EARLIER]){
      const init=await rpc('initialize',{protocolVersion:offered,capabilities:{},clientInfo:{name:'OpenChess operator protocol probe',version:'1.0.0'}});
      assert(init.serverInfo?.name==='OpenChess','Unexpected MCP server identity.');
      assert(init.protocolVersion===offered,'The server did not negotiate the proposed supported protocol '+offered+'.');
      const version=init.protocolVersion;
      await rpc('notifications/initialized',{},version,true);
      const listing=await rpc('tools/list',{},version);
      assert(Array.isArray(listing.tools),'Missing tool descriptors.');
      expect(!listing.nextCursor,'Diagnostic does not follow tool listing cursors; review inventory manually.');
      const names=listing.tools.map(t=>t.name);
      expect(new Set(names).size===names.length,'Duplicate tool names.');
      expect(names.every(n=>/^[a-z][a-z0-9_]{2,63}$/u.test(n)),'A tool name does not use the OpenChess snake_case contract.');
      expect(listing.tools.every(t=>t.inputSchema?.type==='object'&&t.annotations&&['readOnlyHint','destructiveHint','idempotentHint','openWorldHint'].every(k=>typeof t.annotations[k]==='boolean')),'An input schema or explicit safety annotation is incomplete.');
      expect(listing.tools.every(t=>!t._meta?.ui?.resourceUri||t._meta.ui.resourceUri===t._meta['openai/outputTemplate']),'Portable and legacy OpenAI UI links disagree.');
      const desc=listing.tools.map(describeTool);
      listings.push({version,serverVersion:init.serverInfo?.version,toolCount:names.length,descriptorSha256:hash(listing.tools),
        instructionBytes:Buffer.byteLength(init.instructions??''),listingBytes:Buffer.byteLength(JSON.stringify(listing)),
        descriptors:desc});
    }
    receipt.discovery=listings;
    expect(listings[0].descriptorSha256===listings[1].descriptorSha256,'Tool descriptors vary across the two negotiated protocol versions.');
    const {row:fallback}=await request('missing protocol header',{headers:{'content-type':'application/json'},body:{jsonrpc:'2.0',id:++id,method:'tools/list',params:{}}});
    expect(fallback.statusCode===200,'Missing protocol-header compatibility fallback unavailable.');
    const {row:badVersion}=await request('unsupported protocol header',{headers:{'content-type':'application/json','mcp-protocol-version':'1900-01-01'},body:{jsonrpc:'2.0',id:++id,method:'tools/list',params:{}}});
    expect(badVersion.statusCode===400,'Unsupported protocol header was not rejected.');
    const {row:badAccept}=await request('incompatible Accept',{headers:{accept:'application/json','content-type':'application/json','mcp-protocol-version':MODERN},body:{jsonrpc:'2.0',id:++id,method:'tools/list',params:{}}});
    expect(badAccept.statusCode===406,'Invalid POST Accept did not produce 406.');
    const {row:badOrigin}=await request('unapproved synthetic Origin',{headers:{origin:'https://openchess-probe.invalid','content-type':'application/json','mcp-protocol-version':MODERN},body:{jsonrpc:'2.0',id:++id,method:'tools/list',params:{}}});
    expect(badOrigin.statusCode===403,'Unapproved Origin was not rejected.');

    const tools=new Map(listings[0].descriptors.map(t=>[t.name,t]));
    const permittedUi=new Set(['show_review_board','show_chess_replay','start_practice','open_training_board','play_training_turn',
      'show_career_overview','show_chess_visual','start_learning','advance_learning','start_public_personal_practice',
      'start_full_history_personal_practice','start_personal_practice','practice_reviewed_chess_mistake','show_teaching_game',
      'play_adaptive_training_turn','play_endgame_training_turn']);
    for(const tool of tools.values()){
      if(tool.visual||tool.alias)expect(permittedUi.has(tool.name),tool.name+' has an undeclared UI association; review whether this tool is explicitly interactive/presentational.');
    }
    const analysisTool=tools.get('analyze_offline_position'),replayTool=tools.get('show_chess_replay');
    expect(Boolean(analysisTool),'The basic analysis tool is missing.');
    expect(Boolean(replayTool?.visual&&replayTool?.resourceUri),'The explicit replay tool has no UI resource association.');
    const positive=await rpc('tools/call',{name:'analyze_offline_position',arguments:{fen:FEN,permitted:true}},MODERN);
    const d=positive.structuredContent,row=d?.positions?.[0],legal=new Chess(FEN);
    let legalMate=false;try{legal.move(row?.variation?.[0],{strict:true});legalMate=legal.isCheckmate();}catch{}
    expect(!positive.isError&&/^Stockfish(?:[ -]|$)/i.test(d?.engine??'')&&legalMate&&row?.evaluation?.perspective==='white','Known offline mate did not return correct Stockfish line/perspective.');
    expect(Array.isArray(positive.content)&&positive.content.some(c=>c.type==='text'&&c.text.length>0),'No readable fallback for text-only analysis.');
    expect(!positive._meta?.ui?.resourceUri&&!positive._meta?.['openai/outputTemplate'],'Ordinary analysis result attached an unexpected UI template.');
    receipt.offlineAnalysis={engine:d?.engine??null,legalMate,textFallback:positive.content?.some(c=>c.type==='text'&&c.text.length>0)??false,uiAssociation:analysisTool?.visual??null};
    const refused=await rpc('tools/call',{name:'analyze_offline_position',arguments:{fen:FEN,permitted:false}},MODERN);
    expect(refused.isError===true&&!refused.structuredContent,'Declared unpermitted analysis was not refused.');
    if(replayTool?.resourceUri){
      const replay=await rpc('tools/call',{name:'show_chess_replay',arguments:{pgn:PGN,permitted:true}},MODERN);
      const board=new Chess();board.loadPgn(PGN,{strict:true});
      const exact=replay.structuredContent?.positions?.at(-1)?.fen===board.fen()&&board.isCheckmate();
      expect(!replay.isError&&exact,'Explicit replay did not reconstruct the legal game.');
      const listed=await rpc('resources/list',{},MODERN);
      expect(listed.resources?.some(x=>x.uri===replayTool.resourceUri&&x.mimeType==='text/html;profile=mcp-app'),'Replay UI resource not discoverable.');
      const data=await rpc('resources/read',{uri:replayTool.resourceUri},MODERN);
      const resource=data.contents?.find(c=>c.uri===replayTool.resourceUri);
      const compatible=resource?.mimeType==='text/html;profile=mcp-app'&&typeof resource.text==='string'&&resource.text.includes('ui/initialize');
      expect(compatible,'Replay resource does not expose an MCP Apps component.');
      expect(resource?._meta?.ui?.csp&&Array.isArray(resource._meta.ui.csp.connectDomains),'Replay resource lacks explicit app CSP metadata.');
      if(url.protocol==='https:')expect(resource?._meta?.ui?.domain===url.origin,'Replay resource UI domain does not match the authorized HTTPS endpoint origin.');
      receipt.explicitReplay={legalReplay:exact,engineSearchCount:replay.structuredContent?.coverage?.analyzedPlies?.length??null,
        resourceDomain:resource?._meta?.ui?.domain??null,
        resourceUri:replayTool.resourceUri,appBridgePresent:Boolean(compatible),usableTextFallback:replay.content?.some(c=>c.type==='text'&&c.text.length>0)??false};
    }
    receipt.status=receipt.failures.length?'completed-with-findings':'passed';
  }catch(error){receipt.failures.push(error.message);receipt.status='incomplete';}
  receipt.limitations='Generic probe, not named consumer sign-in, real host tool selection, UI rendering, account OAuth, DNS ownership, provider data or uptime qualification.';
  return receipt;
}

try{const receipt=await diagnose(parseArgs(process.argv.slice(2)));console.log(JSON.stringify(receipt,null,2));if(receipt.status!=='passed')process.exitCode=1;}
catch(error){console.error(error.message);process.exitCode=2;}
