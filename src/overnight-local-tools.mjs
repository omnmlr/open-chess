/** Local stdio/CLI surface for the overnight capabilities. Uses the existing
 * locally owned archive; no new hosted identity or backend is required. */
import {z} from 'zod';
import {PublicMcpError} from './mcp.mjs';
import {filteredGames,importHistory} from './store.mjs';
import {buildCareerReport} from './career.mjs';
import {normalizeCareerPgns,fetchCareerHistory} from './career-history.mjs';
import {analyzeCareerGames} from './career-engine.mjs';
import {ConsumerLearningError,DIAGNOSTIC_LEVELS,createConsumerLearning,LEARNING_ACTIONS,LEARNING_FOCI,LEARNING_MODES,LEARNING_TOKEN_LIMIT} from './consumer-learning.mjs';
import {analyzeDeepPosition,reviewCompletedGamePage} from './consumer-advanced-analysis.mjs';
import {playAdaptiveTrainingTurn} from './consumer-adaptive-play.mjs';
import {playEndgameTrainingTurn,ENDGAME_TRAINING_PRESETS} from './consumer-endgame-training.mjs';
import {prepareOpeningFromGames} from './consumer-opening-preparation.mjs';
import {probeThreePieceEndgame} from './local-three-piece-tablebase.mjs';
import {listTeachingGames,getTeachingGame,TEACHING_GAME_THEMES,TEACHING_GAME_DIFFICULTIES} from './teaching-games.mjs';
import {localCareerTools} from './local-career-tools.mjs';
import {coachingPurpose,playBudget} from './career-tool-contract.mjs';
import {currentQuickHistoryArgs,planChessTraining} from './current-coaching-scope.mjs';

