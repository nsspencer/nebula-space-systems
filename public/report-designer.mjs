import {createAutomationSession} from './automation-session.mjs';
import {compatibleUnits} from './studio-units.mjs';
import {displaySeries,mountAnalysisChart,pageLanes} from './studio-chart.mjs';
import {download} from './studio-plot.mjs';
import {getCompute} from './compute-settings.mjs';
import {withChart} from './plot-schema.mjs';
import {traceEditor} from './trace-editor.mjs';

import {captureStudio,inputTable,portableInput} from './report-input.mjs';
const designers=new WeakMap();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Keep the clock axis visible and the channels legible as the same report
// moves between a large floating window, a dock and a phone viewport.
function designerChart(host,report,settings,seek,onStyle){
  const horizontal=report.series.find(s=>s.id===settings.x);
  const channels=report.series.filter(s=>s!==horizontal);
  const sharedAxis=settings.overlay&&new Set(channels.map(s=>s.unit)).size===1&&
    !['bars','live'].includes(settings.display);
  const together=sharedAxis||settings.display==='polar'&&horizontal||settings.display==='live';
  const state={onStyle};
  let current,size,last=report.start;
  function fit(){
    if(!host.isConnected||!host.clientHeight)return;
    const height=host.clientHeight;
    const all=together||channels.length*62+92<=height;
    const capacity=all?channels.length:Math.max(1,Math.floor((height-140)/62));
    if(current&&capacity===size)return;
    size=capacity;
    current?.dispose?.();host.replaceChildren();
    if(state.firstLane)state.firstLane=Math.floor(state.firstLane/size)*size;
    current=size>=channels.length?mountAnalysisChart(host,report,settings,seek,state):
      pageLanes(host,report,horizontal,(pane,data,hidden)=>
        mountAnalysisChart(pane,data,settings,seek,state,hidden),size,state);
    current.sync?.(last);
  }
  const observer=new ResizeObserver(fit);
  fit();observer.observe(host);
  return {
    sync(t){last=t;current?.sync?.(t)},
    dispose(){observer.disconnect();current?.dispose?.()}
  };
}
const pretty=data=>JSON.stringify(data,null,2);
const templateStore='orbital-field/report-designs/v1';
const options=(ids,labels=ids)=>Object.fromEntries(ids.map((id,i)=>[id,labels[i]]));
const short=(c)=>c.name+(c.unit&&c.unit!=='1'&&c.type!=='time'?' · '+c.unit:'');
const numeric=n=>n?.op&&['scalar','vector','condition','interval'].includes(n.type);
function columnsFor(graph,source,index,captures){
  const prefix=index?source.id+'.':'';
  if(source.capture)return (captures.get(source.capture)?.table.columns??[]).map(c=>({...c,id:prefix+c.id,name:c.name??c.id}));
  const item=graph.items.get(source.request?.id);
  if(!item)return [];
  if(item.type==='grid')return ['latitude','longitude','heightKm',item.id].map(id=>({id:prefix+id,name:id}));
  const result=[{id:prefix+'time',name:'UTC',type:'time'}];
  if(item.selection)result.push(...['selection','pass','passStart','passEnd'].map(id=>({id:prefix+id,name:id})));
  for(const key of item.channels??[item.id]){
    const node=graph.items.get(key);
    for(const suffix of node.type==='vector'?['.x','.y','.z']:[''])
      result.push({id:prefix+node.id+suffix,name:node.name+suffix,unit:graph.unit(key)});
  }
  return result;
}

