import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {acquireLicensedBenchmark as acquire} from '../research/game-review/acquire-licensed-benchmark.mjs';
const line='1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 1-0';
const pgn=({id,month='2026-01',w='SharedUser',b='TrainUser',pool='Blitz',tc='180+2',rating=1300,extra='',moves=line})=>
 `[Event "Rated ${pool} game"]\r\n[Site "https://lichess.org/${id}"]\r\n[White "${w}"]\r\n[Black "${b}"]\r\n[WhiteElo "${rating}"]\r\n[BlackElo "${rating}"]\r\n[UTCDate "${month.replace('-','.')}.05"]\r\n[TimeControl "${tc}"]\r\n[Result "1-0"]\r\n${extra}\r\n${moves}\r\n\r\n`;
const jan=Buffer.from([
 pgn({id:'DUPGAME1'}),
 pgn({id:'DUPGAME1'}),
 pgn({id:'BADMOVER',w:'LegalCheck',moves:line.replace('e4','e5')}),
 pgn({id:'BOTGAME1',w:'DanielBot',extra:'[WhiteTitle "BOT"]\r\n'}),
 pgn({id:'NO_MONTH',month:'2026-02'}).replace('NO_MONTH','NOMONTH1'),
 pgn({id:'BADPOOL1',tc:'600+0'}),
 pgn({id:'TRAINALT',w:'TrainA',b:'TrainB',rating:1620}),
].join(''));
const feb=Buffer.from(pgn({id:'CALIBAA1',month:'2026-02',w:'CalibA',b:'CalibB',pool:'Rapid',tc:'600+0',rating:2300}));
const mar=Buffer.from(pgn({id:'HOLDOUT1',month:'2026-03',w:'sHaReDuSeR',b:'TestUser'}));
const streams=[jan,feb,mar], sha=x=>createHash('sha256').update(x).digest('hex');
const manifest={source:'https://database.lichess.org/',license:'CC0-1.0',seed:'fixed-v1',perCell:1,
 windows:['train','calibration','heldout'].map((split,i)=>({split,month:'2026-0'+(i+1),sha256:sha(streams[i]),path:'/private/synthetic-'+i+'.pgn'}))};
const reader=(size,data=streams)=>async function*(w){const b=data[Number(w.month.at(-1))-1];for(let i=0;i<b.length;i+=size)yield b.subarray(i,i+size);};

test('bounded stream survives uneven CRLF splits; deterministic aggregate excludes identifying data and protects heldout',async()=>{
 const a=await acquire(manifest,reader(7)), b=await acquire(manifest,reader(219));
 assert.deepEqual(a,b);
 assert.equal(a.receipt.selectedGames,3);assert.equal(a.receipt.globallyDistinctSelectedPlayers,6);
 assert.deepEqual(a.privateLocators.map(x=>[x.split,x.sourceFrameOrdinal]),[['heldout',1],['calibration',1],['train',7]]);
 assert.equal(a.receipt.windows[0].cells.find(c=>c.pool==='blitz'&&c.band==='1200-1599').playerOverlapExamined,1);
 assert.deepEqual(a.receipt.windows[0].rejections,{'duplicate-provider-game':1,'illegal-replay':1,'bot-title':1,'outside-source-window':1,'time-control-pool-mismatch':1});
 assert.equal(a.receipt.splitCounts.train.unfilled,7);
 assert.doesNotMatch(JSON.stringify(a.receipt),/SharedUser|TrainA|DUPGAME1|HOLDOUT1|private\/synthetic|sourceFrameOrdinal/i);
 assert.match(a.receipt.selectionDigest,/^[a-f0-9]{64}$/);
});
test('wrong checksum, declared license or chronological split fails whole receipt',async()=>{
 await assert.rejects(acquire({...manifest,license:'unknown'},reader(8)),/manifest/);
 const order=[manifest.windows[1],manifest.windows[0],manifest.windows[2]];
 await assert.rejects(acquire({...manifest,windows:order},reader(8)),/chronological/);
 const altered=[...streams];altered[2]=Buffer.concat([mar,Buffer.from('\n')]);
 await assert.rejects(acquire(manifest,reader(33,altered)),/SHA-256/);
});
test('overlarge raw line fails closed rather than treating incomplete source as complete',async()=>{
 const altered=[...streams];altered[0]=Buffer.from('[Event "'+'a'.repeat(70000)+'\n');
 const pinned={...manifest,windows:manifest.windows.map((w,i)=>({...w,sha256:sha(altered[i])}))};
 await assert.rejects(acquire(pinned,reader(120,altered)),/line exceeds/);
});
