import { performance } from 'node:perf_hooks';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DEFAULT_POSITION } from 'chess.js';
import {createReplay,pushUci,toUci} from './rules.mjs';
export {pushUci,toUci};

const SAFE_FEN = /^[prnbqkPRNBQK1-8/]+ [wb] (-|[KQkq]{1,4}) (-|[a-h][36]) [0-9]{1,4} [1-9][0-9]{0,5}$/;

export function boundedInteger(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new TypeError(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function checkedPosition(fen = DEFAULT_POSITION, moves = []) {
  if (typeof fen !== 'string' || fen.length > 110 || !SAFE_FEN.test(fen)) {
    throw new TypeError('Provide a complete standard-chess FEN (six fields)');
  }
  const replay = createReplay(fen);
  if (!Array.isArray(moves) || moves.length > 1024) throw new TypeError('Use at most 1024 UCI moves');
  const start = replay.board.fen();
  for (const move of moves) replay.play(move);
  return { start, board: replay.board, terminal: replay.terminal, moves: [...moves] };
}

function parseInfo(line, perspective) {
  if (!line.startsWith('info ') || line.startsWith('info string ')) return null;
  const depth = line.match(/(?:^| )depth (\d+)(?: |$)/);
  const nodes = line.match(/(?:^| )nodes (\d+)(?: |$)/);
  const rank = line.match(/(?:^| )multipv (\d+)(?: |$)/);
  const score = line.match(/(?:^| )score (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?(?: |$)/);
  const pv = line.match(/(?:^| )pv (.+)$/);
  if (!depth || !nodes || !score || !pv) return null;
  const wdl = line.match(/(?:^| )wdl (\d+) (\d+) (\d+)(?: |$)/)?.slice(1).map(Number);
  const result = {
    depth: Number(depth[1]), nodes: Number(nodes[1]), rank: Number(rank?.[1] ?? 1),
    score: { kind: score[1], value: Number(score[2]), perspective, bound: score[3] ?? 'exact' },
    wdl: wdl?.reduce((a, b) => a + b) === 1000
      ? { win: wdl[0], draw: wdl[1], loss: wdl[2], units: 'per-mille', perspective } : null,
    pv: pv[1].split(/ +/),
  };
  if (![result.depth, result.nodes, result.rank, result.score.value].every(Number.isSafeInteger)) {
    throw new Error('Stockfish returned an invalid numeric field');
  }
  return result;
}

function verifiedLine(row, position) {
  const replay=createReplay(position.start);
  for(const move of position.moves)replay.play(move);
  if(row.pv.length>256)throw new Error('Stockfish PV outside supported bounds');
  const san=[],pv=[];
  // UCI search can continue an analysis assumption beyond a historical
  // automatic draw. Only expose the valid prefix, with explicit truncation.
  let terminal=null;
  for(const move of row.pv){
    terminal=replay.terminal();
    if(terminal)break;
    san.push(replay.play(move).san);pv.push(move);
  }
  return {...row,pv,san,...(pv.length<row.pv.length?{truncatedAtAutomaticTermination:terminal,omittedPlies:row.pv.length-pv.length}:{})};
}

class EngineAbortError extends Error {
  constructor(){super('Stockfish analysis cancelled');this.name='AbortError';}
}

function throwIfAborted(signal) {
  if(signal?.aborted) throw new EngineAbortError();
}

let active = 0;
function runEngine({ executable, position, nodes, multiPv, rootMove, signal, deadline }) {
  throwIfAborted(signal);
  const wallLimitMs = Math.min(8000,Math.floor(deadline-performance.now()));
  if(wallLimitMs<1) throw new Error('Stockfish timed out within its hard wall-clock limit');
  if (active >= 2) throw new Error('Stockfish analysis busy, please retry after a current analysis ends');
  ++active;
  return new Promise((resolve, reject) => {
    let child;
    const startedAt=performance.now();
    try {
      child = spawn(executable, [], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch (error) {
      --active;
      reject(error);
      return;
    }
    let stage = 'uci';
    let failure = null;
    let buffer = '';
    let outputBytes = 0;
    let engineName;
    let final;
    let actualNodes=0;
    let snapshot=[];
    let frame=[];
    const primary = new Map();
    const options = new Set();
    const onAbort=()=>fail(new EngineAbortError());
    const timer = setTimeout(() => fail(new Error('Stockfish timed out within its hard wall-clock limit')), wallLimitMs);
    const send = (command) => child.stdin.write(command + '\n');
    function fail(error) {
      if (failure) return;
      failure = error;
      // The close event proves the child is gone before a slot is made available.
      child.kill('SIGKILL');
    }
    signal?.addEventListener('abort',onAbort,{once:true});
    if(signal?.aborted) onAbort();
    child.once('error', error => fail(error.code === 'ENOENT'
      ? new Error('Stockfish not found. Install it separately and set OPENCHESS_STOCKFISH to its absolute path.')
      : new Error(`Stockfish process failed: ${error.code ?? 'launch error'}`)));
    child.stdin.on('error', () => fail(new Error('Stockfish input pipe closed unexpectedly')));
    child.once('close', (code,exitSignal) => {
      --active;
      clearTimeout(timer);
      signal?.removeEventListener('abort',onAbort);
      if (failure) return reject(failure);
      if (stage !== 'quit' || code!==0 || exitSignal) {
        return reject(new Error('Stockfish exited before returning a complete analysis'));
      }
      resolve({...final,resources:{
        requestedNodes:nodes,reportedNodes:actualNodes,wallMs:Math.round(performance.now()-startedAt),wallLimitMs,
      }});
    });
    function collect(row) {
      actualNodes=Math.max(actualNodes,row.nodes);
      if(row.rank===1) {
        const firstMove=row.pv[0];
        primary.set(firstMove,row);
        frame=[row];
      } else if(frame.length===row.rank-1 && frame[0].depth===row.depth && row.rank<=multiPv) {
        frame.push(row);
      } else {
        frame=[];
      }
      if(frame.length===multiPv && new Set(frame.map(row=>row.pv[0])).size===multiPv &&
        (!snapshot.length || frame[0].depth>=snapshot[0].depth)) {
        snapshot=[...frame];
      }
    }
    function onLine(line) {
      if (line.startsWith('info string CRITICAL ERROR')) throw new Error('Stockfish rejected the position or command');
      if (stage === 'uci') {
        if (line.startsWith('id name ')) engineName = line.slice(8).slice(0, 128);
        const option = /^option name (.+) type \w/.exec(line)?.[1];
        if (option) options.add(option);
        if (line === 'uciok') {
          if (!engineName || !['Threads', 'Hash', 'MultiPV'].every(value => options.has(value))) {
            throw new Error('Executable did not identify as a compatible Stockfish UCI engine');
          }
          send('setoption name Threads value 1');
          send('setoption name Hash value 16');
          send(`setoption name MultiPV value ${multiPv}`);
          if (options.has('UCI_ShowWDL')) send('setoption name UCI_ShowWDL value true');
          stage = 'ready';
          send('isready');
        }
      } else if (stage === 'ready' && line === 'readyok') {
        stage = 'search';
        send(`position fen ${position.start}${position.moves.length ? ' moves ' + position.moves.join(' ') : ''}`);
        send(`go nodes ${nodes}${rootMove ? ' searchmoves ' + rootMove : ''}`);
      } else if (stage === 'search') {
        const row = parseInfo(line, position.board.turn() === 'w' ? 'white' : 'black');
        if (row && row.rank >= 1 && row.rank <= multiPv) collect(row);
        const bestmove = /^bestmove (\S+)(?: |$)/.exec(line)?.[1];
        if (bestmove) {
          const best = pushUci(position.board, bestmove);
          position.board.undo();
          if (rootMove && rootMove !== bestmove) throw new Error('Stockfish returned a move outside searchmoves');
          const lines = snapshot.map(row=>verifiedLine(row,position));
          const bestRow=primary.get(bestmove);
          const bestMoveEvidence=bestRow ? verifiedLine(bestRow,position) : null;
          if(multiPv===1 && !bestMoveEvidence) {
            throw new Error('Stockfish best move has no matching primary scored PV; retry with more nodes');
          }
          // A final interrupted single-PV output is still useful; keep it distinct
          // from the coherent frame whenever the reported root move changed.
          if(rootMove && [...lines,...(bestMoveEvidence?[bestMoveEvidence]:[])].some(row=>row.pv[0]!==rootMove))
            throw new Error('Stockfish PV violated searchmoves');
          final = {
            fen: position.board.fen(), bestMove: bestmove, bestSan: best.san, lines,
            bestMoveEvidence,
            ranking:{ depth:lines[0]?.depth??null, count:lines.length, complete:lines.length===multiPv,
              rootMove:lines[0]?.pv[0]??null, hasBounds:lines.some(row=>row.score.bound!=='exact') },
            engine: { name: engineName, limit: { nodes }, threads: 1, hashMiB: 16, multiPv, rootMove: rootMove ?? null, freshProcess: true },
          };
          stage = 'quit';
          child.stdin.end('quit\n');
        }
      }
    }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (failure) return;
      try {
        outputBytes += Buffer.byteLength(chunk);
        if (outputBytes > 1024 * 1024) throw new Error('Stockfish output exceeded 1 MiB');
        buffer += chunk;
        let i;
        while ((i = buffer.indexOf('\n')) !== -1) {
          if (i > 16384) throw new Error('Stockfish output line exceeded 16 KiB');
          const line = buffer.slice(0, i).trim();
          buffer = buffer.slice(i + 1);
          onLine(line);
        }
        if (buffer.length > 16384) throw new Error('Stockfish output line exceeded 16 KiB');
      } catch (error) { fail(error); }
    });
    if(!failure) send('uci');
  });
}

function executablePath(enginePath) {
  const path = enginePath ?? process.env.OPENCHESS_STOCKFISH;
  if (path !== undefined) {
    if (typeof path !== 'string' || !isAbsolute(path)) {
      throw new TypeError('Stockfish override must be an absolute configured path');
    }
    return path;
  }
  return existsSync('/usr/games/stockfish') ? '/usr/games/stockfish' : 'stockfish';
}

function searchDeadline(timeoutMs) {
  return performance.now()+boundedInteger(timeoutMs,'timeoutMs',1,30000);
}

export async function analyzePosition({ fen, moves, nodes = 50000, multiPv = 3, enginePath, signal, timeoutMs=8000 } = {}) {
  boundedInteger(nodes, 'nodes', 1000, 2_000_000);
  boundedInteger(multiPv, 'multiPv', 1, 5);
  throwIfAborted(signal);
  const deadline=searchDeadline(timeoutMs);
  const position = checkedPosition(fen, moves);
  const status = position.terminal();
  if (status) return { fen: position.board.fen(), terminal: status, bestMove: null, bestSan: null, lines: [], engine: null };
  const count = position.board.moves().length;
  return runEngine({ executable: executablePath(enginePath), position, nodes, multiPv: Math.min(multiPv, count),signal,deadline });
}

function compare(best, forced) {
  const bestScore = best.bestMoveEvidence.score, playedScore = forced.bestMoveEvidence.score;
  const comparable=bestScore.kind==='cp' && playedScore.kind==='cp';
  const cpLoss = comparable && bestScore.bound==='exact' && playedScore.bound==='exact' && bestScore.value>=playedScore.value
    ? bestScore.value-playedScore.value : null;
  const rawLowerBound = comparable && bestScore.bound!=='upperbound' && playedScore.bound!=='lowerbound'
    ? bestScore.value-playedScore.value : null;
  const cpLossLowerBound = rawLowerBound!==null && rawLowerBound>=0 ? rawLowerBound : null;
  return {kind:'bounded-search-estimates',perspective:bestScore.perspective,cpLoss,cpLossLowerBound};
}

function receipt(searches, elapsed) {
  return { searches:searches.length, requestedNodes:searches.reduce((sum,x)=>sum+x.resources.requestedNodes,0),
    reportedNodes:searches.reduce((sum,x)=>sum+x.resources.reportedNodes,0), wallMs:Math.round(elapsed) };
}

export async function analyzeCandidates({fen,moves,candidates,nodes=50000,enginePath,signal,timeoutMs=30000}={}) {
  const start=performance.now();
  const deadline=searchDeadline(timeoutMs);
  throwIfAborted(signal);
  boundedInteger(nodes,'nodes',1000,2_000_000);
  if(!Array.isArray(candidates)||candidates.length<1||candidates.length>5||new Set(candidates).size!==candidates.length)
    throw new TypeError('Use one to five distinct legal candidate UCI moves');
  if((1+candidates.length)*nodes>4_000_000) throw new RangeError('Candidate node budget exceeds 4,000,000 requested nodes');
  const position=checkedPosition(fen,moves);
  if(position.terminal()) throw new Error('Position is already terminal');
  const verified=candidates.map(move=>{
    const checked=pushUci(position.board,move);
    position.board.undo();
    return {move,san:checked.san};
  });
  const executable=executablePath(enginePath);
  const config={executable,position,nodes,multiPv:1,signal,deadline};
  const best=await runEngine(config);
  const searches=[best], rows=[];
  for(const v of verified) {
    const reusedBest=v.move===best.bestMove;
    const analysis=reusedBest ? best : await runEngine({...config,rootMove:v.move});
    if(!reusedBest) searches.push(analysis);
    rows.push({...v,reusedBest,analysis,comparison:compare(best,analysis)});
  }
  return {fen:best.fen,perspective:best.bestMoveEvidence.score.perspective,best,candidates:rows,
    resources:receipt(searches,performance.now()-start)};
}

export async function analyzePlayed({ fen, moves, played, nodes = 50000, enginePath, signal, timeoutMs=16000 } = {}) {
  const result=await analyzeCandidates({fen,moves,candidates:[played],nodes,enginePath,signal,timeoutMs});
  const row=result.candidates[0];
  const {cpLoss,cpLossLowerBound}=row.comparison;
  return {fen:result.fen,played,playedSan:row.san,best:result.best,forced:row.analysis,cpLoss,cpLossLowerBound,
    comparison:row.comparison,resources:result.resources};
}
