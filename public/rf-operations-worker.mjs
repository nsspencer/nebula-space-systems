import * as lib from '/assets/satellite.mjs';
import {downlinkReader} from './studio-link-pass.mjs';
import {runOperations} from './rf-operations-model.mjs';

self.onmessage=async({data:{paths,settings,trades,gate,legWindows,project,availability,legs,summaryOnly}})=>{
  try{
    if(project){
      const [{newEngine},astronomy]=await Promise.all([import('./lab-engine.mjs'),import('/assets/astronomy.mjs')]);
      const engine=newEngine(lib,astronomy),cache=new Map();
      const intervals=id=>{
        if(!cache.has(id)){
          const res=engine.run(project,{id,mode:'intervals',stepSeconds:Math.max(.1,settings.step)});
          if(!Array.isArray(res.yes))throw Error('Choose an availability condition or interval.');
          cache.set(id,res.yes);
        }
        return cache.get(id);
      };
      gate=availability?intervals(availability):null;
      legWindows=legs?.map(intervals)??null;
    }
    const readers=paths.map(path=>downlinkReader(path.profile,{...path,lib,includeReplay:true},
      path.profile.clock==='simultaneous'?'simultaneous':'receive'));
    const result=runOperations(paths,settings,readers,{gate,legWindows,trades,progress:f=>self.postMessage({progress:f})});
    if(summaryOnly&&trades){
      const {axis,rows}=result.trade;
      self.postMessage({result:{trade:{axis,rows:rows.map(({shortest,seconds,...summary})=>summary)}}});
    }else self.postMessage({result});
  }catch(error){
    self.postMessage({error:error.message});
  }
};

// Shared Workbench evaluator for records with live attitude inputs.
import './components.mjs';
