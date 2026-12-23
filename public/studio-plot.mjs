import {createRegionMap,regionScale} from './region-map.mjs';
import {getCompute,labWorker} from './compute-settings.mjs';
import {gridLayer,vectorLayer} from './studio-layer.mjs';
import {reportCSV,reportRows} from './lab-engine.mjs';
import {operations} from './component-catalog.mjs';
import {mountAnalysisChart,mountPassTable,displaySeries,displayNumber,mountGroups,groupRows,reportPager,pageLanes,channelInfo,excludedSample,reportPainter,styleControls,paintStroke,paintDot,seriesKey} from './studio-chart.mjs';
import {csvTable} from './figures.mjs';
import {sampleIndex,cursorIndex} from './studio-time.mjs';
import {reduceSpace} from './studio-spatial.mjs';
import {locationAt} from './geography.mjs';
export const iso=t=>new Date(t).toISOString().slice(0,19).replace('T',' ');
export const fmt=n=>Number.isFinite(n)?String(+n.toPrecision(5)):'—';
// Presentation hints belong to the calculation catalog. A ratio can vary
// only slightly around 1. Keep its value in readouts and CSV and use signed
// ppm from unity for compact range legends and diverging map colors.
const presentation=(graph,id)=>operations[graph.objects.get(id)?.op]?.plot;
const ratioText=n=>Number.isFinite(n)?n.toFixed(9):'—';
const ppm=n=>Number.isFinite(n)?(n-1)*1e6:null;
const shortPpm=n=>String(+ppm(n).toPrecision(3));
const palette=['#70e0ee','#f5c689','#b9a8ff','#96edc2','#ffab98'];
function add(host,type,text='',action) {
  const el=document.createElement(type);
  el.textContent=text;
  if(action) el.onclick=action;
  host.append(el);
  return el;
}
function nearest(result,time) {
  return sampleIndex(result.times,time);
}
function contains(rows,time) {
  let lo=0,hi=rows.length;
  while(lo<hi) {
    const i=(lo+hi)>>>1;
    if(rows[i].end<=time)lo=i+1;
    else hi=i;
  }
  return lo<rows.length&&rows[lo].start<=time;
}
const sampleTime=t=>t%1000?new Date(t).toISOString().slice(0,-1).replace('T',' '):iso(t);
function sampleNumber(n,digits=10) {
  return Number.isFinite(n)?String(+n.toPrecision(digits)):'—';
}
// Use the same monospace wrapping in raster and SVG figures. Keep long
// formulas or imported identifiers readable without shrinking a whole line.
export function captionLines(text='',width){
  const lines=[],limit=Math.max(1,Math.floor((width-40)/7));
  let line='';
  for(let word of text.split(/\s+/)){
    if(line&&line.length+1+word.length>limit){lines.push(line);line='';}
    while(word.length>limit){lines.push(word.slice(0,limit));word=word.slice(limit);}
    line+=line?' '+word:word;
  }
  if(line)lines.push(line);
  return lines;
}
// Capture the rendered curves, captions and units as a single, opaque figure
// at the backing canvas resolution. Exclude transient pointer overlays.
export function figureImage(host,title,context='',description=''){
  const traces=[...host.querySelectorAll('.st-traces canvas')];
  const plots=traces.length?traces:[host.querySelector('.sd-field canvas,.st-map,.st-curve')];
  if(!plots[0]?.clientWidth||!plots[0]?.clientHeight)return;
  const width=Math.max(480,plots[0].clientWidth+40),legend=traces.length?[]:
    [...host.querySelectorAll('.sd-legend span:not([aria-pressed=false])')];
  const out=document.createElement('canvas');
  const head=54+legend.length*17;
  const notes=captionLines(description,width);
  const height=head+plots.reduce((a,c)=>a+c.clientHeight+(traces.length?27:0),0)+35+notes.length*15;
  const dpr=Math.min(2,plots[0].width/plots[0].clientWidth,8192/height,8192/width,Math.sqrt(16000000/(width*height)));
  out.width=Math.floor(width*dpr);out.height=Math.floor(height*dpr);
  const c=out.getContext('2d');
  c.scale(dpr,dpr);c.fillStyle='#071523';c.fillRect(0,0,width,height);
  const write=(str,y,color='#b8cfdd')=>{c.fillStyle=color;c.fillText(str,20,y,width-40);};
  c.font='bold 15px sans-serif';write(title,24,'#f4f8ff');
  c.font='11px monospace';write(context,42);
  legend.forEach((s,i)=>write(s.dataset.heading||s.title||s.textContent,60+i*17,s.style.color));
  let pos=head;
  for(const p of plots){
    if(traces.length){
      const name=p.parentElement.querySelector('strong');
      write(p.getAttribute('aria-label'),pos+16,name?.style.color);
      pos+=27;
    }
    c.drawImage(p,(width-p.clientWidth)/2,pos,p.clientWidth,p.clientHeight);
    pos+=p.clientHeight;
  }
  const axis=host.querySelector('.sd-axis');
  const caption=axis?[...axis.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(''):'';
  write(caption||(traces.length?'Time · UTC':''),height-13-notes.length*15);
  notes.forEach((line,i)=>write(line,height-13-(notes.length-i-1)*15));
  return out;
}
export function exportView(options){
  return import('./studio-export.mjs').then(({openExport})=>openExport(options));
}
export function svgElement(name,attrs,parent){
  const node=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  parent?.append(node);
  return node;
}
export function download(text,file,type='text/plain') {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([text],{type}));
  a.download=file;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),15000);
}
function traces(host,result,seek,graph,inspect,state) {
  const {times,start,end}=result;
  const track=add(host,'div');
  track.className='st-traces';
  const axis=add(track,'header');
  const labelCell=add(axis,'span','UTC ');
  const ticks=add(axis,'div');
  for(let i=0;i<=8;i++) {
    const stamp=iso(start+(end-start)*i/8);
    const label=add(ticks,'small',end-start>86400000?stamp.slice(5,10)+' '+stamp.slice(11,16):stamp.slice(11,end-start<600000?19:16));
    label.title=stamp+' UTC';
  }
  const lanes=[];
  let current=start,hover,drag,frame;
  function release() {
    if(frame!=null)cancelAnimationFrame(frame);
    frame=hover=drag=undefined;
    show(current);
  }
  for(const s of result.series) {
    const ratio=presentation(graph,s.id)==='ratio';
    const cols=s.type==='vector'?[0,1,2]:[null];
    for(const c of cols) {
      const name=s.name+(c===null?'':' · '+'XYZ'[c]);
      const values=c===null?s.values:s.values.map(v=>v?.[c]??null);
      let min=Infinity,max=-Infinity,count=0,sum=0;
      for(const v of values) if(Number.isFinite(v)) {min=Math.min(min,v);max=Math.max(max,v);sum+=v;count++;}
      const row=add(track,'div');
      const label=add(row,'label');
      const style={name,id:s.id,axis:c,unit:s.unit,color:palette[lanes.length%palette.length],weight:1.35,
        ...state.traceStyles?.[seriesKey({id:s.id,name,axis:c})]};
      const title=add(label,'strong',name);
      title.title=channelInfo(s);
      title.style.color=style.color;
      if(inspect&&s.id){
        title.dataset.sourceId=s.id;
        title.title+=' · Inspect source';
        title.tabIndex=0;title.setAttribute('role','button');
        title.setAttribute('aria-label','Inspect source · '+name);
        title.onclick=()=>inspect(s.id);
        title.onkeydown=e=>{
          if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();title.click();}
        };
      }
      const reading=add(label,'span');
      const digits=count&&max>min?Math.min(13,Math.max(6,Math.ceil(Math.log10(Math.max(Math.abs(max),Math.abs(min))/(max-min)))+4)):6;
      const stat=s.intervals?s.intervals.length+' events · '+fmt(s.intervals.reduce((a,x)=>a+x.end-x.start,0)/60000)+' min':count?
        ratio?shortPpm(min)+' … '+shortPpm(max)+' ppm':sampleNumber(min,digits-1)+' … '+sampleNumber(max,digits-1):'No valid samples';
      const mean=ratio?ratioText(sum/count):sampleNumber(sum/count,digits)+' '+s.unit;
      add(label,'small',stat).title=s.intervals?stat:'Min / max · Mean '+mean+' · '+count+' samples';
      const canvas=add(row,'canvas');
      canvas.setAttribute('aria-label',name+' · '+stat);
      const marker=add(row,'i'),preview=add(row,'i');
      preview.className='st-preview';
      preview.hidden=true;
      canvas.tabIndex=0;
      canvas.setAttribute('role','slider');
      canvas.setAttribute('aria-valuemin',String(start));
      canvas.setAttribute('aria-valuemax',String(end));
      canvas.title='Drag to seek. Left and right move one sample. Hold Shift for ten.';
      const timeAt=event=>{
        const b=canvas.getBoundingClientRect();
        const f=Math.min(1,Math.max(0,(event.clientX-b.left)/b.width));
        return Math.round(start+f*(end-start));
      };
      canvas.onpointerdown=e=>{
        if(!e.isPrimary||e.button!==0)return;
        drag=e.pointerId;
        canvas.setPointerCapture(drag);
        hover=timeAt(e);show(current);
      };
      canvas.onpointermove=e=>{
        if(!e.isPrimary)return;
        hover=timeAt(e);show(current);
        if(e.pointerId===drag)frame??=requestAnimationFrame(()=>{frame=undefined;seek(hover);});
      };
      canvas.onpointerup=e=>{
        if(e.pointerId!==drag)return;
        const t=timeAt(e);release();seek(t);
      };
      canvas.onlostpointercapture=release;
      canvas.onpointerleave=()=>{if(drag==null)release();};
      canvas.onkeydown=e=>{
        const step=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0;
        const i=e.key==='Home'?0:e.key==='End'?times.length-1:step?nearest(result,current)+step*(e.shiftKey?10:1):null;
        if(i==null)return;
        e.preventDefault();e.stopPropagation();release();
        seek(times[Math.min(times.length-1,Math.max(0,i))]);
      };
      lanes.push({canvas,marker,preview,reading,style,title,values,min,max,s,ratio,digits});
    }
  }
  const hoverLabel=add(host,'span');hoverLabel.className='st-hover';
  const painter=reportPainter(track,paint);
  const editable=lanes.filter(l=>!l.s.intervals);
  const styles=editable.length?styleControls(labelCell,editable.map(l=>l.style),{},state,paint,editable.map(l=>l.title)):null;
  const cursorX=t=>'calc(var(--label) + (100% - var(--label)) * '+Math.max(0,Math.min(1,(t-start)/(end-start)))+')';
  function show(t) {
    current=t;
    const time=hover??current,i=nearest(result,time);
    const stamp=sampleTime(times[i])+' UTC';
    hoverLabel.textContent=hover==null?'':stamp;
    for(const {canvas,marker,preview,reading,values,s,ratio,digits} of lanes) {
      marker.style.left=cursorX(current);
      preview.hidden=hover==null;
      if(hover!=null)preview.style.left=cursorX(hover);
      reading.textContent=s.intervals?(time===end?(values[i]==null?'No data':values[i]?'Active':'Inactive'):
        !contains(s.known,time)?'No data':contains(s.intervals,time)?'Active':'Inactive'):
        excludedSample(s,i)?'Excluded':ratio?ratioText(values[i]):sampleNumber(values[i],digits)+' '+s.unit;
      reading.title=stamp+' · '+reading.textContent;
      canvas.setAttribute('aria-valuenow',String(times[i]));
      canvas.setAttribute('aria-valuetext',reading.title);
    }
  }
  function paint() {
    if(!track.isConnected||!track.clientWidth||!track.clientHeight){painter.release();return}
    // One chart with multiple grids. Composite its rows into the existing
    // slider canvases to keep the timing, accessibility and image exporter.
    const curves=[];
    let width=0,height=0;
    const passes=result.passes?.length?result.passes:[{first:0,after:times.length}];
    for(const lane of lanes){
      const {canvas,s,values,min,max,style}=lane,w=canvas.clientWidth,h=canvas.clientHeight;
      if(s.intervals||!w||!h)continue;
      lane.offset=height;
      const range=!Number.isFinite(min)?[0,1]:min===max?[min-1,max+1]:[min,max];
      curves.push({left:0,right:w,top:height+4,bottom:height+h-4,low:start,high:end,
        min:range[0],max:range[1],xs:times,passes,
        series:[{values,...style,interpolation:s.interpolation}]});
      width=Math.max(width,w);height+=h;
    }
    const rendered=painter.draw(width,height,Math.min(2,devicePixelRatio),curves);
    for(const {canvas,style,values,min,max,s,offset} of lanes) {
      const {color,weight,stroke}=style;
      const w=canvas.clientWidth,h=canvas.clientHeight,r=Math.min(2,devicePixelRatio);
      if(!w||!h) continue;
      canvas.dataset.renderer=rendered&&!s.intervals?'echarts':'canvas';
      canvas.width=w*r;canvas.height=h*r;
      const ctx=canvas.getContext('2d');
      ctx.scale(r,r);
      ctx.fillStyle='#b6ddff1a';
      for(let i=0;i<9;i++) ctx.fillRect(i*w/8,0,1,h);
      ctx.fillRect(0,h/2,w,1);
      const x=t=>(t-start)/(end-start)*w;
      ctx.fillStyle=ctx.strokeStyle=color;
      if(s.intervals) {
        ctx.fillStyle='#ffd5c323';
        let last=start;
        for(const row of s.known) {ctx.fillRect(x(last),0,x(row.start)-x(last),h);last=row.end;}
        ctx.fillRect(x(last),0,w-x(last),h);
        ctx.fillStyle=color;
        for(const row of s.intervals) ctx.fillRect(x(row.start),h*.29,Math.max(2,x(row.end)-x(row.start)),h*.42);
        continue;
      }
      if(rendered){
        const scale=rendered.height/height;
        ctx.drawImage(rendered,0,offset*scale,w*rendered.width/width,h*scale,0,0,w,h);
        continue;
      }
      ctx.beginPath();
      let gap=true,last;
      ctx.lineWidth=weight;
      if(stroke==='dash')ctx.setLineDash([5,4]);
      for(let i=0;i<times.length;i++) {
        const v=values[i];
        if(!Number.isFinite(v)) {gap=true;continue;}
        const y=min===max?h/2:4+(max-v)/(max-min)*(h-8);
        if(stroke==='points'||stroke==='both')paintDot(ctx,style,x(times[i]),y,Math.max(3,weight+2));
        if(gap||stroke==='points')ctx.moveTo(x(times[i]),y);
        else{
          if(stroke==='step'||(!stroke||stroke==='auto')&&s.interpolation==='hold')ctx.lineTo(x(times[i]),last);
          ctx.lineTo(x(times[i]),y);
        }
        last=y;
        gap=false;
      }
      paintStroke(ctx,style);
    }
  }
  const resize=new ResizeObserver(paint);
  resize.observe(track);
  return {sync:show,dispose(){styles?.dispose();resize.disconnect();cancelAnimationFrame(frame);painter.dispose();}};
}
function table(host,result,events,seek,graph,documentState) {
  const state=documentState[events?'events':'table']??={};
  const settings=graph.items.get(result.id)?.chart??{};
  const series=result.series.some(s=>s.type==='vector')?displaySeries(result,settings):result.series;
  const ratio=s=>presentation(graph,s.id)==='ratio';
  const keys=events?['Channel','Start UTC','End UTC','Duration · s']:['UTC',...series.map(s=>s.name+' '+(ratio(s)?'ratio':s.unit))];
  const base=events?series.flatMap((s,k)=>(s.intervals??[]).map(x=>({...x,name:s.name,k}))).sort((a,b)=>a.start-b.start):result.times;
  let rows=base,index=base.map((_,i)=>i),sort=events?1:0,sign=1;
  const sizes=[25,50,100,250,500];
  let page=sizes.includes(settings.rowsPerPage)?settings.rowsPerPage:50;
  if(sizes.includes(state.page))page=state.page;
  let follow=state.follow??(settings.followCursor!==false),restore;
  let rank;
  const cell=(i,j)=>events?[base[i].name,base[i].start,base[i].end,(base[i].end-base[i].start)/1000][j]:
    !j?base[i]:series[j-1].values[i];
  if(!events){
    const filter=add(host,'div');filter.className='st-row sd-filter';
    const column=add(filter,'select');column.setAttribute('aria-label','Filter column');
    for(const [i,k] of keys.entries())if(i)column.add(new Option(k,i));
    const op=add(filter,'select');op.setAttribute('aria-label','Filter operation');
    const tests={'All rows':()=>true,Valid:Number.isFinite,Missing:(v,n,excluded)=>!Number.isFinite(v)&&!excluded,
      Excluded:(v,n,excluded)=>excluded,'≥':(v,n)=>v>=n,'≤':(v,n)=>v<=n,'=':(v,n)=>v===n};
    for(const k of Object.keys(tests))op.add(new Option(k,k));
    const value=add(filter,'input');value.type='number';value.step='any';value.placeholder='Value';value.hidden=true;
    value.setAttribute('aria-label','Filter value');
    op.onchange=()=>value.hidden=op.selectedIndex<4;
    function applyFilter(){
      if(!value.hidden&&!Number.isFinite(value.valueAsNumber)){value.required=true;value.reportValidity();return;}
      const channel=series[+column.value-1];
      Object.assign(state,{column:channel.id,label:channel.name,op:op.value,value:value.value});
      index=base.map((_,i)=>i).filter(i=>{
        const v=cell(i,+column.value);
        return (value.hidden||Number.isFinite(v))&&tests[op.value](v,value.valueAsNumber,excludedSample(channel,i));
      });
      order();
    }
    const apply=add(filter,'button','Apply',applyFilter);
    const saved=series.findIndex(s=>s.id===state.column&&s.name===state.label);
    if(saved>=0&&Object.hasOwn(tests,state.op)){
      column.value=String(saved+1);op.value=state.op;value.value=state.value;op.onchange();
      if(value.hidden||Number.isFinite(value.valueAsNumber))restore=applyFilter;
    }
    value.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();apply.click();}};
    add(filter,'button','Clear',()=>{op.selectedIndex=0;value.hidden=true;delete state.op;index=base.map((_,i)=>i);sort=0;sign=1;order();});
  }else if(base.length){
    const filter=add(host,'div');filter.className='st-row sd-filter';
    const column=add(filter,'select');column.setAttribute('aria-label','Event channel');
    column.add(new Option('All channels',''));
    for(const [j,s] of series.entries())if(s.intervals)column.add(new Option(s.name,String(j)));
    const duration=add(filter,'input');duration.type='number';duration.min='0';duration.step='any';
    duration.placeholder='Min · s';duration.setAttribute('aria-label','Minimum event duration in seconds');
    function apply(){
      if(!duration.reportValidity())return;
      state.column=column.value?series[+column.value].id:'';state.value=duration.value;
      index=base.map((_,i)=>i).filter(i=>(!column.value||base[i].k===+column.value)&&
        base[i].end-base[i].start>=1000*Number(duration.value));
      order();
    }
    column.onchange=apply;
    if(state.value!=null){
      column.value=state.column?String(series.findIndex(s=>s.id===state.column)):'';
      if(column.selectedIndex<0)column.value='';
      duration.value=state.value;restore=apply;
    }
    add(filter,'button','Apply',apply);
    duration.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();apply();}};
    add(filter,'button','Clear',()=>{column.value='';duration.value='';sort=1;sign=1;apply();});
  }
  function order(){
    index.sort((a,b)=>{
      const x=cell(a,sort),y=cell(b,sort);
      if(events&&!sort)return sign*x.localeCompare(y)||a-b;
      if(!Number.isFinite(x)||!Number.isFinite(y))return Number.isFinite(y)-Number.isFinite(x)||a-b;
      return sign*(x-y)||a-b;
    });
    rows=index.map(i=>base[i]);cursor=0;
    rank=new Map(index.map((i,j)=>[i,j]));
    draw();
  }
  const columnBar=document.createElement('div');
  let columnStart=0;
  const bar=add(host,'div');bar.className='st-row';
  const body=add(host,'table');
  let cursor=0,time=result.start;
  function sync(t) {
    const moved=t!==time;
    time=t;
    const nearestIndex=events?null:cursorIndex(result,t);
    if(moved&&follow&&nearestIndex!=null&&nearestIndex>=0){
      const row=rank?rank.get(nearestIndex):nearestIndex;
      if(row!=null&&(row<cursor||row>=cursor+page)){
        cursor=Math.floor(row/page)*page;draw();return;
      }
    }
    for(let i=1;i<body.rows.length;i++) {
      const j=cursor+i-1;
      const active=events?rows[j].start<=time&&time<rows[j].end:index[j]===nearestIndex;
      const row=body.rows[i];
      if(active)row.setAttribute('aria-current','true');
      else if(row.hasAttribute('aria-current'))row.removeAttribute('aria-current');
    }
  }
  function draw() {
    bar.replaceChildren();body.replaceChildren();
    add(bar,'button','‹',()=>{cursor-=page;draw();}).disabled=cursor===0;
    add(bar,'span',rows.length?String(cursor+1)+'–'+Math.min(rows.length,cursor+page)+' of '+rows.length:events?'No events':'No matching samples');
    add(bar,'button','›',()=>{cursor+=page;draw();}).disabled=cursor+page>=rows.length;
    const size=add(bar,'select');size.className='st-page-size';size.setAttribute('aria-label','Rows per page');
    for(const n of sizes)size.add(new Option(n+' rows',String(n),false,n===page));
    size.onchange=()=>{state.page=page=+size.value;cursor=Math.floor(cursor/page)*page;draw();};
    if(!events){
      const jump=add(bar,'button','Follow cursor',()=>{state.follow=follow=!follow;jump.setAttribute('aria-pressed',String(follow));});
      jump.setAttribute('aria-pressed',String(follow));
      jump.title='Turn off to keep this page open while the clock moves.';
    }
    if(rows.length>0)add(bar,'button','At cursor',()=>{
      const distance=r=>events?time>=r.start&&time<r.end?0:time<r.start?r.start-time:Infinity:Math.abs(time-r);
      let i=rows.reduce((best,t,j)=>distance(t)<distance(rows[best])?j:best,0);
      if(!Number.isFinite(distance(rows[i])))i=rows.reduce((best,t,j)=>t.end>rows[best].end?j:best,0);
      cursor=Math.floor(i/page)*page;draw();
      host.scrollTop=Math.max(0,body.rows[i-cursor+1].offsetTop-host.clientHeight/2);
    }).title='Show the nearest sample or the current or next event';
    const width=Math.min(48,Math.max(8,Math.floor(5000/page)));
    columnStart=Math.floor(columnStart/width)*width;
    if(!events&&series.length>width)bar.prepend(columnBar);
    reportPager(columnBar,'table columns',events?0:series.length,width,columnStart,offset=>{
      columnStart=offset;draw();host.scrollLeft=0;host.scrollTop=0;
    });
    const pageSeries=series.slice(columnStart,columnStart+width);
    body.classList.toggle('sd-wide-table',series.length>8&&!events);
    const head=add(body,'tr');
    const headings=events?keys:[keys[0],...keys.slice(columnStart+1,columnStart+width+1)];
    for(const [idx,k] of headings.entries()){
      const j=idx&&!events?columnStart+idx:idx;
      const th=add(head,'th');
      th.title=j&&!events?channelInfo(series[j-1]):k;
      if(j&&!events&&series[j-1]?.id)th.dataset.sourceId=series[j-1].id;
      th.setAttribute('aria-sort',sort===j?sign>0?'ascending':'descending':'none');
      add(th,'button',k+(sort===j?sign>0?' ↑':' ↓':''),()=>{sign=sort===j?-sign:1;sort=j;order();});
    }
    rows.slice(cursor,cursor+page).forEach((x,i)=>{
      const tr=add(body,'tr');
      const t=events?x.start:x;
      const cells=events?[x.name,sampleTime(x.start),sampleTime(x.end),sampleNumber((x.end-x.start)/1000)]:[sampleTime(t),...pageSeries.map(s=>{
        const at=index[cursor+i],v=s.values[at];return !settings.columns&&ratio(s)&&v!=null?ratioText(v):displayNumber(v,s,at);
      })];
      cells.forEach((v,j)=>{const cell=add(tr,'td');if(j===+events) add(cell,'button',v,()=>seek(t)); else cell.textContent=v;});
    });
    sync(time);
  }
  if(restore)restore();else draw();
  return {sync,get order(){return events?null:index;},get rows(){
    return [['Channel','Start UTC','End UTC','Duration s'],...rows.map(x=>[x.name,new Date(x.start).toISOString(),new Date(x.end).toISOString(),(x.end-x.start)/1000])];
  }};
}
// Clock events can arrive much faster than a large grid can be sampled.
// Keep just the active job and the latest desired epoch. A slow machine then
// shows fewer *complete* frames, with the actual sample time always visible.
function timelineGrid(project,result,stamp,button,repaint) {
  let worker,pending=false,latest=result.time,enabled=true,timer,last=-Infinity;
  function release() {
    clearTimeout(timer);
    timer=undefined;
    worker?.terminate();
    worker=null;
    pending=false;
    stamp.removeAttribute('aria-busy');
  }
  function set(enabledNow,error) {
    enabled=enabledNow;
    button.setAttribute('aria-pressed',String(enabled));
    button.textContent=error?'Retry':enabled?'Follow time':'Frozen';
    button.title=error|| (enabled?'Freeze the displayed map at this time':'Resume updates from the scenario clock');
    if(error) {
      stamp.title=error;
      stamp.textContent='Update failed · '+iso(result.time)+' UTC';
    }
    if(enabled)dispatch();
    else release();
  }
  function failed(message) {set(false,message||'Could not calculate map');}
  function dispatch() {
    if(!enabled||pending||latest===result.time||timer!=null)return;
    const wait=80-(performance.now()-last);
    if(wait>0) {
      timer=setTimeout(()=>{timer=undefined;dispatch();},wait);
      return;
    }
    const initial=!worker;
    if(initial) {
      worker=labWorker();
      worker.onmessage=({data})=>{
        if(data.error)return failed(data.error);
        pending=false;
        stamp.removeAttribute('aria-busy');
        const {time,values}=data;
        // Skip replies that would move the display away from the requested
        // time when a scrub changes direction, even across a scenario loop.
        if(time===latest||(time-result.time)*(latest-time)>0) {
          result.time=time;
          for(let i=0;i<values.length;i++)result.sites[i].value=Number.isFinite(values[i])?values[i]:null;
          repaint();
        }
        dispatch();
      };
      worker.onerror=err=>failed(err.message);
    }
    pending=true;
    stamp.setAttribute('aria-busy','true');
    last=performance.now();
    worker.postMessage({compute:initial?getCompute():undefined,project:initial?project:undefined,request:{id:result.id,mode:'gridFrame',time:latest}});
  }
  button.onclick=()=>set(!enabled);
  set(true);
  return {
    sync(time) {latest=Math.round(time);dispatch();},
    dispose() {enabled=false;release();},
  };
}

