import {budgetWorker} from './compute-settings.mjs';
import { archivedStudy, labTradeOptions, labTradePlan, labTradeProject, labTradeCSV, samplingMethods, measureUnit, coverageRecipe, studyShell } from './lab-trade.mjs';
import {experimentDiff} from './experiment.mjs';
import {revisionKey,studyRun} from './run-manifest.mjs';
import {metricLimits} from './studio-optimizer.mjs';
import {PARAMETERS,MAX_SHELL_ASSETS} from './definitions.mjs';
import { auroraSizing,serviceStudy } from './studio-script.mjs';
import { fieldsFor, materialize } from './studio-catalog.mjs';
import {checkpoint,forgetCheckpoint,studyRunning,pauseStudy,startStudy} from './studio-jobs.mjs';
import {exportScenario,importScenario} from './scenarios.mjs';
import {labTradeRows,seriesCost} from './lab-trade.mjs';
import {objectMatches} from './studio-browser.mjs';
import {tradeResolutionPlan,resolutionCase} from './trade-convergence.mjs';
import {monitorCompute,getCompute} from './compute-settings.mjs';

function el(parent,tag,text,cls) {
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  parent.append(node);
  return node;
}
function button(parent,title,click,cls) {
  const b=el(parent,'button',title,cls);
  b.type='button';b.onclick=click;
  return b;
}
function control(parent,title,value,options,change) {
  const label=el(parent,'label',title);
  const field=el(label,options?'select':'input');
  field.setAttribute('aria-label',title);
  if(options) {
    for(const [key,text] of Object.entries(options))field.add(new Option(text,key));
    field.onchange=()=>change(field.value);
  } else {
    field.type=typeof value==='string'?'text':'number';
    if(field.type==='number')field.step='any';
    field.oninput=()=>change(field.type==='number'?field.valueAsNumber:field.value);
  }
  field.value=Number.isNaN(value)?'':value;
  return field;
}
// Large studies have tens of thousands of possible axes per dimension.
// Keep the current selection mounted and query the rest only on demand.
function fieldSearch(row,pick,source){
  if(!source&&pick.options.length<9)return;
  const parent=pick.parentNode,box=el(row,'div',null,'lt-field-pick');
  box.append(parent);
  const name=parent.firstChild.textContent;
  let options,offset=0;
  const search=button(box,'Find',()=>{
    options=source?source():[...pick.options].filter(o=>!o.disabled&&!o.hidden);
    popup.hidden=false;filter.value='';offset=0;refresh();filter.focus();
  },'lt-find');
  if(source){
    const change=pick.onchange;
    pick.add(new Option('Find another…','@find'));
    pick.onchange=()=>{
      if(pick.value==='@find'){pick.selectedIndex=0;search.click();}
      else change();
    };
  }
  search.setAttribute('aria-label','Find '+name.toLowerCase());
  const popup=el(row,'div',null,'lt-search');popup.hidden=true;
  const filter=el(popup,'input');filter.type='search';filter.placeholder='Search object or quantity…';filter.setAttribute('aria-label','Search '+name.toLowerCase());
  const results=el(popup,'div');
  const close=()=>{popup.hidden=true;search.focus();};
  button(popup,'Cancel',close);
  function refresh(){
    results.replaceChildren();
    const words=filter.value.trim().toLowerCase().split(/\s+/);
    results.scrollTop=0;
    const matches=filter.value.trim()?options.filter(o=>objectMatches(o.text.toLowerCase(),words)):options;
    for(const option of matches.slice(offset,offset+40))button(results,option.text,()=>{
      if(source)pick.replaceChildren(new Option(option.text,option.value),new Option('Find another…','@find'));
      popup.hidden=true;
      pick.value=option.value;pick.dispatchEvent(new Event('change',{bubbles:true}));
    });
    if(!matches.length)el(results,'p','No matching fields.');
    nav.hidden=matches.length<=40;
    count.textContent=(offset+1)+'–'+Math.min(offset+40,matches.length)+' of '+matches.length;
    back.disabled=!offset;next.disabled=offset+40>=matches.length;
  }
  const nav=el(popup,'section',null,'lt-line');
  const back=button(nav,'Previous',()=>{offset-=40;refresh();});
  const count=el(nav,'small');
  const next=button(nav,'Next',()=>{offset+=40;refresh();});
  filter.oninput=()=>{offset=0;refresh();};
  popup.onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
    else if(e.target===filter&&e.key==='Enter'){e.preventDefault();results.querySelector('button')?.click();}
    else if(e.target===filter&&e.key==='ArrowDown'){e.preventDefault();results.querySelector('button')?.focus();}
  };
}
function fieldPicker(row,name,items,index,change,disabled){
  const large=items.length>1024;
  const fields=large?{[index]:items[index]?.label??'Choose a field'}:entries(items,f=>f.label);
  const pick=control(row,name,index,fields,change);
  if(!large&&disabled)for(const [j,o] of [...pick.options].entries()){
    o.hidden=j!==index&&items[j].internal;
    o.disabled=o.hidden||j!==index&&disabled(items[j]);
  }
  fieldSearch(row,pick,large?()=>{
    const options=[];
    items.forEach((f,i)=>{
      if(i===index||(!disabled||!f.internal&&!disabled(f)))options.push({text:f.label,value:String(i)});
    });
    return options;
  }:null);
  return pick;
}
const fmt=n=>typeof n==='number'?n.toLocaleString('en-US',{maximumSignificantDigits:5}):n??'—';
const match=(a,b)=>a.node===b.node&&a.key===b.key;
const entries=(rows,fn)=>Object.fromEntries(rows.map((row,i)=>[i,fn(row)]));
const num=str=>str.trim()&&Number.isFinite(Number(str))?Number(str):NaN;
function download(name,content,type) {
  const link=document.createElement('a');
  link.download=name;
  link.href=URL.createObjectURL(new Blob([content],{type}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),20000);
}

// Only the workspace policy travels. Device-wide resource limits stay local.
// The private envelope retains generated IDs, extensions, frozen bindings,
// and dates. It also keeps literal JSON inside the project out of ref parsing.
function studyWorkflow(source,recipe,{policy=getCompute(),keep=true,report,index,pageSize}={}){
  const settings={};
  for(const key of ['engine','parallel','workers','tileSize','cacheMiB','scratchMiB','stateCache','verify','studyBatch'])
    settings[key]=policy[key];
  const parameters={recipe,keep,pageSize};
  if(report)parameters.report=report;
  if(index!=null)parameters.caseIndex=index;
  const ref=path=>({$ref:path}),revision=ref('load.revision');
  const steps=[
    {id:'status',tool:'of_status'},
    {id:'load',tool:'of_import',args:{revision:ref('status.revision'),text:exportScenario(source,{includePrivate:true})}},
    {id:'policy',tool:'of_compute',args:{mode:'configure',revision,settings}}
  ];
  const run=(id,tool,args)=>{
    steps.push({id,tool,args,wait:true});
    steps.push({id:id+'Rows',tool:'of_results',args:{job:ref(id+'.data.id'),count:ref('parameters.pageSize')}});
  };
  if(report)run('baseline','of_run',{request:{id:ref('parameters.report')}});
  run('study','of_study',{mode:'start',recipe:ref('parameters.recipe'),keep:ref('parameters.keep')});
  if(index!=null){
    steps.push({id:'adopt',tool:'of_promote',args:{mode:'commit',job:ref('study.data.id'),revision,index:ref('parameters.caseIndex')}});
    if(report)run('selected','of_run',{request:{id:ref('parameters.report')}});
  }
  return {version:1,name:source.name+' · parameter study',parameters,steps};
}

function workflowPanel(host,source,recipe,options={}){
  const panel=el(host,'details');
  panel.id='lt-workflow';
  el(panel,'summary','Save runnable workflow…');
  el(panel,'p','One private file includes this scenario, dates, locations, calculations, study inputs and bound data. Choose Run workflow on the Studio start page to replay it in an isolated workspace.');
  const fields=el(panel,'div',null,'lt-fields');
  const reports=source.lab?.reports??[];
  const report=reports.length?control(fields,'Report to run','',Object.fromEntries([
    ['','No report'],...reports.map(r=>[r.id,r.name])
  ]),()=>{}):null;
  const adopt=options.selectable?control(fields,'After the study','base',{
    base:'Keep baseline',case:'Apply selected case'
  },describe):null;
  const size=control(fields,'First rows per result',250,null,describe);
  size.min='1';size.step='1';
  size.title='All cases run. This controls the first page of each result returned by the workflow.';
  const note=el(panel,'p');
  const save=button(panel,'Download private workflow',()=>{
    try{
      const pageSize=size.valueAsNumber;
      if(!Number.isSafeInteger(pageSize)||pageSize<1)throw Error('Choose a positive whole number of rows.');
      const doc=studyWorkflow(source,recipe,{...options,pageSize,report:report?.value,
        index:adopt?.value==='case'?row.index:undefined});
      download('parameter-study.workflow.json',JSON.stringify(doc,null,2),'application/json');
      note.className='';
      note.textContent='Workflow saved. Review private inputs before sharing.';
    }catch(e){note.className='lt-alert';note.textContent=e.message;}
  });
  save.id='lt-save-workflow';
  let row;
  function describe(){
    note.className='';
    const compare=adopt?.value==='case';
    note.textContent=compare?'The replay applies the selected case by its original index. '+
      (report?.value?'The report runs before and after that change.':'Choose a report for a before and after comparison.'):
      report?.value?'Runs the report on the original scenario before the study.':'The saved workflow starts a new run from the original inputs.';
  }
  if(report)report.onchange=describe;
  describe();
  if(!adopt)return;
  return selected=>{
    row=selected;
    adopt.options[1].text='Apply case '+(row.index+1)+(row.partial?' · incomplete':row.feasible?'':' · excluded');
    adopt.options[1].disabled=!!row.partial;
    if(row.partial)adopt.value='base';
    describe();
  };
}

