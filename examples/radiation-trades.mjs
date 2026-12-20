// Generate the importable trade study with node examples/radiation-trades.mjs
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,exportScenario} from '../public/scenarios.mjs';
import * as satellite from 'satellite.js';
import {writeFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const designs=[
  ['Low inclination survey',420,51.64],['Broadband shell',550,53],['Polar imaging',670,98],
  ['Altimetry',1336,66],['Navigation',20200,55],['Geosynchronous',35786,0],
  ['Transfer ellipse',350,28.5,35786]
];
export function radiationExample(){
  const start=Date.UTC(2026,11,16);
  const records=designs.map(([name,perigeeKm,inclination,apogeeKm=perigeeKm],i)=>createVehicle({
    id:String(3500000010+i),epoch:start,name:name+' · '+perigeeKm+' km',kind:'ideal',perigeeKm,apogeeKm,
    inclination,raan:35,anomaly:17,argument:15,attitude:'lvlh',propagator:'two-body'},satellite));
  return createScenario({name:'Radiation · seven Earth orbits',start,end:start+86400000,records,selectedId:records[1][0],workspace:{}});
}
// Nominal Table 3 trajectory used to demonstrate comparison geometry.
export function polarReference(){
  const polar=radiationExample().records[2],start=Date.parse('2015-02-01T00:00:00Z');
  polar[2]=polar[16].start=start;
  return createScenario({name:'Polar mission · reference check',records:[polar],
    selectedId:polar[0],start,end:Date.parse('2015-07-01T00:00:00Z'),workspace:{}});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const p=radiationExample();
  p.workspace.radiation={[p.selectedId]:{compare:p.records.filter(r=>r[0]!==p.selectedId).map(r=>r[0]),
    life:3,step:60,depth:2.54,area:.25,limit:30,factor:2,model:'worst'}};
  await mkdir('output/Radiation',{recursive:true});
  await writeFile('output/Radiation/Seven-orbits.json',exportScenario(p,{includePrivate:true}));
  const r=polarReference();
  r.workspace.radiation={[r.selectedId]:{model:'worst',step:120,geometry:'sphere',depth:2.54,
    reference:'100,0.42',referenceGeometry:'half',referenceUnit:'mil',referenceDays:150}};
  await writeFile('output/Radiation/Polar-reference.json',exportScenario(r,{includePrivate:true}));
}