export async function designStudioTable(ctx,source,options){
  const table=await captureStudio(source,options);
  openReportDesigner(ctx,table);
}
export function openReportDesigner(ctx,initial){
  const prior=designers.get(ctx);
  if(initial&&prior?.shell.isConnected&&prior.project===ctx.project.id){
    prior.add(initial);
    return;
  }
  const captures=new Map();
  const sourceLabel=s=>s.capture?(captures.get(s.capture)?.table.name??'Missing attachment')+' · frozen':
    graph().items.get(s.request?.id)?.name??s.request?.id??'Unbound source';
  const {el,btn,select,input}=ctx;
  const w=ctx.windowFor('designer','Report Designer','wide'),body=w.body;
  body.classList.add('rd');
  const message=(text,bad=false)=>{w.notice.textContent=text;w.notice.classList.toggle('error',bad)};
  const safe=fn=>async(...args)=>{try{await fn(...args)}catch(e){message(e.message,true)}};
  const action=(host,label,fn,cls)=>btn(host,label,safe(fn),cls);
  const line=(host,cls='')=>el(host,'div','','rd-line '+cls);
  const set=(host,label,key,value,kind='text',opts={})=>input(host,label,key,value,kind,{required:false,...opts});
  const choose=(host,label,key,opts,value)=>select(host,label,key,opts,value??Object.keys(opts)[0]);
  const graph=()=>ctx.graph;
  const available=()=>[...graph().items.values()].filter(n=>n.type==='report'||n.type==='grid'||numeric(n))
    .sort((a,b)=>Number(b.type==='report')-Number(a.type==='report'));
  const first=available().find(n=>n.id===ctx.selected)??available()[0];
  let definition={sources:first?[{id:'main',request:{id:first.id}}]:[],spec:{version:1},view:{name:first?.name??'My report'}};
  let session,active,chart,frozen,runView,stop,seq=0,presentation=0,dirty=false,mode='Table',cursor=ctx.project.time;
  let saved={};
  const styleInputs=new Map();
  try{saved=JSON.parse(localStorage.getItem(templateStore)??'{}')}catch{}
  const main=el(body,'div','','rd-main'),result=el(body,'div','','rd-results');
  const streamTools=line(main,'rd-download');streamTools.hidden=true;
  function dispose(){seq++;stream=null;streamState();chart?.dispose();chart=null;session?.close();session=null;active=null}
  w.dispose=()=>{dispose();designers.delete(ctx);captures.clear()};
  function attach(input){
    const token='capture-'+Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');
    captures.set(token,input);
    return token;
  }
  function add(input,replacing=false){
    body.classList.remove('rd-focus');
    const token=attach(input);
    if(replacing){
      definition={sources:[{id:'main',capture:token}],spec:{version:1},view:{name:input.table.name??'Study result'}};
    }else{
      let n=2;
      while(definition.sources.some(s=>s.id==='s'+n))n++;
      definition.sources.push({id:'s'+n,capture:token});
      if(definition.sources.length>1)definition.spec.align??={mode:'exact',join:'left'};
    }
    edited();render();
    main.querySelector('.rd-source').open=true;
    message(input.total.toLocaleString()+' rows attached · frozen source. Check the clock before combining tables.');
  }
  designers.set(ctx,{shell:w.shell,project:ctx.project.id,add:input=>{
    add(input);w.tab?.click();w.shell.focus();
  }});
  w.sync=t=>{cursor=t;chart?.sync?.(t)};
  function edited(){
    dirty=true;
    message(active?'Settings changed · Run again to replace the frozen result.':'Run to calculate this design.');
    if(active)result.classList.add('rd-old');
  }
  const save=()=>{
    const name=definition.view.name.trim();
    if(!name)throw Error('Name this template first.');
    const template=structuredClone(definition);
    for(const s of template.sources)if(s.capture){
      const entry=captures.get(s.capture);
      if(!entry)throw Error('Rebind the missing dataset first.');
      s.revision=entry.table.revision;s.label=entry.table.name;
      s.capture='revision:'+entry.table.revision;
    }
    saved={...saved,[name]:template};
    localStorage.setItem(templateStore,JSON.stringify(saved));
    render();message('Saved locally · '+name);
  };
  function load(doc){
    if(doc.name==='of_design')doc=doc.arguments;
    if(!doc?.sources?.length||doc.spec?.version!==1||doc.sources.some(x=>!x.id||[x.request?.id,x.dataset,x.capture].filter(Boolean).length!==1))
      throw Error('Choose a version 1 Report Designer command. For session job IDs transfer the result through the workflow window.');
    const next=structuredClone({...doc,view:doc.view??{}});
    next.view.name??=next.view.chart?.title??'My report';
    // An untouched legacy form serializes an empty style per numeric field.
    // Ignore those defaults when a chart is pasted. Keep real conflicts visible.
    if(next.view.chart&&next.view.columns&&Object.values(next.view.columns).every(c=>c&&Object.keys(c).length===0))
      delete next.view.columns;
    for(const s of next.sources){
      if(s.dataset){
        if(s.dataset.version!==1)throw Error('Expected a version 1 dataset.');
        s.capture=attach(inputTable(s.dataset));delete s.dataset;
      }else if(s.capture&&s.revision){
        s.capture=[...captures].find(([,input])=>input.table.revision===s.revision)?.[0]??'revision:'+s.revision;
        delete s.revision;delete s.label;
      }else if(s.capture&&!captures.has(s.capture)){
        throw Error('This script refers to a private attachment. Load the script exported with its data or reopen that source.');
      }
    }
    definition=next;
    if(next.view.chart)mode='Graph';
    body.classList.remove('rd-focus');
    render();edited();
  }
  function render(){
    styleInputs.clear();
    main.replaceChildren();
    const {sources,spec,view}=definition;
    const tools=line(main,'rd-tools');
    const template=choose(tools,'Saved designs','template',{'':'Open a template…',...options(Object.keys(saved))},'');
    template.onchange=()=>{if(template.value)load(saved[template.value])};
    const name=set(tools,'Design name','name',view.name??'My report');
    name.oninput=()=>view.name=name.value;
    action(tools,'Save template',save);
    const attached=sources.some(s=>s.capture);
    action(tools,attached?'Export script with private data':'Export script',async()=>{
      const doc=structuredClone(definition);
      for(const s of doc.sources)if(s.capture){
        const captured=captures.get(s.capture);
        if(!captured)throw Error('Choose the missing dataset before exporting.');
        s.dataset=await portableInput(captured);delete s.capture;
      }
      download(pretty({name:'of_design',arguments:doc}),attached?'report-design-private.json':'report-design.json','application/json');
    }).title=attached?'Includes all original data, coordinates and run settings. Local templates save only bindings.':'Reusable command for of_design';
    const file=el(tools,'input');file.type='file';file.accept='.json';file.hidden=true;
    action(tools,'Load design',()=>file.click());
    file.onchange=safe(async()=>{const item=file.files[0];file.value='';if(item)load(JSON.parse(await item.text()))});
    main.append(streamTools);
    const details=el(main,'details','','rd-source');
    details.open=!active;
    el(details,'summary','Sources · '+(sources.map(sourceLabel).join(' + ')||'Add a report or calculation'));
    const items=available();
    if(!items.length&&!captures.size){
      el(details,'p','Create a Workbench quantity, report or spatial grid to begin.');
      action(details,'Open Workbench',()=>ctx.manager('workbench'));
    }
    const aliases=new Set(sources.map(s=>s.id));
    for(const [i,s] of sources.entries()){
      const row=line(details);
      const choices=Object.fromEntries(items.map(n=>[n.id,n.name+' · '+n.id]));
      const selected=s.capture?'@'+s.capture:s.request.id;
      for(const [key,data] of captures)choices['@'+key]=(data.table.name??key)+' · frozen · '+data.total.toLocaleString()+' rows';
      if(!Object.hasOwn(choices,selected))choices[selected]='Missing · '+selected;
      const picker=select(row,i?'Compare with':'Primary source','source'+i,choices,selected,true);
      picker.onchange=()=>{
        const key=picker.value.slice(1);
        sources[i]=picker.value.startsWith('@')&&captures.has(key)?{id:s.id,capture:key}:{id:s.id,request:{id:picker.value}};
        render();edited();
      };
      const alias=set(row,'Alias','alias'+i,s.id);
      alias.onchange=safe(()=>{
        if(!alias.value.trim()||alias.value!==s.id&&aliases.has(alias.value)){alias.value=s.id;throw Error('Each alias must be unique.')}
        s.id=alias.value;render();edited();
      });
      if(s.request){
        const step=set(row,'Step (s)','step'+i,s.request.stepSeconds??'','number',{min:0.1,placeholder:'Source default'});
        step.onchange=()=>{if(step.value)s.request.stepSeconds=step.valueAsNumber;else delete s.request.stepSeconds;edited()};
      }else{
        const table=captures.get(s.capture)?.table;
        el(row,'small',table?(table.run?.historical?'Historical · ':'Frozen · ')+(table.time?'UTC on '+table.time:'No alignment clock')+' · '+String(table.revision).slice(0,12):'Rebind this source before running.');
      }
      if(i)action(row,'Remove',()=>{sources.splice(i,1);if(sources.length<2)delete spec.align;edited();render()});
    }
    const add=line(details);
    if(items.length||captures.size)action(add,sources.length?'+ Compare source':'+ Add source',()=>{
      let i=sources.length+1;while(aliases.has('s'+i))i++;
      const item=items.find(n=>!sources.some(s=>s.request?.id===n.id))??items[0];
      sources.push(item?{id:'s'+i,request:{id:item.id}}:{id:'s'+i,capture:captures.keys().next().value});
      if(sources.length>1)spec.align??={mode:'exact',join:'left'};
      edited();render();
    });
    if(sources.length>1){
      const align=spec.align??={mode:'exact',join:'left'};
      const method=choose(add,'Time alignment','align',{exact:'Exact UTC',previous:'Previous',nearest:'Nearest',linear:'Linear'},align.mode);
      method.onchange=()=>{align.mode=method.value;if(align.mode==='exact')delete align.maxGapMs;else align.maxGapMs??=60000;edited();render()};
      if(align.mode!=='exact'){
        const gap=set(add,'Max gap (s)','maxGap',(align.maxGapMs??0)/1000,'number',{min:0});
        gap.onchange=()=>{align.maxGapMs=gap.valueAsNumber*1000;edited()};
      }
      const join=choose(add,'Include','join',{left:'All primary times',inner:'Matched times'},align.join);
      join.onchange=()=>{align.join=join.value;edited()};
    }
    const raw=sources.flatMap((s,i)=>columnsFor(graph(),s,i,captures));
    const fields=[...raw,...(spec.derive??[]).map(d=>({...d,name:d.id}))];
    const fieldOpts=Object.fromEntries(fields.map(c=>[c.id,short(c)+'  ('+c.id+')']));
    const records=(key,caption,draw)=>{
      const box=el(main,'details','','rd-step'),list=spec[key]??[];
      el(box,'summary',caption+(list.length?' · '+list.length:''));
      box.open=list.length>0;
      const buttons=line(box);
      action(buttons,'+ Add',()=>{
        const col=fields.find(v=>!v.type||v.type==='number'||v.type==='scalar')??(key==='filters'?fields[0]:null);
        if(!col)throw Error('Add a numeric source first.');
        let i=1;while([...fields,...(spec.aggregates??[])].some(d=>d.id===key+i))i++;
        const start={derive:{id:key+i,formula:'x',refs:{x:col.id},unit:col.unit||'1'},
          filters:{column:col.id,op:'ge',value:0},aggregates:{id:key+i,op:'mean',column:col.id}};
        (spec[key]??=[]).push(start[key]);delete spec.select;edited();render();
      });
      list.forEach((entry,i)=>{
        const row=line(box);
        draw(entry,row,i);
        action(row,'Remove',()=>{
          list.splice(i,1);if(!list.length){delete spec[key];if(key==='aggregates')delete spec.groupBy}
          delete spec.select;edited();render();
        });
      });
      return box;
    };
    const wire=(node,object,key,read=n=>n.value,refresh=false)=>{
      node.onchange=()=>{const value=read(node);if(value==='')delete object[key];else object[key]=value;edited();if(refresh)render()};
      return node;
    };
    const derive=records('derive','Calculate columns',(d,row,i)=>{
      wire(set(row,'Column ID','column'+i,d.id),d,'id',undefined,true);
      wire(set(row,'Formula','formula'+i,d.formula),d,'formula');
      wire(set(row,'Unit','unit'+i,d.unit??'1'),d,'unit');
      const allowed=Object.fromEntries(fields.slice(0,raw.length+i).map(c=>[c.id,fieldOpts[c.id]]));
      for(const k of new Set(['x','y',...Object.keys(d.refs??{})]))
        wire(choose(row,k,k+i,{'':'Unused',...allowed},d.refs?.[k]??''),d.refs??={},k);
    });
    el(derive,'small','Choose inputs for x and y. Use t for seconds from the primary epoch. Formulas check units before evaluation.');
    records('filters','Filter rows',(f,row,i)=>{
      wire(choose(row,'Field','filter'+i,fieldOpts,f.column),f,'column');
      wire(choose(row,'Keep when','test'+i,{gt:'>',ge:'≥',eq:'=',ne:'≠',le:'≤',lt:'<',present:'Present',missing:'Missing',excluded:'Excluded'},f.op),f,'op',undefined,true);
      if(!['present','excluded','missing'].includes(f.op)){
        const value=set(row,'Value','value'+i,f.value??0);
        wire(value,f,'value',n=>n.value.trim()&&Number.isFinite(+n.value)?+n.value:n.value);
        wire(set(row,'Unit','filterUnit'+i,f.unit??'','text',{placeholder:'Source'}),f,'unit');
      }else{delete f.value;delete f.unit}
    });
    const aggregates=records('aggregates','Group and summarize',(a,row,i)=>{
      wire(set(row,'Column ID','stat'+i,a.id),a,'id',undefined,true);
      wire(choose(row,'Statistic','op'+i,options(['mean','sum','min','max','count','stddev','rms','first','last','missing','excluded','valid']),a.op),a,'op');
      wire(choose(row,'Field','metric'+i,fieldOpts,a.column),a,'column');
      wire(choose(row,'Gaps','policy'+i,{skip:'Skip',propagate:'Preserve'},a.missing),a,'missing');
    });
    if(spec.aggregates?.length){
      const by=choose(line(aggregates),'Group by','group',{'':'All rows',...fieldOpts},spec.groupBy?.[0]??'');
      by.onchange=()=>{spec.groupBy=by.value?[by.value]:[];delete spec.select;edited();render()};
    }
    const output=spec.aggregates?.length?[...(spec.groupBy??[]).map(id=>({id,name:id})),...spec.aggregates.map(x=>({id:x.id,name:x.id,unit:fields.find(c=>c.id===x.column)?.unit}))]:fields;
    if(view.chart){
      const custom=line(main);
      el(custom,'small','Custom '+(view.chart.type==='boxplot'?'box and whisker':view.chart.type)+' chart · Graph and Plot SVG use every result row. Use Trace style to adjust appearance or edit the script to change data.');
      action(custom,'Clear custom chart',()=>{delete view.chart;render();edited()}).title='Restore standard graph settings. Run the design again to update the graph.';
    }
    const display=el(main,'details','','rd-step');
    el(display,'summary','Columns, units and graph style');
    const style=line(display);
    if(view.map)action(style,'Clear map style',()=>{delete view.map;render();edited()});
    const names=Object.fromEntries(output.map(c=>[c.id,c.id]));
    const order=choose(style,'Order by','order',{'':'Source order',...names},spec.sort?.[0]?.column??'');
    const dir=choose(style,'Direction','direction',{asc:'Ascending',desc:'Descending'},spec.sort?.[0]?.direction);
    order.onchange=dir.onchange=()=>{spec.sort=order.value?[{column:order.value,direction:dir.value}]:[];edited()};
    const isNumeric=c=>!c.type||['scalar','number'].includes(c.type);
    if(!view.chart){
      wire(choose(style,'Layout','layout',{lanes:'Separate axes',overlay:'Overlay matching units'},view.overlay?'overlay':'lanes'),view,'overlay',n=>n.value==='overlay');
      const axisOptions=Object.fromEntries(output.filter(isNumeric).map(c=>[c.id,c.name??c.id]));
      wire(choose(style,'Horizontal axis','xAxis',{'':'UTC or row number',...axisOptions},view.x??''),view,'x');
      el(display,'small','Each separate axis can have its own range. Leave both bounds blank for automatic scaling. Overlay uses a shared range for matching units.');
      axisBounds(line(display),'range',view,'limits');
    }
    function axisBounds(row,key,target,property){
      const box=(title,n)=>set(row,title,key+n,target[property]?.[n]??'','number',{placeholder:'Auto',step:'any'});
      const low=box('Minimum',0),high=box('Maximum',1);
      low.onchange=high.onchange=()=>{
        if(!low.value&&!high.value)delete target[property];
        else target[property]=[low.valueAsNumber,high.valueAsNumber];
        edited();
      };
    }
    const picks=spec.select?structuredClone(spec.select):output.map(c=>({column:c.id}));
    const updatePicks=()=>{spec.select=picks.slice();edited()};
    let traceNumber=0;
    output.forEach((c,i)=>{
      const row=line(display,'rd-col');
      const pick=picks.find(p=>p.column===c.id)??{column:c.id};
      const check=set(row,c.id,'select'+i,'','checkbox',{checked:picks.includes(pick)});
      check.onchange=()=>{if(check.checked)picks.push(pick);else picks.splice(picks.indexOf(pick),1);updatePicks()};
      const label=set(row,'Label','label'+i,pick.name??c.name??c.id);
      label.onchange=()=>{pick.name=label.value;updatePicks()};
      if(c.unit&&c.type!=='time'){
        const units=[...new Set([c.unit,...compatibleUnits(c.unit)])].filter(Boolean);
        const unit=choose(row,'Display unit','unitPick'+i,options(units),pick.unit??c.unit);
        unit.onchange=()=>{pick.unit=unit.value;updatePicks()};
      }
      if(view.chart||!isNumeric(c))return;
      const key=pick.id??c.id;
      view.columns??={};
      if(!Object.hasOwn(view.columns,key))view.columns={...view.columns,[key]:{}};
      const config=view.columns[key];
      const palette=['#70e1ed','#ffc889','#c9a6ff','#91e9bf','#f6a5bb','#a9caff'];
      const inputs={color:wire(set(row,'Line','color'+i,config.color??palette[traceNumber%palette.length],'color'),config,'color')};
      styleInputs.set(key,inputs);
      traceNumber++;
      const details=el(display,'details','','rd-axis');
      el(details,'summary','Line and axis · '+(pick.name??c.name??c.id));
      const custom=line(details);
      inputs.stroke=wire(choose(custom,'Stroke','stroke'+i,{auto:'Automatic',line:'Line',points:'Points',both:'Line and points',step:'Step',dash:'Dashed'},config.stroke??'auto'),config,'stroke');
      inputs.weight=wire(set(custom,'Weight','weight'+i,config.weight??1.5,'number',{min:.5,max:6,step:'any'}),config,'weight',n=>n.valueAsNumber);
      inputs.outlineWidth=wire(set(custom,'Outline (px)','outlineWidth'+i,config.outlineWidth??0,'number',{min:0,max:12,step:'any'}),config,'outlineWidth',n=>n.valueAsNumber);
      inputs.outlineColor=wire(set(custom,'Outline color','outlineColor'+i,config.outlineColor??'#071323','color'),config,'outlineColor');
      axisBounds(custom,'scale'+i+'_',config,'scale');
    });
    const advanced=el(main,'details','','rd-step');
    el(advanced,'summary','Edit or paste a script');
    const script=el(advanced,'textarea');script.spellcheck=false;script.setAttribute('aria-label','Report command');
    advanced.ontoggle=()=>{if(advanced.open){delete script.dataset.editing;script.value=pretty({name:'of_design',arguments:definition})}};
    script.oninput=()=>script.dataset.editing='true';
    action(advanced,'Apply script',()=>load(JSON.parse(script.value)));
    const actions=line(main,'rd-action');
    action(actions,'Run design',run,'accept').disabled=!sources.length;
    stop=action(actions,'Stop',()=>{dispose();stop.disabled=true;message('Stopped. No saved projects changed.')});
    stop.disabled=!session||!!active;
    el(actions,'small','Browser worker · frozen results');
  }
  async function call(name,args,id=seq){
    const reply=await session.call(name,args);
    if(id!==seq)throw new DOMException('Request cancelled','AbortError');
    if(!reply.ok)throw Error(reply.error.message);
    return reply.data;
  }
  async function run(){
    const checkBounds=range=>!range||range.length===2&&range.every(Number.isFinite)&&range[1]>range[0];
    if(!checkBounds(definition.view.limits)||Object.values(definition.view.columns??{}).some(c=>!checkBounds(c.scale)))
      throw Error('Use increasing limits on each axis, or clear both bounds.');
    dispose();const id=seq;
    body.classList.remove('rd-focus');
    result.replaceChildren();result.classList.remove('rd-old');
    frozen=structuredClone(definition);runView=definition.view;dirty=false;stop.disabled=false;
    session=createAutomationSession({initial:ctx.snapshot(),grants:['read','run','export'],captures});
    try{
      let job=await call('of_design',frozen,id);
      while(job.state==='running'){
        message('Calculating in this browser · '+Math.floor(job.progress*100)+'%');
        await pause(80);
        if(id!==seq)return;
        job=await call('of_job',{job:job.id},id);
      }
      if(job.state!=='complete')throw Error(job.error?.message??'Calculation stopped.');
      active=job;
      if(!dirty)for(const d of main.querySelectorAll('details'))d.open=false;
      await show(0);
    }catch(e){if(id===seq)message(e.message,true)}finally{if(id===seq)stop.disabled=true}
  }
  let stream;
  function streamState(){
    if(!streamTools)return;
    streamTools.replaceChildren();streamTools.hidden=!stream;
    if(!stream)return;
    const {job,format}=stream;
    const isPaused=job.state==='paused';
    el(streamTools,'small',format.toUpperCase()+' · '+job.completed.toLocaleString()+' / '+job.total.toLocaleString()+
      ' rows'+(isPaused?' · paused':''));
    if(isPaused)action(streamTools,'Resume export',()=>exportAll(format,job.id));
    else if(format!=='svg')action(streamTools,'Pause export',()=>call('of_job',{job:job.id,action:'pause'}));
    action(streamTools,'Cancel export',async()=>{
      const task=stream;
      await call('of_job',{job:job.id,action:'cancel'});
      if(task===stream){stream=null;streamState();message('Export cancelled. The result is unchanged.')}
    });
  }
  async function exportAll(format,resume){
    if(stream&&!resume)throw Error('Finish or cancel the current export first.');
    const id=seq,owner=session;
    const figure=frozen.view.chart?{chart:withChart(frozen.view,null,true).chart}:{columns:frozen.view.columns??{}};
    let job=await call('of_stream',resume?{mode:'resume',job:resume}:{mode:'start',job:active.id,format,
      ...(format==='svg'&&{figure})},id);
    const task=stream={job,format};
    if(resume)await call('of_job',{job:resume,action:'forget'},id);
    try{
      streamState();
      while(job.state==='running'){
        await pause(90);
        if(id!==seq||stream!==task)return;
        job=await call('of_job',{job:job.id},id);
        if(task!==stream)return;
        task.job=job;
        if(job.state==='running')streamTools.querySelector('small').textContent=format.toUpperCase()+' · '+
          job.completed.toLocaleString()+' / '+job.total.toLocaleString()+' rows';
      }
      if(job.state==='paused'){streamState();return}
      if(job.state!=='complete')throw Error(job.error?.message??'Stopped exporting.');
      streamTools.replaceChildren();el(streamTools,'small','Verifying the saved bytes…');
      const file=await call('of_stream',{mode:'file',job:job.id},id);
      try{
        const blob=await owner.download(file);
        if(id!==seq||task!==stream)return;
        const csv=format==='csv',svg=format==='svg';
        download(blob,svg?'report.svg':csv?'report.csv':'report-pages.ndjson',svg?'image/svg+xml':csv?'text/csv':'application/x-ndjson');
        message('Exported '+file.total.toLocaleString()+(file.total===1?' row':' rows')+' · '+file.pages+(file.pages===1?' page':' pages')+' · SHA-256 '+file.sha256.slice(0,12));
      }finally{await owner.call('of_transfer',{action:'drop',transfer:file.transfer})}
    }finally{
      if(job.state!=='paused'){
        await owner.call('of_job',{job:job.id,action:'forget'});
        if(stream===task){stream=null;streamState()}
      }
    }
  }
  let count=250;
  async function show(offset,selectedRow){
    const id=seq,ticket=++presentation,current=()=>id===seq&&ticket===presentation;
    const custom=mode==='Graph'&&frozen.view.chart;
    const page=await call('of_results',{job:active.id,offset,count:custom?1:count},id);
    if(!current())return;
    const {rows,summary,quality,next,total}=page,{columns,time}=summary.table;
    chart?.dispose();chart=null;
    result.replaceChildren();
    body.classList.remove('rd-focus');
    const tools=line(result,'rd-page');
    for(const tab of ['Table','Graph','Map']){
      const button=action(tools,tab,()=>{mode=tab;return show(offset)});
      button.setAttribute('aria-pressed',String(tab===mode));
    }
    if(custom)el(tools,'span','All '+total.toLocaleString()+' rows');
    else{
      action(tools,'Previous',()=>show(Math.max(0,offset-count))).disabled=mode==='Map'||offset===0;
      el(tools,'span',mode==='Map'?'All '+total.toLocaleString()+' rows':total?(offset+1)+'–'+(offset+rows.length)+' / '+total:'0 rows');
      action(tools,'Next',()=>show(next)).disabled=mode==='Map'||next==null;
      const size=set(tools,'Page size','page',count,'number',{min:1});
      size.disabled=mode==='Map';
      size.onchange=safe(()=>{
        if(!Number.isSafeInteger(+size.value)||+size.value<1)throw Error('Use a positive whole number.');
        count=+size.value;return show(0);
      });
      action(tools,'Format page…',async()=>{
        const {openExport}=await import('./studio-export.mjs');
        if(!current())return;
        openExport({title:(frozen.view.name??'Report')+' · rows '+(total?offset+1:0)+'–'+(offset+rows.length),
          rows:[columns.map(c=>c.name??c.id),...rows.map(row=>columns.map(c=>c.type==='time'&&row[c.id]!=null?new Date(row[c.id]).toISOString():row[c.id]))],
          units:columns.map(c=>c.type==='number'&&c.unit!=='1'?c.unit:undefined),
          frames:columns.map(c=>c.frame),
          qualityAt:quality?(i,c)=>Array.isArray(quality[i])?quality[i][c]:quality[i]?.[columns[c].id]:undefined,
          metadata:{revision:summary.revision,run:summary.table.run,offset,total,quality}});
      }).title='Change units, precision, column order and file format for this page';
    }
    action(tools,'CSV',()=>exportAll('csv')).title='Export all raw rows';
    action(tools,'JSONL',()=>exportAll('jsonl')).title='All pages with settings, metadata and quality flags';
    if(columns.some(c=>c.type==='number')&&total)
      action(tools,'Plot SVG',()=>exportAll('svg')).title='Download a vector plot of every matching row in the frozen design';
    action(tools,'Inputs',async()=>{
      const file=await call('of_export',{kind:'project',job:active.id,private:true});
      download(file.text,'report-inputs-private.json','application/json');
    }).title='Download the original scenario including private inputs';
    const area=el(result,'div','','rd-data');
    const caption=el(result,'small','Revision '+summary.revision+' · frozen at '+new Date(active.created).toISOString()+' · UTC');
    const seek=t=>{if(time&&Number.isFinite(t)&&t>=ctx.project.start&&t<=ctx.project.end)ctx.seek(t)};
    function applyStyle(update){
      update(frozen.view);
      // Do not replace an unrelated draft the user loaded while inspecting
      // the previous result. The frozen graph still exports with its edits.
      if(runView!==definition.view||!!runView.chart!==!!frozen.view.chart){
        message('Edited the previous graph only. Plot SVG includes the changes.');return;
      }
      update(runView);
      for(const [id,inputs] of styleInputs){
        const style=runView.columns?.[id];
        if(style)for(const [key,node] of Object.entries(inputs))
          node.value=style[key]??({stroke:'auto',outlineWidth:0,outlineColor:'#071323',weight:1.5}[key]??node.value);
      }
      const script=main.querySelector('[aria-label="Report command"]');
      if(script?.closest('details').open&&!script.dataset.editing)script.value=pretty({name:'of_design',arguments:definition});
      message('Trace styles applied · save the template or export the script to reuse them.');
    }
    const numericColumns=columns.filter(c=>c.type==='number');
    const times=rows.map((r,i)=>time?r[time]:i);
    if(mode==='Map'&&total){
      const {mountReportMap}=await import('./report-map.mjs');
      if(!current()||mode!=='Map')return;
      area.classList.add('rd-map');
      const job=active.id;
      chart=mountReportMap(area,{ctx,table:summary.table,total,view:definition.view,
        read:(offset,count)=>call('of_results',{job,offset,count},id),
        onChange:()=>{render();message('Map style changed · save the template or export its script.')},
        onSelect:({offset,time})=>{seek(time);mode='Table';return show(Math.floor(offset/count)*count,offset)},message});
      await chart.ready;
      return;
    }
    function graphArea(){
      area.classList.add('rd-graph');
      const edit=action(tools,'Edit design',()=>focusGraph(!body.classList.contains('rd-focus')));
      function focusGraph(focused){
        body.classList.toggle('rd-focus',focused);
        edit.textContent=focused?'Edit design':'Expand graph';
        edit.setAttribute('aria-expanded',String(!focused));
        body.scrollTop=0;
      }
      focusGraph(true);
    }
    if(custom&&total){
      // The pager only supplies column metadata. Compute the graph from the
      // frozen private session chunks, including off-page samples and flags.
      graphArea();
      try{
        const [{chartModel,mountChart},source]=await Promise.all([
          import('./mcp-chart.mjs'),session.capture(active.id)
        ]);
        if(!current())return;
        const model=await chartModel(source,withChart(frozen.view,null,true).chart,{
          budgetBytes:getCompute().scratchMiB*1048576,
          progress:fraction=>{
            if(!current())throw new DOMException('Chart closed','AbortError');
            message('Preparing graph · '+Math.round(fraction*100)+'%');
          }
        });
        if(!current())return;
        const canvas=el(area,'canvas');
        // The renderer uses a device-pixel backing store on HiDPI screens.
        canvas.style.cssText='display:block;width:100%;height:100%';
        area.style.overflow='hidden';
        const mounted=await mountChart(canvas,area.clientWidth||320,area.clientHeight||220,model,current,seek);
        if(!current()){mounted?.dispose();return}
        const observer=new ResizeObserver(()=>{
          if(current()&&area.clientWidth&&area.clientHeight)mounted.resize(area.clientWidth,area.clientHeight);
        });
        const styles=traceEditor(tools,{before:tools.firstChild,read:()=>frozen.view.chart,paint:mounted.restyle,
          commit:spec=>applyStyle(view=>{view.chart=structuredClone(spec)})});
        chart={dispose(){styles.dispose();observer.disconnect();mounted.dispose()}};
        observer.observe(area);
        const meta=model.metadata;
        const summary='Graph uses all '+meta.rows.toLocaleString()+' rows'+
          (meta.missing?' · '+meta.missing+' missing or excluded':'')+
          (meta.outliers!=null?' · '+meta.outliers+' outliers':'');
        canvas.setAttribute('aria-label',(model.chart.title??meta.type)+' · '+summary);
        caption.textContent+=' · '+summary;
        message(mounted.timed?'Select a sample to seek in the timeline.':summary);
      }catch(e){
        if(!current())return;
        area.replaceChildren();
        el(area,'p',e.message);
        message(e.message,true);
      }
      return;
    }
    if(mode==='Graph'&&rows.length&&numericColumns.length){
      const chronological=!!time&&times.every((v,i)=>Number.isFinite(v)&&(!i||v>=times[i-1]));
      const series=numericColumns.map(c=>{
        const excluded=[];
        for(const [i,flags] of (quality??[]).entries())if(flags?.[c.id]==='excluded'){
          const last=excluded.at(-1);
          if(last?.[1]===i)last[1]++;else excluded.push([i,i+1]);
        }
        return {id:c.id,name:c.name,type:'scalar',unit:c.unit,interpolation:c.interpolation,excluded,values:rows.map(row=>row[c.id])};
      });
      const settings=structuredClone(frozen.view??{});
      if(!chronological&&!settings.x){
        settings.x='__ordinal';series.unshift({id:settings.x,name:'Row',unit:'1',type:'scalar',values:rows.map((_,i)=>i+offset+1)});
      }
      if(series.length===1&&settings.x===series[0].id){el(area,'p','Include a second numeric column for this axis.');return}
      const axes=chronological?times:rows.map((_,i)=>i);
      const stepSeconds=summary.table.run.provenance.sources[0].run?.settings?.stepSeconds??0;
      const passes=[];
      let first=0;
      for(let i=1;i<=axes.length;i++){
        if(i<axes.length&&(!chronological||!stepSeconds||axes[i]-axes[i-1]<=stepSeconds*1500)&&rows[i]?.pass===rows[i-1]?.pass)continue;
        passes.push({start:axes[first],end:axes[i-1],first,after:i});
        first=i;
      }
      if(passes.some(p=>p.first+1===p.after))
        for(const s of series)s.stroke='both';
      const report={times:axes,start:axes[0],end:Math.max(axes[0]+1,axes.at(-1)),series,stepSeconds:stepSeconds||1,passes};
      report.series=displaySeries(report,settings).map((s,i)=>({...s,stroke:s.stroke??series[i].stroke}));
      graphArea();
      chart=designerChart(area,report,settings,t=>seek(chronological?t:times[Math.round(t)]),
        styles=>applyStyle(view=>{
          view.columns??={};
          for(const {id,...style} of styles){
            if(!Object.hasOwn(view.columns,id))view.columns={...view.columns,[id]:{}};
            for(const [key,value] of Object.entries(style)){
              if(value===undefined)delete view.columns[id][key];else view.columns[id][key]=value;
            }
          }
        }));
      if(chronological)chart.sync(cursor);
      else chart={dispose:chart.dispose};
      caption.textContent+=' · Graph shows this page';
    }else if(!rows.length)el(area,'p','No matching samples. Adjust your filters or the time alignment.');
    else if(mode==='Graph')el(area,'p','Select a numeric column to plot.');
    else{
      const table=el(area,'table');
      const head=el(el(table,'thead'),'tr'),tbody=el(table,'tbody');
      for(const c of columns)el(head,'th',short(c)).title=c.id;
      for(const [i,row] of rows.entries()){
        const tr=el(tbody,'tr');
        if(i+offset===selectedRow)tr.setAttribute('aria-selected','true');
        for(const c of columns){
          const v=row[c.id],td=el(tr,'td');
          if(v==null){td.textContent=quality?.[i]?.[c.id]??'missing';td.className='rd-gap'}
          else if(c.type==='time')action(td,new Date(v).toISOString(),()=>seek(v));
          else{td.textContent=typeof v==='number'?String(+v.toPrecision(9)):String(v);td.title=String(v)}
        }
      }
    }
    if(selectedRow!=null)area.querySelector('tr[aria-selected]')?.scrollIntoView({block:'nearest'});
    message(dirty?'Settings changed · Run again to replace the frozen result.':total.toLocaleString()+' rows · '+columns.length+' columns · select a UTC sample to seek');
  }
  if(initial)add(initial,true);else render();
}