function gridPanel(top,body,{project,graph,item,result,layer,earth,history,state}) {
  body.classList.add('st-grid-body');
  const status=add(body,'div');status.className='st-grid-status';
  const instant=item.stat==='instant';
  const follow=instant?add(status,'button'):null;
  const stamp=add(status,'time');
  if(!instant)stamp.textContent=item.stat;
  const legend=add(status,'span');
  const map=add(body,'canvas');map.className='st-map';
  if(result.coverageBasis){
    const details=add(status,'details');
    status.style.position='relative';
    const summary=add(details,'summary','Basis');
    summary.title='Coverage calculation details';
    summary.style.cssText='cursor:pointer;color:var(--blue)';
    const notes=add(details,'p',result.coverageBasis);
    // Expanding an inline paragraph used to collapse the canvas to a sliver
    // and reset the viewport on its resize. Overlay the map caption instead.
    notes.style.cssText='position:absolute;z-index:2;top:100%;inset-inline:0;margin:0;padding:6px 10px;max-height:7em;overflow:auto;white-space:normal;overflow-wrap:anywhere;line-height:1.45;background:var(--surface);border-bottom:var(--rule)';
    notes.tabIndex=0;
    details.onkeydown=e=>{if(e.key==='Escape'){details.open=false;summary.focus();e.stopPropagation();}};
  }
  const node=graph.objects.get(item.component);
  const binary=instant&&node.type!=='scalar';
  const style=presentation(graph,item.component),ratio=style==='ratio';
  const metric=ratio||style==='diverging'?'deltaSignal':'figure0';
  const figure={title:ratio?'Ratio − 1':item.name,unit:ratio?'ppm':result.unit,fit:true,colorRange:item.colorRange,
    valueAt:entry=>ratio?ppm(entry.value):entry.value};
  let selected=state.cell,cells,sites,scale,overlay;
  let stack=false,show=true,locked=false;
  function describe() {
    if(instant) {
      stamp.dateTime=new Date(result.time).toISOString();
      stamp.title=stamp.dateTime;
      stamp.textContent=iso(result.time)+' UTC';
    }
    if(!selected){
      legend.textContent=cells.length.toLocaleString()+' sites';
      if(item.space){
        const r=reduceSpace(cells,item.space);
        legend.textContent+=' · '+item.assets+' → '+item.stat+' → '+item.space+' '+fmt(r.value)+' '+result.unit+' · '+r.count+' valid';
      }
    }
    else {
      const v=selected.value;
      const label=!Number.isFinite(v)?'No data':binary?(v?'Active':'Inactive'):ratio?ratioText(v):String(+v.toPrecision(11))+' '+result.unit;
      legend.textContent=selected.latitude.toFixed(2)+'°, '+selected.longitude.toFixed(2)+'° · '+label;
    }
    legend.title=legend.textContent+(result.coverageBasis?' · '+result.coverageBasis:'');
  }
  const historyButton=item.coverageId&&history?add(status,'button','Point history',async()=>{
    try{await history(result.sites.indexOf(selected));}catch(e){legend.textContent=e.message;}
  }):null;
  if(historyButton){historyButton.disabled=true;historyButton.title='Pick a location to sample the field through the parent time period.';}
  const linkButton=historyButton&&add(status,'button','Link point live',async()=>{
    try{await history(result.sites.indexOf(selected),true);}catch(e){legend.textContent=e.message;}
  });
  if(linkButton)linkButton.disabled=true;
  const view=createRegionMap(map,p=>{
    selected=p;state.cell=p&&{latitude:p.latitude,longitude:p.longitude};
    if(historyButton)linkButton.disabled=historyButton.disabled=!p;describe();
  },state.camera??={});
  const radio=!item.coverageId&&[...graph.walk(item.component)].some(id=>graph.objects.get(id)?.op==='downlinkRate');
  const places=(project.targets??[]).filter(p=>!p.geometry||p.geometry.kind==='point'||instant&&p.geometry.kind==='route');
  let showPlaces=state.places??radio,cellEdges=state.edges??!radio;
  function mapContext(){
    const landmarks=[];
    if(showPlaces)for(const p of places){
      const loc=locationAt(p,result.time);
      if(loc)landmarks.push({label:p.label,latitude:loc.latitude,longitude:loc.longitude});
    }
    view.context(landmarks,cellEdges);
  }
  if(!item.coverageId){
    if(places.length){
      const locations=add(status,'button','Locations',()=>{
        state.places=showPlaces=!showPlaces;locations.setAttribute('aria-pressed',String(showPlaces));mapContext();
      });
      locations.title='Mark scenario locations for reference. Each cell still uses the selected grid model.';
      locations.setAttribute('aria-pressed',String(showPlaces));
    }
    const outlines=add(status,'button','Cell edges',()=>{
      state.edges=cellEdges=!cellEdges;outlines.setAttribute('aria-pressed',String(cellEdges));mapContext();
    });
    outlines.title='Separate cells when zoomed in';
    outlines.setAttribute('aria-pressed',String(cellEdges));
  }
  const tint={color:value=>scale.color(ratio?ppm(value):value)};
  let field;
  function drawField(layout){
    const data={samples:sites,scale,read:figure.valueAt,points:stack||!!result.targetOnly,
      step:item.coverageId?undefined:item.spacing,title:item.name,unit:figure.unit,
      time:()=>instant?iso(result.time)+' UTC':iso(result.start)+' – '+iso(result.end)+' UTC'};
    if(!field)field=earth(top,data,true);
    else field.update(data,layout);
  }
  function showLayer() {if(earth)drawField(true);else layer(overlay=show?gridLayer(sites,tint):null);}
  function repaint(rebuild=false) {
    if(!locked||!scale?.available)scale=regionScale(metric,sites,figure);
    if(binary) {
      // A condition always spans inactive to active, even for a frame
      // where every point is outside the event.
      scale.colors=['#263858','#263858','#658387','#59e4c4','#59e4c4'];
      scale.low=0;scale.high=1;scale.discrete=true;scale.binary=true;
      scale.color=n=>Number.isFinite(n)?n?'#59e4c4':'#263858':null;
      scale.label=n=>Number.isFinite(n)?n?'Active':'Inactive':'No data';
    }
    map.setAttribute('aria-description',item.name+' · Color scale from '+scale.label(scale.low)+' to '+scale.label(scale.high)+
      (result.coverageBasis?' · '+result.coverageBasis:''));
    if(rebuild) {
      view.draw({cells:result.targetOnly?[]:cells,targets:result.targetOnly?cells:[],metric,figure},scale);
      showLayer();
    } else {
      view.recolor(scale);
      if(earth)drawField(false);else overlay?.recolor(tint);
    }
    mapContext();
    describe();
  }
  const height=add(top,'select');
  height.setAttribute('aria-label','Grid height');
  const levels=item.heights??[0];
  for(const h of levels)height.add(new Option(h+' km',String(h)));
  if(levels.includes(state.height))height.value=String(state.height);
  if(levels.length>1) {
    const levels=add(top,'button','Stack heights',()=>{
      stack=!stack;
      levels.setAttribute('aria-pressed',String(stack));
      sites=stack?result.sites:cells;repaint(true);
    });
    levels.setAttribute('aria-pressed','false');
    levels.title='Show all altitude layers on the globe with a common scale. The map shows the selected height.';
  } else height.hidden=true;
  if(!binary&&!item.colorRange&&(instant||levels.length>1)) {
    const lock=add(status,'button','Lock scale',()=>{
      locked=!locked;
      lock.setAttribute('aria-pressed',String(locked));
      if(!locked)repaint();
    });
    lock.setAttribute('aria-pressed','false');
    lock.title='Keep these color limits across times and heights. Values beyond the limits use endpoint colors.';
  }
  height.onchange=()=>{
    state.height=+height.value;
    const d=item.spacing/2;
    cells=item.coverageId?result.sites:result.sites.filter(p=>p.heightKm===+height.value);
    if(!item.coverageId)for(const p of cells) {
      p.west=p.longitude-d;p.east=p.longitude+d;
      p.south=Math.max(-90,p.latitude-d);p.north=Math.min(90,p.latitude+d);
      p.label=p.latitude.toFixed(2)+'°, '+p.longitude.toFixed(2)+'°';
    }
    selected=cells.find(p=>p.latitude===selected?.latitude&&p.longitude===selected?.longitude);
    sites=stack?result.sites:cells;
    repaint(true);
    if(selected)view.select(selected);
    if(historyButton)linkButton.disabled=historyButton.disabled=!selected;
  };
  height.onchange();
  if(!earth){const toggle=add(top,'button','3D layer',()=>{show=!show;showLayer();toggle.setAttribute('aria-pressed',String(show));});
  toggle.setAttribute('aria-pressed','true');}
  const run=instant?timelineGrid(project,result,stamp,follow,repaint):null;
  return {sync:run?.sync,dispose(){run?.dispose();view.destroy();},
    get heightKm(){return levels.length>1?+height.value:undefined;}};
}
export function displayResult(container,{project,graph,result,seek,layer,earth,close,view,edit,history,inspect,zoomState={},onView,frozen=false,separate=false,run,state=()=>frozen?'frozen':'current'}) {
  container.replaceChildren();
  const item=graph.items.get(result.id);
  const custom=result.kind==='report'&&(item.chart||result.selection);
  // Preserve the compact channel readouts of calculation templates until
  // the user assigns a style or selects a specific report time domain.
  const extendedPlot=!item.compact||item.chart||Object.keys(result.selection??{}).some(k=>k!=='eventStep');
  const raw=result;
  if(custom)result={...result,series:displaySeries(raw,item.chart??{})};
  const partial=result.block&&result.block.total>result.times.length;
  const samples=partial&&result.times.length>1?{...result,start:result.times[0],end:result.times.at(-1),
    passes:result.passes.map((pass,index)=>({...pass,index})).filter(p=>p.after>p.first)
      .map(p=>({...p,start:result.times[p.first],end:result.times[p.after-1]}))}:result;
  const top=add(container,'div');top.className='st-plot-head st-row';
  top.dataset.export='result';
  add(top,'strong',item.name).title=item.name;
  const body=add(container,'div');body.className='st-plot-body';
  let panel,mode,cursor=project.time??result.start;
  if(result.kind==='grid') {
    mode='Map';
    panel=gridPanel(top,body,{project,graph,item,result,layer,earth,history,state:zoomState.map??={}});
  } else {
    const buttons=[];
    function choose(name) {
      mode=name;
      panel?.dispose?.();body.replaceChildren();
      for(const b of buttons)b.setAttribute('aria-pressed',String(b.textContent===mode));
      if(!result.times.length){
        panel=null;
        add(body,'p',result.known.length?'　No qualifying samples in this period. Change the time selection or constraints.':'　No data available in this period.');
      }else if(mode==='Passes')panel=mountPassTable(body,result,seek);
      else if(mode==='Groups')panel=mountGroups(body,result,seek);
      else if(mode==='Plot'&&custom&&extendedPlot)panel=mountAnalysisChart(body,samples,item.chart??{},seek,zoomState);
      else panel=mode==='Plot'?pageLanes(body,samples,null,(target,data)=>traces(target,data,seek,graph,inspect,zoomState),
        result.series.some(s=>s.type==='vector')?24:32):table(body,result,mode==='Events',seek,graph,zoomState);
      onView?.(mode.toLowerCase());
      panel?.sync?.(cursor);
    }
    const names=['Plot','Table',...(custom?['Passes']:[]),...(result.groups?['Groups']:[]),...(result.series.some(c=>c.intervals)?['Events']:[])];
    for(const name of names)buttons.push(add(top,'button',name,()=>choose(name)));
    if(partial)add(top,'small','Block statistics · full event times').title='Sample totals and integrals include this block only. Events and pass boundaries use the entire window.';
    choose(names.find(name=>name.toLowerCase()===(view??item.view))??'Plot');
    if(edit&&item.channels)add(top,'button','Style…',edit);
    if(!frozen&&!separate&&raw.series.some(c=>c.type==='vector')) {
      let show=true;
      const update=()=>layer(show?vectorLayer(project,graph,raw):null);
      const toggle=add(top,'button','3D layer',()=>{show=!show;update();toggle.setAttribute('aria-pressed',String(show));});
      toggle.setAttribute('aria-pressed','true');
      update();
    }
  }
  const exportButton=add(top,'button','Export…',()=>{
    if(separate)window.focus(); // The common export dialog lives in Studio.
    const grid=result.kind==='grid',chart=mode==='Plot',time=t=>new Date(t).toISOString();
    const order=panel?.order;
    let period=grid&&item.stat==='instant'?time(result.time):time(result.start)+' – '+time(result.end);
    if(partial&&result.times.length&&['Plot','Table'].includes(mode))period=time(result.times[0])+' – '+time(result.times.at(-1));
    if(chart&&order)period=order.length?time(result.times[order[0]])+' – '+time(result.times[order.at(-1)]):'No samples in this range';
    const layerInfo=panel?.heightKm==null?'':' · Height '+panel.heightKm+' km';
    const visual=grid||chart?figureImage(body,item.name,period+layerInfo,result.coverageBasis):undefined;
    let rows,units,frames,qualityAt;
    if(mode==='Groups'||mode==='Passes'&&panel){
      const all=mode==='Groups'?groupRows(result):panel.rows;
      rows=all.map((row,i)=>i?row.map((v,k)=>v&&all[0][k].endsWith(' UTC')?v.replace(' ','T')+'Z':v):row);
      units=mode==='Groups'?['','','','s','','s','s','s']:['','','','s','','','','','','unit·s','',''];
      if(mode==='Passes')rows[0][9]='Integral';
    }else if(mode==='Events'){
      rows=panel?.rows??reportRows(result,true);
      units=['','','','s'];
    }else if(grid){
      // Capture a complete frame immediately. A follow-time worker may
      // replace the mutable site values while the user configures export.
      rows=reportRows({...result,id:item.name});
      units=['°','°','km',result.unit];
      if(result.coverageBasis)units.push('');
      if(item.stat==='instant'){
        units.unshift('');
        for(const [i,row] of rows.entries())row.unshift(i?period:'UTC');
      }
    }else{
      const series=panel?.visibleSeries??result.series;
      rows=reportRows({...result,series},false,order);
      const columns=[...Array(result.selection?5:1),...series.flatMap(s=>s.type==='vector'?[s,s,s]:[s])];
      units=columns.map(s=>s?.unit??'');
      frames=columns.map(s=>s?.frame??s?.provenance?.frame);
      if(series.some(s=>s.excluded?.length)){
        const sourceOrder=order?.slice();
        qualityAt=(i,c)=>excludedSample(columns[c],sourceOrder?.[i]??i)?'excluded':undefined;
      }
    }
    return exportView({title:item.name+' · '+mode,filename:item.name+'-'+mode.toLowerCase(),rows,units,visual,frames,qualityAt,
      metadata:{run:run&&{...run,state:state()},period,view:mode,stepSeconds:result.stepSeconds,frozen,source:item.id,
        ...(result.coverageBasis&&{coverageBasis:result.coverageBasis}),
        ...(partial?{block:result.block,sampleStatistics:'block only',events:'entire window'}:{}),
        channels:result.series?.map(({id,name,unit,frame,provenance,excluded})=>({id,name,unit,frame,...provenance,
          excludedSampleSpansUTC:excluded?.map(([a,b])=>[time(result.times[a]),time(result.times[b-1])])})),
        ...(layerInfo?{imageHeightKm:panel.heightKm,dataHeightsKm:item.heights}:{})}});
  });
  exportButton.title=result.kind==='grid'?'The image uses the displayed map layer. Data includes every height. Use the height filter in Export to select one level.':
    'Choose columns, formats and precision. Exports use the visible curves, plot range or sorted and filtered rows.';
  exportButton.dataset.runExport='';
  const csvButton=add(top,'button','CSV',()=>{
    const save=(data,name)=>download(data,name+(run?'-'+state()+'-'+run.revision:'')+'.csv','text/csv');
    if(mode==='Events'&&panel)return save(csvTable(panel.rows),item.id+'-events');
    if(mode==='Groups')return save(csvTable(groupRows(result)),item.id+'-groups');
    if(mode==='Passes'&&panel)return save(csvTable(panel.rows),item.id+'-passes');
    const suffix=mode==='Events'?'-events':item.stat==='instant'?'-'+new Date(result.time).toISOString().replaceAll(':','-'):'';
    const grid=result.kind==='grid';
    const name=grid?item.name.replace(/[^\p{L}\p{N}._-]+/gu,'-').slice(0,90):item.id;
    save(reportCSV(grid?{...result,id:item.name}:panel?.visibleSeries?{...result,series:panel.visibleSeries}:result,mode==='Events',panel?.order),name+suffix);
  });
  csvButton.dataset.runCsv='';
  csvButton.title='Plain data with revision in filename. Use Export… for embedded run inputs.';
  if(separate)exportButton.title='Choose export settings in the main Studio window.';
  if(!separate){
    const expand=add(top,'button','Expand',()=>{
      expand.textContent=container.classList.toggle('tall')?'Reduce':'Expand';
    });
    expand.dataset.earthReduce='';
  }
  add(top,'button','×',close).setAttribute('aria-label','Close results');
  container.classList.remove('tall');
  return {
    get view(){return mode.toLowerCase();},
    sync(time){cursor=time;panel?.sync?.(time);},
    dispose(){panel?.dispose?.();layer(null);},
  };
}

