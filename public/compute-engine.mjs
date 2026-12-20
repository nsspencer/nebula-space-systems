import {computeSettings,workerLimit} from './compute-settings.mjs';
import {gpuFilter} from './compute-gpu.mjs';

const MiB=1024*1024;
const keys=['doubleSamples','simdSamples','gpuSamples','reusedStates','auditPairs','pairs','cachedPairs'];
export function counters(){return {...Object.fromEntries(keys.map(k=>[k,0])),fallbacks:[]};}
function note(stats,message){if(!stats.fallbacks.includes(message)&&stats.fallbacks.length<10)stats.fallbacks.push(message);}
export function sumCounters(to,from){
  for(const key of keys)to[key]+=from[key]||0;
  for(const message of from.fallbacks??[])note(to,message);
  return to;
}
export function executionLabel(stats){
  const list=[];
  if(stats.simdSamples)list.push('WASM SIMD');
  if(stats.gpuSamples)list.push('WebGL 2 + JS');
  if(stats.doubleSamples)list.push('JavaScript');
  if(stats.cachedPairs)list.push('Checkpoints');
  return list.join(' · ')||'JavaScript';
}

// Pack XYZ by adjacent times into 128-bit lanes. One reusable buffer stores
// positions + either packed visibility or double margins and turning points.
export function simdKernel(instance,bytes){
  const {memory,ray,anchors,candidates,indexed}=instance.exports;
  let last,layout;
  function prepare({states,stride,count,refined,sine}){
    if(!Number.isInteger(count)||count<1||stride<3||states.length<count*stride)throw Error('Invalid orbital buffer');
    const padded=count+(count&1),out=24*padded,marks=out+8*padded;
    const length=refined?marks+4*count:out+4*Math.ceil(count/32);
    if(length>bytes)throw Error('SIMD scratch limit exceeded');
    if(last===states&&layout.refined===refined&&layout.count===count&&layout.stride===stride&&layout.sine===sine)return layout;
    // The optional index stores one u32 per pair of timestamps. Always
    // retain the original full scan if that extra scratch would not fit.
    const spatial=!refined&&sine>=0&&count>=32&&candidates&&indexed&&length+2*padded<=bytes;
    const needed=spatial?length+2*padded:length;
    if(needed>memory.buffer.byteLength)memory.grow(Math.ceil((needed-memory.buffer.byteLength)/65536));
    const p=new Float64Array(memory.buffer,0,padded*3);
    let radius2=0;
    for(let j=0,t=0;j<count;j++,t+=stride){
      const k=(j&~1)*3+(j&1);
      p[k]=states[t];p[k+2]=states[t+1];p[k+4]=states[t+2];
      if(spatial)radius2=Math.max(radius2,p[k]*p[k]+p[k+2]*p[k+2]+p[k+4]*p[k+4]);
    }
    const bits=refined?null:new Uint32Array(memory.buffer,out,Math.ceil(count/32));
    const indexes=refined?new Uint32Array(memory.buffer,marks,count):null;
    last=states;
    // For a visible observer with unit normal n and site t, p·n >= t·n
    // because the elevation mask is nonnegative. Let h bound t·n from
    // below, and c bound n·axis from below for this whole bundle. Splitting
    // p into normal and tangent components gives a shared necessary bound
    // p·axis >= h*c - sqrt((|p|²-h²)*(1-c²)). Pad outwards for roundoff.
    function bundle(targets,first,end){
      if(end-first<8)return -1;
      const {nx,ny,nz}=targets[(first+end)>>1];
      let h=Infinity,c=1;
      for(let j=first;j<end;j++){
        const q=targets[j];
        if(Math.abs(q.nx*q.nx+q.ny*q.ny+q.nz*q.nz-1)>1e-13)return -1;
        c=Math.min(c,q.nx*nx+q.ny*ny+q.nz*nz);
        h=Math.min(h,q.x*q.nx+q.y*q.ny+q.z*q.nz);
      }
      c-=1e-12;h-=1e-6;
      if(!(c>.85&&h>0&&h*h<radius2))return -1;
      const cut=h*c-Math.sqrt((radius2+1e-5-h*h)*(1-c*c));
      const size=candidates(count,length,nx,ny,nz,cut);
      // Four index bytes represent two samples. Sequential scan is cheaper
      // when half of the timestamps or more would still be read.
      return size<count ? size : -1;
    }
    layout={count,stride,refined,sine,bundle:spatial&&radius2<10000**2?bundle:null,read({x,y,z,nx,ny,nz},size=-1){
      if(size>=0)indexed(out,length,size,x,y,z,nx,ny,nz,sine);
      else ray(count,out,+refined,x,y,z,nx,ny,nz,sine);
      return refined?(count<3?indexes.subarray(0,0):indexes.subarray(0,anchors(count,out,marks))):bits;
    }};
    return layout;
  }
  return {prepare};
}
let compiled;
async function load(){
  const res=await fetch(new URL('./compute-kernel.wasm',import.meta.url));
  if(!res.ok)throw Error('WebAssembly kernel unavailable');
  return WebAssembly.compile(await res.arrayBuffer());
}