function levels(field) {
  if(field.type==='select')return Object.keys(field.options).join(', ');
  const {value:v,min=-Infinity,max=Infinity}=field;
  const delta=field.integer?Math.max(1,Math.round(Math.abs(v)*.25)):Math.abs(v)*.25||1;
  return [...new Set([Math.max(min,v-delta),v,Math.min(max,v+delta)].map(n=>Number(n.toPrecision(8))))].join(', ');
}

// Retain recipes, never computed values, for a short round trip to another
// manager. Saved JSON remains the portable form of a study.
const recent=new Map();

function initial(graph,selected,{inputs,outputs}) {
  const deps=selected&&graph.items.has(selected)?graph.walk(selected):new Set();
  const battery=graph.lab.nodes.find(n=>n.op==='battery'&&(!deps.size||deps.has(n.id)));
  const panel=battery&&graph.objects.get(battery.refs.power);
  const preset={method:'grid',seed:42,samples:24,stepSeconds:30};
  if(!inputs.length)return {...preset,dimensions:[],metrics:[]};
  const chosen=graph.items.get(selected);
  const coverage=chosen?.definition?chosen:chosen?.coverageId?graph.items.get('coverage:'+chosen.coverageId):null;
  if(coverage&&outputs.some(f=>f.node===coverage.id)){
    const d=coverage.definition;
    const figure=chosen.figure??d.figures.find(f=>f.id===chosen.figureId)??d.figures[0];
    const sensor=d.settings.sensorId??coverage.members?.find(m=>m.sensorId)?.sensorId;
    const lens=inputs.filter(f=>!f.internal&&f.node===sensor+'-cone');
    const input=lens.find(f=>f.key==='halfHeight')??lens.find(f=>f.key==='halfCone')??
      inputs.find(f=>f.node===coverage.id&&f.key==='mask');
    const stat=figure?.threshold!=null?'satisfied:'+figure.id:chosen.figure?'figure:'+figure.id:'meanCoveragePct';
    const direction=stat.startsWith('figure:')&&['longestGapS','meanRevisitS','p95RevisitS','firstAccessS','latencyS','lastArrivalS'].includes(figure.metric)?'min':'max';
    return {...preset,dimensions:[{node:input.node,key:input.key,text:levels(input)}],
      metrics:[{node:coverage.id,stat,direction}]};
  }
  if(panel?.op==='solarPower') {
    return {...preset,dimensions:[
      {node:panel.id,key:'areaM2',values:[.25,.5,1]},
      {node:battery.id,key:'loadW',values:[80,160]}],
      metrics:[{node:battery.id,stat:'min',direction:'max',relation:'gte',threshold:20},
        {node:panel.id,stat:'parameter',key:'areaM2',direction:'min'},
        {node:battery.id,stat:'parameter',key:'loadW',direction:'max'}]};
  }
  const downstream=selected&&graph.items.has(selected)?graph.walk(selected,graph.users):new Set();
  // A managed access has a zero-degree geometric horizon plus the analyst's
  // explicit elevation limit. Vary the actual limit when opening from access.
  const access=[...deps].find(id=>graph.objects.get(id)?.relationship);
  const physical=[...deps].map(id=>graph.objects.get(id)).filter(n=>n?.op==='property')
    .map(n=>inputs.find(f=>f.node===n.refs.object&&f.key===n.params.key)).find(Boolean);
  const input=(access&&inputs.find(f=>f.node===access+'-limit'))??
    physical??inputs.find(f=>!f.internal&&deps.has(f.node))??inputs.find(f=>!f.internal&&downstream.has(f.node))??
    inputs.find(f=>!f.internal)??inputs[0];
  const output=outputs.find(f=>f.node===selected&&deps.has(input.node))??
    outputs.find(f=>deps.has(f.node)&&graph.walk(f.node).has(input.node))??outputs.find(f=>f.node===input.node)??
    outputs.find(f=>graph.walk(f.node).has(input.node))??outputs[0];
  return {...preset,dimensions:[{node:input.node,key:input.key,text:levels(input)}],
    metrics:output?[{node:output.node,stat:output.coverage?'meanCoveragePct':output.stats.mean?'mean':'duration',direction:'max'}]:[]};
}

function axisText(axis) {
  return axis.text??axis.values?.join(', ')??(axis.min+'..'+axis.max);
}
function dimension(field,text) {
  const {node,key}=field;
  if(field.type==='number'&&text.includes('..')) {
    const parts=text.split('..');
    if(parts.length!==2)throw new Error('Use a range such as 0.5..1.5.');
    return {node,key,min:num(parts[0]),max:num(parts[1])};
  }
  return {node,key,values:text.split(',').map(s=>field.type==='number'?num(s):s.trim())};
}

function chart(host,rows,x,y,chosen,choose) {
  host.replaceChildren();
  function svg(tag,attrs,text,parent=canvas) {
    const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
    if(text!=null)n.textContent=text;
    parent.append(n);return n;
  }
  const canvas=svg('svg',{viewBox:'0 0 490 200',role:'group','aria-label':'Choose a case to inspect'},null,host);
  const read=(row,key)=>row.parameters[key]??row[key];
  const data=rows.filter(r=>read(r,x)!=null&&read(r,y)!=null);
  if(!data.length){svg('text',{x:245,y:100,'text-anchor':'middle'},'No complete points to plot');return;}
  function scale(key,a,b) {
    const values=data.map(r=>read(r,key)),labels=typeof values[0]==='string'?[...new Set(values)]:null;
    const lo=labels?0:values.reduce((a,b)=>Math.min(a,b)),hi=labels?labels.length-1:values.reduce((a,b)=>Math.max(a,b));
    const at=v=>a+(b-a)*(hi===lo?.5:((labels?labels.indexOf(v):v)-lo)/(hi-lo));
    const ticks=labels??(lo===hi?[lo]:Array.from({length:5},(_,i)=>lo+(hi-lo)*i/4));
    return {at,ticks};
  }
  const xs=scale(x,76,455),ys=scale(y,164,16);
  for(const tick of xs.ticks) {
    const at=xs.at(tick);
    svg('path',{d:'M'+at+' 8V172'});
    svg('text',{x:at,y:193,'text-anchor':'middle'},fmt(tick));
  }
  for(const tick of ys.ticks) {
    const at=ys.at(tick);
    svg('path',{d:'M64 '+at+'H467'});
    svg('text',{x:56,y:at+3,'text-anchor':'end'},fmt(tick));
  }
  const stacks=new Map();
  const dense=data.length>2048;
  const position=r=>dense?Math.round(xs.at(read(r,x))/5)+','+Math.round(ys.at(read(r,y))/5):JSON.stringify([read(r,x),read(r,y)]);
  for(const row of data){
    const key=position(row);
    if(!stacks.has(key))stacks.set(key,[]);
    stacks.get(key).push(row);
  }
  // Preserve the true coordinates. Repeated clicks cycle coincident cases.
  const points=dense?Array.from(stacks.values(),stack=>stack.includes(chosen)?chosen:stack[0]):data;
  if(dense)el(host,'small',points.length+' plotted groups · click to cycle nearby cases. All '+data.length+' points remain in the data.');
  for(const r of [...points].reverse().sort((a,b)=>(a===chosen)-(b===chosen))) {
    const a=read(r,x),b=read(r,y);
    const stack=stacks.get(position(r));
    const label='Case '+(r.index+1)+' · '+fmt(a)+' / '+fmt(b)+(stack.length>1?' · '+stack.length+' cases here. Click to cycle.':'');
    const circle=svg('circle',{cx:xs.at(a),cy:ys.at(b),r:chosen===r?6:4.5,
      class:(r.pareto?'front':r.feasible?'feasible':'excluded')+(r===chosen?' chosen':''),
      role:'button',tabindex:0,'aria-label':label,'aria-pressed':chosen===r});
    svg('title',{},label,circle);
    circle.onclick=()=>choose(r===chosen?stack[(stack.indexOf(r)+1)%stack.length]:r);
    circle.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' ') {
        e.preventDefault();circle.onclick();
        host.querySelector('circle.chosen')?.focus({preventScroll:true});
      }
    };
  }
  for(const stack of stacks.values())if(stack.length>1){
    const cx=xs.at(read(stack[0],x)),cy=ys.at(read(stack[0],y));
    svg('text',{x:cx+(cx>430?-10:10),y:cy+(cy>150?-6:3),'text-anchor':cx>430?'end':'start',
      'pointer-events':'none'},'×'+stack.length);
  }
}

