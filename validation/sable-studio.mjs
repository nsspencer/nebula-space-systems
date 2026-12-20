// Capture the shipped Studio calculations for the two saved, synthetic Sable passes.
// node validation/sable-studio.mjs [--output sable-studio.json]
// Every t and interval boundary is in seconds from project.start (Unix milliseconds).
// Station grids use [latitude_deg, longitude_deg, height_km, value]. State vectors
// use [t, x,y,z, vx,vy,vz] in km and km/s. Null in-band values mean no signal.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import * as lib from 'satellite.js';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {inertialPV} from '../public/studio-frames.mjs';
import {downlinkReader,inspectPass} from '../public/studio-link-pass.mjs';

const xyz=v=>[v.x,v.y,v.z];
export function capture(project){
  const {start,end,time,records,workspace}=project;
  const seconds=ms=>(ms-start)/1000;
  const edges=rows=>rows.map(row=>[seconds(row.start),seconds(row.end)]);
  const states=[],statesTeme=[],links={};
  const engine=newEngine(lib),orbit=satelliteRecord(records[0],lib);
  for(let ms=start;ms<=end;ms+=1000){
    const state=stateAt(orbit,ms,lib);
    const p=xyz(state.position),v=xyz(state.velocity);
    statesTeme.push([seconds(ms),...p,...v]);
    states.push([seconds(ms),...inertialPV('GCRF',ms,p,v,false).flat()]);
  }
  for(const path of rfPaths(project)){
    const context={...path,lib,start,end};
    const read=downlinkReader(path.profile,context);
    const oneWay=downlinkReader({...path.profile,dopplerModel:'lightTime'},context);
    const samples=states.map(([t])=>{
      const {time,transmitTime,receiveTime,...row}=read(start+1000*t);
      return {t,transmitTime:seconds(transmitTime),receiveTime:seconds(receiveTime),...row,
        lightTimeDopplerHz:oneWay(start+1000*t).dopplerHz};
    });
    const pass=inspectPass(path.profile,context);
    if(pass.access.length!==1)throw Error('Expected one geometric pass per beacon.');
    const timeline=engine.run(project,{id:path.owner,mode:'routes',stepSeconds:workspace.calculation.eventStep});
    links[path.station.label]={
      samples,visible:edges(pass.access),qualified:edges(pass.rows.filter(r=>r.qualified)),timeline:edges(timeline.yes)
    };
  }
  const grid=stat=>{
    const item=project.lab.grids.find(g=>g.stat===stat);
    const {sites}=engine.run(project,{id:item.id,time});
    return sites.map(p=>[p.latitude,p.longitude,p.heightKm,p.value]);
  };
  return {start,time:seconds(time),states,statesTeme,links,duration:grid('duration'),margin:grid('instant')};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2);
  if(args.length && (args.length!==2||args[0]!=='--output'||!/^[-_a-z0-9]+\.json$/i.test(args[1])))
    throw Error('Use --output name.json for a named capture in .orbital-cache.');
  const result={};
  for(const name of ['study','selected']){
    const file=new URL('../output/Sable/Sable-'+name+'.json',import.meta.url);
    const run=result[name]=capture(importScenario(readFileSync(file,'utf8')));
    console.log(name,run.states.length,'times',run.margin.length,'margin cells',run.duration.length,'duration cells');
    for(const [beacon,path] of Object.entries(run.links))console.log(beacon,path.visible,path.qualified,path.timeline);
  }
  const dir=new URL('../.orbital-cache/',import.meta.url);
  mkdirSync(dir,{recursive:true});
  const destination=new URL(args[1]??'sable-studio.json',dir);
  writeFileSync(destination,JSON.stringify(result));
  console.log(destination.href);
}
