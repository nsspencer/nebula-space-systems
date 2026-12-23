// Data only. Never import scripts, policy or paths supplied by a pack.
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {copyFile,lstat,mkdir,open,readFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import sharp from 'sharp';
import {tileArgs} from '../public/orbit-imagery.mjs';

const catalog='feeds/catalog.json', sites='orbit-assets/spaceports/sites.geojson';
const required=[catalog,'feeds/aboveus-manifest.json',sites,'feeds/space.csv','feeds/eop.csv',
  ...['day.jpg','day-mobile.jpg','city-lights-mobile.jpg','cloud-coverage.jpg','cloud-coverage-mobile.jpg',
    'weather-reference.png','ocean.jpg','boundaries.json','coastlines.json'].map(n=>'orbit-assets/earth-'+n)];
const optional=['feeds/cloud.jpg','feeds/cloud.json'];
const iso=ms=>new Date(ms).toISOString().slice(0,10);
export async function shaFile(file){
  const hash=createHash('sha256');
  for await (const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}

export async function* files(root,prefix='',numeric=false){
  const dir=join(root,prefix);
  if((await lstat(dir)).isSymbolicLink())throw Error('Refusing linked directories');
  const names=await readdir(dir);
  if(numeric)names.sort((a,b)=>Number.parseInt(a,10)-Number.parseInt(b,10));
  else names.sort();
  for(const name of names){
    if(!/^[\w.+-]+$/.test(name)||name==='.'||name==='..')throw Error('Invalid filename in bundle');
    const path=prefix+name,entry=await lstat(join(root,path));
    if(entry.isDirectory())yield* files(root,path+'/',numeric);
    else if(entry.isFile())yield path;
    else throw Error('Refusing linked or special files');
  }
}

export async function readSmall(root,key,limit=8*1024*1024){
  const path=join(root,key);
  const stat=await lstat(path);
  if(!stat.isFile()||stat.size>limit)throw Error('Expected a bounded file for '+key);
  return readFile(path,'utf8');
}
const json=async(...args)=>JSON.parse(await readSmall(...args));
export async function writeJSON(root,key,value){
  await writeFile(join(root,key),JSON.stringify(value)+'\n');
}

// Verify every path and byte against the trusted fingerprint. We generate the
// same index from disk instead of treating transferred filenames as commands.
const inventory='SHA256SUMS';
export async function index(root,check=false,expected){
  const path=join(root,inventory), hash=createHash('sha256');
  const output=check?null:await open(path,'wx');
  let count=0,bytes=0;
  try{
    for await(const key of files(root)){
      if(key===inventory)continue;
      const file=join(root,key);
      const line=(await shaFile(file))+'  '+key+'\n';
      hash.update(line);
      await output?.write(line);
      count++;bytes+=(await lstat(file)).size;
    }
  }finally{await output?.close();}
  const sha256=hash.digest('hex');
  if(check&&(sha256!==await shaFile(path)||expected!==undefined&&expected!==sha256))
    throw Error('Checksum mismatch. Do not install. Recheck the transfer and trusted fingerprint.');
  return {sha256,count,bytes};
}

// Honest historical data from this repository's reference campaign. Preserve
// CelesTrak's day-of-measurement flux convention. parseEnvironment applies the
// one-day lag on ingestion, and the 81-day average includes hindsight.
export async function archivedTables(root){
  const env=(await json('validation/inputs','truth-environment.json')).filter(r=>r.ms>=Date.UTC(2023,11,1));
  const realized=(await json('validation/inputs','realized-weather.json')).slice(-34);
  const flux=new Map(env.map(row=>[row.ms,row.flux]));
  const eop=env.map(r=>[iso(r.ms),r.ut1,r.x,r.y,r.dpsi,r.deps,'OBS'].join(','));
  const space=realized.map(([ms,previous,mean,ap])=>{
    if(previous!==flux.get(ms-86400000)||!flux.has(ms))throw Error('Reference flux timestamps disagree');
    return [iso(ms),flux.get(ms),mean,ap,'OBS'].join(',');
  });
  await writeFile(join(root,'feeds/space.csv'),'DATE,F10.7_OBS,F10.7_OBS_CENTER81,AP_AVG,F10.7_DATA_TYPE\n'+space.join('\n')+'\n');
  await writeFile(join(root,'feeds/eop.csv'),'DATE,UT1-UTC,X,Y,DPSI,DEPS,DATA_TYPE\n'+eop.join('\n')+'\n');
}

export function tableSummary(text,type){
  const lines=text.trim().split(/\r?\n/), keys=lines.shift().split(',');
  const solar=type==='space';
  const indices=(solar?['F10.7_OBS','F10.7_OBS_CENTER81','AP_AVG','F10.7_DATA_TYPE']:['UT1-UTC','X','Y','DATA_TYPE']).map(k=>keys.indexOf(k));
  if(keys[0]!=='DATE'||indices.includes(-1)||lines.length<2)throw Error('Incomplete '+type+' data');
  let prior,lastObserved=null;
  for(const line of lines){
    const cells=line.split(','), ms=Date.parse(cells[0]);
    if(!Number.isFinite(ms)||iso(ms)!==cells[0]||prior!==undefined&&ms-prior!==86400000)
      throw Error('Invalid or nonconsecutive '+type+' dates');
    if(indices.slice(0,3).some(i=>!cells[i]?.trim()||!Number.isFinite(Number(cells[i]))))
      throw Error('Invalid '+type+' measurements');
    if(['O','OBS'].includes(cells[indices[3]]?.trim().toUpperCase()))lastObserved=cells[0];
    prior=ms;
  }
  return {start:lines[solar?1:0].split(',')[0],end:iso(prior),lastObserved};
}

export function tileKey(key){
  if(!/^tiles\/(surface|day|night)\/\d+\/\d+\/\d+\.(jpg|png)$/.test(key))return;
  const path=key.slice(6,-4), args=tileArgs(path);
  if(!args||args.slice(0,4).join('/')!==path||key.endsWith('.png')!==(args[0]==='night'))return;
  return path;
}
const allowed=key=>required.includes(key)||optional.includes(key)||!!tileKey(key);
async function copy(src,dst,key){
  if(!allowed(key))throw Error('Unknown pack entry '+key);
  const file=join(dst,key);
  await mkdir(dirname(file),{recursive:true});
  await copyFile(join(src,key),file);
}

// Separate packs are portable even if the recipient has no catalog or cache.
export async function copyData(src,dst,{fromBundle=false,override=false}={}){
  const copied=new Set();
  for await(const key of files(src)){
    if(fromBundle&&!allowed(key)||!override&&(key===inventory||key==='pack.json'))continue;
    await copy(src,dst,key);
    if(!key.startsWith('tiles/'))copied.add(key);
  }
  if(!override)for(const path of required)if(!copied.has(path))throw Error('Pack is missing '+path);
  if(copied.has(optional[0])!==copied.has(optional[1]))throw Error('Cloud image requires matching metadata');
  if(copied.has(catalog)!==copied.has('feeds/aboveus-manifest.json'))throw Error('Catalog and provenance must be updated together');
  return copied;
}

async function validateImage(root,key,tile){
  const file=join(root,key),bytes=(await lstat(file)).size;
  if(bytes<128||bytes>(tile?2097152:32*1024*1024))throw Error('Unsupported image size for '+key);
  const {format,width,height}=await sharp(file,{limitInputPixels:8192*4096}).metadata();
  const side=tile?.startsWith('surface/')?256:512;
  if(format!==(key.endsWith('.png')?'png':'jpeg')||
    (tile?width!==side||height!==side:width!==2*height||width>8192))
    throw Error('Unexpected image dimensions or format for '+key);
}

async function summarizeCatalog(root){
  const data=await json(root,catalog,32*1024*1024);
  if(!data.labels?.objects||!data.labels?.owners||!Number.isFinite(data.version))throw Error('Invalid catalog metadata');
  const provenance=await json(root,'feeds/aboveus-manifest.json');
  if(!provenance.version||data.full?.version!==provenance.version)throw Error('Catalog provenance mismatch');
  const out={};
  for(const name of ['active','full']){
    const src=data[name],stamp=Date.parse(src?.publishedAt);
    if(!Number.isFinite(stamp)||!Array.isArray(src.elements)||!src.elements.length||
      src.elements.some(row=>!Array.isArray(row)||row.length<12||!Number.isFinite(row[2])||!Number.isFinite(row[3])))
      throw Error('Invalid '+name+' orbit catalog');
    out[name]={count:src.elements.length,utc:new Date(stamp).toISOString()};
  }
  return out;
}

export async function inspectData(root){
  const summary=await summarizeCatalog(root);
  const stationList=await json(root,sites);
  if(stationList.type!=='FeatureCollection'||!stationList.features?.length)throw Error('Missing launch site catalog');
  summary.sites=stationList.features.length;
  for(const key of ['eop','space'])summary[key]=tableSummary(await readSmall(root,'feeds/'+key+'.csv'),key);
  for(const key of required){
    if(/\.(png|jpg)$/.test(key))await validateImage(root,key);
    if(key.endsWith('.json')&&key!==catalog)await json(root,key);
  }
  let cloud=null;
  if(await lstat(join(root,'feeds/cloud.jpg')).catch(()=>null)){
    await validateImage(root,'feeds/cloud.jpg');
    const {observedAt}=await json(root,'feeds/cloud.json',4096),ms=Date.parse(observedAt);
    if(!Number.isFinite(ms)||!String(observedAt).endsWith('Z'))throw Error('Expected UTC cloud observation time');
    summary.cloud=new Date(ms).toISOString();
    cloud={observations:{Snapshot:ms},revision:await shaFile(join(root,'feeds/cloud.jpg'))};
  }
  const {count,tileRows}=await indexTiles(root);
  summary.tiles=count;
  return {summary,tileRows,cloud};
}

// Run-length encode numerically ordered x coordinates so large, contiguous
// extracts cost little in RAM, including cells around x=9, 99, 999 etc.
export async function indexTiles(root){
  const tileRows={};
  let count=0;
  if(await lstat(join(root,'tiles')).catch(()=>null)){
    for await(const key of files(root,'tiles/',true)){
      const tile=tileKey(key);
      if(!tile)throw Error('Unexpected imagery file '+key);
      await validateImage(root,key,tile);
      const i=tile.lastIndexOf('/'), x=Number(tile.slice(i+1));
      const runs=tileRows[tile.slice(0,i)]??=[];
      if(x===runs.at(-1)+1)runs[runs.length-1]=x;
      else runs.push(x,x);
      count++;
    }
  }
  return {count,tileRows};
}
