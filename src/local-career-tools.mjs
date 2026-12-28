/** Local-first durable career operations. Separate from the anonymous HTTP
 * helper: caller-owned local games never go to a public provider or host. */
import {z} from 'zod';
import {existsSync,mkdirSync,openSync,closeSync,lstatSync} from 'node:fs';
import {dirname} from 'node:path';
import {defaultDb,localCareerPage,localCareerSnapshot} from './store.mjs';
import {archiveStatus,archiveQuery,archiveFilters,careerTimeClass,archiveEngineQuery,archiveInvestigation,archiveOpponentSearch,archiveOpponentGamesQuery,archiveComparison,publicArchiveStart,archiveToken,comparisonFilter,phase,coachingPurpose} from './career-tool-contract.mjs';
import {readCurrentCoachingReport} from './current-coaching-scope.mjs';
import {compareCareerGames,compareCareerReports,buildPlayerSkillProfile} from './player-intelligence.mjs';
import {normalizeCareerPgns} from './career-history.mjs';
import {buildCareerReport} from './career.mjs';
import {normalizeCareerEntries} from './career-history.mjs';
import {analyzeCareerGames} from './career-engine.mjs';
import {makeArchiveEnginePage,attachArchiveEngineObservations} from './archive-engine-progress.mjs';