function rankingCheck(host,heading,source,result,useTiming){
  const panel=el(host,'div',null,'lt-shell');panel.hidden=true;
  const expand=button(heading,'Check rankings…',()=>{
    panel.hidden=!panel.hidden;
    expand.setAttribute('aria-expanded',String(!panel.hidden));
    if(initialized||panel.hidden)return;
    initialized=true;
    try{setup();}catch(e){el(panel,'p',e.message,'lt-alert');}
  });
  expand.setAttribute('aria-expanded','false');
  let initialized=false;
  function setup(){
    const {recipe,rows}=result;
    const plan=tradeResolutionPlan(source,recipe,rows.length);
    if(!Object.keys(plan.axes).length){
      el(panel,'p','No finer independent setting is available. Check the minimum step, or remove grid spacing or timing as a study input.');
      return;
    }
    const line=el(panel,'div',null,'lt-line');
    const axis=control(line,'Refine one setting',Object.keys(plan.axes)[0],plan.axes,preview);
    const compare=button(line,'Compare rankings',start,'lt-primary');
    const stop=button(line,'Stop',()=>cancel('Comparison stopped.'));
    const estimate=el(panel,'p');
    const progress=el(panel,'progress');progress.max=1;
    const status=el(panel,'p');status.setAttribute('role','status');
    const output=el(panel,'div');
    let worker,observer;
    function cancel(message){
      worker?.terminate();worker=null;observer?.disconnect();
      status.textContent=message;stop.hidden=progress.hidden=true;
      compare.disabled=axis.disabled=false;
    }
    function preview(){
      cancel('');output.replaceChildren();
      try{
        const {cost}=resolutionCase(source,plan,axis.value);
        estimate.textContent=rows.length+' fixed designs + baseline · '+cost.refined.nominalChecks.toLocaleString()+
          ' nominal checks · '+cost.assumptions+' Identical input draws. Event boundaries retain 1 ms resolution. Input uncertainty is separate.';
      }catch(error){estimate.textContent=error.message;compare.disabled=true;}
    }
    preview();
    function start(){
      output.replaceChildren();
      try{
        const job=worker=monitorCompute(budgetWorker(new URL('./studio-precision.mjs',import.meta.url),'Study refinement',{workerMiB:96}));
        observer=new MutationObserver(()=>{if(!panel.isConnected)cancel('');});
        observer.observe(host,{childList:true});
        observer.observe(document.body,{childList:true});
        compare.disabled=axis.disabled=true;stop.hidden=progress.hidden=false;progress.value=0;
        status.textContent='Checking the same cases on this device…';
        job.onerror=()=>{if(job===worker)cancel('Comparison worker failed to load.');};
        job.onmessage=({data})=>{
          if(job!==worker)return;
          if(data.progress!=null){progress.value=data.progress;return;}
          cancel(data.error??'');
          if(!data.error)show(data.result);
        };
        job.postMessage({project:source,options:{kind:'trade',recipe,axis:axis.value},reference:result,compute:getCompute()});
      }catch(error){cancel(error.message);}
    }
    function show(r){
      const alert=r.flips||r.reversals||r.unknown;
      el(output,'strong',r.flips+(r.flips===1?' case':' cases')+' with pass/fail changes · '+r.reversals+' with rank reversals · '+
        r.unknown+' incomplete',alert?'lt-alert':'feasible');
      el(output,'p',r.cells.length+' changed measurements · '+fmt(r.cost.elapsedMs/1000)+' s · original study retained.');
      const issues=r.rows.filter(v=>v.reasons.length||v.reversedWith||v.original==='Missing'||v.refined==='Missing');
      if(issues.length){
        const list=el(output,'div',null,'lt-table'),table=el(list,'table'),head=el(table,'tr');
        for(const text of ['Case','Result','Rank','Reversed with','Limit or target'])el(head,'th',text);
        for(const v of issues.slice(0,100)){
          const row=el(table,'tr');
          for(const value of [v.case,v.original+' → '+v.refined,(v.rank??'—')+' → '+(v.newRank??'—'),
            v.reversedWith??'—',v.reasons.join(' · ')||'—'])el(row,'td',value);
        }
        if(issues.length>100)el(output,'p','First 100 affected cases shown. The export includes all cases.');
      }
      const bar=el(output,'div',null,'lt-line');
      if(useTiming&&['sample','event'].includes(r.axis)){
        const {sampleSeconds,eventSeconds}=r.refined;
        button(bar,'Use checked timing',()=>useTiming(sampleSeconds,eventSeconds))
          .title='Edit this recipe to use '+sampleSeconds+' s samples and '+eventSeconds+' s event search. Review and run separately.';
      }
      button(bar,'Comparison JSON',()=>download('ranking-comparison-'+r.run.revision+'.json',JSON.stringify(r),'application/json'));
      button(bar,'Changed cells…',async()=>{
        const {openExport}=await import('./studio-export.mjs');
        const {rows,cells,...metadata}=r;
        const cases=new Map(rows.map(v=>[v.case,v]));
        openExport({title:'Resolution sensitivity',filename:'changed-measurements',metadata,rows:[
          ['Case','Measure','Original','Refined','Change','Crossed limits','Rank before','Rank after','Reversed with'],
          ...cells.map(v=>{
            const c=cases.get(v.case);
            return [v.case,v.title,v.base,v.fine,v.delta,v.crossed.map(m=>m.relation+' '+m.threshold).join(', '),c.rank,c.newRank,c.reversedWith];
          })]});
      });
    }
  }
}

