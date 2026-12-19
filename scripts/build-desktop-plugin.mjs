import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const checkout = fileURLToPath(new URL('../', import.meta.url));
const schemaRoot = 'https://agent-plugins.org/schemas/1.0.0/';
const fixedFiles = new Set(['package.json','package-lock.json','LICENSE','THIRD_PARTY.md','README.md','SECURITY.md']);
const safeRel = name => name.split('/').every(part => /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(part));
const keep = name => safeRel(name) && (fixedFiles.has(name) ||
  /^(?:src|bin)\/[A-Za-z0-9/_.-]+\.mjs$/.test(name) ||
  /^data\/[A-Za-z0-9/_.-]+\.(?:json|b64|txt|csv|tsv|md)$/.test(name) ||
  /^(?:skills\/openchess|docs)\/[A-Za-z0-9/_.-]+\.md$/.test(name));
const sha = b => createHash('sha256').update(b).digest('hex');
const plain = x => JSON.stringify(x,null,2)+'\n';

function run(command,args,{cwd,env,bytes=false,timeout=60000}={}) {
  const r=spawnSync(command,args,{cwd,env,timeout,encoding:bytes?null:'utf8',maxBuffer:16*1024*1024,
    shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
  if(r.status!==0) {
    const detail=bytes?'':r.stderr?.split('\n').filter(Boolean).at(-1);
    throw Error([command+' did not complete',r.error?.code,detail].filter(Boolean).join(': '));
  }
  return r.stdout;
}
function contained(parent,child) {
  const rel=relative(parent,child);
  return !rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep));
}
function npmInvocation() {
  if(process.platform!=='win32')return ['npm',[]];
  const cli=join(dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
  if(!existsSync(cli))throw Error('Windows build requires the bundled npm CLI next to the official Node installation.');
  return [process.execPath,[cli]];
}
function template(root,name) {
  const path=join(root,name);
  if(!lstatSync(path).isFile())throw Error('Plugin template must be a regular file: '+name);
  return readFileSync(path);
}
function walk(root,here='',out=[]) {
  for(const dirent of readdirSync(join(root,here),{withFileTypes:true})) {
    const rel=here?here+'/'+dirent.name:dirent.name;
    if(dirent.isDirectory())walk(root,rel,out);
    else if(dirent.isFile())out.push(rel);
    else throw Error('Nonregular file in plugin bundle.');
  }
  return out;
}
function write(root,name,data) {
  const path=join(root,name);
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,data,{flag:'wx'});
}

