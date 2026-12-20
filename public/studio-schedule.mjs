// Deterministic, non-preemptive scheduling of existing Studio intervals.
// All accepted windows form half-open ranges on the same UTC clock.
import {buildGraph,isEvent} from './lab-engine.mjs';
import {makeNode} from './studio-script.mjs';
import {newId} from './scenario-contract.mjs';
import {csvTable} from './figures.mjs';
import {calculationDefaults} from './workspace-view.mjs';
import {inspectPathLimits} from './station-horizon.mjs';
import {dispatchQueue,compareReady} from './dispatch-order.mjs';
import {getCompute} from './compute-settings.mjs';
import {studyFields,offerStudyFields} from './study-outputs.mjs';
import {runExport,publishChannel} from './run-manifest.mjs';
import {validateScenario} from './scenarios.mjs';
import {FORMAT,taskFields,budgetDefaults,validateRecipe,prepareSchedule,scheduleSource,scheduleId,scheduleBatches} from './schedule-state.mjs';
export {prepareSchedule} from './schedule-state.mjs';

const check=(condition,message)=>{if(!condition)throw new Error(message)};
const seconds=rows=>rows.reduce((s,r)=>s+(r.end-r.start)/1000,0);
const utc=t=>new Date(t).toISOString();
function windows(rows,start,end){
  let last=start;
  for(const r of rows){
    check(Number.isSafeInteger(r.start)&&Number.isSafeInteger(r.end)&&r.start>=last&&r.end>r.start&&r.end<=end,
      'Supply ordered, disjoint windows inside the scenario.');
    last=r.end;
  }
  return rows;
}
// Integral of the charge gate, in milliseconds. Works for sparse sunlight
// and unknown availability, which contributes no charging time.
function chargeClock(rows){
  let duration=0;
  const marks=rows.map(({start,end})=>{
    const previous=duration;duration+=end-start;
    return {start,end,previous,total:duration};
  });
  function first(x,key){
    let a=0,b=marks.length;
    while(a<b){const m=(a+b)>>>1;if(marks[m][key]<x)a=m+1;else b=m}
    return marks[a];
  }
  return {
    at(t){const m=first(t,'end');return m?m.previous+Math.max(0,t-m.start):duration},
    time(x){const m=first(x,'total');return m?m.start+x-m.previous:Infinity}
  };
}

