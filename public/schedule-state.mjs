// Pure recipe and dependency contract used by project validation, Studio,
// the command dispatcher and live output freshness checks. No worker imports.
import {studyRun,revisionKey} from './run-manifest.mjs';
import {calculationDefaults} from './workspace-view.mjs';

const isEvent=n=>n?.type==='condition'||n?.type==='interval';
export const FORMAT='orbital-field.resource-schedule.v1';
const check=(condition,message)=>{if(!condition)throw new Error(message)};
const numeric=(x,lo=0,hi=1e9)=>Number.isFinite(x)&&x>=lo&&x<=hi;
const validText=s=>typeof s==='string'&&s.trim().length>0&&s.length<=120&&!/[\x00-\x1f]/.test(s);
export const taskFields=['event','name','owner','station','device','durationS','priority','powerW','rateMBs'];
export const budgetDefaults={capacityWh:100,initialWh:80,reserveWh:10,chargeW:10,maxW:100,capacityMB:1024,initialMB:0,guardS:0,stepS:10,chargeGate:''};
export function validateRecipe({budget:b,tasks},g){
  check(b&&numeric(b.capacityWh,1e-6)&&numeric(b.initialWh,0,b.capacityWh)&&numeric(b.reserveWh,0,b.initialWh),
    'Check battery capacity, initial charge and reserve in Wh.');
  check(numeric(b.capacityMB)&&numeric(b.initialMB,0,b.capacityMB),'Check storage capacity and initial contents.');
  check(numeric(b.chargeW)&&numeric(b.maxW)&&numeric(b.guardS,0,86400)&&numeric(b.stepS,.1,86400),'Check power limits, guard time and event step.');
  check(b.chargeGate===''||validText(b.chargeGate)&&(!g||isEvent(g.objects.get(b.chargeGate))),'Choose a valid charging interval.');
  check(!b.policy||['priority','deadline'].includes(b.policy),'Choose priority or earliest deadline.');
  check(Array.isArray(tasks)&&tasks.length>=1,'Add a task definition.');
  for(const t of tasks){
    check(t&&validText(t.event)&&validText(t.name)&&validText(t.owner)&&typeof t.station==='string'&&typeof t.device==='string',
      'Each task needs a name, availability and resource pool.');
    check(numeric(t.durationS,0,Number.MAX_SAFE_INTEGER/1000)&&(!t.durationS||t.durationS>=.001)&&numeric(t.priority,0,1000)&&numeric(t.powerW)&&numeric(t.rateMBs,-1e9),
      'Check duration, priority, power and data rate for '+t.name+'.');
    if(g){
      check(isEvent(g.objects.get(t.event)),'Missing availability for '+t.name+'.');
      check(t.owner==='pool'||g.objects.get(t.owner)?.record,'Missing spacecraft for '+t.name+'.');
      check(!t.station||g.objects.get(t.station)?.point,'Missing station for '+t.name+'.');
      check(!t.device||g.objects.get(t.device)?.device,'Missing device for '+t.name+'.');
    }
  }
}

