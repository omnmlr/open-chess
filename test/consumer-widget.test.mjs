import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { Chess } from 'chess.js';
const html=readFileSync(new URL('../assets/consumer/review.html',import.meta.url),'utf8');
const js=html.split('<script>')[1].split('</script>')[0];

function mount(openai,{virtualClock=false}={}){
  let document;
  const classOf=(tag='div')=>({
    tag,children:[],attrs:{},style:{},dataset:{},listeners:{},hidden:false,disabled:false,textContent:'',
    append(...kids){for(const k of kids)if(k.tag==='fragment')this.children.push(...k.children);else this.children.push(k);},
    replaceChildren(...kids){this.children=[];this.append(...kids);},
    setAttribute(k,v){this.attrs[k]=v;},
    removeAttribute(k){delete this.attrs[k];},
    addEventListener(k,fn){this.listeners[k]=fn;},
    getBoundingClientRect(){return {bottom:300};},
    contains(k){return this===k||this.children.some(x=>x.contains(k));},
    focus(){document.activeElement=this;},
  });
  const nodes={};
  for(const match of html.matchAll(/id="([a-zA-Z]+)"/g))nodes[match[1]]=classOf();
  document={
    documentElement:classOf('html'),
    getElementById:id=>nodes[id],
    createElement:classOf,
    createDocumentFragment:()=>classOf('fragment'),
    createElementNS:(_,tag)=>classOf(tag),
  };
  // No HTML parser or network APIs are available in this isolated test context.
  const sent=[];
  const parent={postMessage:(message,target)=>sent.push({message,target})};
  const window={parent,openai,addEventListener:(event,h)=>{window[event]=h;}};
  const receive=(data,source=parent,origin='https://sandbox.example')=>window.message({data:{jsonrpc:'2.0',...data},source,origin});
  let now=0,serial=0;const timers=new Map();
  const setTimer=(fn,ms)=>{if(!virtualClock)return 1;const id=++serial;timers.set(id,{fn,at:now+ms});return id;};
  const clearTimer=id=>timers.delete(id);
  const advance=ms=>{now+=ms;for(const [id,t] of [...timers])if(timers.has(id)&&t.at<=now){timers.delete(id);t.fn();}};
  runInNewContext(js,{window,document,setTimeout:setTimer,clearTimeout:clearTimer,ResizeObserver:null,...(virtualClock?{performance:{now:()=>now}}:{})});
  return {nodes,sent,document,receive,window,advance};
}

const result={
  engine:'Stockfish 19',
  summary:'Practice <img src=x onerror=alert(1)>',
  positions:[
    {ply:0,fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'},
    {ply:1,san:'e4',fen:'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',evaluation:{label:'−0.31',perspective:'Black'},variation:['e5','Nf3']},
  ],
};
function connect(c,hostCapabilities){
  const id=c.sent[0].message.id;
  c.receive({id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'dark'},hostCapabilities}});
}
function report(c, value=result, origin){c.receive({method:'ui/notifications/tool-result',params:{structuredContent:value}},undefined,origin);}

test('review board displays a semantic badge only for an explicit move-quality category',()=>{
 const c=mount(),n=c.nodes;connect(c);const before=result.positions[0];
 const payload={kind:'completed-game-review-page',positions:[{...before,playedMove:{uci:'e2e4',san:'e4',quality:{category:'best'}}}],moveEvidence:[],totalPlies:1,positionStartPly:0,positionEndPly:0,nextPly:null};
 report(c,payload);assert.equal(n.moveClassification.hidden,false);assert.equal(n.moveClassification.children[0].attrs['data-classification'],'best');assert.equal(n.moveClassification.children[1].textContent,'Best');
 report(c,{...payload,positions:[{...before,playedMove:{uci:'e2e4',san:'e4',comparison:{critical:'large-centipawn-loss'}}}]});assert.equal(n.moveClassification.hidden,true);assert.equal(n.moveClassification.children.length,0);
});
test('standard MCP Apps handshake, actual board, replay controls, flip, analysis and inert content',()=>{
  const c=mount(),n=c.nodes;
  assert.equal(c.sent[0].message.method,'ui/initialize');
  assert.equal(c.sent[0].message.params.protocolVersion,'2026-01-26');
  report(c);
  assert.equal(n.board.children.length,0);
  connect(c);
  assert.equal(c.sent[1].message.method,'ui/notifications/initialized');
  assert.equal(c.sent[1].target,'https://sandbox.example');
  assert.equal(c.document.documentElement.dataset.theme,'dark');
  report(c);
  assert.equal(n.board.children.length,64);
  assert.equal(n.board.children.filter(e=>e.children.some(ch=>ch.tag==='svg')).length,32);
  assert.equal(n.source.textContent,'Analysis by Stockfish 19');
  assert.equal(n.move.textContent,'Start');
  assert.equal(n.summary.textContent,result.summary);
  assert.equal(n.summary.children.length,0);
  assert.equal(n.previous.disabled,true);
  n.next.listeners.click();
  assert.equal(n.move.textContent,'1. e4');
  assert.equal(n.evaluation.textContent,'−0.31');
  assert.equal(n.perspective.textContent,'Perspective: Black');
  assert.equal(n.variation.children[0].textContent,'e5');
  assert.equal(n.board.children.filter(e=>e.className.includes('delta')).length,2);
  assert.match(n.positionText.textContent,/pawn e4/);
  n.flip.listeners.click();
  assert.deepEqual(n.board.children[0].children.filter(x=>x.className==='rank').map(e=>e.textContent),['1']);
  assert.equal(n.flip.attrs['aria-pressed'],'true');
  n.first.listeners.click();
  assert.equal(n.move.textContent,'Start');
  n.timeline.children[1].listeners.click();
  assert.equal(n.timeline.children[1].attrs['aria-current'],'true');
  let prevented=false;
  n.review.listeners.keydown({key:'Home',preventDefault(){prevented=true;},target:n.timeline.children[1]});
  assert.equal(prevented,true);
  assert.equal(c.document.activeElement,n.timeline.children[0]);
  assert.equal(n.move.textContent,'Start');
  assert.equal(c.sent.some(x=>x.message.method==='tools/call'),false);
});

