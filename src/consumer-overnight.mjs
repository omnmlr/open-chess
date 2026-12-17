/** Consumer capability composition. Stable server remains unchanged unless the
 * operator explicitly enables this candidate; account routes remain separate. */
import {z} from 'zod';
import {createConsumerLearning,LEARNING_MODES,LEARNING_ACTIONS,LEARNING_FOCI,LEARNING_TOKEN_LIMIT} from './consumer-learning.mjs';
import {buildCareerReport} from './career.mjs';
import {normalizeCareerPgns,normalizeCareerEntries} from './career-history.mjs';
import {analyzeCareerGames} from './career-engine.mjs';
import {analyzeDeepPosition,reviewCompletedGamePage} from './consumer-advanced-analysis.mjs';
import {playAdaptiveTrainingTurn} from './consumer-adaptive-play.mjs';
import {prepareOpeningFromGames} from './consumer-opening-preparation.mjs';
import {probeThreePieceEndgame} from './local-three-piece-tablebase.mjs';
import {listTeachingGames,getTeachingGame,TEACHING_GAME_THEMES,TEACHING_GAME_DIFFICULTIES} from './teaching-games.mjs';

const BOARD='ui://openchess/game-review-v1.html',INSIGHTS='ui://openchess/insights-v1.html';
const move=z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const fen=z.string().min(1).max(160);
const permitted=z.literal(true).describe('Confirm this is a completed game or offline study where assistance is permitted.');
const timeClass=z.enum(['ultraBullet','bullet','blitz','rapid','classical','correspondence','daily','unclassified']);
const epoch=z.number().int().min(0).max(Date.UTC(9999,11,31));
const session=z.string().min(1).max(LEARNING_TOKEN_LIMIT).describe('Opaque continuation returned by the previous learning tool; preserve exactly, never reconstruct or ask the user to type it.');
const schema=(object)=>z.strictObject(object);