const plain=v=>v&&Object.getPrototypeOf(v)===Object.prototype;
function only(value,fields,title){
  check(plain(value),title+' must be an object.');
  for(const k of Object.keys(value))check(fields.includes(k),'Unknown '+title+' field '+k+'.');
}
const validId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-][\w.:-]{0,95}$/.test(s)&&!['__proto__','prototype','constructor'].includes(s);
export const scheduleSource=id=>'@schedule:'+id;
export function scheduleId(source){
  const id=typeof source==='string'&&source.startsWith('@schedule:')?source.slice(10):'';
  check(validId(id),'Choose a stable schedule source such as @schedule:operations.');
  return id;
}
function normalizedRecipe(p,raw,g){
  only(raw,['format','budget','tasks'],'schedule recipe');
  check((!raw.format||raw.format===FORMAT)&&Array.isArray(raw.tasks),'Choose a resource schedule recipe.');
  if(raw.budget!==undefined)only(raw.budget,[...Object.keys(budgetDefaults),'policy'],'schedule budget');
  const budget={...budgetDefaults,stepS:calculationDefaults(p).eventStep,policy:'priority',...raw.budget};
  const ids=new Set(),tasks=raw.tasks.map(t=>{
    only(t,[...taskFields,'id'],'task');
    const values={owner:'pool',station:'',device:'',priority:1,powerW:0,rateMBs:0,durationS:0,...t};
    const task=Object.fromEntries(taskFields.map(k=>[k,values[k]]));
    if(t.id!==undefined){
      check(validId(t.id)&&!ids.has(t.id),'Supply distinct stable task IDs.');
      ids.add(t.id);task.id=t.id;
    }
    return task;
  });
  const recipe={format:FORMAT,budget,tasks};
  validateRecipe(recipe,g);
  return recipe;
}
// ID-free v1 recipes remain valid. Generate reproducibly, matching only
// unambiguous task identities. An explicit ID survives a rename or reassignment.
function identify(tasks,previous){
  const identity=t=>JSON.stringify([t.name,t.event,t.owner,t.station,t.device]);
  const used=new Set(tasks.map(t=>t.id).filter(Boolean)),keys=new Map();
  for(const t of previous?.tasks??[]){
    const key=identity(t);
    if(!keys.has(key))keys.set(key,[]);
    if(!used.has(t.id))keys.get(key).push(t.id);
  }
  const pending=new Set();
  for(const task of tasks)if(!task.id){
    const key=identity(task),candidates=keys.get(key)??[];
    check(candidates.length<2&&!pending.has(key),'Ambiguous task '+task.name+'. Supply distinct stable task IDs.');
    pending.add(key);
    const id=candidates[0]??'task-'+revisionKey(key);
    check(!used.has(id),'Conflicting task identity. Supply distinct task IDs.');
    used.add(id);task.id=id;
  }
}
export function normalizeSchedules(p,rows){
  check(Array.isArray(rows),'Saved resource schedules must be a list.');
  const ids=new Set();
  return rows.map(item=>{
    only(item,['id','name','recipe'],'saved schedule');
    const {id,name}=item;
    check(validId(id)&&!ids.has(id),'Choose distinct saved schedule IDs.');
    check(validText(name),'Provide a schedule name of 1 to 120 characters.');
    ids.add(id);
    const recipe=normalizedRecipe(p,item.recipe);
    identify(recipe.tasks);
    return {id,name:name.trim(),recipe};
  });
}
export function scheduleRefs({budget,tasks}){
  const refs={};
  if(budget.chargeGate)refs.charging=budget.chargeGate;
  for(const t of tasks)for(const key of ['event','owner','station','device']){
    if(t[key]&&!(key==='owner'&&t[key]==='pool'))refs[t.id+' · '+key]=t[key];
  }
  return refs;
}
export function prepareSchedule(p,g,raw,source='@schedule'){
  const recipe=normalizedRecipe(p,raw,g),{tasks,budget}=recipe;
  if(source!=='@schedule'){
    const id=scheduleId(source);
    identify(tasks,p.workspace?.schedules?.find(item=>item.id===id)?.recipe);
  }
  const sources=[...new Set([...tasks.map(t=>t.event),budget.chargeGate].filter(Boolean))];
  const signatures=sources.map(id=>g.signature(id,0));
  const manifest=studyRun(p,'resource-schedule',source,
    {recipe,sources:sources.map((id,i)=>[id,signatures[i]])},
    [...sources.flatMap(id=>[...g.walk(id)]),...tasks.flatMap(t=>[t.owner==='pool'?'':t.owner,t.station,t.device])],
    {eventStep:budget.stepS,policy:budget.policy,boundaryMs:1,model:'Non-preemptive resource schedule v1'});
  const estimate={sources:sources.length,tasks:tasks.length,spanSeconds:(p.end-p.start)/1000,
    searchSamples:sources.length*(1+Math.ceil((p.end-p.start)/1000/budget.stepS))};
  return {sources,signatures,manifest,recipe,estimate};
}
export function schedulePlan(project,g,request){
  const {id,source}=request;
  const entry=project.workspace?.schedules?.find(item=>scheduleSource(item.id)===source);
  check(entry,'Restore the saved resource schedule '+source+' or choose another named plan.');
  const plan=prepareSchedule(project,g,entry.recipe,source);
  return {id,source,run:plan.manifest,title:entry.name,input:{project,plan}};
}
// Follow the current definitions, not the previous publication, so changing an
// event to consume the very schedule that it opens fails before any new solve.
export function checkScheduleCycles(p,g){
  const schedules=p.workspace?.schedules;
  if(!schedules?.length)return;
  const entries=new Map(schedules.map(s=>[scheduleSource(s.id),s.recipe]));
  const done=new Set(),visiting=new Set();
  function visit(id){
    if(done.has(id))return;
    check(!visiting.has(id),'Circular schedule dependency at '+id+'. Use a frozen result or independent event.');
    visiting.add(id);
    const request=g.items.get(id)?.specialist?.request;
    if(request?.id==='resource-schedule')visit(request.source);
    else if(entries.has(id)){
      const {tasks,budget}=entries.get(id);
      for(const task of tasks)visit(task.event);
      if(budget.chargeGate)visit(budget.chargeGate);
    }else for(const k of g.inputs.get(id)??[])visit(k);
    visiting.delete(id);done.add(id);
  }
  for(const id of entries.keys())visit(id);
}