test('plot and critical navigation select the same legal board, exact evaluation and timeline item',()=>{
  const c=mount(),n=c.nodes;connect(c);
  const chess=new Chess(),positions=[{ply:0,fen:chess.fen()}];
  for(const san of ['f3','e5','g4','Qh4#']) {
    const chessMove=chess.move(san);positions.push({ply:positions.length,fen:chess.fen(),uci:chessMove.lan,san});
  }
  const score=(value,bound='exact')=>({kind:'cp',value,bound,perspective:'white'});
  positions[0].evaluation=score(38);
  positions[1].evaluation=score(-27);
  positions[2]={...positions[2],evaluation:score(-48,'lowerbound'),playedMove:{uci:'g2g4',san:'g4',evaluation:score(-300)}};
  positions[3].evaluation=score(-500);
  report(c,{kind:'completed-game-review-page',positionStartPly:0,positionEndPly:4,totalPlies:4,
    positions,moveEvidence:[{ply:3,uci:'g2g4',before:positions[2].fen,tactical:{kind:'played-move-allows-immediate-mate'},quality:{category:'blunder'}}]});
  n.scorePlot.getBoundingClientRect=()=>({left:40,width:240});
  assert.equal(n.scorePlot.attrs.role,'slider');
  assert.equal(n.scorePlot.attrs['aria-valuenow'],'1');
  assert.equal(n.scorePlot.attrs['aria-valuemax'],'5');
  assert.match(n.scorePlot.attrs['aria-valuetext'],/Start.*0.38 pawns/);
  const plotted=n.scorePlot.children.filter(x=>x.tag==='circle');
  assert.equal(plotted.length,3);
  // Only frames 0 and 1 are connected: no manufactured line through bound-only ply 2.
  assert.equal(n.scorePlot.children.filter(x=>x.tag==='path').length,1);
  n.scorePlot.listeners.click({clientX:160});
  assert.equal(c.document.activeElement,n.scorePlot);
  assert.equal(n.timeline.children[2].attrs['aria-current'],'true');
  assert.equal(n.scorePlot.attrs['aria-valuenow'],'3');
  assert.match(n.scorePlot.attrs['aria-valuetext'],/e5.*Bounded estimate; no graph score/);
  assert.equal(n.scorePlot.children.find(x=>x.attrs['data-selection']==='true').attrs.x1,'150');
  assert.equal(n.moveClassification.children[1].textContent,'Blunder');
  assert.match(n.criticalCurrent.textContent,/Before g4.*checkmate/);
  assert.match(n.positionText.textContent,/pawn e5/);
  let stopped=false, prevented=false;
  n.scorePlot.listeners.keydown({key:'End',preventDefault(){prevented=true;},stopPropagation(){stopped=true;}});
  assert.ok(prevented&&stopped);
  assert.equal(n.scorePlot.attrs['aria-valuenow'],'5');
  assert.match(n.scorePlot.attrs['aria-valuetext'],/Qh4#.*No evaluation/);
  assert.equal(n.timeline.children[4].attrs['aria-current'],'true');
  assert.equal(n.nextCritical.disabled,true);
  n.previousCritical.focus();n.previousCritical.listeners.click();
  assert.equal(n.timeline.children[2].attrs['aria-current'],'true');
  assert.equal(c.document.activeElement,n.timeline.children[2]);
  n.timeline.children[1].listeners.click();
  assert.equal(n.scorePlot.attrs['aria-valuenow'],'2');
  assert.match(n.chartNote.textContent,/f3.*-0.27 pawns/);
  report(c,result);
  assert.equal(n.criticalNav.hidden,true);
  assert.equal(n.chartSection.hidden,true);
  assert.equal(n.scorePlot.attrs.tabindex,undefined);
  assert.equal(c.sent.some(x=>x.message.method==='tools/call'),false);
});

test('plot maps absolute plies in a nonzero sparse page without inventing graph points',()=>{
  const c=mount(),n=c.nodes;connect(c);
  const game=new Chess(); for(const san of ['e4','e5','Nf3','Nc6','Bb5','a6','Ba4','Nf6','O-O','Be7','Re1','b5'])game.move(san);
  const score={kind:'cp',value:50,bound:'exact',perspective:'white'};
  const rows=[{ply:12,fen:game.fen(),san:'b5',evaluation:score}];
  for(const san of ['Bb3','d6','c3','O-O']) {
    const m=game.move(san);rows.push({ply:12+rows.length,fen:game.fen(),san,uci:m.lan,evaluation:score});
  }
  report(c,{kind:'completed-game-review-page',totalPlies:24,positionStartPly:12,positionEndPly:16,nextPly:17,positions:[rows[0],rows[1],rows[4]]});
  const plot=n.scorePlot;plot.getBoundingClientRect=()=>({left:20,width:300});
  // Absolute ply 13 is near the first quarter of this window, not its midpoint.
  plot.listeners.click({clientX:100});
  assert.match(n.move.textContent,/7\. Bb3/);
  assert.equal(n.timeline.children[1].attrs['aria-current'],'true');
  assert.equal(plot.attrs['aria-valuenow'],'2');
  assert.equal(plot.children.find(x=>x.attrs['data-selection']==='true').attrs.x1,'80');
  assert.equal(plot.children.filter(x=>x.tag==='path').length,1);
  assert.match(n.summary.textContent,/Showing plies 12–16 of 24/);
});

test('long legal replay pages only twelve positions and preserves keyboard focus across page changes',()=>{
  const c=mount(),n=c.nodes;connect(c);
  // Presentation fixture only; the transport/browser suite uses an actual
  // 320-ply sequence independently validated by chess rules.
  const positions=Array.from({length:321},(_,ply)=>({ply,fen:result.positions[ply%2].fen,...ply?{san:'Nf3'}:{}}));
  report(c,{positions,summary:'Legal replay. No engine search.',coverage:{method:'legal-replay-only'}});
  assert.equal(n.source.textContent,'Legal replay · No engine search');assert.equal(n.evaluation.hidden,true);assert.equal(n.perspective.hidden,true);
  assert.equal(n.timeline.children.length,12);assert.equal(n.timelineRange.textContent,'1–12 of 321');assert.equal(n.timelineEarlier.disabled,true);
  n.timelineLater.listeners.click();assert.equal(n.timelineRange.textContent,'13–24 of 321');assert.match(n.step.textContent,/13 \/ 321/);
  n.last.listeners.click();assert.equal(n.timeline.children.length,9);assert.equal(n.timelineRange.textContent,'313–321 of 321');assert.equal(n.timelineLater.disabled,true);
  const active=n.timeline.children.at(-1);active.focus();let prevented=false;
  n.review.listeners.keydown({key:'Home',preventDefault(){prevented=true;},target:active});
  assert.equal(prevented,true);assert.equal(n.timelineRange.textContent,'1–12 of 321');assert.equal(c.document.activeElement,n.timeline.children[0]);
  n.review.listeners.keydown({key:'End',preventDefault(){},target:n.timeline.children[0]});
  assert.equal(n.timelineRange.textContent,'313–321 of 321');assert.equal(c.document.activeElement,n.timeline.children.at(-1));
  n.timelineEarlier.listeners.click();assert.equal(n.timelineRange.textContent,'301–312 of 321');assert.match(n.step.textContent,/301 \/ 321/);
  n.first.listeners.click();assert.equal(n.timelineRange.textContent,'1–12 of 321');
});

test('sender, origin, errors and malformed replay positions fail closed',()=>{
  const c=mount(),n=c.nodes;
  const initId=c.sent[0].message.id;
  c.receive({id:initId,result:{protocolVersion:'2026-01-26'}},{});
  assert.equal(c.sent.length,1);
  connect(c);
  report(c,result,'https://unexpected.example');
  assert.equal(n.board.children.length,0);
  report(c,{positions:[{ply:0,fen:'8/8/8/8/8/8/8/8 w - - 0 1'}]});
  assert.match(n.status.textContent,/No valid/);
  assert.equal(n.review.hidden,true);
  report(c,{positions:[result.positions[0],result.positions[0]]});
  assert.match(n.status.textContent,/No valid/);
  c.receive({method:'ui/notifications/tool-result',params:{isError:true,content:[{text:'untrusted error'}]}});
  assert.match(n.status.textContent,/could not be completed/);
  assert.ok(!n.status.textContent.includes('untrusted'));
});

test('one-position practice has actionable copy and never inserts answer-bearing fields',()=>{
  const c=mount(),n=c.nodes;
  connect(c);
  report(c,{
    exerciseId:'ex-123', goal:'mate-in-one',engine:'ENGINE_SENTINEL',summary:'SOLUTION_SENTINEL',
    positions:[{...result.positions[0],san:'ANSWER_SENTINEL',
      evaluation:{label:'EVAL_SENTINEL',perspective:'POV_SENTINEL'},variation:['LINE_SENTINEL']}],
  });
  assert.equal(n.title.textContent,'Practice');
  assert.equal(n.board.children.length,64);
  assert.equal(n.move.textContent,'Your turn');
  assert.equal(n.evaluation.textContent,'Find mate in one move.');
  assert.match(n.practiceHint.textContent,/Tell your assistant/);
  assert.equal(n.timeline.hidden,true);
  assert.equal(n.timeline.children.length,0);
  assert.equal(n.first.hidden,true);
  assert.equal(n.source.hidden,true);
  assert.equal(n.summary.textContent,'');
  assert.equal(n.variation.children.length,0);
  report(c,{...result,exerciseId:'ex-123'});
  assert.equal(n.review.hidden,true);
  report(c,result);
  assert.equal(n.title.textContent,'Game replay');
  assert.equal(n.first.hidden,false);
  assert.equal(n.practiceHint.hidden,true);
  assert.equal(n.timeline.children.length,2);
});

test('training opens at latest position, directs play to chat and preserves replay without exposing analysis',()=>{
  const c=mount(),n=c.nodes;
  connect(c);
  const game={
    mode:'human-vs-stockfish',phase:'white-to-move',engine:'Stockfish 19',
    positions:[...result.positions,{ply:2,san:'e5',fen:'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',variation:['Nf3'],evaluation:{label:'NO_SCORE'}}],
  };
  report(c,game);
  assert.equal(n.title.textContent,'Training game');
  assert.equal(n.source.textContent,'You play White · Opponent: Stockfish 19');
  assert.equal(n.move.textContent,'1… e5');
  assert.equal(n.evaluation.textContent,'Your turn');
  assert.equal(n.timelineLabel.textContent,'Move history');
  assert.match(n.practiceHint.textContent,/next move in chat/);
  assert.equal(n.variation.children.length,0);
  n.first.listeners.click();
  assert.equal(n.move.textContent,'Start');
  assert.equal(n.evaluation.textContent,'Earlier position');
  assert.match(n.practiceHint.textContent,/latest position/);
  n.last.listeners.click();
  assert.equal(n.evaluation.textContent,'Your turn');
  assert.equal(c.sent.some(x=>x.message.method==='tools/call'),false);
  for(const [phase,headline] of [['finished','Game complete'],['limit-reached','Training limit reached']]){
    report(c,{...game,phase});
    assert.equal(n.evaluation.textContent,headline);
    assert.match(n.step.textContent,/Final position/);
    assert.doesNotMatch(n.practiceHint.textContent,/your next move/);
  }
  report(c,{...game,positions:result.positions});
  assert.equal(n.review.hidden,true); // live play must be at White's turn
});

const settle=()=>new Promise(resolve=>setImmediate(resolve));
const square=(c,coord)=>c.nodes.board.children.find(x=>x.attrs['aria-label']?.startsWith(coord+','));
const checkTurn=(c,from,to)=>{
  square(c,from).listeners.click();square(c,to).listeners.click();
  return c.nodes.submitMove.listeners.click();
};
test('keyboard and tap choose a move, single-flight practice grading hides the answer and protects the RPC response',async()=>{
  const c=mount(),n=c.nodes;
  connect(c,{serverTools:{},openLinks:{}});
  report(c,{exerciseId:'ex-123',goal:'Deliver checkmate in one move.',positions:[{ply:0,fen:'7k/8/5KQ1/8/8/8/8/8 w - - 0 1'}]});
  assert.equal(n.evaluation.textContent,'Deliver checkmate in one move.');
  assert.equal(n.board.children.filter(x=>x.tabIndex===0).length,1);
  square(c,'g6').listeners.focus();
  let prevented=false;
  square(c,'g6').listeners.keydown({key:'ArrowUp',preventDefault(){prevented=true;},stopPropagation(){}});
  assert.equal(prevented,true);assert.equal(c.document.activeElement,square(c,'g7'));
  const attempt=checkTurn(c,'g6','g7');
  n.submitMove.listeners.click();
  const calls=c.sent.filter(x=>x.message.method==='tools/call');
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].message.params)),{name:'check_practice_move',arguments:{exerciseId:'ex-123',move:'g6g7'}});
  const answer={id:calls[0].message.id,result:{structuredContent:{exerciseId:'ex-123',move:'g6g7',correct:true,playedSan:'Qg7#',feedback:'ANSWER_SENTINEL'}}};
  c.receive(answer,undefined,'https://wrong.example');
  assert.equal(n.submitMove.textContent,'Checking…');
  c.receive(answer);await attempt;
  assert.equal(n.moveStatus.textContent,'Qg7# is correct. Goal met.');
  assert.equal(n.variation.children.length,0);
  const link=n.repository.listeners.click({preventDefault(){}});
  const linkCall=c.sent.at(-1);
  assert.equal(linkCall.message.method,'ui/open-link');
  assert.equal(linkCall.message.params.url,'https://github.com/omnmlr/open-chess');
  c.receive({id:linkCall.message.id,result:{}});await link;
  assert.equal(n.linkStatus.hidden,true);
});
test('promotion requires an explicit piece, and failure never leaks untrusted text',async()=>{
  const c=mount(),n=c.nodes;
  connect(c,{serverTools:{}});
  report(c,{exerciseId:'ex-promote',goal:'Promote a pawn to a knight on this move.',positions:[{ply:0,fen:'8/P6k/8/8/8/8/8/3K4 w - - 0 1'}]});
  square(c,'a7').listeners.click();square(c,'a8').listeners.click();
  assert.equal(n.promotion.hidden,false);assert.equal(n.submitMove.disabled,true);
  n.knight.listeners.change();
  const attempt=n.submitMove.listeners.click();
  const call=c.sent.at(-1);
  assert.equal(call.message.params.arguments.move,'a7a8n');
  c.receive({id:call.message.id,result:{isError:true,content:[{text:'INJECTION_SENTINEL'}]}});
  await attempt;
  assert.match(n.moveStatus.textContent,/couldn’t be completed/);
  assert.doesNotMatch(n.moveStatus.textContent,/INJECTION_SENTINEL/);
  assert.equal(n.submitMove.disabled,false); // legal retry; no duplicated call
});
test('training accepts only the exact legal history prefix and the submitted move from the tool',async()=>{
  const c=mount(),n=c.nodes;
  connect(c,{serverTools:{}});
  const started={mode:'human-vs-stockfish',phase:'white-to-move',moves:['e2e4','e7e5'],positions:[
    result.positions[0],{...result.positions[1],uci:'e2e4'},
    {ply:2,san:'e5',uci:'e7e5',fen:'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'},
  ]};
  report(c,started);
  let play=checkTurn(c,'g1','f3'),action=c.sent.at(-1).message;
  assert.equal(action.method,'tools/call');
  assert.deepEqual(JSON.parse(JSON.stringify(action.params)),{name:'play_training_turn',arguments:{moves:['e2e4','e7e5'],move:'g1f3',permitted:true}});
  const advanced={...started,moves:[...started.moves,'g1f3','b8c6'],positions:[...started.positions,
    {ply:3,san:'Nf3',uci:'g1f3',fen:'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'},
    {ply:4,san:'Nc6',uci:'b8c6',fen:'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'},
  ]};
  c.receive({id:action.id,result:{structuredContent:{...advanced,positions:[{...result.positions[0],fen:result.positions[1].fen},...advanced.positions.slice(1)]}}});
  await play;
  assert.equal(n.move.textContent,'1… e5');
  play=n.submitMove.listeners.click();action=c.sent.at(-1).message;
  c.receive({id:action.id,result:{structuredContent:advanced}});
  await play;
  assert.equal(n.move.textContent,'2… Nc6');assert.equal(n.moveStatus.textContent,'You played Nf3. Stockfish played Nc6.');
  n.first.listeners.click();assert.equal(n.moveEntry.hidden,true);
  assert.equal(n.board.children.filter(x=>x.tag==='button').length,0);
  n.last.listeners.click();assert.equal(n.moveEntry.hidden,false);assert.equal(n.variation.children.length,0);
});
test('legacy ChatGPT runtime can grade a move if a standard tool bridge is absent',async()=>{
  const calls=[];
  const toolOutput={exerciseId:'ex-legacy',goal:'mate',positions:[{ply:0,fen:'7k/8/5KQ1/8/8/8/8/8 w - - 0 1'}]};
  const host={toolOutput,theme:'light',callTool:async(name,args)=>{
    calls.push({name,args});return {structuredContent:{...args,correct:true,playedSan:'Qg7#'}};
  }};
  const c=mount(host);
  const attempt=checkTurn(c,'g6','g7');
  await attempt;await settle();
  assert.equal(calls[0]?.name,'check_practice_move');
  assert.match(c.nodes.moveStatus.textContent,/correct/);
  assert.equal(c.sent.some(x=>x.message.method==='tools/call'),false);
  c.window['openai:set_globals']();assert.match(c.nodes.moveStatus.textContent,/correct/);
});

