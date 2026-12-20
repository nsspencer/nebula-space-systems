import * as library from '/assets/satellite.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import {busSystems,satelliteRecord} from './astro.mjs';
import {buildGraph,bindAttitudeInputs} from './lab-engine.mjs';
import {createEvaluator} from './components.mjs';
import {normalizeVehicleSystems,runVehicleSystems,sampleWriter} from './vehicle-systems-model.mjs';

self.onmessage=({data:{project,modelId,refine,streamRows}})=>{
  try{
    const graph=buildGraph(project),{objects}=graph;
    bindAttitudeInputs(project,graph);
    const model=objects.get(modelId),refs=model.refs,record=objects.get(refs.satellite).record;
    const settings=normalizeVehicleSystems(project,model.params);
    const evaluator=createEvaluator({project,objects,library,astronomy});
    const loads={power:refs.payloadSource&&((t)=>evaluator.at(refs.payloadSource,t)),
      gate:refs.payloadGate&&((t)=>evaluator.at(refs.payloadGate,t))};
    const count=1+Math.ceil((settings.end-settings.start)/Math.round(settings.sampleS*1000));
    const writer=streamRows&&sampleWriter(samples=>self.postMessage({samples,
      progress:(samples.first+samples.count)/count/(refine?2:1)},[samples.page.buffer]));
    const solve=(c,offset)=>{
      const progress=f=>self.postMessage({progress:(f+offset)/(refine?2:1)});
      if(record[16]?.attitudeProgram?.dynamics?.modelId!==modelId)
        return runVehicleSystems(record,c,library,progress,undefined,{...loads,
          recordRow:offset?()=>{}:writer?.write});
      const trial=record.slice(),spec=record[16],inputs=spec.attitudeInputs;
      trial[16]={...spec,attitudeInputs:{...inputs,controller:{...inputs.controller,params:c}}};
      return busSystems(satelliteRecord(trial,library),library,progress);
    };
    const result=solve(settings,0);
    if(writer){
      for(const row of result.rows)writer.write(row);
      writer.flush();
      result.rows=[];
    }
    let finer=null;
    if(refine){
      const stepS=Math.round(settings.stepS*500)/1000;
      const orbitS=Math.max(.1,Math.round(settings.orbitS*500)/1000);
      if(stepS<.01||stepS>=settings.sampleS)throw Error('Use a maximum step of 0.020 s or more and a recording interval at least as long as the step.');
      const check=solve({...settings,stepS,orbitS},1);
      finer={summary:check.summary,stepS,orbitS};
    }
    const {rotation,...reports}=result;
    self.postMessage({result:reports,finer});
  }catch(e){self.postMessage({error:e.message});}
};
