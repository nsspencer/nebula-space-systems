// Run the same exported spacecraft, sensors and constraints through the shipping engine.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as library from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {exportScenario,importScenario,validateScenario} from '../public/scenarios.mjs';
import {PRECISE_FORCES,temeToEarthFixed} from '../public/forces.mjs';
import {inertialPV} from '../public/studio-frames.mjs';
import {attachTrajectory} from '../public/trajectory.mjs';

const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
export function design(inputs,overrides={}){
  const p=importScenario(read('../output/Tidewatch-selected.json'));
  const record=p.records[0],source=record[16];
  const forces={...PRECISE_FORCES,drag:true,massKg:source.sequence.massKg,...inputs,...overrides};
  p.records[0]=createVehicle({...source,id:record[0],name:record[1],epoch:p.start,
    propagator:'advanced',forces},library);
  p.id='23e87cd5ea6b4a5ab74ba4c7295b1ec7';
  p.name='Tidewatch · Chesapeake Bay · Advanced';
  return validateScenario(p);
}

const a=v=>[v.x,v.y,v.z];
const gcrf=(t,s)=>inertialPV('GCRF',t,a(s.position),a(s.velocity),false).flat().map(x=>x*1000);
export function dynamics(project){
  const record=project.records[0], f=record[16].forces, orbit=attachTrajectory(record);
  const burns=orbit.mission.segments.map(row=>({
    t:(row.end-project.start)/1000,dv:row.deltaVMps,mass:row.massKg,fuel:row.propellantKg,
    pv:gcrf(row.end,row.state)
  }));
  const states=[];
  for(let ms=project.start;ms<=project.end;ms+=300000){
    const state=orbit.mission.propagate(ms);
    const fixed=temeToEarthFixed(state,ms,f,library);
    states.push([(ms-project.start)/1000,...gcrf(ms,state),...a(fixed.position).map(x=>1000*x),...a(fixed.velocity).map(x=>1000*x)]);
  }
  return {burns,states};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const ref=JSON.parse(readFileSync(process.argv[2]??new URL('tidewatch-reference.json',import.meta.url),'utf8'));
  const p=design(ref.environment??ref,ref.meta?.tides==='off'?{solidTides:false}:{});
  const data=dynamics(p);
  console.log(data.burns);
  if(process.argv.includes('--save')){
    writeFileSync(new URL('../output/Tidewatch-advanced.json',import.meta.url),exportScenario(p,{includePrivate:true}));
  }
  if(ref.states){
    const errors=data.states.map((s,i)=>[1,4,7,10].map(j=>Math.hypot(...s.slice(j,j+3).map((x,k)=>x-ref.states[i][j+k]))));
    console.log('Max GCRF, ITRF (m, m/s)',errors[0].map((_,j)=>Math.max(...errors.map(e=>e[j]))));
    console.log('First, before, after, mid, end',[0,9,10,288,576].map(i=>errors[i]));
  }
}
