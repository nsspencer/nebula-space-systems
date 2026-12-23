// Render the authorized copy alone. Never sample a live Studio canvas, DOM,
// browser window or another project. A disposable worker owns this raster.
import {satelliteRecord,stateAt,earthPosition} from './astro.mjs';
import {locationAt} from './geography.mjs';
import {artifactBuilder} from './automation-transfer.mjs';
import {renderPlan,chartSpec,tableSpec,tableCapacity,indexedColumns} from './agent-camera.mjs';
import {readChunks,visualValue,cellQuality} from './automation-reports.mjs';
import {reportMapData} from './report-map.mjs';
import {loadCharts,plotOptions} from './analysis-charts.mjs';
import {repaintStyles} from './trace-editor.mjs';

const deg=Math.PI/180,earth=6378.137;
const wrap=x=>x-360*Math.floor((x+180)/360);

// Reuse the browser's PNG encoder. Copy the compressed scan data into an
// APNG stream one frame at a time. No array of decoded animation frames.
const word=n=>new Uint8Array([n>>>24,n>>>16,n>>>8,n]);
const crc=Uint32Array.from({length:256},(_,i)=>{
  for(let j=0;j<8;j++)i=(i>>>1)^((i&1)?0xedb88320:0);
  return i;
});
export function animationWriter(plan,fps){
  const stream=artifactBuilder();
  let sequence=0,frames=0,header;
  function chunk(name,...data){
    stream.append(word(data.reduce((sum,v)=>sum+v.length,0)));
    let c=0xffffffff;
    for(const part of [new TextEncoder().encode(name),...data]){
      stream.append(part);
      for(const b of part)c=crc[(c^b)&255]^(c>>>8);
    }
    stream.append(word(~c));
  }
  return {
    frame(bytes){
      if(plan.frames===1){stream.append(bytes);frames++;return;}
      let control=false;
      for(let i=8;i+12<=bytes.length;){
        const size=new DataView(bytes.buffer,bytes.byteOffset+i,4).getUint32(0);
        const type=String.fromCharCode(...bytes.subarray(i+4,i+8)),data=bytes.subarray(i+8,i+8+size);
        if(type==='IHDR'){
          if(!header){
            header=data.slice();stream.append(bytes.subarray(0,8));chunk(type,header);chunk('acTL',word(plan.frames),word(0));
          }else if(header.some((v,k)=>data[k]!==v))throw Error('Frame encoding changed during animation.');
        }
        if(type==='IDAT'){
          if(!control){
            chunk('fcTL',word(sequence++),word(plan.width),word(plan.height),word(0),word(0),new Uint8Array([0,1,fps>>>8,fps,0,0]));
            control=true;
          }
          if(frames)chunk('fdAT',word(sequence++),data);else chunk('IDAT',data);
        }
        i+=12+size;
      }
      if(!control)throw Error('Missing PNG frame.');
      frames++;
    },
    finish(){
      if(frames!==plan.frames)throw Error('Incomplete animation.');
      if(frames>1)chunk('IEND');
      return stream.finish();
    }
  };
}
function globeTexture(ctx,map,x,y,r,w,h,lon,lat){
  const image=ctx.createImageData(w,h),c=Math.cos(lat*deg),s=Math.sin(lat*deg);
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const u=(i-x)/r,v=(y-j)/r,d=1-u*u-v*v;
    if(d<0)continue;
    const z=Math.sqrt(d),l=wrap(lon+Math.atan2(u,c*z-s*v)/deg),b=Math.asin(Math.max(-1,Math.min(1,c*v+s*z)))/deg;
    const px=Math.floor((l+180)/360*map.width),py=Math.min(map.height-1,Math.floor((90-b)/180*map.height));
    const p=(py*map.width+px)*4,q=(j*w+i)*4,k=.48+.52*Math.sqrt(z);
    for(let a=0;a<3;a++)image.data[q+a]=map.data[p+a]*k;
    image.data[q+3]=255;
  }
  // putImageData ignores the current transform, so use panel offsets.
  const {e,f}=ctx.getTransform();
  ctx.putImageData(image,e,f);
}
function point(orbit,t,lib){
  const state=stateAt(orbit,t,lib);
  if(!state?.position)return;
  const pos=earthPosition(orbit,state.position,t,lib,lib.gstime(t/86400000+2440587.5));
  const p=lib.eciToGeodetic(pos,0);
  if(!Number.isFinite(p.height))return;
  return [p.longitude/deg,p.latitude/deg,Math.hypot(pos.x,pos.y,pos.z)/earth,Math.atan2(pos.z,Math.hypot(pos.x,pos.y))/deg];
}
function draw(ctx,w,h,v,objects,sites,t,start,lib,texture,layer){
  const target=objects.find(o=>o.id===v.follow);
  if(v.follow&&!target?.point)throw Error('Camera target unavailable at '+new Date(t).toISOString());
  const [lon,lat]=target?.point??[v.longitude??0,v.latitude??0];
  const globe=v.projection==='globe',z=v.zoom??1;
  const r=Math.min(w,h)*.408*z,cx=w*.5,cy=h*.51,scale=Math.min(w/360,(h-45)/180)*z;
  const c=Math.cos(lat*deg),s=Math.sin(lat*deg);
  function project([l,b,d=1,geocentric=b]){
    const a=wrap(l-lon);
    if(!globe)return [cx+a*scale,cy+(lat-b)*scale];
    const phi=geocentric*deg,x=d*Math.cos(phi)*Math.sin(a*deg),y=d*Math.sin(phi),q=d*Math.cos(phi)*Math.cos(a*deg);
    const up=c*y-s*q;
    if(s*y+c*q<0&&x*x+up*up<1)return;
    return [cx+r*x,cy-r*up];
  }
  ctx.save();ctx.beginPath();ctx.rect(0,0,w,h);ctx.clip();
  if(globe){
    if(v.imagery!==false)globeTexture(ctx,texture.pixels,cx,cy,r,w,h,lon,lat);
    ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#050e1e';ctx.fillRect(0,0,w,h);ctx.globalCompositeOperation='source-over';
    ctx.strokeStyle='#78d2fb';ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.stroke();
  }else{
    ctx.fillStyle='#050e1e';ctx.fillRect(0,0,w,h);
    ctx.fillStyle='#102f4c';ctx.fillRect(cx-180*scale,cy+(lat-90)*scale,360*scale,180*scale);
    if(v.imagery!==false){
      ctx.save();ctx.beginPath();ctx.rect(cx-180*scale,cy+(lat-90)*scale,360*scale,180*scale);ctx.clip();ctx.globalAlpha=.86;
      for(const shift of [-360,0,360])ctx.drawImage(texture.image,cx+(shift-180-lon)*scale,cy+(lat-90)*scale,360*scale,180*scale);
      ctx.restore();
    }
  }
  // Split map cells at the current projection seam. On the globe subdivide
  // angular spans and project their edges, clipping at the visible hemisphere.
  if(layer?.cells.length){
    ctx.save();ctx.globalAlpha=.78;
    for(const cell of layer.cells){
      const color=layer.scale.color(cell.value);
      if(!color)continue;
      ctx.fillStyle=color;
      const {north,south,west,east}=cell;
      if(!globe){
        const a=wrap(west-lon),b=a+east-west,y=cy+(lat-north)*scale,dy=(north-south)*scale;
        ctx.fillRect(cx+a*scale,y,(Math.min(b,180)-a)*scale,dy);
        if(b>180)ctx.fillRect(cx-180*scale,y,(b-180)*scale,dy);
      }else{
        const d=Math.max(.5,Math.min(6,180/Math.sqrt(r)));
        const ni=Math.ceil((east-west)/d),nj=Math.ceil((north-south)/d);
        ctx.beginPath();
        for(let i=0;i<ni;i++)for(let j=0;j<nj;j++){
          const l=west+i*(east-west)/ni,b=south+j*(north-south)/nj;
          const dx=(east-west)/ni,dy=(north-south)/nj;
          const corners=[[l,b],[l+dx,b],[l+dx,b+dy],[l,b+dy]],points=corners.map(project);
          let first=true;
          for(let k=0;k<4;k++){
            const a=corners[k],b=corners[(k+1)%4],u=points[k],v=points[(k+1)%4];
            if(u){if(first)ctx.moveTo(...u);else ctx.lineTo(...u);first=false}
            if(!!u===!!v)continue;
            let inside=u?a:b,outside=u?b:a;
            for(let m=0;m<10;m++){
              const mid=[(inside[0]+outside[0])/2,(inside[1]+outside[1])/2];
              if(project(mid))inside=mid;else outside=mid;
            }
            const p=project(inside);
            if(first)ctx.moveTo(...p);else ctx.lineTo(...p);
            first=false;
          }
          if(!first)ctx.closePath();
        }
        ctx.fill();
      }
    }
    ctx.restore();
  }
  function line(n,at,color,width){
    ctx.beginPath();let last;
    for(let i=0;i<=n;i++){
      const p=at(i),xy=p&&project(p);
      if(xy){
        if(!last||!globe&&Math.abs(xy[0]-last[0])>180*scale)ctx.moveTo(...xy);
        else ctx.lineTo(...xy);
      }
      last=xy;
    }
    ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke();
  }
  if(v.grid){
    for(let l=-180;l<180;l+=30)line(90,i=>[l,i*2-90],'#c2eaff55',.7);
    for(let b=-60;b<=60;b+=30)line(180,i=>[i*2-180,b],'#c2eaff55',.7);
  }
  ctx.font='12px monospace';
  const labels=[],occupied=new Set();
  function cells(x,y,width,height){
    const keys=[];
    for(let j=Math.floor(y/6);j<=Math.floor((y+height)/6);j++)
      for(let i=Math.floor(x/6);i<=Math.floor((x+width)/6);i++)keys.push(i+':'+j);
    return keys;
  }
  function mark(p,label,color){
    const xy=p&&project(p);
    if(!xy||xy[0]<0||xy[0]>w||xy[1]<26||xy[1]>h)return;
    ctx.beginPath();ctx.arc(...xy,3.2,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
    if(label&&v.labels!==false){
      labels.push({xy,label,color});
      for(const key of cells(xy[0]-4,xy[1]-4,8,8))occupied.add(key);
    }
  }
  if(layer)for(const site of layer.targets){
    const color=layer.scale.color(site.value);
    if(color)mark([site.longitude,site.latitude],site.label,color);
  }
  if(v.sites!==false)for(const site of sites){
    const p=locationAt(site,t);
    if(p)mark([p.longitude,p.latitude],site.label??site.name??'Site','#ffbe58');
  }
  for(const obj of objects){
    const n=v.samples??120,duration=Math.min(t-start,(v.trailSeconds??3600)*1000);
    if(v.tracks!==false&&duration)line(n,i=>point(obj.orbit,Math.round(t-duration*(1-i/n)),lib),'#83ebff',1.6);
    if(v.vehicles!==false)mark(obj.point,obj.name,'#7bfaff');
  }
  for(const {xy:[x,y],label,color} of labels){
    const width=ctx.measureText(label).width;
    outer:for(const dy of [0,-19,19,-38,38,-57,57])for(const left of [false,true]){
      const u=left?x-11-width:x+11,b=y+dy;
      if(u<4||u+width>w-4||b<36||b>h-10)continue;
      const keys=cells(u,b-7,width,14);
      if(keys.some(k=>occupied.has(k)))continue;
      for(const key of keys)occupied.add(key);
      if(dy){
        ctx.lineWidth=1;ctx.strokeStyle=color+'a0';ctx.beginPath();ctx.moveTo(x,y);
        ctx.lineTo(left?x-9:x+9,b);ctx.stroke();
      }
      ctx.strokeStyle='#041021';ctx.lineWidth=3;ctx.strokeText(label,u,b+4);
      ctx.fillStyle=color;ctx.fillText(label,u,b+4);
      break outer;
    }
  }
  ctx.fillStyle='#05132ce0';ctx.fillRect(0,0,w,26);
  ctx.fillStyle='#bce6fd';ctx.fillText((v.title??(globe?'GLOBE':'MAP'))+'   '+new Date(t).toISOString(),10,18,w-20);
  if(layer){
    const {scale,epoch}=layer;
    ctx.fillStyle='#05132ce0';ctx.fillRect(0,h-24,w,24);
    const bar=Math.min(110,w*.28);
    scale.colors.forEach((color,i)=>{ctx.fillStyle=color;ctx.fillRect(7+i*bar/5,h-16,bar/5+1,7)});
    const legend=scale.available?scale.label(scale.low)+' – '+scale.label(scale.high):'No data';
    ctx.fillStyle='#d5edfa';
    ctx.fillText((v.map.title??scale.title)+' · '+legend+(epoch!=null?' · '+new Date(epoch).toISOString():''),bar+15,h-8,w-bar-21);
  }
  ctx.lineWidth=1;ctx.strokeStyle='#375073';ctx.strokeRect(.5,.5,w-1,h-1);ctx.restore();
}

export const caption=c=>(c.name||c.id)+(c.unit&&c.unit!=='1'&&c.type!=='time'?' ('+c.unit+')':'');
const fmt=(v,digits=5)=>String(Number(v.toPrecision(digits)));
export function displayCell(row,flags,column,digits=7){
  const q=cellQuality(row,flags,column);
  if(q==='excluded')return 'Excluded';
  const value=visualValue(row,flags,column);
  if(value==null)return '—';
  if(column.type==='time')return new Date(value).toISOString();
  if(typeof value==='number')return fmt(value,digits);
  return typeof value==='object'?JSON.stringify(value).slice(0,200):String(value);
}

// Scan immutable chunks in sample order. The live result supplies a single
// page. Neither case needs to build arrays of all the observations.
async function visit(source,spec,accept){
  const {table}=source,{x,pass,series}=spec;
  const interval=table.run?.settings?.stepSeconds??table.run?.provenance?.sources?.[0]?.run?.settings?.stepSeconds;
  let index=0,previous,previousPass;
  for await(const block of source.page?[source.page]:readChunks(source)){
    for(const [j,row] of block.rows.entries()){
      const flags=block.quality?.[j],vx=x?visualValue(row,flags,x):index+1+(source.offset??0);
      const current=pass?visualValue(row,flags,pass):null;
      const gap=index>0&&(previousPass!==current||x?.type==='time'&&interval&&vx-previous>1500*interval);
      for(const trace of series)accept(trace,vx,visualValue(row,flags,trace.field),gap,index);
      previous=vx;previousPass=current;index++;
    }
  }
  if(source.total!=null&&index!==source.total)throw Error('Incomplete plot source.');
}

// Ordered UTC lines need just one min/max pair per pixel. Preserve segment
// boundaries inside a pixel. Other plots use an exact second pass so an XY
// path can turn back on itself, with no sorting or spurious interpolation.
export async function plotSeries(source,view,width,project){
  const spec=chartSpec(source.table,view),{series,x}=spec,timed=x?.type==='time';
  const bounds=view.xLimits??(timed&&project?[project.start,project.end]:null);
  const binned=timed&&bounds&&series.every(s=>s.stroke==='line');
  for(const trace of series)Object.assign(trace,{segment:0,missing:0,valid:0,bins:binned?new Array(width):null});
  let start=Infinity,end=-Infinity,low=Infinity,high=-Infinity,missing=0,last;
  await visit(source,spec,(trace,vx,value,gap)=>{
    if(gap)trace.segment++;
    if(Number.isFinite(vx)){
      if(binned&&trace===series[0]){
        if(vx<=last)throw Error('Plot requires increasing UTC timestamps. Use points for repeated epochs.');
        last=vx;
      }
      if(bounds&&(vx<bounds[0]||vx>bounds[1])){trace.segment++;return}
      start=Math.min(start,vx);end=Math.max(end,vx);
    }
    if(!Number.isFinite(vx)||!Number.isFinite(value)){
      trace.segment++;trace.missing++;missing++;return;
    }
    trace.valid++;
    if(binned){
      const i=Math.floor((width-1)*(vx-bounds[0])/(bounds[1]-bounds[0]));
      const bin=trace.bins[i]??={first:trace.segment,min:value,max:value};
      bin.last=trace.segment;bin.min=Math.min(bin.min,value);bin.max=Math.max(bin.max,value);
    }
    low=Math.min(low,value);high=Math.max(high,value);
  });
  if(!Number.isFinite(low))throw Object.assign(Error('Plot has no valid samples inside the selected interval.'),{code:'NO_SAMPLES'});
  if(bounds)[start,end]=bounds;
  return {...spec,timed,start,end,low,high,missing,bins:series[0].bins,field:series[0].field};
}

// Use the same series, axes and gap rules for the interactive panel and the
// worker raster. Large files stay on the bounded two-pass renderer below.
async function chartPoints(source,data){
  const points=data.series.map(()=>[]),index=new Map(data.series.map((s,i)=>[s,i]));
  await visit(source,data,(trace,vx,value,gap)=>{
    const target=points[index.get(trace)];
    const inside=Number.isFinite(vx)&&vx>=data.start&&vx<=data.end;
    if(gap||!inside||!Number.isFinite(value)){
      if(target.length&&target.at(-1)[1]!=null)target.push([inside?vx:target.at(-1)[0],null]);
      if(!inside||!Number.isFinite(value))return;
    }
    target.push([vx,value]);
  });
  return points;
}
export async function mountPlot(canvas,w,h,source,view,active){
  const echarts=await loadCharts().catch(()=>null);
  if(!active())return;
  if(!echarts){
    // A missing optional chart asset must not take the geographic pane down.
    // Complete both data passes offscreen before publishing the current page.
    const buffer=document.createElement('canvas');
    buffer.width=w;buffer.height=h;
    const plot=await drawPlot(buffer.getContext('2d'),w,h,source,view);
    if(!active())return;
    canvas.width=w;canvas.height=h;
    canvas.getContext('2d').drawImage(buffer,0,0);
    canvas.dataset.renderer='canvas';
    return {...plot,inside:(x,y)=>x>=60&&x<=w-14&&y>=40&&y<=h-29,
      dispose(){delete canvas.dataset.renderer}};
  }
  const data=await plotSeries(source,view,w),points=await chartPoints(source,data);
  if(!active())return;
  const instance=echarts.init(canvas,null,{renderer:'canvas',width:w,height:h,
    devicePixelRatio:Math.min(devicePixelRatio||1,2)});
  try{
    instance.setOption(plotOptions(data,points,view,w,h,true));
    canvas.dataset.renderer='echarts';
    return {...data,px:x=>instance.convertToPixel({xAxisIndex:0},x),
      restyle(styles){
        const next={...data,...chartSpec(source.table,{...view,styles})};
        next.series.forEach((s,i)=>s.valid=data.series[i].valid);
        repaintStyles(instance,plotOptions(next,points,view,instance.getWidth(),instance.getHeight(),true));
      },
      inside:(x,y)=>instance.containPixel({gridIndex:0},[x,y]),
      resize(width,height){instance.resize({width,height})},
      dispose(){instance.dispose();delete canvas.dataset.renderer}};
  }catch(e){instance.dispose();throw e}
}

export async function drawPlot(ctx,w,h,source,view,project){
  const left=60,top=40,bottom=h-29,right=w-14;
  const data=await plotSeries(source,view,right-left+1,project);
  const {series,x,timed,start,end,low,high}=data;
  // ECharts retains point indices, scene nodes and hit testing data. Limit
  // that overhead using a separate rendering budget, never a data cutoff.
  const useCharts=typeof OffscreenCanvas==='function'&&ctx.canvas instanceof OffscreenCanvas&&
      source.total*series.length<=40000&&series.length<=Math.max(1,Math.floor(w/105))&&w>=280&&h>=170;
  const echarts=useCharts&&await loadCharts().catch(()=>null);
  if(echarts){
    const points=await chartPoints(source,data);
    const surface=new OffscreenCanvas(w,h);
    const instance=echarts.init(surface,null,{renderer:'canvas',ssr:true,width:w,height:h,devicePixelRatio:1});
    try{
      instance.setOption(plotOptions(data,points,view,w,h,false));
      instance.getZr().refreshImmediately();
      ctx.drawImage(surface,0,0);
      const x0=instance.convertToPixel({xAxisIndex:0},start),x1=instance.convertToPixel({xAxisIndex:0},end);
      const px=value=>start===end?x0:x0+(x1-x0)*(value-start)/(end-start);
      const rect=instance.getModel().getComponent('grid').coordinateSystem.getRect();
      return {start,end,timed,low,high,missing:data.missing,px,x,series,top:rect.y,height:rect.height};
    }finally{instance.dispose();surface.width=surface.height=1}
  }
  const [min,max]=view.limits??[low,high];
  const py=v=>max===min?(top+bottom)/2:bottom-(bottom-top)*((v-min)/(max-min));
  const px=v=>end===start?(left+right)/2:left+(right-left)*((v-start)/(end-start));
  ctx.save();
  ctx.fillStyle='#050e1e';ctx.fillRect(0,0,w,h);
  ctx.fillStyle='#0d2039';ctx.fillRect(0,0,w,26);
  ctx.font='bold 12px monospace';
  const slot=(w-14)/(series.length+(view.title?1:0));
  if(view.title){ctx.fillStyle='#bce6fd';ctx.fillText(view.title,8,18,slot-7)}
  for(const [i,s] of series.entries()){
    ctx.fillStyle=s.color;
    ctx.fillText(caption(s.field)+(s.missing?' · '+s.missing+' missing':''),8+(i+!!view.title)*slot,18,slot-7);
  }
  ctx.font='10px monospace';ctx.fillStyle='#aed0ea';
  for(let k=0;k<=4;k++){
    if(max===min&&k!==2||h<170&&k%2)continue;
    const v=min+(max-min)*k/4;
    ctx.fillText(fmt(v,4),6,py(v)+3,left-11);
    ctx.fillStyle='#263a52';ctx.fillRect(left,py(v),right-left,1);ctx.fillStyle='#aed0ea';
  }
  const label=v=>timed?new Date(v).toISOString().slice(end-start>=86400000?0:11,end-start<10000?23:19).replace('T',' '):fmt(v);
  ctx.fillText(label(start),7,h-9,w*(timed ? .41 : .30));ctx.textAlign='right';
  ctx.fillText(label(end)+(timed?' UTC':''),right,h-9,w*(timed ? .47 : .30));
  if(!timed){ctx.textAlign='center';ctx.fillText(x?caption(x):'Row',w/2,h-9,w*.32)}
  ctx.textAlign='left';
  ctx.beginPath();ctx.rect(left-2,top-2,right-left+4,bottom-top+4);ctx.clip();
  function sample(s,x,y){
    ctx.strokeStyle=ctx.fillStyle=s.color;ctx.lineWidth=s.weight;
    if(s.last&&s.stroke!=='points'){
      ctx.setLineDash(s.stroke==='dash'?[6,5]:[]);
      if(s.stroke==='dash'){
        // Preserve the dash position across short segments and page boundaries.
        ctx.lineDashOffset=s.phase;
        s.phase=(s.phase+Math.hypot(x-s.last.x,y-s.last.y))%11;
      }
      ctx.beginPath();ctx.moveTo(s.last.x,s.last.y);
      if(s.stroke==='step')ctx.lineTo(x,s.last.y);
      ctx.lineTo(x,y);
      if(s.outlineWidth){
        ctx.save();ctx.strokeStyle=s.outlineColor;ctx.lineWidth+=2*s.outlineWidth;ctx.stroke();ctx.restore();
      }
      ctx.stroke();
    }
    if(!s.last)s.phase=0;
    if(!s.last||s.stroke==='points'||s.stroke==='both'){
      const r=s.stroke==='points'||s.stroke==='both'?s.weight/2+1:.7;
      if(s.outlineWidth){
        const d=r+s.outlineWidth;
        ctx.save();ctx.fillStyle=s.outlineColor;ctx.fillRect(x-d,y-d,2*d,2*d);ctx.restore();
      }
      ctx.fillRect(x-r,y-r,2*r,2*r);
    }
    s.last={x,y};
  }
  if(data.bins){
    for(const s of series){
      let segment;
      for(const [i,b] of s.bins.entries()){
        if(!b)continue;
        const x=left+i;
        if(segment!==b.first)s.last=null;
        if(b.first===b.last){
          sample(s,x,py(b.min/2+b.max/2));
          ctx.fillRect(x-.6,py(b.max)-.6,1.2,py(b.min)-py(b.max)+1.2);
        }else{
          ctx.fillStyle=s.color;
          for(const v of [b.min,b.max])ctx.fillRect(x-1,py(v)-1,2,2);
          s.last=null;
        }
        segment=b.last;
      }
    }
  }else{
    await visit(source,data,(s,vx,value,gap)=>{
      if(gap)s.last=null;
      if(!Number.isFinite(vx)||!Number.isFinite(value)||vx<start||vx>end){s.last=null;return}
      sample(s,px(vx),py(value));
    });
  }
  ctx.restore();
  ctx.strokeStyle='#375073';ctx.lineWidth=1;ctx.strokeRect(.5,.5,w-1,h-1);
  return {start,end,timed,low,high,missing:data.missing,px,x,series};
}

async function drawTable(ctx,w,h,source,view){
  const {total,table}=source,offset=view.offset??0,count=Math.min(view.count??tableCapacity(h),total-offset);
  const all=tableSpec(table,view,total),fields=all.slice(0,Math.floor(w/80));
  const width=w/fields.length;
  ctx.fillStyle='#050e1e';ctx.fillRect(0,0,w,h);
  ctx.fillStyle='#0d2039';ctx.fillRect(0,0,w,26);
  ctx.font='bold 12px monospace';ctx.fillStyle='#bce6fd';
  const range=(offset+1)+'–'+(offset+count)+' / '+total;
  ctx.fillText((view.title??table.name??'Table')+' · '+range+(fields.length<all.length?' · '+fields.length+' of '+all.length+' fields':''),8,18,w-16);
  ctx.font='11px monospace';ctx.fillStyle='#70e1ed';
  fields.forEach((field,i)=>ctx.fillText(caption(field),8+i*width,44,width-16));
  const window=source.cases?{cases:source.cases.slice(offset,offset+count)}:
    {chunks:source.chunks.filter(c=>c.offset+c.count>offset&&c.offset<offset+count)};
  let index=window.chunks?.[0]?.offset??offset;
  for await(const block of readChunks(window)){
    for(const [j,row] of block.rows.entries()){
      const n=index++-offset;
      if(n<0)continue;
      const y=50+n*19;
      if(!(n%2)){ctx.fillStyle='#0c1c2f';ctx.fillRect(0,y,w,19)}
      ctx.fillStyle='#d5edfa';
      fields.forEach((field,i)=>ctx.fillText(displayCell(row,block.quality?.[j],field,view.digits),8+i*width,y+14,width-16));
      if(n+1===count)return;
    }
  }
  throw Error('Incomplete table source.');
}

export async function geographicLayer(source,settings){
  const columns=[...indexedColumns(source.table).values()];
  const layer=reportMapData(columns,settings);
  const {latitude,longitude,height,value,time,label}=layer.settings;
  const needed=columns.filter(c=>[latitude,longitude,height,value,time,label].includes(c.id));
  const metric=needed.find(c=>c.id===value);
  let offset=0;
  for await(const block of source.page?[source.page]:readChunks(source)){
    const quality=[];
    const rows=block.rows.map((row,i)=>{
      const flags=block.quality?.[i];
      if(cellQuality(row,flags,metric)==='excluded')quality[i]={[value]:'excluded'};
      return Object.fromEntries(needed.map(c=>[c.id,visualValue(row,flags,c)]));
    });
    layer.append({rows,quality,offset});
    offset+=rows.length;
  }
  if(offset!==source.total)throw Error('Incomplete geographic source.');
  return layer;
}
async function webmWriter(plan,fps){
  const {movieHeader,movieFrame}=await import('./display.mjs');
  const stream=artifactBuilder();
  const append=async blob=>{
    for await(const bytes of blob.stream())stream.append(bytes);
  };
  await append(movieHeader(plan.width,plan.height,fps,plan.frames));
  return {
    async frame(canvas,index){await append(await movieFrame(canvas,index,fps,plan.quality))},
    finish:()=>stream.finish()
  };
}
export async function renderMission({project,args,compute,plots},lib,progress){
  const plan=renderPlan(project,args,plots),{width,height,frames,time,end,columns}=plan;
  if(plan.scratchBytes>compute.scratchMiB*1048576)throw Error('Render needs about '+Math.ceil(plan.scratchBytes/1048576)+' MiB. Reduce dimensions or increase scratchMiB.');
  const views=args.views??[{projection:'globe'}];
  const w=Math.floor(width/columns),h=Math.floor(height/Math.ceil(views.length/columns));
  const geographic=v=>v.projection==='map'||v.projection==='globe';
  const panels=[],layers=[],charts=[],overlays=[];
  const objects=!views.some(geographic)?[]:project.records.filter(r=>!args.vehicles||args.vehicles.includes('sat:'+r[0]))
    .map(r=>({id:'sat:'+r[0],name:r[1],orbit:satelliteRecord(r,lib)}));
  const canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d');
  const texture={},webm=plan.format==='webm',fps=args.fps??12;
  try{
    const writer=webm?await webmWriter(plan,fps):animationWriter(plan,fps);
    for(const [k,v] of views.entries()){
      if(geographic(v)){
        if(v.map)layers[k]=await geographicLayer(plots[k],v.map);
        continue;
      }
      const panel=panels[k]=new OffscreenCanvas(w,h),c=panel.getContext('2d');
      if(v.chart){
        const {rasterChart}=await import('./mcp-chart.mjs');
        charts[k]=await rasterChart(c,w,h,plots[k],v.chart,compute.scratchMiB*1048576);
      }else if(v.projection==='plot')charts[k]=await drawPlot(c,w,h,plots[k],v,project);
      else await drawTable(c,w,h,plots[k],v);
    }
    if(views.some(v=>geographic(v)&&v.imagery!==false)){
      const res=await fetch('/orbit-assets/earth-day-mobile.jpg');
      if(!res.ok)throw Error('Earth raster unavailable.');
      texture.image=await createImageBitmap(await res.blob(),{resizeWidth:1536,resizeHeight:768});
      const map=new OffscreenCanvas(1536,768).getContext('2d',{willReadFrequently:true});
      map.drawImage(texture.image,0,0);
      texture.pixels=map.getImageData(0,0,1536,768);
      map.canvas.width=1;
    }
    for(let i=0;i<frames;i++){
      const t=Math.round(time+(end-time)*i/Math.max(1,frames-1));
      for(const obj of objects)obj.point=point(obj.orbit,t,lib);
      ctx.clearRect(0,0,width,height);
      views.forEach((view,k)=>{
        ctx.save();ctx.translate(k%columns*w,Math.floor(k/columns)*h);
        if(panels[k]){
          ctx.drawImage(panels[k],0,0);
          const chart=charts[k];
          if(chart?.timed&&t>=chart.start&&t<=chart.end){
            ctx.fillStyle='#ffc064';ctx.fillRect(chart.px(t),chart.top??37,1.5,chart.height??h-63);
          }
        }else{
          const layer=layers[k];
          if(layer&&(!overlays[k]||layer.epochAt(t)!==overlays[k].epoch))overlays[k]=layer.frame(t);
          draw(ctx,w,h,view,objects,project.targets,t,project.start,lib,texture,overlays[k]);
        }
        ctx.restore();
      });
      if(webm)await writer.frame(canvas,i);
      else writer.frame(new Uint8Array(await (await canvas.convertToBlob({type:'image/png'})).arrayBuffer()));
      progress((i+1)/frames);
    }
    return {artifact:writer.finish(),plan};
  }finally{
    texture.image?.close();canvas.width=canvas.height=1;
    for(const panel of panels)if(panel)panel.width=panel.height=1;
  }
}
