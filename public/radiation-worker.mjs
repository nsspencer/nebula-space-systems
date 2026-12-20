import * as library from '/assets/satellite.mjs';
import {loadEnvironment,runCases} from './radiation-model.mjs';
import {preloadRuntime} from './sgp4-batch.mjs';
import {readIreneFile,bindIrenePair} from './radiation-irene.mjs';
import {ireneEphemeris,ireneInput} from './radiation-ephemeris.mjs';
import {Zip,ZipDeflate} from '/vendor/three/addons/libs/fflate.module.js';

// Cache only immutable model data and code between runs. The page sends
// scenarios via structured clone, never in a network request.
async function prime(){
  const [maps,sgp]=await Promise.allSettled([loadEnvironment(),preloadRuntime()]);
  self.postMessage({ready:true,maps:maps.status==='fulfilled',sgp:sgp.status==='fulfilled'});
}
void prime();

async function pack(project,record,c,progress){
  const track=await ireneEphemeris(project,record,c,library,(p,label)=>progress(.7*p,label));
  const decks=['electron','proton'].map(s=>ireneInput(track.filename,s));
  const instructions=['IRENE 1.58.001 mean mission fluence','',
    'Extract all files to a new folder. Set IRENE_DB to the installation modelData folder.',
    'Run the following commands in this folder using the official installation.',
    ...decks.map(d=>d.command),'','Load the pair in Studio under Radiation environment / Particle sources.',
    ...decks.map(d=>d.output),'','Orbit '+track.filename,track.format+' / '+track.count+' samples',
    'Only the actual sampled arc is included. No lifetime projection or solar events are included.',
    'AP9 is limited here to 1000 MeV for the silicon dose response.'].join('\r\n');
  const chunks=[];
  const zip=new Zip((err,bytes)=>{if(err)throw err;chunks.push(bytes);});
  for(const file of [track,...decks,{filename:'README.txt',blob:new Blob([instructions])}]){
    if(file.blob.size>=0xffffffff)throw Error('This file exceeds the ZIP32 limit. Export the orbit in shorter intervals.');
    const entry=new ZipDeflate(file.filename,{level:1});
    zip.add(entry);
    const reader=file.blob.stream().getReader();
    let offset=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        entry.push(value,false);
        offset+=value.length;
        if(file===track)await progress(.7+.29*offset/track.blob.size,'Compressing local ephemeris');
      }
      entry.push(new Uint8Array(),true);
    }finally{reader.releaseLock();}
  }
  zip.end();
  return {blob:new Blob(chunks,{type:'application/zip'}),filename:track.filename.replace('.orbit.txt','.zip'),count:track.count};
}
let active;
self.onmessage=async({data:{id,cancel,project,records,settings,refine,file,species,pair,exportOrbit}})=>{
  if(cancel){
    if(active?.id===id)active.abort();
    return;
  }
  active?.abort();
  const task=active=new AbortController();
  task.id=id;
  const send=payload=>{if(!task.signal.aborted)self.postMessage({id,...payload});};
  try{
    if(file||pair){
      send({spectrum:pair?await bindIrenePair(pair,records[0],library,task.signal,settings?.toleranceKm):await readIreneFile(file,species,task.signal)});
      return;
    }
    let last=0,yielded=performance.now();
    const progress=async(p,label)=>{
      const now=performance.now();
      if(now-yielded>=30){
        // Let Stop and replacement runs through without evicting the local
        // maps, the SGP4 modules or the compiled radiation transport.
        await new Promise(resolve=>setTimeout(resolve,0));
        yielded=performance.now();
      }
      task.signal.throwIfAborted();
      if(now-last>80||!p||p===1){last=now;send({progress:p,label});}
    };
    if(exportOrbit){
      send({archive:await pack(project,records[0],settings,progress)});
      return;
    }
    const result=await runCases(project,records,settings,library,progress,refine);
    send({result});
  }catch(error){send({error:error.message});}
  finally{if(active===task)active=null;}
};
