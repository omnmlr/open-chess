import {mkdirSync as makeLocalResultsDirectory} from 'node:fs';
makeLocalResultsDirectory(new URL('./results/',import.meta.url),{recursive:true});
if(!process.env.OPENCHESS_TEST_STOCKFISH)throw Error('Set OPENCHESS_TEST_STOCKFISH to the checksum-verified Stockfish 19 native binary absolute path.');
/** Actual anonymous MCP learning/plan comparison on authored holdout.
 * No service secrets or production calls. All legal immediate mates in
 * the same holdout position must be accepted independently. */
import {readFileSync,writeFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';import {join,resolve} from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
const root=resolve(process.env.CHECKOUT??new URL('../../../',import.meta.url).pathname),tag=process.env.RESULT_TAG??'baseline';
const require=createRequire(join(root,'package.json'));
const {Client}=await import(pathToFileURL(require.resolve('@modelcontextprotocol/sdk/client/index.js')).href),{StreamableHTTPClientTransport}=await import(pathToFileURL(require.resolve('@modelcontextprotocol/sdk/client/streamableHttp.js')).href);
const {Chess}=require('chess.js');
const {createConsumerHttp}=await import(pathToFileURL(join(root,'src','consumer-http.mjs')).href),{createOvernightConsumerExtension}=await import(pathToFileURL(join(root,'src','consumer-overnight.mjs')).href);
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
let server,client,out={tag,checks:[],errors:[]};
function pass(id,ok,observed){out.checks.push({id,passed:!!ok,observed});}
try{
 server=createConsumerHttp({enginePath,reviewNodes:4000,reviewsPerMinute:12,requestsPerMinute:180,extension:createOvernightConsumerExtension({learningSecret:'synthetic heldout local key only'})});
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
 client=new Client({name:'heldout-practice',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
 const ask=async (name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r.content));return r.structuredContent;};
 const pgn=readFileSync(new URL('./fixtures/M01.pgn',import.meta.url),'utf8'),data=await ask('start_personal_practice',{pgn,player:'BenchMate',permitted:true,minutes:5});
 // Capture data structure (never write an opaque session token).
 const red=x=>typeof x!=='object'||x===null?x:Array.isArray(x)?x.map(red):Object.fromEntries(Object.entries(x).filter(([k])=>!/session$|token$|receipt$|continuation$/i.test(k)).map(([k,v])=>[k,red(v)]));
 out.initial=red(data);console.log('practice kind',data.kind,'keys',Object.keys(data));
 const rootFen=JSON.parse(readFileSync(new URL('./fixtures/manifest.json',import.meta.url))).records.find(x=>x.id==='M01').startFen;
 const fen=data.positions?.[0]?.fen??data.board?.fen??data.interaction?.fen??data.position?.fen??(typeof data.fen==='string'?data.fen:null);
 pass('answer-hidden exact first missed position',fen===rootFen,{fen,expected:rootFen});
 const exposed=/"(?:solutions|solutionMoves|correctChoice|answerKey)"\s*:/i.test(JSON.stringify(red(data)));
 pass('answer-hidden does not expose solution field',!exposed,exposed);
 const b=new Chess(rootFen);const legalMates=b.moves({verbose:true}).filter(m=>m.san.endsWith('#'));
 assert.ok(legalMates.length>=2);
 out.mateAlternatives=[];
 for(const m of legalMates){const res=await ask('advance_learning',{session:data.session,action:'move',move:m.from+m.to+(m.promotion??'')});out.mateAlternatives.push({san:m.san,correct:res.feedback?.correct});}
 pass('every legal immediate mate accepted',out.mateAlternatives.every(m=>m.correct===true),out.mateAlternatives);
 const nonmate=b.moves({verbose:true}).find(m=>!m.san.endsWith('#'));
 const wrong=await ask('advance_learning',{session:data.session,action:'move',move:nonmate.from+nonmate.to+(nonmate.promotion??'')});
 pass('nonmate rejected',wrong.feedback?.correct===false,{san:nonmate.san,correct:wrong.feedback?.correct});
 const list=(await client.listTools()).tools;
 const planTool=list.find(x=>x.name==='plan_chess_training');
 const defaultPlan=await ask('plan_chess_training',{minutes:15});
 out.practiceOnlyPlan=red(defaultPlan);
 const supported=!!planTool?.inputSchema?.properties?.playAndReview;
 pass('offers general play-and-review plan instead of mandatory drill split',supported,supported);
 if(supported){
  const def=await ask('plan_chess_training',{minutes:45,playAndReview:true,days:7});
  out.generalWeek=red(def);
  pass('unrequested play allocation remains null; concise <=3 steps',def.kind==='coaching-play-and-review-plan'&&def.actions?.length<=3&&def.playMinutes===null,{kind:def.kind,actions:def.actions?.length,playMinutes:def.playMinutes});
  const plan=await ask('plan_chess_training',{minutes:45,playMinutes:30,playAndReview:true});
  out.explicitPlan=red(plan);
  pass('honor explicit 30 of 45 minutes playing',plan.playMinutes===30&&plan.remainingMinutes===15&&plan.actions.length<=3,{playMinutes:plan.playMinutes,remainingMinutes:plan.remainingMinutes,actions:plan.actions.length});
 }
}catch(e){out.errors.push(e.message);throw e;}
finally{writeFileSync(new URL('./results/practice-plan-'+tag+'.json',import.meta.url),JSON.stringify(out,null,2)+'\n');if(client)await client.close();if(server?.listening)await new Promise(r=>{server.close(r);server.closeAllConnections?.();});console.log(JSON.stringify(out.checks,null,2));}
