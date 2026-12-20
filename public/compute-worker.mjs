// One subordinate worker per additional coverage slice. Public data and
// protected settings never leave the browser. The coordinator owns storage.
import * as satellite from '/assets/satellite.mjs';
import {coveragePlan,gridReaders} from './coverage.mjs';
import {runtimeFor,readSlice} from './compute-engine.mjs';
let runtime,readers;
self.onmessage=async({data:{input,settings,assets,vectors,block}})=>{
  try{
    if(input){
      runtime=await runtimeFor(settings);
      const job=coveragePlan(input,satellite).next().value;
      readers=gridReaders(job.orbits,job.settings,satellite,runtime);
    }
    const rows=readSlice(readers,vectors,assets,block);
    self.postMessage({rows,stats:runtime.take()});
  }catch(e){self.postMessage({error:e.message});}
};
