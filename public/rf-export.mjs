import {studyRun,runExport} from './run-manifest.mjs';

// RF output panes are rebuilt on tab changes. Bind a solver request to
// the persistent results host so all tables, charts and quick exports use
// the same captured inputs, including when the graph changes later.
const sources=new WeakMap();
export function radioRun(project,domain,request,paths=[],extra=[]){
  const deps=paths.flatMap(path=>[path.id,path.owner,path.from,path.to,path.route]);
  return studyRun(project,'rf-'+domain,'@rf:'+domain,request,[...deps,...extra],
    {model:domain,referenceOrbit:'Scenario trajectories',stepSeconds:request.settings?.step??null});
}
export function radioSource(host,run,ctx,view){
  const graph=ctx?.graph;
  sources.set(host,key=>runExport(typeof run==='function'?run(key):run,
    !ctx?'frozen':ctx.graph===graph?'current':'stale',{dataset:key,...view?.(key)}));
}
function metadata(host,key){
  for(let n=host;n;n=n.parentElement)if(sources.has(n))return sources.get(n)(key);
}

// Give every RF result a full-resolution export path. Source functions are
// evaluated only when the user opens the dialog, never in the playback loop.
export function rfExport(host,scope,entries){
  const bar=document.createElement('div');
  bar.className='rf-output';bar.dataset.exportScope=scope;
  const enabled=Object.entries(entries).filter(([,item])=>item);
  const select=document.createElement('select');
  select.name='rfExportSource';select.setAttribute('aria-label',scope+' export data');
  for(const [key,{label}] of enabled)select.add(new Option(label,key));
  if(enabled.length>1)bar.append(select);
  const button=document.createElement('button');
  button.type='button';button.textContent='Export…';
  button.title='Choose format, data, precision and destination';
  const message=document.createElement('small');message.role='alert';message.hidden=true;
  bar.append(button,message);
  for(const event of ['change','input'])select.addEventListener(event,e=>e.stopPropagation());
  button.onclick=async()=>{
    if(button.disabled)return;
    button.disabled=true;message.hidden=true;
    try{
      const item=entries[select.value];
      if(!item)throw Error('Select data to export.');
      const {label,source}=item;
      const input=source(),provenance=metadata(host,select.value);
      const {openExport}=await import('./studio-export.mjs');
      openExport({title:scope+' · '+label,filename:'RF-'+select.value,...input,metadata:{...input.metadata,...provenance}});
    }catch(error){
      message.textContent=error.message;message.hidden=false;
    }finally{button.disabled=false;}
  };
  host.append(bar);
  return {bar,select,button};
}

// Capture an immutable frame, including transparent WebGL and chart canvases.
// A moving scenario must not change the figure while the dialog is open.
export function rfFrame(canvas,title,subtitle=''){
  const frame=document.createElement('canvas');
  if(!canvas.width||!canvas.height||canvas.hidden)return;
  const ratio=Math.max(1,Math.min(2,canvas.width/(canvas.clientWidth||canvas.width)));
  const border=Math.round(14*ratio);
  const height=subtitle?4*border:3*border;
  frame.width=canvas.width+2*border;frame.height=canvas.height+height+border;
  const pen=frame.getContext('2d');
  pen.fillStyle='#081626';pen.fillRect(0,0,frame.width,frame.height);
  pen.fillStyle='#e5f6fc';pen.font='bold '+border+'px monospace';
  pen.fillText(title,border,1.55*border,canvas.width);
  if(subtitle){
    pen.fillStyle='#a9c8dc';pen.font=Math.round(.86*border)+'px monospace';
    pen.fillText(subtitle,border,3*border,canvas.width);
  }
  pen.drawImage(canvas,border,height);
  return frame;
}

