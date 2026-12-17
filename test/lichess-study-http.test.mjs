import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POSITION } from 'chess.js';
import { createLichessStudyHttp } from '../src/lichess-study-http.mjs';

const origin='https://lichess.org', study='Ab23cE67', blank='de45Fg89', imported='XZ01uv98';
const token='lip_fake_mock_token_only', owner='myplayer', title='OpenChess OC2-test-0001', chapterTitle='Practice OC2-test-0001';
const ctx={token,owner,title}, payload={fen:DEFAULT_POSITION,moves:['e2e4','e7e5']};
const pg=(chapterId,name,body='*',extra='')=>
  '[Event "'+name+'"]\n[Result "*"]\n[Variant "Standard"]\n[StudyName "'+title+'"]\n'+
  '[ChapterName "'+name+'"]\n[ChapterURL "'+origin+'/study/'+study+'/'+chapterId+'"]\n'+
  '[Annotator "'+origin+'/@/myplayer"]\n'+extra+'\n'+body+'\n';
const blankPg=pg(blank,'Chapter 1');
const chapterPg=pg(imported,chapterTitle,'1. e4 e5 *','[ChapterMode "gamebook"]\n');
const response=(body,status=200,type='application/json')=>new Response(body,{status,headers:{'content-type':type}});
const json=o=>response(JSON.stringify(o)), pgn=body=>response(body,200,'application/x-chess-pgn');

function mock(queue) {
  const calls=[];
  const fetchImpl=async (url,init)=>{
    calls.push({url,...init});
    const next=queue.shift();if(typeof next==='function')return next(url,init);
    if(!next)throw Error('Unexpected call '+token);
    return next;
  };
  return {calls, api:createLichessStudyHttp({fetchImpl,timeoutMs:1000})};
}
test('private setup, positive blank authenticated proof, anonymous 401 then exactly one canonical scrubbed gamebook',async()=>{
  const {calls,api}=mock([json({id:study}),pgn(blankPg),pgn(blankPg),response('forbidden',401),
    json({chapters:[{id:imported,name:chapterTitle}],error:null})]);
  assert.deepEqual(await api.createPrivateStudy(ctx),{status:'created',code:'created',studyId:study,studyUrl:origin+'/study/'+study});
  const proof=await api.verifyPrivateBlank({...ctx,studyId:study});
  assert.equal(proof.chapterId,blank);assert.equal(proof.status,'verified');
  const result=await api.importPrivateChapter({...ctx,studyId:study,chapterId:blank,privacyReceipt:proof,chapterTitle,
    pgn:'[Event "Secret customer trip"]\n[White "Patient Alice"]\n[Black "Opponent Bob"]\n[Site "Private location"]\n\n1. e4 {hidden annotation} e5 *'});
  assert.equal(result.status,'imported');
  assert.equal(result.chapterUrl,origin+'/study/'+study+'/'+imported);
  assert.equal(calls.length,5);
  const form=new URLSearchParams(calls[0].body);
  assert.equal(form.get('visibility'),'private');
  for(const key of ['computer','explorer','cloneable','shareable','chat'])assert.equal(form.get(key),'owner');
  assert.equal(calls[1].url,origin+'/api/study/'+study+'.pgn?clocks=false&comments=false&variations=false');
  assert.equal(calls[2].url,origin+'/api/study/'+study+'/'+blank+'.pgn?clocks=false&comments=false&variations=false');
  assert.equal(calls[2].url,calls[3].url);
  assert.equal(calls[2].headers.Authorization,'Bearer '+token);
  assert.equal(calls[3].headers.Authorization,undefined);
  assert.ok(calls.every(x=>x.redirect==='error'&&x.credentials==='omit'&&x.url.startsWith(origin+'/')));
  const send=new URLSearchParams(calls[4].body);
  assert.equal(send.get('mode'),'gamebook');assert.equal(send.get('variant'),'standard');
  assert.match(send.get('pgn'),/1\. e4 1\.\.\. e5 \*/);
  assert.doesNotMatch(send.get('pgn'),/Patient|Secret|Bob|annotation|location/);
  assert.equal((await api.importPrivateChapter({...ctx,studyId:study,privacyReceipt:proof,chapterTitle,...payload})).status,'refused');
  assert.equal(calls.length,5);
  assert.ok(!JSON.stringify([proof,result]).includes(token));
});

test('anonymous 200, wrong owner, wrong chapter, nonblank, and redirect cannot result in an import',async()=>{
  const alternatives=[
    [pgn(blankPg),pgn(blankPg),pgn(blankPg)],
    [pgn(blankPg.replace('/@/myplayer','/@/somebodyelse'))],
    [pgn(blankPg),pgn(blankPg.replace(blank,imported))],
    [pgn(chapterPg)],
    [()=>Object.assign(new Response('x'),{fake:true})],
  ];
  for(const items of alternatives){
    const {calls,api}=mock(items);
    const proof=await api.verifyPrivateBlank({...ctx,studyId:study});
    assert.equal(proof.status,'refused');
    assert.equal((await api.importPrivateChapter({...ctx,studyId:study,privacyReceipt:proof,chapterTitle,...payload})).status,'refused');
    assert.ok(calls.every(x=>x.method==='GET'));
  }
  const {api}=mock([()=>({status:200,redirected:true,url:origin+'/other',body:null})]);
  assert.equal((await api.verifyPrivateBlank({...ctx,studyId:study})).status,'refused');
});

