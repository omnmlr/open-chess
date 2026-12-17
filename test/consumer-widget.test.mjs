import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
const html=readFileSync(new URL('../assets/consumer/review.html',import.meta.url),'utf8');
const js=html.split('<script>')[1].split('</script>')[0];

function mount(openai){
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
  runInNewContext(js,{window,document,setTimeout:()=>1,clearTimeout(){},ResizeObserver:null});
  return {nodes,sent,document,receive,window};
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
