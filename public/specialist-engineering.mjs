import {telemetryUnit} from './engineering-settings.mjs';

export function engineeringSources(project){
  const model=project.workspace?.engineering;
  if(!model)return [];
  const parent=project.records.find(r=>r[0]===model.spacecraft);
  return [{id:'engineering',source:'@engineering',name:(parent?.[1]??'Unassigned')+' · Mission engineering'}];
}
const readable=key=>key.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ');
export function engineeringBatches(result){
  const {inputs,samples,metrics}=result;
  const units=key=>key.startsWith('calc_')?inputs.calculations?.find(q=>'calc_'+q.id===key)?.units||'1':telemetryUnit(key);
  const columns=keys=>Object.fromEntries(keys.filter(k=>k!=='time').map(k=>[k,[readable(k),units(k),'hold']]));
  const {stepS,keepEvery}=inputs.operations.timing;
  const keys=Object.keys(samples[0]??{}).filter(k=>samples.some(s=>Number.isFinite(s[k])||typeof s[k]==='boolean'));
  return [
    {id:'flight',title:'Mission telemetry',rows:samples,columns:columns(keys),gapSeconds:stepS*keepEvery},
    {id:'metrics',title:'Mission summary',summary:metrics,columns:columns(Object.keys(metrics))}
  ];
}
export const engineeringAdapter={
  label:'Mission engineering',worker:'engineering-worker.mjs',example:'@engineering',
  description:'Execute the saved mission with its spacecraft, hardware, stations and operations. Query flight telemetry and summary metrics.',
  summary:result=>({inputSha256:result.review.manifest.inputSha256,decision:result.review.decision,
    steps:result.metrics.steps,samples:result.samples.length,durationS:result.metrics.durationS}),
  batches:engineeringBatches
};
