// Two passes over immutable chunks. Keep axis statistics per series and
// emit bounded SVG path segments. Never connect gaps or drop extreme values.
import {readChunks,visualValue} from './automation-reports.mjs';
import {artifactBuilder} from './automation-transfer.mjs';

const strokes=['auto','line','points','step','dash','both'];
const xml=value=>String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const colors=['#70e1ed','#ffc889','#c9a6ff','#91e9bf','#f6a5bb','#a9caff'];
const round=v=>String(Math.round(v*1000)/1000);
const label=v=>String(+v.toPrecision(6));
const invalid=(message,path)=>Object.assign(Error(message),{code:'INVALID_FIGURE',path:'figure.'+path,
  hint:'Read of_results summary.table.columns for typed IDs. List plot options with of_catalog section figure.'});
const range=()=>({lo:Infinity,hi:-Infinity,count:0});
const add=(r,v)=>{r.lo=Math.min(r.lo,v);r.hi=Math.max(r.hi,v);r.count++};
function limits(r,fixed,path='limits'){
  if(fixed!==undefined){
    if(!Array.isArray(fixed)||fixed.length!==2||!fixed.every(Number.isFinite)||!(fixed[0]<fixed[1]))throw invalid('Give each plot axis two increasing finite limits.',path);
    return fixed;
  }
  if(!r.count)return [0,1];
  const margin=r.lo===r.hi?Math.max(1,Math.abs(r.lo)*.02):(r.hi-r.lo)*.04;
  return [r.lo-margin,r.hi+margin];
}
export async function renderFigure(source,view={},progress=()=>{}){
  const {table,total}=source;
  const columns=new Map(table.columns.map((c,i)=>[c.id,{...c,index:i}]));
  for(const c of columns.values())if(c.qualityColumn)c.qualityIndex=columns.get(c.qualityColumn)?.index;
  const xKey=view.x||table.time,x=columns.get(xKey);
  const numeric=c=>c&&['number','scalar'].includes(c.type??'number');
  if(xKey&&!numeric(x)&&x?.type!=='time')throw invalid('Choose a numeric or UTC horizontal axis from the displayed columns.','x');
  const timed=x?.type==='time';
  const keys=view.series??[...columns.values()].filter(c=>c!==x&&numeric(c)).map(c=>c.id);
  if(!keys.length||new Set(keys).size!==keys.length)throw invalid('Choose at least one distinct numeric series.','series');
  const series=keys.map((id,i)=>{
    const c=columns.get(id),style=view.columns?.[id]??{};
    if(!numeric(c)||c===x)throw invalid('Choose a numeric Y column different from X. Check '+id+'.','series['+i+']');
    const stroke=style.stroke??'auto',color=style.color??colors[i%colors.length],weight=style.weight??1.5;
    if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color)||!Number.isFinite(weight)||weight<.5||weight>6||
        !strokes.includes(stroke))
      throw invalid('Check line color, stroke and line width on '+id+'.','columns.'+id);
    return {c,color,weight,stroke:stroke==='auto'&&c.interpolation==='hold'?'step':stroke,scale:style.scale,range:range()};
  });
  const joined=!!view.overlay&&new Set(series.map(s=>s.c.unit)).size===1;
  const xr=range(),all=range();
  const xv=(row,i,flags)=>x?visualValue(row,flags,x):i+1;
  const rowPass=columns.get('pass');
  const stepSeconds=table.run?.settings?.stepSeconds??table.run?.provenance?.sources?.[0]?.run?.settings?.stepSeconds;
  let read=0,pages=0;
  for await(const page of readChunks(source)){
    pages++;
    for(const [j,row] of page.rows.entries()){
      const flags=page.quality?.[j],vx=xv(row,read++,flags);
      if(!Number.isFinite(vx))continue;
      add(xr,vx);
      for(const s of series){
        const y=visualValue(row,flags,s.c);if(Number.isFinite(y)){add(all,y);add(s.range,y)}
      }
    }
    progress(.5*read/Math.max(1,total));
  }
  if(read!==total||!xr.count)throw Error('No plottable horizontal samples in this selection.');
  const [lo,hi]=xr.hi>xr.lo?[xr.lo,xr.hi]:limits(xr);
  const title=view.name||table.name||'Mission analysis',w=1350,left=137,right=w-50,dx=right-left;
  const origin=118+(joined?Math.ceil(series.length/3)*25:0);
  const lane=joined||series.length===1?390:239,lanes=joined?1:series.length;
  const h=origin+lanes*lane+72;
  const encoding=new TextEncoder(),builder=artifactBuilder();
  let pending='';
  const emit=s=>{pending+=s;if(pending.length>65536){builder.append(encoding.encode(pending));pending=''}};
  const text=(x,y,value,size=13,color='#cddde6',anchor='start')=>emit('<text x="'+round(x)+'" y="'+round(y)+'" fill="'+color+'" font-size="'+size+'" text-anchor="'+anchor+'">'+xml(value)+'</text>');
  const caption=c=>(c.name??c.id)+(c.unit&&c.unit!=='1'?' · '+c.unit:'');
  const axis=timed?'UTC':x?caption(x):'Row';
  const metadata={revision:table.revision,source:table.name,total,axis,x:x?.id,series:keys,overlay:joined};
  emit('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'" width="'+w+'" height="'+h+'" font-family="system-ui,sans-serif"><title>'+xml(title)+'</title><metadata>'+xml(JSON.stringify(metadata))+'</metadata><rect width="100%" height="100%" fill="#091827"/>');
  text(left,31,'NEBULA SPACE SYSTEMS    /    '+total.toLocaleString('en-US')+' ROWS',12,'#83cecb');
  text(right,31,'REVISION   '+String(table.revision??'').slice(0,24),12,'#9bb7ce','end');
  text(left,72,title,27,'#f4efdf');
  const horizontal=v=>left+dx*(v-lo)/(hi-lo);
  for(const [i,s] of series.entries()){
    const n=joined?0:i,top=origin+lane*n,bottom=top+lane-48;
    const [min,max]=limits(joined?all:s.range,joined?view.limits:s.scale??view.limits,!joined&&s.scale?'columns.'+s.c.id+'.scale':'limits');
    s.y=v=>bottom-(v-min)/(max-min)*(bottom-top);
    text(left+(joined?(i%3)*dx/3:0),joined?104+Math.floor(i/3)*25:top-13,caption(s.c)+(s.range.count?'':' · unavailable'),15,s.color);
    s.n=n;
    if(joined&&i)continue;
    emit('<clipPath id="lane'+n+'"><rect x="'+left+'" y="'+top+'" width="'+dx+'" height="'+(bottom-top)+'"/></clipPath>');
    for(let j=0;j<=4;j++){
      const v=max-(max-min)*j/4,y=s.y(v);
      emit('<path d="M'+left+' '+round(y)+'H'+right+'" stroke="#233f53"/>');
      text(left-13,y+4,label(v),12,'#abc5da','end');
    }
    for(let j=0;j<=4;j++){
      const v=lo+(hi-lo)*j/4,px=horizontal(v);
      emit('<path d="M'+round(px)+' '+top+'V'+bottom+'" stroke="#233f53"/>');
      if(n===lanes-1)text(px,bottom+27,timed?new Date(v).toISOString().replace('T',' ').replace('Z',''):label(v),12,'#cddde6',j===0?'start':j===4?'end':'middle');
    }
  }
  text((left+right)/2,h-43,axis,14,'#b7cce0','middle');
  const flush=s=>{
    const {n,weight,color,stroke}=s;
    const clip=' clip-path="url(#lane'+n+')"';
    if(s.d)emit('<path'+clip+' fill="none" stroke="'+color+'" stroke-linejoin="round" stroke-width="'+weight+'"'+(stroke==='dash'?' stroke-dasharray="6 5"':'')+' d="'+s.d+'"/>');
    if(s.markers)emit('<path'+clip+' stroke="'+color+'" stroke-width="'+(weight+2)+'" stroke-linecap="round" d="'+s.markers+'"/>');
    s.d=s.markers='';
  };
  const end=s=>{
    if(s.last&&s.single&&!['points','both'].includes(s.stroke))s.markers+='M'+s.last+'h0';
    s.last=null;
  };
  for(const s of series)s.d=s.markers='';
  let i=0,lastX,pass;
  for await(const page of readChunks(source)){
    for(const [j,row] of page.rows.entries()){
      const flags=page.quality?.[j],vx=xv(row,i++,flags),current=rowPass?visualValue(row,flags,rowPass):null;
      const split=pass!==current||timed&&stepSeconds&&vx-lastX>1500*stepSeconds;
      for(const s of series){
        const value=visualValue(row,flags,s.c);
        if(split)end(s);
        if(!Number.isFinite(vx)||!Number.isFinite(value)){end(s);continue}
        const px=round(horizontal(vx)),py=round(s.y(value)),point=px+','+py;
        if(s.stroke!=='points'){
          if(!s.d&&s.last)s.d='M'+s.last;
          s.d+=s.last?(s.stroke==='step'?'H'+px+'V'+py:'L'+point):'M'+point;
        }
        if(s.stroke==='points'||s.stroke==='both')s.markers+='M'+point+'h0';
        s.single=!s.last;s.last=point;
        if(s.d.length+s.markers.length>=32768)flush(s);
      }
      lastX=vx;pass=current;
    }
    progress(.5+.5*i/total);
  }
  for(const s of series){end(s);flush(s)}
  emit('</svg>');
  builder.append(encoding.encode(pending));
  return {artifact:builder.finish(),pages,metadata};
}
