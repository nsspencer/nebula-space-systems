// Reproduce the ground track in Studio, then replay these geodetic midpoints in IRBEM.
import * as sat from 'satellite.js';
import {mkdir,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,exportScenario} from '../public/scenarios.mjs';
import {runRadiation} from '../public/radiation-model.mjs';

export const cases=['A1','A2','B1','B2','LEO'];
const start=Date.UTC(2026,11,16);
function vehicle(name){
  const index=cases.indexOf(name);
  if(index<0)throw Error('Unknown case');
  const h=name==='LEO'?550:24000-6378.137;
  return createVehicle({id:String(3500000010+index),epoch:start,name,kind:'ideal',
    perigeeKm:h,apogeeKm:h,inclination:50,raan:name.startsWith('B')?180:0,
    anomaly:[0,180,90,270,0][index],argument:0,attitude:'lvlh',propagator:'two-body'},sat);
}
export function comparisonProject(){
  const records=cases.map(vehicle),selectedId=records[0][0];
  const p=createScenario({name:'Walker 50° · belt dose and LEO control',records,selectedId,start,end:start+86400000,workspace:{}});
  p.workspace.radiation={[selectedId]:{compare:records.slice(1).map(r=>r[0]),step:60,model:'worst',life:0,depth:2.54,geometry:'sphere'}};
  return exportScenario(p,{includePrivate:true});
}
export async function walker(name,geometry='sphere',step=60,limit=20000){
  return runRadiation({start,end:start+86400000},vehicle(name),
    {step,geometry,model:'worst',depth:2.54,solar:'off',life:0},sat,undefined,undefined,limit);
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const inputs={};
  for(const name of cases){
    const q=await walker(name),refined=await walker(name,'sphere',30);
    const {total,electron,brems,proton}=q.focus;
    inputs[name]=q.history.map(b=>[b.latitude,b.longitude,b.altitude,b.dt]);
    console.log(name,{total,electron,brems,proton,stepPct:100*(refined.focus.total/total-1),
      missing:q.stats.noField,cutoffs:q.stats.outsideBoth,foldPct:100*q.foldError});
  }
  const dir=new URL('../.orbital-cache/radiation/',import.meta.url);
  await mkdir(dir,{recursive:true});
  await writeFile(new URL('../examples/walker-dose.json',import.meta.url),comparisonProject());
  await writeFile(new URL('walker-input.json',dir),JSON.stringify(inputs));
}