export function parameterRun(source,result,archive=false){
  const {recipe}=result;
  const run=studyRun(source,'trade','@parameter-study',
    {recipe,mask:source.mask,records:source.records,targets:source.targets,lab:source.lab,coverage:source.coverageDefinitions,
      constraints:source.workspace?.constraints,calculation:source.workspace?.calculation},
    [...recipe.dimensions,...recipe.metrics].map(m=>m.node),
    {method:recipe.method,stepSeconds:recipe.stepSeconds,eventStep:recipe.eventStep??recipe.stepSeconds,
      seed:recipe.seed,revision:result.experiment?.revision,
      ...(archive&&{archivedMeasurements:revisionKey(JSON.stringify([result.baseline,result.rows]))})});
  return {...run,state:archive?'frozen':'current'};
}
function renderResults(host,result,open,source,archive=false,useTiming,workflow) {
  host.replaceChildren();
  const {titles,primary,recipe,stats,sensitivity}=result;
  const run=parameterRun(source,result,archive);
  let rows=result.rows;
  const axes=Object.fromEntries(Object.entries(titles).filter(([id])=>id.startsWith('p')||id==='targetError'||recipe.metrics[+id.slice(1)].stat!=='parameter'));
  const primaryLabel=titles[primary];
  const heading=el(host,'div',null,'lt-line');
  el(heading,'h3',stats.feasible+' of '+rows.length+' feasible');
  if(result.experiment)el(heading,'small','Design '+result.experiment.revision.slice(0,12));
  button(heading,'Export CSV',()=>download('component-cases-'+run.state+'-'+run.revision+'.csv',labTradeCSV(result),'text/csv;charset=utf-8')).id='lt-csv';
  button(heading,'Export…',()=>saveView('cases')).id='lt-export-view';
  if(!archive)rankingCheck(host,heading,source,result,useTiming);
  const selectWorkflowCase=workflowPanel(host,source,recipe,{...workflow,selectable:true});
  if(primary==='targetError'){
    const best=rows[0];
    const summary=best.converged?'Within tolerance':best.feasible?'Tolerance missed at the evaluation budget':'No feasible case. Check the limits and available data.';
    el(host,'h3',summary,best.converged?'feasible':'lt-alert').id='lt-convergence';
    const history=el(host,'details');el(history,'summary','Evaluation history · '+rows.length+' trials');
    const table=el(history,'table'),head=el(table,'tr');
    for(const label of ['Trial','Worst error','Outcome'])el(head,'th',label);
    for(const r of [...rows].sort((a,b)=>a.index-b.index)){
      const row=el(table,'tr');
      button(el(row,'td'),'#'+(r.index+1),()=>choose(r));
      el(row,'td',fmt(r.targetError)+' ×');
      el(row,'td',r.converged?'Within tolerance':r.feasible?'Outside tolerance':r.reasons.join(' · '));
    }
  }
  const bar=el(host,'div',null,'lt-stats');
  for(const [key,value] of [['Pareto',rows.filter(r=>r.pareto).length],['P05',stats.p05],['Median',stats.p50],['P95',stats.p95]]) {
    const item=el(bar,'div',key);el(item,'strong',fmt(value));
  }
  el(host,'p',primaryLabel+' · Across all '+stats.count+' complete cases');
  const axesRow=el(host,'div',null,'lt-fields lt-axes');
  let chosen=rows[0],reference=result.baseline,x='p0',y=primary;
  if(!Object.hasOwn(axes,y))y=Object.keys(axes).find(k=>k.startsWith('m'));
  control(axesRow,'Horizontal',x,axes,v=>{x=v;draw();});
  control(axesRow,'Vertical',y,axes,v=>{y=v;draw();});
  const plot=el(host,'div',null,'lt-chart');
  const legend=el(host,'div',null,'lt-legend');
  el(legend,'span','● Pareto','front');el(legend,'span','● Feasible','feasible');el(legend,'span','● Excluded','excluded');
  const detail=el(host,'div',null,'lt-detail');
  const controls=el(host,'details');
  el(controls,'summary','Table, plot & export options');
  const toolbar=el(controls,'div',null,'lt-fields');
  const scope=control(toolbar,'Visible cases','all',{all:'All cases',ok:'Feasible',front:'Pareto',no:'Excluded'},refresh);
  for(const [i,accept] of [null,r=>r.feasible,r=>r.pareto,r=>!r.feasible].entries()){
    if(accept)scope.options[i].disabled=!rows.some(accept);
  }
  const order=control(toolbar,'Sort by','rank',{rank:'Ranking',index:'Case number',...axes},refresh);
  const direction=control(toolbar,'Order','asc',{asc:'Ascending',desc:'Descending'},refresh);
  const decimals=control(toolbar,'Table decimals','auto',{auto:'Automatic',0:'0',1:'1',2:'2',3:'3',4:'4',6:'6',9:'9'},refresh);
  const dataset=control(toolbar,'Export source','cases',{cases:'Shown cases · all pages',plot:'Chart points',delta:'Selected vs reference',sensitivity:'Sensitivity bins',all:'All cases'},()=>{});
  button(toolbar,'Export selected data…',()=>saveView(dataset.value)).id='lt-export-selected';
  const count=el(controls,'p','Summary statistics and quick CSV use all cases. Export… uses the current view.');
  const list=el(host,'div',null,'lt-table');
  function annotatedChart(){
    // The live axis selectors and key sit outside the SVG. Capture them with the points.
    const svg=plot.querySelector('svg').cloneNode(true);
    svg.style.cssText='position:fixed;left:-2000px;width:980px;height:550px;max-height:none';
    svg.setAttribute('viewBox','0 -46 490 275');
    svg.setAttribute('role','img');
    svg.setAttribute('aria-label',axes[y]+' by '+axes[x]);
    plot.append(svg);
    function label(value,left,top,width,color){
      const line=document.createElementNS(svg.namespaceURI,'text');
      line.textContent=value;
      line.setAttribute('x',left);line.setAttribute('y',top);
      line.style.fontSize='10px';
      line.style.fill=color;
      svg.append(line);
      if(line.getComputedTextLength()>width){
        line.setAttribute('textLength',width);
        line.setAttribute('lengthAdjust','spacingAndGlyphs');
      }
    }
    label('Y   '+axes[y],14,-27,465,'#ccdbe9');
    label('X   '+axes[x],14,-10,465,'#ccdbe9');
    [...legend.children].forEach((n,i)=>label(n.textContent,14+95*i,218,92,getComputedStyle(n).color));
    label('Case '+(chosen.index+1)+'  /  '+rows.length+' shown',315,218,158,'#ccdbe9');
    return svg;
  }
  async function saveView(key){
    const {openExport}=await import('./studio-export.mjs');
    const val=(r,k)=>r.parameters[k]??r[k]??null;
    let data;
    if(key==='delta')data=[['Quantity','Case '+(chosen.index+1),reference.index<0?'Baseline':'Reference '+(reference.index+1),'Difference'],
      ...columns.map(k=>{const a=val(chosen,k),b=val(reference,k);return [titles[k],a,b,Number.isFinite(a)&&Number.isFinite(b)?a-b:null];})];
    else if(key==='sensitivity')data=[['Input','Lower','Upper','Mean of '+primaryLabel,'Spread'],
      ...sensitivity.flatMap(s=>s.bins.map(b=>[titles[s.parameter],b.lo,b.hi,b.mean,s.effect]))];
    else if(key==='plot')data=[['Case','X · '+axes[x],'Y · '+axes[y],'Feasible','Pareto'],
      ...rows.filter(r=>val(r,x)!=null&&val(r,y)!=null).map(r=>[r.index+1,val(r,x),val(r,y),r.feasible,r.pareto])];
    else data=labTradeRows(key==='all'?result:{...result,rows});
    const visual=['cases','plot'].includes(key)?annotatedChart():null;
    try{
      openExport({title:'Parameter study · '+[...dataset.options].find(o=>o.value===key).text,filename:'study-'+key,rows:data,
        visual,metadata:{method:recipe.method,seed:recipe.seed,experiment:result.experiment,
          run,archive,selection:{dataset:key,scope:scope.value,order:order.value,direction:direction.value,
            chosen:chosen?.index,reference:reference?.index},stepSeconds:recipe.stepSeconds,
          eventStep:recipe.eventStep??recipe.stepSeconds,horizontal:axes[x],vertical:axes[y]}});
    }finally{visual?.remove();}
  }
  function refresh(){
    const by=order.value,dir=direction.value==='asc'?1:-1;
    rows=result.rows.filter(r=>scope.value==='all'||(scope.value==='ok'?r.feasible:scope.value==='no'?!r.feasible:r.pareto));
    const read=r=>r.parameters[by]??r[by];
    if(by==='rank'){if(dir<0)rows.reverse();}
    else rows.sort((a,b)=>{
      const u=read(a),v=read(b);
      return u==null||v==null?Number(u==null)-Number(v==null):dir*(typeof u==='number'&&typeof v==='number'?u-v:String(u).localeCompare(String(v)));
    });
    first=-1;
    if(rows.length)choose(rows.includes(chosen)?chosen:rows[0]);
    count.textContent=rows.length+' cases shown. Summary statistics and quick CSV use all cases. Export… uses the current view.';
  }
  const table=el(list,'table'),header=el(el(table,'thead'),'tr');
  const columns=Object.keys(axes);
  for(const text of ['Case','Rank','Front',...columns.map(k=>axes[k])])el(header,'th',text);
  const body=el(table,'tbody');
  const size=150;
  let first=-1,range,back,forward;
  if(rows.length>size){
    const nav=el(host,'div',null,'lt-line');list.before(nav);
    back=button(nav,'Previous',()=>page(first-size));
    range=el(nav,'span');
    forward=button(nav,'Next',()=>page(first+size));
  }
  function page(offset){
    first=offset;
    body.replaceChildren();
    for(const r of rows.slice(first,first+size)) {
      const row=el(body,'tr');row.dataset.index=r.index;
      row.onclick=()=>choose(r);row.classList.toggle('chosen',chosen===r);
      button(el(row,'td'),'#'+(r.index+1),()=>{}).setAttribute('aria-label','Inspect case '+(r.index+1));
      el(row,'td',fmt(r.rank));el(row,'td',r.feasible?r.front:'×',r.pareto?'front':'');
      for(const key of columns){
        const v=r.parameters[key]??r[key];
        el(row,'td',decimals.value!=='auto'&&Number.isFinite(v)?v.toFixed(+decimals.value):fmt(v));
      }
    }
    if(range){
      range.textContent=(first+1)+'–'+Math.min(rows.length,first+size)+' of '+rows.length;
      back.disabled=first<=0;forward.disabled=first+size>=rows.length;
    }
    list.scrollTop=0;
  }
  const effects=el(host,'details');
  el(effects,'summary','Sensitivity · '+primaryLabel);
  el(effects,'p','Mean by input level or bin across complete cases. Other varied inputs can also affect the differences.');
  for(const {parameter,effect,bins} of sensitivity) {
    el(effects,'strong',titles[parameter]+' · Spread '+fmt(effect));
    const means=bins.map(b=>b.mean),lo=Math.min(0,...means),hi=Math.max(0,...means);
    for(const bin of bins) {
      const item=el(effects,'div',null,'lt-bin');
      el(item,'span',fmt(bin.lo)+(bin.hi===bin.lo?'':' – '+fmt(bin.hi)));
      const track=el(item,'div'),mark=el(track,'i');
      mark.style.left=100*(Math.min(0,bin.mean)-lo)/(hi-lo||1)+'%';
      mark.style.width=100*Math.abs(bin.mean)/(hi-lo||1)+'%';
      el(item,'span',fmt(bin.mean));
    }
  }
  function draw(){chart(plot,rows,x,y,chosen,choose);}
  function choose(row) {
    chosen=row;draw();
    selectWorkflowCase(row);
    const offset=size*Math.floor(rows.indexOf(row)/size);
    if(first!==offset)page(offset);
    for(const tr of body.rows)tr.classList.toggle('chosen',+tr.dataset.index===row.index);
    detail.replaceChildren();
    const line=el(detail,'div',null,'lt-line');
    el(line,'strong','Case '+(row.index+1)+(row.pareto?' · Pareto':row.feasible?' · Front '+row.front:' · Excluded'));
    if(open){
      const btn=button(line,'Open as scenario  ↗',()=>open(row),'lt-primary');btn.id='lt-open';
      btn.disabled=row.partial;
      if(result.experiment){
        const changes=experimentDiff(result.experiment,result.baseline.parameters,row.parameters);
        const diff=el(detail,'details');diff.open=true;diff.id='lt-promote-diff';
        el(diff,'summary','New scenario · '+changes.length+' input changes · original retained');
        for(const v of changes)el(diff,'p',v.label+' · '+v.before+' → '+v.after);
        for(const shell of recipe.shells??[])el(diff,'p',shell.node+' · '+(shell.mode==='extend'?'Add generated assets':'Replace assets with generated shell'));
      }
    }else el(line,'span','Archived result · Rerun to open a case');
    if(row.reasons.length)el(detail,'p',row.reasons.join(' / '),'lt-alert');
    if(row.error)el(detail,'p',row.error,'lt-alert');
    const comparison=el(detail,'div',null,'lt-line');
    el(comparison,'small',reference.index<0?'Compared with baseline':
      'Compared with #'+(reference.index+1)+(reference.feasible?' · feasible':' · excluded'));
    if(reference!==row)button(comparison,'Pin #'+(row.index+1),()=>{reference=row;choose(row);}).id='lt-pin';
    if(reference.index>=0)button(comparison,'Reset',()=>{reference=result.baseline;choose(row);}).id='lt-reset';
    if(primary==='targetError')recipe.metrics.forEach((m,i)=>{
      if(m.direction!=='target')return;
      const value=row['m'+i],delta=value==null?null:value-m.goal;
      el(detail,'p',titles['m'+i]+' · Target '+m.goal+' ± '+m.tolerance+' · Achieved '+fmt(value)+' · Residual '+fmt(delta),
        delta!=null&&Math.abs(delta)<=m.tolerance?'feasible':'lt-alert');
    });
    for(const [k,t] of Object.entries(row.trace??{})){
      const line=el(detail,'div',null,'lt-event');
      el(line,'strong',titles[k]+(t.before?' · '+t.label:''));
      if(t.missing)el(detail,'p','Some of the coverage window lacks ephemeris data.','lt-alert');
      for(const [label,instant,names] of [['Start',t.start,t.before],['End',t.end,t.after]]){
        const iso=new Date(instant).toISOString();
        const b=button(line,label+' · '+iso.slice(5,10)+' UTC',()=>open(row,instant));
        el(b,'span',iso.slice(11,-1));
        if(names?.length)el(b,'span',names.join(', '));
        b.title='Open this design as a new scenario at the selected time';b.disabled=row.partial;
      }
    }
    const values=el(detail,'div',null,'lt-measures');
    for(const key of columns) {
      const entry=el(values,'span',titles[key]);
      el(entry,'b',fmt(row.parameters[key]??row[key]));
      const v=row.parameters[key]??row[key],base=reference.parameters[key]??reference[key];
      const label=reference.index<0?'Baseline':'#'+(reference.index+1);
      el(entry,'small',label+' '+fmt(base)+(Number.isFinite(v)&&Number.isFinite(base)?' · Δ '+fmt(v-base):''));
    }
    detail.scrollIntoView({block:'nearest'});
  }
  choose(chosen);
}

