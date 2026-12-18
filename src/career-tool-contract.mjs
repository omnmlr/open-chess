/** Shared validated tool inputs: never accept provider URLs, arbitrary source
 * SQL, or private authorization as a chess username. */
import {z} from 'zod';

export const careerTimeClass=z.enum(['ultraBullet','bullet','blitz','rapid','classical','correspondence','daily','unclassified']);
const epoch=z.number().int().min(0).max(Date.UTC(9999,11,31));
const rating=z.number().int().min(1).max(10000);
const difference=z.number().int().min(-10000).max(10000);
export const archiveFilters=z.strictObject({
  from:epoch.optional(),through:epoch.optional(),timeClasses:z.array(careerTimeClass).min(1).max(8).optional(),
  color:z.enum(['white','black']).optional(),opening:z.string().trim().min(1).max(160).optional(),
  rated:z.boolean().nullable().optional(),source:z.enum(['pgn','lichess','chess.com']).optional(),
  opponentRatingMin:rating.optional(),opponentRatingMax:rating.optional(),
  relativeOpponentRatingMin:difference.optional(),relativeOpponentRatingMax:difference.optional(),
});
export const archiveToken=z.string().regex(/^[A-Za-z0-9_-]{43}$/).describe('Opaque continuation returned by an OpenChess archive operation. Keep it exactly; do not display it or ask the user to type it.');
export const publicArchiveStart={platform:z.enum(['lichess','chess.com']),username:z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),permitted:z.literal(true)};
export const archiveQuery={jobToken:archiveToken,filters:archiveFilters.optional()};
export const archiveStatus={jobToken:archiveToken};
export const phase=z.enum(['opening','middle','endgame']);
export const archiveComparison={jobToken:archiveToken,left:archiveFilters,right:archiveFilters,leftLabel:z.string().min(1).max(120).optional(),rightLabel:z.string().min(1).max(120).optional(),phase:phase.optional()};
const {relativeOpponentRatingMin,relativeOpponentRatingMax,...filterFields}=archiveFilters.shape;
const relative=z.number().int().min(-9999).max(9999);
export const comparisonFilter=z.strictObject({...filterFields,label:z.string().min(1).max(120).optional(),relativeRatingMin:relative.optional(),relativeRatingMax:relative.optional()});
