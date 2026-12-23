// One authoring surface for human and agent-authored definitions. Never execute
// a definition when selecting it, restoring a view or opening a project.
import {createAutomationSession} from './automation-session.mjs';
import {fitData,fitExample} from './science-contract.mjs';
import {definitionOf} from './science-model.mjs';
import {scienceResults} from './science-results.mjs';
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
const editTabs=['Definition','Results','Library'];

export async function openScience(ctx,target){
  const prior=ctx.openTools().find(v=>v.id==='science');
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
  let studySpec,limits={},activeJob,baseId,original;
  const model=()=>ctx.project.science??{datasets:[],definitions:[],runs:[]};
  // The ID field is editable. A tab change must never rebind the draft to
  // another analyst's definition merely because its ID was typed in.
  const latest=()=>model().definitions.find(d=>d.id===baseId);
  function checkOriginal(){
    if(changed||pretty(latest())!==original)throw Error('This definition changed elsewhere. Reload it or keep a copy.');
  }
  function start(){
    session?.close();
    session=createAutomationSession({initial:ctx.snapshot(),grants:['read','run','write','export'],live:{
      mode:'live',read:()=>({}),follow:()=>false,
      async apply(next,{guard}){
        guard();
        if(closed)throw Error('Editor closed.');
        applying=true;
        try{
          const fresh={...ctx.snapshot(),science:next.science,lab:next.lab};
          await ctx.change(fresh,ctx.selected,'Custom analysis');
          return ctx.snapshot();
        }finally{applying=false}
      }
    }});
  }
  async function sessionCall(args,name='of_custom',write=false){
    const revision=session.inspectLocal(false).revision;
    const reply=await session.call(name,write?{...args,revision}:args);
    if(!reply.ok)throw Error(reply.error.message);
    return reply.data;
  }
  const commitEdit=args=>sessionCall({...args,commit:true},'of_custom',true);
  async function finish(args){
    const {id:job}=await sessionCall(args);
    activeJob=job;
    try{
      for(;;){
        const status=await sessionCall({job,timeoutMs:250},'of_wait');
        if(status.state==='complete')return job;
        if(status.state!=='running')throw Error(status.error?.message??'Calculation '+status.state);
        progress.value=status.progress;
        notice((status.stage??'Computing')+' · '+Math.floor(status.progress*100)+'%');
      }
    }finally{activeJob=null}
  }
  const cancel=button(root,'Cancel calculation',()=>activeJob&&sessionCall({job:activeJob,action:'cancel'},'of_job'));
  cancel.hidden=true;
  async function run(args){
    if(running)return;
    running=true;
    progress.value=0;progress.hidden=cancel.hidden=false;
    for(const item of [nav,bar,body,actions])item.inert=true;
    notice('Checking inputs…');
    try{
      const job=await finish({mode:'run',...args,limits});
      const {preview}=await commitEdit({mode:'retain',job,allowHistorical:!!args.runId});
      const result=preview.runs.at(-1);
      ui.selected='run:'+result.id;
      await sessionCall({job,action:'forget'},'of_job');
      render('Results');
      notice('Retained '+preview.runs.length+' run'+(preview.runs.length===1?'':'s')+' · '+result.validation.replaceAll('-',' ')+' · Save the scenario to keep it.');
    }finally{
      progress.hidden=cancel.hidden=true;running=false;
      for(const item of [nav,bar,body,actions])item.inert=false;
    }
  }
  const ui={ctx,body,button,field,select,row,safe,sessionCall,run,notice,load,minimize:w.minimize,
    open:args=>finish({mode:'open',...args})};
  function load(definition,copy=false,run){
    if(dirty&&!confirm('Discard unsaved edits to this analysis?'))return;
    draft=structuredClone(definition??sampleAnalysis());
    if(copy||!definition)draft.id=unique(draft.id,model().definitions);
    if(run)for(const p of draft.parameters)if(Object.hasOwn(run.parameters,p.id))p.value=run.parameters[p.id];
    baseId=copy?undefined:model().definitions.find(d=>d.id===definition?.id)?.id;
    const shown=run??model().runs.findLast(r=>r.analysis===baseId);
    ui.selected=shown?'run:'+shown.id:undefined;
    original=pretty(latest());
    dirty=changed=false;studySpec=run?.study;
    render('Definition');
  }
  function showConflict(){
    notice('This analysis was edited elsewhere. Your draft is preserved.',true);
    if(bar.querySelector('.sci-conflict'))return;
    button(bar,'Reload latest',()=>load(latest()),'sci-conflict');
    button(bar,'Keep as copy',()=>{
      const copy=read?read():draft;
      dirty=false;load(copy,true);dirty=true;notice('Draft copied. Verify inputs before saving.');
    },'sci-conflict');
  }
  function render(tab){
    if(active==='Definition'&&read&&tab!=='Definition')draft=read();
    read=undefined;active=tab;body.oninput=null;
    for(const b of nav.children)b.setAttribute('aria-pressed',String(b.textContent===tab));
    for(const node of [bar,body,actions])node.replaceChildren();
    body.scrollTop=0;
    if(tab==='Definition')editor();
    else if(tab==='Results')scienceResults(ui);
    else library();
    if(changed)showConflict();
  }
  function library(){
    el(body,'h3','Reusable analyses');
    el(body,'p','Templates keep source, definitions and default settings on this device. Review bindings in the destination project. No data pages or permissions travel with a template.');
    const list=templates();
    if(!list.length)el(body,'p','Use Save template on a definition to keep a reusable copy.');
    for(const t of list){
      const box=section(body,t.definition.name+' · '+t.digest.slice(0,10));
      el(box,'pre',pretty(t.definition));
      const line=row(box);
      button(line,'Use as new analysis',()=>load(t.definition,true));
      button(line,'Remove template',()=>{if(confirm('Remove this local template?')){forgetTemplate(t.digest);libraryRefresh()}});
    }
    function libraryRefresh(){render('Library')}
    const data=section(body,'Import a definition');
    const json=area(data,'Template JSON','');
    button(data,'Review definition',()=>load(definitionOf(parse(json,'Definition')),true));
  }
  function editor(){
    const d=draft;
    const {definitions,datasets}=model();
    const saved=latest();
    const picker=select(bar,'Analysis',[...definitions.map(x=>[x.id,x.name]),...(!saved?[['',d.name]]:[])],saved?.id??'');
    picker.onchange=()=>{load(model().definitions.find(x=>x.id===picker.value));picker.value=baseId??''};
    button(bar,'New',()=>load());
    button(bar,'Fit example',async()=>{
      if(dirty&&!confirm('Open the example and discard unsaved changes?'))return;
      const test=fitExample(),id=unique('sample',model().datasets);
      test.inputs[0].dataset=id;
      await commitEdit({mode:'capture',id,dataset:fitData()});
      dirty=false;load(test,true);
      notice('Five sample observations captured. Review the script and choose Save & run.');
    });
    const title=row(body);
    const name=field(title,'Name',d.name),id=field(title,'ID',d.id);
    const engine=select(title,'Engine',[['transform','Native transform'],['python','Python · local'],['external','External SDK']],d.engine);
    const python=d.engine!=='transform';
    const edit=()=>{dirty=true;notice(changed?'Definition changed. Reload it or save the draft as a copy.':'Unsaved definition')};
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
    const bindAdvanced=section(inputs,'Edit request, units or frames');
    const raw=area(bindAdvanced,'Input bindings',pretty(bindings));
    bindAdvanced.ontoggle=()=>{if(bindAdvanced.open)raw.value=pretty(bindings)};
    button(bindAdvanced,'Apply bindings',()=>{
      const items=parse(raw,'Inputs');
      if(!Array.isArray(items))throw Error('Enter an array of inputs.');
      bindings.splice(0,bindings.length,...items);renderBindings();bindAdvanced.open=false;edit();
    });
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
    const design=section(params,'Edit parameter definitions');
    const types=area(design,'Parameter definitions',pretty(values));
    design.ontoggle=()=>{if(design.open)types.value=pretty(values)};
    button(design,'Build controls',()=>{
      const items=parse(types,'Parameters');
      if(!Array.isArray(items))throw Error('Enter an array of parameters.');
      design.open=false;draft={...read(),parameters:items};edit();render('Definition');
    });
    const program=section(body,python?'Python source':'Transform specification',true);
    if(python)el(program,'small','Define analyze(inputs, parameters). With NumPy, column(inputs["data"], "value") returns numeric data with gaps as NaN. Return a dictionary keyed by output ID.');
    const code=area(program,python?'Python source':'Transform specification',python?d.source:pretty(d.spec),15);
    code.className='sci-code';
    const env=row(program);
    const packages=python&&field(env,'Packages',(d.packages??[]).join(', '));
    const mode=python&&select(env,'Execution',[['batch','Whole input'],['stream','Stream pages']],d.mode??'batch');
    const seed=field(env,'Seed',d.seed??0,'number');
    const outputs=area(section(body,'Output schema'),'Output schema',pretty(d.outputs));
    const checks=area(section(body,'Numerical checks'),'Numerical checks',pretty(d.checks??[]));
    const resources=section(body,'Resource limits');
    const line=row(resources);
    const timeout=field(line,'Seconds',limits.timeoutMs?limits.timeoutMs/1000:'','number');
    timeout.placeholder='60 / 600 for studies';
    const memory=field(line,'Memory (MiB)',limits.memoryMiB,'number');
    memory.placeholder='Device budget';
    const cap=field(line,'Output (MiB)',limits.outputBytes/1048576||8,'number');
    const studies=section(body,'Trade & uncertainty studies');
    el(studies,'p','Vary declared parameters and rank a scalar output. Choose grid or monteCarlo with a count and seed. Constraints are inclusive.');
    const s=d.outputs.find(o=>o.kind==='scalar')??d.outputs[0],p=values[0];
    const spec=area(studies,'Study specification',pretty(studySpec??{mode:'grid',variables:[{id:p?.id??'parameter',min:p?.min??0,max:p?.max??1,steps:2}],
      objective:{output:s?.id,column:s?.columns?.[0]?.id??'value',direction:'min'},constraints:[]}));
    button(studies,'Estimate study',async()=>{
      const {study}=await sessionCall({mode:'validate',definition:read(),study:parse(spec,'Study')});
      notice(study.count.toLocaleString()+' cases · '+Math.ceil(study.estimatedBytes/1024).toLocaleString()+' KiB for study data plus engine memory');
    });
    read=()=>{
      if(design.open&&types.value!==pretty(values))throw Error('Build the parameter controls or close their editor first.');
      if(bindAdvanced.open&&raw.value!==pretty(bindings))throw Error('Apply the input bindings or close their editor first.');
      const result={...d,id:id.value,name:name.value,seed:seed.valueAsNumber,parameters:values,inputs:bindings,
        outputs:parse(outputs,'Outputs'),checks:parse(checks,'Validation checks')};
      if(python)Object.assign(result,{source:code.value,packages:packages.value.split(/[,\s]+/).filter(Boolean),mode:mode.value});
      else result.spec=parse(code,'Transform');
      return result;
    };
    engine.onchange=safe(()=>{
      const next=read();next.engine=engine.value;
      if(next.engine==='transform'){
        delete next.source;next.packages=[];next.spec={version:1};next.mode='batch';
        next.outputs=[{id:'result',kind:'table'}];next.checks=[];
      }else if(!python){
        delete next.spec;next.source=defaults().source;next.outputs=defaults().outputs;next.packages=['numpy'];
      }
      draft=next;edit();render('Definition');
    });
    const save=async()=>{
      checkOriginal();
      const next=definitionOf(read());
      if(next.id!==baseId&&model().definitions.some(d=>d.id===next.id))throw Error('That ID is already in use.');
      if(pretty(next)!==original)await commitEdit({mode:'define',definition:next});
      draft=next; baseId=next.id;
      original=pretty(latest());
      dirty=false;
      limits={...(timeout.value&&{timeoutMs:Math.round(timeout.valueAsNumber*1000)}),outputBytes:Math.round(cap.valueAsNumber*1048576),
        ...(memory.value&&{memoryMiB:memory.valueAsNumber})};
      render('Definition');
      notice('Definition saved in this scenario. Save the project to keep it.');
    };
    button(studies,'Save & run study',async()=>{studySpec=parse(spec,'Study');await save();await run({id:draft.id,study:studySpec})});
    button(actions,'Validate',async()=>{
      const result=await sessionCall({mode:'validate',definition:read()});
      notice('Definition valid · '+result.environment.id+' · '+result.dependencies.length+' calculation(s). No code executed.');
    });
    button(actions,'Save template',()=>{saveTemplate(read());notice('Local template saved. Review source and bindings before use.')});
    if(saved)button(actions,'Remove',async()=>{
      checkOriginal();
      if(!confirm('Remove '+saved.name+' ('+saved.id+') and keep its past runs?'))return;
      await commitEdit({mode:'remove',id:saved.id});
      dirty=false;load(model().definitions[0]);
    });
    button(actions,'Save',save);
    if(d.engine!=='external')button(actions,'Save & run',async()=>{await save();await run({id:draft.id})},'sci-primary');
  }
  for(const label of editTabs)button(nav,label,()=>{if(active!==label)render(label)});
  w.dispose=()=>{closed=true;session?.close()};
  w.showTarget=id=>{if(!running)load(model().definitions.find(x=>x.id===id))};
  w.projectChanged=()=>{
    if(applying||closed)return;
    start();
    const d=latest();
    if(dirty){
      if(pretty(d)===original)return;
      changed=true;
      showConflict();
      return;
    }
    if(baseId&&!d)return load(model().definitions[0]);
    original=pretty(d);
    if(d)draft=structuredClone(d);
    render(active);
  };
  start();
  load(model().definitions.find(x=>x.id===target)??model().definitions[0]);
  if(!target&&!model().definitions.length&&model().datasets.length)render('Results');
  notice('Use a native solver or transform when available. Python requires your approval for each run.');
}
