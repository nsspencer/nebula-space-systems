import {newStudy,clockLibrary} from '../public/pnt-settings.mjs';
import {makeNode} from '../public/studio-script.mjs';

export const epoch='2024-04-14T00:00',start=Date.parse(epoch+':00Z'),end=start+30*60000;
export const site='point:ridge',sat='sat:3000000901';
export const pnt={id:'pnt',source:'@pnt:main'},systems={id:'spacecraft-systems',source:'bus'};
export const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const p={start,end};
export const station=insert('point',site,{label:'Ridge',latitude:38.5,longitude:-106.5,heightKm:1.8});
const spacecraft=insert('vehicle',sat,{name:'Surveyor',kind:'ideal',epoch:start,perigeeKm:550,inclination:52,raan:110,anomaly:0});
export const receiver={...newStudy(p,site),name:'Timing reference'};
const bank={version:1,active:receiver.id,clocks:clockLibrary(),studies:[receiver]};
const bus=makeNode('bus','vehicleBus',{name:'Surveyor bus',refs:{satellite:sat}});
export const commands=[station,spacecraft,{action:'replayEdit',changes:[
  {scope:'study',id:'pnt',before:null,after:bank},
  {scope:'nodes',id:'bus',before:null,after:bus}
]}];
export const move={action:'set',id:site,values:{latitude:46}};
export const formula=insert('component','sum',{name:'Paired timings',op:'expression',refs:{a:'liveTime',b:'fixedTime'},
  params:{formula:'a-b',unitPolicy:'checked',unit:'ns'}});
export const report=insert('report','comparison',{name:'Timing comparison',channels:['liveTime','fixedTime','sum'],stepSeconds:30});
