import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';

test('real MCP initialize and status calls communicate measured progress without inventing ETA',async t=>{
  const archiveToken='A'.repeat(43);
  let phase='active',status='running',completedUnits=2,totalUnits=10,etaSeconds=96,observedRatePerSecond=8/96,etaBasis='measured completed-month throughput';
  const snapshot=()=>({kind:'career-history-job',jobToken:archiveToken,status,
    summary:'4 completed games committed. Partial statistics are available.',
    pollAfterSeconds:5,
    operationProgress:{phase,completedUnits,totalUnits,unit:'months',observedRatePerSecond,etaSeconds,
      etaBasis,lastProgressAt:null,elapsedSeconds:24}});
  const forbidden=()=>{throw Error('No external providers or engines in this formatting fixture.');};
  const jobs={start:forbidden,status:forbidden,cancel:forbidden,archiveStart:forbidden,archiveStatus:snapshot,
    archiveResume:forbidden,archiveRefresh:forbidden,archiveCancel:forbidden,archiveReport:forbidden,archiveDelete:forbidden};
  const extension=createOvernightConsumerExtension({publicHistoryJobs:jobs,learningSecret:'fixture-only-progress-communication'});
  const server=createConsumerHttp({extension});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const client=new Client({name:'progress text acceptance',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(async()=>{await client.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});});
  const instructions=client.getInstructions();
  assert.match(instructions,/Automatically use the available OpenChess evidence tools/);
  assert.match(instructions,/screenshot is not a native engine input/);
  assert.match(instructions,/\[Analyzed with OpenChess\]\(https:\/\/github.com\/omnmlr\/open-chess\)/);
  assert.match(instructions,/after substantive analysis actually backed by OpenChess/i);
  assert.match(instructions,/never invent elapsed time, totals, percentages, rates or completion dates/i);
  assert.match(instructions,/rather than promise automatic notifications/);
  const tools=await client.listTools();
  assert.match(tools.tools.find(x=>x.name==='analyze_offline_position').description,/Automatically use.*winning move/);
  const read=async()=>{
    const response=await client.callTool({name:'get_full_chess_history_status',arguments:{jobToken:archiveToken}});
    assert.ok(!response.isError);
    assert.equal(response.structuredContent.operationProgress.phase,phase);
    return response.content[0].text;
  };
  let text=await read();
  assert.match(text,/4 completed games committed/);
  assert.match(text,/2 of 10 months processed/);
  assert.match(text,/about 2 minutes if measured throughput and queue conditions hold/);
  assert.match(text,/not a guarantee/);
  assert.match(text,/Check status again in about 5 seconds/);
  totalUnits=null;etaSeconds=100; // Invalid: no known remaining work.
  text=await read();
  assert.match(text,/total work is not known/);assert.match(text,/not reliably estimable/);
  assert.doesNotMatch(text,/Estimated remaining time:/);
  totalUnits=10;etaSeconds=96;phase='waiting-engine';
  text=await read();
  assert.match(text,/Waiting for shared engine capacity/);
  assert.doesNotMatch(text,/Estimated remaining time:/);
  phase='waiting-provider';text=await read();assert.match(text,/Waiting for the data provider/);
  phase='queued';text=await read();assert.match(text,/not necessarily processing yet/);assert.doesNotMatch(text,/Estimated remaining time:/);
  etaBasis='Conditional estimate from consecutive completed commit intervals during unblocked self-queue; new competing work may change it.';
  text=await read();assert.match(text,/Estimated remaining time:/);assert.doesNotMatch(text,/not reliably estimable/);
  etaBasis='recent-commit-to-commit-pace-if-it-holds; empirical range, not guaranteed';
  text=await read();assert.match(text,/Estimated remaining time:/);
  phase='paused';status='paused';
  text=await read();
  assert.match(text,/Paused; not processing/);assert.doesNotMatch(text,/Check status again|Estimated remaining time:/);
  phase='stalled';status='running';text=await read();assert.match(text,/No recent verified advancement/);
  phase='interrupted';status='stopped';text=await read();assert.match(text,/not currently processing/);assert.doesNotMatch(text,/Check status again/);
  phase='complete';status='complete';completedUnits=10;
  text=await read();assert.match(text,/Completed for the stated scope/);
  assert.doesNotMatch(text,/Check status again|Estimated remaining time:/);
});
