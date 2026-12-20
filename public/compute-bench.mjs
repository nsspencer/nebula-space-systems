// The local benchmark runs the production grid solver in a disposable worker.
// Start and stop timing outside reference matching. Cache reads/writes disabled.
import {computeCoverage,coverageGridCount} from './coverage.mjs';
import {streamCoverage} from './coverage-stream.mjs';
import {shellRecords} from './trades.mjs';
import {computeSettings} from './compute-settings.mjs';
import {runtimeFor,executionLabel} from './compute-engine.mjs';

function same(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object')return Number.isNaN(a)&&Number.isNaN(b);
  if(Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  if(keys.length!==Object.keys(b).length)return false;
  for(const key of keys)if(!Object.hasOwn(b,key)||!same(a[key],b[key]))return false;
  return true;
}
const median=list=>{
  const sorted=list.slice().sort((a,b)=>a-b);
  return (sorted[Math.floor(sorted.length/2)]+sorted[Math.floor((sorted.length-1)/2)])/2;
};
export function workload(options,lib){
  if(options.input)return options.input;
  const {minutes,planes,perPlane,altitudeKm,inclination,mask,spacing,stepSeconds,mode}=options;
  const start=Date.UTC(2026,3,1);
  const records=shellRecords({planes,perPlane,altitudeKm,inclination,phase:10,propagator:'two-body'},start,lib);
  return {start,end:start+minutes*60000,records,mask,stepSeconds,targets:[],grid:{mode,spacing,streamed:true}};
}
export async function benchmark(options,lib,progress=()=>{},binary){
  const {rounds}=options;
  if(!Number.isInteger(rounds)||rounds<1||rounds>7)throw Error('Choose 1–7 timing rounds.');
  const input=workload(options,lib);
  if(!input.grid)throw Error('This benchmark needs a coverage grid.');
  const count=coverageGridCount(input.grid);
  if(count<2)throw Error('Choose a grid with at least two cell centers.');
  const cells=count*(input.sensor?.members?.length??input.records.length);
  const refined=input.grid.mode==='refined';
  if(cells>200000||count>20000||refined&&cells>20000)
    throw Error('Reduce the benchmark to 20,000 centers and 200,000 pairs (20,000 refined pairs).');
  const policy=computeSettings(options.compute);
  const configs=[{key:'js',name:'JS reference',engine:'js',parallel:'never'}];
  if(options.compare==='selected'){
    configs.push({key:'configured',name:'Current controls',engine:policy.engine,parallel:policy.parallel});
  }else{
    configs.push({key:'wasm',name:'SIMD',engine:'wasm',parallel:'never'});
    if(policy.parallel!=='never'&&policy.workers!==1)
      configs.push({key:'pool',name:'SIMD pool',engine:'wasm',parallel:'always'});
    if(!refined&&options.gpu)configs.push({key:'gpu',name:'GPU + CPU',engine:'gpu',parallel:'never'});
  }
  const rows=configs.map(c=>({...c,times:[],equal:true,workers:1,fallbacks:[]}));
  const total=rounds*rows.length;
  progress({step:0,total,label:'Computing independent JavaScript reference'});
  const reference=computeCoverage(input,lib);
  let step=0;
  for(let round=0;round<rounds;round++){
    // Rotate the order to reduce warm-up and thermal bias.
    for(let j=0;j<rows.length;j++){
      const row=rows[(j+round)%rows.length];
      progress({step:step++,total,label:row.name+' · round '+(round+1)+' of '+rounds});
      const begin=performance.now();
      const runtime=await runtimeFor({...policy,engine:row.engine,parallel:row.parallel,verify:false,cacheMiB:0},{binary});
      let output;
      try{
        output=await streamCoverage(input,lib,{runtime,store:null});
      }finally{runtime.close();}
      row.times.push(performance.now()-begin);
      row.equal=same(reference,output)&&row.equal;
      row.actual=executionLabel(runtime.stats);
      row.workers=Math.max(row.workers,runtime.stats.workers??1);
      row.fallbacks=[...new Set([...row.fallbacks,...runtime.stats.fallbacks])];
      row.simdSamples=runtime.stats.simdSamples;row.gpuSamples=runtime.stats.gpuSamples;
      row.doubleSamples=runtime.stats.doubleSamples;row.reusedStates=runtime.stats.reusedStates;
    }
  }
  for(const row of rows){
    row.ms=median(row.times);
    row.speed=row.ms>0?rows[0].ms/row.ms:null;
  }
  const {input:privateInputs,...settings}=options;
  return {rows,pairs:cells,count,mode:refined?'refined':'sampled',rounds,mean:reference.meanCoveragePct,settings,
    source:privateInputs?'Saved coverage definition':'Two-body circular shell',timestamp:new Date().toISOString()};
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=async({data})=>{
    try{
      const lib=await import('/assets/satellite.mjs');
      self.postMessage({result:await benchmark(data,lib,progress=>self.postMessage({progress}))});
    }catch(e){self.postMessage({error:e.message});}
  };
}
