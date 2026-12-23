// Worker-only transport. Keep at most two classified fields per region.
import {EUMET,get,sectors,candidates,readGibs,readMeteosat,packChannels} from './cloud-sources.mjs';
import {latestRegionalTime,cloudStatus} from './cloud-times.mjs';
import {CLOUD_REGIONS} from './orbit-imagery.mjs';
import {coverage} from './cloud-coverage.mjs';
import {releaseAssets} from './site-mode.mjs';

const minute=60000;
const history=new Map();
let next=0, regions={}, backfill=false;

export async function decodePNG(response,width,height) {
  const blob=await response.blob();
  if(blob.size<24||blob.size>24000000)throw Error('Invalid cloud image size');
  const header=new DataView(await blob.slice(0,24).arrayBuffer());
  if(header.getUint32(0)!==0x89504e47 || header.getUint32(16)!==width || header.getUint32(20)!==height)
    throw Error('Invalid cloud dimensions');
  const image=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
  const canvas=new OffscreenCanvas(width,height);
  try {
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image,0,0);
    return ctx.getImageData(0,0,width,height).data;
  } finally {image.close(); canvas.width=canvas.height=1;}
}

// Match libvips' half-pixel offset and replicated edges on magnification.
function cubic(a,b,c,d,t) {
  return b+0.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
}
export function resize(data,width,height,left,top,w,h,outWidth,outHeight) {
  const temp=new Float32Array(h*outWidth), out=new Uint8ClampedArray(outWidth*outHeight);
  for(let x=0;x<outWidth;x++){
    const u=x*w/outWidth-.5, i=Math.floor(u);
    const a=left+Math.max(0,i-1),b=left+Math.max(0,i),c=left+Math.min(w-1,i+1),d=left+Math.min(w-1,i+2);
    for(let y=0;y<h;y++){
      const p=(y+top)*width;
      temp[y*outWidth+x]=cubic(data[p+a],data[p+b],data[p+c],data[p+d],u-i);
    }
  }
  for(let y=0;y<outHeight;y++){
    const v=y*h/outHeight-.5, j=Math.floor(v);
    const a=Math.max(0,j-1)*outWidth,b=Math.max(0,j)*outWidth,c=Math.min(h-1,j+1)*outWidth,d=Math.min(h-1,j+2)*outWidth;
    for(let x=0;x<outWidth;x++)out[y*outWidth+x]=cubic(temp[a+x],temp[b+x],temp[c+x],temp[d+x],v-j);
  }
  return new Uint8Array(out.buffer);
}

async function observe(s,time) {
  const raw=s.msg ? packChannels(await readMeteosat(decodePNG,s,time),await readMeteosat(decodePNG,s,time,true))
    : await readGibs(decodePNG,resize,s,time);
  const id=sectors.indexOf(s).toString(16)+time.toString(16).padStart(23,'0');
  return {id,time,data:coverage(s,raw)};
}

export async function readStaticScan(id) {
  for (const scans of history.values()) for (const scan of scans) if(scan.id===id)return scan.data;
  throw Error('Expired observation');
}

async function acquire(now) {
  const capabilities=!releaseAssets.meteosat ? Promise.resolve('') : get(EUMET+'?service=WMS&version=1.3.0&request=GetCapabilities',13000)
    .then(r=>r.text()).catch(()=>'');
  const detail=Promise.all(CLOUD_REGIONS.map(async ({product})=>{
    const time=await latestRegionalTime(product,now).catch(()=>null);
    if(time && now-Date.parse(time)<60*minute)regions[product]=time;
    else delete regions[product];
  }));
  // Avoid simultaneous full-resolution MSG decodes. Backfill only after
  // publishing the first image, so a slow prior scan cannot delay first paint.
  for(const s of sectors){
    if(s.msg&&!releaseAssets.meteosat)continue;
    const scans=(history.get(s.name)??[]).filter(item=>now-item.time<90*minute);
    history.set(s.name,scans);
    const times=await candidates(s,capabilities,now).catch(()=>[]);
    for(const time of times){
      if(time<=scans[0]?.time) break;
      try {
        const scan=await observe(s,time);
        scans.splice(1);
        scans.unshift(scan);
        break;
      } catch { /* Newly indexed scans may not yet be complete. */ }
    }
    if(scans.length===2 && scans[0].time-scans[1].time>30*minute) scans.pop();
    if(backfill && scans.length===1) {
      const prior=times.find(t=>scans[0].time-t>=5*minute && scans[0].time-t<=30*minute);
      if(prior)try {scans.push(await observe(s,prior));}catch { /* Motion starts at the next valid scan. */ }
    }
  }
  await detail;
}

export async function staticWeather() {
  if(Date.now()>=next){
    await acquire(Date.now());
    next=Date.now()+(backfill?5*minute:8000);
    backfill=true;
  }
  const pairs=[],observations={},serverTime=Date.now();
  for(const s of sectors){
    const [current,prior]=history.get(s.name)??[];
    if(!current || serverTime-current.time>=90*minute)continue;
    observations[s.name]=current.time;
    pairs.push({...s,time:current.time,current:current.id,coverage:true,
      ...(prior && {from:prior.time,prior:prior.id,priorCoverage:true})});
  }
  if(!pairs.length)return {status:'reference',serverTime};
  const epoch=Math.max(...Object.values(observations));
  const revision=pairs.map(s=>s.current).join('.');
  const tracking={native:true,pairs,epoch,revision:revision+'-'+pairs.map(s=>s.prior??'').join('.')};
  return {serverTime,regions,observations,revision,tracking,native:true,
    refreshing:next-serverTime<=8000,status:cloudStatus(observations,serverTime,false)};
}
