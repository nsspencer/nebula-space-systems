// Development-only export of the exact integrated mission histories. Numerical
// checks consume measurements and physical commands, never a live browser.
import {mkdir,writeFile} from 'node:fs/promises';
import * as lib from 'satellite.js';
import {meridianStudy} from '../public/engineering-meridian.mjs';
import {runMission} from '../public/engineering-mission.mjs';
import {designCases} from '../public/engineering-trades.mjs';

const dir='.orbital-cache/engineering/validation';
await mkdir(dir,{recursive:true});
const project=meridianStudy('integrated'),nominal=project.workspace.engineering;
const experiments=designCases(nominal);
function add(name,configure,base=nominal){
  const config=structuredClone(base);configure(config);
  experiments.push({name,config});
}
add('Clock step',x=>{x.operations.faults[2].enabled=true;});
add('Power limited',x=>{
  x.vehicle.battery.currentLimitA=2;
  x.operations.burns[0].startS=40;
});
add('Combined outages',x=>{
  for(const row of x.operations.faults)row.enabled=true;
  x.operations.processing.recorderMB=32;
});
add('Panel obstruction',x=>{
  Object.assign(x.qualification.obstacles[0],{enabled:true,dxMm:380,dzMm:260,widthMm:240,depthMm:220,heightMm:140});
});
add('Rehearsal 5 s',x=>{x.operations.timing.stepS=5;});
add('Rehearsal 2 s',x=>{x.operations.timing.stepS=2;});
for(const name of ['Combined redesign','Reserved CPU']){
  const base=experiments.find(e=>e.name===name)?.config;
  if(!base)throw Error('Missing campaign design '+name);
  for(const step of [5,2])add(name+' '+step+' s',x=>{x.operations.timing.stepS=step;},base);
}

const columns=[
  'tS','dtS','pitchDeg','thrustN','deltaVMps','offsetM','altitudeKm','speedMps',
  'solarW','curtailedW','powerW','batteryLossW','batteryW','batteryA','busV','energyWh','batteryPct',
  'healthPct','temperatureK','clockK','propellantKg','massKg','clockNs','rawClockNs','fix',
  'sampleS','receiveTagS','detected','falseAlarm','transferAccepted','storageMB','station',
  'downlinkOn','recorderOn','elevationDeg','cpuPct','cpuMeanPct','cpuOn','taskPct',
  'processingBusMB','acquisitionBusMB','startPitchDeg','startPanelDeg',
  'sunlightPct','sunAngleDeg','sunProjection','sunCross','blockedPct','safe','wheelPct'
];
for(const node of nominal.vehicle.thermalNodes)columns.push('nodeK_'+node.id);
for(const part of nominal.vehicle.components)columns.push('deviceW_'+part.id);
const fixtures=[];
for(const {name,config} of experiments){
  const {inputs,metrics,samples,transfers,products,finalDeviation,review,qualification}=runMission(project,config,lib);
  if(!qualification?.components?.length)throw Error('Use the complete installation model.');
  if(samples.length!==metrics.steps)throw Error('Run campaign cases with all steps retained.');
  const rows=samples.map(r=>columns.map(k=>r[k]));
  fixtures.push({name,inputs,metrics,rows,transfers,products,finalDeviation,
    digest:review.manifest.inputSha256});
  console.log(name,'·',samples.length,'steps ·',metrics.delivered,'of',metrics.requested,'on time');
}
await writeFile(dir+'/integrated.json',JSON.stringify({columns,fixtures}));
