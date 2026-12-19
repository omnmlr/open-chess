import assert from 'node:assert/strict';
import test from 'node:test';
import {Chess} from 'chess.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';

// Synthetic image-relative input, not OCR; asymmetry catches either missing flip.
const flippedRows=fen=>new Chess(fen).board()
  .map(row=>row.map(p=>!p?'.':p.color==='w'?p.type.toUpperCase():p.type).join(''))
  .reverse().map(row=>[...row].reverse().join(''));

test('Black-bottom and Black-to-move are independent: canonical castling and EP, exact offline mate',async t=>{
  const server=createConsumerHttp({extension:createOvernightConsumerExtension()});
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const client=new Client({name:'black screenshot metadata regression',version:'1'});
  t.after(async()=>{await client.close();await new Promise(ok=>{server.close(ok);server.closeAllConnections();});});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  const invoke=async(name,args)=>{
    const result=await client.callTool({name,arguments:{permitted:true,...args}});
    assert.ok(!result.isError,JSON.stringify(result));
    return result.structuredContent;
  };
  const reconstruct=args=>invoke('prepare_screenshot_position',args);
  const mateFen='8/8/8/8/8/6q1/5k2/7K b - - 0 1';
  const mateBoard={rows:flippedRows(mateFen),orientation:'black-bottom',turn:'black',standalone:true};
  const ambiguous=await reconstruct({...mateBoard,turn:undefined,orientation:undefined});
  assert.deepEqual(ambiguous.questions.map(q=>q.field),['orientation','turn']);assert.ok(!ambiguous.fen);
  const unclear=await reconstruct({...mateBoard,uncertainSquares:['g3','g3']});
  assert.equal(unclear.questions[0].field,'uncertainSquares');assert.ok(!unclear.fen);
  const resolved=await reconstruct(mateBoard);
  assert.equal(resolved.fen,mateFen);assert.match(resolved.transcription,/was not read or verified/);
  const proof=await invoke('prove_offline_mate',{fen:resolved.fen,standalone:true,maxMoves:1});
  assert.ok(proof.proofComplete&&proof.solutions.length);
  for(const s of proof.solutions){const b=new Chess(resolved.fen);b.move(s.san);assert.ok(b.isCheckmate());}

  const rightsFen='r3k2r/8/8/8/3pP3/8/8/4K3 b kq e3 0 7';
  const rightsBoard={...mateBoard,rows:flippedRows(rightsFen),fullmove:7};
  const rights=await reconstruct(rightsBoard);
  assert.deepEqual(rights.questions.map(q=>q.field),['castling','enPassant']);assert.ok(!rights.fen);
  assert.deepEqual(rights.possibleCastling,['k','q']);assert.deepEqual(rights.possibleEnPassant,['e3']);
  assert.equal((await reconstruct({...rightsBoard,castling:'kq',enPassant:'e3'})).fen,rightsFen);
  assert.equal((await reconstruct({...rightsBoard,castling:'kq',enPassant:'-'})).fen,rightsFen.replace(' e3 ',' - '));
});
