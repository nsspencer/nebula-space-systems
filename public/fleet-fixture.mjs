// Repeatable multi-shell broadband constellation workload. Designed circular
// orbits, staggered ascending nodes and Walker phasing, not catalog elements.
import {createScenario} from './scenarios.mjs';
import {createVehicle} from './vehicles.mjs';

export const shells=[
  {planes:72,perPlane:22,inclination:53,altitudeKm:550,phase:17,color:'#40caed'},
  {planes:72,perPlane:22,inclination:53.2,altitudeKm:540,phase:19,color:'#f0a950'},
  {planes:36,perPlane:20,inclination:70,altitudeKm:570,phase:11,color:'#7ce1b2'},
  {planes:12,perPlane:28,inclination:97.6,altitudeKm:560,phase:5,color:'#d29bef'},
  {planes:8,perPlane:32,inclination:43,altitudeKm:530,phase:3,color:'#fa7e76'}
];
export const fleetSize=shells.reduce((n,s)=>n+s.planes*s.perPlane,0);
export function largeFleet(satellite){
  const start=Date.UTC(2026,11,16),records=[];
  for(const [s,{planes,perPlane,inclination,altitudeKm,phase,color}] of shells.entries()){
    for(let plane=0;plane<planes;plane++)for(let slot=0;slot<perPlane;slot++){
      records.push(createVehicle({
        name:'Shell '+(s+1)+' · Plane '+(plane+1)+' · Unit '+(slot+1),
        kind:'ideal',id:String(3901000000+records.length),epoch:start,color,
        perigeeKm:altitudeKm,inclination,propagator:'two-body',attitude:'lvlh',
        raan:(360*plane/planes+s*7.3)%360,anomaly:(360*(slot+phase*plane/planes)/perPlane)%360
      },satellite));
    }
  }
  return createScenario({name:'Meridian · five LEO shells',start,end:start+86400000,records,selectedId:records[0][0],workspace:{}});
}