test('opening reference is not presented as engine analysis; named continuations appear at the end',()=>{
  const c=mount(),n=c.nodes;
  connect(c,{serverTools:{}});
  report(c,{...result,mode:'opening-reference',opening:{eco:'B20',name:'Sicilian Defense'},alternatives:[{san:'Nf3'}]});
  assert.equal(n.title.textContent,'Sicilian Defense');
  assert.equal(n.source.textContent,'Lichess opening reference · B20');
  assert.equal(n.evaluation.hidden,true);
  assert.equal(n.perspective.hidden,true);
  assert.equal(n.moveEntry.hidden,true);
  assert.equal(n.openingLine.hidden,true);
  assert.equal(n.line.hidden,true);
  n.last.listeners.click();
  assert.equal(n.openingLine.hidden,false);assert.equal(n.openingMoves.children[0].textContent,'Nf3');
  assert.equal(n.line.hidden,true);
});

test('move comparison separates played move evidence from the engine continuation',()=>{
  const c=mount(),n=c.nodes;
  connect(c,{serverTools:{}});
  report(c,{...result,positions:[{...result.positions[0],evaluation:{label:'+0.20',perspective:'White'},variation:['e4']},result.positions[1]],
    coverage:{method:'same-root-bounded-candidate-comparison'},candidate:{san:'a3',evaluation:{label:'−0.20'},variation:['a3','e5']}});
  assert.equal(n.title.textContent,'Move comparison');
  assert.equal(n.move.textContent,'Before move');
  assert.equal(n.evaluation.textContent,'+0.20');
  assert.match(n.variationLabel.textContent,/replayed on this board/);
  assert.equal(n.playedLabel.textContent,'Played a3 · −0.20');
  assert.equal(n.playedVariation.children[0].textContent,'a3');
  n.next.listeners.click();
  assert.equal(n.playedLine.hidden,true);
  assert.equal(n.moveEntry.hidden,true);
});

