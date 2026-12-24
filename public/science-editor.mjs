// One authoring surface for human and agent-authored definitions. Never execute
// a definition when selecting it, restoring a view or opening a project.
import {createAutomationSession} from './automation-session.mjs';
import {fitData,fitExample} from './science-contract.mjs';
import {definitionOf} from './science-model.mjs';
import {scienceDigest} from './science-digest.mjs';
import {scienceResults} from './science-results.mjs';
import {scienceDependencies} from './science-dependencies.mjs';
import {scienceResources,showEstimate} from './science-resources.mjs';
import {initialStudy,studyEditor} from './science-study-editor.mjs';
import {sciencePlanEditor} from './science-plan-editor.mjs';
import {packageEditor,packageExample,projectPackages,importPanel,downloadTemplate} from './science-package-editor.mjs';
import {evidenceEditor} from './science-evidence-editor.mjs';
import {scienceCodeEditor} from './science-code-editor.mjs';
import {scienceFigureEditor} from './science-figure-editor.mjs';
import {scienceExchangePanel} from './science-exchange-panel.mjs';
import {templates,saveTemplate,forgetTemplate} from './science-library.mjs';

const pretty=value=>JSON.stringify(value,null,2);
const options=list=>list.map(x=>[x,x]);
const defaults=()=>({id:'analysis',name:'New analysis',version:1,engine:'python',packages:['numpy'],
  parameters:[],inputs:[],outputs:[{id:'mean',kind:'scalar',columns:[{id:'value',unit:'1'}]}],
  source:'import numpy as np\n\ndef analyze(inputs, parameters):\n    values = column(inputs["data"], "value")\n    return {"mean": np.nanmean(values)}'});
function unique(id,items){
  let name=id,i=1;
  while(items.some(x=>x.id===name))name=id+(++i);
  return name;
}
const sampleAnalysis=()=>({...defaults(),inputs:[{id:'data'}]});
const editTabs=['Definition','Plan','Results','Figures','Exchange','Dependencies','Execution','Library'];
function caseCount(input,label,min){
  const value=input.value.trim();
  const n=Number(value);
  if(!/^\d+$/.test(value)||!Number.isSafeInteger(n)||n<min){
    input.focus();
    throw Error(label+' must be a whole number of at least '+min+' cases, or blank to turn it off.');
  }
  return n;
}

// Drafts are browser-local forms, not part of an exported project or the
// automation session. In particular no job, run data or consent is recovered.
const transientDrafts=new Map();
export function editorDrafts(projectId,storage=()=>localStorage){
  const prefix='nebula.science.draft.v1:'+encodeURIComponent(projectId)+':';
  const key=id=>prefix+(id??'@new'),last=prefix+'@last';
  const get=k=>{
    if(transientDrafts.has(k))return transientDrafts.get(k);
    try{return storage().getItem(k)}catch{return null}
  };
  const set=(k,value)=>{
    try{
      if(value===null)storage().removeItem(k);else storage().setItem(k,value);
      transientDrafts.delete(k);
      return true;
    }catch{
      // Private browsing or a full quota can still support closing and
      // reopening this editor without leaving the page.
      transientDrafts.set(k,value);return false;
    }
  };
  return {
    last(){const id=get(last);return id==='@new'?null:id??undefined},
    save(id,{baseline,definition,form}){
      const data=JSON.stringify({version:1,baseline,definition,form});
      const durable=set(key(id),data);
      return set(last,id??'@new')&&durable;
    },
    read(id){
      try{
        const saved=JSON.parse(get(key(id)));
        if(saved?.version===1&&saved.form&&saved.definition&&Array.isArray(saved.definition.inputs)&&
          Array.isArray(saved.definition.outputs)&&Array.isArray(saved.definition.parameters))
          return saved;
      }catch{ /* Damaged local form. The saved project is still usable. */ }
    },
    clear(id){
      set(key(id),null);
      if(get(last)===(id??'@new'))set(last,null);
    }
  };
}

export function resourceDefaults({seconds='',memory='',output=''}){
  const result={};
  for(const [value,unit,key,label] of [[seconds,1000,'timeoutMs','Seconds'],[memory,1,'memoryMiB','Memory'],[output,1048576,'outputBytes','Output']]){
    if(!value.trim())continue;
    const n=Number(value)*unit;
    if(!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n))||Math.round(n)<1||(unit===1&&!Number.isInteger(n)))
      throw Error(label+' must be a positive '+(unit===1?'integer':'number')+' or blank for automatic limits.');
    result[key]=Math.round(n);
  }
  return result;
}

