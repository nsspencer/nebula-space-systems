// Worker-only transport. Keep at most two classified fields per region.
import {EUMET,get,sectors,candidates,readGibs,requestMeteosat,HEIGHT} from './cloud-sources.mjs';
import {latestRegionalTime,cloudStatus} from './cloud-times.mjs';
import {CLOUD_REGIONS} from './orbit-imagery.mjs';
import {coverage} from './cloud-coverage.mjs';
import {releaseAssets} from './site-mode.mjs';

const minute=60000;

async function checkedPNG(response,width,height) {
  const blob=await response.blob();
  if(blob.size<24||blob.size>24000000)throw Error('Invalid cloud image size');
  const header=new DataView(await blob.slice(0,24).arrayBuffer());
  if(header.getUint32(0)!==0x89504e47 || header.getUint32(16)!==width || header.getUint32(20)!==height)
    throw Error('Invalid cloud dimensions');
  return blob;
}
export async function decodePNG(response,width,height,outWidth=width,outHeight=height) {
  const blob=await checkedPNG(response,width,height);
  const image=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
  const canvas=new OffscreenCanvas(outWidth,outHeight);
  try {
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image,0,0,outWidth,outHeight);
    return ctx.getImageData(0,0,outWidth,outHeight).data;
  } finally {image.close(); canvas.width=canvas.height=1;}
}

// Match libvips' half-pixel offset and replicated edges on magnification.
function cubic(a,b,c,d,t) {
  return b+0.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
}
export function resize(data,width,height,left,top,w,h,outWidth,outHeight) {
  // Four horizontally filtered rows suffice for bicubic interpolation.
  const temp=new Float32Array(4*outWidth), out=new Uint8ClampedArray(outWidth*outHeight);
  let next=0;
  function row(y){
    const r=Math.min(h-1,Math.max(0,y));
    while(next<=r){
      const p=(next+top)*width,offset=(next%4)*outWidth;
      for(let x=0;x<outWidth;x++){
        const u=x*w/outWidth-.5, i=Math.floor(u);
        const a=left+Math.max(0,i-1),b=left+Math.max(0,i),c=left+Math.min(w-1,i+1),d=left+Math.min(w-1,i+2);
        temp[offset+x]=cubic(data[p+a],data[p+b],data[p+c],data[p+d],u-i);
      }
      next++;
    }
    return (r%4)*outWidth;
  }
  for(let y=0;y<outHeight;y++){
    const v=y*h/outHeight-.5, j=Math.floor(v);
    const a=row(j-1),b=row(j),c=row(j+1),d=row(j+2);
    for(let x=0;x<outWidth;x++)out[y*outWidth+x]=cubic(temp[a+x],temp[b+x],temp[c+x],temp[d+x],v-j);
  }
  return new Uint8Array(out.buffer);
}

// Keep the two downloads concurrent. Decode one at a time and read back
// strips directly into the three sensor planes, with the same center
// coverage checks as validCoverage. Never retain two full RGBA scans.
export async function packMeteosat(blobs,width,height){
  const n=width*height, data=new Uint8Array(n*3), strip=128;
  const canvas=new OffscreenCanvas(width,strip);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  try{
    for(let channel=0;channel<2;channel++){
      const image=await createImageBitmap(blobs[channel],{premultiplyAlpha:'none',colorSpaceConversion:'none'});
      let count=0,valid=0,min=255,max=0;
      try{
        for(let top=0;top<height;top+=strip){
          const rows=Math.min(strip,height-top);
          ctx.clearRect(0,0,width,strip);
          ctx.drawImage(image,0,-top,width,height);
          const rgba=ctx.getImageData(0,0,width,rows).data;
          for(let i=top*width,p=0;p<rgba.length;i++,p+=4){
            data[channel*n+i]=channel?Math.min(rgba[p],rgba[p+1]):rgba[p];
            if(rgba[p+3])data[2*n+i]|=1<<channel;
          }
          for(let y=height>>2;y<height*.75;y+=13){
            if(y<top||y>=top+rows)continue;
            for(let x=0;x<width;x+=13){
              const p=4*((y-top)*width+x);
              count++;
              if(rgba[p+3]<128)continue;
              valid++;min=Math.min(min,rgba[p]);max=Math.max(max,rgba[p]);
            }
          }
        }
      }finally{image.close();}
      if(valid<=count*.9||max-min<=14)throw Error('Incomplete scan');
    }
    return data;
  }finally{canvas.width=canvas.height=1;}
}

async function observe(s,time,scale=1,decode=task=>task()) {
  const id=sectors.indexOf(s).toString(16)+scale+time.toString(16).padStart(22,'0');
  const classify=raw=>({id,time,scale,data:coverage(s,raw)});
  if(!s.msg)return classify(await readGibs(decodePNG,resize,s,time));
  // A late or interrupted mask must never get paired with another IR scan.
  const pair=await Promise.allSettled([false,true].map(async mask=>
    checkedPNG(await requestMeteosat(s,time,mask,scale),s.width/scale,HEIGHT/scale)));
  for(const result of pair)if(result.status==='rejected')throw result.reason;
  return decode(async()=>classify(await packMeteosat(pair.map(r=>r.value),s.width,HEIGHT)));
}

const liveSources={
  candidates,observe,latestRegionalTime,
  parallelPreviews:!globalThis.navigator?.connection?.saveData &&
    !/2g|3g/.test(globalThis.navigator?.connection?.effectiveType),
  capabilities:()=>get(EUMET+'?service=WMS&version=1.3.0&request=GetCapabilities',13000).then(r=>r.text()),
};

