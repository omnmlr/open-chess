import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {openBotJournal,botDispatchApproval} from '../src/bot-dispatch-journal.mjs';
import {prepareBotInvitation,createLichessBotInvitations} from '../src/bot-invitations.mjs';

const token='Canary-Private-Credential-Not-A-Real-Token';
const invite={action:'create',owner:'whitebot',opponent:'blackbot',limitSeconds:60,incrementSeconds:4,challengerColor:'white'};
const bind=async()=>({status:'verified',owner:invite.owner,opponent:invite.opponent});
const args=operationId=>prepareBotInvitation({...invite,operationId});
const fixture=(t)=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-safe-bot-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return join(dir,'bot.sqlite');
};
test('unknown provider write cannot repeat after durable restart even under a new local approval',async t=>{
  const path=fixture(t);let writes=0;
  const a=args('canary0000000000000000'), b=args('canary1111111111111111');
  const transport=()=>{writes++;throw Error(token);};
  let db=openBotJournal(path);
  try{
    const ap=botDispatchApproval(db,a);
    const bot=createLichessBotInvitations({fetchImpl:transport,verifyBotAccounts:bind,claimDispatch:ap.claimDispatch});
    const got=await bot.createInvitation({intent:a.intent,approvedDigest:a.digest,token});
    assert.equal(got.status,'uncertain');
    ap.receipt(got);
    assert.equal(ap.inspect().status,'uncertain');
  }finally{db.close();}
  db=openBotJournal(path);
  try{
    const ap=botDispatchApproval(db,b);
    const bot=createLichessBotInvitations({fetchImpl:transport,verifyBotAccounts:bind,claimDispatch:ap.claimDispatch});
    assert.equal((await bot.createInvitation({intent:b.intent,approvedDigest:b.digest,token})).status,'refused');
    assert.equal(writes,1);
    assert.equal(ap.inspect().status,'uncertain');
  }finally{db.close();}
  assert.ok(!readFileSync(path).includes(token));
});
test('concurrent connections can hold a challenge only once; expired intent is never consumed',t=>{
  const path=fixture(t), one=openBotJournal(path),two=openBotJournal(path);
  t.after(()=>{one.close();two.close();});
  const p=prepareBotInvitation({...invite,challengeId:'abc123AB',action:'accept',operationId:'canary1111111111111111'});
  const q=prepareBotInvitation({...p.intent,operationId:'different1111111111111'});
  let now=10;
  const a=botDispatchApproval(one,{...p,now:()=>now});
  const b=botDispatchApproval(two,q);
  const make=({intent,digest})=>({intent,digest,dispatchKey:'accept:'+createHash('sha256').update(JSON.stringify([intent.owner,intent.challengeId])).digest('hex')});
  now+=300001;
  assert.equal(a.claimDispatch(make(p)),false);
  assert.equal(b.claimDispatch(make(q)),true);
  assert.equal(botDispatchApproval(one,p).claimDispatch(make(p)),false);
  assert.equal(a.inspect().status,'dispatch-reserved');
});