const name=z.string().trim().min(1).max(160),permitted=z.literal(true);
const readonly={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const localWrite={...readonly,readOnlyHint:false,idempotentHint:false};
const networkWrite={...localWrite,openWorldHint:true};
const erase={...localWrite,destructiveHint:true};
const pgn=z.string().min(1).max(2*1024*1024);
const path=()=>defaultDb()+'.career.sqlite';

function ensurePrivateFile(file){
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  try{closeSync(openSync(file,'wx',0o600));}catch(err){if(err.code!=='EEXIST')throw err;}
  const stat=lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw Error('Local career cache must be a private regular file.');
}
async function openArchive(){
  const file=path();ensurePrivateFile(file);
  const {createCareerArchive}=await import('./career-archive.mjs');
  const maxMiB=Number(process.env.OPENCHESS_CAREER_CACHE_MIB??2048);
  if(!Number.isSafeInteger(maxMiB)||maxMiB<8||maxMiB>65536)throw Error('Invalid local career cache size in MiB.');
  return createCareerArchive({path:file,maxBytes:maxMiB*1024*1024,maxJobs:32});
}

export async function eraseLocalDerivedCareerData(){
  if(!existsSync(path()))return {deleted:0};
  const archive=await openArchive();
  try{return archive.deleteLocalArchives();}finally{await archive.close();}
}

/** Explicit local CLI file choice; never exposed as a remote path tool. */
export async function appendLocalCareerFile(jobToken,filename){
  if(!lstatSync(filename).isFile()||!/\.pgn$/i.test(filename))throw Error('Choose an ordinary local .pgn file.');
  archiveToken.parse(jobToken);
  const a=await openArchive();
  try{
    if(a.status(jobToken).sourceKind!=='pgn')throw Error('Choose a PGN archive continuation.');
    const {appendCareerPgnFile}=await import('./career-archive-pgn.mjs');
    return await appendCareerPgnFile(a,jobToken,filename);
  }finally{await a.close();}
}

export function localCareerTools({op,withDb,getLearning}){
  // A long-lived stdio process owns one writer; CLI invocations recover
  // persisted checkpoints on reopening. No token or path is sent externally.
  let opening;
  const get=()=>opening??=(openArchive().catch(error=>{opening=null;throw error;}));
  const tool=(description,shape,run,annotations=readonly)=>({...op(description,shape,run),annotations});
  async function copyLocalPage(jobToken){
    const a=await get();let state=a.status(jobToken);
    if(state.sourceKind!=='local-store')throw Error('This is not a local-store synchronization.');
    const after=state.localCursor;
    // Recompute the committed source high-water on each batch, so subsequent
    // syncs also see new imports. Existing records are deduplicated by the archive.
    const page=withDb(db=>{
      const upper=localCareerSnapshot(db);
      if(upper<after)throw Error('The source archive was reset. Start a new local analysis.');
      return localCareerPage(db,{player:state.player,complete:true},after,upper,20);
    });
    // A no-op refresh of an already complete local source must not reset a
    // completed engine page checkpoint or trigger repeat analysis.
    if(state.status==='complete'&&page.nextCursor===after)return state;
    if(state.status==='complete')state=a.resumeLocal(jobToken);
    if(page.nextCursor>after)a.appendGames(jobToken,page.records.map(x=>x.game),{expectedCursor:after,nextCursor:page.nextCursor});
    return page.complete?a.finishLocal(jobToken):a.status(jobToken);
  }
  async function profile({learningSession,careerReport}){
    if(!learningSession&&!careerReport)throw Error('Choose learning evidence or completed games.');
    return buildPlayerSkillProfile({careerReport,learningEvidence:learningSession?getLearning().getEvidence({session:learningSession}):undefined});
  }
  async function reportWithMeasured(archive,jobToken,filters){
    return attachArchiveEngineObservations(archive.report(jobToken,filters),archive.engineProgress(jobToken,filters));
  }
  const reportQuery={...archiveQuery,purpose:coachingPurpose};
  async function selectedReport({jobToken,filters,purpose}){
    const archive=await get();
    return readCurrentCoachingReport({purpose,filters,readReport:selected=>reportWithMeasured(archive,jobToken,selected)});
  }
  const localPairScope=archiveFilters.extend({
    source:z.enum(['chess.com','lichess']),timeClasses:z.tuple([careerTimeClass.exclude(['unclassified'])]),
    rated:z.boolean(),from:archiveFilters.shape.from.unwrap(),through:archiveFilters.shape.through.unwrap()
  });
  const session=z.string().min(1).max(24000);
  return {
    ...(process.env.OPENCHESS_EXPERIMENT_LOCAL_TWO_PLAYER==='1'?{
      compare_two_local_player_archives:tool('Experimental local only. Compare two separately authorized completed provider archives in one shared explicit pool and UTC date range (maximum 366 days). Does not fetch, refresh, infer account identity or report head-to-head.',
        // Parse capabilities inside the pair guard so missing, malformed,
        // expired, or invalid inputs have identical public responses.
        {leftArchive:z.unknown().optional(),rightArchive:z.unknown().optional(),scope:localPairScope},async input=>(await get()).compareLocalPair(input)),
    }:{}),
    start_full_chess_history:tool('Start a resumable synchronization of all available completed PUBLIC standard games for an explicitly selected Lichess or Chess.com username. Stores locally; no account authentication or extra inference subscription.',publicArchiveStart,async x=>(await get()).start(x),networkWrite),
    get_full_chess_history_status:tool('Check the durable career archive progress using its exact opaque continuation.',archiveStatus,async({jobToken})=>(await get()).status(jobToken)),
    resume_full_chess_history:tool('Resume the same interrupted public history import, preserving committed pages.',archiveStatus,async({jobToken})=>(await get()).resume(jobToken),networkWrite),
    refresh_full_chess_history:tool('Incrementally synchronize newly available completed public games. full:true explicitly rescans the source.',{...archiveStatus,full:z.boolean().optional()},async({jobToken,full})=>(await get()).refresh(jobToken,{full}),networkWrite),
    cancel_full_chess_history:tool('Pause public history synchronization without discarding its committed games.',archiveStatus,async({jobToken})=>(await get()).cancel(jobToken),localWrite),
    start_local_career_archive:tool('Read the existing local player database (completed games only) into a derived, private career analysis cache. Use the returned continuation with sync_local_career_archive until complete. Nothing leaves the machine.',{player:name,permitted},async({player,permitted})=>{const a=await get();const job=a.startLocal({player,permitted,sourceKind:'local-store'});return copyLocalPage(job.jobToken);},localWrite),
    sync_local_career_archive:tool('Continue the existing private local-store archive copy in a bounded transactional page, or synchronize newly imported games after completion. Repeat until status is complete.',archiveStatus,async({jobToken})=>copyLocalPage(jobToken),localWrite),
    start_pgn_career_archive:tool('Open a private durable local career archive for supplied completed PGN batches, without a total game-count cap.',{player:name,permitted},async({player,permitted})=>(await get()).startLocal({player,permitted,sourceKind:'pgn'}),localWrite),
    append_pgn_career_archive:tool('Append the next bounded legal PGN batch. Duplicate source games are not counted twice. Finish only when all supplied records have been ingested.',{...archiveStatus,pgn,permitted},async({jobToken,pgn})=>(await get()).appendPgn(jobToken,pgn),localWrite),
    finish_pgn_career_archive:tool('Mark the PGN dataset complete after the user has supplied all records. This does not prove full external provider coverage.',archiveStatus,async({jobToken})=>{const a=await get();if(a.status(jobToken).sourceKind!=='pgn')throw Error('Choose a PGN import.');return a.finishLocal(jobToken);},localWrite),
    analyze_full_chess_history:tool('Return committed career statistics and Chess Wrapped filtered by period, opening, color, time control, opponent rating or source. Use purpose:current-coaching for recent evidence and retain coachingScope.requestedFilters for follow-ups.',reportQuery,selectedReport),
    investigate_full_chess_history:tool('Investigate a focused question about all matching archived completed games. Group by time control, month, opening, color or relative opponent strength; compare clock-threshold and measured engine observations or restrict stored mistakes to an exact clockBand, with coverage and actionable practice. Focus style gives a bounded sample of capture, direct check and opening castling choices conditional on legal alternatives; not an identity, personality or skill score. Focus decision-time joins bounded replay with genuine elapsed Fischer-clock intervals, legal choices, check state, previous recorded opening encounters and same-game matched differences; never infer thoughts or objective difficulty. No chart, new provider request, or engine search is started.',archiveInvestigation,async({jobToken,...options})=>(await get()).investigate(jobToken,options)),
    find_full_history_opponents:tool('Find a remembered username or most-played opponents inside the existing completed-game archive. Confirm fuzzy candidates; do not assume identity or start provider retrieval.',archiveOpponentSearch,async({jobToken,...options})=>(await get()).opponents(jobToken,options)),
    get_full_history_opponent_games:tool('Page completed-game metadata and record against an exact archived username, using the selected archive scope and source.',archiveOpponentGamesQuery,async({jobToken,...options})=>(await get()).opponentGames(jobToken,options)),
    get_full_history_engine_progress:tool('Review accumulated real engine position samples and page-scan progress across the selected career archive and optional move phase or clock-band focus.',archiveEngineQuery,async({jobToken,filters,positionFocus})=>(await get()).engineProgress(jobToken,filters,positionFocus)),
    analyze_full_history_positions:tool('Analyze the next bounded career archive page with the configured local Stockfish engine, persist genuine evidence and continue from the saved checkpoint on the next invocation. Optionally focus on a game phase or observed clock band. Not exhaustive move analysis.',archiveEngineQuery,async({jobToken,filters,positionFocus},{signal}={})=>{
      const a=await get(),progress=a.engineProgress(jobToken,filters,positionFocus);if(!progress.ready||progress.finishedPageScan||progress.selectedGames===0)return progress;
      const page=a.page(jobToken,{filters,limit:4,cursor:progress.nextCursor});if(!page.entries.length)return progress;
      if(page.archiveRevision!==progress.archiveRevision||page.archiveSnapshot!==progress.archiveSnapshot||!page.archiveCoverage.complete)throw TypeError('Archive changed; reload the saved checkpoint.');
      const {games}=normalizeCareerEntries(page.entries),receipt=await analyzeCareerGames({games,player:page.player,positionFocus,maxGames:4,maxMoves:12,perGameMoves:3,nodes:4000,timeoutMs:30000,signal});
      signal?.throwIfAborted();
      const engineProgress=a.recordEnginePage(jobToken,{filters,positionFocus,expectedArchiveRevision:progress.archiveRevision,expectedArchiveSnapshot:progress.archiveSnapshot,page:makeArchiveEnginePage({games,player:page.player,receipt,cursor:progress.nextCursor,nextCursor:page.nextCursor})});
      return {...buildCareerReport({games,player:page.player,engineEvidence:receipt}),engineProgress};
    },localWrite),
    compare_full_chess_history:tool('Compare two filtered cohorts from the same durable archive, including whole-game results and selected game-phase clock observations.',archiveComparison,async({jobToken,left,right,leftLabel,rightLabel,phase})=>{
      const a=await get(),leftReport=await reportWithMeasured(a,jobToken,left),rightReport=await reportWithMeasured(a,jobToken,right);
      return {...compareCareerReports({leftReport,rightReport,leftLabel,rightLabel,phase}),archiveCoverage:{left:leftReport.archiveCoverage,right:rightReport.archiveCoverage}};
    }),
    get_full_history_skill_profile:tool('Build a skill profile from committed games and optional graded diagnostic evidence. Use purpose:current-coaching for a recent scope.',{...reportQuery,learningSession:session.optional()},async({learningSession,...query})=>{
      const careerReport=await selectedReport(query);
      return {...await profile({learningSession,careerReport}),archiveCoverage:careerReport.archiveCoverage,
        ...(careerReport.coachingScope?{coachingScope:careerReport.coachingScope}:{}),
        ...(careerReport.overall?.engine?.terminalFlagContext?{terminalFlagContext:careerReport.overall.engine.terminalFlagContext}:{}),
        engineProgress:careerReport.engineProgress};
    }),
    compare_chess_performance:tool('Compare any supported two cohorts of explicitly supplied completed PGNs, with sample sizes and limitations.',{pgn,player:name,left:comparisonFilter,right:comparisonFilter,phase:phase.optional(),permitted},x=>compareCareerGames({...x,games:normalizeCareerPgns(x.pgn).games})),
    get_player_skill_profile:tool('Use genuine service-graded learning evidence or explicitly supplied completed PGNs to review demonstrated skills and target practice. No client-supplied grades or inferred Elo.',{learningSession:session.optional(),pgn:pgn.optional(),player:name.optional(),permitted},x=>{
      if(x.pgn&&!x.player)throw Error('Choose the player in these completed games.');return profile({learningSession:x.learningSession,careerReport:x.pgn?buildCareerReport({games:normalizeCareerPgns(x.pgn).games,player:x.player}):undefined});
    }),
    delete_full_chess_history:tool('Delete this exact local career archive only with the user’s explicit confirmation. Does not delete the source chess account or player database.',{...archiveStatus,confirmDeletion:z.literal(true)},async({jobToken})=>(await get()).delete(jobToken),erase),
  };
}