async function acquire({now,history,regions,backfill,ready,source}) {
  const capabilities=!releaseAssets.meteosat ? Promise.resolve('') : source.capabilities().catch(()=>'');
  const detail=Promise.all(CLOUD_REGIONS.map(async ({product})=>{
    const time=await source.latestRegionalTime(product,now).catch(()=>null);
    // A transient catalog failure must not evict a current observation.
    // Both times are ISO seconds in UTC, so a lagging catalog cannot roll back.
    if(time && (!regions[product] || time>regions[product]))regions[product]=time;
    if(now-Date.parse(regions[product])>=60*minute)delete regions[product];
  }));
  // Overlap small time-index requests, but keep the much larger scan
  // downloads and their decode buffers serialized per provider.
  const available=new Map(sectors.filter(s=>!s.msg || releaseAssets.meteosat)
    .map(s=>[s,source.candidates(s,capabilities,now).catch(()=>[])]));
  // Both small preview pairs can be on the wire together. Pack and classify
  // only one at a time so only one set of full-sized scratch planes exists.
  let decoding=Promise.resolve();
  function decode(task){
    const result=decoding.then(task);
    decoding=result.then(()=>{},()=>{});
    return result;
  }
  async function update(s,priors){
    const scans=(history.get(s.name)??[]).filter(item=>now-item.time<90*minute);
    history.set(s.name,scans);
    const times=await available.get(s);
    for(const time of times){
      const same=time===scans[0]?.time;
      if(time<scans[0]?.time || (same && scans[0].scale===1))break;
      // A small, current pair gets both MSG regions on screen first. Upgrade
      // it in place on the next pass, never treating it as a motion baseline
      // for its own higher-resolution replacement.
      const scale=s.msg&&!scans.length&&!backfill?4:1;
      try {
        const scan=await source.observe(s,time,scale,decode).catch(error=>{
          if(!s.msg || same || scale!==1)throw error;
          return source.observe(s,time,4);
        });
        if(same)scans[0]=scan;
        else { scans.splice(1);scans.unshift(scan); }
        break;
      } catch { /* Newly indexed scans may not yet be complete. */ }
    }
    if(scans.length===2 && scans[0].time-scans[1].time>30*minute) scans.pop();
    if(scans.length)ready();
    if(backfill && scans.length===1) {
      const prior=times.find(t=>scans[0].time-t>=5*minute && scans[0].time-t<=30*minute);
      if(prior)priors.push({s,prior,scans});
    }
  }
  async function group(msg){
    const priors=[];
    if(msg && !backfill && source.parallelPreviews){
      await Promise.all(sectors.filter(s=>s.msg).map(s=>update(s,priors)));
      return;
    }
    for(const s of sectors)if(s.msg===msg)await update(s,priors);
    for(const {s,prior,scans} of priors){
      try {scans.push(await source.observe(s,prior,scans[0].scale));}catch { /* Retry on next update. */ }
    }
  }
  await Promise.all([detail,group(false),releaseAssets.meteosat && group(true)]);
}

function manifest({history,regions,published,serverTime,next,acquisitionPending}) {
  // Pin the exact buffers in this manifest through the tracking call, even
  // if another sector finishes or rotates its history in the meantime.
  published.clear();
  const pairs=[],observations={},previews=[];
  for(const s of sectors){
    const [current,prior]=history.get(s.name)??[];
    if(!current || serverTime-current.time>=90*minute)continue;
    observations[s.name]=current.time;
    if(current.scale>1)previews.push(s.name);
    published.set(current.id,current.data);
    if(prior)published.set(prior.id,prior.data);
    pairs.push({...s,time:current.time,current:current.id,coverage:true,
      ...(prior && {from:prior.time,prior:prior.id,priorCoverage:true})});
  }
  const refreshing=acquisitionPending||next-serverTime<=8000;
  if(!pairs.length)return {status:acquisitionPending?'checking':'reference',serverTime,refreshing,acquisitionPending};
  const epoch=Math.max(...Object.values(observations));
  const revision=pairs.map(s=>s.current).join('.');
  const tracking={native:true,pairs,epoch,revision:revision+'-'+pairs.map(s=>s.prior??'').join('.')};
  return {serverTime,regions:{...regions},observations,previews,revision,tracking,native:true,
    refreshing,acquisitionPending,status:cloudStatus(observations,serverTime,false)};
}

export function createStaticWeather(source=liveSources,clock=()=>Date.now()) {
  const history=new Map(), published=new Map(), regions={};
  let next=0, backfill=false, pending;

  async function readStaticScan(id) {
    if(published.has(id))return published.get(id);
    throw Error('Expired observation');
  }

  async function staticWeather() {
    const now=clock();
    if(!pending && now>=next){
      // Only a cold start waits. Wake on the first usable sector, even if
      // another provider or the regional detail catalog is still downloading.
      let ready;
      const first=new Promise(resolve=>{ready=resolve;});
      pending=acquire({now,history,regions,backfill,ready,source}).finally(()=>{
        next=clock()+(backfill?5*minute:8000);
        backfill=true;
        pending=null;
      });
      let timer;
      if(published.size)ready();
      else timer=setTimeout(ready,6000);
      try { await Promise.race([pending,first]); }
      finally { clearTimeout(timer); }
    }
    // Re-polls only snapshot the current buffers. Never wait again on the
    // same request or start a second provider pass while a scan is in flight.
    return manifest({history,regions,published,serverTime:clock(),next,acquisitionPending:!!pending});
  }
  return {staticWeather,readStaticScan};
}

export const {staticWeather,readStaticScan}=createStaticWeather();
