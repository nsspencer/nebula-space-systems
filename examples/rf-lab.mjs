// Completely synthetic communications experiment, independent of the live feed.
import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import * as lib from 'satellite.js';
import {createScenario,exportScenario} from '../public/scenarios.mjs';
import {applyActions} from '../public/analysis-api.mjs';
import {createVehicle} from '../public/vehicles.mjs';

export function rfLab(){
  const start=Date.UTC(2026,2,20,12),end=start+1200e3,time=start+600e3;
  const satellite='sat:3000000041',station='point:calibration';
  const n=Math.sqrt(398600.4418/6978.137**3);
  const ra=(lib.gstime(time/86400000+2440587.5)-n*600)*180/Math.PI;
  const record=createVehicle({id:satellite.slice(4),name:'Aster 01',kind:'ideal',epoch:start,perigeeKm:600,
    inclination:0,raan:(ra+360)%360},lib);
  const rate='uplink-path1-hop1-rate',peer='reference-path1-hop1-rate';
  const scenario=createScenario({id:'dca7331ffa484eaab7c8e4cc932e2f4a',name:'Aster · RF laboratory',start,end,time,epoch:start,selectedId:record[0],
    targets:[{id:'calibration',label:'Equator · test beacon',latitude:0,longitude:0,heightKm:0}],
    records:[record],workspace:{calculation:{stepSeconds:1,eventStep:1,inputFrame:'TEME'},
      spectrum:{id:rate,centerMHz:2200,spanMHz:.5,rbwKHz:1,seconds:900,rows:210,sources:[peer]},
      rfStudy:{id:rate,start,end,axis:'txPowerW',levels:[.1,.25,1,2],draws:64,step:1,seed:404,signalSigma:1.5,noiseSigma:.6}}});
  const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
  const radio={clock:'receive',service:'passive',frequencyMHz:2200,rxMHz:2200,bandwidthMHz:.4,signalWidthMHz:.012,
    txPowerW:.5,minElevation:5,txLossDb:.5,rxLossDb:.4,noiseModel:'figure',noiseK:160,noiseFigureDb:2.1,
    txAntennaId:'beacon-dish',rxAntennaId:'survey-array',minSnrDb:6,sensitivityDbw:-145,overloadDbw:-50,
    gainDb:23,stepSeconds:1,zenithDb:.1,atmosphere:[[2000,.04,19],[2400,.06,21]]};
  const commands=[
    insert('rfAntenna','beacon-dish',{name:'Tracking dish',parent:station,
      antenna:{model:'parabolic',diameterM:.33,law:'track',frequencyMHz:2200,scaleKm:85}}),
    insert('rfAntenna','survey-array',{name:'Four by four array',parent:satellite,
      antenna:{model:'array',columns:4,rows:4,law:'local',frequencyMHz:2200,scaleKm:310,spanDb:24}}),
    insert('rfLink','uplink',{name:'Calibration uplink',from:station,to:satellite,profile:{...radio,
      signals:[{name:'Lab tone A',frequencyMHz:2199.84,widthMHz:.018,powerDbw:-143},
        {name:'Lab tone B',frequencyMHz:2200.17,widthMHz:.006,powerDbw:-130,start:time-230000,end:time-40000}]}}),
    insert('rfLink','reference',{name:'Reference carrier',from:station,to:satellite,
      profile:{...radio,frequencyMHz:2200.08,txPowerW:.035,signalWidthMHz:.005}}),
    insert('rfLink','telemetry',{name:'Telemetry return',from:satellite,to:station,profile:{service:'data',clock:'transmit',
      txPowerW:8,txAntennaId:'survey-array',rxAntennaId:'beacon-dish',frequencyMHz:2200,rxMHz:2200,
      bandwidthMHz:2,symbolsMbaud:1,stepSeconds:1,minElevation:5}}),
    insert('report','budget',{name:'Calibration · receiver budget',stepSeconds:2,
      channels:['passbandDbw','totalInterferenceDbw','noiseDbw','sinrDb','marginDb','dopplerHz'].map(k=>'uplink-path1-hop1-'+k)}),
    insert('grid','rf-swath',{name:'In-band C/(N+I) · dB',pointId:station,component:'uplink-path1-hop1-sinrDb',
      south:-6,north:6,west:-9,east:9,heights:[0],spacing:.15,stepSeconds:5,stat:'instant',colorRange:[-15,18]})
  ];
  return applyActions(scenario,{version:1,commands},lib).project;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const project=rfLab();
  const json=exportScenario(project,{includePrivate:true});
  if(process.argv.includes('--save'))writeFileSync(new URL('../output/Aster-RF.json',import.meta.url),json);
  console.log(project.name,json.length,'characters');
}
