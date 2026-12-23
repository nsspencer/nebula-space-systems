// Worker-only transport. Keep at most two classified fields per region.
import {EUMET,get,sectors,candidates,readGibs,requestMeteosat,HEIGHT} from './cloud-sources.mjs';
import {latestRegionalTime,cloudStatus} from './cloud-times.mjs';
import {CLOUD_REGIONS} from './orbit-imagery.mjs';
import {coverage} from './cloud-coverage.mjs';
import {releaseAssets} from './site-mode.mjs';

const minute=60000;
const history=new Map();
let next=0, regions={}, backfill=false, pending;
const published=new Map();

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

async function observe(s,time,scale=1) {
  let raw;
  if(s.msg){
    // Wait for both requests to settle before starting another pair. A late
    // or interrupted mask must never get paired with a different IR scan.
    const pair=await Promise.allSettled([false,true].map(async mask=>
      checkedPNG(await requestMeteosat(s,time,mask,scale),s.width/scale,HEIGHT/scale)));
    for(const result of pair)if(result.status==='rejected')throw result.reason;
    raw=await packMeteosat(pair.map(r=>r.value),s.width,HEIGHT);
  } else raw=await readGibs(decodePNG,resize,s,time);
  const id=sectors.indexOf(s).toString(16)+scale+time.toString(16).padStart(22,'0');
  return {id,time,scale,data:coverage(s,raw)};
}

export async function readStaticScan(id) {
  if(published.has(id))return published.get(id);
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
  // One sector at a time per provider. Never stall the Pacific on an
  // Atlantic map request, or let older scans delay the latest observations.
  async function update(s,priors){
    const scans=(history.get(s.name)??[]).filter(item=>now-item.time<90*minute);
    history.set(s.name,scans);
    const times=await candidates(s,capabilities,now).catch(()=>[]);
    for(const time of times){
      const same=time===scans[0]?.time;
      if(time<scans[0]?.time || (same && scans[0].scale===1))break;
      // A small, current pair gets both MSG regions on screen first. Upgrade
      // it in place on the next pass, never treating it as a motion baseline
      // for its own higher-resolution replacement.
      const scale=s.msg&&!scans.length&&!backfill?4:1;
      try {
        const scan=await observe(s,time,scale).catch(error=>{
          if(!s.msg || same || scale!==1)throw error;
          return observe(s,time,4);
        });
        if(same)scans[0]=scan;
        else { scans.splice(1);scans.unshift(scan); }
        break;
      } catch { /* Newly indexed scans may not yet be complete. */ }
    }
    if(scans.length===2 && scans[0].time-scans[1].time>30*minute) scans.pop();
    if(backfill && scans.length===1) {
      const prior=times.find(t=>scans[0].time-t>=5*minute && scans[0].time-t<=30*minute);
      if(prior)priors.push({s,prior,scans});
    }
  }
  async function group(msg){
    const priors=[];
    for(const s of sectors)if(s.msg===msg)await update(s,priors);
    for(const {s,prior,scans} of priors){
      try {scans.push(await observe(s,prior,scans[0].scale));}catch { /* Retry on next update. */ }
    }
  }
  await Promise.all([detail,group(false),releaseAssets.meteosat && group(true)]);
}

export async function staticWeather() {
  if(!pending && Date.now()>=next){
    pending=acquire(Date.now()).finally(()=>{
      next=Date.now()+(backfill?5*minute:8000);
      backfill=true;
      pending=null;
    });
  }
  // Publish complete sectors as they arrive. Polling shares the same work,
  // even when the provider takes longer than one polling interval.
  if(pending){
    let timer;
    try { await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(resolve,6000);})]); }
    finally { clearTimeout(timer); }
  }
  // Pin the exact buffers in this manifest through the tracking call, even
  // if another sector finishes or rotates its history in the meantime.
  published.clear();
  const pairs=[],observations={},previews=[],serverTime=Date.now();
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
  const refreshing=!!pending||next-serverTime<=8000;
  if(!pairs.length)return {status:pending?'checking':'reference',serverTime,refreshing};
  const epoch=Math.max(...Object.values(observations));
  const revision=pairs.map(s=>s.current).join('.');
  const tracking={native:true,pairs,epoch,revision:revision+'-'+pairs.map(s=>s.prior??'').join('.')};
  return {serverTime,regions,observations,previews,revision,tracking,native:true,
    refreshing,status:cloudStatus(observations,serverTime,false)};
}
