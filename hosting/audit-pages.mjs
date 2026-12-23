// Audit only the public upload directory. Keep release evidence outside it.
import {readdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import {unzipSync} from '../node_modules/three/examples/jsm/libs/fflate.module.js';
import {checkPublicFile,publicObserver} from './release-privacy.mjs';

const root='.orbital-cache/pages-public';
const manifest={revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  reviewedAt:new Date().toISOString(),files:{},archiveMembers:0,models:0};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const text=/\.(?:m?js|html|css|json|geojson|txt|tsv|csv|svg|md)$|^_headers$|^inspect$/i;
function scan(name,bytes){
  if(name.startsWith('/')||name.includes('\\')||name.split('/').includes('..'))throw Error('Unsafe path');
  let content=null;
  if(text.test(name))content=bytes.toString();
  else if(name.endsWith('.glb')){
    if(bytes.toString('ascii',0,4)!=='glTF'||bytes.readUInt32LE(8)!==bytes.length)throw Error('Invalid model '+name);
    const header=bytes.toString('utf8',20,20+bytes.readUInt32LE(12));
    const gltf=JSON.parse(header);
    if([...(gltf.buffers??[]),...(gltf.images??[])].some(v=>v.uri&&!v.uri.startsWith('data:')))
      throw Error('External model asset '+name);
    manifest.models++;
    content=header;
  }else if(name.endsWith('.zip')){
    if(name!=='kestrel.zip')throw Error('Unexpected archive');
    let total=0;
    const archive=unzipSync(bytes,{filter:file=>{
      if((total+=file.originalSize)>100*1024*1024)throw Error('Archive too large');
      return true;
    }});
    for(const [path,file] of Object.entries(archive)){
      if(!text.test(path)&&!/\.(jpg|png)$/.test(path))throw Error('Unexpected archive member');
      scan(path,Buffer.from(file.buffer,file.byteOffset,file.byteLength));
      manifest.archiveMembers++;
    }
  }else if(name.endsWith('.gz')&&!name.endsWith('.bin.gz')){
    scan(name.slice(0,-3),gunzipSync(bytes,{maxOutputLength:32*1024*1024}));
  }
  checkPublicFile(name,content);
  // Local-only pairing dialog instructions, never a destination on Pages.
  if(['automation-panel.mjs','automation-client.mjs'].includes(name))
    content=content.replace('http://127.0.0.1:4173/?mode=analysis','');
  if(content&&/(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/|\.r2\.cloudflarestorage\.com|ORBIT_D1_TOKEN|CLOUDFLARE_API_TOKEN)/i.test(content))
    throw Error('Internal configuration in '+name);
}
for(const file of await readdir(root,{recursive:true,withFileTypes:true})){
  if(file.isDirectory())continue;
  if(!file.isFile())throw Error('Unexpected public filesystem entry');
  const path=join(file.parentPath,file.name);
  const key=path.slice(root.length+1).replaceAll('\\','/');
  const bytes=await readFile(path);
  scan(key,bytes);
  manifest.files[key]={bytes:bytes.length,sha256:hash(bytes)};
}
const read=name=>readFile(join(root,name),'utf8');
const {releaseAssets,staticSite,feedOrigin}=await import('../.orbital-cache/pages-public/site-mode.mjs');
if(!staticSite||feedOrigin!==(process.env.ORBIT_FEED_ORIGIN||''))throw Error('Incorrect data mode');
if(feedOrigin&&new URL(feedOrigin).protocol!=='https:')throw Error('Public data requires HTTPS');
manifest.assets=releaseAssets;
manifest.feedOrigin=feedOrigin;
publicObserver(JSON.parse(await read('feeds/config.json')).observer);
const credits=await read('credits.html');
const inspector=await read('inspect.html');
if(!inspector.includes('<title>Project inspector · Nebula Space Systems</title>'))
  throw Error('Missing project inspector HTML page');
if(!credits.includes('id="privacy"')||!credits.includes('USSPACECOM'))throw Error('Missing release notices');
// Live cloud detail remains available even when archived weather is omitted.
for(const page of [credits,await read('index.html')]){
  for(const credit of ['CIRA/NOAA','GeoColor','JMA Himawari']){
    if(!page.includes(credit))throw Error('Missing cloud imagery credit for '+credit);
  }
}
for(const [,link] of credits.matchAll(/href="\/([^"#?]+)"/g)){
  if(!Object.hasOwn(manifest.files,link))throw Error('Missing credit target '+link);
}
const {spacecraftFor,modelFiles}=await import('../.orbital-cache/pages-public/spacecraft.mjs');
for(const name of modelFiles)if(!manifest.files['orbit-assets/'+name])throw Error('Missing model '+name);
if(!releaseAssets.grab){
  if(manifest.files['orbit-assets/grab-1.glb']||!spacecraftFor(['46','GRAB-1']).representative)throw Error('Uncleared GRAB asset');
}
if(!releaseAssets.referenceClouds&&Object.keys(manifest.files).some(k=>/earth-(cloud|weather-reference)/.test(k)))throw Error('Unexpected reference weather');
if(!releaseAssets.meteosat&&credits.includes('view.eumetsat.int'))throw Error('Incorrect weather notice');
if(releaseAssets.meteosat && (!credits.includes('view.eumetsat.int') || !credits.includes('EUMETSAT Meteosat')))
  throw Error('Missing Meteosat source credit');
await writeFile('.orbital-cache/pages-review.json',JSON.stringify(manifest,null,2));
console.log('Public candidate inventory',Object.keys(manifest.files).length,'files,',manifest.models,'models,',manifest.archiveMembers,'archive members',releaseAssets);
