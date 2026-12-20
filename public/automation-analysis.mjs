import {studySamples} from './study-outputs.mjs';
import {runSpecialist} from './specialist-dispatch.mjs';
import {chunkFor} from './automation-reports.mjs';
import {revisionKey} from './run-manifest.mjs';
import {problem} from './automation-tools.mjs';

const metadata=({inputs,...description})=>description;
export async function analyze(job){
  const result=await runSpecialist(job.project,job.input.request,{signal:job.controller.signal,
    onProgress:({fraction,stage})=>{job.progress=fraction;job.stage=stage}});
  job.solved=result;
  const rows=result.fields.map(field=>{
    const info=field.study.metadata,reader=studySamples(field);
    return {...info,count:reader.count,...(!reader.timed&&reader.at(0))};
  });
  for(let i=0;i<rows.length;i+=512)job.chunks.push(chunkFor(rows.slice(i,i+512),i));
  return {kind:'analysis',run:metadata(result.run),keys:[...new Set(rows.flatMap(r=>Object.keys(r)))],
    total:rows.length,headline:result.summary};
}
export async function samples(job,source,quantity){
  const fields=source.solved.fields;
  const keys=Array.isArray(quantity)?quantity:[quantity];
  const byPath=new Map(fields.map(f=>[f.study.metadata.quantity,f]));
  if(!keys.length||new Set(keys).size!==keys.length)throw problem('INVALID_ARGUMENT','Choose distinct output fields.','quantities');
  const selected=keys.map(k=>byPath.get(k));
  if(selected.some(f=>!f))throw problem('UNKNOWN_QUANTITY','No such output.','quantity','Page of_results on the analysis and copy its quantity.');
  return sampleStudy(job,selected,metadata(source.solved.run),Array.isArray(quantity));
}

// Both the local study picker and of_quantity read the same lazy providers.
// Only combine synchronous samples. Different histories need an explicit join.
export async function sampleStudy(job,fields,run,named=true){
  const meta=fields.map(f=>f.study.metadata);
  const readers=fields.map(studySamples);
  const first=readers.find(r=>r.timed)??readers[0];
  const columns=meta.map(m=>({id:named?m.quantity:'value',name:m.name,unit:m.unit,frame:m.frame,type:'number',interpolation:m.interpolation}));
  const mismatch=()=>problem('TIME_ALIGNMENT','The selected outputs use different clocks.','quantities','Open each series separately and choose a UTC join in Report Designer.');
  if(readers.some(r=>r.timed&&r.count!==first.count))throw mismatch();
  if(first.timed)columns.unshift({id:'time',name:'UTC',type:'time',unit:'ms'});
  job.total=first.count;
  let tick=performance.now();
  const size=Math.max(1,Math.min(512,Math.floor(16384/columns.length)));
  for(let offset=0;offset<first.count;offset+=size){
    job.controller.signal.throwIfAborted();
    const block=[];
    for(let i=offset;i<Math.min(first.count,offset+size);i++){
      const sample=first.at(i),row=first.timed?{time:sample.time}:{};
      for(const [k,r] of readers.entries()){
        const v=r===first?sample:r.at(r.timed?i:0);
        if(r.timed&&v.time!==sample.time)throw mismatch();
        row[named?meta[k].quantity:'value']=v.value;
      }
      block.push(row);
    }
    job.chunks.push(chunkFor(block,offset));
    job.completed+=block.length;
    job.progress=job.completed/job.total;
    if(performance.now()-tick>10){
      await new Promise(resolve=>setTimeout(resolve,0));
      tick=performance.now();
    }
  }
  return {kind:'quantity',keys:columns.map(c=>c.id),total:first.count,metadata:named?meta:meta[0],
    table:{name:meta.length===1?meta[0].name:run.domain+' · '+meta.length+' outputs',
      run,columns,epoch:run.epoch,time:first.timed?'time':undefined,revision:revisionKey(run.revision,named?JSON.stringify(meta.map(m=>m.quantity)):meta[0].quantity)}};
}

export async function scheduleRows(job,plan){
  const {runSchedule}=await import('./studio-schedule.mjs');
  const result=await runSchedule(job.project,plan,{compute:job.compute,signal:job.controller.signal,
    onProgress:p=>{job.progress=Math.max(job.progress,p.progress??0);job.stage=p.message}});
  job.solved={result,manifest:plan.manifest};
  const units={index:'1',task:'',event:'',owner:'',station:'',device:'',priority:'1',open:'ms',until:'ms',
    accepted:'',reason:'',start:'ms',end:'ms',duration:'s',power:'W',rate:'MB/s',beforeWh:'Wh',afterWh:'Wh',afterMB:'MB',taskId:'',offeredS:'s'};
  const columns=Object.entries(units).map(([id,unit])=>({id,unit,
    type:id==='accepted'?'boolean':!unit?'text':unit==='ms'?'time':'number'}));
  let accepted=0,totalSeconds=0;
  job.total=result.rows.length;
  for(let offset=0;offset<job.total;offset+=512){
    job.controller.signal.throwIfAborted();
    const block=result.rows.slice(offset,offset+512).map(r=>{
      const t=result.tasks[r.index];
      if(r.accepted){accepted++;totalSeconds+=(r.end-r.start)/1000}
      return {index:r.index,task:t.name,event:t.event,owner:t.owner,station:t.station,device:t.device,priority:t.priority,
        open:r.open,until:r.until,accepted:r.accepted,reason:r.reason,start:r.start??null,end:r.end??null,duration:r.span/1000,
        power:t.powerW,rate:t.rateMBs,beforeWh:r.beforeWh??null,afterWh:r.afterWh??null,afterMB:r.afterMB??null,
        taskId:t.id??null,offeredS:(r.until-r.open)/1000};
    });
    job.chunks.push(chunkFor(block,offset));job.completed+=block.length;
    if(offset%8192===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  const run=metadata(plan.manifest);
  return {kind:'schedule',keys:Object.keys(units),total:job.total,accepted,rejected:job.total-accepted,
    totalSeconds,unknown:result.unknown,table:{columns,run,revision:run.revision,epoch:run.epoch}};
}
