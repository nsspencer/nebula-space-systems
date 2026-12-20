// Shared capture path for Studio and reviewed automation snapshots.
import {newId,SCENARIO_PROVENANCE,summarizeProviders} from './scenario-contract.mjs';
import {trajectoryProvider,earthFixedProvider} from './trajectory.mjs';
import {captureRun} from './run-manifest.mjs';

export function reportSources(graph,id){
  return [...graph.walk(id)].flatMap(key=>{
    const record=graph.objects.get(key)?.record;
    return record?[{id:record[0],name:record[1],provider:trajectoryProvider(record[16])}]:[];
  });
}
export function captureReport(project,g,raw){
  return captureRun(project,g,raw.id,{kind:raw.kind,sampleSeconds:raw.stepSeconds,
    eventStep:raw.eventStep??raw.stepSeconds,boundaryMs:1,selection:raw.selection,block:raw.block,
    sources:reportSources(g,raw.id),analysis:SCENARIO_PROVENANCE.analysis});
}
export function reportEvidence(project,graph,raw,{name,view,run=captureReport(project,graph,raw)}={}){
  if(raw.kind!=='report'||run.source!==raw.id)throw Error('Choose a sampled report to freeze.');
  const sources=reportSources(graph,raw.id),used=new Set(sources.map(s=>s.id));
  const definition=graph.items.get(raw.id);
  const provenance={...SCENARIO_PROVENANCE,sources,sampleSeconds:raw.stepSeconds,
    earthFixed:earthFixedProvider(project.records.filter(r=>used.has(r[0]))),
    propagator:summarizeProviders(sources)};
  return structuredClone({id:'snapshot-'+newId().slice(0,12),name:name||definition.name,source:raw.id,created:Date.now(),
    epoch:project.epoch,frame:'TEME / WGS84',provenance,revision:run.revision,run:{...run,inputs:undefined},
    definition,inputs:run.inputs,chartView:view??definition.view,raw,searchSeconds:raw.eventStep??raw.stepSeconds,boundaryMs:1});
}