test('exact score chart uses one perspective and gaps; arrows are evidence-derived and orientation aware',()=>{
  const c=mount(),n=c.nodes;connect(c);
  const cp=(value,perspective,bound='exact')=>({kind:'cp',value,perspective,bound});
  const rows=[
    {...result.positions[0],evaluation:cp(100,'white')},
    {...result.positions[1],uci:'e2e4',evaluation:cp(-200,'black')},
    {ply:2,san:'e5',uci:'e7e5',fen:'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',evaluation:cp(500,'white','lowerbound')},
    {ply:3,san:'Nf3',uci:'g1f3',fen:'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',evaluation:cp(200,'black')},
  ];
  report(c,{positions:rows,positionStartPly:0,positionEndPly:3,totalPlies:8,nextPly:4});
  assert.equal(n.scoreFill.style.width,'60%');assert.equal(n.chartCoverage.textContent,'3 / 4 scored');
  assert.equal(n.scorePlot.children.filter(x=>x.tag==='path').length,1,'bounded point must break connection');
  assert.match(n.summary.textContent,/Showing plies 0–3 of 8/);
  n.next.listeners.click();
  assert.equal(n.scoreFill.style.width,'70%');
  assert.equal(n.boardOverlay.children.length,2);
  const firstX=n.boardOverlay.children[0].attrs.x1;
  n.flip.listeners.click();assert.notEqual(n.boardOverlay.children[0].attrs.x1,firstX);
  n.toggleArrows.listeners.click();assert.equal(n.boardOverlay.children.length,0);
  n.next.listeners.click();assert.equal(n.scorebar.hidden,true);
  n.last.listeners.click();assert.equal(n.scoreFill.style.width,'30%');
});

