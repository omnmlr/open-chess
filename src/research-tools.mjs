import {z} from 'zod';
import {PublicMcpError} from './mcp.mjs';
const fen=z.string().min(1).max(160);
const uci=z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const line=z.array(uci).max(300);
const permit=z.literal(true);
const side=z.enum(['white','black']);
const max=z.number().min(1).max(25).int().optional();
const safe=fn=>async (...args)=>{
  try{return await fn(...args);}
  catch(e){
    if(e instanceof TypeError||e instanceof RangeError||e.name==='EndgameError')throw new PublicMcpError(e.message.slice(0,230));
    throw e;
  }
};
const modules=()=>import('./openings.mjs');
const reps=()=>import('./repertoire.mjs');
const withoutNote=({note,...line})=>line;
export function researchTools({op,withDb}){
 return {
  positional_study_list:op('List original ungraded position studies for comparing plausible plans and verified counterplay.',{},async ()=>(await import('./advanced-training.mjs')).positionalStudyCatalog()),
  positional_study_compare:op('Investigate one original positional study with legal lines and bounded comparable engine searches; not a unique strategic answer.',{id:z.string().min(1).max(80),permitted:permit,nodes:z.number().int().min(1000).max(500000).optional()},safe(async(input,context)=>(await import('./advanced-training.mjs')).comparePositionalStudy({...input,signal:context?.signal}))),
  opening_lookup:op('Identify named opening positions and official corpus lines from a permitted position. Transpositions can have aliases; corpus moves are not a prediction or best move.',{fen:fen.optional(),moves:z.array(uci).max(256).optional(),limit:max,permitted:permit},safe(async input=>{
    const db=await modules();
    return {...db.lookupOpening(input),latestNamed:db.identifyOpening(input).latest};
  })),
  opening_find:op('Search pinned public opening names and ECO codes offline.',{query:z.string().min(1).max(120),limit:max},safe(async input=>(await modules()).findOpenings(input))),
  opening_review:op('Compare outcomes by color from the pinned opening corpus and completed games in one local pool. No causal opening diagnosis.',{player:z.string().trim().min(1).max(80),source:z.enum(['pgn','lichess','chess.com']),timeControl:z.string().trim().min(1).max(80),rated:z.boolean().nullable(),query:z.string().trim().min(1).max(120).optional(),fromDate:z.iso.date().optional(),throughDate:z.iso.date().optional(),color:z.enum(['white','black','both']).optional(),limit:z.number().int().min(1).max(150).optional(),examples:z.number().int().min(0).max(15).optional()},safe(async input=>{
    const {openingReview}=await import('./opening-review.mjs');
    return withDb(db=>openingReview(db,input));
  })),
  repertoire_remember:op('Save one verified line and optional private note to the local repertoire.',{name:z.string().min(1).max(160),side,fen:fen.optional(),moves:line.min(1),note:z.string().max(2000).optional(),confirmLocal:permit},safe(async ({confirmLocal,...input})=>{
    const r=await reps(); return withoutNote(withDb(db=>r.rememberLine(db,input)));
  })),
  repertoire_list:op('Find bounded saved lines or the repertoire moves from a transposition-equivalent permitted position.',{side:side.optional(),fen:fen.optional(),moves:line.optional(),limit:max,includeNotes:z.boolean().optional(),permitted:permit},safe(async ({permitted,includeNotes,...input})=>{
    const r=await reps();const result=withDb(db=>r.listRepertoire(db,input));
    if(includeNotes===true)return result;
    if(result.matches)return {...result,matches:result.matches.map(withoutNote)};
    return {...result,lines:result.lines.map(withoutNote)};
  })),
  repertoire_forget:op('Delete one explicitly selected local repertoire line only after the owner confirms.',{id:z.string().min(1).max(100),confirmDelete:permit},safe(async ({id})=>{
    const r=await reps(); return withDb(db=>r.deleteRepertoireLine(db,id));
  })),
  endgame_probe:op('Check supported endgames locally or with an explicitly authorized exact FEN lookup. Never infer a tablebase result from an engine evaluation.',{fen,permitted:permit,allowExternal:z.boolean().optional()},safe(async (input,context)=>{
    const {probeEndgame}=await import('./endgames.mjs');return probeEndgame({...input,signal:context?.signal});
  })),
 };
}
