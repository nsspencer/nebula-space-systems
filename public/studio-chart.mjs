import {sampleIndex,passIndex,cursorIndex,summarizePass} from './studio-time.mjs';
import {loadCharts,chartTheme} from './analysis-charts.mjs';
import {traceEditor,lineOutline} from './trace-editor.mjs';

const colors=chartTheme().color;
const stamp=t=>new Date(t).toISOString().slice(0,-1).replace('T',' ');
const text=(v,d=6)=>Number.isFinite(v)?String(+v.toPrecision(d)):'—';
const pad=(a,b)=>a===b?[a-1,b+1]:[a-(b-a)*.06,b+(b-a)*.06];
function el(host,type,value='',cls=''){
  const node=document.createElement(type);
  node.className=cls;node.textContent=value;host.append(node);return node;
}
function action(host,name,fn){const b=el(host,'button',name);b.onclick=fn;return b;}
// Paging affects only mounted controls and canvases. Do not truncate the
// report, its time selection, calculation inputs or the exported data.
export function reportPager(host,label,count,size,first,go){
  host.replaceChildren();
  host.hidden=count<=size;
  if(host.hidden)return;
  host.classList.add('sd-report-pager');
  const move=offset=>go(offset);
  const back=action(host,'‹',()=>move(first-size));
  back.disabled=first===0;back.setAttribute('aria-label','Previous '+label);
  const pages=Math.ceil(count/size);
  if(pages>1000){
    el(host,'span',label+' '+(first+1)+'–'+Math.min(first+size,count)+' of '+count+' · Page');
    const page=el(host,'input');
    page.type='number';page.min='1';page.max=String(pages);page.value=String(1+first/size);
    page.setAttribute('aria-label','Page of '+label);page.style.width='9em';
    page.onchange=()=>move((Math.min(pages,Math.max(1,Math.round(+page.value)))-1)*size);
    el(host,'span','of '+pages);
  }else{
    const ranges=el(host,'select');
    ranges.setAttribute('aria-label','Displayed '+label);
    for(let start=0;start<count;start+=size){
      const text=(start+1)+'–'+Math.min(start+size,count)+' of '+count;
      ranges.add(new Option(label[0].toUpperCase()+label.slice(1)+' '+text,String(start),false,first===start));
    }
    ranges.onchange=()=>move(+ranges.value);
  }
  const next=action(host,'›',()=>move(first+size));
  next.disabled=first+size>=count;next.setAttribute('aria-label','Next '+label);
}
export const conversions={
  'km':{km:1,m:1000,mi:1/1.609344},'km/s':{'km/s':1,'m/s':1000,'km/h':3600},
  '°':{'°':1,rad:Math.PI/180},rad:{rad:1,'°':180/Math.PI},
  s:{s:1,min:1/60,h:1/3600,ms:1000,'µs':1e6,ns:1e9},ms:{ms:1,s:.001,'µs':1e3,ns:1e6},
  ns:{ns:1,'µs':1e-3,ms:1e-6,s:1e-9},'µs':{'µs':1,ns:1e3,ms:1e-3,s:1e-6},
  fraction:{fraction:1,'%':100},Hz:{Hz:1,kHz:1e-3,MHz:1e-6,GHz:1e-9},MHz:{MHz:1,kHz:1e3,Hz:1e6,GHz:1e-3},
  W:{W:1,kW:.001,mW:1000,dBW:n=>10*Math.log10(n),dBm:n=>10*Math.log10(n)+30},
  dBW:{dBW:1,dBm:n=>n+30,W:n=>10**(n/10),mW:n=>10**((n+30)/10)},
  dBm:{dBm:1,dBW:n=>n-30,W:n=>10**((n-30)/10),mW:n=>10**(n/10)},
  'Mbit/s':{'Mbit/s':1,'kbit/s':1e3,'bit/s':1e6,'Gbit/s':1e-3,'MB/s':1/8}
};
export function excludedSample(s,i){
  if(!s?.excluded?.length||i==null)return false;
  let lo=0,hi=s.excluded.length;
  while(lo<hi){
    const m=Math.floor((lo+hi)/2),[a,b]=s.excluded[m];
    if(i<a)hi=m;else if(i>=b)lo=m+1;else return true;
  }
  return false;
}
export function channelInfo(s){
  const p=s.provenance;
  if(!p)return s.name;
  return [s.name,p.referenceOrbit,p.objects.join(', '),p.domain,p.start!=null&&stamp(p.start)+' – '+stamp(p.end)+' UTC',
    p.valid+' valid · '+p.missing+' unavailable · '+p.excluded+' excluded','rev '+p.revision,...p.parents].filter(Boolean).join(' · ');
}
export function displayNumber(v,s,i){
  if(v==null&&excludedSample(s,i))return 'Excluded';
  if(!Number.isFinite(v))return s.missingText??'—';
  const n=s.digits??7;
  if(s.notation==='fixed')return v.toFixed(n);
  if(s.notation==='scientific')return v.toExponential(n);
  return text(v,Math.max(1,n));
}
export function displaySeries(result,settings){
  return result.series.flatMap((s,i)=>{
    const options=settings.columns?.[s.id]??{};
    const unit=Object.hasOwn(conversions[s.unit]??{},options.unit)?options.unit:s.unit;
    const factor=conversions[s.unit]?.[unit]??1;
    return (s.type==='vector'?[0,1,2]:[null]).map(axis=>{
      const values=s.values.map(v=>{
        const n=axis==null?v:v?.[axis];
        if(!Number.isFinite(n))return null;
        const value=typeof factor==='function'?factor(n):n*factor;
        return Number.isFinite(value)?value:null;
      });
      const digits=+options.digits;
      return {...s,axis,name:(options.label||s.name)+(axis==null?'':' '+'XYZ'[axis]),values,unit,type:axis==null?s.type:'scalar',
        notation:options.notation,missingText:settings.missingText,stroke:options.stroke,
        weight:options.weight>=.5&&options.weight<=6?+options.weight:1.5,
        outlineWidth:options.outlineWidth>=0&&options.outlineWidth<=12?+options.outlineWidth:0,
        outlineColor:/^#[a-f0-9]{6}$/i.test(options.outlineColor)?options.outlineColor:'#071323',
        scale:options.scale?.length===2&&options.scale[1]>options.scale[0]&&Number.isFinite(options.scale[1]-options.scale[0])?options.scale:null,
        digits:Number.isInteger(digits)&&digits>=0&&digits<=15?digits:7,color:/^#[a-f0-9]{6}$/i.test(options.color)?options.color:colors[i%colors.length]};
    });
  });
}
// Keep visibility local to this document. A legend click has no effect on
// the report definition, the companion table or other open plots.
function seriesToggle(node,s,all,hidden,redraw){
  node.setAttribute('role','button');node.tabIndex=0;node.setAttribute('aria-pressed',String(!hidden.has(s)));
  node.title=channelInfo(s)+' · Select to hide or show. Shift-select to isolate or restore all.';
  node.dataset.heading=label(s);
  node.onclick=e=>{
    if(e.shiftKey){
      const isolated=hidden.size===all.length-1&&!hidden.has(s);
      hidden.clear();
      if(!isolated)for(const item of all)if(item!==s)hidden.add(item);
    }else if(hidden.has(s))hidden.delete(s);
    else if(hidden.size===all.length-1)hidden.clear();
    else hidden.add(s);
    const keys=node.parentNode.querySelectorAll('[data-heading]');
    all.forEach((item,i)=>keys[i].setAttribute('aria-pressed',String(!hidden.has(item))));
    redraw();
  };
  node.onkeydown=e=>{
    if(['Enter',' '].includes(e.key)){e.preventDefault();e.stopPropagation();node.onclick(e);}
  };
}
const label=s=>s.name+(s.unit?' ('+s.unit+')':'');

// Keep Studio's cursor, keyboard, export and pass-selection coordinates exact.
// ECharts draws the actual curves onto transparent grids under that overlay.
// A broken UTC axis supplies projected X positions for its disjoint passes.
function curveStyle(s,settings,horizontal){
  const auto=!s.stroke||s.stroke==='auto';
  return {
    points:s.stroke==='points'||auto&&settings.display==='points',
    hold:s.stroke==='step'||!horizontal&&auto&&!!(s.interpolation==='hold'||s.intervals)
  };
}

// Only time axes are sorted. Leave an extra neighbor on each side of a
// zoomed plot so the line crossing either edge of the viewport is visible.
function clockRange(xs,low,high){
  function bound(t,upper){
    let first=0,after=xs.length;
    while(first<after){
      const mid=(first+after)>>>1;
      if(xs[mid]<t||upper&&xs[mid]===t)first=mid+1;
      else after=mid;
    }
    return first;
  }
  return [bound(low,false),bound(high,true)];
}

// Bound the extra chart data, including the worst case of alternating gaps.
// On a dense monotone clock retain first/last and both extrema in each pixel
// in sample order. Never reorder XY paths or change the underlying report.
export function reportChartOptions(lanes){
  const grid=[],xAxis=[],yAxis=[],series=[];
  const axis=(gridIndex,min,max)=>({gridIndex,type:'value',show:false,scale:true,min,max,boundaryGap:false});
  let remaining=65536;
  for(const [index,lane] of lanes.entries()){
    const {left,right,top,bottom,low,high,min,max,xs,project,passes,horizontal,settings={}}=lane;
    if(!(right>left&&bottom>top&&high>low&&max>min))return null;
    grid.push({left,top,width:right-left,height:bottom-top,outerBoundsMode:'none'});
    xAxis.push(axis(index,project?left:low,project?right:high));
    yAxis.push(axis(index,min,max));
    const strip=lane.strip&&Number.isFinite(lane.stepMs);
    const slice=!horizontal&&!project&&(strip||!settings.bridge)&&
      (low>xs[0]||high<xs.at(-1))&&clockRange(xs,strip?low-lane.stepMs:low,strip?high+lane.stepMs:high);
    for(const s of lane.series){
      const {points,hold}=curveStyle(s,settings,horizontal);
      const dense=!horizontal&&!points&&s.stroke!=='both'&&xs.length>4*(right-left);
      const groups=new Map();
      for(const [pi,pass] of (s.passList??passes).entries()){
        const color=settings.byPass?colors[pi%colors.length]:s.color;
        if(!groups.has(color))groups.set(color,{line:[],dots:[]});
        const {line,dots}=groups.get(color);
        let segment=0,bucket;
        function append(i){
          const x=xs[i],point=[project?project(x):x,s.values[i]];
          if(points||s.stroke==='both')dots.push(point);
          if(!points){line.push(point);segment++}
          remaining--;
        }
        function flush(){
          if(!bucket)return;
          const {first,last,lo,hi}=bucket;
          append(first);
          for(const i of [Math.min(lo,hi),Math.max(lo,hi)])if(i>first&&i<last)append(i);
          if(last!==first)append(last);
          bucket=null;
        }
        function end(){
          flush();
          if(segment===1){
            const single=line.pop();
            if(s.stroke!=='both')dots.push(single);
          }else if(segment){line.push([NaN,NaN]);remaining--}
          segment=0;
        }
        let {first,after}=pass;
        if(slice&&!s.indices){
          first=Math.max(first,slice[0]-(strip?0:1));
          after=Math.min(after,slice[1]+(strip?0:1));
        }
        for(let j=first;j<after;j++){
          if(remaining<0)return null;
          const i=s.indices?.[j]??j,v=s.values[i],t=xs[i];
          if(!Number.isFinite(v)||!Number.isFinite(t)){
            if(!settings.bridge||s.intervals)end();
            continue;
          }
          if(strip&&s.indices&&(t<low-lane.stepMs||t>high+lane.stepMs))continue;
          if(!dense){append(i);continue}
          const pixel=Math.floor(project?project(t):left+(t-low)/(high-low)*(right-left));
          if(!bucket||bucket.pixel!==pixel){
            flush();bucket={pixel,first:i,last:i,lo:i,hi:i};
          }else{
            bucket.last=i;
            if(v<s.values[bucket.lo])bucket.lo=i;
            if(v>s.values[bucket.hi])bucket.hi=i;
          }
        }
        end();
        if(remaining<0)return null;
      }
      for(const [color,{line,dots}] of groups){
        const common={xAxisIndex:index,yAxisIndex:index,animation:false,silent:true,clip:true,
          progressive:0,emphasis:{disabled:true},itemStyle:{color,opacity:1}};
        const width=s.weight??1.5;
        if(line.length){
          line.pop(); // Only break between runs, never after the final run.
          const trace={...common,type:'line',data:line,showSymbol:false,connectNulls:false,
            step:hold?'end':false,lineStyle:{color,width,type:s.stroke==='dash'?'dashed':'solid'}};
          if(s.outlineWidth>0)series.push(lineOutline(trace,s));
          series.push(trace);
        }
        if(dots.length)series.push({...common,type:'scatter',data:dots,symbol:'circle',
          itemStyle:{...common.itemStyle,borderWidth:s.outlineWidth??0,borderColor:s.outlineColor},
          symbolSize:points||s.stroke==='both'?Math.max(3,width+2):2,large:dots.length>2000&&!s.outlineWidth});
      }
    }
  }
  return {...chartTheme(),grid,xAxis,yAxis,series,backgroundColor:'transparent',tooltip:{show:false}};
}

// One lazy canvas per mounted report, shared across its lanes. No mouse
// handlers, animation loop or HTML tooltip. The original painter covers the
// first frame, offline load failures and reports over the memory budget.
export function reportPainter(host,redraw){
  let loading,api,chart,surface,dpr,closed=false,failed=false;
  function release(){
    chart?.dispose();chart=null;
    if(surface)surface.width=surface.height=1;
    surface=null;
  }
  return {
    draw(width,height,ratio,lanes){
      if(closed||failed||!lanes.length||!host.isConnected||!width||!height)return;
      if(!api){
        loading??=loadCharts().then(module=>{
          if(closed)return;
          api=module;
          if(host.isConnected&&host.clientWidth&&host.clientHeight)redraw();
        },()=>{failed=true});
        return;
      }
      const options=reportChartOptions(lanes);
      if(!options){release();return}
      try{
        const scale=Math.min(ratio,8192/width,8192/height,Math.sqrt(8000000/(width*height)));
        if(!chart||dpr!==scale||chart.getWidth()!==width||chart.getHeight()!==height){
          release();
          surface=host.ownerDocument.createElement('canvas');
          dpr=scale;
          chart=api.init(surface,null,{ssr:true,renderer:'canvas',devicePixelRatio:dpr,width,height});
        }
        chart.setOption(options,{notMerge:true,silent:true});
        chart.getZr().flush();
        return surface;
      }catch{
        release();failed=true;
      }
    },
    release,
    dispose(){closed=true;release()}
  };
}

function conciseLabels(series){
  const short=series.map(s=>s.name.split(' · ')[0]);
  const counts=new Map();
  for(const name of short)counts.set(name,(counts.get(name)??0)+1);
  return series.map((s,i)=>counts.get(short[i])===1?short[i]:s.name);
}
// A condition may be shorter than the table sample step. Bar readouts
// use the same half-open intervals as the event list, including unknowns.
import {nextIntervalIndex} from './timeline.mjs';
export function eventReading(s,t){
  if(!(s.known[nextIntervalIndex(s.known,t)]?.start<=t))return null;
  return s.intervals[nextIntervalIndex(s.intervals,t)]?.start<=t?1:0;
}
// A broken time axis removes only the dead time between passes. All remaining
// segments share a pixels-per-second scale. Gutters have no time or sample.
export function passAxis(passes,left,right){
  const total=passes.reduce((n,p)=>n+p.end-p.start,0);
  if(total<=0||right<=left)return null;
  const gap=Math.min(12,(right-left)*.22/passes.length);
  const scale=(right-left-gap*(passes.length-1))/total;
  let offset=left;
  const spans=passes.map(p=>{
    const a=offset,b=a+(p.end-p.start)*scale;
    offset=b+gap;
    return {...p,a,b};
  });
  function x(time){
    const p=spans[passIndex(spans,time)];
    return p?p.a+(time-p.start)*scale:NaN;
  }
  function back(px,snap=false){
    for(const [i,p] of spans.entries()){
      if(px<p.a)return snap?(i&&p.a-px>gap/2?spans[i-1].end:p.start):NaN;
      if(px<=p.b)return Math.round(p.start+(px-p.a)/scale);
    }
    return snap?spans.at(-1).end:NaN;
  }
  return {x,back,spans};
}
// Each curve retains its own sample indices and pass breaks. A sorted cursor
// index allows two objects to have the same epoch and different X coordinates.
export function overlayResults(inputs,{validateOnly=false}={}){
  const rows=[],curves=[],x=[],groups=[],domains=[];
  let xUnit,yUnit,xLabel;
  for(const [k,{raw,definition}] of inputs.entries()){
    const series=displaySeries(raw,definition.chart??{});
    const horizontal=series.find(s=>s.id===definition.chart?.x);
    const column=horizontal?horizontal.unit:'UTC';
    if(horizontal){
      const name=horizontal.name.split(' · ')[0];
      xLabel=k&&xLabel!==name?'Horizontal axis':name;
    }
    if(k&&xUnit!==column)throw new Error('Use the same display units for both X axes.');
    xUnit=column;
    const indices=[],xs=horizontal?.values??raw.times;
    domains.push({indices,times:raw.times,passes:raw.passes});
    const vertical=series.filter(s=>s!==horizontal);
    if(!vertical.length)throw new Error('Add a vertical series to each chart.');
    for(const s of vertical){
      if(yUnit!==undefined&&yUnit!==s.unit)throw new Error('Choose matching Y units in the two reports before overlaying.');
      yUnit=s.unit;
      curves.push({...s,name:definition.name+' · '+s.name,sourceIndex:k,indices,passList:raw.passes,color:colors[curves.length%colors.length]});
    }
    let pass=0;
    raw.times.forEach((t,i)=>{
      while(raw.passes[pass]?.after<=i)pass++;
      rows.push({t,i,k,pass,indices,x:xs[i]});
    });
  }
  if(validateOnly)return {xUnit,yUnit};
  if(!rows.length)throw new Error('No samples to compare.');
  rows.sort((a,b)=>a.t-b.t);
  const times=rows.map(({i,t,k,indices,pass,x:v},j)=>{
    indices[i]=j;x.push(v);groups.push({k,pass});return t;
  });
  const series=curves.map(s=>{
    const values=new Array(rows.length).fill(null);
    s.indices.forEach((index,i)=>values[index]=s.values[i]);
    const excluded=[];
    if(s.excluded?.length)s.indices.forEach((j,i)=>{if(excludedSample(s,i))excluded.push([j,j+1]);});
    return {...s,values,...(excluded.length&&{excluded})};
  });
  if(xUnit!=='UTC')series.push({id:'@x',name:xLabel,unit:xUnit,values:x});
  return {times,series,domains,origins:groups,start:Math.min(...inputs.map(d=>d.raw.start)),end:Math.max(...inputs.map(d=>d.raw.end)),
    passes:[{start:times[0],end:times.at(-1),first:0,after:times.length}]};
}
// Separate lanes use a page of canvas pixels at a time. A shared X
// channel remains available on every page. Match the complete report
// order on CSV export, omitting only explicitly hidden series.
export const seriesKey=s=>JSON.stringify([s.sourceIndex,s.id??s.name,s.axis]);
const styleOf=({color,stroke,weight,outlineWidth,outlineColor})=>({color,stroke,weight,outlineWidth,outlineColor});
export function styleControls(legend,ys,settings,state,paint,labels=legend.querySelectorAll('span')){
  const read=()=>({type:'line',series:ys.map(s=>({name:label(s),...styleOf(s)}))});
  const apply=draft=>ys.forEach((s,i)=>{
    const style=styleOf(draft.series[i]);
    style.color??=colors[i%colors.length];
    style.weight??=1.5;
    Object.assign(s,style);labels[i].style.color=s.color;
  });
  return traceEditor(legend,{before:legend.firstChild,studio:true,byPass:settings.byPass,read,
    paint:draft=>{apply(draft);paint()},
    commit:()=>{
      const saved=state.traceStyles??={};
      for(const s of ys)saved[seriesKey(s)]=styleOf(s);
      state.onStyle?.(ys.map(s=>({id:s.id,...styleOf(s)})));
    }});
}
export function paintStroke(ctx,s){
  if(s.outlineWidth>0){
    ctx.save();ctx.lineWidth+=2*s.outlineWidth;ctx.strokeStyle=s.outlineColor??'#071323';ctx.stroke();ctx.restore();
  }
  ctx.stroke();
}
export function paintDot(ctx,s,x,y,size){
  if(s.outlineWidth>0){
    const r=size/2+s.outlineWidth;
    ctx.save();ctx.fillStyle=s.outlineColor??'#071323';ctx.fillRect(x-r,y-r,2*r,2*r);ctx.restore();
  }
  ctx.fillRect(x-size/2,y-size/2,size,size);
}
export function pageLanes(host,result,x,draw,size=32,state={}){
  const ys=result.series.filter(s=>s!==x);
  if(ys.length<=size)return draw(host,result,new Set());
  const controls=el(host,'div'),panel=el(host,'div','','sd-lane-page');
  const excluded=new Map();
  const saved=new Set(state.hidden);
  if(saved.size)for(let i=0;i<ys.length;i+=size){
    const page=ys.slice(i,i+size),set=new Set(page.filter(s=>saved.has(seriesKey(s))));
    if(set.size&&set.size<page.length)excluded.set(i,set);
  }
  let current,time=result.start;
  function show(first){
    state.firstLane=first;
    current?.dispose?.();panel.replaceChildren();
    const series=ys.slice(first,first+size);
    if(x)series.unshift(x);
    if(!excluded.has(first))excluded.set(first,new Set());
    current=draw(panel,{...result,series},excluded.get(first));
    current.sync(time);
    reportPager(controls,'plot channels',ys.length,size,first,show);
    controls.title='The image uses the displayed page. Data exports include all pages except channels you hide.';
    host.scrollTop=0;
  }
  show(state.firstLane>=0&&state.firstLane<ys.length&&state.firstLane%size===0?state.firstLane:0);
  return {
    sync(t){time=t;current.sync(t);},
    dispose(){current.dispose?.();},
    get order(){return current.order;},
    get visibleSeries(){
      const hidden=new Set();
      for(const set of excluded.values())for(const s of set)hidden.add(s);
      return result.series.filter(s=>!hidden.has(s));
    }
  };
}
export function mountAnalysisChart(host,result,settings,seek,zoomState,hidden=null) {
  const {times,series,passes}=result;
  const horizontal=series.find(s=>s.id===settings.x);
  const xs=horizontal?.values??times;
  const ys=series.filter(s=>s!==horizontal);
  // Matching-unit overlays and polar charts use a single coordinate plane.
  // Preserve simultaneous comparisons there, even for wide reports.
  const overlaid=settings.overlay&&!['bars','live'].includes(settings.display)&&new Set(ys.map(s=>s.unit)).size===1;
  if(!hidden&&ys.length>32&&!overlaid&&!(settings.display==='polar'&&horizontal))
    return pageLanes(host,result,horizontal,(target,data,excluded)=>mountAnalysisChart(target,data,settings,seek,zoomState,excluded),32,zoomState);
  if(!hidden){
    const saved=new Set(zoomState.hidden);
    hidden=new Set(ys.filter(s=>saved.has(seriesKey(s))));
    if(hidden.size===ys.length)hidden.clear();
  }
  function saveChannels(){
    const saved=new Set(zoomState.hidden);
    for(const s of ys)if(hidden.has(s))saved.add(seriesKey(s));else saved.delete(seriesKey(s));
    zoomState.hidden=[...saved];
  }
  if(zoomState.traceStyles)for(const s of ys)Object.assign(s,zoomState.traceStyles[seriesKey(s)]);
  if(settings.display==='polar'&&horizontal)return polarChart(host,result,horizontal,ys,settings,seek,hidden,saveChannels,zoomState);
  if(settings.display==='live')return readouts(host,result);
  const strip=settings.display==='strip'&&!horizontal;
  const bars=settings.display==='bars'&&!horizontal&&ys.every(s=>s.intervals&&s.known);
  const box=el(host,'div','','sd-chart');
  const legend=el(box,'div','','sd-legend');
  const names=conciseLabels(ys);
  for(const [i,s] of ys.entries()){
    const key=el(legend,'span',bars?
      names[i]+' · '+text(s.intervals.reduce((n,p)=>n+(p.end-p.start)/60000,0),5)+' min':
      label({...s,name:names[i]}));
    key.style.color=s.color;key.title=channelInfo(s);
    if(s.id)key.dataset.sourceId=s.id;
    if(ys.length>1)seriesToggle(key,s,ys,hidden,()=>{saveChannels();over=null;layout();paint();});
  }
  const styles=!bars&&ys.length?styleControls(legend,ys,settings,zoomState,paint):null;
  const reset=action(legend,'Fit',()=>{zoomState.bounds=null;over=null;paint();});
  const read=el(box,'output','','sd-readout');
  const field=el(box,'div','','sd-field');
  const plot=el(field,'canvas'),marker=el(field,'canvas');
  const painter=reportPainter(field,paint);
  marker.setAttribute('aria-label','Choose a sample or drag to zoom. Use arrows to move by time.');marker.tabIndex=0;
  const caption=el(box,'div',horizontal?label(horizontal):'Time · UTC','sd-axis');
  if(settings.byPass)caption.append('　 /　 Curve colors by pass');
  let period;
  if(!horizontal&&!strip&&result.selection?.intervalId&&passes.length){
    period=el(caption,'select','','sd-time-axis');
    period.setAttribute('aria-label','Displayed time range');
    period.add(new Option(passes.length===1?'Fit contact':passes.length+' passes · gaps hidden','passes'));
    period.add(new Option('Full period','full'));
    const sameDay=stamp(result.start).slice(0,10)===stamp(result.end-1).slice(0,10);
    for(const [i,p] of passes.entries()){
      period.add(new Option('Pass '+(i+1)+' · '+stamp(p.start).slice(sameDay?11:5,19)+' · '+text((p.end-p.start)/1000,4)+' s',String(i)));
    }
    period.onchange=()=>{
      const segment=passes[Number(period.value)];
      zoomState.bounds=segment?[segment.start,segment.end]:null;
      zoomState.fullPeriod=period.value==='full';
      over=null;paint();
      if(segment)seek(segment.start);
    };
    caption.prepend(period);
  }
  let stampAt=result.start,over,drag,geom,focus=-1,barTime;
  const joined=!bars&&settings.overlay&&new Set(ys.map(s=>s.unit)).size===1;
  let visible,lanes;
  function layout(){
    visible=ys.filter(s=>!hidden.has(s));
    lanes=joined?[visible]:visible.map(s=>[s]);
    field.style.minHeight=(Math.max(1,lanes.length)*(bars?28:39)+22)+'px';
  }
  layout();
  function range(series,bounds){
    let min=Infinity,max=-Infinity;
    const [first,after]=bounds&&!horizontal?clockRange(xs,...bounds):[0,xs.length];
    for(const values of series)for(let i=first;i<after;i++){
      if(bounds&&!(xs[i]>=bounds[0]&&xs[i]<=bounds[1]&&Number.isFinite(xs[i])))continue;
      const n=values[i];if(Number.isFinite(n)){min=Math.min(min,n);max=Math.max(max,n);}
    }
    return min===Infinity?[0,1]:pad(min,max);
  }
  function canvas(node,w,h){
    const scale=Math.min(2,devicePixelRatio||1,8192/w,8192/h,Math.sqrt(8000000/(w*h)));
    node.width=w*scale;node.height=h*scale;
    const ctx=node.getContext('2d');ctx.scale(scale,scale);ctx.font='10px monospace';return ctx;
  }
  function paint(){
    const w=field.clientWidth,h=field.clientHeight;
    if(!w||!h||!field.isConnected){painter.release();return}
    const ctx=canvas(plot,w,h),overlay=canvas(marker,w,h);
    const width=Math.min(result.end-result.start,(settings.width||600)*1000),stepMs=result.stepSeconds*1000;
    const start=Math.max(result.start,Math.min(result.end-width,stampAt-width*.88));
    const [low,high]=zoomState.bounds??(horizontal?range([xs]):strip?[start,start+width]:[result.start,result.end]);
    const left=bars?Math.min(w*.32,Math.max(73,...names.map(n=>ctx.measureText(n).width+16))):65;
    const right=w-12,height=(h-22)/lanes.length;
    const axis=period&&!zoomState.fullPeriod&&!zoomState.bounds?passAxis(passes,left,right):null;
    const x=axis?.x??(v=>left+(v-low)/(high-low)*(right-left));
    const back=axis?.back??(px=>low+(px-left)/(right-left)*(high-low));
    const marks=Math.max(1,Math.min(9,Math.floor((right-left)/(horizontal?85:high-low>=86400000?148:100))));
    reset.disabled=!zoomState.bounds;
    if(period){
      const selected=passes.findIndex(p=>p.start===low&&p.end===high);
      period.value=axis?'passes':zoomState.bounds?String(selected):'full';
      if(period.selectedIndex<0){
        if(!period.querySelector('[value="zoom"]'))period.add(new Option('Custom zoom','zoom',false,false));
        period.value='zoom';period.selectedOptions[0].disabled=true;
      }
    }
    if(axis){
      let last=left-3;
      for(const [i,p] of axis.spans.entries()){
        ctx.fillStyle='#5886b514';ctx.fillRect(p.a,0,p.b-p.a,h-19);
        ctx.fillStyle='#84bbdc3b';ctx.fillRect(p.a,0,1,h-19);
        ctx.fillRect(p.b,0,1,h-19);
        ctx.fillStyle='#abc4d4';ctx.textAlign='center';
        const mid=(p.a+p.b)/2;
        const str=(p.b-p.a>84?'P'+(i+1)+' · ':'')+stamp(p.start).slice(11,p.b-p.a>62?19:16);
        const half=ctx.measureText(str).width/2;
        if(mid-half>last&&mid+half<w){
          ctx.fillText(str,mid,h-5);last=mid+half+8;
        }
      }
    }else for(let i=0;i<=marks;i++){
      const v=low+(high-low)*i/marks;
      ctx.fillStyle='#abcbe426';ctx.fillRect(x(v),0,1,h-19);
      ctx.textAlign=i===0?'left':i===marks?'right':'center';ctx.fillStyle='#9eafc0';
      ctx.fillText(horizontal?text(v,5):stamp(v).slice(high-low>=86400000?5:11,high-low<60000?23:19),x(v),h-5);
    }
    const traces=[],curves=[];
    for(const [li,lane] of lanes.entries()){
      const top=li*height+6,bottom=(li+1)*height-5;
      const windowed=settings.fitVisible&&(zoomState.bounds||strip);
      let [min,max]=range(lane.map(s=>s.values),windowed?[low,high]:null);
      if(settings.limits&&settings.limits[1]>settings.limits[0])[min,max]=settings.limits;
      if(!joined&&lane[0].scale)[min,max]=lane[0].scale;
      if(bars){min=0;max=1;}
      const y=v=>bottom-(v-min)/(max-min)*(bottom-top);
      if(!bars)curves.push({left,right,top,bottom,low,high,min,max,xs,project:axis?.x,passes,horizontal,
        settings,series:lane,strip,stepMs});
      ctx.textAlign='right';
      for(let j=0;!bars&&j<=2;j++){
        if(j===1&&height<50)continue;
        const v=min+(max-min)*j/2;
        ctx.fillStyle='#b0cad822';ctx.fillRect(left,y(v),right-left,1);
        ctx.fillStyle=joined?'#9eafc0':lane[0].color;
        ctx.fillText(text(v,4),left-7,y(v)+3);
      }
      if(bars){
        ctx.fillStyle=lane[0].color;ctx.fillText(names[ys.indexOf(lane[0])],left-7,(top+bottom)/2+3,left-9);
      }
      ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
      if(Number.isFinite(settings.threshold)){
        ctx.strokeStyle='#e8b66f';ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(left,y(settings.threshold));ctx.lineTo(right,y(settings.threshold));ctx.stroke();ctx.setLineDash([]);
      }
      for(const s of lane){
        traces.push({s,y,top,bottom});
        if(bars){
          for(const [rows,color,scale] of [[s.known,'#526879',.09],[s.intervals,s.color,.58]]){
            ctx.fillStyle=color;
            for(const r of rows??[])ctx.fillRect(x(r.start),y(.5+scale/2),Math.max(1,x(r.end)-x(r.start)),scale*(bottom-top));
          }
        }
      }
      ctx.restore();
    }
    const rendered=painter.draw(w,h,plot.width/w,curves);
    plot.dataset.renderer=rendered?'echarts':'canvas';
    if(rendered)ctx.drawImage(rendered,0,0,w,h);
    else if(!bars){
      for(const {s,y,top,bottom} of traces){
        ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
        ctx.lineWidth=s.weight??1.5;
        ctx.setLineDash(s.stroke==='dash'?[5,4]:[]);
        const {points,hold}=curveStyle(s,settings,horizontal);
        for(const [pi,pass] of (s.passList??passes).entries()){
          ctx.strokeStyle=ctx.fillStyle=settings.byPass?colors[pi%colors.length]:s.color;
          ctx.beginPath();
          let connected=false,previous;
          for(let j=pass.first;j<pass.after;j++){
            const i=s.indices?.[j]??j;
            const v=s.values[i],vx=xs[i];
            if(!Number.isFinite(v)||!Number.isFinite(vx)){if(!settings.bridge||s.intervals)connected=false;continue;}
            if(strip&&(vx<low-stepMs||vx>high+stepMs))continue;
            if(points||s.stroke==='both'){
              const size=Math.max(3,ctx.lineWidth+2);
              paintDot(ctx,s,x(vx),y(v),size);if(points)continue;
            }
            if(!connected){ctx.moveTo(x(vx),y(v));ctx.fillRect(x(vx)-1,y(v)-1,2,2);}
            else{
              if(hold)ctx.lineTo(x(vx),y(previous));
              ctx.lineTo(x(vx),y(v));
            }
            previous=v;
            connected=true;
          }
          paintStroke(ctx,s);
        }
        ctx.restore();
      }
    }
    ctx.textAlign='left';
    for(const [v,note] of settings.annotations??[])if(v>=low&&v<=high&&Number.isFinite(x(v))){
      ctx.fillStyle='#fac487aa';ctx.fillRect(x(v),0,1,h-20);
      ctx.fillStyle='#ffd08a';ctx.fillText(note,Math.min(x(v)+4,Math.max(left,right-ctx.measureText(note).width)),12);
    }
    geom={w,h,x,back,overlay,traces,left,right,low,high};
    show();
  }
  let shownSample;
  function show(clockOnly=false){
    if(!geom)return;
    // The timeline advances at display cadence. Sampled values and their
    // cursor stay unchanged between report instants. Event bars use real time.
    const i=over??cursorIndex(result,stampAt);
    if(clockOnly&&!bars&&i===shownSample)return;
    shownSample=i;
    const {overlay:ctx,w,h,x,traces,left,right}=geom;
    ctx.clearRect(0,0,w,h);
    if(i<0){
      read.textContent=period?'Outside passes · choose a pass below or click its curve':'Outside selected intervals';
      if(drag){ctx.fillStyle='#70e1ed33';ctx.fillRect(drag.start,0,drag.x-drag.start,h-22);}
      return;
    }
    const origin=result.origins?.[i];
    const at=bars?(over==null?stampAt:barTime):times[i];
    const passText=result.selection?.intervalId||origin?'Pass '+((origin?.pass??passIndex(passes,times[i]))+1)+'　':'';
    const states=bars?visible.map(s=>at===result.end?s.values[i]:eventReading(s,at)):null;
    const displayNames=bars?visible.map(s=>names[ys.indexOf(s)]):null;
    const values=bars?displayNames.filter((_,k)=>states[k]===1).join(' + ')||'No active event':
      series.filter(s=>!hidden.has(s)).map(s=>displayNumber(s.values[i],s,i)+' '+s.unit).join('　/　');
    read.textContent=stamp(at)+' UTC　·　'+(origin?'Report '+(origin.k+1)+' · ':'')+passText+values+
      (states?.includes(null)?'　·　No data for '+displayNames.filter((_,k)=>states[k]==null).join(', '):'');
    read.title=read.textContent;
    if(Number.isFinite(xs[i])){
      const px=x(bars?at:xs[i]);
      if(px>=left&&px<=right){
        ctx.fillStyle='#fff5';ctx.fillRect(px,0,1,h-21);
        for(const [k,{s,y,top,bottom}] of traces.entries()){
          const v=bars?(states[k]===1 ? .5 : null):s.values[i];
          if(!Number.isFinite(v)||y(v)<top||y(v)>bottom)continue;
          ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(px,y(v),3,0,Math.PI*2);ctx.fill();
        }
      }
    }
    if(drag){ctx.fillStyle='#70e1ed33';ctx.fillRect(drag.start,0,drag.x-drag.start,h-22);}
  }
  function pick(e){
    const {traces,x,left,right}=geom;
    if(!horizontal){
      let t=geom.back(e.offsetX);
      if(bars&&Number.isFinite(t)){
        // A nine-second penumbra can be much narrower than one screen
        // pixel on a day plot. Snap its visible tick to the event center.
        const lane=traces.find(r=>e.offsetY>=r.top&&e.offsetY<=r.bottom);
        if(lane){
          const intervals=lane.s.intervals,index=nextIntervalIndex(intervals,t);
          for(const row of [intervals[index],intervals[index-1]])if(row){
            const a=x(row.start),b=x(row.end);
            if(b-a<2&&e.offsetX>=a-1&&e.offsetX<=a+2){t=Math.floor((row.start+row.end)/2);break;}
          }
        }
        barTime=t=Math.round(t);
      }
      return Number.isFinite(t)?cursorIndex(result,t):-1;
    }
    let distance=Infinity,best=-1;
    for(const {s,y,top,bottom} of traces)for(let i=0;i<times.length;i++){
      const v=s.values[i];if(!Number.isFinite(v)||!Number.isFinite(xs[i]))continue;
      const dx=x(xs[i]),dy=y(v);
      if(dx<left||dx>right||dy<top||dy>bottom)continue;
      const d=(dx-e.offsetX)**2+(dy-e.offsetY)**2;
      if(d<distance){distance=d;best=i;}
    }
    return best;
  }
  marker.onpointerdown=e=>{
    if(!geom||e.button!==0)return;
    marker.setPointerCapture(e.pointerId);drag={start:e.offsetX,x:e.offsetX};
  };
  marker.onpointermove=e=>{if(!geom)return;if(drag)drag.x=e.offsetX;over=pick(e);show();};
  marker.onpointerup=e=>{
    if(!drag)return;
    const a=drag.start,b=e.offsetX;drag=null;over=null;
    if(Math.abs(a-b)>6){
      const min=Math.max(geom.left,Math.min(a,b)),max=Math.min(geom.right,Math.max(a,b));
      const first=geom.back(min,true),last=geom.back(max,true);
      if(max>min&&last>first)zoomState.bounds=[first,last];
      paint();
    }else{focus=pick(e);if(focus>=0)seek(bars?barTime:times[focus]);}
  };
  marker.onpointerleave=()=>{over=null;show();};
  marker.onpointercancel=()=>{drag=null;over=null;show();};
  marker.ondblclick=()=>reset.click();
  marker.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();over=null;
    focus=e.key==='Home'?0:e.key==='End'?times.length-1:Math.max(0,Math.min(times.length-1,sampleIndex(times,stampAt)+(e.key==='ArrowRight'?1:-1)));
    seek(times[focus]);
  };
  const observer=new ResizeObserver(paint);observer.observe(field);
  let last=-Infinity;
  return {sync(t){
    if(t===stampAt)return;
    stampAt=t;
    if(strip&&!zoomState.bounds&&geom&&(Math.abs(t-last)>(geom.high-geom.low)/Math.max(geom.w,1))){
      last=t;paint();
    }else show(true);
  },get visibleSeries(){return series.filter(s=>!hidden.has(s));},get order(){
    if(!zoomState.bounds&&!strip)return null;
    const [a,b]=zoomState.bounds??[geom?.low,geom?.high];
    return xs.flatMap((v,i)=>Number.isFinite(v)&&v>=a&&v<=b?[i]:[]);
  },dispose(){styles?.dispose();observer.disconnect();painter.dispose();}};
}
function readouts(host,{times,passes,series}){
  const when=el(host,'p'),cards=el(host,'div','','sd-cards');
  const values=series.map(s=>{
    const row=el(cards,'div');el(row,'small',label(s));
    const v=el(row,'strong');v.style.color=s.color;return v;
  });
  let prev;
  return {sync(t){
    const i=cursorIndex({times,passes},t);
    if(i===prev)return;
    prev=i;
    when.textContent=i<0?'Outside selected intervals':'Nearest sample · '+stamp(times[i])+' UTC';
    for(const [k,s] of series.entries())values[k].textContent=displayNumber(s.values[i],s,i);
  }};
}
function polarChart(host,result,angle,ys,settings,seek,hidden,saveChannels,zoomState){
  const {times,passes}=result;
  const box=el(host,'div','','sd-chart');
  const legend=el(box,'div','','sd-legend');
  for(const s of ys){
    const key=el(legend,'span',label(s));key.style.color=s.color;
    if(ys.length>1)seriesToggle(key,s,ys,hidden,()=>{saveChannels();paint();});
  }
  const styles=styleControls(legend,ys,settings,zoomState,paint);
  const read=el(box,'output','','sd-readout'),field=el(box,'div','','sd-field');
  const canvas=el(field,'canvas'),overlay=el(field,'canvas');
  const sky=ys.every(s=>s.unit==='°')&&!settings.limits;
  const factor=angle.unit==='rad'?1:Math.PI/180;
  let min=Infinity,max=-Infinity,t=result.start,points=[],cursor;
  for(const s of ys)for(const v of s.values)if(Number.isFinite(v)){min=Math.min(v,min);max=Math.max(v,max);}
  [min,max]=settings.limits??(sky?[0,90]:min===Infinity?[0,1]:pad(min,max));
  el(box,'div',label(angle)+' clockwise　·　'+(sky?'90° at center, 0° on rim':'Radius '+text(min,4)+' to '+text(max,4)),'sd-axis');
  let shownSample;
  function show(clockOnly=false){
    if(!cursor)return;
    const i=cursorIndex(result,t);
    if(clockOnly&&i===shownSample)return;
    shownSample=i;
    cursor.clearRect(0,0,overlay.width,overlay.height);
    read.textContent=i<0?'Outside selected intervals':stamp(times[i])+' UTC　·　'+[angle,...ys].filter(s=>!hidden.has(s)).map(s=>displayNumber(s.values[i],s,i)+' '+s.unit).join(' / ');
    for(const row of points)if(row[i]){
      cursor.beginPath();cursor.arc(...row[i],4,0,2*Math.PI);cursor.fillStyle='white';cursor.fill();
    }
  }
  function paint(){
    const w=field.clientWidth,h=field.clientHeight,r=Math.min(w,h)/2-18;
    if(r<4)return;
    const [c,o]=[canvas,overlay].map(a=>{
      a.width=w*2;a.height=h*2;const context=a.getContext('2d');context.scale(2,2);return context;
    });cursor=o;
    c.strokeStyle='#86a2bf66';c.fillStyle='#ccdeef';c.textAlign='center';
    for(const k of [1/3,2/3,1]){
      c.beginPath();c.arc(w/2,h/2,r*k,0,Math.PI*2);c.stroke();
    }
    for(let n=0;n<360;n+=45){
      const a=n*Math.PI/180;
      c.fillText(n+'°',w/2+(r+11)*Math.sin(a),h/2-(r+11)*Math.cos(a)+3);
      c.beginPath();c.moveTo(w/2,h/2);c.lineTo(w/2+r*Math.sin(a),h/2-r*Math.cos(a));c.stroke();
    }
    points=ys.filter(s=>!hidden.has(s)).map(s=>{
      const row=[];
      c.lineWidth=s.weight??1.5;
      c.setLineDash(s.stroke==='dash'?[5,4]:[]);
      for(const [j,p] of passes.entries()){
        c.beginPath();c.fillStyle=c.strokeStyle=settings.byPass?colors[j%colors.length]:s.color;
        let connected=false;
        for(let i=p.first;i<p.after;i++){
          const v=s.values[i],bearing=angle.values[i];
          if(!Number.isFinite(v)||!Number.isFinite(bearing)){if(!settings.bridge)connected=false;continue;}
          if(v<min||v>max){connected=false;continue;}
          const distance=r*(sky?max-v:v-min)/(max-min);
          const x=w/2+distance*Math.sin(bearing*factor),y=h/2-distance*Math.cos(bearing*factor);
          row[i]=[x,y];
          if(!connected||s.stroke==='both'||s.stroke==='points')paintDot(c,s,x,y,Math.max(3,c.lineWidth+2));
          if(connected&&s.stroke!=='points')c.lineTo(x,y);else c.moveTo(x,y);
          connected=true;
        }
        paintStroke(c,s);
      }
      return row;
    });show();
  }
  overlay.onclick=e=>{
    let d=Infinity,index;
    for(const row of points)row.forEach(([x,y],i)=>{
      const dist=(x-e.offsetX)**2+(y-e.offsetY)**2;if(dist<d){d=dist;index=i;}
    });
    if(index!=null)seek(times[index]);
  };
  const observer=new ResizeObserver(paint);observer.observe(field);
  return {sync(time){t=time;show(true);},get visibleSeries(){return result.series.filter(s=>!hidden.has(s));},dispose(){styles.dispose();observer.disconnect();}};
}
export function mountPassTable(host,result,seek){
  const {passes,times,series}=result,names=conciseLabels(series);
  const tools=el(host,'div','','sd-pass-tools');
  const detail=action(tools,'All statistics',()=>{
    const on=table.classList.toggle('sd-detailed');
    detail.setAttribute('aria-pressed',String(on));
    detail.textContent=on?'Compact':'All statistics';
  });
  detail.setAttribute('aria-pressed','false');
  el(tools,'span','Select a time or an extremum to move the clock. CSV includes all columns.');
  const controls=el(host,'div'),table=el(host,'table','','sd-pass-table');
  const entries=[],count=passes.length*series.length,pageSize=128;
  let active=-1;
  const sameDay=stamp(passes[0].start).slice(0,10)===stamp(passes.at(-1).end).slice(0,10);
  const timeLabel=t=>stamp(t).slice(sameDay?11:5,19);
  function entry(k,first,stop){
    const i=Math.floor(k/series.length),j=k%series.length,pass=passes[i],s=series[j];
    const row=el(table,'tr');entries.push({row,i});
    if(i===active)row.setAttribute('aria-current','true');
    const v=summarizePass(pass,times,s.values,s.interpolation);
    const span=(pass.end-pass.start)/1000;
    if(!j||k===first){
      const block=Math.min(series.length-j,stop-k);
      row.className='sd-pass-start';
      el(row,'td',String(i+1)).rowSpan=block;
      for(const t of [pass.start,pass.end]){
        const cell=el(row,'td');cell.rowSpan=block;
        action(cell,timeLabel(t),()=>seek(t)).title=stamp(t)+' UTC';
      }
      el(row,'td',String(span)).rowSpan=block;
    }
    const name=el(row,'td',label({...s,name:names[j]}),'sd-pass-channel');
    name.title=label(s);name.style.color=s.color;
    el(row,'td',String(v.count),'sd-pass-extra');
    for(const k of ['Min','Max']){
      const cell=el(row,'td'),t=v['at'+k];
      if(t!=null)action(cell,displayNumber(v[k.toLowerCase()],s),()=>seek(t)).title=stamp(t)+' UTC · '+(result.selection?.peakId===s.id?'refined local extremum':'sampled');
      else cell.textContent=s.missingText??'—';
    }
    el(row,'td',displayNumber(v.mean,s));
    el(row,'td',displayNumber(v.integral,s),'sd-pass-extra').title=(s.unit||'unit')+' · s';
  }
  function draw(first){
    reportPager(controls,'pass statistics',count,pageSize,first,draw);
    entries.length=0;table.replaceChildren();
    const head=el(table,'tr'),stop=Math.min(first+pageSize,count);
    for(const t of ['Pass','Entry UTC','Exit UTC','Span (s)','Channel','Samples','Minimum','Maximum','Mean','Integral'])el(head,'th',t);
    for(let k=first;k<stop;k++)entry(k,first,stop);
  }
  draw(0);
  el(host,'p',result.selection?.extrema?'　Sampled only at refined local extrema of the chosen scalar.':
    '　Statistics use samples in each pass. Integrals skip missing data. For condition durations, use Events.');
  return {get rows(){
    const rows=[['Pass','Entry UTC','Exit UTC','Duration · s','Channel','Samples','Minimum','Maximum','Mean','Integral · unit s','Minimum UTC','Maximum UTC']];
    for(const [i,pass] of passes.entries())for(const s of series){
      const v=summarizePass(pass,times,s.values,s.interpolation);
      rows.push([i+1,stamp(pass.start),stamp(pass.end),(pass.end-pass.start)/1000,label(s),v.count,v.min,v.max,v.mean,v.integral,
        v.atMin==null?'':stamp(v.atMin),v.atMax==null?'':stamp(v.atMax)]);
    }
    return rows;
  },sync(t){
    const index=passIndex(passes,t);
    if(index===active)return;
    for(const {row,i} of entries)if(i===active||i===index)row.setAttribute('aria-current',String(i===index));
    active=index;
  }};
}
const groupHeader=['Group','Start UTC','End UTC','Selected s','Field','True s','False s','Unknown s'];
function groupRow(group,i,j){
  // Event boundaries are integer milliseconds. Don't expose binary subtraction noise in reports or CSV.
  const seconds=n=>Math.round(Math.max(0,n)*1000)/1000;
  const e=group.events[j],base=[i+1,stamp(group.start),stamp(group.end),seconds(group.selected)];
  return e?[...base,e.name,seconds(e.seconds),seconds(e.known-e.seconds),seconds(group.selected-e.known)]:[...base,'','','',''];
}
export function groupRows(result){
  const rows=[[...groupHeader]];
  for(const [i,group] of result.groups.entries())
    for(let j=0;j<Math.max(1,group.events.length);j++)rows.push(groupRow(group,i,j));
  return rows;
}
export function mountGroups(host,result,seek){
  el(host,'p','Groups begin at entry into '+result.groupName+'. The first and last group may cover partial cycles.');
  const controls=el(host,'div'),table=el(host,'table'),entries=[];
  const count=result.groups.reduce((n,g)=>n+Math.max(1,g.events.length),0),size=128;
  let time;
  function sync(t){
    time=t;
    for(const {row,group} of entries){
      const active=t>=group.start&&t<group.end;
      if(row.getAttribute('aria-current')!==String(active))row.setAttribute('aria-current',String(active));
    }
  }
  function draw(first){
    reportPager(controls,'group statistics',count,size,first,draw);
    entries.length=0;table.replaceChildren();
    const head=el(table,'tr');
    for(const name of groupHeader)el(head,'th',name);
    let offset=0;
    for(const [i,group] of result.groups.entries()){
      if(offset>=first+size)break;
      const length=Math.max(1,group.events.length);
      for(let j=Math.max(0,first-offset);j<length&&offset+j<first+size;j++){
        const row=el(table,'tr');entries.push({row,group});
        for(const [k,v] of groupRow(group,i,j).entries()){
          const cell=el(row,'td');
          if(k===1)action(cell,v,()=>seek(group.start));else cell.textContent=v;
        }
      }
      offset+=length;
    }
    sync(time);
  }
  draw(0);
  return {sync};
}
