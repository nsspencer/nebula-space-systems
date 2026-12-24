// Reuse the existing browser workers. Only the dispatcher knows the message
// protocol. Metadata can be browsed without serializing every numeric history.
import {buildGraph} from './lab-engine.mjs';
import {specialistPlan} from './specialist-state.mjs';
import {studyFields} from './study-outputs.mjs';
import {pntBatches,systemsBatches} from './specialist-fields.mjs';
import {engineeringAdapter,engineeringSources} from './specialist-engineering.mjs';
import {radiationAdapter,radiationSources} from './specialist-radiation.mjs';
import {rfAdapters,rfStudySources} from './specialist-rf.mjs';
import {scheduleSource,scheduleBatches} from './schedule-state.mjs';

const adapters={
  ...rfAdapters,
  'resource-schedule':{label:'Resource schedule',example:'@schedule:ops',
    description:'Rebuild a saved resource schedule and expose task, resource pool and occupancy results.',
    async solve({input:{project,plan}},{signal,onProgress}){
      const {runSchedule}=await import('./studio-schedule.mjs');
      return runSchedule(project,plan,{signal,onProgress:d=>onProgress({fraction:d.progress,stage:d.message})});
    },
    batches:scheduleBatches,summary:r=>({tasks:r.tasks.length,opportunities:r.rows.length,accepted:r.rows.filter(row=>row.accepted).length})},
  engineering:engineeringAdapter,
  radiation:radiationAdapter,
  pnt:{label:'Navigation & timing',worker:'pnt-worker.mjs',example:'@pnt:main',
    description:'Run a saved receiver study and expose timing, clock, geometry, navigation and guidance histories.',
    batches:(result,plan)=>pntBatches(result,plan.input.workspace.studies[0])},
  'spacecraft-systems':{label:'Spacecraft systems',worker:'vehicle-systems-worker.mjs',example:'bus',
    description:'Run an applied vehicleBus model with its linked loads. Expose state histories and engineering summary scalars.',
    batches:(result,plan)=>systemsBatches(result,plan.title)}
};
export function specialistCatalog(){
  return Object.entries(adapters).map(([id,{label,description,example}])=>({id,label,description,example:{id,source:example},
    inputSchema:{type:'object',required:['id','source'],additionalProperties:false,
      properties:{id:{const:id},source:{type:'string',minLength:1,...(id==='pnt'?{pattern:'^@pnt:[a-zA-Z0-9_-]+$'}:{}),
        ...(Object.hasOwn(rfAdapters,id)&&{const:example})},
        ...(id==='rf-spectrum'&&{at:{type:'integer',description:'UTC milliseconds within the scenario. Defaults to the scenario midpoint.'}})}}}));
}
export function specialistSources(project){
  return [
    ...(project.workspace?.pnt?.studies??[]).map(s=>({id:'pnt',source:'@pnt:'+s.id,name:s.name})),
    ...engineeringSources(project),...radiationSources(project),
    ...rfStudySources(project),
    ...(project.workspace?.schedules??[]).map(s=>({id:'resource-schedule',source:scheduleSource(s.id),name:s.name})),
    ...(project.lab?.nodes??[]).filter(n=>n.op==='vehicleBus').map(n=>({id:'spacecraft-systems',source:n.id,name:n.name}))
  ];
}
export async function runSpecialist(project,request,{signal,onProgress=()=>{}}={}){
  signal?.throwIfAborted();
  const g=buildGraph(project),plan=specialistPlan(project,g,request);
  const adapter=adapters[plan.id],run=plan.run;
  for(const dep of run.dependencies){
    const n=g.items.get(dep.id);
    if(n?.scienceLink)n.guardScience(g.objects);
    if(n?.specialist&&n.specialistState!=='current')throw Error('Refresh study input '+n.name+' before running '+plan.title+'.');
  }
  const {budgetWorker}=await import('./compute-settings.mjs');
  signal?.throwIfAborted();
  const result=adapter.solve?await adapter.solve(plan,{signal,onProgress}):await new Promise((resolve,reject)=>{
    const worker=budgetWorker(new URL('./'+adapter.worker,import.meta.url),adapter.label,
      {workerMiB:plan.workerMiB??96,final:data=>!!(data.result||data.error)});
    const finish=(error,output)=>{
      signal?.removeEventListener('abort',cancel);
      worker.terminate();
      if(error)reject(error);else resolve(output);
    };
    const cancel=()=>finish(signal.reason??new DOMException('Run cancelled.','AbortError'));
    signal?.addEventListener('abort',cancel,{once:true});
    worker.onerror=worker.onmessageerror=e=>finish(Error(e.message||'Unable to load '+adapter.label+' worker.'));
    worker.onmessage=({data})=>{
      if(data.error)return finish(Error(data.error));
      if(data.result)return finish(null,data.result);
      const fraction=data.progress??(data.count?data.i/data.count:0);
      try{onProgress({fraction,stage:data.trials?'Uncertainty trials':adapter.label});}
      catch(e){finish(e);}
    };
    try{
      onProgress({fraction:0,stage:adapter.label});
      signal?.throwIfAborted();
      worker.postMessage(plan.input);
    }catch(e){finish(e);}
  });
  signal?.throwIfAborted();
  const fields=studyFields(run,adapter.batches(result,plan));
  if(!fields.length)throw Error('The study produced no bindable quantities. Check the study window and saved configuration.');
  onProgress({fraction:1,stage:adapter.label});
  return {run,fields,summary:adapter.summary?.(result,plan)??result.summary};
}
