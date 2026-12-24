import {figureFields,figureDefaults,figureKinds,figurePalettes,layoutFigure} from './science-figures.mjs';

const titles={contour:'Filled contours',surface:'Projected surface',vector:'Vector field',covariance:'Covariance ellipse',distribution:'Histogram'};
const options=list=>list.map(k=>[k,titles[k]||k[0].toUpperCase()+k.slice(1)]);
const description=f=>(f.name||f.id)+(f.type==='time'?' (UTC)':f.unit&&f.unit!=='1'?' ('+f.unit+')':'');
const date=t=>new Date(t).toISOString().slice(0,19).replace('T',' ')+' UTC';
const size=32*1024*1024;

function download(blob,name){
  const a=document.createElement('a');
  const url=a.href=URL.createObjectURL(blob);
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}
async function png(blob,width,height){
  const canvas=document.createElement('canvas'),image=new Image();
  const url=image.src=URL.createObjectURL(blob);
  try{
    await image.decode();
    canvas.width=width;canvas.height=height;
    canvas.getContext('2d').drawImage(image,0,0,width,height);
    return await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not render this PNG.')),'image/png'));
  }finally{canvas.width=canvas.height=0;URL.revokeObjectURL(url)}
}

export function scienceFigureEditor(ui){
  const {ctx,body,button,field,select,row,safe,sessionCall,notice}=ui;
  const {el}=ctx,model=ctx.project.science;
  body.replaceChildren();
  if(!model?.datasets.length&&!model?.runs.length){
    el(body,'p','Run an analysis or capture a dataset before creating a figure.');return;
  }
  const runs=[...model.runs].reverse();
  const choices=[...runs.map(r=>['run:'+r.id,r.definition.name+' · '+date(r.created)]),
    ...model.datasets.map(d=>['data:'+d.id,d.name+' · saved data'])];
  const current=runs.find(r=>r.analysis===ui.executionId);
  const initial=choices.some(([id])=>id===ui.figureSource?.key)?ui.figureSource.key:current?'run:'+current.id:choices[0][0];
  const menu=row(body);
  const picker=select(menu,'Figure source',choices,initial);
  const target=el(body,'div');
  let serial=0,dispose;
  picker.onchange=safe(change);
  safe(change)();
  return ()=>{serial++;dispose?.()};

  function change(){
    const key=picker.value;
    const run=runs.find(r=>'run:'+r.id===key);
    const dataset=model.datasets.find(d=>'data:'+d.id===key);
    const outputs=run?.outputs??[dataset];
    const style=id=>'figure/'+(run?run.analysis+'/'+id:'dataset/'+dataset.id);
    const saved=id=>model.views?.find(view=>view.id===style(id))?.settings.figure;
    let first=key===ui.figureSource?.key&&outputs.find(o=>o.id===ui.figureSource.output);
    first||=outputs.find(o=>saved(o.id))??outputs[0];
    target.replaceChildren();
    const controls=row(target);
    const output=select(controls,'Plotted output',outputs.map(o=>[o.id,o.id]),first.id);
    const frame=el(target,'div');
    output.onchange=safe(load);
    return load();
    async function load(){
      const seq=++serial;
      dispose?.();dispose=null;
      frame.replaceChildren();
      const id=output.value;
      ui.figureSource={key,output:id};
      const source=run?{runId:run.id,output:id}:{id:dataset.id};
      const revision=ui.revision();
      notice('Reading saved values…');
      const {data}=await sessionCall({mode:'figure',dataOnly:true,includeAxes:true,figure:{},revision,...source});
      if(seq!==serial||revision!==ui.revision())return;
      const prefix=style(id);
      const styles=new Map();
      for(const {id,settings} of model.views??[]){
        if(!settings.figure)continue;
        if(id===prefix)styles.set(1,settings.figure);
        else if(id.startsWith(prefix+'/')){
          const n=Number(id.slice(prefix.length+1));
          if(Number.isSafeInteger(n)&&n>=2)styles.set(n,settings.figure);
        }
      }
      notice('Click a mark to inspect the same row across plots. Drag a surface to rotate it.');
      dispose=dashboard(ui,frame,data,prefix,styles);
    }
  }
}