test('engine alternatives replay supplied branch positions, not invented moves',()=>{
  const c=mount(),n=c.nodes;connect(c);
  const base=result.positions[0];
  report(c,{positions:[base],alternatives:[
    {uci:'e2e4',san:'e4',score:{kind:'cp',value:20,perspective:'white',bound:'exact'},sanLine:['e4'],positions:[base,{...result.positions[1],uci:'e2e4'}]},
    {uci:'e2e4',san:'e4',score:{kind:'cp',value:1,perspective:'white',bound:'exact'},positions:[result.positions[1],base]},
  ]});
  assert.equal(n.alternatives.hidden,false);
  assert.equal(n.alternativeCards.children.length,2,'invalid root branch rejected');
  n.alternativeCards.children[1].listeners.click();
  assert.equal(n.evaluation.textContent,'+0.20');
  n.next.listeners.click();assert.equal(n.move.textContent,'1. e4');
  assert.match(n.branchNote.textContent,/not the played game/);
  n.alternativeCards.children[0].listeners.click();assert.equal(n.timeline.children.length,1);assert.equal(n.move.textContent,'Start');
});

test('drag chooses candidate without sending and confirms through same server-authoritative action',async()=>{
  const c=mount(),n=c.nodes;connect(c,{serverTools:{}});
  report(c,{exerciseId:'ex-drag',goal:'mate',positions:[{ply:0,fen:'7k/8/5KQ1/8/8/8/8/8 w - - 0 1'}]});
  const from=square(c,'g6'),to=square(c,'g7'),transfer={setData(){}};
  from.listeners.dragstart({preventDefault(){},dataTransfer:transfer});
  let accepted=false;
  to.listeners.dragover({preventDefault(){accepted=true;},dataTransfer:transfer});
  assert.equal(accepted,true);
  to.listeners.drop({preventDefault(){}});
  assert.equal(n.submitMove.disabled,false);
  assert.equal(c.sent.some(x=>x.message.method==='tools/call'),false);
  const pending=n.submitMove.listeners.click(),req=c.sent.at(-1).message;
  assert.equal(req.params.arguments.move,'g6g7');
  c.receive({id:req.id,result:{structuredContent:{move:'g6g7',exerciseId:'ex-drag',correct:true,playedSan:'Qg7#'}}});
  await pending;
  assert.match(n.moveStatus.textContent,/correct/);
});

