// Dedicated, terminable worker. Inputs are complete immutable snapshots.
self.onmessage=async({data:{type,input,options}})=>{
  try{
    let result;
    if(type==='delivery'){
      const {compareDeliveryPolicies}=await import('./delivery-planning.mjs');
      result=compareDeliveryPolicies(input,{...options,onProgress:data=>self.postMessage(data)});
    }else if(type==='resource'){
      const {planSchedule}=await import('./studio-schedule.mjs');
      const {project,sources,compute}=options;
      const [{newEngine},library,astronomy,{workerRuntime,withCoverageRuntime}]=await Promise.all([
        import('./lab-engine.mjs'),import('/assets/satellite.mjs'),import('/assets/astronomy.mjs'),import('./coverage.mjs')]);
      const engine=newEngine(library,astronomy),runtime=await workerRuntime(project,compute);
      input.availability=new Map();
      try{
        for(const [i,id] of sources.entries()){
          self.postMessage({progress:i/sources.length,message:'Computing opportunities · '+(i+1)+' of '+sources.length});
          input.availability.set(id,withCoverageRuntime(runtime,()=>engine.run(project,
            {id,mode:'intervals',stepSeconds:input.budget.stepS})));
        }
      }finally{runtime?.close();}
      result=planSchedule({...input,onProgress:data=>self.postMessage(data)});
    }else throw Error('Unknown planning request.');
    self.postMessage({result});
  }catch(error){self.postMessage({error:error.message});}
};
