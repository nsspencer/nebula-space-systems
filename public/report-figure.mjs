// Two passes over immutable chunks. Keep axis statistics per series and
// emit bounded SVG path segments. Never connect gaps or drop extreme values.
import {readChunks,visualValue} from './automation-reports.mjs';
import {artifactBuilder} from './automation-transfer.mjs';
import {loadCharts} from './analysis-charts.mjs';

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
// ZRender's string formatter assumes trusted attribute strings. Write only
// static vector primitives from its scene, with local gradients / clip paths.
// User text always goes through XML escaping, even in titles and metadata.
const shapes=new Set('g rect circle ellipse line path polyline polygon text defs clipPath linearGradient radialGradient stop'.split(' '));
const attrs=new Set(('id width height x y x1 y1 x2 y2 cx cy r rx ry d points transform clip-path fill fill-opacity '+
  'stroke stroke-linecap stroke-linejoin stroke-width stroke-opacity stroke-miterlimit stroke-dasharray stroke-dashoffset '+
  'opacity paint-order text-anchor dominant-baseline xml:space style gradientUnits offset stop-color stop-opacity').split(' '));
function svgNode(node,emit){
  if(!shapes.has(node.tag))throw invalid('Unsupported SVG element.','chart');
  let start='<'+node.tag;
  for(const [key,val] of Object.entries(node.attrs)){
    if(!attrs.has(key)||val==null||val===false)continue;
    let value=String(val);
    if(key==='style'&&value.split(';').some(part=>part&&!/^font(?:-(?:size|style|family|weight))?:[-\w\s.,'"]+$/.test(part)))
      throw invalid('Unsupported SVG typography.','chart');
    if(['clip-path','stroke','fill','stop-color'].includes(key)){
      if(!/^(?:#[a-f0-9]{3,8}|[a-z]+|rgba?\([\d.,% ]+\)|url\(#zr\d+-[a-z]\d+\))$/i.test(value))
        throw invalid('Unsupported SVG paint.','chart');
      value=value.replace(/^url\(#zr\d+-/,'url(#chart-');
    }
    if(key==='id')value=value.replace(/^zr\d+-/,'chart-');
    if(/NaN|Infinity/.test(value))throw invalid('The plot could not be represented at this scale.','chart');
    start+=' '+key+'="'+xml(value)+'"';
  }
  emit(start+'>');
  if(node.text!=null)emit(xml(node.text));
  for(const child of node.children??[])svgNode(child,emit);
  emit('</'+node.tag+'>');
}
async function chartFigure(source,view,progress,budgetBytes,load){
  const {chart}=view,{width=960,height=540}=chart;
  if(!Array.isArray(chart.series)||!chart.series.length)
    throw invalid('Select a chart series.','chart.series');
  if(!Number.isSafeInteger(width)||width<320||!Number.isSafeInteger(height)||height<180)
    throw invalid('Choose a width of at least 320 and a height of at least 180 pixels.','chart');
  // Leave room for ticks (one label every ~32 pixels) and SVG scene nodes.
  if(!Number.isSafeInteger(width*height))
    throw invalid('Use smaller dimensions or increase the worker scratch budget.','chart');
  const {plotBudget,badPlot}=await import('./plot-schema.mjs');
  const base=plotBudget(chart,source.total);
  const svgBytes=Math.max(0,base-524288)+(width+height)*64;
  const required=base+svgBytes;
  if(!Number.isSafeInteger(required)||required>budgetBytes)
    badPlot('Chart SVG needs about '+Math.ceil(required/1048576)+' MiB. Reduce dimensions or samples, increase scratch memory or use the streaming line SVG.','figure.chart','MEMORY');
  const {prepareChart}=await import('./mcp-chart.mjs');
  const prepared=await prepareChart(source,chart,{budgetBytes:budgetBytes-svgBytes,progress:v=>progress(v*.45)});
  const {table,total}=source;
  const metadata={revision:table.revision,source:table.name,total,...prepared.metadata,width,height};
  const title=chart.title||view.name||table.name||'Mission analysis';
  const echarts=await load();
  const instance=echarts.init(null,null,{renderer:'svg',ssr:true,width,height});
  try{
    instance.setOption(prepared.options(width,height,false));
    const tree=instance.getZr().painter.renderToVNode({animation:false,emphasis:false,useViewBox:true,compress:true});
    progress(.8);
    const builder=artifactBuilder(),encoding=new TextEncoder();
    let pending='';
    const flush=()=>{builder.append(encoding.encode(pending));pending=''};
    const emit=part=>{pending+=part;if(pending.length>=65536)flush()};
    emit('<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'">');
    emit('<title>'+xml(title)+'</title><metadata>'+xml(JSON.stringify(metadata))+'</metadata>');
    for(const node of tree.children)svgNode(node,emit);
    emit('</svg>');
    flush();
    const pages=source.chunks?.length??Math.ceil(total/512);
    progress(1);
    return {artifact:builder.finish(),pages,metadata};
  }finally{instance.dispose()}
}
export async function renderFigure(source,view={},progress=()=>{},budgetBytes=32*1048576,load=loadCharts){
  if(view.chart)return chartFigure(source,view,progress,budgetBytes,load);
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
    const outlineColor=style.outlineColor??'#071323',outlineWidth=style.outlineWidth??0;
    if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color)||!Number.isFinite(weight)||weight<.5||weight>6||
        typeof outlineColor!=='string'||!/^#[0-9a-f]{6}$/i.test(outlineColor)||!Number.isFinite(outlineWidth)||outlineWidth<0||outlineWidth>12||
        !strokes.includes(stroke))
      throw invalid('Check line color, stroke and line width on '+id+'.','columns.'+id);
    return {c,color,weight,outlineWidth,outlineColor,stroke:stroke==='auto'&&c.interpolation==='hold'?'step':stroke,scale:style.scale,range:range()};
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
    const {n,stroke}=s;
    const clip=' clip-path="url(#lane'+n+')"';
    function draw(color,weight){
      if(s.d)emit('<path'+clip+' fill="none" stroke="'+color+'" stroke-linejoin="round" stroke-width="'+weight+'"'+(stroke==='dash'?' stroke-dasharray="6 5"':'')+' d="'+s.d+'"/>');
      if(s.markers)emit('<path'+clip+' stroke="'+color+'" stroke-width="'+(weight+2)+'" stroke-linecap="round" d="'+s.markers+'"/>');
    }
    if(s.outlineWidth)draw(s.outlineColor,s.weight+s.outlineWidth*2);
    draw(s.color,s.weight);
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