const token=c=>'oclearn1.'+'A'.repeat(16)+'.'+c+'.'+'B'.repeat(22);
const exercise='a'.repeat(32),nextExercise='b'.repeat(32);
const lesson={kind:'learning-step',session:token('first'),exerciseId:exercise,
  title:'Knight movement',goal:'Choose the square.',positions:[result.positions[0]],
  interaction:{type:'move',canHint:true,canSkip:true},progress:{mode:'beginner',completed:1,total:14,topic:'Piece movement'},
  summary:'Guided lesson'};
test('guided lessons submit move, hint, choice and progress through bound responses; diagnostic hints are hidden',async()=>{
  const c=mount(),n=c.nodes;connect(c,{serverTools:{}});
  report(c,lesson);
  assert.equal(n.lesson.hidden,false);assert.equal(n.lessonTitle.textContent,'Knight movement');assert.equal(n.lessonProgress.textContent,'1 / 14 complete');
  assert.equal(n.positionInfo.hidden,true);assert.equal(n.board.children.length,64);
  let pending=n.lessonHintButton.listeners.click(),req=c.sent.at(-1).message;
  assert.deepEqual(JSON.parse(JSON.stringify(req.params)),{name:'advance_learning',arguments:{session:lesson.session,action:'hint'}});
  const hint={...lesson,session:token('hint'),hint:{text:'Think in an L shape.',highlights:['f3'],arrows:[{from:'g1',to:'f3'}]},actionReceipt:{action:'hint',exerciseId:exercise}};
  c.receive({id:req.id,result:{structuredContent:hint}});await pending;
  assert.equal(n.lessonHint.textContent,'Think in an L shape.');assert.equal(n.boardOverlay.children.length,3);
  pending=checkTurn(c,'g1','f3');req=c.sent.at(-1).message;
  assert.deepEqual(JSON.parse(JSON.stringify(req.params)),{name:'advance_learning',arguments:{session:hint.session,action:'move',move:'g1f3'}});
  const answer={...lesson,session:token('answer'),interaction:{type:'next',canHint:false,canSkip:false},feedback:{message:'Correct.',correct:true},actionReceipt:{action:'move',exerciseId:exercise}};
  c.receive({id:req.id,result:{structuredContent:answer}});await pending;
  assert.equal(n.lessonFeedback.textContent,'Correct.');assert.equal(n.lessonNext.hidden,false);
  pending=n.lessonNext.listeners.click();req=c.sent.at(-1).message;
  const choice={...lesson,session:token('choice'),exerciseId:nextExercise,positions:[],interaction:{type:'choice',choices:[{id:'0',label:'A'},{id:'1',label:'B'}],canHint:true,canSkip:true},
    actionReceipt:{action:'next',exerciseId:exercise}};
  c.receive({id:req.id,result:{structuredContent:choice}});await pending;
  assert.equal(n.boardArea.hidden,true);assert.equal(n.lessonChoices.children.length,2);
  pending=n.lessonChoices.children[0].listeners.click();req=c.sent.at(-1).message;
  c.receive({id:req.id,result:{structuredContent:{...choice,session:token('wrong'),actionReceipt:{action:'answer',exerciseId:exercise}}}});await pending;
  assert.match(n.lessonStatus.textContent,/could not be completed/);
  assert.equal(n.lessonChoices.children.length,2);
  report(c,{...lesson,progress:{...lesson.progress,mode:'diagnostic'},hint:{text:'ANSWER_SENTINEL',highlights:['f3']},feedback:{correct:true,message:'Response recorded.'}});
  assert.equal(n.lessonHint.hidden,true);assert.equal(n.lessonHintButton.hidden,true);assert.equal(n.boardOverlay.children.length,0);
  // Terminal and diagnostic-transition steps intentionally have no current exercise.
  report(c,{...lesson,exerciseId:null,positions:[],interaction:{type:'complete'},title:'Learning session complete',nextSteps:['Try another exercise.']});
  assert.equal(n.lessonTitle.textContent,'Learning session complete');assert.equal(n.boardArea.hidden,true);
});

test('adaptive training preserves origin, difficulty, black orientation and submitted move',async()=>{
  const c=mount(),n=c.nodes;connect(c,{serverTools:{}});
  const startFen=result.positions[0].fen;
  const begun={kind:'adaptive-training-turn',mode:'stateless-offline-human-v-stockfish',startFen,humanColor:'black',difficulty:'gentle',phase:'black-to-move',
    positions:[result.positions[0],{...result.positions[1],uci:'e2e4'}],moves:['e2e4'],engine:{name:'Stockfish test fixture'}};
  report(c,begun);
  assert.equal(n.flip.attrs['aria-pressed'],'true');assert.match(n.source.textContent,/Black.*gentle/);
  const pending=checkTurn(c,'e7','e5'),req=c.sent.at(-1).message;
  assert.deepEqual(JSON.parse(JSON.stringify(req.params)),{name:'play_adaptive_training_turn',arguments:{startFen,moves:['e2e4'],humanColor:'black',difficulty:'gentle',move:'e7e5',permitted:true}});
  c.receive({id:req.id,result:{structuredContent:{...begun,moves:['e2e4','e7e5','g1f3'],positions:[...begun.positions,
    {ply:2,san:'e5',uci:'e7e5',fen:'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'},
    {ply:3,san:'Nf3',uci:'g1f3',fen:'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'},
  ]}}});await pending;
  assert.match(n.moveStatus.textContent,/You played e5. Stockfish played Nf3./);
  assert.equal(n.moveEntry.hidden,false);
  assert.equal(n.undoTurn.disabled,false);
  n.undoTurn.listeners.click();
  assert.equal(n.timeline.children.length,2);assert.match(n.moveStatus.textContent,/undone/);
  const again=checkTurn(c,'e7','e5'),againReq=c.sent.at(-1).message;
  assert.deepEqual(JSON.parse(JSON.stringify(againReq.params.arguments.moves)),['e2e4']);
  c.receive({id:againReq.id,result:{isError:true}});await again;
});