export async function runtimeFor(value,options={}){
  const settings=computeSettings(value),{engine}=settings,budget=settings.scratchMiB*MiB;
  const stats=counters();
  let kernel,gpu;
  if(engine!=='js')try{
    const module=options.binary?await WebAssembly.compile(options.binary):await (compiled??=load());
    const instance=await WebAssembly.instantiate(module);
    kernel=simdKernel(instance,budget);
    const data=kernel.prepare({states:new Float64Array([7000,0,0,-7000,0,0]),stride:3,count:2,sine:0,refined:false});
    if(data.read({x:6378,y:0,z:0,nx:1,ny:0,nz:0})[0]!==1)throw Error('SIMD self-test failed');
    const states=new Float64Array(3*32);
    states[3*31]=7000;
    const target={x:6378,y:0,z:0,nx:1,ny:0,nz:0};
    const grouped=kernel.prepare({states,stride:3,count:32,sine:0,refined:false});
    if(grouped.bundle){
      const size=grouped.bundle(Array(16).fill(target),0,16);
      if(size!==4||grouped.read(target,size)[0]!==0x80000000)throw Error('SIMD horizon self-test failed');
    }
  }catch{
    compiled=null;kernel=null;
    note(stats,'WebAssembly SIMD unavailable or failed self-test. JavaScript fallback enabled.');
  }
  if(engine==='gpu')try{
    gpu=gpuFilter(budget);
  }catch(e){note(stats,'GPU unavailable · '+e.message);}
  // A Workbench worker may service many requests. Keep evidence for disabled
  // backends on later jobs even after the per-request counters are drained.
  const persistent={fallbacks:stats.fallbacks.slice()};
  function disable(reason){note(stats,reason);note(persistent,reason);}
  return {
    settings,stats,
    take(){
      const snapshot={...stats};
      Object.assign(stats,counters(),{fallbacks:persistent.fallbacks.slice()});
      return snapshot;
    },
    close(){gpu?.close();gpu=null;kernel=null;},
    // Keep all solver callbacks outside exception handlers for accelerator
    // initialization. Invalid physical inputs must still abort the analysis.
    tile(spec,targets,baseline,masked){
      const samples=spec.count*targets.length;
      if(gpu&&!spec.refined){
        let data;
        try{data=gpu.masks(spec,targets);}catch(e){
          disable(e.message);gpu.close();gpu=null;
        }
        if(data){
          stats.gpuSamples+=samples;
          return targets.map((target,i)=>masked(target,data.bits,i*data.words,true));
        }
      }else if(gpu&&spec.refined)note(stats,'Refined timing uses CPU f64 event anchors.');
      if(kernel&&(engine!=='auto'||spec.count>=32)){
        let packed;
        try{packed=kernel.prepare(spec);}catch(e){note(stats,e.message);}
        if(packed){
          const rows=[];
          let size=-1;
          for(let i=0;i<targets.length;i++){
            const target=targets[i];
            let mask;
            try{
              if(packed.bundle&&(i&15)===0)size=packed.bundle(targets,i,Math.min(i+16,targets.length));
              mask=packed.read(target,size);
            }catch{
              disable('SIMD execution failed. Replaying the tile on the CPU.');
              kernel=null;break;
            }
            rows.push(masked(target,mask,0,false));
          }
          if(kernel){
            stats.simdSamples+=samples;
            return rows;
          }
        }
      }
      stats.doubleSamples+=samples;
      return targets.map(baseline);
    }
  };
}