function dashboard(ui,frame,data,prefix,styles){
  const {ctx,button,field,select,row,safe,section,notice,sessionCall}=ui;
  const {el}=ctx,{fields}=figureFields(data);
  const optionsFor=fields=>fields.map(f=>[f.id,description(f)]);
  const coordinates=fields.filter(f=>['time','number'].includes(f.type??'number'));
  const measures=coordinates.filter(f=>f.type!=='time');
  const base=figureDefaults(data,styles.get(1)??{});
  const common=row(frame);
  const sliceBy=select(common,'Slice dimension',[['','All rows'],...optionsFor(fields)],base.sliceBy??'');
  const slice=field(common,'Slice index',base.slice??0,'number');
  slice.min=0;slice.step=1;
  const choose=field(common,'Selected row',base.selection,'number');
  choose.min=0;choose.max=data.rows.length-1;choose.step=1;
  const nav=row(frame),panels=new Map();
  const info=el(frame,'div','','sci-picked');
  const plots=el(frame,'div','','sci-figures');
  let animation,tick,disposed=false;
  const move=d=>{
    const n=Number(slice.max)+1;
    slice.value=(Number(slice.value)+d+n)%n;
    draw();
  };
  const prev=button(nav,'Previous slice',()=>move(-1));
  const next=button(nav,'Next slice',()=>move(1));
  const play=button(nav,'Play slices',()=>{
    if(tick){stop();return}
    play.textContent='Pause slices';
    tick=setInterval(()=>{if(!document.hidden)move(1)},750);
  });
  function stop(){clearInterval(tick);tick=0;play.textContent='Play slices'}
  function add(n,spec){
    const panel=makePanel(n,spec);
    panels.set(n,panel);
    return panel;
  }
  button(nav,'Clear selection',()=>{choose.value='';draw()});
  button(nav,'Add linked plot',()=>{
    let n=2;
    while(panels.has(n)||styles.has(n))n++;
    const spec=panels.get(1).layout?.spec??base;
    const linked=spec.kind==='contour'?{...spec,kind:'surface'}:spec.kind==='surface'?{...spec,kind:'contour'}:
      spec.kind==='distribution'?{kind:'covariance',x:spec.x}:{kind:'distribution',x:spec.z??spec.u??spec.x};
    add(n,linked);
    draw();
  });
  sliceBy.onchange=()=>{stop();slice.value=0;draw()};
  slice.onchange=choose.onchange=()=>{stop();draw()};
  function shared(){
    return {...(sliceBy.value?{sliceBy:sliceBy.value,slice:slice.valueAsNumber}:data.shape?.length>2?{sliceBy:null}:{}),
      ...(choose.value!==''&&{selection:choose.valueAsNumber})};
  }
  function draw(){
    if(disposed)return;
    if(animation){cancelAnimationFrame(animation);animation=0}
    const selected=choose.value===''?undefined:choose.valueAsNumber;
    slice.disabled=!sliceBy.value;
    for(const panel of panels.values())panel.draw();
    const view=panels.get(1).layout;
    slice.max=Math.max(0,(view?.slices??0)-1);
    prev.disabled=next.disabled=play.disabled=!view?.slices||view.slices<=1;
    if(play.disabled)stop();
    info.replaceChildren();
    if(view?.caption)el(info,'span',view.caption+' · '+(Number(slice.value)+1)+' of '+view.slices);
    if(selected!==undefined&&data.rows[selected]){
      const metrics=el(info,'div','','sci-metrics');
      for(const [j,f] of data.columns.entries()){
        const value=data.rows[selected][j],status=data.quality?.[selected]?.[f.id];
        const s=status==='excluded'||status==='missing'?status:value==null?'missing':f.type==='time'?new Date(value).toISOString():String(value);
        const item=el(metrics,'div');
        el(item,'small',description(f));el(item,'strong',s);
      }
    }
  }
  function redraw(){if(!animation)animation=requestAnimationFrame(draw)}
  function makePanel(n,initial){
    const id=prefix+(n>1?'/'+n:'');
    const host=el(plots,'section','','sci-figure');
    host.setAttribute('aria-label','Plot '+n);
    const header=row(host);
    const kind=select(header,'Plot type',options(figureKinds),initial.kind??base.kind);
    const palette=select(header,'Palette',options(figurePalettes),initial.palette??'viridis');
    const title=field(header,'Plot title',initial.title??data.name??'');
    const controls=el(host,'div');
    const area=el(host,'div','','sci-figure-area');
    const image=el(area,'img');
    image.draggable=false;
    const error=el(area,'p','','error');
    error.setAttribute('role','alert');
    const settings=section(host,'Scale and publication size');
    const sizes=row(settings);
    const inputs={};
    const number=(parent,name,value,min,max,step='any')=>{
      const f=field(parent,name,value,'number');
      if(min!=null)f.min=min;
      if(max!=null)f.max=max;
      f.step=step;return f;
    };
    inputs.width=number(sizes,'Width (px)',initial.width??960,480,null,1);
    inputs.height=number(sizes,'Height (px)',initial.height??600,340,null,1);
    inputs.min=number(sizes,'Color minimum',initial.min);
    inputs.max=number(sizes,'Color maximum',initial.max);
    const actions=row(host);
    let url,config,layout,drag;
    const release=()=>{
      if(url)URL.revokeObjectURL(url);
      url=null;layout=null;
    };
    function switchKind(spec){
      controls.replaceChildren();
      config={};
      const type=kind.value,grid=['contour','surface'].includes(type);
      const merged=figureDefaults(data,{...spec,kind:type,...shared()});
      const axes=row(controls);
      for(const k of ['x',...(type!=='distribution'?['y']:[]),...(grid?['z']:type==='vector'?['u','v']:[])]){
        const choices=k==='x'||k==='y'?coordinates:measures;
        config[k]=select(axes,k.toUpperCase(),[['','Choose…'],...optionsFor(choices)],merged[k]??'');
      }
      if(type==='covariance'||type==='vector'){
        config.color=select(axes,'Color by',[['',type==='vector'?'Magnitude':'Uniform'],...optionsFor(measures)],merged.color??'');
      }
      if(type==='surface'){
        config.azimuth=number(axes,'Azimuth (°)',merged.azimuth??35);
        config.elevation=number(axes,'Elevation (°)',merged.elevation??30,-90,90);
      }
      if(grid||type==='vector'||type==='covariance')config.levels=number(axes,'Levels',merged.levels??10,2,null,1);
      if(type==='distribution')config.bins=number(axes,'Bins (auto)',merged.bins,1,null,1);
      if(type==='covariance')config.sigma=number(axes,'Ellipse σ',merged.sigma??2,0);
      image.classList.toggle('rotatable',type==='surface');
    }
    function read(){
      const result={kind:kind.value,palette:palette.value,...(title.value.trim()&&{title:title.value}),...shared()};
      for(const [key,f] of Object.entries({...inputs,...config})){
        if(f.validity?.badInput)throw Error('Enter a valid '+key+'.');
        if(!f.value){
          if(['x','y','z','u','v'].includes(key))throw Error('Choose '+key.toUpperCase()+' for this plot.');
          continue;
        }
        result[key]=f.type==='number'?f.valueAsNumber:f.value;
      }
      return result;
    }
    kind.onchange=()=>{switchKind({});draw()};
    for(const element of [controls,settings,title,palette])element.onchange=draw;
    switchKind(initial);

    function plot(){
      release();
      error.hidden=true;
      try{
        const current=read();
        layout=layoutFigure(data,current,{maxBytes:size/panels.size});
        const blob=new Blob([layout.svg],{type:'image/svg+xml;charset=utf-8'});
        url=URL.createObjectURL(blob);
        image.src=url;
        image.alt=(current.title||titles[current.kind])+' · '+layout.stats.count+' valid samples';
        image.hidden=false;
      }catch(e){
        error.textContent=e.message;
        error.hidden=false;
        image.hidden=true;
      }
    }
    image.onpointerdown=e=>{
      if(e.button!==0||!layout)return;
      image.setPointerCapture(e.pointerId);
      drag={x:e.clientX,y:e.clientY,az:config.azimuth?.valueAsNumber,el:config.elevation?.valueAsNumber};
    };
    image.onlostpointercapture=image.onpointercancel=()=>{drag=null};
    image.onpointermove=e=>{
      if(!drag||kind.value!=='surface')return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(!drag.moved&&Math.hypot(dx,dy)<4)return;
      drag.moved=true;
      config.azimuth.value=Math.round((drag.az+dx*.65)%360);
      config.elevation.value=Math.round(Math.min(90,Math.max(-90,drag.el-dy*.45)));
      redraw();
    };
    image.onpointerup=e=>{
      const click=drag&&!drag.moved;
      drag=null;
      if(!layout||!click)return;
      const box=image.getBoundingClientRect();
      const x=(e.clientX-box.left)*layout.width/box.width,y=(e.clientY-box.top)*layout.height/box.height;
      let nearest=Infinity,selected;
      for(const hit of layout.points){
        const d=(hit.x-x)**2+(hit.bin==null?(hit.y-y)**2:0);
        if(d<nearest){nearest=d;selected=hit.row}
      }
      if(selected!==undefined){
        stop();choose.value=selected;draw();
        if(kind.value==='distribution')notice('Selected the first source row in this bin.');
      }
    };
    function current(){
      if(!layout)throw Error('Correct the plot settings first.');
      return layout;
    }
    const save=button(actions,'Save style',async()=>{
      const figure=current().spec;
      await sessionCall({mode:'style',id,figure,commit:true},'of_custom',true);
      styles.set(n,figure);
      forget.hidden=false;
      notice('Saved this plot with the project. No analysis was rerun.');
    });
    save.title='Keep the current plot, slice and selected row for this output.';
    const forget=button(actions,'Forget saved style',async()=>{
      await sessionCall({mode:'style',id,figure:null,commit:true},'of_custom',true);
      styles.delete(n);forget.hidden=true;
      notice('Removed the saved style. This preview is still open.');
    });
    forget.hidden=!styles.has(n);
    let saving=false;
    for(const format of ['svg','png'])button(actions,'Save '+format.toUpperCase(),async()=>{
      if(saving)return;
      const {svg,width,height}=current();
      const blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'});
      const file='figure-'+n+'-'+kind.value+'.'+format;
      if(format==='svg')return download(blob,file);
      saving=true;
      try{
        const rendered=await png(blob,width,height);
        if(!disposed&&host.isConnected)download(rendered,file);
      }finally{saving=false}
    });
    if(n>1)button(actions,'Close plot',()=>{
      release();host.remove();panels.delete(n);draw();
      if(styles.has(n))notice('The saved style will return next time. Choose Forget saved style to remove it.');
    });
    return {get layout(){return layout},release,draw:plot};
  }
  add(1,base);
  for(const [n,spec] of [...styles].sort((a,b)=>a[0]-b[0])){
    if(n===1)continue;
    // Shared project files can contain many saved views. Defer additional
    // panels once their minimum estimated working set exceeds our budget.
    if((panels.size+1)*(2048+data.rows.length*288)>size){
      const open=button(nav,'Open plot '+n,()=>{open.remove();add(n,spec);draw()});
      continue;
    }
    add(n,spec);
  }
  draw();
  return ()=>{
    disposed=true;stop();cancelAnimationFrame(animation);
    for(const panel of panels.values())panel.release();
    panels.clear();
  };
}