// Flat fields are convenient for comparing scenarios in a spreadsheet.
// Preserve explicit property paths for nested calibration and array tables.
export function propertyRows(object){
  const rows=[['property','value','type']];
  function visit(x,path){
    if(x&&typeof x==='object'){
      for(const [key,v] of Object.entries(x))visit(v,path+(Array.isArray(x)?'['+key+']':(path?'.':'')+key));
    }else if(x!==undefined)rows.push([path,x,x===null?'null':typeof x]);
  }
  visit(object,'');
  return rows;
}

// A Studio design variable can be discrete. Each row shows a case without
// interpolating unsupported designs between levels.
export function caseChart(ctx,host,axis,rows,series){
  const {el,select}=ctx;
  const controls=el(host,'div','','rf-case-fields');
  controls.addEventListener('input',e=>e.stopPropagation());
  const metric=select(controls,'Plot quantity','caseQuantity',Object.fromEntries(Object.entries(series).map(([k,s])=>[k,s.label])),Object.keys(series)[0]);
  const range=select(controls,'Plot range','caseRange',{zero:'Include zero',auto:'Fit values'},'zero');
  const wrap=el(host,'div','','rf-case-chart');
  let svg;
  const render=()=>{
    const spec=series[metric.value],values=rows.map(spec.data);
    let low=Infinity,high=-Infinity;
    for(const row of values)for(const v of row){low=Math.min(low,v);high=Math.max(high,v);}
    if(range.value==='zero'){low=Math.min(0,low);high=spec.percent?100:Math.max(high,0);}
    if(low===high){low=Math.min(0,low);high=Math.max(1,high);}
    if(range.value==='auto'){
      const pad=(high-low)*.06;
      low=Math.max(0,low-pad);high=Math.min(spec.percent?100:Infinity,high+pad);
    }
    const left=167,right=685,height=65+rows.length*28,x=n=>left+(n-low)*(right-left)/(high-low);
    const ns='http://www.w3.org/2000/svg';
    svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 800 '+height);svg.setAttribute('width',800);svg.setAttribute('height',height);
    svg.setAttribute('role','img');svg.setAttribute('aria-label',spec.label+' by '+axis);
    svg.setAttribute('font-family','monospace');svg.setAttribute('font-size',13);svg.setAttribute('fill','#adc5da');
    function add(tag,attrs,text){
      const node=document.createElementNS(ns,tag);
      for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
      if(text!=null)node.textContent=text;
      svg.append(node);return node;
    }
    const fmt=v=>Number(v.toPrecision(6)).toString();
    add('rect',{width:800,height,rx:6,fill:'#06121f'});
    add('text',{x:14,y:21,fill:'#c2def6'},axis);
    add('text',{x:785,y:21,fill:'#c2def6','text-anchor':'end'},spec.label+(spec.span?'  /  '+spec.span:''));
    for(let i=0;i<=4;i++){
      const t=low+i*(high-low)/4;
      add('line',{x1:x(t),x2:x(t),y1:48,y2:height-9,stroke:'#243f56'});
      add('text',{x:x(t),y:42,'text-anchor':'middle','font-size':12},fmt(t));
    }
    for(const [i,[v,a,b]] of values.entries()){
      const y=62+28*i;
      add('text',{x:14,y:y+4,fill:i?'#d0e3ef':'#ffca7d'},(i?'':'Base · ')+fmt(rows[i].value));
      add('line',{x1:left,x2:right,y1:y,y2:y,stroke:'#142e42','stroke-width':3});
      if(a!=null)add('line',{x1:x(a),x2:x(b),y1:y,y2:y,stroke:'#6eacd2','stroke-width':6,'stroke-linecap':'round'});
      add('circle',{cx:x(v),cy:y,r:5,fill:i?'#7fe5de':'#f5bd73',stroke:'#082137'});
      add('text',{x:785,y:y+4,'text-anchor':'end',fill:'#e4edf7'},fmt(v)+(spec.percent?'%':''));
    }
    wrap.replaceChildren(svg);
  };
  metric.onchange=range.onchange=render;
  render();return ()=>svg;
}