test('closing a learning widget removes interactive state and prevents further calls',()=>{
 const c=mount(),n=c.nodes;connect(c,{serverTools:{}});
 report(c,lesson);assert.equal(n.lesson.hidden,false);
 c.receive({method:'ui/resource-teardown',id:'close-learning'});
 assert.equal(n.review.hidden,true);assert.equal(n.board.children.length,0);assert.equal(n.lessonChoices.children.length,0);
 n.lessonHintButton.listeners.click();
 assert.equal(c.sent.some(x=>x.message.method==='tools/call'),false);
 report(c,lesson);assert.equal(n.review.hidden,true);
});

const adaptiveClockGame=()=>{
 const startFen=result.positions[0].fen;
 const begun={kind:'adaptive-training-turn',mode:'stateless-offline-human-v-stockfish',startFen,humanColor:'black',difficulty:'gentle',phase:'black-to-move',
  positions:[result.positions[0],{...result.positions[1],uci:'e2e4'}],moves:['e2e4'],engine:{name:'Stockfish test fixture'}};
 const replied={...begun,moves:['e2e4','e7e5','g1f3'],positions:[...begun.positions,
  {ply:2,san:'e5',uci:'e7e5',fen:'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'},
  {ply:3,san:'Nf3',uci:'g1f3',fen:'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'},
 ],engine:{name:'Stockfish test fixture',wallMs:450}};
 return {begun,replied};
};
function configClock(c,inc='0',mode='1'){
 const n=c.nodes;n.clockPreset.value=mode;n.clockIncrement.value=inc;n.clockPreset.listeners.change();return n;
}
test('timed adaptive training consumes monotonic human time, pauses, charges only measured engine and resets at undo',async()=>{
 const c=mount(undefined,{virtualClock:true}),n=c.nodes;connect(c,{serverTools:{}});
 const {begun,replied}=adaptiveClockGame();report(c,begun);
 assert.equal(n.clockPanel.hidden,false);assert.equal(n.clockFaces.hidden,true);assert.equal(n.moveEntry.hidden,false);
 configClock(c,'2');
 assert.equal(n.clockWhite.textContent,'1:00');assert.equal(n.clockBlack.textContent,'1:00');assert.equal(n.moveEntry.hidden,true);
 n.clockStart.listeners.click();c.advance(1200);
 assert.equal(n.clockBlack.textContent,'0:59');assert.equal(n.clockWhite.textContent,'1:00');
 n.clockPause.listeners.click();c.advance(3000);assert.equal(n.clockBlack.textContent,'0:59');assert.equal(n.moveEntry.hidden,true);
 n.clockStart.listeners.click();c.advance(800);assert.equal(n.clockBlack.textContent,'0:58');
 const pending=checkTurn(c,'e7','e5'),req=c.sent.at(-1).message;
 assert.equal(n.clockPause.disabled,true);assert.equal(n.clockReset.disabled,true);assert.equal(n.undoTurn.disabled,true);
 assert.match(n.clockStatus.textContent,/stopped while Stockfish/);
 c.advance(4000);assert.equal(n.clockBlack.textContent,'0:58');assert.equal(n.clockWhite.textContent,'1:00');
 n.clockReset.listeners.click();n.undoTurn.listeners.click();n.submitMove.listeners.click();
 assert.equal(c.sent.filter(x=>x.message.method==='tools/call').length,1);
 c.receive({id:req.id,result:{structuredContent:replied}});await pending;
 assert.equal(n.clockBlack.textContent,'1:00');assert.equal(n.clockWhite.textContent,'1:02');
 assert.match(n.engineTime.textContent,/1 engine replies timed.*450 ms/);
 assert.equal(n.clockPause.disabled,false);
 n.undoTurn.listeners.click();
 assert.equal(n.clockBlack.textContent,'1:00');assert.equal(n.clockWhite.textContent,'1:00');assert.equal(n.moveEntry.hidden,true);
 assert.match(n.clockStatus.textContent,/Both local clocks were reset/);
 n.clockStart.listeners.click();n.first.listeners.click();assert.match(n.clockStatus.textContent,/Paused while replaying/);
 n.last.listeners.click();assert.equal(n.moveEntry.hidden,true);n.clockStart.listeners.click();assert.equal(n.moveEntry.hidden,false);
});
test('local clock flags block move calls and reset explicitly; failed turns or unmeasured engine timing are not invented',async()=>{
 const c=mount(undefined,{virtualClock:true}),n=c.nodes;connect(c,{serverTools:{}});
 const {begun,replied}=adaptiveClockGame();report(c,begun);configClock(c,'3');n.clockStart.listeners.click();c.advance(61000);
 assert.equal(n.clockBlack.textContent,'0:00');assert.match(n.clockStatus.textContent,/Your clock expired/);assert.equal(n.moveEntry.hidden,true);
 n.submitMove.listeners.click();assert.equal(c.sent.some(x=>x.message.method==='tools/call'),false);
 n.clockReset.listeners.click();n.clockStart.listeners.click();c.advance(1500);
 const pending=checkTurn(c,'e7','e5'),req=c.sent.at(-1).message;
 c.advance(2500);c.receive({id:req.id,result:{isError:true}});await pending;
 assert.equal(n.clockBlack.textContent,'0:59');assert.match(n.clockStatus.textContent,/no increment or engine time charged/i);
 const retry=n.submitMove.listeners.click(),req2=c.sent.at(-1).message;
 c.receive({id:req2.id,result:{structuredContent:{...replied,engine:{name:'Stockfish'}}}});await retry;
 assert.equal(n.clockWhite.textContent,'1:00');assert.match(n.engineTime.textContent,/1 unmeasured/);
 assert.match(n.clockStatus.textContent,/Engine duration was not supplied/);assert.equal(n.moveEntry.hidden,true);
 n.clockStart.listeners.click();assert.equal(n.moveEntry.hidden,false);
 report(c,begun);assert.equal(n.clockFaces.hidden,true);assert.equal(n.moveEntry.hidden,false);
});
test('measured local engine flag stops timed play without inventing a rated result; new report clears clocks',async()=>{
 const c=mount(undefined,{virtualClock:true}),n=c.nodes;connect(c,{serverTools:{}});
 const {begun,replied}=adaptiveClockGame();report(c,begun);configClock(c);n.clockStart.listeners.click();
 const pending=checkTurn(c,'e7','e5'),req=c.sent.at(-1).message;
 c.receive({id:req.id,result:{structuredContent:{...replied,engine:{name:'Stockfish',wallMs:60000}}}});await pending;
 assert.equal(n.clockWhite.textContent,'0:00');assert.match(n.clockStatus.textContent,/Engine’s reported run time exhausted/);assert.equal(n.moveEntry.hidden,true);
 assert.equal(n.clockWhiteFace.dataset.flag,'true');assert.equal(n.evaluation.textContent,'Clock expired');
 n.clockReset.listeners.click();
 n.clockPreset.value='custom';n.clockCustom.value='7';n.clockIncrement.value='5';n.clockPreset.listeners.change();
 assert.equal(n.clockBlack.textContent,'7:00');assert.equal(n.clockWhite.textContent,'7:00');
 c.receive({method:'ui/resource-teardown',id:'close'});assert.equal(n.clockPanel.hidden,true);c.advance(999999);
});
test('account read-only lesson has no continuation token or interactive tool calls even with a capable host',()=>{
 const c=mount(),n=c.nodes;connect(c,{serverTools:{}});
 const snapshot={...lesson,readOnly:true,session:undefined};
 report(c,snapshot);
 assert.equal(n.lesson.hidden,false);assert.equal(n.moveEntry.hidden,true);
 assert.equal(n.lessonHintButton.hidden,true);assert.equal(n.lessonSkip.hidden,true);
 assert.match(n.lessonStatus.textContent,/read-only lesson view/);
 n.lessonHintButton.listeners.click();n.submitMove.listeners.click();assert.equal(c.sent.some(x=>x.message.method==='tools/call'),false);
 report(c,{kind:'account-learning-unavailable',readOnly:true,message:'No saved lesson yet.'});
 assert.equal(n.review.hidden,true);assert.equal(n.status.textContent,'No saved lesson yet.');
 report(c,{...snapshot,session:lesson.session});assert.equal(n.review.hidden,true);
});