export async function openScience(ctx,target){
  const prior=ctx.openTools().find(v=>v.id==='science');
  const route=target&&typeof target==='object'&&!Array.isArray(target);
  if(prior)return prior.activate(target);
  const {el}=ctx,w=ctx.windowFor('science','Custom Analysis','wide');
  const root=w.body;
  root.classList.add('science');
  const nav=el(root,'div','','sci-tabs');
  const bar=el(root,'div','','sci-bar');
  const body=el(root,'div','','sci-main');
  const actions=el(root,'div','','sci-actions');
  const progress=el(root,'progress');
  progress.max=1;progress.hidden=true;
  const notice=(text,error=false)=>{w.notice.textContent=text;w.notice.classList.toggle('error',error)};
  const safe=fn=>async(...args)=>{
    try{return await fn(...args)}catch(e){notice(e.message,true)}
  };
  const button=(host,label,fn,cls)=>ctx.btn(host,label,safe(fn),cls);
  const row=host=>el(host,'div','','sci-row');
  const select=(host,label,values,value)=>ctx.select(host,label,label,Object.fromEntries(values),value);
  const field=(host,label,value,type='text')=>ctx.input(host,label,label,value??'',type,{required:false});
  const section=(host,title,open=false)=>{
    const box=el(host,'details');el(box,'summary',title);box.open=open;return box;
  };
  const area=(host,label,value,lines=7)=>{
    const input=el(host,'textarea');input.setAttribute('aria-label',label);
    input.spellcheck=false;input.rows=lines;input.value=value;
    return input;
  };
  const parse=(input,label)=>{
    try{return JSON.parse(input.value)}catch(e){input.focus();throw Error(label+' · '+e.message)}
  };
  let active='Definition',draft,read,dirty=false,changed=false,session,applying=false,closed=false,running=false;
  let activeJob,baseId,original,form,capture,refreshSession,writeTargets,timer,closePanel,invalidateEstimate;
  const projectId=ctx.project.id,drafts=editorDrafts(projectId);
  const model=()=>ctx.project.science??{datasets:[],definitions:[],runs:[]};
  // The ID field is editable. A tab change must never rebind the draft to
  // another analyst's definition merely because its ID was typed in.
  const latest=()=>model().definitions.find(d=>d.id===baseId);
  function checkOriginal(){
    if(changed||scienceDigest(latest()??null)!==original)throw Error('This definition changed elsewhere. Reload it or keep a copy.');
  }
  function remember(){
    clearTimeout(timer);
    if(!dirty||closed)return;
    capture?.();
    if(!drafts.save(baseId,{baseline:original,definition:draft,form}))
      notice('Browser storage is unavailable. This draft will survive closing the editor only until this page reloads.',true);
  }
  function discard(){
    clearTimeout(timer);
    drafts.clear(baseId);
    dirty=changed=false;
  }
  function edit(){
    invalidateEstimate?.();
    dirty=true;
    clearTimeout(timer);timer=setTimeout(remember,250);
    notice(changed?'Definition changed. Reload it or save the draft as a copy.':'Unsaved definition · local draft');
  }
  function start(){
    session=createAutomationSession({initial:ctx.snapshot(),grants:['read','run','write','export'],live:{
      mode:'live',read:()=>({}),follow:()=>false,
      subscribe(listener){refreshSession=listener;return ()=>{refreshSession=null}},
      async apply(next,{guard,scienceOnly}){
        guard();
        if(closed||ctx.project.id!==projectId)throw Error('Editor closed or scenario changed.');
        if(!writeTargets?.length)throw Error('No pending editor change.');
        applying=true;
        try{
          // A link refresh commits both refreshed Workbench channels and
          // producer runs in one undoable edit. Preserve unrelated UI state.
          const fresh={...ctx.snapshot()};
          for(const key of writeTargets)fresh[key]=next[key];
          await ctx.change(fresh,ctx.selected,'Custom analysis',{scienceOnly:scienceOnly&&writeTargets.length===1&&writeTargets[0]==='science'});
          return ctx.snapshot();
        }finally{applying=false}
      }
    }});
  }
  function actionError(error,fallback){
    let message=error?.message??fallback;
    if(error?.code==='STALE_LINK'&&!message.includes('Dependencies'))message+=' Open Dependencies and refresh the affected links.';
    return Object.assign(Error(message),{code:error?.code,path:error?.path,hint:error?.hint});
  }
  async function sessionCall(args,name='of_custom',write=false,options={}){
    const revision=session.inspectLocal(false).revision;
    if(write&&writeTargets)throw Error('A previous editor change is still being applied.');
    if(write)writeTargets=name==='of_publish'||['link','detach'].includes(args.mode)?['lab']:
      ['retain','batch'].includes(args.mode)?['lab','science']:args.mode==='purge'?[]:['science'];
    try{
      const reply=await session.call(name,write?{revision,...args}:args,options);
      if(!reply.ok)throw actionError(reply.error);
      return reply.data;
    }finally{if(write)writeTargets=null}
  }
  const commitEdit=args=>sessionCall({...args,commit:true},'of_custom',true);
  async function finish(args){
    const {id:job}=await sessionCall(args);
    activeJob=job;
    try{
      for(;;){
        const status=await sessionCall({job,timeoutMs:250},'of_wait');
        if(status.state==='complete')return job;
        if(status.state!=='running'){
          await sessionCall({job,action:'forget'},'of_job').catch(()=>{});
          throw actionError(status.error,'Calculation '+status.state);
        }
        progress.value=status.progress;
        notice((status.stage??'Computing')+' · '+Math.floor(status.progress*100)+'%');
      }
    }finally{activeJob=null}
  }
  const cancel=button(root,'Cancel calculation',()=>activeJob&&sessionCall({job:activeJob,action:'cancel'},'of_job'));
  cancel.hidden=true;
  function busy(value){
    running=value;
    progress.hidden=cancel.hidden=!value;
    for(const item of [nav,bar,body,actions])item.inert=value;
    if(value){progress.value=0;notice('Checking inputs…')}
  }
  async function debug(definition,settings){
    if(running||writeTargets)throw Error('Another operation is in progress.');
    busy(true);
    let job;
    const forget=()=>job&&!closed&&sessionCall({job,action:'forget'},'of_job').catch(()=>{});
    try{
      job=await finish({mode:'debug',definition,debug:settings});
      return {page:offset=>sessionCall({job,offset,count:50},'of_results'),forget};
    }catch(e){await forget();throw e}
    finally{busy(false)}
  }
  async function run(args){
    if(running)return;
    busy(true);
    let job;
    try{
      job=await finish({mode:'run',...args});
      const retain={mode:'retain',job,allowHistorical:!!args.runId};
      const cached=args.refresh?(await sessionCall(retain)).preview:undefined;
      if(cached?.runs.length&&!cached.refreshed?.length&&cached.runs.every(r=>model().runs.some(v=>v.id===r.id))){
        ui.viewRun(cached.runs.at(-1).id);
        notice('Reused the matching saved result. No new run or approval was needed.');
        return;
      }
      const {preview}=await commitEdit(retain);
      const result=preview.runs.at(-1);
      if(result)ui.selected='run:'+result.id;
      render(args.mode==='refresh'||!result?'Dependencies':'Results');
      notice((preview.refreshed?.length?'Refreshed live links · ':'')+
        'Retained '+preview.runs.length+' run'+(preview.runs.length===1?'':'s')+
        (result?' · '+result.validation.replaceAll('-',' '):'')+' · Save the scenario to keep it.');
    }catch(error){
      if(active==='Execution'&&!closed)render('Execution');
      throw error;
    }finally{
      if(job&&!closed)await sessionCall({job,action:'forget'},'of_job').catch(()=>{});
      busy(false);
    }
  }
  const ui={ctx,body,button,field,select,row,safe,sessionCall,run,debug,notice,load,section,area,minimize:w.minimize,
    revision:()=>session.inspectLocal(false).revision,openTab:render,
    uploadScience:(file,signal)=>session.uploadScience(file,signal),download:(descriptor,signal)=>session.download(descriptor,signal),
    editChecks(record,current){
      const d=current&&model().definitions.find(d=>d.id===record.analysis);
      if(d)load(d);else load(record.definition,true,record);
      if(active==='Definition')ui.focusChecks?.();
    },
    afterPlan(id){
      if(closed)return;
      if(!dirty)load(model().definitions.find(d=>d.id===id)??latest()??model().definitions[0]);
      else if(scienceDigest(latest()??null)!==original)changed=true;
      render('Plan');
      return changed;
    },
    viewRun:id=>{ui.selected='run:'+id;render('Results')},
    open:args=>finish({mode:'open',...args})};
  function load(definition,copy=false,run,resumeId){
    if(writeTargets||running)return;
    remember();
    const existing=model().definitions.find(d=>d.id===definition?.id);
    // Inspecting an earlier source must not rebind it to a newer definition.
    if(run&&(!existing||scienceDigest(existing)!==scienceDigest(definition)))copy=true;
    if(copy&&drafts.read(null)){
      if(!confirm('Replace your unsaved new analysis with this copy?'))return;
      drafts.clear(null);
    }
    baseId=copy?undefined:resumeId??existing?.id;
    ui.graphFocus=baseId?'analysis:'+baseId:undefined;
    ui.executionId=baseId;
    ui.packageId=undefined;
    ui.figureSource=undefined;
    const recovered=copy||run?null:drafts.read(baseId);
    draft=recovered?.definition??structuredClone(definition??sampleAnalysis());
    if(!recovered&&(copy||!definition))draft.id=unique(draft.id,model().definitions);
    if(run)for(const p of draft.parameters)if(Object.hasOwn(run.parameters,p.id))p.value=run.parameters[p.id];
    const shown=run??model().runs.findLast(r=>r.analysis===baseId);
    ui.selected=shown?'run:'+shown.id:undefined;
    original=recovered?.baseline??scienceDigest(latest()??null);
    dirty=!!recovered;
    changed=original!==scienceDigest(latest()??null);
    form=recovered?.form??(run?.study?{study:pretty(run.study)}:null);
    render('Definition');
    if(recovered&&!changed)notice('Recovered local draft. Review and save when ready. Nothing ran.');
  }
  function reload(){
    if(dirty&&!confirm('Discard this local draft and reload the saved definition?'))return;
    discard();load(latest());
    notice('Loaded the saved definition.');
  }
  function showConflict(){
    notice('This analysis was edited elsewhere. Your draft is preserved.',true);
    if(bar.querySelector('.sci-conflict'))return;
    button(bar,'Reload latest',reload,'sci-conflict');
    button(bar,'Keep as copy',()=>{
      if(drafts.read(null)&&!confirm('Replace your unsaved new analysis with this copy?'))return;
      capture?.();discard();
      draft.id=unique(draft.id,model().definitions);
      baseId=undefined;original=scienceDigest(null);
      render('Definition');edit();remember();notice('Draft copied. Verify inputs before saving.');
    },'sci-conflict');
  }
  function render(tab){
    closePanel?.();closePanel=undefined;
    // Never parse unfinished text just to change views.
    if(active==='Definition'&&tab!=='Definition')remember();
    read=capture=invalidateEstimate=undefined;active=tab;body.oninput=null;
    for(const b of nav.children)b.setAttribute('aria-pressed',String(b.textContent===tab));
    for(const node of [bar,body,actions])node.replaceChildren();
    body.scrollTop=0;
    if(tab==='Definition')editor();
    else if(tab==='Plan')closePanel=sciencePlanEditor(ui);
    else if(tab==='Figures')closePanel=scienceFigureEditor(ui);
    else if(tab==='Exchange')closePanel=scienceExchangePanel(ui);
    else if(tab==='Results')scienceResults(ui);
    else if(tab==='Dependencies')closePanel=scienceDependencies(ui);
    else if(tab==='Execution')closePanel=scienceResources(ui);
    else library();
    if(changed)showConflict();
  }
  function library(){
    projectPackages(ui);
    el(body,'h3','Reusable analyses');
    el(body,'p','Templates keep source, definitions and default settings on this device. Review bindings in the destination project. No data pages or permissions travel with a template.');
    let list=[];
    try{list=templates()}catch(e){notice('Local templates unavailable · '+e.message,true)}
    if(!list.length)el(body,'p','Use Save template on a definition to keep a reusable copy.');
    for(const t of list){
      const box=section(body,t.definition.name+' · '+t.digest.slice(0,10));
      el(box,'pre',pretty(t.definition));
      const line=row(box);
      button(line,'Use as new analysis',()=>load(t.definition,true));
      button(line,'Export template',()=>downloadTemplate(t.definition));
      button(line,'Remove template',()=>{if(confirm('Remove this local template?')){forgetTemplate(t.digest);libraryRefresh()}});
    }
    function libraryRefresh(){render('Library')}
    importPanel(ui);
  }
  function editor(){
    const d=draft;
    const {definitions,datasets}=model();
    const saved=latest();
    const picker=select(bar,'Analysis',[...definitions.map(x=>[x.id,x.name]),...(!saved?[['',d.name]]:[])],saved?.id??'');
    picker.onchange=()=>{load(model().definitions.find(x=>x.id===picker.value));picker.value=baseId??''};
    button(bar,'New',()=>load());
    button(bar,'Discard draft',reload);
    const example=async packaged=>{
      remember();
      if(drafts.read(null)&&!confirm('Replace your unsaved new analysis with the example?'))return;
      const test=packaged?packageExample():fitExample(),id=unique('sample',model().datasets);
      test.inputs[0].dataset=id;
      await commitEdit({mode:'capture',id,dataset:fitData()});
      drafts.clear(null);if(!baseId)dirty=false;
      load(test,true);
      if(packaged)edit();
      notice(packaged?'Review the sample module. Choose Lock environment under Reusable package, then Save.':
        'Five sample observations captured. Review the script and choose Save & run.');
    };
    button(bar,'Fit example',()=>example(false));
    button(bar,'Package example',()=>example(true));
    const title=row(body);
    const name=field(title,'Name',d.name),id=field(title,'ID',d.id);
    const engine=select(title,'Engine',[['transform','Native transform'],['python','Python · local'],['external','External SDK']],d.engine);
    const python=d.engine!=='transform';
    const policy=select(title,'Failed input checks',[['block','Block run'],['warn','Warn and continue'],['allow','Continue without warning']],d.failurePolicy??'warn');
    body.oninput=edit;
    const inputs=section(body,'Inputs & dependencies',true);
    const bindings=structuredClone(d.inputs??[]);
    const sources=[...datasets.map(f=>['d:'+f.id,'Dataset · '+f.name]),
      ...definitions.filter(x=>x.id!==baseId).flatMap(x=>x.outputs.map(o=>['a:'+x.id+':'+o.id,x.name+' → '+o.id])),
      ...[...ctx.graph.items.values()].filter(x=>x.op||['report','grid'].includes(x.type)).map(x=>['q:'+x.id,(x.name??x.id)+' · '+x.id])];
    const bindingsHost=el(inputs,'div');
    const search=field(inputs,'Search quantities, datasets and outputs','','search');
    search.addEventListener('input',e=>{e.stopPropagation();updateChoices()});
    const addLine=row(inputs);
    const source=select(addLine,'Available source',[]);
    function updateChoices(){
      const words=search.value.trim().toLowerCase().split(/\s+/);
      const matched=sources.filter(pair=>words.every(word=>pair.join(' ').toLowerCase().includes(word)));
      source.replaceChildren(...matched.slice(0,100).map(([key,text])=>new Option(text,key)));
      if(!matched.length)source.add(new Option('No matching source',''));
      if(matched.length>100)source.add(new Option('Refine search for '+(matched.length-100)+' more',''));
    }
    updateChoices();
    button(addLine,'Bind input',()=>{
      const [kind,key,...rest]=source.value.split(':');
      if(!key)throw Error('Choose a source first.');
      const whole=[key,...rest].join(':');
      const item=bindings.find(x=>!x.request&&!x.analysis&&!x.dataset)??{id:unique('data',bindings)};
      if(kind==='q')item.request={id:whole};
      else if(kind==='d')item.dataset=whole;
      else Object.assign(item,{analysis:key,output:rest.join(':')});
      if(!bindings.includes(item))bindings.push(item);
      renderBindings();edit();
    });
    function renderBindings(){
      bindingsHost.replaceChildren();
      if(!bindings.length)el(bindingsHost,'small','No inputs selected. Only the data you bind here can reach a script.');
      for(const [i,p] of bindings.entries()){
        const line=row(bindingsHost);
        const port=field(line,'Input name',p.id);
        port.oninput=()=>p.id=port.value;
        const key=p.request?'q:'+p.request.id:p.dataset?'d:'+p.dataset:'a:'+p.analysis+':'+p.output;
        const label=sources.find(v=>v[0]===key)?.[1]??'Unbound · choose a source';
        el(line,'span',label,'sci-source');
        const cols=field(line,'Columns · blank for all',p.columns?.join(', '));
        cols.oninput=()=>{
          const list=cols.value.split(',').map(v=>v.trim()).filter(Boolean);
          if(list.length)p.columns=list;else delete p.columns;
        };
        button(line,'Remove',()=>{bindings.splice(i,1);renderBindings();edit()});
        const file=model().files?.[datasets.find(f=>f.id===p.dataset)?.digest];
        if(file)el(bindingsHost,'small',file.table.columns.map(c=>[c.id,c.unit,c.frame].filter(Boolean).join(' ')).join('  ·  '));
        if(file?.axes||p.analysis||p.includeAxes){
          const field=el(bindingsHost,'label','Include coordinate axes');
          const box=el(field,'input');box.type='checkbox';box.checked=!!p.includeAxes;
          box.onchange=()=>{if(box.checked)p.includeAxes=true;else delete p.includeAxes};
        }
      }
    }
    renderBindings();
    let pendingBindings=form?.bindingText!==undefined;
    const bindAdvanced=section(inputs,'Edit request, units or frames',pendingBindings);
    const raw=area(bindAdvanced,'Input bindings',form?.bindingText??pretty(bindings));
    raw.oninput=()=>{pendingBindings=true};
    bindAdvanced.ontoggle=()=>{if(bindAdvanced.open&&!pendingBindings)raw.value=pretty(bindings)};
    button(bindAdvanced,'Apply bindings',()=>{
      const items=parse(raw,'Inputs');
      if(!Array.isArray(items)||items.some(p=>!p||typeof p.id!=='string'||(p.columns&&!Array.isArray(p.columns))))
        throw Error('Enter an array of inputs with an ID for each one.');
      pendingBindings=false;
      bindings.splice(0,bindings.length,...items);renderBindings();bindAdvanced.open=false;edit();
    });
    button(bindAdvanced,'Reset binding text',()=>{pendingBindings=false;raw.value=pretty(bindings);edit()});
    const params=section(body,'Parameters',!!d.parameters?.length);
    const controls=row(params),values=structuredClone(d.parameters??[]);
    for(const p of values){
      const label=(p.name??p.id)+(p.unit?' · '+p.unit:'');
      const choices=p.options??(p.type==='boolean'?[true,false]:null);
      if(choices){
        const input=select(controls,label,choices.map((v,i)=>[String(i),String(v)]),String(choices.indexOf(p.value)));
        input.onchange=()=>p.value=choices[+input.value];
      }else{
        const input=field(controls,label,p.value,p.type==='string'?'text':'number');
        if(p.type==='integer')input.step=1;
        if(p.min!=null)input.min=p.min;
        if(p.max!=null)input.max=p.max;
        input.oninput=()=>p.value=input.type==='number'?input.valueAsNumber:input.value;
      }
    }
    let pendingParameters=form?.parameterText!==undefined;
    const design=section(params,'Edit parameter definitions',pendingParameters);
    if(pendingParameters)params.open=true;
    const types=area(design,'Parameter definitions',form?.parameterText??pretty(values));
    types.oninput=()=>{pendingParameters=true};
    design.ontoggle=()=>{if(design.open&&!pendingParameters)types.value=pretty(values)};
    button(design,'Build controls',()=>{
      const items=parse(types,'Parameters');
      if(!Array.isArray(items)||items.some(p=>!p||typeof p.id!=='string'||(p.options&&!Array.isArray(p.options))))
        throw Error('Enter an array of parameters with an ID for each one.');
      pendingParameters=false;design.open=false;capture();
      draft.parameters=items;edit();render('Definition');
    });
    button(design,'Reset parameter text',()=>{pendingParameters=false;types.value=pretty(values);edit()});
    const program=section(body,python?'Python source':'Transform specification',true);
    if(python)el(program,'small','Define analyze(inputs, parameters). With NumPy, column(inputs["data"], "value") returns numeric data with gaps as NaN. Return a dictionary keyed by output ID.');
    const coding=scienceCodeEditor(ui,{program,definition:d,form:form?.editor,
      value:form?.code??(python?d.source:pretty(d.spec)),edit,read:()=>read(),
      symbols:()=>({inputs:bindings,parameters:values,outputs:outputSchema(),modules:pkg?.draft()?.data?.modules}),
      moduleLine:(id,line)=>pkg?.focusModule(id,line)});
    closePanel=coding.dispose;
    const code=coding.input;
    ui.focusSource=coding.jump;
    const env=row(program);
    const packages=python&&field(env,'Packages',form?.packages??(d.packages??[]).join(', '));
    const mode=python&&select(env,'Execution',[['batch','Whole input'],['stream','Stream pages']],d.mode??'batch');
    const seed=field(env,'Seed',form?.seed??d.seed??0,'number');
    let vector;
    if(d.engine==='python'){
      const rules=el(program,'div');
      vector=field(row(rules),'Cases per vector batch',form?.vector??d.vectorBatch);
      vector.inputMode='numeric';vector.placeholder='Off';
      el(rules,'small','For independent cases, choose 2 or more. Each parameter is a list aligned to __caseIndices and __caseSeeds. Return one row per case. A single run uses one-element lists.');
      mode.onchange=()=>{rules.hidden=mode.value!=='batch'};
      mode.onchange();
    }
    const outputs=area(section(body,'Output schema',form?.outputsOpen),'Output schema',form?.outputs??pretty(d.outputs));
    const checksBox=section(body,'Numerical checks',form?.checksOpen);
    el(checksBox,'small','Single-row checks · select an output, column, expected value and optional tolerances.');
    const checks=area(checksBox,'Numerical checks',form?.checks??pretty(d.checks??[]));
    const outputSchema=()=>{try{return JSON.parse(outputs.value)}catch{return d.outputs}};
    const evidence=evidenceEditor(ui,{host:checksBox,definition:d,recovery:form?.evidence,
      read:()=>read(),outputs:outputSchema,edit});
    ui.focusChecks=()=>{checksBox.open=true;checksBox.scrollIntoView?.({block:'start'})};
    const pkg=d.engine==='external'?null:packageEditor(ui,{parent:body,definition:d,values,edit,
      recovery:form?.library,read:opts=>read(opts),checks:()=>checks.value,
      outputs:outputSchema});
    coding.start();
    const limits=d.defaults?.limits??{};
    const resources=section(body,'Resource limits',form?.resourcesOpen);
    const line=row(resources);
    const timeout=field(line,'Seconds',form?.seconds??(limits.timeoutMs?limits.timeoutMs/1000:''));
    timeout.placeholder='60 / 600 for studies';
    const memory=field(line,'Memory (MiB)',form?.memory??limits.memoryMiB);
    memory.placeholder='Device budget';
    const cap=field(line,'Output (MiB)',form?.output??(limits.outputBytes?limits.outputBytes/1048576:''));
    cap.placeholder='Automatic';
    timeout.inputMode=cap.inputMode='decimal';memory.inputMode='numeric';
    button(resources,'Use automatic limits',()=>{timeout.value=memory.value=cap.value='';edit()});
    const runBudget=el(resources,'div');
    if(d.engine!=='external')button(resources,'Estimate run',()=>previewBudget(runBudget));
    const studies=section(body,'Trade & uncertainty studies',form?.studiesOpen);
    el(studies,'p','Design a study with the controls or edit its JSON. Save stores the settings. Choose Save & run study to evaluate the cases.');
    const designHost=el(studies,'div');
    const spec=area(studies,'Study specification',form?.study??pretty(d.defaults?.study)??'');
    const builder=studyEditor({el,row,button,field,select,area,section,edit,host:designHost,parameters:values,spec,
      recovery:form?.studyBuilder,outputs:outputSchema});
    let checkpoint;
    if(d.engine!=='external'){
      checkpoint=field(row(studies),'Checkpoint every',form?.checkpoint??d.defaults?.checkpointEvery);
      checkpoint.inputMode='numeric';checkpoint.placeholder='Off';
      el(studies,'small','Optional interval in completed cases. Vector batches finish together. Resume or remove checkpoints for this device from Execution. Approvals never carry over.');
    }
    spec.placeholder=pretty(initialStudy(values,d.outputs));
    button(studies,'Start grid',()=>{
      if(!spec.value.trim()||confirm('Replace this specification with the suggested grid?')){
        const suggested=initialStudy(values,parse(outputs,'Outputs'));
        builder.close();spec.value=pretty(suggested);edit();
      }
    });
    button(studies,'Clear study',()=>{builder.close();spec.value='';if(checkpoint)checkpoint.value='';edit()});
    function requireStudy(){
      builder.check();
      if(!spec.value.trim()){spec.focus();throw Error('Enter a study specification or choose Start grid.')}
      return parse(spec,'Study');
    }
    const studyBudget=el(studies,'div');
    let version=0;
    invalidateEstimate=()=>{version++;studyBudget.replaceChildren();runBudget.replaceChildren()};
    async function previewBudget(host,study){
      const ticket=++version,revision=ui.revision();
      const {estimate}=await sessionCall({mode:'estimate',definition:read(),revision,...(study&&{study})});
      if(ticket!==version||ui.revision()!==revision||host.isConnected===false)return;
      showEstimate(el,host,estimate);
      notice('Estimate ready. No calculations started.');
    }
    if(d.engine!=='external')button(studies,'Estimate study',()=>previewBudget(studyBudget,requireStudy()));
    const fields=()=>{
      const result={...d,id:id.value,name:name.value,parameters:values,inputs:bindings};
      if(d.failurePolicy!==undefined||policy.value!=='warn')result.failurePolicy=policy.value;
      if(python)result.mode=mode.value;
      return result;
    };
    const resourcesText=()=>({seconds:timeout.value,memory:memory.value,output:cap.value});
    capture=()=>{
      draft=fields();
      form={code:code.value,seed:seed.value,outputs:outputs.value,checks:checks.value,study:spec.value,
        library:pkg?.draft(),evidence:evidence.draft(),editor:coding.draft(),
        vector:vector?.value,checkpoint:checkpoint?.value,studyBuilder:builder.save(),
        ...(python&&{packages:packages.value}),...resourcesText(),
        ...(pendingBindings&&{bindingText:raw.value}),...(pendingParameters&&{parameterText:types.value}),
        outputsOpen:outputs.parentElement?.open,checksOpen:checks.parentElement?.open,
        resourcesOpen:resources.open,studiesOpen:studies.open};
    };
    read=({unlock=false}={})=>{
      if(pendingParameters){params.open=design.open=true;types.focus();throw Error('Build the parameter controls or reset the parameter text first.')}
      if(pendingBindings){inputs.open=bindAdvanced.open=true;raw.focus();throw Error('Apply the input bindings or reset the binding text first.')}
      const result={...fields(),seed:seed.valueAsNumber,outputs:parse(outputs,'Outputs'),checks:parse(checks,'Validation checks')};
      const options=coding.read();
      if(options)result.editor=options;else delete result.editor;
      const rules=evidence.read();
      if(rules)result.rules=rules;else delete result.rules;
      const library=pkg?.read(unlock);
      if(library)result.library=library;else delete result.library;
      const settings={};
      if(spec.value.trim())settings.study=requireStudy();
      if(checkpoint?.value.trim())settings.checkpointEvery=caseCount(checkpoint,'Checkpoint interval',1);
      if(vector?.value.trim()&&mode.value==='batch')result.vectorBatch=caseCount(vector,'Vector batch size',2);
      else delete result.vectorBatch;
      const selected=resourceDefaults(resourcesText());
      if(Object.keys(selected).length)settings.limits=selected;
      if(Object.keys(settings).length)result.defaults=settings;else delete result.defaults;
      if(python)Object.assign(result,{source:code.value,packages:packages.value.split(/[,\s]+/).filter(Boolean),mode:mode.value});
      else result.spec=parse(code,'Transform');
      return result;
    };
    engine.onchange=safe(()=>{
      let next;
      if(pkg?.draft().data){
        engine.value=d.engine;
        throw Error('Remove the package from this draft before changing engines. Its modules and runtime lock depend on that choice.');
      }
      try{next=read()}catch(e){engine.value=d.engine;throw e}
      next.engine=engine.value;
      if(next.engine!=='python')delete next.vectorBatch;
      if(next.engine==='external'&&next.defaults)delete next.defaults.checkpointEvery;
      if(next.engine==='transform'){
        delete next.source;next.packages=[];next.spec={version:1};next.mode='batch';
        next.outputs=[{id:'result',kind:'table'}];next.checks=[];
      }else if(!python){
        delete next.spec;next.source=defaults().source;next.outputs=defaults().outputs;next.packages=['numpy'];
      }
      draft=next;form=null;edit();render('Definition');
    });
    const save=async()=>{
      checkOriginal();
      const next=definitionOf(read());
      if(next.id!==baseId&&model().definitions.some(d=>d.id===next.id))throw Error('That ID is already in use.');
      if(scienceDigest(next)!==original){
        for(const item of [nav,bar,body,actions])item.inert=true;
        try{await commitEdit({mode:'define',definition:next})}
        finally{for(const item of [nav,bar,body,actions])item.inert=false}
      }
      discard();
      draft=next;baseId=next.id;form=null;
      ui.graphFocus='analysis:'+next.id;
      ui.executionId=next.id;
      original=scienceDigest(latest());
      render('Definition');
      notice('Definition saved in this scenario. Save the project to keep it.');
    };
    const runSaved=async study=>{
      await save();
      const {limits,checkpointEvery}=draft.defaults??{};
      await run({id:draft.id,...(limits&&{limits}),...(study&&{study,...(checkpointEvery&&{checkpointEvery})})});
    };
    if(d.engine!=='external')button(studies,'Save & run study',()=>runSaved(requireStudy()));
    button(actions,'Validate',async()=>{
      const ticket=++version,revision=ui.revision();
      const definition=read(),study=definition.defaults?.study;
      const result=await sessionCall({mode:'validate',definition,revision,...(study&&{study})});
      if(ticket!==version||ui.revision()!==revision||spec.isConnected===false)return;
      const cases=result.study?' · '+result.study.count.toLocaleString()+' planned cases':'';
      notice('Definition valid · '+result.environment.id+' · '+result.dependencies.length+' calculation(s)'+cases+'. No code executed.');
    });
    button(actions,'Save template',()=>{saveTemplate(read());notice('Local template saved. Review source and bindings before use.')});
    if(saved)button(actions,'Remove',async()=>{
      checkOriginal();
      if(!confirm('Remove '+saved.name+' ('+saved.id+') and keep its past runs?'))return;
      await commitEdit({mode:'remove',id:saved.id});
      discard();load(model().definitions[0]);
    });
    button(actions,'Save',save);
    if(d.engine!=='external')button(actions,'Save & run',()=>runSaved(),'sci-primary');
  }
  for(const label of editTabs)button(nav,label,()=>{if(active!==label)render(label)});
  globalThis.addEventListener?.('pagehide',remember);
  w.dispose=()=>{
    globalThis.removeEventListener?.('pagehide',remember);
    closePanel?.();remember();closed=true;session?.close();
  };
  w.showTarget=target=>{
    const route=target&&typeof target==='object'&&!Array.isArray(target);
    if(running||writeTargets||closed){
      if(route)throw Object.assign(Error('Finish the current editor operation before navigating.'),{code:'BUSY'});
      return;
    }
    const {id,tab='Definition',line,runId,datasetId,output}=route?target:{id:target};
    const definition=model().definitions.find(d=>d.id===id);
    if(route&&id!==undefined&&!definition)throw Error('Choose an existing analysis.');
    if(!editTabs.includes(tab)||line!==undefined&&(!Number.isSafeInteger(line)||line<1||tab!=='Definition'))
      throw Error('Choose an editor tab and use positive line numbers in Definition.');
    const key=runId?'run:'+runId:datasetId?'data:'+datasetId:null;
    if(key){
      const source=runId?model().runs.find(r=>r.id===runId):model().datasets.find(d=>d.id===datasetId);
      if(!['Results','Figures','Exchange'].includes(tab)||!source||runId&&datasetId||
          output&&!(source.outputs??[source]).some(o=>o.id===output))
        throw Error('Choose a saved run or dataset and a matching output.');
    }
    if(!route||baseId!==id&&id!==undefined||!draft)load(definition??model().definitions[0]);
    if(key){
      ui.selected=key;
      ui.figureSource={key,output};
    }
    if(active!==tab||key)render(tab);
    if(line!==undefined)ui.focusSource?.(line);
  };
  w.projectChanged=()=>{
    if(applying||closed)return;
    if(ctx.project.id!==projectId){w.dispose();return}
    // Retain jobs and their specific dependency guards. A session restart
    // would abort unrelated work and lose the job before it could be saved.
    refreshSession('change',ctx.snapshot());
    invalidateEstimate?.();
    const d=latest();
    if(running&&active==='Definition'&&scienceDigest(d??null)===original)return;
    if(dirty){
      if(['Dependencies','Execution','Plan','Figures','Exchange'].includes(active))render(active);
      if(scienceDigest(d??null)===original)return;
      changed=true;
      showConflict();
      return;
    }
    if(baseId&&!d)return load(model().definitions[0]);
    original=scienceDigest(d??null);
    if(d){draft=structuredClone(d);form=null}
    render(active);
  };
  start();
  notice('Use a native solver or transform when available. Python requires your approval for each run.');
  if(route)return w.showTarget(target);
  const resume=target??drafts.last();
  load(resume===undefined?model().definitions[0]:model().definitions.find(x=>x.id===resume),false,null,resume);
  if(!target&&!dirty&&!model().definitions.length&&model().datasets.length)render('Results');
}
