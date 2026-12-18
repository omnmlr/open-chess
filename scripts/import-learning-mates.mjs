// Import a bounded, already-decoded Lichess CC0 CSV prefix. This script
// performs no network I/O. Use the documented HTTP Range command; the
// incomplete compressed stream may end at a truncated row.
import {readFileSync,statSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkedBoard,pushUci} from '../src/rules.mjs';
import {exactMate} from '../src/puzzles.mjs';

const [csvPath,compressedPath,outputPath='data/learning/lichess-mates-v1.json']=process.argv.slice(2);
const MAX_CSV=4*1024*1024,MAX_PREFIX=256*1024;
if(!csvPath||!compressedPath||statSync(csvPath).size>MAX_CSV||statSync(compressedPath).size!==MAX_PREFIX)
  throw Error('Usage: node scripts/import-learning-mates.mjs <decoded-CSV-prefix <=4MiB> <256KiB compressed prefix> [output]');
const csv=readFileSync(csvPath,'utf8');
const compressed=readFileSync(compressedPath);
const digest=x=>createHash('sha256').update(x).digest('hex');
const rows=csv.split('\n');
const header='PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags,DailyDate';
if(rows.shift()?.trim()!==header)throw Error('Unexpected source CSV header.');
if(!csv.endsWith('\n'))rows.pop(); // an incomplete final row is not evidence

const picked=[],counts=new Map(),games=new Set(),positions=new Set();
let validRows=0,proofsAttempted=0;
for(const row of rows){
  if(row.length>1600||!row)continue;
  // The source prefix has delimiter-free fields. Ignore any unexpected
  // quoted/embedded-delimiter row instead of guessing its interpretation.
  const fields=row.trimEnd().split(',');
  if(fields.length!==11)continue;
  const [id,fen,moveText,ratingText,,popularityText,,themeText,gameUrl]=fields;
  if(!/^[0-9A-Za-z]{5}$/.test(id)||!/^\d+$/.test(ratingText)||! /^-?\d+$/.test(popularityText))continue;
  const rating=Number(ratingText),popularity=Number(popularityText),themes=themeText.split(' ');
  if(!Number.isSafeInteger(rating)||rating<0||rating>4000||popularity< -100||popularity>100)continue;
  validRows++;
  const depth=themes.includes('mateIn1')?1:themes.includes('mateIn2')?2:0;
  if(!depth||popularity<65||id==='00sHx')continue;
  const originalGameId=/^https:\/\/lichess\.org\/(?:game\/)?([A-Za-z0-9]{8})(?:\/black)?#\d+$/.exec(gameUrl)?.[1];
  if(!originalGameId||games.has(originalGameId))continue;
  const moves=moveText.split(' ');
  if(moves.length!==2*depth||!moves.every(m=>/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)))continue;
  let board;
  try{
    board=checkedBoard(fen);pushUci(board,moves[0]);
  }catch{continue}
  const displayFen=board.fen(),color=board.turn(),phase=themes.includes('endgame')?'endgame':'opening-middlegame';
  const tier=rating<(depth===1?950:1300)?'lower':'upper';
  const key=[depth,color,phase,tier].join(':');
  if((counts.get(key)??0)>=(depth===1?2:1)||positions.has(displayFen.split(' ').slice(0,4).join(' ')))continue;
  const root=board.fen(),initialBoard=checkedBoard(root);
  let proof;
  try{
    for(const uci of moves.slice(1))pushUci(board,uci);
    if(!board.isCheckmate())continue;
    proofsAttempted++;
    proof=exactMate({fen:root,maxMoves:depth,budget:50_000});
  }catch{continue}
  if(proof.status!=='proven'||proof.solutions.some(x=>x.mateIn!==depth)||
    !proof.solutions.some(x=>x.uci===moves[1])||
    proof.solutions.length===initialBoard.moves().length)continue;
  picked.push({puzzleId:id,initialFen:fen,sourceMoves:moves,displayFen:root,depth,rating,
    sourceGameId:originalGameId,phase,sourcePopularity:popularity,
    solutions:proof.solutions.map(x=>x.uci).sort(),visited:proof.visited});
  counts.set(key,(counts.get(key)??0)+1);
  games.add(originalGameId);positions.add(displayFen.split(' ').slice(0,4).join(' '));
}
if(picked.length!==24||counts.size!==16)throw Error('The bounded prefix did not supply all 24 proof-verified stratified exercise slots.');
const result={
  source:'https://database.lichess.org/lichess_db_puzzle.csv.zst',
  license:'CC0-1.0',sourceRange:'bytes=0-262143',sourcePrefixSha256:digest(compressed),
  sourceDecodedSha256:digest(Buffer.from(csv)),validSourceRows:validRows,proofsAttempted,
  selection:'Deterministic first suitable sample in source order; 16 mate-in-one and eight mate-in-two, stratified by color, endgame vs other phase, and source rating threshold. A convenience sample, not representative.',
  rows:picked
};
writeFileSync(outputPath,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({outputPath,exercises:picked.length,validRows,proofsAttempted,slots:counts.size}));
