import * as library from '/assets/satellite.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import {buildGraph,newEngine} from './lab-engine.mjs';
import {createEvaluator} from './components.mjs';

// Preview work stays separate from full-resolution results and can be
// discarded mid-computation without invalidating Studio's cached reports.
// Draw from the actual report schedule. Only decimate the chart sent to the
// browser. Every event and its refined endpoints survive the reduction.
function reportPreview(project,reportId){
  const r=newEngine(library,astronomy,0).run(project,{id:reportId,time:project.start});
  const count=r.times.length,indices=[];
  const stride=Math.max(1,Math.ceil(count/640));
  let pass=0;
  const segments=[];
  for(let i=0;i<count;i++){
    while(r.passes[pass]?.after<=i)pass++;
    const p=r.passes[pass];
    if((i-p.first)%stride&&i!==p.after-1)continue;
    indices.push(i);segments.push(pass);
  }
  return {
    count,start:r.start,end:r.end,segments,
    times:indices.map(i=>r.times[i]),
    series:r.series.map(s=>indices.map(i=>s.values[i])),
    events:r.series.map(s=>s.intervals?{yes:s.intervals,known:s.known}:null),
  };
}
self.onmessage=({data:{project,channels,serial,grid,time,reportId}})=>{
  try {
    if(reportId){
      self.postMessage({serial,...reportPreview(project,reportId)});return;
    }
    const {objects}=buildGraph(project);
    const engine=createEvaluator({project,library,astronomy,objects});
    if(grid){
      const span=grid.east>=grid.west?grid.east-grid.west:360+grid.east-grid.west;
      const w=Math.min(48,Math.ceil((span||1)/grid.spacing)+1),h=Math.min(25,Math.ceil((grid.north-grid.south)/grid.spacing)+1);
      const points=Array.from({length:w*h},(_,i)=>{
        const lon=grid.west+span*(i%w)/Math.max(1,w-1);
        return {heightKm:grid.heights[0],latitude:grid.north-(grid.north-grid.south)*Math.floor(i/w)/Math.max(1,h-1),longitude:lon>180?lon-360:lon};
      });
      const values=engine.grid(channels[0],grid.pointId,points,time).map(v=>v==null?null:+v);
      self.postMessage({values,w,h});return;
    }
    const times=Array.from({length:161},(_,i)=>Math.round(project.start+(project.end-project.start)*i/160));
    const series=channels.map(()=>[]);
    for(const t of times)channels.forEach((id,i)=>series[i].push(engine.at(id,t)));
    self.postMessage({serial,series,times});
  } catch(error){self.postMessage({serial,error:error.message});}
};