test('uncertain response after POST cannot be retried with proof; errors and credentials never enter receipts',async()=>{
  for(const result of [
    json({chapters:[{id:imported,name:chapterTitle}],error:'possibly partial '+token}),
    json({chapters:[{id:imported}],error:null}),
    response('provider sees '+token,429),
    ()=>{throw new Error('network error '+token);},
    ()=>({status:200,redirected:true,url:'https://example.org',body:null}),
  ]){
    const {calls,api}=mock([pgn(blankPg),pgn(blankPg),response('private',401),result]);
    const privacyReceipt=await api.provePrivateStudy({...ctx,studyId:study});
    const request={...ctx,studyId:study,privacyReceipt,chapterTitle,...payload};
    const r=await api.importPrivateChapter(request);
    assert.equal(r.status,'uncertain');
    assert.doesNotMatch(JSON.stringify(r),/lip_fake|provider sees|network error/);
    assert.equal((await api.importPrivateChapter(request)).status,'refused');
    assert.equal(calls.filter(x=>x.method==='POST').length,1);
  }
});

test('foreign/fabricated proof, illegal/promoted nonpromotion and multiple games are refused before POST',async()=>{
  const {calls,api}=mock([pgn(blankPg),pgn(blankPg),response('private',401)]);
  const privacyReceipt=await api.verifyPrivateBlank({...ctx,studyId:study});
  const i={...ctx,studyId:study,privacyReceipt,chapterTitle,...payload};
  for(const bad of [
    {...i,privacyReceipt:{...privacyReceipt}}, {...i,studyId:'b1234567'}, {...i,owner:'different'},
    {...i,accessToken:'other_token'}, {...i,moves:['e2e4q']}, {...i,moves:['e2e5']},
    {...i,fen:undefined,moves:undefined,pgn:'1. e4 *\n\n1. d4 *'}, {...i,mode:'conceal'},
  ]) assert.equal((await api.importPrivateChapter(bad)).status,'refused');
  assert.equal(calls.length,3);
});

test('reconciliation uses exact owner marker and independently checks actual moves + anonymity',async()=>{
  const ownerList=response(JSON.stringify({id:study,name:title})+'\n'+JSON.stringify({id:'12345678',name:'Other'})+'\n',200,'application/x-ndjson');
  const {calls,api}=mock([ownerList,pgn(blankPg+'\n\n'+chapterPg),response('private',401)]);
  assert.equal((await api.readCreatedByMarker(ctx)).studyId,study);
  assert.equal(calls[0].url,origin+'/api/study/by/'+owner);
  const r=await api.readImportedChapter({...ctx,studyId:study,blankChapterId:blank,chapterTitle,...payload});
  assert.equal(r.status,'imported');assert.equal(r.chapterId,imported);
  assert.ok(calls.every(x=>x.method==='GET'));
  const duplicate=response(JSON.stringify({id:study,name:title})+'\n'+JSON.stringify({id:'12345678',name:title}),200,'application/x-ndjson');
  const {api:no}=mock([duplicate,pgn(blankPg+'\n\n'+pg(imported,chapterTitle,'1. d4 d5 *'))]);
  assert.equal((await no.readCreatedByMarker(ctx)).status,'uncertain');
  assert.equal((await no.readImportedChapter({...ctx,studyId:study,blankChapterId:blank,chapterTitle,...payload})).status,'uncertain');
});

test('an otherwise matching private chapter must actually report gamebook mode',async()=>{
 for(const wrong of [chapterPg.replace('[ChapterMode "gamebook"]\n',''),chapterPg.replace('"gamebook"','"practice"')]){
   const {calls,api}=mock([pgn(blankPg+'\n\n'+wrong)]);
   const result=await api.readImportedChapter({...ctx,studyId:study,blankChapterId:blank,chapterTitle,...payload});
   assert.equal(result.status,'uncertain');assert.equal(calls.length,1);
 }
});

test('bounds provider payloads, does not turn authorization/network errors into raw output',async()=>{
  const {api}=mock([json({id:'leaked-id',details:token.repeat(5000)}),pgn('x'.repeat(65537))]);
  const first=await api.createPrivateStudy(ctx);
  assert.equal(first.status,'uncertain');
  assert.ok(!JSON.stringify(first).includes(token));
  assert.equal((await api.provePrivateStudy({...ctx,studyId:study})).status,'refused');
});

test('cancellation before POST and mid-request deliberately produce different receipts',async()=>{
  const abort=new AbortController();
  const {api,calls}=mock([async (_url,init)=>{
    assert.equal(init.signal.aborted,false);
    abort.abort();
    // The transport may complete after the caller's cancellation.
    await new Promise(r=>setTimeout(r,10));
    return json({id:study});
  }]);
  const prior=new AbortController();prior.abort();
  assert.equal((await api.createPrivateStudy({...ctx,signal:prior.signal})).status,'refused');
  assert.equal(calls.length,0);
  assert.equal((await api.createPrivateStudy({...ctx,signal:abort.signal})).status,'uncertain');
  assert.equal(calls.length,1);
});