// The coordinator does one slice locally. Helpers retain their own immutable
// trajectory readers across tiles. No SharedArrayBuffer or secure origin needed.
export function poolSize(settings,job,cores){
  const {grid,orbits,start,end,test}=job;
  if(test||grid.length<2)return 1;
  const refined=job.settings.grid.mode==='refined';
  if(settings.parallel==='auto'&&(!refined||grid.length*orbits.length*(end-start)<6e10))return 1;
  const tile=Math.min(settings.tileSize,Math.max(32,Math.floor(8192/orbits.length)));
  return Math.min(workerLimit(settings,cores),Math.max(1,Math.floor(Math.min(grid.length,tile)/32)));
}
function helper(input,settings){
  const worker=new Worker(new URL('./compute-worker.mjs',import.meta.url),{type:'module'});
  let pending,dead;
  const fail=reason=>{
    dead=reason;
    if(pending){pending.reject(reason);pending=null;}
    worker.terminate();
  };
  worker.onerror=event=>{event.preventDefault();fail(Error('Parallel worker unavailable'));};
  worker.onmessageerror=()=>fail(Error('Parallel worker response unreadable'));
  worker.onmessage=({data})=>{
    if(data.error)fail(Error(data.error));
    else if(pending){pending.resolve(data);pending=null;}
  };
  let initial=true;
  return {
    run(vectors,assets,block){
      if(dead)return Promise.reject(dead);
      return new Promise((resolve,reject)=>{
        pending={resolve,reject};
        worker.postMessage({...(initial?{input,settings}:{}),vectors,assets,block});
        initial=false;
      });
    },
    close(){worker.terminate();}
  };
}
export function readSlice(readers,vectors,assets,block){
  return assets.map(i=>readers[i].tile(vectors,block));
}
export function tilePool(input,job,local,readers){
  const total=poolSize(local.settings,job);
  const helpers=[];
  let disabled=false;
  function close(){for(const h of helpers)h.close();helpers.length=0;}
  return {
    close,
    async run(vectors,assets,block){
      const serial=()=>readSlice(readers,vectors,assets,block);
      if(total<2||disabled||assets.length===0||vectors.length<total*8)return serial();
      try{
        if(!helpers.length)for(let i=1;i<total;i++)helpers.push(helper(input,local.settings));
      }catch{disabled=true;close();note(local.stats,'Nested workers unavailable. Using one worker.');return serial();}
      const size=Math.ceil(vectors.length/total);
      const pending=Promise.all(helpers.map((worker,i)=>worker.run(vectors.slice((i+1)*size,(i+2)*size),assets,block)));
      let rows;
      try{rows=readSlice(readers,vectors.slice(0,size),assets,block);}
      catch(e){pending.catch(()=>{});throw e;}
      let results;
      try{results=await pending;}catch(e){
        disabled=true;close();note(local.stats,'Parallel slice failed. Replayed locally · '+e.message);return serial();
      }
      local.stats.workers=total;
      for(const part of results){
        sumCounters(local.stats,part.stats);
        for(let i=0;i<rows.length;i++)rows[i].push(...part.rows[i]);
      }
      return rows;
    }
  };
}