test('classic teaching replay shows sourced question/explanation at the selected legal position, not engine analysis',()=>{
 const c=mount(),n=c.nodes;connect(c,{serverTools:{}});
 report(c,{kind:'teaching-game',game:{title:'Teaching fixture',event:'Historical event'},source:{title:'Source fixture',url:'https://example.invalid/source'},
  positions:result.positions,highlights:[{ply:1,title:'Control the center',question:'Which pawn moved?',explanation:'e4 controls two central squares.',evidence:{basis:'Replay evidence'}},
    {ply:99,title:'Invalid position',question:'Hidden'}]});
 assert.equal(n.title.textContent,'Teaching game');assert.match(n.source.textContent,/Teaching fixture/);
 assert.equal(n.teachingPanel.hidden,false);assert.equal(n.teachingMoments.children.length,1);
 assert.equal(n.evaluation.hidden,true);assert.equal(n.perspective.hidden,true);assert.equal(n.chartSection.hidden,true);
 n.teachingMoments.children[0].listeners.click();assert.equal(n.move.textContent,'1. e4');
 assert.equal(n.teachingQuestion.textContent,'Which pawn moved?');assert.equal(n.teachingReason.textContent,'e4 controls two central squares.');
 assert.equal(n.teachingExplanation.open,false);assert.match(n.teachingEvidence.textContent,/Replay evidence/);
 assert.equal(n.moveEntry.hidden,true);assert.equal(c.sent.some(x=>x.message.method==='tools/call'),false);
});

test('multi-move teaching challenge displays actual challenge step and newest position',()=>{
 const c=mount(),n=c.nodes;connect(c,{serverTools:{}});
 const snapshot={...lesson,challenge:{type:'play-through-mate',step:2,total:2},positions:[
  result.positions[0],{...result.positions[1],ply:1,san:'e4',uci:'e2e4'},
 ]};
 report(c,snapshot);assert.equal(n.lessonIntro.hidden,false);assert.equal(n.lessonChallenge.textContent,'Play through the mate · Move 2 of 2');
 assert.match(n.positionText.textContent,/pawn e4/);assert.equal(n.board.children.length,64);
});

test('local tablebase training uses its exact dedicated tool, untimed, without a Stockfish claim',async()=>{
 const c=mount(undefined,{virtualClock:true}),n=c.nodes;connect(c,{serverTools:{}});
 const startFen='7k/8/5KQ1/8/8/8/8/8 w - - 0 1',endFen='7k/6Q1/5K2/8/8/8/8/8 b - - 1 1';
 const game={kind:'adaptive-training-turn',mode:'stateless-offline-human-v-tablebase',startFen,humanColor:'white',moves:[],phase:'white-to-move',
  positions:[{ply:0,fen:startFen}],engine:{name:'Local Syzygy endgame sparring'},summary:'Verified offline sparring.'};
 report(c,game);assert.equal(n.clockPanel.hidden,true);assert.equal(n.clockStrip.hidden,true);
 assert.match(n.source.textContent,/Local Syzygy/);assert.doesNotMatch(n.source.textContent,/Stockfish/);
 const pending=checkTurn(c,'g6','g7'),req=c.sent.at(-1).message;
 assert.deepEqual(JSON.parse(JSON.stringify(req.params)),{name:'play_endgame_training_turn',arguments:{startFen,moves:[],humanColor:'white',move:'g6g7',permitted:true}});
 c.receive({id:req.id,result:{structuredContent:{...game,moves:['g6g7'],phase:'finished',positions:[...game.positions,{ply:1,fen:endFen,san:'Qg7#',uci:'g6g7'}],
  trainingFeedback:{message:'Win preserved.'}}}});await pending;
 assert.match(n.moveStatus.textContent,/Win preserved/);assert.doesNotMatch(n.moveStatus.textContent,/Stockfish/);
});