export function openLabTrade({project,graph,selected,activate,addField,badge=()=>{},reconnect=false,packaged,recipe:starter,recovery,recovered}) {
  let source=structuredClone(project);
  const dialog=el(document.body,'dialog');dialog.id='lab-trade';
  dialog.setAttribute('aria-labelledby','lt-title');
  const header=el(dialog,'header',null,'lt-line');
  const heading=el(header,'div');
  el(heading,'small','STUDIO   /   '+project.name);
  el(heading,'h2','Parameter study').id='lt-title';
  const close=button(header,'Close',()=>dialog.close());close.id='lt-close';
  let worker=null,opening=false,mode='checkpoint',storageWarning='';
  const stop=(cancel=false)=>{worker?.terminate(cancel);worker=null;};
  dialog.onclose=()=>{stop();dialog.remove();};
  dialog.oncancel=e=>{if(opening)e.preventDefault();};
  let {inputs,outputs}=labTradeOptions(graph);
  const native=[...graph.objects.values()].filter(n=>n.record||n.point);
  if(!inputs.length&&(!native.length||!addField)) {
    el(dialog,'p','Insert a spacecraft or ground location, or create a calculation with an editable input in Analysis Workbench. Then reopen Parameter study.','lt-empty');
    dialog.showModal();return;
  }
  let draft=initial(graph,selected,{inputs,outputs}),editorDraft;
  const activeCoverage='coverage:'+(graph.items.get(selected)?.coverageId??project.activeCoverageId);
  let sweepId=graph.items.get(selected)?.definition?.sweep?selected:activeCoverage;
  let shellId=graph.items.get(selected)?.definition?selected:activeCoverage;
  const previous=recent.get(project.id);
  const layout=el(dialog,'div',null,'lt-layout');
  const editor=el(layout,'fieldset');
  const results=el(layout,'section');results.id='lt-results';
  const footer=el(dialog,'footer',null,'lt-line');
  const status=el(footer,'span');status.setAttribute('role','status');status.id='lt-status';
  const run=button(footer,'Run study',execute,'lt-primary');run.id='lt-run';
  const say=(message,error=false)=>{status.textContent=message;status.classList.toggle('lt-alert',error);};
  function handleError(error) {say(error.message,true);}
  function plan() {
    const dimensions=draft.dimensions.map(axis=>dimension(inputs.find(f=>match(f,axis)),axisText(axis)));
    return labTradePlan(graph,{...draft,dimensions});
  }
  function changed() {
    const picker=dialog.querySelector('.lt-provider');
    results.replaceChildren();
    run.disabled=false;
    if(!draft.metrics.length||!draft.dimensions.length){
      run.disabled=true;
      say(!draft.metrics.length?'Choose a field to measure.':'Choose an editable input to vary.');
      el(results,'small','Study setup');
      el(results,'h3',!draft.metrics.length?'What should each case measure?':'What should vary?');
      el(results,'p','Choose a field on an object or a pair, then select the statistic to compare. New fields are added to the scenario for reuse in reports and calculations.');
      if(picker){picker.open=true;results.append(picker);}
      if(!inputs.length)el(results,'p','Catalog elements are fixed. Use an editable copy to vary an orbit, or choose a field with parameters to vary.');
      return;
    }
    try {
      const {recipe,titles,unused,cases,experiment}=plan();
      const count=(recipe.method==='optimize'?'Up to ':'')+cases.length+' cases';
      say(count+' · '+samplingMethods[recipe.method]+(recipe.method==='grid'?'':' · Seed '+recipe.seed));
      el(results,'small','DESIGN REVIEW');
      el(results,'h3',count+' across '+recipe.dimensions.length+(recipe.dimensions.length===1?' input':' inputs'));
      workflowPanel(results,source,recipe,{keep:mode==='checkpoint'});
      const timing={...experiment.timing,series:experiment.series,count:cases.length};
      const {scalarSamples,eventProbes,nominalSamples}=seriesCost(source,timing);
      const {summaryMiB,ranking}=experiment.estimate;
      el(results,'p','Design '+experiment.revision.slice(0,12)+' · ~'+Math.ceil(summaryMiB).toLocaleString()+
        ' MiB of summaries · '+ranking+' ranking. Grid solves and worker buffers use additional memory.','lt-cost');
      if(nominalSamples)el(results,'p',[
        scalarSamples&&scalarSamples.toLocaleString()+' samples at '+timing.sampleSeconds+' s',
        eventProbes&&eventProbes.toLocaleString()+' event probes at '+timing.eventSeconds+' s'
      ].filter(Boolean).join(' · ')+'. Includes baseline. Gaps and event refinement change the actual work.','lt-cadence');
      if(summaryMiB>128||nominalSamples>24e6)
        el(results,'p','Large study. Leave progress saving on to resume after a pause. Final ranking retains all case summaries in memory.','lt-alert');
      for(const shell of recipe.shells??[]){
        const bound=key=>{
          const axis=recipe.dimensions.find(d=>d.node===shell.node&&d.key===key);
          return axis?.values?Math.max(...axis.values):axis?.max??shell[key];
        };
        const owner=graph.items.get(shell.node),base=shell.mode==='extend'?owner.members.length:0;
        const peak=base+bound('planes')*bound('perPlane');
        el(results,'p',owner.name+' · '+(base?base+' existing assets plus a generated shell':'Generated shell only')+
          '. Up to '+peak.toLocaleString()+' assets. About '+(peak/2048).toFixed(1)+' MiB of orbit records per case before propagation and coverage.'+
          (peak-base>MAX_SHELL_ASSETS?' This exceeds the project ID space.':''),peak-base>MAX_SHELL_ASSETS?'lt-alert':'');
      }
      const shape=el(results,'div',null,'lt-preview');
      for(const [i,axis] of recipe.dimensions.entries()) {
        el(shape,'label',titles['p'+i]);
        const levels=el(shape,'div');
        for(const value of axis.values??[axis.min,'…',axis.max]) {
          if(levels.children.length===8) {el(levels,'span','…');break;}
          el(levels,'span',fmt(value));
        }
      }
      el(results,'small','OBJECTIVES & LIMITS');
      recipe.metrics.forEach((m,i)=>{
        const verb=m.direction==='target'?'Target '+m.goal+' ± '+m.tolerance:m.direction==='min'?'Minimize':m.direction==='max'?'Maximize':'Monitor';
        const line=el(results,'div',null,'lt-review');
        el(line,'b',verb);el(line,'span',titles['m'+i]);
        if(m.relation)el(line,'b',metricLimits(m).map(c=>(c.relation==='gte'?'≥ ':'≤ ')+fmt(c.threshold)).join(' · '));
      });
      if(unused.length)el(results,'p','No path to a measured output from '+unused.join(', ')+'.','lt-alert');
      el(results,'p','Ranks feasible cases by Pareto front, then by objective order. Each measure requires '+recipe.minValid+'% valid time and at least one valid span.');
      const window=[project.start,project.end].map(t=>new Date(t).toISOString().slice(0,19).replace('T',' ')).join(' – ');
      el(results,'p',window+' UTC. Sampled extrema can miss short peaks. A smaller step resolves shorter events.');
      if(recipe.method!=='grid')el(results,'p',({latin:'Seeded, stratified draws on each axis.',correlated:'Uniform bounds with a Gaussian copula on the first two inputs. Sample correlation varies with seed and sample count.',
        optimize:'Bounded coordinate search prioritizes meeting all limits, then improves one objective. Local search can miss the global optimum. Search percentiles describe evaluated cases only.'})[recipe.method]??'Independent uniform draws with replacement.');
      el(results,'p',mode==='checkpoint'?'Runs on this device. Hide the study to keep working in this tab. The latest run is saved in this browser. Save the scenario before closing the tab to resume later.':'Runs on this device. Closing the study stops the calculation. Temporary runs do not replace saved progress.');
    } catch(error) {
      run.disabled=true;handleError(error);
      el(results,'h3','Check the study settings');
      el(results,'p',error.message);
    }
  }
  const roles=native.concat([...graph.objects.values()].filter(n=>n.type==='body'));
  const context=selected?graph.walk(selected):new Set();
  let owner=native.find(n=>context.has(n.id))?.id??native[0]?.id;
  let relative=native.find(n=>n.id!==owner&&context.has(n.id))?.id??native.find(n=>n.id!==owner)?.id??'';
  function providerPicker(){
    if(!addField||!owner)return;
    const box=el(editor,'details',null,'lt-provider');
    box.open=!outputs.length||!inputs.length;
    el(box,'summary','Browse data providers');
    const fields=el(box,'div',null,'lt-fields');
    const names=rows=>Object.fromEntries(rows.map(n=>[n.id,n.name]));
    const large=roles.length>1024;
    const current=id=>({[id]:graph.objects.get(id)?.name??'None'});
    const choicesFor=rows=>rows.map(n=>({text:n.name,value:n.id}));
    const a=control(fields,'Object',owner,large?current(owner):names(roles),value=>{
      owner=value;
      if(owner===relative)relative='';
      if(large)b.options[0]=new Option(current(relative)[relative],relative);
      else b.replaceChildren(...Object.entries(partners()).map(([k,v])=>new Option(v,k)));
      b.value=relative;refresh();
    });
    if(large)fieldSearch(fields,a,()=>choicesFor(roles));
    const partners=()=>({'':'None',...names(roles.filter(n=>n.id!==owner))});
    const b=control(fields,'Relative to',relative,large?current(relative):partners(),value=>{relative=value;refresh();});
    if(large)fieldSearch(fields,b,()=>[{text:'None',value:''},...choicesFor(roles.filter(n=>n.id!==owner))]);
    a.id='lt-owner';b.id='lt-relative';
    const choices=control(box,'Field','',{},describe);choices.id='lt-provider';
    const hint=el(box,'p'),bar=el(box,'div',null,'lt-line');
    const use=button(bar,'Add field & measure',()=>{
      try{
        const f=available.get(choices.value);
        if(!f)return;
        const lab=structuredClone(graph.lab),id=materialize(lab,f,graph);
        if(!f.node.id){
          const state=addField(lab);
          graph=state.graph;source=structuredClone(state.project);
          ({inputs,outputs}=labTradeOptions(graph,draft.shells));
        }
        const output=outputs.find(o=>o.node===id);
        if(!draft.dimensions.length&&inputs.length)draft.dimensions=initial(graph,id,{inputs,outputs}).dimensions;
        addMeasure(output);
      }catch(error){handleError(error);}
    });
    let available;
    function describe(){
      const field=available.get(choices.value);
      use.disabled=!field;
      use.textContent=field?.node.id?'Use existing field':'Add field & measure';
      hint.textContent=field?field.description:'Choose another object or partner.';
    }
    function refresh(){
      const builtins=fieldsFor(graph,owner,relative).filter(f=>f.key.startsWith('field:')||f.key.startsWith('property:'));
      available=new Map(builtins.map(f=>[f.key,f]));
      const groups=new Map();
      choices.replaceChildren();
      for(const f of builtins){
        if(!groups.has(f.group)){
          const group=el(choices,'optgroup');group.label=f.group;groups.set(f.group,group);
        }
        groups.get(f.group).append(new Option(f.node.name+(f.unit?' · '+f.unit:''),f.key));
      }
      describe();
    }
    refresh();
  }
  function addMeasure(field){
    const stats=Object.keys(field.stats);
    const stat=stats.find(k=>!draft.metrics.some(m=>match(m,field)&&k===m.stat));
    if(!stat){say('This field already has all its statistics in the study.',true);return;}
    draft.metrics.push({node:field.node,key:field.key,stat,direction:draft.metrics.length?null:'max'});
    edit();
    editor.querySelector('.lt-measure:last-child')?.scrollIntoView({block:'nearest'});
  }
  function loadArchive(original,study){
    const validated=archivedStudy(original,study);
    draft=labTradePlan(graph,study.recipe).recipe;
    edit();
    renderResults(results,validated,null,original,true);
    say(validated.rows.length+' cases · Archived values from file. Run study to evaluate the current scenario.');
  }
  function shellBuilder(){
    const current=draft.shells??[];
    const options=[...graph.items.values()].filter(n=>n.definition&&!current.some(s=>s.node===n.id));
    if(!options.length&&!current.length)return;
    const box=el(editor,'details',null,'lt-shell');
    box.open=!!current.length;
    el(box,'summary','Generate a constellation'+(current.length?' · '+current.length:''));
    if(options.length){
      if(!options.some(n=>n.id===shellId))shellId=options[0].id;
      const bar=el(box,'div',null,'lt-line');
      control(bar,'Coverage definition',shellId,Object.fromEntries(options.map(n=>[n.id,n.name])),id=>{shellId=id;}).id='lt-shell-source';
      button(bar,'+ Shell',()=>{
        if(draft.dimensions.some(a=>a.node===shellId&&a.key==='fleetSize')){
          say('Remove the first-N fleet input before generating a shell.',true);return;
        }
        const d=graph.items.get(shellId).definition;
        draft.shells=[...current,studyShell(shellId,d.sweep?.constellation)];
        edit();
      }).id='lt-shell-add';
    }
    for(const [i,shell] of current.entries()){
      const owner=graph.items.get(shell.node),{settings}=owner.definition;
      const bar=el(box,'div',null,'lt-line');
      const modes={extend:'Add to existing assets'};
      if(!settings.assets&&!settings.sensorId)modes.replace='Use shell only';
      control(bar,owner.name,shell.mode,modes,v=>{shell.mode=v;changed();}).id='lt-shell-mode-'+i;
      button(bar,'Remove',()=>{
        draft.shells=current.filter(s=>s!==shell);
        const valid=labTradeOptions(graph,draft.shells).inputs;
        draft.dimensions=draft.dimensions.filter(d=>valid.some(f=>match(f,d)));
        draft.metrics=draft.metrics.filter(m=>m.stat!=='parameter'||draft.dimensions.some(d=>match(d,m)));
        edit();
      }).title='Remove this shell and its shell-only inputs.';
      const fields=el(box,'div',null,'lt-fields');
      for(const f of inputs.filter(f=>f.node===shell.node&&f.shell)){
        const row=el(fields,'div',null,'lt-shell-value');
        const index=draft.dimensions.findIndex(a=>match(a,f));
        const c=control(row,PARAMETERS[f.key],shell[f.key],f.options,v=>{shell[f.key]=v;f.value=v;changed();});
        c.id='lt-shell-'+i+'-'+f.key;
        if(index>=0)c.disabled=true;
        const b=button(row,index>=0?'#'+(index+1):'+',()=>{
          if(index<0){
            draft.dimensions.push({node:f.node,key:f.key,text:levels(f)});edit();
          }
          editor.querySelector('#lt-levels-'+(index<0?draft.dimensions.length-1:index))?.focus();
        });
        b.title=index>=0?'Edit input '+(index+1):'Vary '+PARAMETERS[f.key];
        b.setAttribute('aria-label',b.title);
        b.disabled=index<0&&!Number.isFinite(f.value)&&!f.options;
      }
    }
    el(box,'p','Planes are equally spaced in RAAN. Phase offsets adjacent planes in mean anomaly. Use + to vary a setting. Orbit inputs for this definition apply to the shell. Original spacecraft remain in the scenario.');
  }
  function edit() {
    ({inputs,outputs}=labTradeOptions(graph,draft.shells));
    const offset=editor.scrollTop;
    editor.replaceChildren();
    const top=el(editor,'div',null,'lt-line lt-presets');
    if(packaged)button(top,'Packaged study',()=>{
      try{loadArchive(packaged.project,packaged.study);}catch(error){handleError(error);}
    }).id='lt-package';
    const sweeps=[...graph.items.values()].filter(n=>n.definition?.sweep);
    if(sweeps.length){
      if(!sweeps.some(n=>n.id===sweepId))sweepId=sweeps[0].id;
      const load=node=>{
        try{draft=coverageRecipe(graph,node);edit();}
        catch(error){handleError(error);}
      };
      const pick=sweeps.length>1?control(top,'Coverage definition',sweepId,
        Object.fromEntries(sweeps.map(n=>[n.id,n.name])),key=>{sweepId=key;}):null;
      if(pick)pick.id='lt-coverage-source';
      const use=button(top,'Use coverage sweep',()=>load(sweepId));
      use.id='lt-coverage';
      use.title='Replace the current draft with the saved coverage inputs, measures and limits'+(pick?'': ' from '+sweeps[0].name)+'.';
    }
    if(previous)button(top,'Last study',()=>{
      try{draft=labTradePlan(graph,previous).recipe;edit();}
      catch(error){handleError(error);}
    }).title='Restore the last successful setup in this scenario for this session. Run it again to update the results.';
    if(graph.objects.get('available')?.live&&graph.objects.get('gap-value')?.live){
      button(top,'Station service',()=>{draft=labTradePlan(graph,serviceStudy).recipe;edit();}).id='lt-service';
    }
    if(graph.objects.get('panel-charge')?.op==='battery'&&graph.objects.get('panel-watts')?.op==='solarPower') {
      button(top,'Battery sizing',()=>{
        draft=labTradePlan(graph,auroraSizing).recipe;
        edit();
      }).id='lt-sizing';
    }
    const file=el(top,'input');file.type='file';file.accept='.json';file.hidden=true;file.id='lt-file';
    file.onchange=async()=>{
      try {
        const f=file.files[0];if(!f)return;
        const json=await f.text(),raw=JSON.parse(json);
        const {recipe}=labTradePlan(graph,raw.study?.recipe??raw);
        if(!dialog.open||worker||opening)return;
        if(raw.study)loadArchive(importScenario(json),raw.study);
        else{draft=recipe;edit();}
      } catch(error) {handleError(error);}
      finally {file.value='';}
    };
    button(top,'Load recipe',()=>file.click()).title='Choose a recipe or a study package to review archived cases.';
    button(top,'Save recipe',()=>{
      try {download('component-study.json',JSON.stringify(plan().recipe,null,2),'application/json');}
      catch(error){handleError(error);}
    }).id='lt-recipe';
    checkpoint(source).then(saved=>{
      if(!top.isConnected||worker)return;
      const resume=reconnect;
      reconnect=false;
      if(!saved){
        if(resume){badge(project.id,'');say('Scenario inputs have changed. Restore the original settings to use the saved study.',true);}
        return;
      }
      if(saved.stale){
        say('An earlier version of this scenario has a study running. Pause it before starting a new study.',true);
        button(top,'Pause earlier study',()=>{pauseStudy(project.id);badge(project.id,'');edit();});
        return;
      }
      const active=studyRunning(project.id);
      const open=()=>{
        if(worker)return;
        try{draft=labTradePlan(graph,saved.recipe).recipe;mode='checkpoint';edit();execute(saved);}
        catch(e){handleError(e);}
      };
      if(resume||active){open();return;}
      button(top,(saved.complete?'Results':'Resume')+' · '+saved.rows.length+' cases',open).id='lt-recover';
      button(top,'Clear saved job',async()=>{
        try{await forgetCheckpoint(source);badge(project.id,'');edit();}catch(e){handleError(e);}
      }).title='Remove the latest study checkpoint from this browser.';
    }).catch(()=>{if(top.isConnected&&!worker)say('Browser storage unavailable. Progress is held only in this tab.',true);});
    const fields=el(editor,'div',null,'lt-fields');
    control(fields,'Sampling',draft.method,samplingMethods,v=>{
      draft.method=v;
      if(v!=='optimize')for(const m of draft.metrics)if(m.direction==='target')m.direction=null;
      if(v==='correlated')draft.rho??=.5;
      if(v==='grid') {
        if(!Number.isSafeInteger(draft.samples)||draft.samples<1)draft.samples=24;
        if(!Number.isInteger(draft.seed)||draft.seed<0||draft.seed>4294967295)draft.seed=42;
      }
      edit();
    }).id='lt-method';
    control(fields,'Execution',mode,{checkpoint:'Browser · keep progress',browser:'Browser · temporary'},v=>{mode=v;changed();}).id='lt-execution';
    if(draft.method==='correlated')control(fields,'Correlation · inputs 1 & 2',draft.rho,null,v=>{draft.rho=v;changed();}).id='lt-rho';
    const outputStep=control(fields,'Output step · s',draft.stepSeconds,null,v=>{
      draft.stepSeconds=v;searchStep.placeholder=Number.isFinite(v)?'Follow output · '+v:'Follow output';changed();
    });
    outputStep.id='lt-step';
    const searchStep=control(fields,'Event search · s',draft.eventStep??NaN,null,v=>{
      if(searchStep.value===''&&!searchStep.validity.badInput)delete draft.eventStep;
      else draft.eventStep=v;
      changed();
    });
    searchStep.id='lt-event-step';
    searchStep.placeholder='Follow output · '+draft.stepSeconds;
    searchStep.title='Clear to follow the output step. Controls event counts, durations and interval-restricted measurements. Coverage grids use their own timing.';
    for(const field of [outputStep,searchStep]){field.min='.1';field.max='86400';field.step='.001';}
    const validTime=control(fields,'Minimum valid time · %',draft.minValid??100,null,v=>{draft.minValid=v;changed();});
    validTime.id='lt-valid';
    validTime.title='For interval-restricted outputs, known time outside the gate is excluded. Missing samples and unknown availability count against validity.';
    control(fields,'Invalid cases',draft.continueOnError===false?'stop':'keep',{keep:'Exclude and explain',stop:'Stop study'},v=>{draft.continueOnError=v==='keep';changed();});
    draft.continueOnError??=true;
    if(draft.method!=='grid') {
      control(fields,draft.method==='optimize'?'Evaluation budget':'Draws',draft.samples,null,v=>{draft.samples=v;changed();}).id='lt-samples';
      control(fields,'Seed',draft.seed,null,v=>{draft.seed=v;changed();}).id='lt-seed';
    }
    shellBuilder();
    const axes=el(editor,'div',null,'lt-line');el(axes,'h3','Inputs');
    const used=new Set(draft.metrics.flatMap(m=>[...graph.walk(m.node)]));
    const available=inputs.filter(f=>!f.internal&&!draft.dimensions.some(axis=>match(f,axis)));
    const next=available.find(f=>used.has(f.node)&&graph.objects.get(f.node)?.record&&!draft.dimensions.some(axis=>axis.node===f.node))??
      available.find(f=>used.has(f.node))??available[0];
    if(next)button(axes,'+ Input',()=>{
      draft.dimensions.push({node:next.node,key:next.key,text:levels(next)});edit();
      editor.querySelector('#lt-levels-'+(draft.dimensions.length-1))?.focus();
    }).id='lt-add-input';
    el(editor,'p',draft.method==='grid'?'Separate levels with commas.':draft.method==='optimize'?'Use min..max or comma-separated levels. Choose one objective or several targets and optional limits.':'Enter min..max for a continuous range or a list for discrete draws.');
    draft.dimensions.forEach((axis,i)=>{
      const row=el(editor,'div',null,'lt-card lt-axis');
      const index=inputs.findIndex(f=>match(f,axis)),field=inputs[index];
      const pick=fieldPicker(row,'Input '+(i+1),inputs,index,v=>{
        const f=inputs[v];
        draft.dimensions[i]={node:f.node,key:f.key,text:levels(f)};
        for(const m of draft.metrics)if(m.stat==='parameter'&&match(m,axis)&&f.type==='number'){m.node=f.node;m.key=f.key;}
        edit();
      },f=>draft.dimensions.some(a=>match(a,f)));
      pick.title=field.label;
      if(draft.dimensions.length>1)button(row,'×',()=>{
        draft.dimensions.splice(i,1);
        draft.metrics=draft.metrics.filter(m=>m.stat!=='parameter'||!match(m,axis));edit();
      }).setAttribute('aria-label','Remove input '+(i+1));
      const limits=field.type==='select'?Object.keys(field.options).join(', '):
        [field.min!=null?'≥ '+field.min:'',field.max!=null?'≤ '+field.max:''].filter(Boolean).join('   ');
      const baseline=field.mixed?'Mixed · sets all selected orbits':field.shell?'Shell · '+field.value:'Current '+field.value;
      control(row,'Levels · '+baseline+(limits?' · '+limits:''),axisText(axis),null,v=>{
        axis.text=v;changed();
      }).id='lt-levels-'+i;
    });
    const head=el(editor,'div',null,'lt-line');head.hidden=!outputs.length;el(head,'h3','Measures');
    if(outputs.length)el(editor,'p','Link a report column to measure it here. Only numeric inputs varied in this study appear as input values.');
    const measures=[...outputs,...draft.dimensions.map(a=>inputs.find(f=>match(f,a))).filter(f=>f.type==='number')
      .map(f=>({node:f.node,key:f.key,label:'Input · '+f.label,unit:f.unit,stats:{parameter:'Input value'}}))];
    if(outputs.length)button(head,'+ Measure',()=>{
      const field=measures.find(f=>!draft.metrics.some(m=>match(m,f)))??measures[0];
      addMeasure(field);
    }).id='lt-add-measure';
    providerPicker();
    draft.metrics.forEach((m,i)=>{
      const row=el(editor,'div',null,'lt-card lt-measure');
      const index=measures.findIndex(f=>match(f,m)),field=measures[index];
      const pick=fieldPicker(row,'Measure '+(i+1),measures,index,v=>{
        const chosen=measures[v];
        Object.assign(m,{node:chosen.node,key:chosen.key,stat:Object.keys(chosen.stats)[0]});
        delete m.relation;delete m.threshold;delete m.limits;edit();
      });
      if(index<0)pick.selectedIndex=-1;
      if(draft.metrics.length>1)button(row,'×',()=>{draft.metrics.splice(i,1);edit();}).setAttribute('aria-label','Remove measure '+(i+1));
      const grid=el(row,'div',null,'lt-fields');
      if(field)pick.title=field.label;
      const statistic=control(grid,'Statistic',m.stat,field?.stats??{},v=>{
        if(measureUnit(field,v)!==measureUnit(field,m.stat)){delete m.threshold;delete m.limits;}
        m.stat=v;edit();
      });
      const objective=control(grid,'Objective',m.direction??'',{'':'Monitor',max:'Maximize',min:'Minimize',
        ...(draft.method==='optimize'&&m.stat!=='parameter'?{target:'Target value'}:{})},v=>{
        const redraw=v==='target'||m.direction==='target';
        m.direction=v||null;
        if(v==='target'){m.goal??=0;m.tolerance??=.01;}
        if(redraw)edit();else changed();
      });
      const relations={gte:'At least  ≥',lte:'At most  ≤'};
      control(grid,'Constraint',m.relation??'',{'':'No limit',...relations},v=>{
        if(!v&&m.limits?.length)Object.assign(m,m.limits.shift());
        else {m.relation=v||null;m.threshold??=0;}
        edit();
      });
      const unit=measureUnit(field,m.stat);
      if(m.direction==='target'){
        const suffix=unit?' · '+unit:'';
        control(grid,'Target'+suffix,m.goal,null,v=>{m.goal=v;changed();}).id='lt-goal-'+i;
        control(grid,'Tolerance'+suffix,m.tolerance,null,v=>{m.tolerance=v;changed();}).id='lt-tolerance-'+i;
      }
      if(m.relation){
        const suffix=unit?' · '+unit:'';
        control(grid,'Limit'+suffix,m.threshold??NaN,null,v=>{m.threshold=v;changed();}).id='lt-limit-'+i+'-0';
        for(const [j,limit] of (m.limits??[]).entries()){
          control(grid,'Constraint '+(j+2),limit.relation,{'':'Remove limit',...relations},v=>{
            if(v)limit.relation=v;else m.limits.splice(j,1);
            edit();
          });
          control(grid,'Limit '+(j+2)+suffix,limit.threshold,null,v=>{limit.threshold=v;changed();}).id='lt-limit-'+i+'-'+(j+1);
        }
        button(grid,'+ Limit',()=>{
          (m.limits??=[]).push({relation:m.relation==='gte'?'lte':'gte',threshold:m.threshold??0});
          edit();
          editor.querySelector('#lt-limit-'+i+'-'+m.limits.length)?.select();
        },'lt-extra-limit').id='lt-add-limit-'+i;
      }
      const type=graph.objects.get(m.node)?.type;
      const reason=!field?'This measure is unavailable. Choose another field or restore its input.':
        field.coverage&&['fuelUsedKg','minReserveKg'].includes(m.stat)?
          'Counts each spacecraft once through the coverage window end. Every asset needs a mission sequence with propellant data.':
        field.coverage?'Coverage statistics use the period in the coverage definition.':
        m.stat==='parameter'?'An input has one value per case. Target values require a calculated output.':
        type==='vector'?'Statistics use vector magnitude. For X, Y or Z, select a scalar component.':
        ['condition','interval'].includes(type)?'Events use time and count statistics. Choose a scalar for numeric extrema.':'';
      if(reason){
        const help=el(grid,'p',reason);
        help.id='lt-measure-help-'+i;help.style.gridColumn='1 / -1';help.style.margin='0';
        for(const c of [pick,statistic,objective])c.setAttribute('aria-describedby',help.id);
      }
    });
    changed();editor.scrollTop=offset;editorDraft?.touch();
  }
  function finish() {
    stop();editor.disabled=false;run.textContent='Run study';
    close.textContent='Close';
    edit();
  }
  async function activateCase(recipe,row,time) {
    if(opening||worker)return;
    opening=true;editor.disabled=run.disabled=close.disabled=true;
    say('Opening a new scenario…');
    try {
      const next=labTradeProject(source,recipe,row.index,await import('/assets/satellite.mjs'),row.parameters);
      if(time!=null)next.time=time;
      await activate(next);
      dialog.close();
    } catch(error) {handleError(error);}
    finally {opening=false;editor.disabled=run.disabled=close.disabled=false;}
  }
  function execute(saved) {
    if(worker){stop(true);finish();say(mode==='checkpoint'?'Paused. Resume to continue from the last saved case.':'Study stopped.');return;}
    try {
      const {recipe,cases}=plan();
      editor.disabled=true;run.textContent=mode==='checkpoint'?'Pause':'Stop';
      close.textContent=mode==='checkpoint'?'Hide study':'Stop & close';
      storageWarning='';
      results.replaceChildren();
      el(results,'h3','Evaluating '+cases.length+' cases');
      const progress=el(results,'progress');progress.max=1;progress.value=0;
      say('Preparing study on this device…');
      const workflow={policy:getCompute(),keep:mode==='checkpoint'};
      workflowPanel(results,source,recipe,workflow);
      const job=startStudy(source,recipe,cases.length,mode,saved?.signature?saved:null,data=>{
        if(job!==worker)return;
        if(data.warning){storageWarning=' · '+data.warning;say(data.warning,true);return;}
        if(data.progress!=null) {
          progress.value=data.progress;
          say('Evaluated '+Math.round(data.progress*cases.length)+' of '+cases.length+' on this device'+storageWarning);
          return;
        }
        finish();
        if(data.stopped){changed();say(data.paused?'Paused. Resume to continue from the last saved case.':'Study stopped.');return;}
        if(data.error){changed();say(data.error,true);return;}
        const result=data.result;
        recent.delete(project.id);recent.set(project.id,recipe);
        if(recent.size>12)recent.delete(recent.keys().next().value);
        renderResults(results,result,(row,time)=>activateCase(recipe,row,time),source,false,(stepSeconds,eventStep)=>{
          draft={...structuredClone(recipe),stepSeconds,eventStep};
          edit();
          editor.querySelector('#lt-event-step').focus();
          say('Checked timing applied to draft · Review, then run or save.');
        },workflow);
        button(results.querySelector('.lt-line'),'Save package · includes private data',()=>{
          try{
            const file=JSON.parse(exportScenario(source,{includePrivate:true}));
            file.study={version:1,recipe,result,createdUtc:new Date().toISOString()};
            const json=JSON.stringify(file);
            download('studio-study-package.json',json,'application/json');
          }catch(e){handleError(e);}
        }).title='Includes private locations, data, scenario, recipe, and results. Open as a scenario or load as a study recipe.';
        say(result.rows.length+' cases · '+samplingMethods[recipe.method]+(recipe.method==='grid'?'':' · Seed '+recipe.seed)+storageWarning);
        if(matchMedia('(max-width:845px)').matches)results.scrollIntoView({block:'start'});
        else results.scrollTop=0;
      },badge,workflow.policy);
      worker=job;
    } catch(error) {finish();changed();handleError(error);}
  }
  if(recovered){
    draft=structuredClone(recovered.data.draft);
    sweepId=recovered.data.sweepId;shellId=recovered.data.shellId;
    edit();
  }else if(starter){
    try{draft=labTradePlan(graph,starter).recipe;edit();}
    catch(error){edit();handleError(error);}
  }else if(packaged?.initial&&!reconnect){
    packaged.initial=false;
    try{loadArchive(packaged.project,packaged.study);}
    catch(error){edit();handleError(error);}
  }else edit();
  editorDraft=recovery?.track('study','Parameter study',editor,()=>({draft,sweepId,shellId}),recovered);
  dialog.showModal();
}
