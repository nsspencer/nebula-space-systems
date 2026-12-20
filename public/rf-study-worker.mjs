import * as lib from '/assets/satellite.mjs';
import {downlinkReader} from './studio-link-pass.mjs';
import {runRFStudy} from './rf-study.mjs';
self.onmessage=async({data:{path,settings,validate,summaryOnly}})=>{
  try{
    if(validate){
      const {validateRF}=await import('./rf-validation.mjs');
      const res=await fetch('/rf-reference.json');
      if(!res.ok)throw Error('Could not load the RF reference.');
      const reference=await res.json();
      self.postMessage({reference,result:validateRF(reference,lib,validate.stepSeconds)});
      return;
    }
    const read=downlinkReader(path.profile,{...path,lib});
    const result=runRFStudy(path,settings,read,progress=>self.postMessage({progress}));
    if(summaryOnly)delete result.runs;
    self.postMessage({result});
  }catch(e){self.postMessage({error:e.message});}
};

// Shared Workbench evaluator for records with live attitude inputs.
import './components.mjs';