export function planSchedule({start,end,budget,tasks,availability,onProgress,signal}){
  const b={...budgetDefaults,...budget};
  validateRecipe({budget:b,tasks});
  check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&end>start,'Choose an increasing time window.');
  const times=id=>{
    const data=availability.get(id);
    check(Array.isArray(data?.yes),'Missing computed intervals for '+id+'.');
    return windows(data.yes,start,end);
  };
  const charge=chargeClock(b.chargeGate?times(b.chargeGate):[{start,end}]);
  const locks=new Map(),pools=new Map(),rows=[],unknown=[];
  const guard=Math.round(b.guardS*1000);
  const queue=dispatchQueue((a,c)=>a.ready-c.ready||
    (b.policy==='deadline'&&a.until-c.until)||compareReady('priority',tasks[a.index],tasks[c.index])||
    a.until-c.until||a.index-c.index);
  for(const [index,task] of tasks.entries()){
    if(!pools.has(task.owner))pools.set(task.owner,{at:start,energy:b.initialWh,stored:b.initialMB});
    const available=times(task.event),known=availability.get(task.event).known;
    const missing=known?(end-start)/1000-seconds(windows(known,start,end)):0;
    unknown.push({index,missing,count:available.length});
    for(const w of available){
      queue.push({index,open:w.start,ready:w.start,until:w.end,span:Math.round(task.durationS*1000)||w.end-w.start});
    }
  }
  const count=queue.length;
  let iterations=0;
  function retry(job,t,reason){
    if(t+job.span>job.until){rows.push({...job,accepted:false,reason});return}
    check(t>job.ready,'A resource retry did not advance the clock.');
    job.ready=t;job.waitedFor=reason;
    queue.push(job);
  }
  while(queue.length){
    if(iterations++%8192===0){
      signal?.throwIfAborted();
      onProgress?.({progress:rows.length/count,message:'Scheduling · '+rows.length+' of '+count+' windows'});
    }
    const job=queue.pop(),{index,ready,span,until}=job;
    const task=tasks[index],pool=pools.get(task.owner);
    const reject=reason=>rows.push({...job,accepted:false,reason});
    const need=task.powerW*span/3600000;
    if(ready+span>until){reject('Window too short');continue}
    if(task.powerW>b.maxW){reject('Power limit');continue}
    if(need>b.capacityWh-b.reserveWh+1e-9){reject('Battery capacity and reserve');continue}
    const resources=['owner','station','device'].filter(key=>task[key]);
    let blocked=ready,reason;
    for(const key of resources){
      const lock=locks.get(key+':'+task[key]);
      if(lock&&lock.until>blocked){
        blocked=lock.until;
        reason=({owner:'Spacecraft',station:'Station',device:'Device'})[key]+' busy · '+tasks[lock.index].name;
      }
    }
    if(blocked>ready){retry(job,blocked,reason);continue}
    const chargeStart=charge.at(pool.at),available=Math.min(b.capacityWh,pool.energy+b.chargeW*(charge.at(ready)-chargeStart)/3600000);
    if(available-need<b.reserveWh-1e-9){
      const required=Math.ceil((need+b.reserveWh-pool.energy)*3600000/b.chargeW);
      const next=b.chargeW>0?charge.time(chargeStart+required):Infinity;
      retry(job,next,'Battery reserve');continue;
    }
    const stored=pool.stored+task.rateMBs*span/1000;
    if(stored>b.capacityMB+1e-9){reject('Storage full');continue}
    if(stored< -1e-9){reject('Insufficient stored data');continue}
    pool.stored=Math.max(0,Math.min(b.capacityMB,stored));pool.energy=Math.max(b.reserveWh,available-need);pool.at=ready+span;
    for(const key of resources)locks.set(key+':'+task[key],{index,until:pool.at+guard});
    rows.push({...job,accepted:true,reason:job.waitedFor?'Waited for '+job.waitedFor:'Accepted',
      start:ready,end:ready+span,beforeWh:available,afterWh:pool.energy,afterMB:pool.stored});
  }
  rows.sort((a,b)=>a.ready-b.ready||a.index-b.index);
  return {start,end,rows,unknown,tasks,budget:b};
}

// Export ordinary windows rather than approximating events with a sampled
// signal. Balanced unions keep long schedules within graph depth limits.
export function scheduledFields(result,index=null,prefix='plan-'+newId().slice(0,10)){
  const selected=result.rows.filter(r=>r.accepted&&(index==null||r.index===index));
  check(selected.length,'No scheduled intervals in this selection.');
  const spans=[];
  for(const row of selected){
    const last=spans.at(-1);
    if(last&&row.start<=last.end)last.end=Math.max(row.end,last.end);
    else spans.push({start:row.start,end:row.end});
  }
  const title=(index==null?'Scheduled time':'Scheduled · '+result.tasks[index].name).slice(0,72);
  const nodes=spans.map((s,i)=>makeNode(prefix+'-'+i,'window',{name:title+' · '+(i+1),
    params:{startSeconds:(s.start-result.start)/1000,endSeconds:(s.end-result.start)/1000}}));
  let group=nodes.map(n=>n.id);
  while(group.length>1){
    const next=[];
    for(let i=0;i<group.length;i+=2){
      if(i+1===group.length){next.push(group[i]);continue}
      const id=prefix+'-'+nodes.length;
      nodes.push(makeNode(id,'or',{name:title+' · union '+nodes.length,refs:{a:group[i],b:group[i+1]}}));
      next.push(id);
    }
    group=next;
  }
  nodes.at(-1).name=title+' · snapshot';
  return {id:group[0],nodes};
}

