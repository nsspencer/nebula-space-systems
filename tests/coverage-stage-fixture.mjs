import * as lib from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,exportScenario} from '../public/scenarios.mjs';
import {coverageDefinition} from '../public/definitions.mjs';
const start=Date.UTC(2026,3,1),end=start+450000;
export function caseFor(polar){
  const station={id:'station',label:'Terminal',latitude:polar?84:0,longitude:180,heightKm:0};
  const records=[0,1].map(i=>createVehicle({id:'300000099'+i,name:'Pass '+i,kind:'ideal',epoch:start,
    perigeeKm:550,inclination:90,anomaly:station.latitude+i*5,propagator:'two-body',
    raan:(lib.gstime(start/86400000+2440587.5)*180/Math.PI+180)%360},lib));
  const polygon=polar?[[132,72],[-132,72],[-132,90],[132,90]]:[[168,-10],[-168,-10],[-168,10],[168,10]];
  return {start,end,targets:[{...station,id:'mark',label:'Reference'}],records,
    requiredCount:2,stepSeconds:5,mask:22,grid:{mode:'refined',spacing:polar?4:2,polygon},
    deliveryTerminals:[station],delivery:{stations:['station'],imageMB:1,exposureS:2,rateMbps:2,deadlineS:30}};
}
export function stageFile(polar,compete=false){
  const {records,targets,deliveryTerminals,start,end,...settings}=caseFor(polar);
  const name=compete?'Shared receiver':polar?'Polar relay':'Dateline relay';
  if(compete){
    delete settings.grid;
    Object.assign(settings.delivery,{imageMB:2,rateMbps:2,deadlineS:8,slewS:0,settleS:0});
  }
  const d=coverageDefinition({name,settings,targetIds:['mark'],figures:[{metric:'deliveredPct'}]});
  const output={id:'map',kind:'map',coverageId:d.id,figureId:d.figures[0].id,name};
  const p=createScenario({name,records,targets:[...targets,...deliveryTerminals],start,end,time:start,mask:settings.mask,
    workspace:{outputs:[output]},coverageDefinitions:[d],activeCoverageId:d.id});
  return exportScenario(p,{includePrivate:true});
}
