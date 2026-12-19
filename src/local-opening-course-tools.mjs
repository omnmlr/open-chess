import { randomBytes } from 'node:crypto';
import { Chess } from 'chess.js';
import { z } from 'zod';
import { PublicMcpError } from './mcp.mjs';
import { createCaroKannStarterCourse } from './opening-course-caro-kann.mjs';

const TTL_MS=30*60*1000, MAX_SESSIONS=16;
const tokenSchema=z.string().regex(/^oc-course1\.[A-Za-z0-9_-]{32}$/);
const permitted=z.literal(true);
const moveSchema=z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const revision=z.number().int().min(0).max(100);
const startSchema=z.strictObject({permitted,course:z.literal('caro-kann'),
  chapter:z.enum(['advance','classical']).optional(), mode:z.enum(['demonstration','guided','uncued'])});
const followSchema=z.discriminatedUnion('action',[
  z.strictObject({permitted,continuation:tokenSchema,action:z.literal('resume')}),
  z.strictObject({permitted,continuation:tokenSchema,action:z.enum(['next','hint']),expectedRevision:revision}),
  z.strictObject({permitted,continuation:tokenSchema,action:z.literal('move'),expectedRevision:revision,move:moveSchema}),
]);
const annotations={readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false};
const unavailable=()=>new PublicMcpError('This local opening session is unavailable or expired. Start again in this OpenChess process.');

export function localOpeningCourseTools({enabled=false,now=Date.now}={}){
  if(enabled!==true)return {};
  const course=createCaroKannStarterCourse({now});
  const sessions=new Map();
  const prune=t=>{for(const [key,entry] of sessions)if(entry.expiresAt<=t)sessions.delete(key);};
  function quiet(view,feedback){const {opponentReply:unused,...board}=view;return {...board,feedback};}
  function receipt(continuation,view){
    const {recallDueAt:unused,...current}=view;
    const last=current.positions.at(-1);
    return {kind:'local-opening-course',continuation,...current,
      textBoard:{orientation:'white',ascii:new Chess(last.fen).ascii()},
      persistence:'Only in this private local MCP process for up to 30 minutes from start. Continuing does not save to an account or survive restart.',
    };
  }
  return {
    start_opening_course:{description:'Start an explicitly requested offline Caro-Kann lesson for Black. Use demonstration to watch only, guided to play Black with hints, or uncued for the authored exercise without a hint button. Use the board or text fallback and wait for the learner.',
      schema:startSchema,annotations,run(raw){
        const x=startSchema.parse(raw),time=now();prune(time);
        if(sessions.size>=MAX_SESSIONS)throw new PublicMcpError('This local process has too many opening sessions. Resume an existing session or wait for an old session to expire.');
        const {session,view}=course.start({chapterId:x.chapter,mode:x.mode});
        let continuation;
        do {continuation='oc-course1.'+randomBytes(24).toString('base64url');} while(sessions.has(continuation));
        const result=receipt(continuation,view);
        sessions.set(continuation,{session,view,hints:0,expiresAt:time+TTL_MS});
        return result;
      }},
    continue_opening_course:{description:'Resume this local Caro-Kann lesson with the exact continuation, or submit Next, a requested hint, or the learner’s actual coordinate move and its expected revision. Select Black pieces only in practice. A verified White reply is scripted after an accepted Black move; wait for the next Black move. Do not guess for the learner or reveal a solution.',
      schema:followSchema,annotations,run(raw){
        const x=followSchema.parse(raw);
        prune(now());
        const entry=sessions.get(x.continuation);
        if(!entry)throw unavailable();
        if(x.action==='resume')return receipt(x.continuation,quiet(entry.view,{code:'resumed'}));
        // All comparison, course transition and commit operations are synchronous
        // within one event loop. No await or external write between them.
        if(x.expectedRevision!==entry.view.revision)
          return receipt(x.continuation,quiet(entry.view,{code:'stale-view',message:'This board has changed. Use the returned current position.'}));
        if(x.action==='hint'&&entry.hints>=2)return receipt(x.continuation,quiet(entry.view,{code:'hint-budget',message:'This practice has used its two hints.'}));
        try{
          const {view}=course.act(entry.session,x);
          const result=receipt(x.continuation,view);
          entry.view=view;
          if(view.feedback.code==='hint')entry.hints++;
          return result;
        }catch{
          // The trusted helper may have partially advanced before throwing.
          // Revoke rather than expose inconsistent progress or reuse its handle.
          sessions.delete(x.continuation);
          throw unavailable();
        }
      }},
  };
}