export function scheduleCSV(result){return csvTable(scheduleRows(result));}
export function scheduleRows(result){
  return [['Task','Availability ID','Spacecraft pool','Station','Device','Priority','Opens UTC','Closes UTC','Status','Reason',
    'Scheduled start UTC','Scheduled stop UTC','Requested seconds','Power W','Data MB/s','Before Wh','After Wh','After MB','Task ID','Offered seconds'],
    ...result.rows.map(row=>{
      const t=result.tasks[row.index];
      return [t.name,t.event,t.owner,t.station,t.device,t.priority,utc(row.open),utc(row.until),row.accepted?'Accepted':'Rejected',row.reason,
        row.accepted?utc(row.start):'',row.accepted?utc(row.end):'',row.span/1000,t.powerW,t.rateMBs,row.beforeWh,row.afterWh,row.afterMB,
        t.id??'',(row.until-row.open)/1000];
    })];
}

export async function runSchedule(project,{recipe:{budget,tasks},sources},{signal,onProgress,compute=getCompute()}){
  signal?.throwIfAborted();
  const {launchPlanning}=await import('./delivery-planning-view.mjs');
  return launchPlanning('resource',{start:project.start,end:project.end,budget,tasks},
    {sources,project,compute},{signal,onProgress});
}

// Shared, detached write path. Validation runs against the current inputs
// before either the browser session or the GUI can commit the result.
export function editSchedule(project,{source,name,recipe},remove=false){
  const id=scheduleId(source),rows=[...(project.workspace?.schedules??[])];
  const index=rows.findIndex(item=>item.id===id);
  const live=(project.lab?.nodes??[]).filter(n=>n.specialist?.request?.source===source);
  let estimate;
  if(remove){
    check(index>=0,'No saved schedule '+source+'.');
    check(!live.length,'Remove live bindings first: '+live.map(n=>n.id).join(', ')+'. Frozen copies may remain.');
    rows.splice(index,1);
  }else{
    const plan=prepareSchedule(project,buildGraph(project),recipe,source);
    estimate=plan.estimate;
    const scopes=new Set(plan.recipe.tasks.flatMap(t=>['task/'+t.id,'pool/'+t.owner]));
    for(const n of live){
      const key=n.specialist.quantity.split('/').slice(0,2).join('/');
      check(scopes.has(key),'Keep '+key+' or remove its live binding '+n.id+' first. Frozen copies may remain.');
    }
    const item={id,name,recipe:plan.recipe};
    if(index<0)rows.push(item);else rows[index]=item;
  }
  const next=validateScenario({...project,workspace:{...project.workspace,schedules:rows}});
  const graph=buildGraph(next);
  const pending=live.filter(n=>graph.items.get(n.id)?.specialistState!=='current').map(n=>n.id);
  return {project:next,source,estimate,pending,saved:next.workspace.schedules.find(item=>item.id===id)};
}
export async function executeScheduleEdit(a,{source,expected,signal,check:grant,checkRevision,publish,problem}){
  signal.throwIfAborted();checkRevision(expected);
  const list=a.mode==='list',remove=['previewRemove','remove'].includes(a.mode),commit=['save','remove'].includes(a.mode);
  if(!list){grant('write');checkRevision(a.revision);}
  try{
    const allowed=['mode','source',...(!list?['revision']:[]),...(!list&&!remove?['name','recipe']:[])];
    for(const key of Object.keys(a))check(allowed.includes(key),'Unexpected '+key+' for '+a.mode+'.');
    if(list){
      if(a.source!==undefined)scheduleId(a.source);
      const rows=(source.workspace?.schedules??[]).filter(s=>!a.source||scheduleSource(s.id)===a.source)
        .map(s=>({...s,source:scheduleSource(s.id),request:{id:'resource-schedule',source:scheduleSource(s.id)}}));
      return {total:rows.length,rows};
    }
    check(remove||['previewSave','save'].includes(a.mode),'Choose a supported schedule operation.');
    const {project,...result}=editSchedule(source,a,remove);
    return {...result,committed:commit,...(commit&&{scenario:publish(project,expected,signal)})};
  }catch(e){
    if(e.code||e.name==='AbortError')throw e;
    throw problem('INVALID_SCHEDULE',e.message,'source','Use of_schedule list to inspect stored IDs. Check the recipe and any live dependencies.');
  }
}
export async function openSchedule(ctx,change){
  const {download}=await import('./studio-plot.mjs');
  const {el,btn,input,select}=ctx,w=ctx.windowFor('schedule','Resource schedule','wide');
  const g=ctx.graph,host=w.body,objects=[...g.objects.values()];
  const labels=list=>Object.fromEntries(list.map(n=>[n.id,n.name]));
  const events={...labels(objects.filter(n=>isEvent(n)&&!n.owner)),...labels(objects.filter(n=>isEvent(n)&&n.owner))};
  if(!Object.keys(events).length){
    el(host,'p','Add an access relationship, condition or interval list to supply scheduling opportunities.');
    btn(host,'Open Analysis Workbench',()=>ctx.manager('workbench'),'primary');
    return;
  }
  const spacecraft={pool:'Shared pool',...labels(objects.filter(n=>n.record))};
  const stations={'':'None',...labels(objects.filter(n=>n.point))};
  const devices={'':'None',...labels(objects.filter(n=>n.device))};
  const info=el(host,'p','Each valid window is one opportunity. Tasks run in time order. Choose how to break ties at the same start. A task can wait for a free resource or enough charge, provided it still fits.');
  info.className='sd-source';
  const form=el(host,'div');
  const saved=el(form,'div','','sd-pair');
  const choose=select(saved,'Saved in this scenario','savedSchedule',{'':'Choose a schedule'});
  const scheduleName=input(saved,'Schedule name','scheduleName','Operations','text',{maxLength:120});
  const savedActions=el(form,'div','','sd-actions');
  const detail=el(form,'div','','sd-source');
  let loaded;
  function entries(){return ctx.project.workspace?.schedules??[];}
  function selection(){return entries().find(s=>s.id===choose.value);}
  function showSaved(){
    choose.replaceChildren(new Option('Choose a schedule',''));
    for(const item of entries())choose.add(new Option(item.name,item.id));
    choose.value=loaded?.id??'';
    update.disabled=!loaded;
    detail.textContent=loaded?scheduleSource(loaded.id)+' · Bind live results in Analysis → Study outputs.':
      'Save a named schedule to bind live results. File recipes remain portable.';
    choose.onchange();
  }
  const load=btn(savedActions,'Load saved',()=>{
    const item=selection();check(item,'Choose an existing schedule.');
    loadRecipe(item.recipe);loaded=item;scheduleName.value=item.name;showSaved();
    w.notice.textContent='Loaded '+item.name+'.';
  });
  btn(savedActions,'Save as new',()=>saveSchedule(false));
  const update=btn(savedActions,'Update schedule',()=>saveSchedule(true));
  const remove=btn(savedActions,'Remove saved',async()=>{
    const item=selection();check(item,'Choose an existing schedule.');
    const {project}=editSchedule(ctx.snapshot(),{source:scheduleSource(item.id)},true);
    await change(project,ctx.selected,'Remove '+item.name);
    if(item.id===loaded?.id)loaded=null;
    showSaved();invalidate();w.notice.textContent='Removed '+item.name+'. Undo with Ctrl+Z.';
  });
  choose.onchange=()=>{
    load.disabled=remove.disabled=!selection();
    update.disabled=!loaded||loaded.id!==choose.value;
  };
  async function saveSchedule(replace){
    if(replace){
      const current=entries().find(s=>s.id===loaded?.id);
      check(current&&JSON.stringify(current)===JSON.stringify(loaded),'Saved schedule changed. Load the current version before updating.');
    }
    const id=replace?loaded.id:'ops-'+newId().slice(0,12);
    const {project,saved,pending}=editSchedule(ctx.snapshot(),{source:scheduleSource(id),name:scheduleName.value,recipe:recipe()});
    await change(project,ctx.selected,'Save '+saved.name);
    loaded=saved;
    loadRecipe(saved.recipe);showSaved();
    w.notice.textContent='Saved '+saved.name+'. '+(pending.length?pending.length+' live outputs need refresh.':'Open Study outputs to bind results.');
  }
  const policy=select(form,'Dispatch competing tasks','policy',{priority:'Priority',deadline:'Earliest deadline'},'priority');
  const budget=el(form,'details');el(budget,'summary','Resource budgets and timing');
  el(budget,'p','Each spacecraft or shared pool gets its own identical battery and storage budget. Charging is idle-only. The guard occupies all selected resources after a task.','sd-source');
  const grid=el(budget,'div','','sd-pair'),numbers={};
  const fields={capacityWh:'Battery capacity · Wh',initialWh:'Starting charge · Wh',reserveWh:'Reserve · Wh',chargeW:'Idle charging · W',
    maxW:'Maximum task load · W',capacityMB:'Storage capacity · MB',initialMB:'Starting data · MB',guardS:'Guard after task · s',stepS:'Event search step · s'};
  const defaults={...budgetDefaults,stepS:calculationDefaults(ctx.project).eventStep};
  for(const [key,title] of Object.entries(fields))numbers[key]=input(grid,title,key,defaults[key],'number',{min:key==='stepS'?.1:0});
  const gate=select(grid,'Charge during','chargeGate',{'':'All idle time',...events});
  const list=el(form,'div'),items=[];
  const actions=el(form,'div','','sd-actions');
  const output=el(host,'div','','sd-summary');
  const invalidate=()=>{output.replaceChildren();w.studyOutputs=[];w.notice.textContent=''};
  form.addEventListener('input',invalidate);
  function add(task){
    invalidate();
    const panel=el(list,'details');
    panel.open=true;
    const heading=el(panel,'summary');
    const fields=el(panel,'div','','sd-pair');
    fields.style.marginTop='10px';
    const id=task?.event??(Object.hasOwn(events,ctx.selected)?ctx.selected:Object.keys(events)[0]);
    const controls={
      event:select(fields,'Availability','event',events,id,true),
      name:input(fields,'Task name','name',task?.name??events[id],'text',{maxLength:100}),
      id:input(fields,'Task ID · assigned on save','taskId',task?.id??'','text',{required:false,maxLength:96}),
      owner:select(fields,'Spacecraft or pool','owner',spacecraft,task?.owner),
      station:select(fields,'Exclusive station','station',stations,task?.station),
      device:select(fields,'Exclusive device','device',devices,task?.device),
      durationS:input(fields,'Duration · s (0 for full window)','durationS',task?.durationS??60,'number',{min:0}),
      priority:input(fields,'Priority · higher first','priority',task?.priority??1,'number',{min:0,max:1000}),
      powerW:input(fields,'Task load · W','powerW',task?.powerW??10,'number',{min:0}),
      rateMBs:input(fields,'Data · MB/s (+ store, − transmit)','rateMBs',task?.rateMBs??0,'number')
    };
    const title=()=>{heading.textContent=(controls.name.value||'Task')+' · '+spacecraft[controls.owner.value]+
      ' · '+(controls.durationS.valueAsNumber?controls.durationS.value+' s':'full window')};
    function suggest(){
      const source=controls.event.value;
      const ids=[...g.walk(source)];
      controls.owner.value=ids.find(k=>Object.hasOwn(spacecraft,k))??'pool';
      controls.station.value=ids.find(k=>Object.hasOwn(stations,k))??'';
      controls.device.value=ids.find(k=>Object.hasOwn(devices,k))??'';
      title();
    }
    const limits=el(panel,'details');
    el(limits,'summary','Availability and effective limits');
    const body=el(limits,'div','','sd-source');
    function inspect(){
      body.replaceChildren();
      const paths=inspectPathLimits(ctx.project,g,controls.event.value);
      for(const path of paths)el(body,'p',path.name+' · '+path.summary);
      if(!paths.length)el(body,'p','No direct access gate in the selected calculation.');
      el(body,'p','Availability supplies the time windows. Selecting an exclusive station or device reserves it without adding a visibility test.');
    }
    if(!task)suggest();else title();
    inspect();
    let prior=events[id];
    controls.event.onchange=()=>{
      if(controls.name.value===prior)controls.name.value=events[controls.event.value];
      prior=events[controls.event.value];suggest();inspect();
    };
    panel.addEventListener('input',title);
    const buttonRow=el(panel,'div','','sd-actions');
    btn(buttonRow,'Duplicate task',()=>{const {id,...task}=readTask(controls);add({...task,name:(task.name+' copy').slice(0,100)})});
    btn(buttonRow,'Remove task',()=>{
      if(items.length<2)throw new Error('Keep at least one task.');
      items.splice(items.indexOf(controls),1);panel.remove();invalidate();
    });
    items.push(controls);
  }
  function readTask(controls){
    const task=Object.fromEntries(taskFields.map(key=>[key,controls[key].type==='number'?controls[key].valueAsNumber:controls[key].value]));
    const id=controls.id.value.trim();if(id)task.id=id;
    return task;
  }
  function recipe(){
    const settings={chargeGate:gate.value,policy:policy.value};
    for(const [key,control] of Object.entries(numbers))settings[key]=control.valueAsNumber;
    const data={format:FORMAT,budget:settings,tasks:items.map(readTask)};
    return prepareSchedule(ctx.project,ctx.graph,data).recipe;
  }
  function loadRecipe(data){
    validateRecipe(data,ctx.graph);
    for(const t of data.tasks)check(Object.hasOwn(events,t.event),'Choose a named availability interval.');
    check(!data.budget.chargeGate||Object.hasOwn(events,data.budget.chargeGate),'Choose a named charging interval.');
    for(const [key,control] of Object.entries(numbers))control.value=data.budget[key];
    gate.value=data.budget.chargeGate;list.replaceChildren();items.length=0;
    policy.value=data.budget.policy??'priority';
    for(const task of data.tasks)add(task);
  }
  showSaved();
  add();
  btn(actions,'Add task',()=>add());
  const run=btn(actions,'Build schedule',compute,'primary');
  let pending;
  const stop=btn(host,'Stop scheduling',()=>pending?.abort());stop.hidden=true;
  w.dispose=()=>pending?.abort();
  btn(actions,'Save recipe',()=>download(JSON.stringify(recipe(),null,2),'resource-schedule.json','application/json'));
  const picker=el(form,'input');picker.type='file';picker.accept='.json';picker.hidden=true;
  btn(actions,'Load recipe',()=>picker.click());
  picker.onchange=async()=>{
    const file=picker.files[0];if(!file)return;
    picker.value='';
    try{
      const data=JSON.parse(await file.text());
      check(data?.format===FORMAT,'Choose a Studio resource schedule recipe.');
      loadRecipe(prepareSchedule(ctx.project,ctx.graph,data).recipe);
      loaded=null;showSaved();
      w.notice.textContent='Recipe loaded. Check resource assumptions for the current scenario.';
    }catch(e){ctx.notice(e.message,true)}
  };
  async function compute(){
    invalidate();
    const p=ctx.snapshot(),data=recipe(),{tasks,budget}=data;
    const named=loaded&&JSON.stringify(loaded.recipe)===JSON.stringify(data)?loaded:null;
    const plan=prepareSchedule(p,ctx.graph,data,named?scheduleSource(named.id):undefined);
    const {sources,signatures,manifest}=plan;
    function current(){
      if(named)check(entries().some(item=>item.id===named.id&&JSON.stringify(item.recipe)===JSON.stringify(data)),
        'The saved schedule changed. Load the current version and rebuild.');
      check(sources.every((id,i)=>ctx.graph.items.has(id)&&ctx.graph.signature(id,0)===signatures[i]),
        'The scenario changed. Build the schedule again.');
      validateRecipe(data,ctx.graph);
    }
    form.inert=true;run.disabled=true;stop.hidden=false;pending=new AbortController();
    try{
      w.notice.textContent='Preparing '+tasks.length+' tasks and '+sources.length+' source intervals…';
      const result=await runSchedule(p,plan,{signal:pending.signal,onProgress:d=>w.notice.textContent=d.message});
      if(!host.isConnected)return;
      current();
      render(result,current,manifest);
      w.notice.textContent='Computed snapshot · Rebuild after changing the source scenario.';
      output.scrollIntoView({block:'nearest'});
    }catch(error){if(error.name!=='AbortError')throw error;w.notice.textContent='Scheduling stopped.';}
    finally{run.disabled=false;form.inert=false;pending=null;stop.hidden=true;}
  }
  function render(result,current,manifest){
    const {tasks,rows}=result,accepted=rows.filter(r=>r.accepted),skipped=rows.length-accepted.length;
    const n=x=>String(+x.toPrecision(5));
    el(output,'strong',accepted.length+' scheduled · '+skipped+' rejected · '+n(seconds(accepted)/60)+' task minutes');
    for(const {index,missing,count} of result.unknown){
      if(missing||!count)el(output,'p',tasks[index].name+' · '+count+' windows · '+n(missing)+' s unavailable','sd-warning');
    }
    const options=el(output,'div','','sd-actions');
    offerStudyFields(ctx,w,studyFields(manifest,scheduleBatches(result)),options);
    if(!rows.length){el(output,'p','No qualifying windows. Check the source intervals.');return}
    const chosen=select(options,'Task scope','scope',{'all':'All tasks',...Object.fromEntries(tasks.map((t,i)=>[i,t.name]))},'all');
    const filter=select(options,'Status','status',{all:'All opportunities',ok:'Scheduled',no:'Rejected'});
    function provenance(){
      let state='current';
      try{current()}catch{state='stale'}
      return runExport(manifest,state);
    }
    btn(options,'Export all CSV',()=>download(scheduleCSV(result),'resource-schedule-'+provenance().run.state+'-'+manifest.revision+'.csv','text/csv'));
    btn(options,'Run JSON',()=>download(JSON.stringify(provenance()),'resource-schedule-'+manifest.revision+'.json','application/json'));
    btn(options,'Export selection…',async()=>{
      const subset=rows.filter(r=>(index()==null||index()===r.index)&&(filter.value==='all'||r.accepted===(filter.value==='ok')));
      if(!subset.length){w.notice.textContent='No rows match these filters.';return;}
      const {openExport}=await import('./studio-export.mjs');
      openExport({title:'Resource schedule · all matching rows',filename:'resource-schedule',rows:scheduleRows({...result,rows:subset}),
        metadata:{...provenance(),scope:chosen.value,status:filter.value}});
    });
    const tableHost=el(output,'div','','sd-access-list');
    const controls=el(output,'div','','sd-actions');
    const index=()=>chosen.value==='all'?null:+chosen.value;
    const publish=btn(controls,'Add scheduled intervals',async()=>{
      current();
      const {id,nodes}=scheduledFields(result,index());
      const p=structuredClone(ctx.snapshot());p.lab??=structuredClone(ctx.graph.lab);
      for(const node of nodes)publishChannel(p.lab,node,manifest,node.name);
      await change(p,id,'Add scheduled intervals');
      ctx.pin(id);
      w.notice.textContent='Pinned a snapshot using fixed offsets from the scenario start.';
    },'primary');
    el(controls,'span','Publishes the selected task scope as fixed windows.','sd-source');
    const pages=el(output,'div','','sd-actions');
    let page=0;
    function draw(){
      const selected=rows.filter(r=>index()==null||index()===r.index);
      publish.disabled=!selected.some(r=>r.accepted);
      const visible=selected.filter(r=>filter.value==='all'||r.accepted===(filter.value==='ok'));
      tableHost.replaceChildren();pages.replaceChildren();
      const table=el(tableHost,'table'),tr=el(table,'tr');
      for(const key of ['Start UTC','Task','Status','Seconds','After Wh','After MB','Reason'])el(tr,'th',key);
      for(const r of visible.slice(page*80,(page+1)*80)){
        const tr=el(table,'tr'),t=r.start??r.open;
        btn(el(tr,'td'),utc(t).replace('T',' ').replace('Z',''),()=>ctx.seek(t));
        el(tr,'td',tasks[r.index].name);el(tr,'td',r.accepted?'Scheduled':'Rejected');
        for(const v of [r.span/1000,r.afterWh,r.afterMB])el(tr,'td',v==null?'—':n(v));
        el(tr,'td',r.reason);
      }
      if(!visible.length)el(tableHost,'p','No matching opportunities.');
      if(visible.length>80){
        btn(pages,'Previous',()=>{page--;draw()}).disabled=!page;
        el(pages,'span',page+1+' / '+Math.ceil(visible.length/80));
        btn(pages,'Next',()=>{page++;draw()}).disabled=(page+1)*80>=visible.length;
      }
      tableHost.scrollTop=0;
    }
    filter.onchange=chosen.onchange=()=>{page=0;draw()};draw();
  }
}
