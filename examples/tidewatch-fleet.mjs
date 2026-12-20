// Derive a reproducible three-instrument study from the single-vehicle benchmark.
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import * as satellite from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {validateScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {createReport,exportReport,importReport} from '../public/reports.mjs';

export function fleet(){
  const p=importScenario(readFileSync(new URL('../output/Tidewatch-advanced.json',import.meta.url),'utf8'));
  const source=p.records[0],spec=source[16],d=p.coverageDefinitions[0];
  p.name='Tidewatch · Chesapeake delivery';
  p.id='b4db48b0a52143da9bf5412c4aafa508';
  p.targets.push({label:'Inuvik · ground terminal',id:'inuvik',latitude:68.36,longitude:-133.72,heightKm:0.05});
  const camera=d.settings.sensorId,ids=[camera];
  const fields=p.lab.nodes.filter(n=>n.id===camera||n.owner===camera);
  for(const [i,raan,anomaly,color] of [[2,281,30,'#f7bd77'],[3,289,150,'#ad98ef']]){
    const id=String(+source[0]+i-1),name='Tidewatch '+i,asset='coastal-camera-'+i;
    const definition={...spec.definition,raan,anomaly};
    p.records.push(createVehicle({...spec,definition,id,name,color,epoch:p.start},satellite));
    const clone=JSON.parse(JSON.stringify(fields).replaceAll(camera,asset).replaceAll('sat:'+source[0],'sat:'+id));
    for(const node of clone)node.name=node.name.replace('Coastal multispectral camera','Coastal camera '+i);
    p.lab.nodes.push(...clone);ids.push(asset);
  }
  p.lab.groups.push({id:'coastal-cameras',name:'Coastal cameras',members:ids});
  d.name='Daylight to ground';
  d.assetIds=null;d.targetIds=[];d.sweep=null;
  delete d.settings.sensorId;
  Object.assign(d.settings,{assets:[{id:'coastal-cameras'}],countBy:'spacecraft',sensitivity:false,
    delivery:{stations:p.targets.map(t=>t.id),deadlineS:1800,minElevation:10,rateMbps:16,imageMB:120,
      blackouts:[{station:p.targets[0].id,start:Date.parse('2026-12-15T18:00:00Z'),end:Date.parse('2026-12-15T18:15:00Z')}]}});
  d.settings.grid.spacing=1;
  d.figures=['deliveredPct','geometricPct','visiblePct','capturedPct','latencyS','passes'].map((metric,i)=>({
    id:'figure-'+(i+1),metric,statistic:metric==='latencyS'?'max':'mean'}));
  p.workspace.outputs[0].name='Delivered by deadline · Chesapeake';
  return validateScenario(p);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const project=fleet();
  const json=exportScenario(project,{includePrivate:true});
  if(process.argv.includes('--save'))writeFileSync(new URL('../output/Tidewatch-fleet.json',import.meta.url),json);
  if(process.argv.includes('--solve')){
    const p=importScenario(json),d=p.coverageDefinitions[0],inputs=coverageInputs(p,d);
    const result=computeCoverage(inputs,satellite);
    const report=importReport(exportReport(createReport(p.name,inputs,result,d),{includePrivate:true}));
    console.log(report.result.delivery.stats,report.result.delivery.observations.map(o=>[o.satId,o.locations.length,o.reason??(o.arrival-o.end)/1000]));
    if(process.argv.includes('--report'))writeFileSync(new URL('../.orbital-cache/fleet-report.json',import.meta.url),exportReport(report,{includePrivate:true}));
  }
}