export function buildDesktopPlugin({sourceRoot=checkout,output,cache,templateRoot=join(checkout,'plugins','openchess')}={}) {
  if(typeof output!=='string'||!output)throw new TypeError('Supply a new local marketplace output directory.');
  const source=realpathSync(sourceRoot);
  const repo=realpathSync(run('git',['rev-parse','--show-toplevel'],{cwd:source}).trim());
  const desired=resolve(output);
  const target=join(realpathSync(dirname(desired)),relative(dirname(desired),desired));
  if(contained(repo,target))throw Error('Output must be outside the source checkout.');
  const commit=run('git',['rev-parse','--verify','HEAD^{commit}'],{cwd:repo}).trim();
  if(!/^[0-9a-f]{40,64}$/.test(commit))throw Error('Source must be a committed Git checkout.');
  const entries=run('git',['ls-tree','-r','-z',commit],{cwd:repo}).split('\0').filter(Boolean);
  const files=entries.map(line=>{
    const m=/^(\d+) blob ([0-9a-f]+)\t(.+)$/s.exec(line);
    return m&&keep(m[3])?{mode:m[1],oid:m[2],path:m[3]}:null;
  }).filter(Boolean);
  if(files.some(x=>!['100644','100755'].includes(x.mode)))throw Error('Plugin runtime cannot use source symlinks.');
  for(const name of ['package.json','package-lock.json','bin/openchess.mjs','src/service.mjs',
    'skills/openchess/SKILL.md','LICENSE','THIRD_PARTY.md']) {
    if(!files.some(x=>x.path===name))throw Error('Committed source is missing required file: '+name);
  }
  const manifest=JSON.parse(template(templateRoot,'plugin.json'));
  const mcp=JSON.parse(template(templateRoot,'mcp.json'));
  if(manifest.$schema!==schemaRoot+'plugin.schema.json'||manifest.name!=='openchess'||
    mcp.$schema!==schemaRoot+'mcp.schema.json'||!mcp.mcpServers?.openchess||
    Object.keys(mcp.mcpServers).length!==1)throw Error('Unexpected OpenChess plugin templates.');
  const local={type:'stdio',command:'node',args:['${PLUGIN_ROOT}/bin/openchess.mjs','mcp'],cwd:'${PLUGIN_ROOT}'};
  if(JSON.stringify(mcp.mcpServers.openchess)!==JSON.stringify(local))
    throw Error('Plugin MCP launch command must be the exact packaged OpenChess stdio entry.');

  mkdirSync(target,{mode:0o700}); // Exclusive: does not clobber an existing folder.
  try {
    const plugin=join(target,'plugins','openchess');
    for(const file of files)write(plugin,file.path,run('git',['cat-file','blob',file.oid],{cwd:repo,bytes:true}));
    const version=JSON.parse(readFileSync(join(plugin,'package.json'),'utf8')).version;
    if(typeof version!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/.test(version))
      throw Error('Committed package must declare a semantic version.');
    write(plugin,'plugin.json',plain({...manifest,version}));
    write(plugin,'mcp.json',plain(mcp));
    for(const icon of ['knight.svg','knight-dark.svg'])
      write(plugin,'assets/'+icon,template(templateRoot,'assets/'+icon));
    const installedCache=resolve(cache??join(homedir(),'.npm'));
    if(contained(target,installedCache))throw Error('Supply an npm cache outside the new package folder.');
    const pkgNpm=join(target,'npm-isolated-empty');
    mkdirSync(pkgNpm);
    write(pkgNpm,'user.npmrc','');write(pkgNpm,'global.npmrc','');
    const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^npm_|^NODE_(?:OPTIONS|PATH)$/i.test(key)));
    const [command,prefix]=npmInvocation();
    run(command,[...prefix,'ci','--offline','--omit=dev','--ignore-scripts','--no-audit','--no-fund','--bin-links=false',
      '--cache',installedCache,'--userconfig',join(pkgNpm,'user.npmrc'),'--globalconfig',join(pkgNpm,'global.npmrc')],
      {cwd:plugin,env,timeout:120000});
    rmSync(pkgNpm,{recursive:true});
    write(plugin,'BUILD-INFO.json',plain({format:1,repository:'https://github.com/omnmlr/open-chess',
      commit,version,platform:process.platform,arch:process.arch,node:process.versions.node,
      lockSha256:sha(readFileSync(join(plugin,'package-lock.json')))}));
    const checks=walk(plugin).sort().map(path=>sha(readFileSync(join(plugin,path)))+'  '+path).join('\n')+'\n';
    write(plugin,'SHA256SUMS',checks);
    write(target,'.agents/plugins/marketplace.json',plain({
      name:'openchess-local',interface:{displayName:'OpenChess local preview'},
      plugins:[{name:'openchess',source:{source:'local',path:'./plugins/openchess'},
        policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Productivity'}],
    }));
    return {output:target,pluginDirectory:plugin,sourceCommit:commit,version,
      mcp:'stdio',checksumsSha256:sha(checks),desktopInstalled:false};
  }catch(error){
    rmSync(target,{recursive:true,force:true});
    throw error;
  }
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {
    const [output,...options]=process.argv.slice(2);
    const params={output};
    if(!output||output.startsWith('--')||options.length%2)throw Error('Usage: node scripts/build-desktop-plugin.mjs NEW_OUTPUT [--source CHECKOUT] [--cache NPM_CACHE]');
    for(let i=0;i<options.length;i+=2) {
      const key={'--source':'sourceRoot','--cache':'cache'}[options[i]];
      if(!key||Object.hasOwn(params,key)||!options[i+1]||options[i+1].startsWith('--'))throw Error('Unknown, empty or repeated builder option.');
      params[key]=options[i+1];
    }
    console.log(plain(buildDesktopPlugin(params)).trimEnd());
  }catch(error){
    console.error(error.message);
    process.exitCode=1;
  }
}
