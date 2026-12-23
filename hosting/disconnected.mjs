// Air-gapped packaging only. No account, cloud calls, or network refreshes.
import {spawnSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {createHash} from 'node:crypto';
import {dirname,resolve,join} from 'node:path';
import {lstat,mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {agentSettings} from '../public/agent-settings.mjs';
import {scienceFrameHash} from '../public/science-python-lock.mjs';
import {archivedTables,copyData,files,index,inspectData,readSmall,shaFile,writeJSON} from './disconnected-pack.mjs';
import {preview} from './preview.mjs';

const providers=['webmcp','relay','bridge','ollama','lmstudio','vllm','openai','a2a'];
const grants=['read','write','run','export'];
function privateOrigin(value){
  let u;
  try{u=new URL(value)}catch{return false}
  if(typeof value!=='string'||u.origin!==value)return false;
  const h=u.hostname;
  if(['localhost','127.0.0.1'].includes(h))return ['http:','https:'].includes(u.protocol);
  if(u.protocol!=='https:')return false;
  return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)\d+(?:\.\d+)+$/.test(h)||
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:internal|lan|local|home\.arpa)$/.test(h)||
    /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/.test(h);
}

export function offlinePolicy(input={}){
  const p={...agentSettings,offline:true,allowedOrigins:[],...input};
  const subset=(a,valid)=>Array.isArray(a)&&a.every(v=>valid.includes(v));
  if(!input||Array.isArray(input)||typeof input!=='object'||Object.keys(input).some(k=>!Object.hasOwn(agentSettings,k))||
    p.offline!==true||!Array.isArray(p.allowedOrigins)||!p.allowedOrigins.every(privateOrigin)||
    !Number.isSafeInteger(p.auditLimit)||p.auditLimit<0||typeof p.requireToken!=='boolean'||typeof p.allowSharing!=='boolean'||
    !['analyst','observer','operator'].includes(p.role)||!subset(p.maxGrants,grants)||p.providers!==null&&!subset(p.providers,providers))
    throw Error('Invalid offline AI settings. Only explicit private HTTPS or loopback origins are allowed. Do not put credentials here.');
  p.allowedOrigins=[...new Set(p.allowedOrigins)];
  if(!p.serviceUrls||typeof p.serviceUrls!=='object'||Array.isArray(p.serviceUrls))throw Error('Invalid service URLs.');
  for(const [provider,raw] of Object.entries(p.serviceUrls)){
    const url=new URL(raw);
    if(!providers.includes(provider)||['bridge','webmcp'].includes(provider)||typeof raw!=='string'||
      !p.allowedOrigins.includes(url.origin)||url.username||url.password||url.search||url.hash)
      throw Error('Use a service URL without credentials at an explicitly approved origin.');
  }
  p.providers=(p.providers??providers).filter(v=>v==='webmcp'||(v==='bridge'
    ?p.allowedOrigins.includes('http://127.0.0.1:4174'):p.allowedOrigins.length>0));
  return p;
}

// Exact loopback endpoints only. Managed installations keep their own policy,
// including the no-network default. No service is contacted during startup.
export function personalPolicy(){
  return offlinePolicy({allowedOrigins:[
    ...[11434,1234,8000].flatMap(port=>['localhost','127.0.0.1'].map(h=>'http://'+h+':'+port)),
    'http://127.0.0.1:4174'
  ]});
}

export function policies(html,policy){
  // Import maps need a script hash. Do not relax the whole script policy.
  const map=html.match(/<script type="importmap">([\s\S]*?)<\/script>/)?.[1];
  if(!map)throw Error('Missing module import map');
  const hash=createHash('sha256').update(map.replaceAll('\r\n','\n')).digest('base64');
  const network=policy.allowSharing&&policy.maxGrants.includes('read')&&policy.providers.some(v=>v!=='webmcp');
  const ai=network?policy.allowedOrigins.flatMap(o=>policy.providers.includes('relay')?[o,o.replace(/^http/,'ws')]:[o]):[];
  const base="default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'self'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'";
  return {
    document:base+" 'sha256-"+hash+"' '"+scienceFrameHash+"'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-src 'self' blob:; media-src 'self' blob:; connect-src 'self' blob: data:"+ai.map(o=>' '+o).join(''),
    worker:base+"; connect-src 'self' blob: data:",
    sandbox:"default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'none'",
  };
}

