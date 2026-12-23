import {createHash} from 'node:crypto';
import {parseElements} from '../elements.mjs';

const day=86400000;
const base='https://raw.githubusercontent.com/caelo-works/tle-mirror/main/tle/';
const digest=b=>createHash('sha256').update(b).digest('hex');
export const supplementalLabel='CelesTrak via Caelo Works + retained Space-Track elements';

// TLEs do not cover every numeric ID in the GP archive. Never discard
// unmatched OMMs, overwrite a newer epoch or round an equal-epoch OMM.
export function supplement(previous,rows,now){
  const ids=new Set(),combined=new Map(previous.elements.map(r=>[r[0],r]));
  let recent=0,updated=0,overlap=0;
  for(const row of rows){
    const [id,,epoch]=row;
    if(ids.has(id)||epoch>now+7*day)throw Error('Unexpected mirror identifier or epoch');
    ids.add(id);
    if(Math.abs(now-epoch)<3.5*day)recent++;
    const old=combined.get(id);
    if(old)overlap++;
    if(!old||old[2]<epoch){
      const next=row.slice();
      if(old?.[1])next[1]=old[1];
      // Preserve owner, type and orbit metadata from the broad source.
      if(old?.length>12)for(let i=12;i<old.length;i++)next[i]=old[i];
      combined.set(id,next);
      updated++;
    }
  }
  if(!rows.length||overlap<previous.elements.length*.90||recent<rows.length*.85)
    throw Error('Partial or stale supplemental catalog');
  return {elements:[...combined.values()],updated,recent,unmatched:previous.elements.length-overlap};
}

async function read(load,name,limit){
  const res=await load(base+name);
  if(res.status!==200||Number(res.headers.get('content-length'))>limit)
    throw Error('Mirror unavailable or too large');
  const chunks=[];
  let size=0;
  for await(const chunk of res.body){
    if((size+=chunk.length)>limit)throw Error('Mirror exceeded byte budget');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function refreshBroad(previous,primary,load,now){
  let latest,problem;
  try{latest=await primary(previous,load);}catch(error){problem=error;}
  if(latest&&Date.parse(latest.publishedAt)<=Date.parse(previous.publishedAt))latest=null;
  const source=latest??previous;
  const primaryDate=source.manifest?.primary?.publishedAt??source.publishedAt;
  if(now-Date.parse(primaryDate)<=day){
    if(problem)throw problem;
    return latest;
  }
  // Only the public catalog and its matching release metadata are used.
  // A failed download leaves the prior validated revision untouched.
  try{
    const sums=(await read(load,'SHA256SUMS',65536)).toString();
    const files=new Map(sums.trim().split(/\r?\n/).map(line=>line.split(/ +/).reverse()));
    const hash=files.get('catalog.tle');
    if(!/^[a-f0-9]{64}$/.test(hash))throw Error('Missing catalog digest');
    if(hash===source.manifest?.mirror?.sha256)return latest;
    const checked=async(name,size)=>{
      const b=await read(load,name,size);
      if(digest(b)!==files.get(name))throw Error('Mirror checksum mismatch');
      return b.toString();
    };
    const stamp=(await checked('updated.txt',128)).trim();
    const time=Date.parse(stamp);
    if(!Number.isFinite(time)||time>now+300000||now-time>day||time<=Date.parse(source.publishedAt))
      throw Error('Invalid or stale mirror timestamp');
    const rows=parseElements(await checked('catalog.tle',16*1024*1024),{strict:true});
    const {elements,updated,recent,unmatched}=supplement(source,rows,now);
    if(!updated)return latest;
    const primaryInfo=source.manifest?.primary??{version:source.version,publishedAt:source.publishedAt,
      origin:'USSPACECOM / Space-Track via Above Us',manifest:source.manifest};
    const version=digest(JSON.stringify(elements));
    const mirror={url:base+'catalog.tle',sha256:hash,publishedAt:stamp,records:rows.length,recent,updated,unmatched};
    return {provider:'supplemented',elements,...(source.identities&&{identities:source.identities}),version,etag:source.etag,publishedAt:stamp,
      fetchedAt:new Date(now).toISOString(),manifest:{version,origin:supplementalLabel,primary:primaryInfo,mirror}};
  }catch(error){
    if(latest)return latest;
    throw problem??error;
  }
}
