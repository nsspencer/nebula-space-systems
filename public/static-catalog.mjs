// Static sites have no push endpoint. Coordinate refreshes across open tabs.
import {catalogElements} from './elements.mjs';
import {catalogRecords} from './catalog-records.mjs';
import {feedOrigin,DISCONNECTED} from './site-mode.mjs';
import {published} from './published-feeds.mjs';

const hour=3600000;
const ttl={full:hour,space:3*hour,eop:24*hour};
const celes='https://celestrak.org';
const above='https://aboveus.space';
const storage=!DISCONNECTED&&globalThis.caches?.open('orbital-static-feeds-v1').catch(()=>null);
let seed, revision, last, remote, pendingCold;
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
  // Active is published once with the site, never requested per viewer.
  if(key!=='full')throw Error('Unknown catalog source');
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
  return {...catalogElements(await new Response(stream).text()),version:manifest.version,publishedAt,manifest};
}

let bundled;
export async function bundledIdentity(id){
  if(!feedOrigin||DISCONNECTED)return;
  // One same-origin, optional lookup shared by all subsequent selections.
  bundled??=get('/feeds/identities.json').then(r=>r.json()).catch(()=>null);
  return (await bundled)?.[id];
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
  let checked=false;
  if(feedOrigin){
    let next;
    if(initial){
      next=await published('catalog',{localOnly:true});
      if(!next&&!seed){
        // Cold start. Avoid parsing and propagating the entire bundled sky
        // just to replace it seconds later. A slow CDN mustn't block startup.
        pendingCold??=published('catalog');
        let timer;
        try{
          next=await Promise.race([pendingCold,new Promise(resolve=>{timer=setTimeout(resolve,2500);})]);
        }finally{clearTimeout(timer);}
        if(next){pendingCold=null;checked=!next.cached;}
      }
    }else{
      next=await (pendingCold??published('catalog',{prior:remote}));
      pendingCold=null;
    }
    if(next&&(!remote||next.sequence>=remote.sequence)){
      remote=next;
      seed=next.value;
      revision=next.sha256;
    }
  }
  const head=feedOrigin?revision:await get('/feeds/revision.json').then(r=>r.json()).catch(()=>revision);
  if(!seed || (!feedOrigin&&head!==revision)) {
    const data=await (await get('/feeds/catalog.json')).json();
    if(!data?.full?.elements?.length || !Array.isArray(data.active?.elements) || !data.labels?.objects ||
       !Number.isFinite(data.version)) throw Error('Invalid static catalog');
    // Retain a newer Active release during a temporary CDN rollback.
    if(!DISCONNECTED && seed && Date.parse(seed.active.publishedAt)>Date.parse(data.active.publishedAt))data.active=seed.active;
    seed=data;
    revision=head;
  }
  const full=feedOrigin||DISCONNECTED?seed.full:await refresh('full',seed.full,initial);
  const active=seed.active;
  seed.full=full;
  const label=full.provider==='supplemented'?'CelesTrak via Caelo Works + retained Space-Track elements':
    full.provider==='space-track'?'Space-Track GP':'Space-Track via Above Us';
  const sources={full:{...full,label},active:{...active,label:'CelesTrak Active'},push:{elements:[]}};
  const version=Math.max(Date.parse(full.publishedAt),Date.parse(active.publishedAt),seed.version);
  const stale=s=>!!s.error||!!feedOrigin&&(!remote||remote.cached===true)||Date.now()-Date.parse(s.publishedAt)>24*hour;
  const id=JSON.stringify([full.publishedAt,active.publishedAt,full.error,active.error,revision,stale(full),stale(active)]);
  if(last?.id!==id) {
    last={version:Math.max(version,(last?.version??0)+1),id};
  }
  last.next=initial&&!checked?0:Date.now()+5*60000-1000;
  if(last.version===knownVersion) return null;
  const feed=catalogRecords(sources,seed.labels,DISCONNECTED,last.version);
  if(remote)feed.origin=feedOrigin+'/feeds/blobs/'+remote.sha256+'.gz';
  for(const source of feed.sources)source.cached=stale(source);
  return feed;
}

export async function environmentTable(key) {
  if(!['space','eop'].includes(key))throw Error('Unknown environmental table');
  if(DISCONNECTED){
    const response=await get('/feeds/'+key+'.csv');
    return new Response(response.body,{headers:{'x-orbit-source':'disconnected'}});
  }
  if(feedOrigin){
    const result=await published(key);
    if(!result)throw Error('Published table unavailable. Import a saved CSV.');
    return new Response(result.value,{headers:{'x-orbit-source':result.cached?'cached':'published'}});
  }
  const result=await refresh(key);
  if(!result.body || result.error) throw Error('CelesTrak unavailable. '+(result.error??'')+' Import a saved CSV.');
  return new Response(result.body);
}
