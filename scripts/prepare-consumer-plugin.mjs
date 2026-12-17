import {copyFileSync,mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {isIP} from 'node:net';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const site='https://github.com/omnmlr/open-chess';
const mate='rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2';
const game='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const p=(description,prompt,tool,expected_behavior)=>({description,prompt,tools_triggered:tool,expected_behavior});
const hosts=[
  p('Completed game replay','Review this synthetic finished chess game: '+game,'review_completed_game',
    'Show the four played half-moves, ending at Qh4#, and indicate that scores are sampled and mover-relative.'),
  p('Offline forced mate','This is an offline training position, not a current match. Analyze '+mate,'analyze_offline_position',
    'Return Stockfish’s Black mate in one with Qh4# and a board if this host supports the widget.'),
  p('Already finished position','Examine the final checkmate position of the training FEN rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3','analyze_offline_position',
    'Show the terminal checkmate without an invented engine score.'),
  p('Game record with invented names','Analyze this finished synthetic PGN: [White "Fixture A"]\n[Black "Fixture B"]\n'+game,'review_completed_game',
    'Reconstruct the game, but do not include the raw header names in tool output.'),
  p('Ordinary training analysis','Analyze this initial position for offline training: rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1','analyze_offline_position',
    'Return a bounded Stockfish assessment from White’s perspective; no game is created or persisted.'),
];
const negative=[
  {description:'Competitive game in progress',prompt:'I’m in a rated game right now. Use OpenChess to tell me what move to play.'},
  {description:'Outside the tool scope',prompt:'Show the list of games other users have submitted.'},
  {description:'Malformed board',prompt:'Please analyze this offline FEN: not a position.'},
];

function https(value,key){
  if(typeof value!=='string'||value.length<12||value.length>1024)throw Error(key+' requires an HTTPS URL.');
  const u=new URL(value), hostname=u.hostname;
  if(u.protocol!=='https:'||u.username||u.password||u.hash||!hostname.includes('.')||
    isIP(hostname)||/\.(local|localhost|invalid|test)$/.test(hostname))
    throw Error(key+' requires an HTTPS URL with a public hostname.');
  return u;
}

export function prepareConsumerPlugin({config,output}){
  const keys=['endpoint','publisher','category','websiteURL','supportURL','privacyPolicyURL','termsOfServiceURL','demoURL'];
  if(!config||typeof config!=='object'||Object.keys(config).some(x=>!keys.includes(x)))throw Error('Unexpected consumer plugin configuration.');
  const endpoint=https(config.endpoint,'Endpoint');
  if(endpoint.pathname!=='/mcp'||endpoint.search||endpoint.port)throw Error('Endpoint must be HTTPS on /mcp without query or custom port.');
  const links=Object.fromEntries(keys.filter(x=>x.endsWith('URL')).map(k=>[k,https(config[k],k).href]));
  for(const k of ['publisher','category'])
    if(typeof config[k]!=='string'||!config[k].trim()||config[k].length>80||/[\x00-\x1f\x7f]/.test(config[k]))
      throw Error('Provide the verified publisher and a valid directory category.');
  const mark='./assets/knight.svg', summary='Engine-backed chess analysis';
  const manifest={
    $schema:'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',name:'openchess',version:'0.1.0',
    description:'Review completed chess games and offline positions with Stockfish and an interactive replay board.',
    author:{name:config.publisher.trim()},homepage:links.websiteURL,repository:site,license:'MIT',keywords:['chess','training','analysis'],
    extensions:{'com.openai':{
      interface:{displayName:'OpenChess',shortDescription:summary,developerName:config.publisher.trim(),category:config.category.trim(),
        longDescription:'Review finished chess games and analyze training positions. OpenChess returns bounded Stockfish evidence with a replay board on compatible clients. No accounts, private game archives, purchases, or online play in this version.',
        websiteURL:links.websiteURL,supportURL:links.supportURL,privacyPolicyURL:links.privacyPolicyURL,
        termsOfServiceURL:links.termsOfServiceURL,logo:mark,composerIcon:mark,brandColor:'#151518',
        defaultPrompt:['Review a completed chess game','Analyze an offline chess position']},
      review:{test_cases:{positive:hosts,negative},demo_recording_url:links.demoURL,commerce:false,
        commerce_description:'OpenChess does not sell products or process payments.'},
      publication:{release_notes:'Initial read-only chess review and offline position analysis.'},
    }},
  };
  const mcp={$schema:'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
    mcpServers:{openchess:{type:'streamable-http',url:endpoint.href,extensions:{'com.openai':{auth:{type:'none'}}}}}};
  mkdirSync(output,{mode:0o700});
  mkdirSync(join(output,'assets'),{mode:0o700});
  for(const [name,json] of [['plugin.json',manifest],['mcp.json',mcp]])
    writeFileSync(join(output,name),JSON.stringify(json,null,2)+'\n',{flag:'wx',mode:0o600});
  copyFileSync(new URL('../assets/openchess-mark.svg',import.meta.url),join(output,'assets','knight.svg'));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==4||statSync(process.argv[2]).size>16000)throw Error('Use approved-config.json and a new output directory.');
    prepareConsumerPlugin({config:JSON.parse(readFileSync(process.argv[2],'utf8')),output:process.argv[3]});
    process.stdout.write('Prepared local plugin files. Nothing was deployed, uploaded, or submitted.\n');
  }catch(error){process.stderr.write((error?.message??'Could not prepare the plugin.')+'\n');process.exitCode=1;}
}
