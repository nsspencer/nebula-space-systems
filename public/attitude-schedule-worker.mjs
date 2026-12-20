// A preview is isolated from the saved scenario. The editor can terminate
// this worker even while a target ephemeris or a long schedule is computing.
import * as lib from '/assets/satellite.mjs';
import {satelliteRecord,busSchedule,busInspection} from './astro.mjs';
import {bindPointingTargets} from './attitude-program.mjs';
let previewOrbit;
self.onmessage=async({data:{records,targets,program,gate,project:draft,inspect}})=>{
  try{
    if(inspect){
      postMessage({pose:busInspection(previewOrbit,inspect.t,lib,inspect.index)});
      return;
    }
    if(gate){
      const [{buildGraph},{createEvaluator},astronomy]=await Promise.all([import('./lab-engine.mjs'),import('./components.mjs'),import('/assets/astronomy.mjs')]);
      const {project,id,step}=gate;
      const graph=buildGraph(project),item=graph.objects.get(id);
      if(!['condition','interval'].includes(item?.type))throw Error('Choose a Workbench condition or interval.');
      const evaluator=createEvaluator({project,objects:graph.objects,library:lib,astronomy});
      const windows=evaluator.intervals(id,project.start,project.end,step)
        .map(w=>({start:Math.round(w.start),end:Math.round(w.end)})).filter(w=>w.end>w.start);
      postMessage({windows,source:item.name+' · '+id+' · '+new Date().toISOString()});
      return;
    }
    let record=records[0];
    record[16].attitudeProgram=program;
    if(draft){
      const {validateScenario}=await import('./scenarios.mjs');
      const index=draft.records.findIndex(row=>row[0]===record[0]);
      draft.records[index]=record;
      record=validateScenario(draft).records[index];
    }else bindPointingTargets(records,targets);
    const orbit=satelliteRecord(record,lib);
    let prior=-1;
    const result=busSchedule(orbit,lib,f=>{
      const percent=Math.floor(f*100);
      if(percent>prior){prior=percent;postMessage({percent});}
    });
    if(result.transitions?.length)previewOrbit=orbit;
    postMessage({result});
  }catch(e){postMessage({error:e.message});}
};
