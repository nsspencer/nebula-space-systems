import * as lib from '/assets/satellite.mjs';
import * as projection from './engineering-lifetime.mjs';
import {runAudit} from './engineering-audit.mjs';
import {createMission} from './engineering-mission.mjs';
import {runComparison,designCases,runTrial} from './engineering-trades.mjs';

let current,batch;
self.postMessage({ready:true});
self.onmessage=({data})=>{
  try{
    if(data.lifetime){
      self.postMessage({lifeStudy:projection.lifetimeStudy(data.flight,data.settings)});return;
    }
    if(data.batchClose){batch=null;return;}
    if(data.batchInit){
      const {project,config}=data.batchInit;
      batch={project,config,cases:designCases(config)};
      return;
    }
    if('batchIndex' in data){
      const index=data.batchIndex;
      if(!batch||!Number.isSafeInteger(index)||index<0||index>=batch.cases.length*batch.config.study.draws)throw Error('Unknown trial index.');
      const {project,config,cases}=batch;
      const trial=runTrial(project,config,lib,cases[index%cases.length],Math.floor(index/cases.length));
      self.postMessage({index,trial});return;
    }
    batch=null;
    if(data.checkpoint){
      if(current){
        const checkpoint=current.checkpoint();
        current=null;
        self.postMessage({checkpoint});
      }
      return;
    }
    const {project,config,compare,restore}=data;
    if(data.audit){
      const audit=runAudit(project,config,lib,progress=>self.postMessage({progress,name:'Resolution audit'}));
      self.postMessage({audit});return;
    }
    if(compare){
      const study=runComparison(project,config,lib,(i,total,name)=>self.postMessage({progress:i/total,name}));
      self.postMessage({study});return;
    }
    const run=current=createMission(project,config,lib,restore);
    const spacing=(config.operations.timing.recoveryPct||0)/100;
    let lastSave=null;
    async function advance(){
      if(current!==run)return; // A checkpoint stops this job, even if a timer is pending.
      try{
        const progress=run.advance(config.operations.timing.durationS>86400?750:100);
        if(progress<1){
          self.postMessage({progress});
          if(data.autoKey&&spacing>0){
            const bucket=Math.floor(progress/spacing);
            if(lastSave==null)lastSave=restore?bucket:0;
            if(bucket>lastSave){
              lastSave=bucket;
              try{
                await new Promise((resolve,reject)=>{
                  const req=indexedDB.open('orbital-engineering',1);
                  req.onupgradeneeded=()=>req.result.createObjectStore('checkpoints');
                  req.onerror=()=>reject(req.error);
                  req.onsuccess=()=>{
                    const db=req.result;
                    try{
                      const tx=db.transaction('checkpoints','readwrite');
                      tx.onabort=()=>reject(tx.error);tx.oncomplete=resolve;
                      tx.objectStore('checkpoints').put({hash:data.autoKey,state:run.checkpoint()},'auto-'+data.autoKey);
                    }catch(e){reject(e);}finally{db.close();}
                  };
                });
                if(run===current)self.postMessage({saved:true,progress});
              }catch(e){if(run===current)self.postMessage({recoveryError:e.message});}
            }
          }
          setTimeout(advance,0);
        }
        else {current=null;self.postMessage({result:run.finish()});}
      }catch(e){current=null;self.postMessage({error:e.message});}
    }
    advance();
  }catch(e){current=null;self.postMessage({error:e.message});}
};
