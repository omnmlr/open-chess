import {createHmac,randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';

export const POSITION_CACHE_TTL_MS=180_000;
export const POSITION_CACHE_LIMIT=128;

/** Volatile, process-local cache of standalone position findings only. */
export function createPositionCache({entries=POSITION_CACHE_LIMIT,now=()=>performance.now()}={}){
  if(!Number.isSafeInteger(entries)||entries<0||entries>POSITION_CACHE_LIMIT)
    throw new TypeError('Invalid position cache capacity.');
  const slots=new Map();
  const salt=randomBytes(32);
  const key=(fen,nodes)=>createHmac('sha256',salt).update(nodes+'\n'+fen).digest('hex');
  return {
    enabled:entries>0,
    get(fen,nodes){
      if(!entries)return;
      const id=key(fen,nodes);
      const record=slots.get(id);
      if(!record)return;
      slots.delete(id);
      if(now()>=record.expires){clearTimeout(record.timer);return;}
      slots.set(id,record);
      return structuredClone(record.finding);
    },
    set(fen,nodes,finding){
      if(!entries)return;
      const id=key(fen,nodes);
      function remove(key){
        clearTimeout(slots.get(key)?.timer);
        slots.delete(key);
      }
      remove(id);
      const record={expires:now()+POSITION_CACHE_TTL_MS,finding:structuredClone(finding)};
      record.timer=setTimeout(()=>{if(slots.get(id)===record)remove(id);},POSITION_CACHE_TTL_MS).unref();
      slots.set(id,record);
      while(slots.size>entries)remove(slots.keys().next().value);
    },
  };
}
