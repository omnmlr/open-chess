import {z} from 'zod';
import {PublicMcpError} from './mcp.mjs';
import {writeStudyEntry,listStudyEntries,deleteStudyEntry,StudyMemoryError} from './study-memory.mjs';
const fields={player:z.string().trim().min(1).max(80),source:z.enum(['pgn','lichess','chess.com']),timeControl:z.string().min(1).max(80),rated:z.boolean().nullable()};
const id=z.string().regex(/^[a-f0-9]{32}$/);
const version=z.number().int().positive();
const safe=fn=>{try{return fn();}catch(e){if(e instanceof StudyMemoryError)throw new PublicMcpError(e.message);throw e;}};
export function studyMemoryTools({op,read,scopeFor}){
 const scope=x=>scopeFor(x.player,x.source,x.timeControl,x.rated);
 return {
  study_memory_save:op('Save a user-approved local chess goal, preference or private note. Do not infer new personal facts or store credentials.',{...fields,kind:z.enum(['goal','preference','note']),text:z.string().min(1).max(4000),id:id.optional(),expectedVersion:version.optional(),confirmLocal:z.literal(true)},read((db,x)=>safe(()=>{
    const result=writeStudyEntry(db,{scopeId:scope(x),kind:x.kind,text:x.text,id:x.id,expectedVersion:x.expectedVersion});
    return {id:result.id,kind:result.kind,version:result.version,updatedAt:result.updatedAt};
  }))),
  study_memory_list:op('Read local goals and preferences for one exact player pool; request private notes only with the owner’s explicit approval.',{...fields,includeNotes:z.literal(true).optional(),limit:z.number().int().min(1).max(100).optional()},read((db,x)=>safe(()=>
    listStudyEntries(db,{scopeId:scope(x),includeNotes:x.includeNotes===true,limit:x.limit})))),
  study_memory_forget:op('Remove one local study-memory entry using its exact current version and explicit owner approval.',{...fields,id,expectedVersion:version,confirmDelete:z.literal(true)},read((db,x)=>safe(()=>
    deleteStudyEntry(db,{scopeId:scope(x),id:x.id,expectedVersion:x.expectedVersion})))),
 };
}
