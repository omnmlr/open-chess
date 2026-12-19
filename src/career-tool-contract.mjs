/** Shared validated tool inputs: never accept provider URLs, arbitrary source
 * SQL, or private authorization as a chess username. */
import {z} from 'zod';
import {ARCHIVE_DATE_MAX} from './archive-index.mjs';

export const careerTimeClass=z.enum(['ultraBullet','bullet','blitz','rapid','classical','correspondence','daily','unclassified']);
export const coachingPurpose=z.enum(['career','current-coaching']).optional().describe('Use current-coaching for current strengths, weaknesses or training: recent 30-day default with explicit sparse fallback for a completed archive; career retains ordinary aggregate scope. Explicit period filters are never widened.');
export const playBudget={playAndReview:z.literal(true).optional(),playMinutes:z.number().int().min(0).max(120).optional()};
const epoch=z.number().int().min(0).max(Date.UTC(9999,11,31));
const rating=z.number().int().min(1).max(10000);
const difference=z.number().int().min(-10000).max(10000);
export const archiveFilters=z.strictObject({
  from:epoch.optional(),through:epoch.optional(),timeClasses:z.array(careerTimeClass).min(1).max(8).optional(),
  color:z.enum(['white','black']).optional(),opening:z.string().trim().min(1).max(160).optional(),
  rated:z.boolean().nullable().optional(),source:z.enum(['pgn','lichess','chess.com']).optional(),
  opponentRatingMin:rating.optional(),opponentRatingMax:rating.optional(),
  relativeOpponentRatingMin:difference.optional(),relativeOpponentRatingMax:difference.optional(),
  timeForfeitLoss:z.literal(true).optional().describe('Select only completed games explicitly recorded as time-forfeit losses for this player. This is a game-result filter, not proof of clock causality; keep the same filter across archive progress, analysis and investigation.'),
});
export const pgnCareerFilters=archiveFilters.omit({timeForfeitLoss:true});
export const archiveToken=z.string().regex(/^[A-Za-z0-9_-]{43}$/).describe('Opaque continuation returned by an OpenChess archive operation. Keep it exactly; do not display it or ask the user to type it.');
export const publicArchiveStart={platform:z.enum(['lichess','chess.com']),username:z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),permitted:z.literal(true)};
export const archiveQuery={jobToken:archiveToken,filters:archiveFilters.optional()};
export const enginePositionFocus=z.strictObject({phase:z.enum(['opening','middle','endgame']).optional(),
  clockBand:z.enum(['below','at-or-above','unknown']).optional(),clockThresholdSeconds:z.number().int().min(1).max(3600).optional()})
  .refine(x=>!!(x.phase||x.clockBand)&&(!x.clockThresholdSeconds||x.clockBand==='below'||x.clockBand==='at-or-above'),
    'Choose a move phase or observed clock band; a threshold requires below/at-or-above.');
export const archiveEngineQuery={...archiveQuery,positionFocus:enginePositionFocus.optional()};

export const INVESTIGATION_FOCI=Object.freeze(['overview','openings','clock','mistakes','endgame','progress','opponents','style','decision-time']);
export const INVESTIGATION_GROUPS=Object.freeze(['timeClass','month','opening','color','opponentBand']);
export const INVESTIGATION_SORTS=Object.freeze(['volume','low-score','recent']);
/** A focused view over the same real archive, not a fresh import or UI. */
export const archiveInvestigation={...archiveQuery,
  focus:z.enum(INVESTIGATION_FOCI).optional(),groupBy:z.enum(INVESTIGATION_GROUPS).optional(),
  sort:z.enum(INVESTIGATION_SORTS).optional(),minimumGames:z.number().int().min(1).max(1000).optional(),
  clockThresholdSeconds:z.number().int().min(1).max(3600).optional(),
  clockBand:z.enum(['below','at-or-above','unknown']).optional().describe('Restrict previously sampled decision evidence and concrete mistakes to the selected pre-move clock band; whole-game results and clock denominators remain the surrounding cohort. Unknown is not zero seconds.'),
  limit:z.number().int().min(1).max(30).optional(),offset:z.number().int().min(0).max(100000).optional(),
  phase:z.enum(['opening','middle','endgame']).optional()};

export const archiveOpponentSearch={...archiveQuery,query:z.string().trim().min(2).max(160).optional(),
  limit:z.number().int().min(1).max(25).optional(),offset:z.number().int().min(0).max(6000).optional()};
export const archiveOpponentGamesQuery={...archiveQuery,opponent:z.string().trim().min(1).max(160),
  limit:z.number().int().min(1).max(50).optional(),cursor:z.strictObject({at:z.number().int().min(-ARCHIVE_DATE_MAX).max(ARCHIVE_DATE_MAX).nullable(),id:z.string().min(1).max(160)}).optional()};

export const archiveStatus={jobToken:archiveToken};
export const phase=z.enum(['opening','middle','endgame']);
export const archiveComparison={jobToken:archiveToken,left:archiveFilters,right:archiveFilters,leftLabel:z.string().min(1).max(120).optional(),rightLabel:z.string().min(1).max(120).optional(),phase:phase.optional()};
const {relativeOpponentRatingMin,relativeOpponentRatingMax,...filterFields}=pgnCareerFilters.shape;
const relative=z.number().int().min(-9999).max(9999);
export const comparisonFilter=z.strictObject({...filterFields,label:z.string().min(1).max(120).optional(),relativeRatingMin:relative.optional(),relativeRatingMax:relative.optional()});
