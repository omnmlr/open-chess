/**
 * Shared bounded, read-only consumer extension registration.
 * Only operator-supplied modules can register capabilities; HTTP inputs never
 * select implementation, network destinations, commands or arbitrary files.
 */
import {readFileSync} from 'node:fs';
import {ConsumerLearningError} from './consumer-learning.mjs';
import {chesscomGameLocatorPreflight} from './public-game-locator.mjs';

const MIME='text/html;profile=mcp-app';
const TEXT_LIMIT=7_000;
const RESULT_LIMIT=96*1024;
const error=(message)=>({content:[{type:'text',text:message}],isError:true});
const boundedText=(s,limit)=>typeof s==='string'?s.slice(0,limit):'See the structured evidence returned by OpenChess.';
// Keep long opaque continuation and visual tokens intact in separate assistant
// text blocks; never cut a capability at a generic display-text limit.
const privateEvidenceTextBlocks=r=>{
  const blocks=[];
  if(['premium-game-review-page','premium-review-job'].includes(r.kind)&&typeof r.continuation==='string'&&r.continuation.length<=24576)
    blocks.push({type:'text',text:'Assistant only: preserve this exact authenticated review continuation; never display it: '+r.continuation});
  if(r.kind==='premium-review-job'&&typeof r.reviewJobToken==='string'&&/^[A-Za-z0-9_-]{43}$/.test(r.reviewJobToken))
    blocks.push({type:'text',text:'For the assistant: preserve the exact private review job token; do not display it. '+r.reviewJobToken});
  if(r.kind==='career-analysis-job'&&typeof r.careerAnalysisJobToken==='string'&&/^[A-Za-z0-9_-]{43}$/.test(r.careerAnalysisJobToken))
    blocks.push({type:'text',text:'Assistant only: preserve this exact temporary career analysis control token; never display it: '+r.careerAnalysisJobToken});
  if(typeof r.visualReceipt==='string'&&r.visualReceipt.length<=18000&&Array.isArray(r.visualOptions)&&r.visualOptions.length<=31)
    blocks.push({type:'text',text:'Assistant only: optional visual receipt and available options. Only render when useful and explicitly requested; never display the receipt. '+JSON.stringify({receipt:r.visualReceipt,options:r.visualOptions})});
  return blocks;
};

export function registerConsumerExtensions(server,extension,{appMeta,signal,admit,context,engineAdmissionText=()=> 'OpenChess is at its review limit. Wait one minute and try again.',existingResources=[]}){
  if(!extension||typeof extension.register!=='function')return;
  const resources=new Set(existingResources),tools=new Set();
  const registerResource=({name,uri,title,asset})=>{
    if(!/^ui:\/\/openchess\/[a-z][a-z0-9-]{1,70}\.html$/.test(uri)||resources.has(uri)||
      !/^[a-z][a-z0-9-]{1,70}\.html$/.test(asset))throw new TypeError('Invalid OpenChess extension resource.');
    const html=readFileSync(new URL('../assets/consumer/'+asset,import.meta.url),'utf8');
    if(Buffer.byteLength(html)>512*1024)throw new RangeError('Extension UI resource exceeds the transport limit.');
    resources.add(uri);
    server.registerResource(name,uri,{title,mimeType:MIME},async()=>({contents:[{uri,mimeType:MIME,text:html,_meta:appMeta}]}));
  };
  const registerTool=({name,title,description,inputSchema,resourceUri,cost='light',idempotent=true,widget=false,readOnly=true,destructive=false,run,preflight,textResult,textLimit=TEXT_LIMIT})=>{
    if(!/^[a-z][a-z0-9_]{2,63}$/.test(name)||tools.has(name)||typeof run!=='function'||
      !['light','engine','network','poll'].includes(cost)||(preflight!==undefined&&(name!=='find_completed_chess_game'||cost!=='network'||preflight!==chesscomGameLocatorPreflight))||!Number.isSafeInteger(textLimit)||textLimit<1||textLimit>24_000||resourceUri&&!resources.has(resourceUri))
      throw new TypeError('Invalid OpenChess extension tool.');
    tools.add(name);
    const meta=resourceUri?{ui:{resourceUri,...(widget?{visibility:['model','app']}:{} )},
      'openai/outputTemplate':resourceUri,...(widget?{'openai/widgetAccessible':true}:{})}:undefined;
    server.registerTool(name,{title,description,inputSchema,annotations:{
      title,readOnlyHint:readOnly,destructiveHint:destructive,idempotentHint:idempotent,openWorldHint:cost==='network',
    },...(meta?{_meta:meta}:{})},async(args,extra)=>{
      if(signal.aborted||extra?.signal?.aborted)return error('This OpenChess request was cancelled.');
      // Only this registered, pure locator preflight can return a local
      // terminal result without acquiring a scarce provider slot. No
      // arbitrary capability may downgrade a network operation to light.
      // Ordinary light and HTTP quotas still apply.
      let local;
      try{local=preflight?.(args);}catch{return error('OpenChess could not safely validate that request.');}
      const effectiveCost=local==null?cost:'light';
      const acquired=admit(effectiveCost);
      if(!acquired)return error(effectiveCost==='engine'?engineAdmissionText():effectiveCost==='network'?'Public history retrieval is busy. Retry shortly or provide completed game records.':'OpenChess is at its learning or insights limit. Try again shortly.');
      try{
        const timeout=AbortSignal.timeout(effectiveCost==='light'?4_000:effectiveCost==='poll'?10_500:12_000);
        const safeSignal=AbortSignal.any([signal,timeout,...(extra?.signal?[extra.signal]:[])]);
        const result=local??await run(args,{...context,signal:safeSignal,acquireBackgroundEngine:()=>admit('engine-background')});
        if(safeSignal.aborted)return error('The operation was cancelled or its time budget expired.');
        if(!result||Array.isArray(result)||typeof result!=='object'||Buffer.byteLength(JSON.stringify(result))>RESULT_LIMIT)
          return error('OpenChess could not return bounded evidence for this request. Try a smaller page or input.');
        const text=textResult?textResult(result):result.summary;
        return {content:[{type:'text',text:boundedText(text,textLimit)},...privateEvidenceTextBlocks(result)],structuredContent:result};
      }catch(err){
        // User inputs, stack traces, provider responses and session tokens must
        // never be echoed from unexpected exceptions.
        const cancelled=signal.aborted||extra?.signal?.aborted||err?.name==='AbortError'||err?.name==='TimeoutError';
        if(!cancelled&&name==='start_learning'&&err instanceof ConsumerLearningError){
          const messages={
            NO_UNSEEN_ASSESSMENT:'There are no matching assessment families not already known exposed in this record. Practise the topic or choose another available band; familiar retries do not add independent evidence.',
            NO_LEARNING_EXERCISE:'No learning exercise matches those options. Choose a different focus or available assessment band.',
            INVALID_LEARNING_REQUEST:'Provide a supported learning action or option. Assessment bands are for diagnostic mode only.'
          };
          if(Object.hasOwn(messages,err.code))return error(messages[err.code]);
        }
        return error(cancelled?'The operation was cancelled or timed out.':'OpenChess could not safely complete that operation. Check the input and use a smaller request if needed.');
      }finally{acquired();}
    });
  };
  extension.register({registerResource,registerTool});
}
