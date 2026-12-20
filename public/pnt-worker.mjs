import * as lib from '/assets/satellite.mjs';
import {pntExecution,measurementRows,receptionRows} from './pnt-model.mjs';
let study,execution,pause=false;
function advance(){
  try{
    const start=performance.now();
    for(;;){
      const {value,done}=execution.next();
      if(done){
        study=value;execution=null;
        self.postMessage({result:study.result});return;
      }
      if(pause){
        execution=null;
        const {part,i,count}=value;
        self.postMessage({paused:true,part,i,count,checkpoint:value.checkpoint()});return;
      }
      // Service the control channel at a receiver epoch boundary. A long
      // Monte Carlo or study comparison remains interruptible throughout.
      if(performance.now()-start>=20){setTimeout(advance,0);return;}
    }
  }catch(error){execution=null;self.postMessage({error:error.message||String(error)});}
}
self.onmessage=({data})=>{
  try{
    if(data.pause){if(execution)pause=true;return;}
    if(data.signals){
      let chunk=[];
      for(let i=0;i<study.result.rows.length;i++){
        const epoch=study.inspect(i);
        for(const row of (data.signals==='links'?receptionRows(epoch):measurementRows(epoch)))chunk.push(row);
        if(chunk.length>=1024){self.postMessage({chunk});chunk=[];}
      }
      self.postMessage({chunk,done:true});return;
    }
    if(data.inspect!=null){
      self.postMessage({epoch:study.inspect(data.inspect)});return;
    }
    pause=false;
    execution=pntExecution(data.project,data.workspace,lib,{compare:data.compare,saved:data.checkpoint,
      progress:(i,count,trials)=>self.postMessage({i,count,trials}),
      comparison:name=>self.postMessage({comparison:name})});
    advance();
  }catch(e){self.postMessage({error:e.message||String(e)});}
};

// Shared Workbench evaluator for records with live attitude inputs.
import './components.mjs';
