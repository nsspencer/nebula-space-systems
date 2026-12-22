// Static sites have no push endpoint. Coordinate refreshes across open tabs.
import {parseElements} from './elements.mjs';
import {catalogRecords} from './catalog-records.mjs';

const hour=3600000;
const ttl={full:hour,active:2*hour,space:3*hour,eop:24*hour};
const celes='https://celestrak.org';
const above='https://aboveus.space';
const storage=globalThis.caches?.open('orbital-static-feeds-v1').catch(()=>null);
let seed, revision, last;
const memory=new Map();
const path=key=>'/feeds/cached-'+key;
async function get(url) {
  const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(45000),redirect:'error',cache:'no-store',
    mode:url.startsWith('/')?'same-origin':'cors'});
  if(response.status!==200) throw Object.assign(Error('Source returned HTTP '+response.status),{status:response.status});
  return response;
}
async function saved(key) {
  if(memory.get(key)?.next>Date.now()) return memory.get(key);
  try {
    const response=await (await storage)?.match(path(key));
    if(response) return await response.json();
  } catch { /* Storage is optional. */ }
  return memory.get(key);
}

async function download(key,prior) {
  if(key==='space'||key==='eop'){
    const body=await (await get(celes+'/spacedata/'+(key==='space'?'SW':'EOP')+'-Last5Years.csv')).text();
    if(!/^DATE,/i.test(body.trimStart())||body.length>8*1024*1024)throw Error('Invalid environment table');
    return {body};
  }
  if(key==='active'){
    const files=await (await get(celes+'/NORAD/elements/jsonDir.php')).json();
    const version=files.find(f=>f.FILE_NAME==='gp-data.csv')?.FILE_MTIME;
    const stamp=Date.parse(version?.replace(' ','T').replace(' UTC','Z'));
    if(!Number.isFinite(stamp)) throw Error('Missing GP publication time');
    if(version===prior.version || stamp<=Date.parse(prior.publishedAt)) return prior;
    const csv=await (await get(celes+'/NORAD/elements/gp.php?GROUP=active&FORMAT=csv')).text();
    return {elements:parseElements(csv),version,publishedAt:new Date(stamp).toISOString()};
  }
  const manifest=await (await get(above+'/api/v1/catalog/manifest.json')).json();
  const publishedAt=manifest.sources?.spaceTrack?.fetchedAt??manifest.generatedAt;
  if(!Number.isFinite(Date.parse(publishedAt))) throw Error('Invalid publication date');
  if(manifest.version===prior.version || Date.parse(publishedAt)<=Date.parse(prior.publishedAt)) return prior;
  const file=manifest.files?.find(item=>item.name==='spacetrack.csv.gz');
  if(!/^\/api\/v1\/catalog\/snapshots\/[a-f0-9-]{36}\/spacetrack\.csv\.gz$/.test(file?.url)) throw Error('Invalid archive');
  const bytes=await (await get(above+file.url)).arrayBuffer();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  if(digest!==file.sha256) throw Error('Invalid archive checksum');
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return {elements:parseElements(await new Response(stream).text()),version:manifest.version,publishedAt};
}

async function refresh(key,base={},initial=false) {
  if(!initial && (base.paused || base.next>Date.now())) return base;
  const run=async()=>{
    let prior=await saved(key);
    if(!prior || Date.parse(base.publishedAt)>Date.parse(prior.publishedAt))prior=base;
    if(initial || prior.paused || prior.next>Date.now() || Date.parse(prior.fetchedAt)+ttl[key]>Date.now()) return prior;
    let result;
    try {
      const data=await download(key,prior);
      result={...data,error:null,next:Date.now()+ttl[key]};
    } catch(error) {
      const paused=key!=='full' && !!error.status;
      result={...prior,paused,error:error.message+(paused?' · refresh paused for review':''),next:Date.now()+ttl[key]};
    }
    const store=await storage;
    try {
      if(!store) throw Error();
      await store.put(path(key),new Response(JSON.stringify(result)));
    } catch { memory.set(key,result); }
    return result;
  };
  return navigator.locks ? navigator.locks.request('orbital-feed-'+key,run) : run();
}

export async function staticCatalog(initial,knownVersion) {
  if(!initial && last && last.version===knownVersion && last.next>Date.now()) return null;
  const head=await get('/feeds/revision.json').then(r=>r.json()).catch(()=>revision);
  if(!seed || head!==revision) {
    const data=await (await get('/feeds/catalog.json')).json();
    if(!data?.full?.elements?.length || !Array.isArray(data.active?.elements) || !data.labels?.objects ||
       !Number.isFinite(data.version)) throw Error('Invalid static catalog');
    seed=data;
    revision=head;
  }
  const [full,active]=await Promise.all([refresh('full',seed.full,initial),refresh('active',seed.active,initial)]);
  seed.full=full;
  seed.active=active;
  const sources={full:{...full,label:'Space-Track via Above Us'},active:{...active,label:'CelesTrak Active'},push:{elements:[]}};
  const version=Math.max(Date.parse(full.publishedAt),Date.parse(active.publishedAt),seed.version);
  const stale=s=>!!s.error||Date.now()-Date.parse(s.publishedAt)>24*hour;
  const id=JSON.stringify([full.publishedAt,active.publishedAt,full.error,active.error,revision,stale(full),stale(active)]);
  if(last?.id!==id) {
    last={version:Math.max(version,(last?.version??0)+1),id};
  }
  last.next=initial?0:Date.now()+5*60000-1000;
  if(last.version===knownVersion) return null;
  const feed=catalogRecords(sources,seed.labels,false,last.version);
  for(const source of feed.sources)source.cached=stale(source);
  return feed;
}

export async function environmentTable(key) {
  const result=await refresh(key);
  if(!result.body || result.error) throw Error('CelesTrak unavailable. '+(result.error??'')+' Import a saved CSV.');
  return new Response(result.body);
}