const counts={
  count:['Opportunities','1'],accepted:['Scheduled','1'],rejected:['Rejected','1'],offered:['Opportunity time','s'],
  requested:['Requested duration','s'],duration:['Scheduled time','s'],wait:['Accepted queue delay','s'],
  energyWh:['Task energy','Wh'],dataMB:['Net storage change','MB'],acceptance:['Accepted opportunities','%']
};
const statusColumns={
  active:['Active','1','hold'],reserved:['Occupied including guard','1','hold'],
  powerW:['Task load','W','hold'],rateMBs:['Storage rate','MB/s','hold']
};
// Sparse breakpoints on the native millisecond clock. Adjacent transitions
// have a single row, with the newer (right-hand) state winning.
function history({start,end,budget},accepted){
  const rows=[];
  const push=(time,task,reserved)=>{
    if(time>=end)return;
    const row={time,active:task?1:0,reserved:task||reserved?1:0,powerW:task?.powerW??0,rateMBs:task?.rateMBs??0};
    if(time===rows.at(-1)?.time)rows.pop();
    rows.push(row);
  };
  const guard=Math.round(1000*budget.guardS);
  push(start);
  for(const {row,task} of accepted){
    push(row.start,task);
    push(row.end,null,guard>0);
    if(guard)push(row.end+guard);
  }
  if(rows.at(-1).time<end-1)rows.push({...rows.at(-1),time:end-1});
  return rows;
}
export function scheduleBatches(result){
  const byOwner=new Map(),{tasks,budget}=result;
  const group=(id,title)=>({id,title,accepted:[],summary:{count:0,accepted:0,rejected:0,offered:0,
    requested:0,duration:0,wait:0,energyWh:0,dataMB:0}});
  const byTask=tasks.map((task,i)=>{
    if(!byOwner.has(task.owner))byOwner.set(task.owner,group('pool/'+task.owner,
      task.owner==='pool'?'Shared pool':'Pool · '+task.owner));
    const g=group(task.id?'task/'+task.id:'task-'+i,task.name);
    g.summary.unavailable=result.unknown[i].missing;
    return g;
  });
  for(const row of result.rows){
    const task=tasks[row.index];
    for(const g of [byTask[row.index],byOwner.get(task.owner)]){
      const s=g.summary;
      s.count++;s.offered+=(row.until-row.open)/1000;s.requested+=row.span/1000;
      if(!row.accepted){s.rejected++;continue;}
      const duration=(row.end-row.start)/1000;
      s.accepted++;s.duration+=duration;s.wait+=(row.start-row.open)/1000;
      s.energyWh+=task.powerW*duration/3600;s.dataMB+=task.rateMBs*duration;
      g.accepted.push({task,row});
    }
  }
  const batches=[];
  function add({id,title,summary,accepted},pool){
    const columns={...counts};
    if(summary.count)summary.acceptance=100*summary.accepted/summary.count;
    if(pool){
      summary.storageMB=accepted.at(-1)?.row.afterMB??budget.initialMB;
      summary.minimumWh=accepted.reduce((a,{row})=>Math.min(a,row.afterWh),budget.initialWh);
      columns.storageMB=['Ending storage','MB'];columns.minimumWh=['Minimum battery charge','Wh'];
    }else columns.unavailable=['Availability unknown','s'];
    batches.push({id,title,summary,columns},
      {id,title,rows:history(result,accepted),frame:'Resource schedule · UTC',columns:statusColumns});
  }
  for(const item of byTask)add(item,false);
  for(const item of byOwner.values())add(item,true);
  return batches;
}