export function caddy(policy){
  return [
    '{','  admin off','  skip_install_trust','  auto_https disable_redirects','}',
    'https://{$NSS_HOST:nebula.internal} {','  tls internal','  root * ./www',
    '  rewrite /inspect /inspect.html',
    '  rewrite /science-python-frame /science-python-frame.html',
    '  @sandbox path /extension-worker.mjs /inspection-worker.mjs',
    '  @modules {','    path *.js *.mjs','    not path /extension-worker.mjs /inspection-worker.mjs','  }',
    '  @documents not path *.js *.mjs',
    '  header {','    Referrer-Policy "no-referrer"','    X-Content-Type-Options "nosniff"',
    '    X-DNS-Prefetch-Control "off"','    Permissions-Policy "geolocation=(), camera=(), microphone=()"',
    '    Cache-Control "no-cache, must-revalidate"','  }',
    '  header @documents Content-Security-Policy "'+policy.document+'"',
    '  header @modules Content-Security-Policy "'+policy.worker+'"',
    '  header @sandbox Content-Security-Policy "'+policy.sandbox+'"',
    '  @esm path *.mjs','  header @esm Content-Type "text/javascript; charset=utf-8"',
    '  file_server','}',''
  ].join('\n');
}

const fingerprint=/^[a-f0-9]{64}$/;
async function createDestination(target){
  const dir=resolve(target);
  await mkdir(dirname(dir),{recursive:true});
  await mkdir(dir); // Fresh version only. No in-place changes or file removal.
  return dir;
}
async function readJSON(root,key){
  return JSON.parse(await readSmall(root,key));
}
function offlineHTML(source){
  return source.replaceAll('href="http://127.0.0.1:4173/?studio=','href="/?studio=')
    .replace(/\shref=(["'])((?:https?:)?\/\/.*?)\1/gi,' data-source-url=$1$2$1')
    .replace(/<p>Loading the site and live data contacts.*?<\/p>/,'<p>Offline edition. Maps, catalogs and weather come from this installation. Only explicitly enabled AI services may receive data after authorization. External source links are disabled.</p>')
    .replace(/<p>The hosted edition uses Cloudflare Pages.*?<\/p>/,'')
    .replace(/<p>Choosing <strong>Use device.*?<\/p>/,'<p>Enter an approximate location manually. Device location services are disabled.</p>');
}

export async function assemble({out,policy,personal,pack,digest}){
  if(personal&&policy!==undefined)throw Error('Choose a personal bundle or a managed policy, never both.');
  const settings=personal?personalPolicy():offlinePolicy(policy?JSON.parse(await readFile(policy,'utf8')):{});
  if(pack&&!fingerprint.test(digest)||!pack&&digest)throw Error('Install a transferred pack with --pack DIRECTORY --digest TRUSTED_SHA256');
  const from=pack&&resolve(pack);
  if(from)await verify(from,digest,'data');
  const dir=await createDestination(out),root=join(dir,'www');
  const stage=spawnSync(process.execPath,['--max-old-space-size=192','hosting/static.mjs','--disconnected-stage',root],
    {windowsHide:true,stdio:'inherit'});
  if(stage.error||stage.status!==0)throw stage.error??Error('Static export failed');
  if(from)await copyData(from,root);
  else await archivedTables(root);
  const {summary,tileRows,cloud}=await inspectData(root);
  const stamp=new Date().toISOString();
  const source=await readSmall(root,'index.html');
  const headers=policies(source,settings);
  const mode=await readSmall(root,'site-mode.mjs');
  if(!mode.includes('DISCONNECTED = false')||!mode.includes('offlineCloud = null')||!mode.includes("feedOrigin = "+JSON.stringify('')))throw Error('Unexpected static configuration');
  await writeFile(join(root,'site-mode.mjs'),mode.replace('DISCONNECTED = false','DISCONNECTED = true')
    .replace('offlineCloud = null','offlineCloud = '+JSON.stringify(cloud)));
  await writeFile(join(root,'agent-settings.mjs'),'export const agentSettings='+JSON.stringify(settings)+';\n');
  await writeJSON(root,'feeds/config.json',{...await readJSON(root,'feeds/config.json'),imagery:'pack',tileRows});
  await writeJSON(root,'feeds/revision.json',await shaFile(join(root,'feeds/catalog.json')));
  await writeJSON(root,'feeds/pack.json',{schema:1,createdAt:stamp,pack:digest??'bundled',...summary});
  await writeJSON(dir,'headers.json',headers);
  await writeFile(join(dir,'Caddyfile'),caddy(headers));
  await writeFile(join(root,'_headers'),[
    '/*','  Content-Security-Policy: '+headers.document,'  X-DNS-Prefetch-Control: off',
    '  Referrer-Policy: no-referrer','  Cache-Control: no-cache, must-revalidate','  X-Content-Type-Options: nosniff',
    '  Permissions-Policy: geolocation=(), camera=(), microphone=()',
    '/*.mjs','  Content-Security-Policy: '+headers.worker,
    '/*.js','  Content-Security-Policy: '+headers.worker,
    '/extension-worker.mjs','  Content-Security-Policy: '+headers.sandbox,
    '/inspection-worker.mjs','  Content-Security-Policy: '+headers.sandbox,''].join('\n'));
  await copyFile('hosting/offline-start.mjs',join(root,'offline-start.mjs'));
  await writeFile(join(root,'offline-policy.mjs'),'export const expected='+JSON.stringify(headers)+';\n');
  for await(const key of files(root)){
    if(!key.endsWith('.html')||key==='science-python-frame.html')continue;
    let html=offlineHTML(await readSmall(root,key));
    // The self-contained example reports ship with inline plotting code.
    // Move those scripts to same-origin files instead of allowing inline JS.
    let n=0;
    for(const match of html.matchAll(/<script>([\s\S]*?)<\/script>/gi)){
      const script=key.slice(0,-5)+'-chart-'+(++n)+'.js';
      await writeFile(join(root,script),match[1],{flag:'wx'});
      html=html.replace(match[0],'<script src="/'+script+'"></script>');
    }
    if(key==='index.html'){
      if(!html.includes('src="/app.mjs"'))throw Error('Missing app entry');
      html=html.replace('src="/app.mjs"','src="/offline-start.mjs"')
        .replace(/<p>Live estimates drift.*?<\/p>/,'<p>The offline edition displays a static reference or a dated cloud snapshot. These are not live observations.</p>')
        .replace(/<p>Satellite observations<\/p>/,'<p>Offline observations</p>')
        .replace(/<p id="orbit-weather-credit".*?<\/p>/,'<p id="orbit-weather-credit" hidden>Cloud mask from the installed offline pack.</p>');
    }
    await writeFile(join(root,key),html);
  }
  await writeJSON(dir,'bundle.json',{schema:1,type:'site',createdAt:stamp});
  return {directory:dir,...await index(dir)};
}

async function exportPack({from,out,source,digest}){
  if(!from)throw Error('Choose --from SITE_BUNDLE to export data from.');
  await verify(from,digest,'site');
  const target=await createDestination(out);
  await copyData(join(from,'www'),target,{fromBundle:true});
  if(source)await copyData(source,target,{override:true});
  await inspectData(target);
  await writeJSON(target,'pack.json',{schema:1,type:'data',createdAt:new Date().toISOString()});
  return {directory:target,...await index(target)};
}

export async function verify(dir,digest,expected){
  const result=await index(dir,true,digest);
  const site=!!await lstat(join(dir,'bundle.json')).catch(()=>null);
  const {type,schema}=await readJSON(dir,site?'bundle.json':'pack.json');
  if(schema!==1||type!==(site?'site':'data')||expected&&expected!==type)throw Error('Unsupported package type or schema');
  if(!site)await inspectData(dir);
  else{
    const root=join(dir,'www');
    const head=await readJSON(dir,'headers.json');
    if(await readSmall(dir,'Caddyfile')!==caddy(head))throw Error('LAN header configuration mismatch');
    const settings=await readSmall(root,'agent-settings.mjs');
    const policy=offlinePolicy(JSON.parse(settings.slice('export const agentSettings='.length).trim().replace(/;$/,'')));
    if(JSON.stringify(head)!==JSON.stringify(policies(await readSmall(root,'index.html'),policy)))throw Error('LAN policy mismatch');
    const config=await readJSON(root,'feeds/config.json');
    if(config.imagery!=='pack'||!config.tileRows||!(await readSmall(root,'site-mode.mjs')).includes('DISCONNECTED = true'))
      throw Error('Incomplete offline mode');
    if(await readJSON(root,'feeds/revision.json')!==await shaFile(join(root,'feeds/catalog.json')))throw Error('Catalog mismatch');
  }
  return {type,...result};
}

if(import.meta.main){
  try{
    const {values,positionals:[cmd,...extra]}=parseArgs({allowPositionals:true,
      options:{personal:{type:'boolean'},...Object.fromEntries(['out','policy','pack','digest','source','from','port'].map(n=>[n,{type:'string'}]))}});
    const valid={build:['out','policy','personal','pack','digest'],pack:['from','out','source','digest'],verify:['from','digest'],preview:['from','port','digest']};
    if(extra.length||!Object.hasOwn(valid,cmd)||Object.keys(values).some(k=>!valid[cmd].includes(k)))throw Error('Invalid arguments. See DISCONNECTED.md.');
    if(cmd==='build'||cmd==='pack'){
      const out=values.out??'.orbital-cache/'+(cmd==='build'?'disconnected':'offline-pack');
      console.log(cmd==='build'?await assemble({...values,out}):await exportPack({...values,out}));
    }else{
      const from=values.from??'.orbital-cache/disconnected';
      console.log(await verify(from,values.digest,cmd==='preview'?'site':undefined));
      if(cmd==='preview')console.log((await preview(Number(values.port??4183),join(from,'www'),await readJSON(from,'headers.json'))).url);
    }
  }catch(e){console.error(e.message);process.exitCode=1;}
}
