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
  p('Public chess diagnostic','Prepare five public unassisted chess prompts for a separate chat. Give me the packet fields to return for scoring.',
    'make_chess_diagnostic','Return answer-free FEN tasks and a packet digest, without legal-move lists or any model ranking.'),
  p('Answer-hidden practice','Give me one verified beginner mate-in-one practice puzzle. When I tell you my move, grade it without showing the solution first.',
    'start_practice, check_practice_move','Show the goal and position without an answer. After a specific legal move is supplied, report whether it meets the goal.'),
  p('Stockfish training game','Start an unrated offline training game against Stockfish. I will play White: e4.',
    'play_training_turn','Return e4 followed by one legal Black reply, the latest position, and the continuation record without creating a saved match.'),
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
    description:'Review finished chess games, solve verified practice positions, play Stockfish and run small public diagnostics.',
    author:{name:config.publisher.trim()},homepage:links.websiteURL,repository:site,license:'MIT',keywords:['chess','training','analysis'],
    extensions:{'com.openai':{
      interface:{displayName:'OpenChess',shortDescription:summary,developerName:config.publisher.trim(),category:config.category.trim(),
        longDescription:'Review finished chess games, practice verified positions and play unrated training turns against Stockfish. OpenChess returns bounded evidence and a replay board on compatible clients. Run public chess diagnostics without correcting moves. No accounts, private game archives, purchases, or live competitive play.',
        websiteURL:links.websiteURL,supportURL:links.supportURL,privacyPolicyURL:links.privacyPolicyURL,
        termsOfServiceURL:links.termsOfServiceURL,logo:mark,composerIcon:mark,brandColor:'#151518',
        defaultPrompt:['Review a completed chess game','Give me a chess practice position','Play an offline training game']},
      review:{test_cases:{positive:hosts,negative},demo_recording_url:links.demoURL,commerce:false,
        commerce_description:'OpenChess does not sell products or process payments.'},
      publication:{release_notes:'Finished-game review, offline position analysis, verified practice and stateless training play.'},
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
