/** Independent aggregate ledger for a bounded, already retrieved Lichess sample.
 * This is a verifier for the initial simple mainline PGN export, not a general
 * PGN importer; it rejects variations, sparse annotations and mismatches.
 * No network, model calls, personal usernames or raw game data in its result.
 * Usage: node scripts/overnight-public-clock-ledger.mjs username rapid.ndjson blitz.ndjson
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Chess} from 'chess.js';
const [player,...files]=process.argv.slice(2);
if(!player||files.length!==2)throw Error('Provide a public test account username and its two existing NDJSON responses.');
function summarize(file,pool){
  const raw=readFileSync(file);assert.ok(raw.length<=1024*1024);
  const sample=raw.toString('utf8').trim().split('\n').map(JSON.parse);
  assert.ok(sample.length>0&&sample.length<=50);
  const dates=new Set(),ids=new Set(),colors={white:0,black:0};
  let wins=0,draws=0,losses=0,ownMoves=0,plies=0,intervals=0,seconds=0,anomalies=0,timeoutLosses=0,clockCompare=0;
  let trouble=0,extraTerminalClockValues=0;
  for(const row of sample){
    assert.equal(row.speed,pool);assert.equal(row.variant,'standard');assert.ok(['mate','resign','draw','stalemate','timeout','outoftime','cheat','variantEnd'].includes(row.status));
    assert.ok(!ids.has(row.id));ids.add(row.id);dates.add(new Date(row.createdAt).toISOString().slice(0,10));
    const owners=Object.entries(row.players).filter(([,x])=>x.user?.id?.toLowerCase()===player.toLowerCase());
    assert.equal(owners.length,1);const side=owners[0][0];assert.ok(side in colors);colors[side]++;
    if(row.winner===side)wins++;else if(row.winner==null)draws++;else losses++;
    timeoutLosses+=Number(['timeout','outoftime'].includes(row.status)&&row.winner&&row.winner!==side);
    const board=new Chess();const moves=row.moves.split(' ');
    for(const san of moves)assert.equal(board.move(san,{strict:true}).san,san);
    assert.equal(row.status==='mate',board.isCheckmate(),'test sample checkmate flag must agree with legal board');
    plies+=moves.length;
    // Restrict this simple second implementation to the plain exported mainline.
    const pgnBody=row.pgn.split(/\r?\n\r?\n/).slice(1).join('\n\n');
    assert.ok(!/[()]/.test(pgnBody));
    const clocks=[...pgnBody.matchAll(/\{\s*\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]\s*\}/g)].map(m=>Number(m[1])*3600+Number(m[2])*60+Number(m[3]));
    // The observed API may include one additional terminal JSON clock. Match
    // move-indexed PGN clocks only and do not invent a final played move.
    assert.equal(clocks.length,moves.length);assert.ok(row.clocks.length>=moves.length&&row.clocks.length<=moves.length+1);
    extraTerminalClockValues+=row.clocks.length-moves.length;
    for(let i=0;i<clocks.length;i++){assert.ok(Math.abs(row.clocks[i]/100-clocks[i])<=1.001);clockCompare++;}
    const own=clocks.filter((_,i)=>i%2===(side==='white'?0:1));ownMoves+=own.length;
    const timeTrouble=Math.max(10,Math.min(60,row.clock.initial*0.1));
    for(let i=1;i<own.length;i++){
      const elapsed=own[i-1]+row.clock.increment-own[i];
      if(elapsed<0){anomalies++;continue;}
      intervals++;seconds+=elapsed;trouble+=Number(own[i-1]<=timeTrouble);
    }
  }
  return {pool,sha256:createHash('sha256').update(raw).digest('hex'),dates:[...dates].sort(),games:sample.length,colors,
    wins,draws,losses,plies,ownMoves,score:(wins+draws/2)/sample.length,timeoutLosses,intervals,seconds,meanSeconds:intervals?seconds/intervals:null,
    timeTroubleIntervals:trouble,anomalies,clockCompare,extraTerminalClockValues};
}
const [rapid,blitz]=[summarize(files[0],'rapid'),summarize(files[1],'blitz')];
console.log(JSON.stringify({method:'Independent exact legal SAN replay plus plain-mainline PGN clock ledger; display precision; first move excluded; no interpolation; not a population estimate',
  rapid,blitz,overlappingDates:rapid.dates.filter(d=>blitz.dates.includes(d))},null,2));