export function displayGraph(host,graph,selected,pick,close) {
  const {items,inputs,users,walk}=graph;
  const top=add(host,'div');top.className='st-row st-plot-head';
  add(top,'strong','Dependencies');
  const viewport=add(host,'div');viewport.className='st-flow';
  const board=add(viewport,'div');
  let scope=selected, scale=1;
  const vertices=new Map(),edges=[];
  const markup=svgElement;
  function highlight(id) {
    selected=id;
    const active=new Set([...walk(id),...walk(id,users)]);
    for(const [key,b] of vertices) {
      b.setAttribute('aria-pressed',String(key===id));
      b.classList.toggle('dim',!!id&&!active.has(key));
    }
    for(const {from,to,path} of edges) path.setAttribute('stroke',!id||active.has(from)&&active.has(to)?'#77d5e6':'#294158');
  }
  function draw() {
    board.replaceChildren();vertices.clear();edges.length=0;
    const subset=scope?new Set([...walk(scope),...walk(scope,users)]):new Set(items.keys());
    const levels=new Map(),columns=[];
    function rank(key) {
      if(levels.has(key))return levels.get(key);
      const parents=inputs.get(key).filter(k=>subset.has(k));
      const level=parents.length?1+Math.max(...parents.map(rank)):0;
      levels.set(key,level);
      (columns[level]??=[]).push(key);
      return level;
    }
    for(const key of subset)rank(key);
    const width=columns.length*208,height=Math.max(1,...columns.map(a=>a.length))*68+24;
    board.style.width=width+'px';board.style.height=height+'px';
    const svg=markup('svg',{width,height,'aria-hidden':true},board);
    const arrow=markup('marker',{id:'st-tip',markerWidth:6,markerHeight:6,refX:5,refY:3,orient:'auto'},svg);
    markup('path',{d:'M0 0 6 3 0 6Z',fill:'#81b7c7'},arrow);
    const pos=new Map();
    columns.forEach((column,x)=>column.forEach((key,index)=>{
      const node=items.get(key);
      const y=(height-68*column.length)/2+index*68+9;
      const left=x*208+12;
      pos.set(key,[left,y+24]);
      const b=add(board,'button','',()=>pick(key));
      b.style.left=left+'px';b.style.top=y+'px';b.dataset.node=key;
      b.title=node.name+' · '+node.id;
      add(b,'small',node.type);
      add(b,'span',node.name);
      vertices.set(key,b);
    }));
    for(const key of subset)for(const from of inputs.get(key)) {
      if(!pos.has(from))continue;
      const [l,y]=pos.get(from),[r,z]=pos.get(key);
      const x=l+163,mid=(x+r)/2;
      const path=markup('path',{d:'M'+x+','+y+' C'+mid+','+y+' '+mid+','+z+' '+(r-3)+','+z,
        fill:'none','stroke-width':1.3,'marker-end':'url(#st-tip)'},svg);
      edges.push({from,to:key,path});
    }
    highlight(selected);
    zoom(Math.min(1,Math.max(.56,Math.min((viewport.clientWidth-8)/width,(viewport.clientHeight-8)/height))));
    viewport.scrollTop=viewport.scrollLeft=0;
  }
  function zoom(size) {
    scale=Math.max(.35,Math.min(size,1.5));
    board.style.zoom=scale;
  }
  add(top,'button','All',()=>{scope=null;draw();});
  add(top,'button','Selection',()=>{scope=selected;draw();});
  add(top,'button','−',()=>zoom(scale/1.2));
  add(top,'button','+',()=>zoom(scale*1.2));
  top.dataset.export='dependencies';
  add(top,'button','Export…',()=>{
    // The labels on the interactive graph are HTML buttons. Rebuild them
    // inside the vector image so the saved file includes both nodes and edges.
    const visual=board.querySelector('svg').cloneNode(true);
    visual.removeAttribute('aria-hidden');
    visual.setAttribute('font-family','sans-serif');
    const rows=[['Object ID','Object','Type','Input ID','Input','Input type']];
    for(const [id,b] of vertices){
      const item=items.get(id),name=item.name??id;
      const x=parseFloat(b.style.left),y=parseFloat(b.style.top);
      const group=markup('g',{transform:'translate('+x+' '+y+')',opacity:b.classList.contains('dim')?.55:1},visual);
      markup('title',{},group).textContent=name+' · '+id;
      markup('rect',{width:163,height:48,rx:5,fill:'#0e253b',stroke:id===selected?'#ffcb8d':'#366580'},group);
      markup('text',{x:9,y:16,'font-size':10,fill:'#9fd8e5'},group).textContent=item.type;
      markup('text',{x:9,y:35,'font-size':12,fill:'#eef6ff'},group).textContent=name.length>22?name.slice(0,21)+'…':name;
      const parents=inputs.get(id).filter(key=>vertices.has(key));
      if(!parents.length)rows.push([id,name,item.type,null,null,null]);
      for(const key of parents)rows.push([id,name,item.type,key,items.get(key).name,items.get(key).type]);
    }
    return exportView({title:'Dependencies',filename:'dependencies',visual,rows,metadata:{scope:scope??'all',selected}});
  }).title='Export this dependency graph or the displayed input relationships';
  add(top,'button','×',close).setAttribute('aria-label','Close graph');
  host.classList.add('tall');
  draw();
  return {highlight,dispose(){host.classList.remove('tall');}};
}
