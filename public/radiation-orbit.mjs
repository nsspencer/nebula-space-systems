import {satelliteRecord, stateAt, earthPosition} from './astro.mjs';
import {trajectoryBounds} from './trajectory.mjs';
import {loadRuntime} from './sgp4-batch.mjs';

const iso=t=>new Date(t).toISOString();
// Keep native data on the worker. The batch engine owns views until its next call.
// Use SGP4 only for catalog elements, never for numerical or sampled trajectories.
// The external OrbitFile needs vertices (including both endpoints), while
// internal integration uses weighted interval midpoints. Both use the same
// propagator and Earth orientation, including on the last partial step.
export async function* radiationTrack(record,start,end,stepS,library,engine='auto',status={},runtimeFactory=loadRuntime,{endpoints=false}={}){
  const bounds=trajectoryBounds(record);
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||
    !(stepS>=.01&&Number.isFinite(stepS)))throw Error('Check the analysis times and sample interval.');
  if(start<bounds.analysisStart||end>bounds.end)throw Error(record[1]+' does not cover this interval. Check trajectory bounds and auxiliary data.');
  const orbit=satelliteRecord(record,library),step=Math.round(stepS*1000),count=Math.ceil((end-start)/step)+(endpoints?1:0);
  const kind=record[16]?.kind,sgp=!kind||kind==='tle'||kind==='omm';
  let runtime,bulk;
  const close=()=>{bulk?.dispose();bulk=null;runtime?.dispose();runtime=null;};
  status.count=count;status.engine=sgp?'JS SGP4':'Studio trajectory';
  try{
    if(sgp&&engine!=='js'&&((typeof self!=='undefined'&&count>=256)||engine==='wasm')){
      try{
        const m=await runtimeFactory();
        runtime=m.runtime;
        bulk=new m.BulkPropagator({runtime,satRecsCount:1,datesCount:Math.min(2048,count),calculators:[new m.EciBaseCalculator()]});
        bulk.setSatRecs([orbit]);status.engine='WASM SGP4';
      }catch(e){close();status.fallback=e.message;}
    }
    for(let i=0;i<count;i+=2048){
      const n=Math.min(count-i,2048),times=new Array(n);
      for(let j=0;j<n;j++){
        const a=start+(i+j)*step;
        times[j]=new Date(endpoints?Math.min(a,end):a+Math.floor(Math.min(step,end-a)/2));
      }
      let batch;
      if(bulk){
        try{
          bulk.setDates(times);bulk.run({});batch=bulk.getRawOutput().eci;
        }catch(e){close();status.engine='JS SGP4';status.fallback=e.message;}
      }
      for(let j=0;j<n;j++){
        const time=times[j].getTime(),a=start+(i+j)*step,b=Math.min(a+step,end);
        const position=batch&&!batch.error[j]?{x:batch.position[3*j],y:batch.position[3*j+1],z:batch.position[3*j+2]}:
          stateAt(orbit,time,library)?.position;
        if(!position||!Number.isFinite(position.x+position.y+position.z))throw Error(record[1]+' has no orbit solution at '+iso(time)+'. Change the interval or trajectory.');
        const fixed=earthPosition(orbit,position,time,library);
        if(endpoints){
          if(!Number.isFinite(fixed.x+fixed.y+fixed.z))throw Error('Invalid Earth-fixed position at '+iso(time)+'.');
          yield {time,fixed};
          continue;
        }
        const geo=library.eciToGeodetic(fixed,0);
        if(!Number.isFinite(geo.height+geo.latitude+geo.longitude)||geo.height<100||geo.height>70000)
          throw Error(record[1]+' is outside the supported 100–70,000 km range at '+iso(time)+'. Restrict the analysis window or supply mission fluence.');
        yield {time,start:a,end:b,dt:(b-a)/1000,latitude:geo.latitude*180/Math.PI,longitude:geo.longitude*180/Math.PI,altitude:geo.height};
      }
    }
  }finally{close();}
}
