// NASA GIBS Aqua AIRS L2 total cloud fraction, daily polar composites.
// Zero is unobserved. 1..255 encode valid clear through overcast samples.
const ROOT='https://gibs.earthdata.nasa.gov/';
const LAYER='AIRS_L2_Total_Cloud_Fraction_Polar';
const DAY=86400000, RAD=Math.PI/180;
const SIZE=1024, TILE=512;
const date=t=>new Date(t).toISOString().slice(0,10);

async function request(url){
  const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
    cache:'no-cache',signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw Error('Unavailable polar map');
  return r;
}

// Use NASA's interval definitions, not an RGB luminance approximation.
export function airPalette(xml){
  const table=new Map();
  for(const [,r,g,b,lo,hi] of xml.matchAll(/rgb="(\d+),(\d+),(\d+)" transparent="false" sourceValue="\[([\d.]+),([\d.]+)/g)){
    if(!(0<=+lo && +lo<+hi && +hi<=1))throw Error('Invalid AIRS fraction');
    table.set((r<<16)|(g<<8)|+b,1+Math.round(127*(+lo + +hi)));
  }
  if(table.size!==250)throw Error('Unknown AIRS color scale');
  return table;
}

async function tile(url,day,palette){
  const r=await request(url);
  if(Date.parse(r.headers.get('layer-time-actual'))!==Date.parse(day))throw Error('Substituted AIRS day');
  const blob=await r.blob();
  if(blob.size<24 || blob.size>2e6)throw Error('Invalid polar image size');
  const h=new DataView(await blob.slice(0,24).arrayBuffer());
  if(h.getUint32(0)!==0x89504e47 || h.getUint32(16)!==TILE || h.getUint32(20)!==TILE)throw Error('Invalid AIRS tile');
  const img=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'});
  const canvas=new OffscreenCanvas(TILE,TILE);
  try{
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(img,0,0);
    const rgba=ctx.getImageData(0,0,TILE,TILE).data;
    const out=new Uint8Array(TILE*TILE);
    for(let i=0,k=0;i<out.length;i++,k+=4){
      if(rgba[k+3]===255)out[i]=palette.get((rgba[k]<<16)|(rgba[k+1]<<8)|rgba[k+2])??0;
    }
    return out;
  }finally{img.close();canvas.width=canvas.height=1;}
}

// EPSG:3413 and EPSG:3031, WGS84 polar stereographic variant B.
// Matrix level 0 has four 512px tiles, extending +/-4194304 metres.
const e=Math.sqrt(0.0066943799901413165);
function t(phi){
  const v=e*Math.sin(phi);
  return Math.tan(Math.PI/4-phi/2)*Math.pow((1+v)/(1-v),e/2);
}
function radius(north,lat){
  const std=(north?70:71)*RAD;
  return 6378137*Math.cos(std)/Math.sqrt(1-(e*Math.sin(std))**2)*t(lat*RAD)/t(std)/8192;
}
export function polarPosition(north,lat,lon){
  const r=radius(north,Math.abs(lat)),a=(lon+(north?45:0))*RAD;
  return [511.5+r*Math.sin(a),511.5+(north?1:-1)*r*Math.cos(a)];
}

export function projectCap(north,grid,width=7200){
  const rows=width/12, out=new Uint8Array(width*rows);
  const ux=new Float64Array(width),uy=new Float64Array(width);
  for(let x=0;x<width;x++){
    const a=((x+.5)*360/width-180+(north?45:0))*RAD;
    ux[x]=Math.sin(a);uy[x]=(north?1:-1)*Math.cos(a);
  }
  for(let y=0,k=0;y<rows;y++){
    const r=radius(north,90-(y+.5)*360/width);
    for(let x=0;x<width;x++,k++){
      const u=511.5+ux[x]*r,v=511.5+uy[x]*r;
      const i=Math.floor(u),j=Math.floor(v),p=j*SIZE+i;
      const a=u-i,b=v-j;
      const l=grid[p],m=grid[p+1],n=grid[p+SIZE],o=grid[p+SIZE+1];
      // Transparent cells never count as clear. Do not extend across holes.
      if(!grid[Math.round(v)*SIZE+Math.round(u)])continue;
      const sum=((1-a)*l+a*m)*(1-b)+((1-a)*n+a*o)*b;
      const w=((l?1-a:0)+(m?a:0))*(1-b)+((n?1-a:0)+(o?a:0))*b;
      out[k]=Math.round(sum/w);
    }
  }
  return out;
}

async function loadCap(north,now,palette,cache){
  const base=ROOT+'wmts/epsg'+(north?'3413':'3031')+'/best/';
  const first=date(now-DAY),last=date(now);
  const xml=await (await request(base+'1.0.0/'+LAYER+'/default/1km/all/'+first+'--'+last+'.xml')).text();
  const domain=xml.match(/<Domain>([^<]+)<\/Domain>/)?.[1]??'';
  const grid=new Uint8Array(SIZE*SIZE),days=[];
  for(const day of [last,first]){
    let used=false;
    for(let j=0;j<2;j++)for(let i=0;i<2;i++){
      const key=day+'/'+j+'/'+i;
      let data=cache.get(key);
      if(domain.includes(day) && (!data || !data.final)){
        try{
          const bytes=await tile(base+LAYER+'/default/'+day+'/1km/0/'+j+'/'+i+'.png',day,palette);
          if(bytes.some(Boolean)){
            data={bytes,final:day===first && now-Date.parse(last)>6*3600000};
            cache.set(key,data);
          }
        }catch{ /* Keep this quadrant's last successful retrieval for this day. */ }
      }
      if(!data)continue;
      for(let y=0,k=0;y<TILE;y++){
        let p=(y+j*TILE)*SIZE+i*TILE;
        for(let x=0;x<TILE;x++,k++,p++)if(!grid[p] && data.bytes[k]){
          grid[p]=data.bytes[k];used=true;
        }
      }
    }
    if(used)days.push(day);
  }
  if(!days.length)throw Error('No recent AIRS maps');
  return {days,pixels:projectCap(north,grid)};
}

// Refresh independently of the ten-minute geostationary imagery. Keep the
// last two UTC dates only, and never wait for a network request to render.
export function polarFeed(load=loadCap,colors=async()=>airPalette(await (await request(ROOT+'colormaps/v1.3/AIRS_Total_Cloud_Fraction.xml')).text())){
  const cache={north:new Map(),south:new Map()};
  let next=0,running=false,serial=0,frame={},palette;
  function set(key,value){
    const old=frame[key];
    if(old && value && old.days.join()===value.days.join() && !old.pixels.some((p,i)=>value.pixels[i]!==p))return;
    frame={...frame,[key]:value};serial++;
  }
  async function refresh(now){
    palette??=await colors();
    for(const key of ['north','south']){
      try {set(key,await load(key==='north',now,palette,cache[key]));}
      catch{ /* A missing hemisphere does not suppress the other. */ }
    }
  }
  return function poll(now){
    const first=date(now-DAY);
    for(const key of ['north','south']){
      for(const path of cache[key].keys())if(path.slice(0,10)<first)cache[key].delete(path);
      if(frame[key]?.days.some(day=>day<first)){set(key,null);next=0;}
    }
    if(!running && now>=next){
      running=true;
      refresh(now).catch(()=>{}).finally(()=>{
        next=now+(frame.north && frame.south?30:5)*60000;
        running=false;
      });
    }
    return {frame,meta:{serial,refreshing:running,north:frame.north?.days??[],south:frame.south?.days??[]}};
  };
}