function pgnReport({pgn,player,from,through,timeClasses}){
  const parsed=normalizeCareerPgns(pgn);
  const report=buildCareerReport({games:parsed.games,player,from,through,timeClasses});
  return {...report,importCoverage:{scope:'caller-supplied completed PGN sample; not verified provider account',received:parsed.games.length,rejected:parsed.rejected.length}};
}
function careerText(r){
  const o=r.overall??{};
  const lines=[`${r.coverage?.eligibleGames??0} eligible completed games; ${o.wins??0} wins, ${o.draws??0} draws, ${o.losses??0} losses.`];
  for(const p of r.pools??[])lines.push(`${p.source} ${p.timeClass}: ${p.games} games, ${p.scorePercentage??'unavailable'}% score; ${p.clock?.moves??0} observed clock intervals, ${p.clock?.flaggedLosses??0} explicit time-forfeit losses.`);
  for(const pair of r.rapidVsBlitz??[]){
    lines.push('Rapid versus blitz ('+pair.source+'):');
    for(const observation of (pair.observations??[]).slice(0,6))lines.push(typeof observation==='string'?observation:JSON.stringify(observation));
  }
  for(const plan of (r.trainingPlan??[]).slice(0,5))lines.push(`Practice: ${plan.title}. ${plan.reason} ${plan.practice}`);
  if(r.learningEvidence&&!r.learningEvidence.withheld)lines.push(`Separate learning record: ${r.learningEvidence.assessmentFirstCorrect}/${r.learningEvidence.assessmentFirstAttempts} independent assessment attempts correct; not linked to a verified player identity or a rating.`);
  lines.push(...(r.limitations??[]).slice(0,5));
  return lines.join('\n');
}
const engineRuntime=(ctx,nodes=8_000)=>({enginePath:ctx.enginePath,nodes:Math.max(1000,Math.min(nodes,ctx.reviewNodes??nodes)),timeoutMs:9_000,signal:ctx.signal});
const learningText=r=>[r.summary,r.goal,r.feedback?.text,r.session?'For the assistant only: preserve this opaque learning continuation exactly for the next tool call; do not display it to the learner.\n'+r.session:null].filter(x=>typeof x==='string').join('\n')||r.title;
export function createOvernightConsumerExtension({learningSecret,publicHistoryJobs,publicHistoryEngine=false}={}){
  const learning=createConsumerLearning({secret:learningSecret});
  if(publicHistoryJobs!==undefined&&!['start','status','cancel'].every(k=>typeof publicHistoryJobs?.[k]==='function'))throw new TypeError('Invalid configured public history job transport.');
  return {register({registerResource,registerTool}){
    registerResource({name:'OpenChess player insights',uri:INSIGHTS,title:'Career insights, skill evidence and retrospective',asset:'insights.html'});
    registerTool({name:'start_learning',title:'Start guided chess learning',description:'Teach a new player from scratch, begin a diagnostic to skip demonstrated topics, or practice a specific skill. Invite the user to try each move before giving any answer.',
      inputSchema:schema({mode:z.enum(LEARNING_MODES).optional(),minutes:z.number().int().min(1).max(120).optional(),focus:z.enum(LEARNING_FOCI).optional(),
        session:session.optional(),exerciseId:z.string().min(1).max(160).optional(),timedSeconds:z.number().int().min(10).max(300).optional()}),
      resourceUri:BOARD,idempotent:false,textLimit:24_000,run:args=>learning.start(args),textResult:learningText});
    registerTool({name:'advance_learning',title:'Continue a lesson or verify an attempted move',description:'Advance only after the learner supplies a move or answer, requests a hint, skips, or asks to continue. Do not reveal diagnostic solutions or count assisted answers as independent.',
      inputSchema:schema({session,action:z.enum(LEARNING_ACTIONS),move:move.optional(),answer:z.string().max(160).optional()}),
      resourceUri:BOARD,widget:true,idempotent:false,textLimit:24_000,run:args=>learning.act(args),textResult:learningText});
    registerTool({name:'plan_chess_training',title:'Plan a personalized chess practice session',description:'Select an appropriate practice plan for the available minutes and demonstrated learning evidence. Use the prior continuation if present; missing evidence is not mastery.',
      inputSchema:schema({session:session.optional(),minutes:z.number().int().min(1).max(120).optional(),focus:z.enum(LEARNING_FOCI).optional(),days:z.union([z.literal(1),z.literal(7)]).optional()}),
      resourceUri:INSIGHTS,run:args=>learning.plan(args),textResult:r=>[r.summary,...(r.activities??[]).map(x=>`${x.title}: ${x.plannedMinutes} min. ${x.reason}`),...(r.week??[]).map(d=>`${d.date}: ${d.plannedMinutes} minutes planned; ${d.unfilledMinutes??0} minutes unfilled.`),r.limitations].filter(Boolean).join('\n')});
    if(typeof learning.library==='function')registerTool({name:'search_learning_library',title:'Find chess exercises by topic',description:'Search the verified learning library; return goals and evidence metadata, not the answer key.',
      inputSchema:schema({focus:z.enum(LEARNING_FOCI).optional(),difficulty:z.string().max(32).optional(),query:z.string().max(80).optional(),limit:z.number().int().min(1).max(30).optional(),offset:z.number().int().min(0).max(500).optional()}),
      run:args=>learning.library(args),textResult:r=>JSON.stringify(r).slice(0,6500)});
    if(typeof learning.getEvidence==='function')registerTool({name:'get_learning_evidence',title:'Review observed learning progress',description:'Show actual independent, guided, hinted and delayed-recall evidence from a valid anonymous learning continuation. Do not treat this record as a calibrated rating or authenticated identity.',
      inputSchema:schema({session}),resourceUri:INSIGHTS,run:args=>({kind:'learning-evidence',...learning.getEvidence(args)}),
      textResult:r=>r.withheld?r.limitation:[`Independent first attempts: ${r.independentFirstCorrect}/${r.independentFirstAttempts}. Diagnostic/assessment: ${r.assessmentFirstCorrect}/${r.assessmentFirstAttempts}. Guided completions: ${r.guidedCompletions}.`,r.limitation].filter(Boolean).join('\n')});
    registerTool({name:'analyze_chess_history',title:'Analyze your completed games and compare rapid with blitz',description:'Build a player insights and Chess Wrapped report from explicitly supplied completed game PGNs. Compare clock patterns, results, openings, ratings within pools and training priorities. Player name only selects game rows, not an identity or account.',
      inputSchema:schema({pgn:z.string().min(1).max(24_000),player:z.string().min(1).max(160),from:epoch.optional(),through:epoch.optional(),timeClasses:z.array(timeClass).min(1).max(8).optional(),learningSession:session.optional(),permitted}),
      resourceUri:INSIGHTS,run:args=>{
        const report=pgnReport(args);
        if(args.learningSession&&typeof learning.getEvidence==='function')report.learningEvidence={provenance:'User-provided anonymous learning continuation; not proof of player identity; not combined into game-derived metrics.',...learning.getEvidence({session:args.learningSession})};
        return report;
      },textResult:careerText});
    registerTool({name:'analyze_history_with_stockfish',title:'Investigate game mistakes, time pressure and lost advantages with Stockfish',description:'Run bounded actual Stockfish comparisons on a small, evenly sampled set of the supplied completed games. Report which player moves were measured, their evaluation limitations, and suggested training; never claim every game or move was analyzed.',
      inputSchema:schema({pgn:z.string().min(1).max(24_000),player:z.string().min(1).max(160),permitted}),
      resourceUri:INSIGHTS,cost:'engine',run:async({pgn,player},ctx)=>{
        const parsed=normalizeCareerPgns(pgn);
        const receipt=await analyzeCareerGames({games:parsed.games,player,nodes:4000,maxGames:4,maxMoves:12,perGameMoves:3,enginePath:ctx.enginePath,timeoutMs:9500,signal:ctx.signal});
        const report=buildCareerReport({games:parsed.games,player,engineEvidence:receipt});
        return {...report,importCoverage:{scope:'caller-supplied completed PGN sample; not verified provider account',received:parsed.games.length,rejected:parsed.rejected.length}};
      },textResult:careerText});
    if(publicHistoryJobs){registerTool({name:'analyze_public_chess_history',title:'Retrieve and analyze selected public chess games',description:'Only after the user chooses an explicit public Lichess or Chess.com username, fetch a bounded sample of completed standard games. Use latestLimit for the latest overall history (up to 100), or the perPoolLimit and timeClasses filters for balanced rapid/blitz comparison (up to 100 total). No private accounts, passwords, arbitrary URLs or live games.'+(publicHistoryEngine?' Use engineSample:true when the user wants engine evidence. For engine snapshots request at most 40 games total; use a larger statistics-only job separately if needed. After the job completes call analyze_public_history_positions with the exact token; never claim every move was reviewed.':''),
      inputSchema:schema({platform:z.enum(['lichess','chess.com']),username:z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),latestLimit:z.number().int().min(1).max(100).optional(),perPoolLimit:z.number().int().min(1).max(100).optional(),
        timeClasses:z.array(timeClass.exclude(['unclassified'])).min(1).max(2).optional(),since:epoch.optional(),through:epoch.optional(),...(publicHistoryEngine?{engineSample:z.literal(true).optional()}:{}),permitted}),
      cost:'network',idempotent:false,readOnly:false,run:publicHistoryJobs.start,textResult:r=>r.summary+'\nFor the assistant: keep this private continuation token exactly, do not display it to the player: '+r.jobToken});
      const jobSchema=schema({jobToken:z.string().regex(/^[A-Za-z0-9_-]{43}$/)});
      registerTool({name:'get_public_chess_history',title:'Check completed-game analysis progress or results',description:'Poll the exact opaque token returned by analyze_public_chess_history after its suggested interval. No result is complete until returned by this tool.',
        inputSchema:jobSchema,resourceUri:INSIGHTS,cost:'poll',run:publicHistoryJobs.status,textResult:r=>r.kind==='career-insights'?careerText(r)+(r.engineSampleAvailable?'\nA private engine sample is available. If requested, call analyze_public_history_positions with the existing job token.':''):r.summary});
      if(publicHistoryEngine&&typeof publicHistoryJobs.evidence==='function'){
        async function publicEngineInputs(jobToken,ctx){
          const saved=await publicHistoryJobs.evidence({jobToken},ctx);
          if(saved?.kind!=='public-career-input'||!Array.isArray(saved.entries)||typeof saved.selection?.player!=='string')throw new TypeError('Missing private public game snapshot');
          const {games}=normalizeCareerEntries(saved.entries);
          const selection={...saved.selection,games};
          const receipt=await analyzeCareerGames({...selection,nodes:4000,maxGames:4,maxMoves:12,perGameMoves:3,enginePath:ctx.enginePath,timeoutMs:9500,signal:ctx.signal});
          return {selection,receipt,saved};
        }
        registerTool({name:'analyze_public_history_positions',title:'Measure public career positions with Stockfish',description:'Use the exact completed public history job token that was started with engineSample:true. Compare the player’s recorded moves against Stockfish without returning raw games, or save private data. Bounded sample, not full coverage.',
          inputSchema:jobSchema,resourceUri:INSIGHTS,cost:'engine',run:async({jobToken},ctx)=>{
            const {selection,receipt,saved}=await publicEngineInputs(jobToken,ctx);
            return {...buildCareerReport({...selection,engineEvidence:receipt}),importCoverage:saved.importCoverage,importRejections:saved.importRejections};
          },textResult:careerText});
        registerTool({name:'start_public_personal_practice',title:'Practice a verified mistake from the completed public career job',description:'Start a familiar answer-hidden exercise from an exactly proven missed immediate mate, using the exact job token started with engineSample:true. No new data request or user account is needed.',
          inputSchema:schema({jobToken:z.string().regex(/^[A-Za-z0-9_-]{43}$/),session:session.optional(),minutes:z.number().int().min(2).max(120).optional(),limit:z.number().int().min(1).max(6).optional(),timedSeconds:z.number().int().min(10).max(300).optional()}),
          resourceUri:BOARD,cost:'engine',idempotent:false,textLimit:24_000,run:async({jobToken,...opts},ctx)=>{
            const {selection,receipt}=await publicEngineInputs(jobToken,ctx);
            try{return learning.startPersonal({games:selection.games,player:selection.player,engineEvidence:receipt,...opts});}
            catch(err){if(err?.code!=='NO_PERSONAL_DRILL')throw err;return {kind:'personal-practice-unavailable',summary:err.message,coverage:{measuredMoves:receipt.measuredMoves}};}
          },textResult:learningText});
      }
      registerTool({name:'cancel_public_chess_history',title:'Cancel a pending public game import',description:'Cancel this specific temporary public-data job when the user asks to stop. It does not delete any chess account or external record.',
        inputSchema:jobSchema,readOnly:false,idempotent:true,run:publicHistoryJobs.cancel,textResult:r=>r.summary});
    }
    registerTool({name:'start_personal_practice',title:'Practice a verified mistake from your completed games',description:'Find exactly gradable missed immediate checkmates in a bounded Stockfish sample of the explicitly supplied completed games and start an answer-hidden familiar-position exercise. Preserve the returned learning continuation. No arbitrary solution keys or proof of broad tactical ability.',
      inputSchema:schema({pgn:z.string().min(1).max(24_000),player:z.string().min(1).max(160),session:session.optional(),minutes:z.number().int().min(2).max(120).optional(),limit:z.number().int().min(1).max(6).optional(),timedSeconds:z.number().int().min(10).max(300).optional(),permitted}),
      resourceUri:BOARD,cost:'engine',idempotent:false,textLimit:24_000,run:async({pgn,player,permitted,...opts},ctx)=>{
        const parsed=normalizeCareerPgns(pgn);
        const receipt=await analyzeCareerGames({games:parsed.games,player,nodes:4000,maxGames:4,maxMoves:12,perGameMoves:3,enginePath:ctx.enginePath,timeoutMs:9500,signal:ctx.signal});
        try{return learning.startPersonal({games:parsed.games,player,engineEvidence:receipt,...opts});}
        catch(err){if(err?.code!=='NO_PERSONAL_DRILL')throw err;return {kind:'personal-practice-unavailable',summary:err.message,coverage:{measuredMoves:receipt.measuredMoves,selectedGames:receipt.selectedGames??null,rejected:parsed.rejected.length}};}
      },textResult:learningText});
    registerTool({name:'review_completed_game_page',title:'Review every move of a completed chess game in pages',description:'Compare the played move against actual Stockfish from the same root, including bounded estimates and concrete critical moments. Start at ply 1 and continue at nextPly until complete; never claim an unreviewed page.',
      inputSchema:schema({pgn:z.string().min(1).max(24_000),fromPly:z.number().int().min(1).max(1000).optional(),pageSize:z.number().int().min(1).max(8).optional(),permitted}),
      resourceUri:BOARD,cost:'engine',run:(args,ctx)=>reviewCompletedGamePage(args,engineRuntime(ctx)),textResult:r=>[r.summary,...(r.criticalMoments??[]).slice(0,8).map(x=>`Ply ${x.ply} ${x.san}: ${x.kind}; alternative ${x.bestSan??'not established'}.`)].join('\n')});
    registerTool({name:'analyze_deep_position',title:'Compare several legal Stockfish variations',description:'Inspect a permitted offline position with MultiPV and explain concrete board features, candidate lines, exact rule events and uncertainty. This is bounded engine evidence, not a guaranteed deep search.',
      inputSchema:schema({fen:fen.optional(),moves:z.array(move).max(512).optional(),multiPv:z.number().int().min(1).max(5).optional(),permitted}),
      resourceUri:BOARD,cost:'engine',run:(args,ctx)=>analyzeDeepPosition(args,engineRuntime(ctx,16_000)),textResult:r=>[r.summary,...(r.alternatives??[]).map(x=>`#${x.rank}: ${x.sanLine?.join(' ')??'unavailable'}`)].join('\n')});
    registerTool({name:'prepare_opening_from_games',title:'Prepare an opening from completed game continuations',description:'Find the actual recorded continuations and historical results at an exact opening position, including transposed move orders, optionally filter by the selected player/color. Frequencies are descriptive, not engine recommendations. Supply only permitted completed games.',
      inputSchema:schema({pgn:z.string().min(1).max(24_000),fen:fen.optional(),moves:z.array(move).max(64).optional(),player:z.string().min(1).max(128).optional(),playerColor:z.enum(['white','black','both']).optional(),onTurn:z.enum(['any','player','opponent']).optional(),maxOpeningPlies:z.number().int().min(1).max(64).optional(),limit:z.number().int().min(1).max(12).optional(),permitted}),
      run:prepareOpeningFromGames,textResult:r=>[r.summary,...r.observedContinuations.map(x=>JSON.stringify(x)),r.limitations].filter(Boolean).join('\n')});
    registerTool({name:'probe_three_piece_endgame',title:'Solve a supported three-piece endgame offline',description:'Exact local Syzygy reference for K+P, K+R or K+Q versus king. Explain zero-clock WDL and rounded distance to zeroing, not mate; nonzero clock and repetition limits are explicit. No external lookup.',
      inputSchema:schema({fen,moves:z.array(move).max(512).optional(),permitted}),run:probeThreePieceEndgame,textResult:r=>r.summary});
    registerTool({name:'list_teaching_games',title:'Find a classic game to study',description:'Find complete sourced historical games by teaching theme or player. Use show_teaching_game for the actual replay and lesson.',inputSchema:schema({query:z.string().max(80).optional(),theme:z.enum(TEACHING_GAME_THEMES).optional(),difficulty:z.enum(TEACHING_GAME_DIFFICULTIES).optional(),limit:z.number().int().min(1).max(5).optional()}),run:listTeachingGames,textResult:r=>JSON.stringify(r)});
    registerTool({name:'show_teaching_game',title:'Replay a classic teaching game',description:'Show a verified historical game with legal replay and source-backed reflection prompts.',inputSchema:schema({id:z.string().min(1).max(96)}),resourceUri:BOARD,run:getTeachingGame,textResult:r=>r.summary});
    registerTool({name:'play_adaptive_training_turn',title:'Play a custom chess training game against Stockfish',description:'Continue an offline game from a normal or chosen legal position, as either color, at gentle, balanced or strong difficulty. Difficulty is an engine policy, not a human Elo rating. Preserve exact returned move history.',
      inputSchema:schema({startFen:fen.optional(),moves:z.array(move).max(120).optional(),humanColor:z.enum(['white','black']).optional(),move:move.optional(),difficulty:z.enum(['gentle','balanced','strong']).optional(),permitted}),
      resourceUri:BOARD,widget:true,cost:'engine',idempotent:false,run:(args,ctx)=>playAdaptiveTrainingTurn(args,{...engineRuntime(ctx),timeoutMs:6000}),textResult:r=>r.summary});
  }};
}
