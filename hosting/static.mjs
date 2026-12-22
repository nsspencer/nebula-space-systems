// Plain origin-root export. Include only the server allowlist, bundled public
// examples and explicitly named browser dependencies. No personal cache or output.
import {assets,readSeeds,fetchFull,activeSnapshot} from '../server.mjs';
import {mkdir,copyFile,readFile,readdir,writeFile,stat,lstat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {readPublicObserver,checkPublicFile} from './release-privacy.mjs';

const root=process.argv.includes('--publisher-test')?'.orbital-cache/publisher-preview':'.orbital-static';
const feedOrigin=process.env.ORBIT_FEED_ORIGIN||'';
if(feedOrigin){
  const url=new URL(feedOrigin);
  if(url.origin!==feedOrigin || (url.protocol!=='https:' && !(url.protocol==='http:'&&url.hostname==='127.0.0.1')))
    throw Error('ORBIT_FEED_ORIGIN must be a bare HTTPS origin without a trailing slash');
  if(process.argv.includes('--refresh'))throw Error('Published builds use the scheduled publisher for refreshes');
}
const files=new Map();
for(const [url,[src]] of assets)files.set(url==='/'?'index.html':url.slice(1),src.replace(/^output\//,'examples/bundled/'));
for(const name of ['static-catalog','static-weather','cloud-sources','cloud-times','published-feeds'])files.set(name+'.mjs','public/'+name+'.mjs');
for(const file of ['catalog-records.mjs','elements.mjs','lightning.mjs'])files.set(file,file);
for(const file of await readdir('public/orbit-assets/relief')){
  if(/^(overview|\d+-\d+)\.bin\.gz$/.test(file))files.set('orbit-relief/'+file,'public/orbit-assets/relief/'+file);
}
for(const name of ['hdf5_hl.js','hdf5_util.js','file_handlers.js'])files.set('vendor/h5/'+name,'node_modules/h5wasm/dist/esm/'+name);
files.set('vendor/h5/LICENSE.txt','node_modules/h5wasm/LICENSE.txt');
files.set('vendor/csv/sync.js','node_modules/csv-parse/dist/esm/sync.js');
files.set('vendor/csv/LICENSE.txt','node_modules/csv-parse/LICENSE');

const seed=await readSeeds('data');
if(!seed.active?.elements.length||!seed.full?.elements.length)throw Error('Missing verified catalog seeds');
let manifest=JSON.parse(await readFile('data/aboveus-manifest.json','utf8'));
// The opt-in publisher shares only the public Active cache with Node.
// Private observer, pushed elements and previous exports are never inputs.
if(process.argv.includes('--refresh')){
  seed.active=await activeSnapshot(seed.active);
  const source=await fetchFull(seed.full);
  if(source && Date.parse(source.publishedAt)>Date.parse(seed.full.publishedAt)){
    const {elements,version,publishedAt,fetchedAt}=source;
    seed.full={elements,version,publishedAt,fetchedAt};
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
/extension-worker.mjs
  Content-Security-Policy: default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'none'
/inspection-worker.mjs
  Content-Security-Policy: default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'none'
`],
  ['404.html','<!doctype html><title>Not found</title>Resource unavailable.']
]);
const transforms={
  'site-mode.mjs':['staticSite = false','staticSite = true'],
  'elements.mjs':["'csv-parse/sync'","'./vendor/csv/sync.js'"],
  'lightning.mjs':["'h5wasm'","'./vendor/h5/hdf5_hl.js'"],
  'weather-tracker.mjs':["'../cloud-motion.mjs'","'./cloud-motion.mjs'"],
};
await mkdir(root,{recursive:true});
if((await lstat(root)).isSymbolicLink())throw Error('Refusing symlink output');
const allowed=new Set([...generated.keys(),...files.keys()]);
for(const file of await readdir(root,{recursive:true,withFileTypes:true})){
  const key=join(file.parentPath,file.name).replaceAll('\\','/').slice(root.length+1);
  if(file.isSymbolicLink()||(!file.isDirectory()&&!allowed.has(key)))throw Error('Unexpected file in static output: '+key);
}
for(const [name,source] of files){
  const dest=join(root,name);
  await mkdir(dirname(dest),{recursive:true});
  if(Object.hasOwn(transforms,name)){
    const [from,to]=transforms[name];
    const text=await readFile(source,'utf8');
    if(!text.includes(from))throw Error('Build input changed: '+source);
    const result=text.replace(from,to);
    await writeFile(dest,name==='site-mode.mjs'?result.replace("feedOrigin = ''","feedOrigin = "+JSON.stringify(feedOrigin)):result);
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
