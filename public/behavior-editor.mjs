import {compileBehavior} from './behavior.mjs';
import {behaviorLibrary,pythonTemplate} from './behavior-library.mjs';
import {getCompute,labWorker} from './compute-settings.mjs';
import {download} from './studio-plot.mjs';

const json=x=>JSON.stringify(x,null,2);
const pairs=obj=>Object.entries(obj??{});
const choices=names=>Object.fromEntries(names.map(n=>[n,n]));
const validId=/^[A-Za-z][A-Za-z0-9_-]*$/;
export function openBehavior(ctx,id=ctx.selected){
  const {el,input,select,graph}=ctx;
  const btn=(host,label,fn,style)=>ctx.btn(host,label,async()=>{
    try{await fn();}catch(e){status(e.message,true);}
  },style);
  const old=graph.objects.get(id)?.op==='behavior'?graph.objects.get(id):null;
  const w=ctx.windowFor('behavior','Behavior Workbench','wide'),host=w.body;
  if(old)w.propertyId=old.id;
  const library=[...behaviorLibrary(),pythonTemplate()];
  const options=Object.fromEntries([...graph.objects].filter(([k,n])=>k!==old?.id&&['condition','interval','scalar','vector'].includes(n.type))
    .map(([k,n])=>[k,n.name+' · '+n.type]));
  const line=(parent,cls='sd-pair')=>el(parent,'div','',cls);
  const actions=parent=>line(parent,'sd-actions');
  const hint=(parent,text)=>el(parent,'p',text,'sd-source');
  const header=line(host,'bw-toolbar');
  const selectTemplate=select(header,'Library','template',Object.fromEntries(library.map(t=>[t.id,t.name])));
  btn(header,'Load template',()=>loadTemplate(library.find(t=>t.id===selectTemplate.value)));
  const file=el(header,'input');file.hidden=true;file.type='file';file.accept='.json';
  btn(header,'Import…',()=>file.click());
  btn(header,'Export…',()=>{
    sync();
    download(json({format:'nebula-behavior',version:1,name:title.value,stepSeconds:step.valueAsNumber,engine:engine.value,program,
      ports:bindings.map(r=>r.key),units}),'controller.behavior.json','application/json');
  });
  const info=hint(host,'');
  const setup=line(host,'bw-four');
  const title=input(setup,'Name','title',old?.name??library[0].name);
  const identity=input(setup,'Controller ID','id',old?.id??nextId());
  identity.disabled=!!old;
  const step=input(setup,'Tick · s','step',old?.params.stepSeconds??1,'number',{min:.001});
  const engine=select(setup,'Runtime','engine',{auto:'Automatic',wasm:'WebAssembly',js:'JavaScript',python:'Python'},old?.params.engine);
  const tabs=line(host,'sd-families'),body=line(host,'bw-content');
  const result=el(host,'div','','bw-result');result.setAttribute('role','status');
  const footer=actions(host),trace=el(host,'div','','bw-trace');
  let program=old?JSON.parse(old.params.program):library[0].program,units={},tab='Logic',sync=()=>{},worker;
  let bindings=pairs(old?.refs).map(([key,source])=>({key,source}));
  let staged=old?.pythonTrace,limits={},priorRuntime=engine.value;
  function nextId(){
    let k=1;
    while(graph.items.has('control'+k))k++;
    return 'control'+k;
  }
  function status(text,error=false){
    result.textContent=text;
    result.classList.toggle('bw-error',error);
  }
  function stop(){
    worker?.terminate();worker=null;stopButton.disabled=true;
  }
  w.dispose=stop;
  function invalidate(){
    if(worker)stop();
    status('');trace.replaceChildren();
  }
  host.addEventListener('input',invalidate);
  function loadTemplate(t){
    if(!t||t.program?.version!==1||!Number.isFinite(t.stepSeconds)||!Array.isArray(t.program.states)||!t.program.states.length||
      !(t.ports??[]).every(k=>typeof k==='string'))throw Error('Choose a version 1 controller template.');
    program=structuredClone(t.program);units={...t.units};
    nativeDraft=pythonDraft=undefined;
    engine.value=priorRuntime=t.engine??(program.python?'python':'auto');
    step.value=t.stepSeconds;title.value=t.name;
    bindings=(t.ports??[]).map(key=>({key,source:bindings.find(b=>b.key===key)?.source??''}));
    info.textContent=t.about??'Choose sources for imported inputs. Importing a template does not run it.';
    invalidate();draw(bindings.length?'Inputs':program.python?'Python':'Logic');
  }
  file.onchange=async()=>{
    try{
      if(!file.files.length)return;
      const t=JSON.parse(await file.files[0].text());
      if(t.format!=='nebula-behavior'||t.version!==1)throw Error('Unrecognized behavior library file.');
      loadTemplate(t);
    }catch(e){status(e.message,true);}
    finally{file.value='';}
  };
  const display=el(tabs,'span');
  const nav={};
  for(const k of ['Logic','Python','Inputs','Equations','Rigid body','Outputs','JSON']){
    nav[k]=btn(tabs,k,()=>{sync();draw(k);});
  }
  function set(row,key,name,initial,type='text',label=key){
    const element=input(row,label,name,initial??'',type,{required:false});
    return element;
  }
  function draw(page){
    const python=engine.value==='python';
    nav.Logic.hidden=nav.Equations.hidden=python;
    nav.Python.hidden=runButton.hidden=planButton.hidden=!python;
    tab=page;body.replaceChildren();sync=()=>{};
    for(const [k,b] of pairs(nav))b.setAttribute('aria-pressed',String(k===tab));
    display.textContent=program.states.length+' modes';
    if(tab==='Python'){
      const p=program.python;
      hint(body,'Write step(sample, memory). Each tick receives t, dt, tick, utc_ms, mode, elapsed, inputs and constants. Memory persists across ticks. Return mode, values, directions and, for a rigid body, torque.');
      const script=el(body,'textarea');
      script.name='pythonSource';script.spellcheck=false;script.value=p.source;
      script.setAttribute('aria-label','Python controller code');
      script.addEventListener('keydown',event=>{
        if(event.key==='Tab'&&!event.shiftKey){event.preventDefault();script.setRangeText('    ',script.selectionStart,script.selectionEnd,'end');invalidate();}
      });
      const csv=s=>s.split(',').map(x=>x.trim()).filter(Boolean);
      const stateRow=line(body),outputs=line(body),fields=line(body),settings=line(body);
      const states=input(stateRow,'States in order','states',program.states.join(', '));
      const initial=input(stateRow,'Initial state','initial',program.initial??program.states[0]);
      const values=set(outputs,'Value names','channels',(p.channels??[]).join(', '));
      const dirs=set(outputs,'Direction names','directions',(p.directions??[]).join(', '));
      const constants=set(fields,'Constants · JSON','constants',JSON.stringify(program.constants??{}));
      const memory=set(fields,'Initial numeric memory · JSON','memory',JSON.stringify(program.memory??{}));
      const packages=set(settings,'Packages · comma separated','packages',(p.packages??[]).join(', '));
      const seed=set(settings,'Random seed','seed',p.seed??0,'number');
      const advanced=el(body,'details');el(advanced,'summary','Run limits and input details');
      const budget=line(advanced,'bw-three');
      const timeout=set(budget,'Timeout · s','timeout',(limits.timeoutMs??60000)/1000,'number');
      const memoryLimit=set(budget,'Memory · MiB','memoryLimit',limits.memoryMiB,'number');
      const output=set(budget,'Output · MiB','outputLimit',limits.outputBytes?limits.outputBytes/1048576:'','number');
      hint(advanced,'Blank budgets use device settings. Input aliases are keys in sample["inputs"]. Rigid body adds q (xyzw), omega (rad/s) and inertia (kg m²). Return torque in N m. Numeric memory and named values are available for reports.');
      sync=()=>{
        program.states=csv(states.value);program.initial=initial.value.trim();
        program.constants=JSON.parse(constants.value||'{}');program.memory=JSON.parse(memory.value||'{}');
        program.python={source:script.value,channels:csv(values.value),directions:csv(dirs.value),packages:csv(packages.value),seed:seed.valueAsNumber};
        limits={timeoutMs:Math.round(timeout.valueAsNumber*1000),...(memoryLimit.value&&{memoryMiB:memoryLimit.valueAsNumber}),
          ...(output.value&&{outputBytes:Math.round(output.valueAsNumber*1048576)})};
      };
    }
    if(tab==='Inputs'){
      hint(body,'Use independent quantities. Conditions are 1 or 0. Vector ports expand to X, Y and Z suffixes, such as targetX. A missing input suspends the controller.');
      const fields=bindings.map(({key,source},i)=>{
        const row=line(body,'bw-port');
        const a=set(row,'Alias','alias'+i,key),b=select(row,'Workbench source','source'+i,{'':'Choose a quantity…',...options},source,true);
        btn(row,'Remove',()=>{sync();bindings.splice(i,1);invalidate();draw(tab);});
        return ()=>({key:a.value.trim(),source:b.value});
      });
      sync=()=>{bindings=fields.map(read=>read());};
      btn(actions(body),'Add input',()=>{sync();bindings.push({key:'input'+(bindings.length+1)});invalidate();draw(tab);});
    }
    if(tab==='Logic'){
      const head=line(body);
      const states=input(head,'States in code order · comma separated','states',program.states.join(', '));
      const start=select(head,'Initial state','initial',choices(program.states),program.initial);
      btn(actions(body),'Update states',()=>{
        sync();program.states=states.value.split(',').map(s=>s.trim());
        if(!program.states.includes(program.initial))program.initial=program.states[0];
        invalidate();draw(tab);
      });
      hint(body,'First eligible rule wins. After uses time in the current state. Hold requires uninterrupted matching samples. Use t, elapsed, mode, inputs and sense equations.');
      const fields=(program.rules??[]).map((r,i)=>{
        const panel=line(body,'bw-rule'),pair=line(panel,'bw-port');
        const from=select(pair,'Rule '+(i+1)+' · from','from'+i,{'':'Any other state',...choices(program.states)},r.from);
        const to=select(pair,'To','to'+i,choices(program.states),r.to);
        const buttons=actions(pair);
        const move=j=>{sync();const a=program.rules;[a[i],a[j]]=[a[j],a[i]];invalidate();draw(tab);};
        if(i)btn(buttons,'↑',()=>move(i-1)).title='Earlier priority';
        if(i<program.rules.length-1)btn(buttons,'↓',()=>move(i+1)).title='Later priority';
        btn(buttons,'Remove',()=>{sync();program.rules.splice(i,1);invalidate();draw(tab);});
        const row=line(panel,'bw-gate');
        const when=set(row,'When · expression','when'+i,r.when??1);
        const edge=select(row,'Trigger','edge'+i,{level:'Level',rising:'Rising',falling:'Falling'},r.edge);
        const after=set(row,'After · s','after'+i,r.after??0,'number');
        const hold=set(row,'Hold · s','hold'+i,r.hold??0,'number');
        const details=el(panel,'details');el(details,'summary','On transition · write memory');
        const effect=input(details,'Assignments · JSON object','effect'+i,JSON.stringify(r.set??{}));
        return ()=>({...r,from:from.value||undefined,to:to.value,when:when.value,after:after.valueAsNumber,
          hold:hold.valueAsNumber,edge:edge.value,set:JSON.parse(effect.value||'{}')});
      });
      sync=()=>{
        program.initial=start.value;program.rules=fields.map(read=>read());
        const names=states.value.split(',').map(s=>s.trim());
        if(json(names)!==json(program.states)){
          const before=program.states,rename=s=>names[before.indexOf(s)]??s;
          program.initial=rename(program.initial);
          for(const r of program.rules){if(r.from)r.from=rename(r.from);r.to=rename(r.to);}
          for(const k of ['enter','exit'])if(program[k])program[k]=Object.fromEntries(pairs(program[k]).map(([s,v])=>[rename(s),v]));
          program.states=names;
        }
      };
      btn(actions(body),'Add rule',()=>{sync();program.rules.push({to:program.states.at(-1),when:'1'});invalidate();draw(tab);});
    }
    if(tab==='Equations'){
      hint(body,'Use degrees for trig. Expressions can use t, dt, tick, mode, elapsed, transition, entered and earlier equations. Memory writes take effect together at the next tick.');
      const tables=[];
      for(const [group,label] of pairs({constants:'Constants',memory:'Memory · initial values',sense:'Sense · before transitions',signals:'Signals · after transitions',update:'Next memory'})){
        const box=line(body,'bw-rule'),head=actions(box);
        el(head,'strong',label);
        const numeric=['constants','memory'].includes(group);
        const fields=pairs(program[group]).map(([key,value],i)=>{
          const row=line(box,'bw-port');
          const keyInput=set(row,'Name',group+'Name'+i,key);
          const formula=set(row,numeric?'Value':'Expression',group+'Value'+i,value,numeric?'number':'text');
          btn(row,'Remove',()=>{sync();delete program[group][keyInput.value];invalidate();draw(tab);});
          return ()=>[keyInput.value.trim(),numeric?formula.valueAsNumber:formula.value];
        });
        tables.push(()=>{
          const list=fields.map(f=>f());
          if(new Set(list.map(([k])=>k)).size!==list.length)throw Error('Duplicate equation in '+label);
          program[group]=Object.fromEntries(list);
        });
        btn(head,'Add',()=>{sync();let i=1;while(Object.hasOwn(program[group],'x'+i))i++;program[group]['x'+i]=0;invalidate();draw(tab);});
      }
      const handlers=el(body,'details');
      el(handlers,'summary','State entry and exit actions');
      hint(handlers,'Write declared memory on entry or exit, for example {"captures":"captures+1"}. Leave unused actions empty.');
      const states=program.states.map((s,i)=>{
        const row=line(handlers);
        return ['enter','exit'].map(k=>{
          const field=set(row,(k==='enter'?'Enter ':'Exit ')+s,k+i,JSON.stringify(program[k]?.[s]??{}));
          return ()=>[s,JSON.parse(field.value||'{}')];
        });
      });
      tables.push(()=>['enter','exit'].forEach((k,i)=>{
        program[k]=Object.fromEntries(states.map(pair=>pair[i]()).filter(([,v])=>JSON.stringify(v)!=='{}'));
      }));
      hint(body,'Expressions support if(test, yes, no), clamp(x, low, high), arithmetic and comparisons.');
      sync=()=>tables.forEach(f=>f());
    }
    if(tab==='Rigid body'){
      const active=select(body,'Feedback model','plant',{off:'Equations only',on:'Rigid body · RK4'},program.plant?'on':'off');
      const section=line(body,'bw-rule');
      const p=program.plant??{};
      const items=[['inertia','Principal moments · kg m²',[1,1,1]],['q','Initial body to TEME quaternion · xyzw',[0,0,0,1]],
        ['omega','Initial angular rate · rad/s',[0,0,0]]].map(([k,label,init])=>[k,input(section,label,k,(p[k]??init).join(', '))]);
      const tau=python?[]:['X','Y','Z'].map((k,i)=>input(section,'Body torque '+k+' · expression in N m','tau'+k,p.torque?.[i]??'0'));
      hint(section,python?'Use sample["q"] and sample["omega"] in Python. Return torque as [x, y, z] in N m.':'Use qx, qy, qz, qw and wx, wy, wz as feedback. Torques are constant per tick. Reduce the step and compare results for convergence.');
      active.onchange=()=>section.hidden=active.value==='off';active.onchange();
      sync=()=>{
        if(active.value==='off')delete program.plant;
        else program.plant={...Object.fromEntries(items.map(([k,f])=>[k,f.value.split(',').map(Number)])),...(!python&&{torque:tau.map(f=>f.value)})};
      };
    }
    if(tab==='Outputs'){
      hint(body,'States become conditions. Memory and signals become channels. Use the generated IDs in reports, device pointing rules or spacecraft scheduling. Direction triples are normalized in TEME.');
      const fields=pairs(program.vectors).map(([k,values],i)=>{
        const row=line(body,'bw-rule'),head=actions(row);
        const name=input(head,'Direction name','direction'+i,k);
        btn(head,'Remove',()=>{sync();delete program.vectors[name.value];invalidate();draw(tab);});
        const axes=line(row,'bw-three');
        const xyz=['X','Y','Z'].map((key,j)=>input(axes,key,'dir'+i+key,values[j]));
        return ()=>[name.value.trim(),xyz.map(f=>f.value)];
      });
      sync=()=>{
        if(python)return;
        const list=fields.map(f=>f());program.vectors=Object.fromEntries(list);
        if(list.length!==Object.keys(program.vectors).length)throw Error('Use distinct vector names.');
      };
      if(python)hint(body,'Declare value and direction names on the Python tab. Return the corresponding values and directions from step().');
      else btn(actions(body),'Add direction',()=>{sync();let i=1;while(program.vectors['aim'+i])i++;program.vectors['aim'+i]=[0,0,1];invalidate();draw(tab);});
      const unitFields=[...Object.keys(program.memory??{}),...(program.python?.channels??Object.keys(program.signals??{})),...(program.plant?['wx','wy','wz']:[])].map(k=>[k,set(body,k+' · unit','unit-'+k,units[k]??(program.plant&&['wx','wy','wz'].includes(k)?'rad/s':''))]);
      const vectors=sync;
      sync=()=>{vectors();units=Object.fromEntries(unitFields.map(([k,f])=>[k,f.value]));};
      el(body,'pre',outputs().map(c=>c.id+'   '+c.spec.name).join('\n'));
    }
    if(tab==='JSON'){
      hint(body,'Controller program v1. No JavaScript, remote imports or binary modules. Reusable templates exclude scenario bindings.');
      const source=el(body,'textarea');source.name='program';source.spellcheck=false;source.value=json(program);
      source.setAttribute('aria-label','Controller program JSON');
      sync=()=>{
        const p=JSON.parse(source.value);
        if(!Array.isArray(p?.states)||!p.states.length)throw Error('Supply a list of states.');
        compileBehavior({program:source.value,stepSeconds:step.valueAsNumber,engine:engine.value},portTypes());
        program=p;
      };
    }
  }
  function portTypes(){return Object.fromEntries(bindings.map(({key,source})=>[key,graph.objects.get(source)?.type]));}
  function outputs(){
    const prefix=identity.value.trim();
    const add=(suffix,op,key,unit)=>({id:prefix+'-'+suffix,spec:{name:(title.value+' · '+key).slice(0,96),op,
      params:{key,...(unit&&{unit})},refs:{controller:prefix}}});
    return [
      ...program.states.map((s,i)=>add('state-'+(i+1),'behaviorMode',s)),
      ...['transition','elapsed',...Object.keys(program.memory??{}),...(program.python?.channels??Object.keys(program.signals??{})),...(program.plant?['qx','qy','qz','qw','wx','wy','wz']:[])]
        .map(k=>add('value-'+k,'behaviorValue',k,units[k]??(k==='elapsed'?'s':program.plant&&['wx','wy','wz'].includes(k)?'rad/s':undefined))),
      ...[...(program.python?.directions??Object.keys(program.vectors??{})),...(program.plant?['xAxis','yAxis','zAxis']:[])].map(k=>add('dir-'+k,'behaviorDirection',k))
    ];
  }
  if(old)for(const n of graph.objects.values())if(n.op==='behaviorValue'&&n.refs.controller===old.id)units[n.params.key]=n.params.unit;
  function prepare(){
    sync();
    if(graph!==ctx.graph)throw Error('Scenario changed. Export the template and reopen the controller.');
    const key=identity.value.trim(),refs=Object.fromEntries(bindings.map(r=>[r.key,r.source]));
    if(!old&&!validId.test(key))throw Error('Start the ID with a letter. Use letters, digits, hyphens and underscores.');
    if(Object.keys(refs).length!==bindings.length||bindings.some(b=>!b.source))throw Error('Choose a source and unique alias for every input.');
    const params={program:JSON.stringify(program),stepSeconds:step.valueAsNumber,engine:engine.value};
    compileBehavior(params,portTypes());
    const commands=[],items=outputs();
    const root={action:old?'replace':'insert',kind:'component',id:key,spec:{name:title.value,op:'behavior',params,refs}};
    if(old){
      // Commands validate after every operation. Drop only unused generated
      // channels and stage state renames without dangling live consumers.
      for(const user of graph.users.get(key)??[]){
        const n=graph.items.get(user);
        if(n?.refs?.controller!==key||items.some(x=>x.id===user))continue;
        const suffix={behaviorMode:'state-',behaviorValue:'value-',behaviorDirection:'dir-'}[n.op];
        if(suffix&&user.startsWith(key+'-'+suffix)){
          if(graph.users.get(user)?.length)throw Error('Update users of '+user+' before removing that output.');
          commands.push({action:'remove',id:user});
        }
      }
      const renames=items.filter(item=>item.spec.op==='behaviorMode'&&graph.items.get(item.id)?.op==='behaviorMode'&&
        graph.items.get(item.id).params.key!==item.spec.params.key);
      if(renames.length){
        const before=JSON.parse(old.params.program);
        before.states=[...new Set([...before.states,...program.states])];
        commands.push({...root,spec:{...root.spec,params:{...old.params,program:JSON.stringify(before)},refs:old.refs}});
        for(const item of renames)commands.push({action:'replace',kind:'component',...item});
      }
    }
    commands.push(root);
    for(const item of items){
      const existing=graph.items.get(item.id);
      if(existing&&(!old||existing.op!==item.spec.op||existing.refs.controller!==key))throw Error('Output ID in use · '+item.id);
      if(!commands.some(c=>c.id===item.id))commands.push({action:existing?'replace':'insert',kind:'component',...item});
    }
    return {version:1,commands};
  }
  function run(save,action){
    invalidate();
    const doc=prepare(),id=identity.value.trim(),offset=Math.round(seconds.valueAsNumber*1000);
    if(!save&&!(offset>=0&&offset<=ctx.project.end-ctx.project.start))throw Error('Choose a time inside the scenario.');
    const python=engine.value==='python',query={id,mode:'explain',time:ctx.project.start+offset};
    if(!save&&!python)doc.request=query;
    const count=Math.floor(offset/Math.round(step.valueAsNumber*1000))+1;
    status(save||python?'Validating controller and outputs…':'Replaying '+count.toLocaleString()+' ticks in the browser…');
    const task=worker=labWorker();stopButton.disabled=false;
    task.onerror=()=>{stop();status('Controller worker stopped. Check browser memory and tick duration.',true);};
    let note='';
    task.onmessage=async({data})=>{
      if(task!==worker)return;
      stop();
      try{
        if(data.error)throw Error(data.error);
        if(graph!==ctx.graph)throw Error('Scenario changed during preview. Reopen the controller.');
        if(python){
          const abort=new AbortController(),token=worker={terminate:()=>abort.abort()};
          stopButton.disabled=false;
          const guard=()=>{
            abort.signal.throwIfAborted();
            if(graph!==ctx.graph)throw Error('Scenario changed. Reopen the controller.');
          };
          try{
            const {controllerPlan,simulateController,attachTrace}=await import('./behavior-python.mjs');
            guard();
            let project=data.result.project;
            const plan=controllerPlan(project,id,limits);
            if(action==='plan'){
              status(plan.ticks.toLocaleString()+' ticks · '+plan.pages+' pages · estimated '+plan.estimate.memoryMiB+' MiB · budget '+plan.estimate.budgetMiB+' MiB');
              return;
            }
            if(action==='run'){
              const result=await simulateController(project,id,{limits,signal:abort.signal,guard,
                progress:(f,label)=>{if(worker===token)status(label+' · '+Math.round(100*f)+'%')}});
              guard();
              staged=result.trace;
              note=plan.ticks.toLocaleString()+' ticks · '+result.summary.simulationMs.toFixed(0)+' ms · '+result.summary.missing+' missing · ';
              if(result.summary.log)el(trace,'pre',result.summary.log);
            }
            if(staged?.key===plan.key)project=attachTrace(project,id,staged);
            data.result.project=project;
            if(!save){
              const reader=labWorker();
              const reply=await new Promise((resolve,reject)=>{
                const cancel=()=>reject(abort.signal.reason);
                abort.signal.addEventListener('abort',cancel,{once:true});
                reader.onerror=e=>reject(Error(e.message));
                reader.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.result);
                reader.postMessage({serial:1,compute:getCompute(),project,request:query});
              }).finally(()=>reader.terminate());
              guard();
              data.result.answer=reply;
            }
          }catch(e){if(abort.signal.aborted)return;throw e;}
          finally{if(worker===token){worker=null;stopButton.disabled=true;}}
        }
        if(save){
          await ctx.change({...ctx.snapshot(),lab:data.result.project.lab},id,'Behavior · '+title.value);
          w.close();return;
        }
        const row=data.result.answer.rows[0];
        status(note+'At +'+offset/1000+' s · '+row.details[0].label,row.value==null);
        for(const {label,value,unit} of row.details.slice(1)){
          const card=line(trace,'bw-cell');el(card,'span',label);
          el(card,'strong',value==null?'—':String(+value.toPrecision(7))+(unit?' '+unit:''));
        }
        result.scrollIntoView({block:'start'});
      }catch(error){status(error.message,true);}
    };
    task.postMessage({serial:1,compute:getCompute(),request:{mode:'actions',document:doc,studyOutputs:[]},project:ctx.snapshot()});
  }
  const seconds=input(footer,'Inspect at +s','seconds',Math.max(0,(ctx.time()-ctx.project.start)/1000),'number');
  const planButton=btn(footer,'Estimate',()=>run(false,'plan'));
  const runButton=btn(footer,'Run Python',()=>run(false,'run'),'primary');
  btn(footer,'Inspect',()=>run(false));
  btn(footer,'Next tick',()=>{seconds.value=(Math.floor(seconds.valueAsNumber/step.valueAsNumber+1e-8)+1)*step.valueAsNumber;run(false);});
  const stopButton=btn(footer,'Stop',()=>{stop();status('Stopped');});stopButton.disabled=true;
  btn(footer,'Commands',()=>download(json(prepare()),identity.value+'.commands.json','application/json'));
  btn(footer,old?'Apply changes':'Create controller',()=>run(true),'primary');
  info.textContent=program.python?'Inspect uses saved commands. Run Python to approve a new simulation. Apply changes to keep the trace. Saving changed code without running it leaves commands unavailable.':
    old?'Changes update linked outputs. Use Inspect before applying.':library[0].about;
  let nativeDraft,pythonDraft;
  engine.onchange=()=>{
    const next=engine.value;
    if((next==='python')===(priorRuntime==='python')){priorRuntime=next;return;}
    engine.value=priorRuntime;
    try{
      sync();
      if(next==='python'){
        nativeDraft=program;
        program=pythonDraft??{version:1,states:program.states,initial:program.initial,constants:program.constants,memory:program.memory,
          python:{source:'def step(sample, memory):\n    return {"mode": sample["mode"]}',channels:[],directions:[]}};
      }else{
        pythonDraft=program;
        program=nativeDraft??{version:1,states:program.states,initial:program.initial,constants:program.constants,memory:program.memory};
      }
      engine.value=priorRuntime=next;invalidate();draw(next==='python'?'Python':'Logic');
    }catch(e){status(e.message,true);}
  };
  draw(program.python?'Python':tab);
}
