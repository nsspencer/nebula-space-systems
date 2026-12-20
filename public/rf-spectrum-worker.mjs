import * as lib from '/assets/satellite.mjs';
import {downlinkReader} from './studio-link-pass.mjs';
import {normalizeLink} from './studio-link-budget.mjs';
import {normalizeSpectrum,spectrumAxis,spectrumTimes,spectrumReaders,spectrumRow,waterfall,spectrumCsv} from './rf-spectrum.mjs';

let config,axis,profiles,readers,grid,start,end;
function initialize(data){
  config=normalizeSpectrum(data.config);axis=spectrumAxis(config);
  const {paths}=data;
  if(paths.length!==1+config.sources.length||paths.some((p,i)=>p.to!==paths[0].to||
    p.id!==(i?config.sources[i-1]:config.id)))throw Error('Select paths at the same receiving platform.');
  profiles=paths.map(p=>normalizeLink(p.profile));
  // Combine signals at one receive epoch even when individual pass reports
  // were authored on their transmission clocks.
  readers=spectrumReaders(paths,profiles,(profile,path)=>downlinkReader(profile,{...path,lib},
    profile.clock==='simultaneous'?'simultaneous':'receive'));
  start=data.start;end=data.end;
}
function current(time){
  return spectrumRow(config,axis,profiles,readers.map(r=>r(time)),time);
}
function slice(time){
  const times=spectrumTimes(config,start,end,time);
  grid=waterfall(config,axis,profiles,readers,times);
  return {grid,row:current(time)};
}
// Convenience navigation only. A coarse search can skip short passes.
function nextVisible(time){
  const stepMs=Math.max(1000,Math.ceil((end-start)/40000));
  for(const [a,b] of [[time,end],[start,time]]){
    let enter=null;
    for(let t=a;t<=b;t+=stepMs){
      const r=readers[0](t);
      if(r?.active){
        enter??=t;
        if(t-enter>=config.seconds*1000)return {seek:Math.round((enter+t)/2)};
      }else if(enter!==null)return {seek:Math.round((enter+t-stepMs)/2)};
    }
    if(enter!==null)return {seek:Math.round((enter+b)/2)};
  }
  throw Error('No visible carrier sampled at '+(stepMs/1000).toFixed(2)+' s spacing. Inspect short passes separately.');
}

self.onmessage=({data})=>{
  const {task,time}=data;
  try{
    if(task==='init'||task==='history')initialize(data);
    if(!config)throw Error('Choose a receiver first.');
    if(task==='history'){
      const frames=[],times=spectrumTimes(config,start,end,time);
      const grid=waterfall(config,axis,profiles,readers,times,({values,base,responseBins,contributions,...frame})=>{
        frames.push(frame);
      });
      self.postMessage({result:{grid,frames}},[grid.data.buffer,times.buffer]);
    }else if(task==='csv'){
      const text=spectrumCsv(config,axis,grid,data.revision);
      self.postMessage({task,file:new Blob([text],{type:'text/csv;charset=utf-8'})});
    }else if(task==='seek')self.postMessage({task,...nextVisible(time)});
    else if(task==='row')self.postMessage({task,row:current(time)});
    else self.postMessage({task,...slice(time)});
  }catch(error){self.postMessage({task,error:error.message});}
};

// Shared Workbench evaluator for records with live attitude inputs.
import './components.mjs';
