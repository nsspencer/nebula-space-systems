// Build with node examples/meridian-fleet.mjs from the repository root.
// The same synthetic fleet drives the browser performance and recovery checks.
import {mkdir,writeFile} from 'node:fs/promises';
import {largeFleet,shells} from '../tests/fleet-fixture.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {fieldsFor,materialize,providerIndex} from '../public/studio-catalog.mjs';

const project=largeFleet(),graph=buildGraph(project),lab=graph.lab,index=providerIndex(lab);
const all=[],representatives=[];
let first=0;
for(const [i,shell] of shells.entries()){
  const last=first+shell.planes*shell.perPlane;
  const members=project.records.slice(first,last).map(row=>'sat:'+row[0]);
  lab.groups.push({id:'shell-'+(i+1),name:'Shell '+(i+1)+' · '+shell.altitudeKm+' km',members});
  for(const id of members){
    const [field]=fieldsFor(graph,id,null,{only:'field:altitude',components:false,index});
    all.push(materialize(lab,field,graph,index));
  }
  representatives.push(all[first]);first=last;
}
lab.reports.push(
  {id:'reference-heights',name:'One spacecraft per shell',stepSeconds:60,view:'plot',channels:representatives,chart:{overlay:true,columns:{}}},
  {id:'fleet-heights',name:'All 4,480 heights · first hour',stepSeconds:30,view:'table',channels:all,
    selection:{start:project.start,end:project.start+3600000,eventStep:30}});
const content=exportScenario({...project,lab},{includePrivate:true});
const roundTrip=importScenario(content);
if(roundTrip.lab.reports[1].channels.length!==project.records.length)throw Error('Missing fleet member');
await mkdir('output/Studio-scale',{recursive:true});
await writeFile('output/Studio-scale/Meridian.json',content);
console.log(roundTrip.records.length+' spacecraft · '+roundTrip.lab.reports.length+' reports · '+Buffer.byteLength(content)+' bytes');
