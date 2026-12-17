import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
const html=readFileSync(new URL('../assets/consumer/review.html',import.meta.url),'utf8');
const js=html.split('<script>')[1].split('</script>')[0];

function mount(){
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
  const window={parent,addEventListener:(_,h)=>{window.message=h;}};
  const receive=(data,source=parent,origin='https://sandbox.example')=>window.message({data:{jsonrpc:'2.0',...data},source,origin});
  runInNewContext(js,{window,document,setTimeout:()=>1,clearTimeout(){},ResizeObserver:null});
  return {nodes,sent,document,receive};
}

const result={
  engine:'Stockfish 19',
  summary:'Practice <img src=x onerror=alert(1)>',
  positions:[
    {ply:0,fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'},
    {ply:1,san:'e4',fen:'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',evaluation:{label:'−0.31',perspective:'Black'},variation:['e5','Nf3']},
  ],
};
function connect(c){
  const id=c.sent[0].message.id;
  c.receive({id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'dark'}}});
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
