// Static feed protocol. The calling installation owns its transport and
// pending revision, so readers never share an in-flight result across sites.
const cache=globalThis.caches?.open('orbital-releases-v1').catch(()=>null);
const limit=32*1024*1024;
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
const valid=entry=>entry && /^[a-f0-9]{64}$/.test(entry.sha256)&&
  [entry.size,entry.raw].every(n=>Number.isSafeInteger(n)&&n>0&&n<=limit);
export function validateManifest(head){
  if(head.schema!==1||!Number.isSafeInteger(head.sequence)||head.sequence<1||
     !Number.isFinite(head.publishedAt)||!['catalog','sites','eop','space','provenance'].every(k=>valid(head.files?.[k])))
    throw Error('Invalid feed revision');
  return head;
}
export async function decode(key,bytes,entry){
  if(!valid(entry)||bytes.byteLength!==entry.size||await digest(bytes)!==entry.sha256)
    throw Error('Feed integrity check failed');
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const raw=new Uint8Array(entry.raw);
  let offset=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      raw.set(value,offset);
      offset+=value.length;
    }
  }finally{await reader.cancel().catch(()=>{});}
  if(offset!==raw.length)throw Error('Incomplete feed');
  const text=new TextDecoder().decode(raw);
  if(key==='space'||key==='eop'){
    if(!text.startsWith('DATE,'))throw Error('Invalid table');
    return text;
  }
  const value=JSON.parse(text);
  if(key==='catalog'&&(!value?.full?.elements?.length||!value.active?.elements?.length||!value.labels?.objects||
    !Number.isFinite(value.version)||![value.full,value.active].every(s=>Number.isFinite(Date.parse(s.publishedAt)))))
    throw Error('Invalid public catalog');
  if(key==='sites'&&(!value.features?.length||!value.features.every(f=>/^[a-z0-9-]+\.glb$/.test(f.properties.model)
    && f.geometry.coordinates.every(Number.isFinite))))throw Error('Invalid site records');
  return value;
}
export async function readFeed(site,key,{localOnly=false,prior}={}){
  if(!['catalog','sites','space','eop'].includes(key))return;
  const {slot,request}=site;
  const store=await cache;
  let cached,meta;
  try{
    cached=await store?.match(slot(key));
    if(cached)meta=JSON.parse(cached.headers.get('x-orbit-asset'));
  }catch{cached=null;}
  const restore=async()=>{
    if(!cached||!valid(meta)||!Number.isSafeInteger(meta.sequence))return;
    try{return {...meta,value:await decode(key,await cached.arrayBuffer(),meta)};}catch{return;}
  };
  if(localOnly)return restore();
  try{
    site.pending??=request('revision.json').then(r=>r.json()).then(validateManifest).finally(()=>{site.pending=null;});
    const {sequence,files}=await site.pending;
    const entry={...files[key],sequence};
    if(sequence<Math.max(meta?.sequence??0,prior?.sequence??0))throw Error('Older public revision');
    if(prior?.sha256===entry.sha256)return {...entry,value:prior.value};
    if(meta?.sha256===entry.sha256){
      const saved=await restore();
      if(saved)return {...entry,value:saved.value};
    }
    const bytes=await (await request('blobs/'+entry.sha256+'.gz')).arrayBuffer();
    const value=await decode(key,bytes,entry);
    const commit=async()=>{
      if(!store)return;
      const existing=await store.match(slot(key));
      if(existing&&JSON.parse(existing.headers.get('x-orbit-asset'))?.sequence>sequence)return;
      await store.put(slot(key),new Response(bytes,{headers:{'x-orbit-asset':JSON.stringify(entry)}}));
    };
    try{
      if(navigator.locks)await navigator.locks.request('orbital-cache-'+key,commit);
      else await commit();
    }catch{ /* Private browsing or storage pressure cannot block an update. */ }
    return {...entry,value};
  }catch{
    const fallback=prior??await restore();
    return fallback && {...fallback,cached:true};
  }
}
