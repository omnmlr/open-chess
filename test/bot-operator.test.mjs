import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareBotPlan,runBotPlan} from '../src/bot-operator.mjs';
import {openBotJournal} from '../src/bot-dispatch-journal.mjs';

const token='bot-test-Only-Do-Not-Record';
const gameId='s1g2a3m4';
const hash=m=>createHash('sha256').update(m.join(' ')).digest('hex');
const plan={action:'move',owner:'whitebot',opponent:'blackbot',seat:'white',gameId,expectedPly:0,prefixHash:hash([]),uci:'e2e4',permitted:true};
const temp=t=>{const dir=mkdtempSync(join(tmpdir(),'bot-operator-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;};

test('offline owner preview and early headless refusal do not create journal or open auth',t=>{
  const dir=temp(t), db=join(dir,'player.sqlite'), path=join(dir,'plan.json');
  writeFileSync(path,JSON.stringify(plan));
  const cmd=action=>spawnSync(process.execPath,[fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url)),action,path],
    {env:{...process.env,OPENCHESS_DB:db},encoding:'utf8',timeout:1500});
  assert.equal(JSON.parse(cmd('bot-preview').stdout).intent.uci,'e2e4');
  assert.match(cmd('bot-dispatch').stderr,/interactive terminal/);
  assert.equal(existsSync(db),false);
  assert.equal(existsSync(join(dir,'bot-dispatch.sqlite')),false);
  assert.throws(()=>prepareBotPlan({...plan,token}));
  assert.throws(()=>prepareBotPlan({...plan,permitted:false}));
});
test('joined operator workflow uses real journal and transport boundary; restart resolves only matching move',async t=>{
  const dir=temp(t), path=join(dir,'bot.sqlite'), binding=prepareBotPlan(plan);
  const white={id:'whitebot',title:'BOT'}, black={id:'blackbot',title:'BOT'};
  let observed='',posts=0;
  const json=(payload,headers={})=>new Response(JSON.stringify(payload),{headers:{'content-type':'application/json',...headers}});
  const fetchImpl=async(url,req)=>{
    const p=new URL(url);assert.equal(p.origin,'https://lichess.org');
    if(p.pathname==='/api/account')return json(white,{'x-oauth-scopes':'bot:play'});
    if(p.pathname==='/api/user/'+black.id)return json(black);
    if(p.pathname==='/api/bot/game/stream/'+gameId)
      return new Response(JSON.stringify({type:'gameFull',id:gameId,white,black,rated:false,initialFen:'startpos',
        variant:{key:'standard'},clock:{initial:60000,increment:2000},
        state:{type:'gameState',moves:observed,status:'started',wtime:60000,btime:60000,winc:2000,binc:2000}
      })+'\n',{headers:{'content-type':'application/x-ndjson'}});
    assert.equal(p.pathname,'/api/bot/game/'+gameId+'/move/e2e4');
    assert.equal(req.method,'POST');
    posts++;observed='e2e4';throw Error(token); // provider applied move before the connection failed
  };
  let db=openBotJournal(path);
  try{
    assert.equal((await runBotPlan(db,{binding,token,fetchImpl})).status,'uncertain');
  }finally{db.close();}
  db=openBotJournal(path);
  try{
    const alternate=prepareBotPlan({...plan,uci:'d2d4'});
    assert.equal((await runBotPlan(db,{binding:alternate,token,fetchImpl})).status,'refused');
    await assert.rejects(runBotPlan(db,{binding:alternate,token,fetchImpl,reconcile:true}),/exact move approval/);
    assert.equal((await runBotPlan(db,{binding,token,fetchImpl,reconcile:true})).status,'played');
    assert.equal(posts,1);
  }finally{db.close();}
  assert.ok(!readFileSync(path).includes(token));
});
test('a 429 preflight is surfaced and different plans stay silent across real journal restart',async t=>{
  const path=join(temp(t),'bot.sqlite');
  let calls=0;
  const fetchImpl=async()=>{calls++;return new Response('',{status:429,headers:{'retry-after':'90'}});};
  let db=openBotJournal(path);
  try{
    const r=await runBotPlan(db,{binding:prepareBotPlan(plan),token,fetchImpl});
    assert.ok(r.retryAfterSeconds>=89&&r.retryAfterSeconds<=90);
  }finally{db.close();}
  db=openBotJournal(path);
  try{
    const r=await runBotPlan(db,{binding:prepareBotPlan({...plan,gameId:'diffgame'}),token,fetchImpl});
    assert.equal(r.code,'provider-cooldown');
    assert.equal(calls,1);
  }finally{db.close();}
});