const name=z.string().min(1).max(160);
const permitted=z.literal(true);
const epoch=z.number().int().min(0).max(Date.UTC(9999,11,31));
const timeClass=z.enum(['ultraBullet','bullet','blitz','rapid','classical','correspondence','daily','unclassified']);
const scope={player:name,from:epoch.optional(),through:epoch.optional(),timeClasses:z.array(timeClass).min(1).max(8).optional(),permitted};
const engineScope={engineSample:z.literal(true).optional(),maxGames:z.number().int().min(1).max(12).optional(),maxMoves:z.number().int().min(1).max(120).optional(),nodes:z.number().int().min(1000).max(50_000).optional()};
const session=z.string().min(1).max(LEARNING_TOKEN_LIMIT);
const fen=z.string().min(1).max(160),move=z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const readonly={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const externalRead={...readonly,openWorldHint:true};
const localWrite={...readonly,readOnlyHint:false,idempotentHint:false};
function options(x){return {player:x.player,from:x.from,through:x.through,timeClasses:x.timeClasses};}
async function enrich(games,x,signal){
  const evidence=x.engineSample?await analyzeCareerGames({games,...options(x),maxGames:x.maxGames??6,maxMoves:x.maxMoves??60,
    perGameMoves:10,nodes:x.nodes??6000,timeoutMs:120_000,signal}):undefined;
  return buildCareerReport({games,...options(x),engineEvidence:evidence});
}
export function overnightLocalTools({op,withDb}){
  // Default process-scoped anonymous learning token; explicit operator secret
  // supports continuation across CLI invocations without claiming identity.
  let learning;
  const enableLocalAdaptiveDiagnostic=process.env.OPENCHESS_LOCAL_ADAPTIVE_DIAGNOSTIC==='1';
  const getLearning=()=>learning??=createConsumerLearning({secret:process.env.OPENCHESS_LEARNING_SECRET,enableLocalAdaptiveDiagnostic});
  const adaptiveDialogueErrors=Object.freeze({
    LEARNING_CLARIFY_ANSWER:'Ask for one move, square, or choice. No attempt was recorded. Retry with the same continuation.',
    LEARNING_RESPONSE_REQUIRED:'Await the learner’s attempt, or use the latest recorded response continuation to advance.',
    LEARNING_DIAGNOSTIC_ACTIVE:'Finish the current diagnostic before carrying its results forward. Skip any remaining questions if needed, or start a separate session.',
    LEARNING_NEXT_REQUIRED:'The response is recorded. Use next with the latest continuation before sending another answer.',
  });
  function runLocalLearning(args,method){
    try{return getLearning()[method](args);}
    catch(error){
      if(enableLocalAdaptiveDiagnostic&&args.session?.startsWith('oclearn2.')&&error instanceof ConsumerLearningError&&
        Object.hasOwn(adaptiveDialogueErrors,error.code))
        throw new PublicMcpError(error.code+': '+adaptiveDialogueErrors[error.code]);
      throw error;
    }
  }
  const tool=(description,parameters,run,annotations=readonly)=>({...op(description,parameters,run),annotations});
  const maia=process.env.OPENCHESS_MAIA_ENABLED==='1'&&process.env.OPENCHESS_MAIA_EXECUTABLE&&process.env.OPENCHESS_MAIA_CHECKPOINT;
  const rating=z.number().int().min(500).max(3000).optional(),temperature=z.union([z.literal(0),z.literal(1)]).optional();
  const optIn=z.literal(true).describe('The user chose the optional configured local Maia-3 model for offline training.');
  const modelRuntime=signal=>({enabled:true,executable:process.env.OPENCHESS_MAIA_EXECUTABLE,checkpointPath:process.env.OPENCHESS_MAIA_CHECKPOINT,signal});
  return {
    ...localCareerTools({op,withDb,getLearning}),
    ...(maia?{
      predict_maia_policy:tool('Estimate likely human moves in a permitted offline position using the locally installed Maia-3 policy. Rating conditions are model inputs, not calibrated ratings.',{fen:fen.optional(),moves:z.array(move).max(512).optional(),selfElo:rating,opponentElo:rating,topK:z.number().int().min(1).max(5).optional(),temperature,permitted,localModelOptIn:optIn},async(x,{signal}={})=>(await import('./maia-policy.mjs')).predictMaiaPolicy(x,modelRuntime(signal))),
      play_maia_training_turn:tool('Play a local offline turn with the explicitly configured Maia-3 human-move policy, as either color from a custom or normal starting board.',{startFen:fen.optional(),moves:z.array(move).max(120).optional(),humanColor:z.enum(['white','black']).optional(),move:move.optional(),modelRating:rating,humanRating:rating,temperature,permitted,localModelOptIn:optIn},async(x,{signal}={})=>(await import('./consumer-maia-training.mjs')).playMaiaTrainingTurn(x,modelRuntime(signal)),{...readonly,idempotentHint:false})
    }:{}),
    career_report:tool('Quick recent sample of the locally owned archive, including clock patterns, ratings, openings, performance and training recommendations. For the entire history use start_local_career_archive, then sync_local_career_archive and analyze_full_chess_history. Optionally measure a bounded Stockfish sample of completed games.',{
      ...scope,...engineScope,source:z.enum(['pgn','lichess','chess.com']).optional(),limit:z.number().int().min(1).max(400).optional()
    },async(x,{signal}={})=>{
      const limit=x.limit??100,filter={player:x.player,source:x.source,complete:true,fromEpoch:x.from,throughEpoch:x.through};
      const indexed=!!x.timeClasses&&['lichess','chess.com'].includes(x.source)&&limit>=x.timeClasses.length;
      const games=withDb(db=>indexed?x.timeClasses.flatMap(timeControl=>filteredGames(db,{...filter,timeControl,limit:Math.floor(limit/x.timeClasses.length)})):filteredGames(db,{...filter,limit}));
      return {...await enrich(games,x,signal),archiveSelection:{maximumGames:limit,recordsRead:games.length,scope:indexed?'requested provider pools filtered before cap':'recent matching archive records capped before local time-class classification',completeArchiveNotClaimed:true}};

    }),
    analyze_chess_history:tool('Analyze supplied completed PGN records locally for career insights, Chess Wrapped, skill evidence and rapid/blitz differences. Optional real Stockfish sample; no inference without evidence.',{
      ...scope,...engineScope,pgn:z.string().min(1).max(2*1024*1024)
    },async(x,{signal}={})=>{
      const parsed=normalizeCareerPgns(x.pgn);
      return {...await enrich(parsed.games,x,signal),importCoverage:{received:parsed.games.length,rejected:parsed.rejected.length,scope:'supplied PGN'}};
    }),
    analyze_public_chess_history:tool('Retrieve a quick recent PUBLIC Lichess or Chess.com game sample. For the complete available career use start_full_chess_history instead. Use latestLimit for newest qualifying games in a bounded sample or perPoolLimit as per-class caps. Lichess locally filters one raw creation-date-ordered prefix; rare classes can underfill. Does not authenticate a profile or save data unless saveLocal is expressly requested.',{
      platform:z.enum(['lichess','chess.com']),username:z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),latestLimit:z.number().int().min(1).max(100).optional(),perPoolLimit:z.number().int().min(1).max(100).optional(),
      timeClasses:z.array(timeClass.exclude(['unclassified'])).min(1).max(2).optional(),since:epoch.optional(),through:epoch.optional(),purpose:coachingPurpose,saveLocal:z.literal(true).optional(),permitted,...engineScope
    },async(input,{signal}={})=>{
      const x=currentQuickHistoryArgs(input);
      const parsed=await fetchCareerHistory({...x,signal});
      const result=await enrich(parsed.games,{...x,player:x.username,from:x.since,through:x.through},signal);
      const saved=x.saveLocal?withDb(db=>importHistory(db,parsed.entries)):undefined;
      return {...result,importCoverage:parsed.coverage,importRejections:parsed.rejected.length,...(saved?{savedLocal:saved}:{})};
    },{...externalRead,readOnlyHint:false,idempotentHint:false}),
    start_learning:tool('Start guided learning, a diagnostic or verified practice. For an established player use diagnosticLevel:intermediate or advanced based on their stated level; omit for introductory onboarding.'+(enableLocalAdaptiveDiagnostic?' When requested, adaptiveDiagnostic:true with a diagnostic level opts into experimental local routing.':''),{
      mode:z.enum(LEARNING_MODES).optional(),minutes:z.number().int().min(1).max(120).optional(),focus:z.enum(LEARNING_FOCI).optional(),
      session:session.optional(),exerciseId:z.string().max(160).optional(),timedSeconds:z.number().int().min(10).max(300).optional(),diagnosticLevel:z.enum(DIAGNOSTIC_LEVELS).optional(),...(enableLocalAdaptiveDiagnostic?{adaptiveDiagnostic:z.literal(true).optional()}:{})
    },x=>runLocalLearning(x,'start'),{...readonly,idempotentHint:false}),
    advance_learning:tool('Continue the exact anonymous learning continuation using the learner’s requested action or actual move; distinguish hints from independent assessments.',{
      session,action:z.enum(LEARNING_ACTIONS),move:move.optional(),answer:z.string().max(160).optional()
    },x=>runLocalLearning(x,'act'),{...readonly,idempotentHint:false}),
    plan_chess_training:tool('Select practice from learning evidence or use playAndReview:true for a general plan. Use playMinutes only for an explicit play-time budget.',{
      session:session.optional(),minutes:z.number().int().min(1).max(120).optional(),focus:z.enum(LEARNING_FOCI).optional(),days:z.union([z.literal(1),z.literal(7)]).optional(),...playBudget
    },x=>planChessTraining(getLearning(),x)),
    get_learning_evidence:tool('Inspect observed independent and assisted learning evidence from a valid continuation; not an account or personal Elo rating.',{session},x=>getLearning().getEvidence(x)),
    search_learning_library:tool('Find a verified chess learning exercise by focus/difficulty/topic, without exposing an answer key.',{
      focus:z.enum(LEARNING_FOCI).optional(),difficulty:z.enum(['beginner','intermediate','advanced']).optional(),query:z.string().max(80).optional(),
      limit:z.number().int().min(1).max(30).optional(),offset:z.number().int().min(0).max(500).optional()
    },x=>getLearning().library(x)),
    start_personal_practice:tool('Practice exactly proven missed immediate checkmates, failures to defend against mate in one or qualifying missed checking knight forks or checking king skewers from your completed games. The returned exercise is familiar practice, not a fresh independent assessment.',{
      pgn:z.string().min(1).max(2*1024*1024),player:name,session:session.optional(),minutes:z.number().int().min(2).max(120).optional(),limit:z.number().int().min(1).max(6).optional(),timedSeconds:z.number().int().min(10).max(300).optional(),permitted,...engineScope
    },async({pgn,player,permitted,engineSample,maxGames,maxMoves,nodes,...opts},{signal}={})=>{
      const {games}=normalizeCareerPgns(pgn);
      const receipt=await analyzeCareerGames({games,player,maxGames:maxGames??6,maxMoves:maxMoves??60,nodes:nodes??6000,timeoutMs:120_000,signal});
      try{return getLearning().startPersonal({games,player,engineEvidence:receipt,...opts});}
      catch(err){if(err?.code!=='NO_PERSONAL_DRILL')throw err;return {kind:'personal-practice-unavailable',summary:err.message,coverage:{measuredMoves:receipt.measuredMoves}};}
    },{...readonly,idempotentHint:false}),
    review_completed_game_page:tool('Analyze consecutive moves of a supplied completed game using same-root actual Stockfish search; page until nextPly is null.',{
      pgn:z.string().min(1).max(64*1024),fromPly:z.number().int().min(1).max(1000).optional(),pageSize:z.number().int().min(1).max(8).optional(),
      nodes:z.number().int().min(1000).max(50_000).optional(),permitted
    },(x,{signal}={})=>reviewCompletedGamePage(x,{nodes:x.nodes??8000,timeoutMs:30_000,signal})),
    analyze_deep_position:tool('Compare multiple legal Stockfish lines and evidence in a permitted offline position.',{
      fen:fen.optional(),moves:z.array(move).max(512).optional(),multiPv:z.number().int().min(1).max(5).optional(),nodes:z.number().int().min(1000).max(50_000).optional(),permitted
    },(x,{signal}={})=>analyzeDeepPosition(x,{nodes:x.nodes??16_000,timeoutMs:30_000,signal})),
    prepare_opening_from_games:tool('Compare observed legal continuations from an exact opening position, including transpositions, in supplied permitted completed games.',{
      pgn:z.string().min(1).max(64*1024),fen:fen.optional(),moves:z.array(move).max(64).optional(),player:z.string().min(1).max(128).optional(),playerColor:z.enum(['white','black','both']).optional(),onTurn:z.enum(['any','player','opponent']).optional(),maxOpeningPlies:z.number().int().min(1).max(64).optional(),limit:z.number().int().min(1).max(12).optional(),permitted
    },prepareOpeningFromGames),
    probe_three_piece_endgame:tool('Look up exact supported offline K+P/R/Q versus K Syzygy reference; zero-clock WDL, rounded DTZ, legal preserving moves and current-clock limitations.',{fen,moves:z.array(move).max(512).optional(),permitted},probeThreePieceEndgame),
    list_teaching_games:tool('Find sourced classic chess teaching games by player, theme or difficulty.',{query:z.string().max(80).optional(),theme:z.enum(TEACHING_GAME_THEMES).optional(),difficulty:z.enum(TEACHING_GAME_DIFFICULTIES).optional(),limit:z.number().int().min(1).max(5).optional()},listTeachingGames),
    show_teaching_game:tool('Replay the verified moves and lessons of a sourced classic game.',{id:z.string().min(1).max(96)},getTeachingGame),
    play_endgame_training_turn:tool('Practice an offline king-and-pawn, king-and-rook or king-and-queen endgame with exact local tablebase feedback and a legal opponent.',{
      preset:z.enum(Object.keys(ENDGAME_TRAINING_PRESETS)).optional(),startFen:fen.optional(),moves:z.array(move).max(120).optional(),humanColor:z.enum(['white','black']).optional(),move:move.optional(),permitted
    },(x,{signal}={})=>playEndgameTrainingTurn(x,{signal}),{...readonly,idempotentHint:false}),
    play_adaptive_training_turn:tool('Continue or start a legal offline custom training game at gentle, balanced or strong engine policy; not a human rating.',{
      startFen:fen.optional(),moves:z.array(move).max(120).optional(),humanColor:z.enum(['white','black']).optional(),move:move.optional(),difficulty:z.enum(['gentle','balanced','strong']).optional(),
      nodes:z.number().int().min(1000).max(50_000).optional(),permitted
    },(x,{signal}={})=>playAdaptiveTrainingTurn(x,{nodes:x.nodes??12_000,timeoutMs:8000,signal}),{...readonly,idempotentHint:false})
  };
}
