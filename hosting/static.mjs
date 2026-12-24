// Plain origin-root export. Include only the server allowlist, bundled public
// examples and explicitly named browser dependencies. No personal cache or output.
import {assets,readSeeds,fetchFull,activeSnapshot} from '../server.mjs';
import {mkdir,copyFile,readFile,readdir,writeFile,stat,lstat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {readPublicObserver,checkPublicFile} from './release-privacy.mjs';
import {agentSettings} from '../public/agent-settings.mjs';
import {webBridge} from './mcp-download.mjs';
import {fileWorkerBundle} from './science-worker.mjs';

const publicSite=process.argv.includes('--public-site');
// The LAN packager gives us an empty staging directory. Never read deployment
// settings, refresh feeds or mix this output with the Pages upload tree.
const staging=process.argv.includes('--disconnected-stage');
if(staging&&(publicSite||process.argv.includes('--publisher-test')||process.argv.includes('--refresh')))throw Error('Conflicting static targets');
const root=staging?process.argv[process.argv.indexOf('--disconnected-stage')+1]:
  process.argv.includes('--publisher-test')?(publicSite?'.orbital-cache/pages-preview':'.orbital-cache/publisher-preview')
  :publicSite?'.orbital-cache/pages-public':'.orbital-static';
const releaseAssets={
  grab:process.env.ORBIT_GRAB_CLEARED==='yes',
  // These are rendered WMS visualizations (Core), never Level 1 arrays.
  // Keep the explicit opt-out for installations that block third-party maps.
  meteosat:!process.env.ORBIT_METEOSAT_CLEARED || process.env.ORBIT_METEOSAT_CLEARED==='yes',
  referenceClouds:process.env.ORBIT_CLOUD_ASSETS_CLEARED==='yes',
};
const feedOrigin=staging?'':process.env.ORBIT_FEED_ORIGIN||'';
if(feedOrigin){
  const url=new URL(feedOrigin);
  if(url.origin!==feedOrigin || (url.protocol!=='https:' && !(url.protocol==='http:'&&url.hostname==='127.0.0.1')))
    throw Error('ORBIT_FEED_ORIGIN must be a bare HTTPS origin without a trailing slash');
  if(process.argv.includes('--refresh'))throw Error('Published builds use the scheduled publisher for refreshes');
}
const files=new Map();
for(const [url,[src]] of assets)files.set(url==='/'?'index.html':url.slice(1),src.replace(/^output\//,'examples/bundled/'));
// Pages resolves /inspect to inspect.html. An extensionless asset is served
// as application/octet-stream and browsers download it instead of opening it.
if(publicSite||staging){
  files.set('inspect.html',files.get('inspect'));
  files.delete('inspect');
  files.set('science-python-frame.html',files.get('science-python-frame'));
  files.delete('science-python-frame');
}
for(const name of ['static-catalog','static-weather','cloud-sources','cloud-times','published-feeds','feed-reader'])files.set(name+'.mjs','public/'+name+'.mjs');
for(const file of ['catalog-records.mjs','elements.mjs','lightning.mjs'])files.set(file,file);
for(const file of await readdir('public/orbit-assets/relief')){
  if(/^(overview|\d+-\d+)\.bin\.gz$/.test(file))files.set('orbit-relief/'+file,'public/orbit-assets/relief/'+file);
}
for(const name of ['hdf5_hl.js','hdf5_util.js','file_handlers.js'])files.set('vendor/h5/'+name,'node_modules/h5wasm/dist/esm/'+name);
files.set('vendor/h5/LICENSE.txt','node_modules/h5wasm/LICENSE.txt');
files.set('vendor/csv/sync.js','node_modules/csv-parse/dist/esm/sync.js');
files.set('vendor/csv/LICENSE.txt','node_modules/csv-parse/LICENSE');
if(publicSite){
  if(agentSettings.offline||agentSettings.allowedOrigins!==null||Object.keys(agentSettings.serviceUrls??{}).length)
    throw Error('The public site must not include private service addresses or disconnected settings.');
  if(!releaseAssets.grab)files.delete('orbit-assets/grab-1.glb');
  if(!releaseAssets.referenceClouds)for(const name of ['earth-cloud-coverage.jpg','earth-cloud-coverage-mobile.jpg','earth-weather-reference.png'])
    files.delete('orbit-assets/'+name);
  for(const name of ['earth-clouds.jpg','earth-clouds-hd.jpg','earth-night.jpg'])files.delete('orbit-assets/'+name);
}

const seed=await readSeeds('data');
if(!seed.active?.elements.length||!seed.full?.elements.length)throw Error('Missing verified catalog seeds');
let manifest=JSON.parse(await readFile('data/aboveus-manifest.json','utf8'));
// The opt-in publisher shares only the public Active cache with Node.
// Private observer, pushed elements and previous exports are never inputs.
if(process.argv.includes('--refresh')){
  seed.active=await activeSnapshot(seed.active);
  const source=await fetchFull(seed.full);
  if(source && Date.parse(source.publishedAt)>Date.parse(seed.full.publishedAt)){
    const {elements,identities,version,publishedAt,fetchedAt,provider}=source;
    seed.full={elements,identities,version,publishedAt,fetchedAt,provider};
    manifest=source.manifest;
  }
  for(const key of ['full','active'])console.log(key,seed[key].publishedAt,seed[key].elements.length);
}
const labels=JSON.parse(gunzipSync(await readFile('data/catalog-labels.json.gz')));
const version=Math.max(...Object.values(seed).map(s=>Date.parse(s.publishedAt)));
const catalog=JSON.stringify({...seed,labels,version});
const generated=new Map([
  ['feeds/aboveus-manifest.json',JSON.stringify(manifest)],
  ['feeds/config.json',JSON.stringify({observer:await readPublicObserver(),imagery:'direct'})],
  ['feeds/catalog.json',catalog],
  ['feeds/revision.json',JSON.stringify(createHash('sha256').update(catalog).digest('hex'))],
  ['_headers',`/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Cache-Control: public, max-age=0, must-revalidate
/nebula-mcp.mjs
  Content-Disposition: attachment; filename="nebula-mcp.mjs"
/extension-worker.mjs
  Content-Security-Policy: default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'none'
/inspection-worker.mjs
  Content-Security-Policy: default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'none'
`],
  ['404.html','<!doctype html><title>Not found</title>Resource unavailable.']
]);
// On hosted builds an older remote snapshot can replace the bundled rows.
// Let a user opening the details panel recover just the ID/date index
// without downloading and parsing the full bootstrap catalog again.
if(feedOrigin&&seed.full.identities)generated.set('feeds/identities.json',JSON.stringify(seed.full.identities));
// All static builds can be opened on loopback. The browser still checks
// the installation's bridge policy and requires the operator's approval.
const bridge=await webBridge();
generated.set('nebula-mcp.mjs',bridge);
generated.set('nebula-mcp.sha256',createHash('sha256').update(bridge).digest('hex')+'  nebula-mcp.mjs\n');
if(publicSite){
  const {zipSync}=await import('../node_modules/three/examples/jsm/libs/fflate.module.js');
  const archive={};
  for(const path of ['SKILL.md','agents/openai.yaml','references/tracking.json']){
    const name='nebula-mission-analysis/'+path;
    archive[name]=new Uint8Array(await readFile('skills/'+name));
  }
  const skill=zipSync(archive,{level:5,mtime:new Date(2020,0,1)});
  generated.set('nebula-mission-analysis.zip',skill);
  generated.set('nebula-mission-analysis.sha256',createHash('sha256').update(skill).digest('hex')+'  nebula-mission-analysis.zip\n');
}
const transforms={
  'site-mode.mjs':['staticSite = false','staticSite = true'],
  'elements.mjs':["'csv-parse/sync'","'./vendor/csv/sync.js'"],
  'lightning.mjs':["'h5wasm'","'./vendor/h5/hdf5_hl.js'"],
  'weather-tracker.mjs':["'../cloud-motion.mjs'","'./cloud-motion.mjs'"],
};
await mkdir(root,{recursive:!staging});
if((await lstat(root)).isSymbolicLink())throw Error('Refusing symlink output');
const allowed=new Set([...generated.keys(),...files.keys()]);
for(const file of await readdir(root,{recursive:true,withFileTypes:true})){
  const key=join(file.parentPath,file.name).replaceAll('\\','/').slice(root.length+1);
  if(file.isSymbolicLink()||(!file.isDirectory()&&!allowed.has(key)))throw Error('Unexpected file in static output: '+key);
}
for(const [name,source] of files){
  const dest=join(root,name);
  await mkdir(dirname(dest),{recursive:true});
  if(name==='science-file-worker.mjs'){
    await writeFile(dest,await fileWorkerBundle(source));
  }else if(Object.hasOwn(transforms,name)){
    const [from,to]=transforms[name];
    const text=await readFile(source,'utf8');
    if(!text.includes(from))throw Error('Build input changed: '+source);
    let result=text.replace(from,to);
    if(name==='site-mode.mjs'){
      result=result.replace("feedOrigin = ''","feedOrigin = "+JSON.stringify(feedOrigin));
      if(publicSite){
        result=result.replace('{grab:true,meteosat:true,referenceClouds:true}',JSON.stringify(releaseAssets));
        if(!result.includes('releaseAssets = '+JSON.stringify(releaseAssets)))throw Error('Public asset selection failed');
      }
    }
    await writeFile(dest,result);
  }else if(publicSite&&name==='kestrel.zip'){
    const {zipSync,unzipSync}=await import('../node_modules/three/examples/jsm/libs/fflate.module.js');
    const site=process.env.ORBIT_SITE_ORIGIN||'';
    if(site&&(new URL(site).origin!==site||new URL(site).protocol!=='https:'))throw Error('Expected a public HTTPS origin');
    const archive=unzipSync(await readFile(source));
    for(const key of Object.keys(archive)){
      if(!/\.(md|html)$/.test(key))continue;
      archive[key]=Buffer.from(Buffer.from(archive[key]).toString().replaceAll('http://127.0.0.1:4173/',site+'/'));
    }
    await writeFile(dest,zipSync(archive,{level:5,mtime:new Date(2020,0,1)}));
  }else if(publicSite&&name.endsWith('.html')){
    let result=(await readFile(source,'utf8')).replaceAll('href="http://127.0.0.1:4173/?studio=', 'href="/?studio=');
    if(!releaseAssets.grab)result=result.replace('GRAB-1 uses a supplied flight reconstruction.','GRAB-1 uses a representative spherical model.');
    if(!releaseAssets.meteosat)result=result
      .replace(/Contains modified <a href="https:\/\/view\.eumetsat\.int\/".*?viewer\)\./,'Live coverage is partial. Meteosat sectors are disabled in this edition.')
      .replace(/ and modified Meteosat imagery.*?EUMETSAT<\/a>/,' (partial coverage, Meteosat sectors unavailable)');
    await writeFile(dest,result);
  }else await copyFile(source,dest);
}
for(const [file,body] of generated){
  const dest=join(root,file);
  await mkdir(dirname(dest),{recursive:true});
  await writeFile(dest,body);
}
let size=0,largest=0;
for(const name of allowed){
  const bytes=(await stat(join(root,name))).size;
  size+=bytes;
  largest=Math.max(largest,bytes);
  if(bytes>25*1024*1024)throw Error('Above Pages single-file limit: '+name);
  const text=/\.(?:m?js|html|css|json|geojson|txt|csv)$|^_headers$/i.test(name);
  checkPublicFile(name,text?await readFile(join(root,name),'utf8'):null);
}
console.log('Static export ready',{root,files:allowed.size,size,largest});
