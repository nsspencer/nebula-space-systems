// Only applied, reproducible RF definitions are eligible. The timeline cursor,
// chart scale and report selections are deliberately absent from the receipt.
import {studyRun} from './run-manifest.mjs';
import {rfPaths} from './rf-paths.mjs';
import {normalizeSpectrum,spectrumAxis} from './rf-spectrum.mjs';
import {normalizeRFStudy,rfStudyCost,sweepAxes} from './rf-study.mjs';
import {normalizeRFOperations,rfOperationsCost} from './rf-operations-model.mjs';

const check=(ok,message)=>{if(!ok)throw Error(message);};
const models={
  'rf-spectrum':['spectrum','Receiver spectrum'],
  'rf-operations':['rfOperations','Receiver operations'],
  'rf-campaign':['rfOperations','Paired receiver trials'],
  'rf-study':['rfStudy','RF coverage & trades']
};
export function rfStudySources(p){
  return Object.entries(models).flatMap(([id,[key,name]])=>p.workspace?.[key]?[{id,source:'@'+key,name}]:[]);
}

export function rfSpecialistPlan(p,g,{id,source,at}){
  const [key,title]=models[id]??[];
  check(key&&source==='@'+key&&p.workspace?.[key],'Apply '+(title??'an RF study')+' and select its saved study source.');
  const saved=p.workspace[key],paths=new Map(rfPaths(p).map(o=>[o.id,o]));
  const dependencies=new Set();
  function path(key){
    check(paths.has(key),'Restore RF path '+key+' or apply the study with another path.');
    g.walk(key,g.inputs,dependencies);
    return paths.get(key);
  }
  let input,settings,workerMiB;
  const model=id+' v1';
  if(id==='rf-spectrum'){
    const {top,scale,range,...config}=normalizeSpectrum(saved);
    const selected=[path(config.id),...config.sources.map(path)];
    check(selected.every(other=>other.to===selected[0].to),'Select paths at the same receiver.');
    const {start,end}=p,time=at===undefined?start+Math.floor((end-start)/2):at;
    check(Number.isSafeInteger(time)&&time>=start&&time<=end,'Choose an integer spectrum center in UTC milliseconds within the scenario.');
    input={task:'history',config,start,end,time,paths:selected};
    settings={model,clock:'receive',at:time,axis:spectrumAxis(config),config};
  }else if(id==='rf-study'){
    const c=normalizeRFStudy(saved),selected=path(c.id);
    check(sweepAxes(selected).includes(c.axis),'Apply a sweep axis supported by the saved RF path.');
    input={path:selected,settings:c,summaryOnly:true};
    workerMiB=rfStudyCost(selected,c).memoryMiB;
    settings={model,clock:selected.profile.clock,config:c};
  }else{
    const c=normalizeRFOperations(saved),selected=c.ids.map(path);
    const trades=id==='rf-campaign';
    // IQ preview settings never enter the solve. Calibration observations
    // and paired allocation trials are independent downstream products.
    const unused=trades?['sampleS','periodS','dutyPct','detectPct','falsePct','missingPct',
      'clockUs','driftPpm','offsetHz','driftHzS','delaySigma','frequencySigma','angleSigma',
      'commonPct','fitCount','oscillator']:['axis','levels','draws','requirement','sharedSigma',
      'pathSigma','noiseSigma','fadeSigma','fadeSeconds','pointingSigma','attitudeSigma','weatherSigma',
      'oscillatorSigma','driftSigma'];
    for(const k of ['iqCount','iqRate','iqTone',...unused])delete c[k];
    if(trades)c.observationMode='none';
    workerMiB=rfOperationsCost(selected,c,trades).memoryMiB;
    const gates=new Map();
    function gate(id){
      if(!id)return null;
      check(['condition','interval','intervals'].includes(g.items.get(id)?.type),'Restore availability constraint '+id+' or apply another gate.');
      g.walk(id,g.inputs,dependencies);
      if(!gates.has(id))gates.set(id,g.signature(id,0));
      return id;
    }
    const availability=gate(c.gate);
    const legs=c.legConstraints?selected.map(({id})=>{
      const prefix=id.slice(0,-4);
      return gate(prefix+(g.objects.has(prefix+'constraint')?'constraint':'geometry'));
    }):null;
    input={settings:c,paths:selected,trades,availability,legs,gates:[...gates],summaryOnly:trades};
    settings={model,clock:'receive',config:c,trades};
  }
  if(input.settings)check(input.settings.start>=p.start&&input.settings.end<=p.end,
    'Apply an RF study window inside the scenario.');
  const run=studyRun(p,id,source,input,[...dependencies],settings);
  // Pass the actual scenario to the gate evaluator only. Never hash an
  // unrelated reporting channel, or the result being refreshed, into itself.
  if(input.gates?.length){
    const {gates,...request}=input;
    input={...request,project:p};
  }
  return {id,source,title,run,input,workerMiB};
}
