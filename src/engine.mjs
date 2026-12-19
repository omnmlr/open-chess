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

function startPosition(fen = DEFAULT_POSITION,moves = []) {
  if (typeof fen !== 'string' || fen.length > 110 || !SAFE_FEN.test(fen)) {
    throw new TypeError('Provide a complete standard-chess FEN (six fields)');
  }
  const replay = createReplay(fen);
  if (!Array.isArray(moves) || moves.length > 1024) throw new TypeError('Use at most 1024 UCI moves');
  return {start:replay.board.fen(),replay,moves:[...moves]};
}
function positionAt(replay,start,moves){
  return {start,board:replay.board,terminal:replay.terminal,moves,fork:replay.fork};
}
export function checkedPosition(fen, moves) {
  const game=startPosition(fen,moves);
  for (const move of game.moves) game.replay.play(move);
  return positionAt(game.replay,game.start,game.moves);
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
  // Root was already replayed from the original full history before search.
  // Fork that exact validated state, including every repetition occurrence;
  // the engine itself still receives the original start + full UCI prefix.
  const replay=position.fork();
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

export const ENGINE_PROCESS_WALL_LIMIT_MS=8000;
let active = 0;
function runEngine({ executable, position, nodes, multiPv, rootMove, signal, deadline, nextSearch, retainExactEvidence=false }) {
  throwIfAborted(signal);
  let wallLimitMs = Math.min(ENGINE_PROCESS_WALL_LIMIT_MS,Math.floor(deadline-performance.now()));
  if(wallLimitMs<1) throw new Error('Stockfish timed out within its hard wall-clock limit');
  if (active >= 2) throw new Error('Stockfish analysis busy, please retry after a current analysis ends');
  ++active;
  return new Promise((resolve, reject) => {
    let child;
    const startedAt=performance.now();
    let searchStartedAt=startedAt;
    // Sequence mode is internal, single-request and serial. Never reuse a
    // process across calls, users or games. Each search resets UCI state.
    const batch=typeof nextSearch==='function';
    const batchResults=[];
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
    let actualNodes=0,hasReportedNodes=false;
    let snapshot=[];
    let frame=[];
    const primary = new Map();
    // Optional, operator-selected exact rank-one frames for the *actual*
    // returned moves. Keep final reported bounds separate. At most sixteen
    // distinct achieved depths per root move survive (raw UCI receipt size
    // is independently limited); the engine is never told to forge exactness.
    const exactPrimary = new Map();
    const options = new Set();
    const onAbort=()=>fail(new EngineAbortError());
    const timedOut=()=>new Error('Stockfish timed out within its hard wall-clock limit');
    let timer = setTimeout(() => fail(timedOut()), wallLimitMs);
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
      const closeFailure=failure??(stage!=='quit'||code!==0||exitSignal
        ?new Error('Stockfish exited before returning a complete analysis'):null);
      if(batch){
        // Only expose previously validated bestmove receipts after a failed
        // subsequent search. A failed final close is not a clean final search.
        if(closeFailure&&stage==='quit')batchResults.pop();
        return resolve({results:batchResults,error:closeFailure,wallMs:Math.round(performance.now()-startedAt)});
      }
      if(closeFailure)return reject(closeFailure);
      resolve({...final,resources:{
        requestedNodes:nodes,reportedNodes:actualNodes,hasReportedNodes,wallMs:Math.round(performance.now()-startedAt),wallLimitMs,
      }});
    });
    function collect(row) {
      hasReportedNodes=true;
      actualNodes=Math.max(actualNodes,row.nodes);
      if(row.rank===1) {
        const firstMove=row.pv[0];
        primary.set(firstMove,row);
        if(retainExactEvidence&&row.score.bound==='exact'&&row.wdl){
          let byDepth=exactPrimary.get(firstMove);
          if(!byDepth){byDepth=new Map();exactPrimary.set(firstMove,byDepth);}
          byDepth.set(row.depth,row);
          if(byDepth.size>16)byDepth.delete(Math.min(...byDepth.keys()));
        }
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
          // Snapshot, primary and exact-depth receipts can reference the same
          // parsed UCI frame. Verify that object once per search, not once per
          // output representation. Each distinct frame still verifies its PV.
          const verified=new Map();
          const verify=row=>{if(!verified.has(row))verified.set(row,verifiedLine(row,position));return verified.get(row);};
          const lines = snapshot.map(verify);
          const bestRow=primary.get(bestmove);
          const bestMoveEvidence=bestRow ? verify(bestRow) : null;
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
            ...(retainExactEvidence?{bestMoveExactFrames:[...(exactPrimary.get(bestmove)?.values()??[])]
              .sort((a,b)=>b.depth-a.depth).map(verify)}:{}),
            ranking:{ depth:lines[0]?.depth??null, count:lines.length, complete:lines.length===multiPv,
              rootMove:lines[0]?.pv[0]??null, hasBounds:lines.some(row=>row.score.bound!=='exact') },
            engine: { name: engineName, limit: { nodes }, threads: 1, hashMiB: 16, multiPv, rootMove: rootMove ?? null,
              freshProcess:!batchResults.length,...(batchResults.length?{resetBeforeSearch:'ucinewgame/isready'}:{}) },
          };
          if(batch){
            batchResults.push({...final,resources:{requestedNodes:nodes,reportedNodes:actualNodes,hasReportedNodes,
              wallMs:Math.round(performance.now()-searchStartedAt),wallLimitMs}});
            const next=nextSearch(batchResults.at(-1));
            if(next){
              // The previous `bestmove` was verified. Clear the search state,
              // then wait for the engine's ready acknowledgement before
              // supplying the new full legal root/history. Stockfish's
              // ucinewgame clears hash/search state (not a warmed TT).
              clearTimeout(timer);
              position=next.position;rootMove=next.rootMove;
              snapshot=[];frame=[];primary.clear();exactPrimary.clear();actualNodes=0;hasReportedNodes=false;final=null;
              throwIfAborted(signal);
              searchStartedAt=performance.now();
              wallLimitMs=Math.min(ENGINE_PROCESS_WALL_LIMIT_MS,Math.floor(deadline-searchStartedAt));
              if(wallLimitMs<1)throw timedOut();
              timer=setTimeout(()=>fail(timedOut()),wallLimitMs);
              stage='ready';
              send('ucinewgame');send('isready');
              return;
            }
          }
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


/** One request-scoped Stockfish process for a contiguous completed-game page.
 * Every root/played query is reset with ucinewgame/isready. Its fresh-process
 * lifetime ends before the engine slot is returned. No shared warm state or
 * cross-user cache. Results are contiguous completed comparisons, never a
 * half-finished candidate pair. */
export async function analyzePlayedPageBatch({fen,moves,fromPly=1,throughPly,nodes=8000,enginePath,signal,timeoutMs=8000,retainExactEvidence=false}={}){
  boundedInteger(fromPly,'fromPly',1,1024);
  boundedInteger(throughPly,'throughPly',fromPly,Math.min(1024,fromPly+7));
  return analyzeSelectedMovesBatch({fen,moves,selectedPlies:Array.from({length:throughPly-fromPly+1},(_,i)=>fromPly+i),
    nodes,enginePath,signal,timeoutMs,retainExactEvidence});
}

/** Sparse same-game sampling for local career analysis. Selection must be
 * strictly increasing; no skipped ply counts as analyzed or compared. */
export async function analyzeSelectedMovesBatch({fen,moves,selectedPlies,nodes=8000,enginePath,signal,timeoutMs=8000,retainExactEvidence=false}={}){
  const started=performance.now(),deadline=searchDeadline(timeoutMs);
  throwIfAborted(signal);
  boundedInteger(nodes,'nodes',1000,50_000);
  const validated=startPosition(fen,moves);
  if(!Array.isArray(selectedPlies)||selectedPlies.length<1||selectedPlies.length>8)throw new TypeError('Select one to eight distinct ascending game plies');
  for(let i=0;i<selectedPlies.length;i++)boundedInteger(selectedPlies[i],`selectedPlies[${i}]`,i?selectedPlies[i-1]+1:1,validated.moves.length);
  // Validate the entire supplied game exactly once, including the suffix
  // beyond the selected page. Capture independent roots along that replay;
  // each retains the original start/move history for Stockfish and a complete
  // repetition ledger for verifying returned PVs. No search starts until the
  // whole input is checked, even for sparse earlier roots.
  const tasks=[];let selected=0;
  for(let i=0;i<validated.moves.length;i++){
    const wanted=selectedPlies[selected]===i+1;
    const position=wanted?positionAt(validated.replay.fork(),validated.start,validated.moves.slice(0,i)):null;
    const played=validated.moves[i],action=validated.replay.play(played);
    if(wanted){tasks.push({position,played,playedSan:action.san,ply:i+1});selected++;}
  }
  let index=0,forced=false;
  const nextSearch=result=>{
    const task=tasks[index];
    if(!forced&&result.bestMove!==task.played){forced=true;return {position:task.position,rootMove:task.played};}
    index++;forced=false;
    return tasks[index]?{position:tasks[index].position,rootMove:undefined}:null;
  };
  const run=await runEngine({executable:executablePath(enginePath),position:tasks[0].position,nodes,multiPv:1,signal,deadline,nextSearch,retainExactEvidence});
  let cursor=0;const comparisons=[];
  for(const task of tasks){
    const best=run.results[cursor++];if(!best)break;
    const candidate=best.bestMove===task.played?best:run.results[cursor++];if(!candidate)break;
    const comparison=compare(best,candidate);
    comparisons.push({ply:task.ply,fen:best.fen,played:task.played,playedSan:task.playedSan,best,forced:candidate,
      cpLoss:comparison.cpLoss,cpLossLowerBound:comparison.cpLossLowerBound,comparison,
      resources:receipt(candidate===best?[best]:[best,candidate],best.resources.wallMs+(candidate===best?0:candidate.resources.wallMs))});
  }
  return {comparisons,stopError:run.error,resources:{searches:run.results.length,
    completedSearchNodes:run.results.reduce((sum,x)=>sum+x.resources.reportedNodes,0),
    wallMs:Math.round(performance.now()-started),processes:1,
    isolation:'single-request lifecycle; ucinewgame/isready before each subsequent search'}};
}

/** Bounded serial same-root candidate confirmation in one isolated process.
 * All candidates start from the same verified full game history; each query
 * resets with ucinewgame/isready. Partial results never imply complete legal
 * coverage. The caller must compare candidate set with actual legal moves.
 */
export async function analyzeRootCandidatesBatch({fen,moves,candidates,nodes=8000,enginePath,signal,timeoutMs=8000,retainExactEvidence=false}={}){
  const start=performance.now(),deadline=searchDeadline(timeoutMs);
  throwIfAborted(signal);
  boundedInteger(nodes,'nodes',1000,50_000);
  if(!Array.isArray(candidates)||candidates.length<1||candidates.length>48||
    new Set(candidates).size!==candidates.length||(1+candidates.length)*nodes>300_000)
    throw new RangeError('Candidate confirmation is limited to 48 distinct moves and 300,000 requested nodes.');
  const position=checkedPosition(fen,moves);
  if(position.terminal())throw new Error('Position is already terminal');
  const verified=candidates.map(move=>{
    const checked=pushUci(position.board,move);position.board.undo();
    return {move,san:checked.san};
  });
  let selected=[],index=0;
  const nextSearch=result=>{
    if(!selected.length&&index===0)selected=verified.filter(x=>x.move!==result.bestMove);
    else index++;
    return selected[index]?{position,rootMove:selected[index].move}:null;
  };
  const run=await runEngine({executable:executablePath(enginePath),position,nodes,multiPv:1,signal,deadline,nextSearch,retainExactEvidence});
  throwIfAborted(signal);
  const best=run.results[0],rows=[];
  if(best){
    const forced=new Map(run.results.slice(1).map(r=>[r.engine.rootMove,r]));
    for(const v of verified){
      const reusedBest=v.move===best.bestMove,analysis=reusedBest?best:forced.get(v.move);
      if(analysis)rows.push({...v,reusedBest,analysis,comparison:compare(best,analysis)});
    }
  }
  return {fen:position.board.fen(),best,candidates:rows,complete:!!best&&!run.error&&rows.length===verified.length,
    resources:{...receipt(run.results,performance.now()-start),processes:1,isolation:'one request; ucinewgame/isready between searches'},
    stopError:run.error??null};
}
