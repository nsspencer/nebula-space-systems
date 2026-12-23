import assert from 'node:assert/strict';
import test from 'node:test';
import * as library from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {rideState,satelliteRecord} from '../public/astro.mjs';
import {satelliteTelemetry,elementAge,createTelemetrySampler} from '../public/satellite-telemetry.mjs';

const epoch=Date.UTC(2026,2,20,12);
const record=['123','Example',epoch,15.5,.0001,51.6,50,0,70,-.00012345,0,0,
  'payload','US','LEO',['Communications','Science']];
const checked=line=>line+[...line].reduce((sum,c)=>sum+(c==='-'?1:Number(c)||0),0)%10;
const lines=[checked('1 00123U 98067A   26079.50000000  .00000000  00000-0 -12345-3 0  042'),
  checked('2 00123  51.6000  50.0000 0001000   0.0000  70.0000 15.5000000012345')];
const tle=[...record.slice(0,3),...lines,...Array(7).fill(null),...record.slice(12)];
const create=opts=>createVehicle({id:'3500000000',epoch,name:'Mission object',...opts},library);
const rows=Object.fromEntries;

test('numeric GP elements and supplemental catalog metadata remain distinct from raw TLE lines',()=>{
  const before=structuredClone(record);
  const info=satelliteTelemetry(record,{owners:{US:'United States'},metadata:{
    launchDate:'1998-11-20',designator:'1998-067A',site:'TTMTR',status:'+'}});
  assert.equal(info.lines,null);assert.equal(info.kind,'omm');assert.equal(info.source,'OMM');
  const card=rows(info.identity),elements=rows(info.orbit);
  assert.equal(card['Launch date'],'1998-11-20');assert.equal(card.Designator,'1998-067A');
  assert.equal(card['Country / owner'],'United States');assert.equal(card['Launch site'],'TTMTR');
  assert.equal(card.Status,'Operational');assert.equal(card['Object type'],'Payload');
  assert.equal(card.Purpose,'Communications · Science');assert.equal(card['Orbit class'],'Low Earth (LEO)');
  assert.equal(elements.Period,'92.90 min');assert.equal(elements['Mean motion'],'15.50000000 rev/day');
  assert.equal(elements['B*'],'-1.2345e-4 R⊕⁻¹');
  assert.deepEqual(record,before);
});

test('TLE fixed-width elements preserve the original pair and distinguish launch year from date',()=>{
  const info=satelliteTelemetry(tle,{metadata:{launchDate:'2025-02-29',designator:'1998-067A'}});
  assert.equal(info.kind,'tle');assert.deepEqual(info.lines,lines);
  const reused=satelliteTelemetry(tle,{metadata:{designator:'2020-010A',launchDate:'2020-03-05',status:'+'}});
  assert.equal(rows(reused.identity)['Launch date'],'Unknown');
  assert.equal(rows(reused.identity)['Country / owner'],'Unknown');
  assert.equal(rows(reused.identity).Status,undefined);
  assert.equal(rows(info.identity).Designator,'1998-067A');
  assert.equal(rows(info.identity)['Launch date'],'Unknown');
  const orbit=rows(info.orbit);
  for(const [key,value] of satelliteTelemetry(record).orbit)assert.equal(orbit[key],value,key);
  assert.equal(orbit['Rev. at epoch'],'12345');assert.equal(orbit['Element set'],'42');
  const project=create({kind:'tle',source:lines.join('\n')});
  const imported=satelliteTelemetry(project);
  assert.equal(imported.source,'Project · TLE');assert.equal(imported.id,'3500000000');
  assert.equal(rows(imported.identity)['Source NORAD'],'123');
  assert.equal(rows(imported.identity).Purpose,undefined);
  const alpha=lines.map(s=>checked(s.slice(0,68).replace('00123','A0123').replace('98067A','26001B')));
  const ai=satelliteTelemetry(create({kind:'tle',source:alpha.join('\n')}));
  assert.equal(rows(ai.identity)['Source NORAD'],'100123');assert.equal(rows(ai.identity).Designator,'2026-001B');
});

test('element age uses the viewed instant with units, including playback before the epoch',()=>{
  assert.equal(elementAge(epoch,epoch),'0 s');
  assert.equal(elementAge(epoch,epoch+14001),'14 s');
  assert.equal(elementAge(epoch,epoch-12*60000),'in 12 min');
  assert.equal(elementAge(epoch,epoch+90*60000),'1 h 30 min');
  assert.equal(elementAge(epoch,epoch+51*3600000),'2 d 3 h');
  assert.equal(elementAge(null,epoch),'—');
});

test('sky fallback agrees with ride state, including deep-space, raw TLE, and Studio trajectories',()=>{
  const ideal=create({kind:'ideal',perigeeKm:500,apogeeKm:1200,inclination:52.1,raan:50,argument:0,anomaly:70});
  const info=satelliteTelemetry(ideal),elements=rows(info.orbit);
  assert.equal(info.source,'Project · Designed orbit');assert.equal(elements['B*'],undefined);
  assert.equal(elements.Perigee,'500.0 km');assert.equal(elements.Apogee,'1200.0 km');
  const deep=record.slice();deep[3]=1.0027;deep[5]=0;deep[14]='GEO';
  for(const example of [record,deep,tle,ideal]){
    const sample=createTelemetrySampler(example,library),sat=satelliteRecord(example,library);
    for(const t of [epoch,epoch+30001,epoch+1801200]){
      const {latitude,longitude,altitude,speed}=rideState(sat,{latitude:0,longitude:0},t,library,null,()=>({x:1,y:0,z:0}));
      assert.deepEqual(sample(t),{latitude,longitude,altitude,speed});
    }
    assert.equal(sample(NaN),null);
  }
});

test('sampled trajectories never report dummy framing elements or extrapolate beyond the arc',()=>{
  const samples=[[epoch,7000,0,0,0,7,0],[epoch+1000,7000,7,0,0,7,0]];
  const object=create({kind:'ephemeris',source:JSON.stringify(samples)});
  const info=satelliteTelemetry(object),orbit=rows(info.orbit),sample=createTelemetrySampler(object,library);
  assert.equal(info.kind,'ephemeris');assert.equal(orbit['Mean motion'],undefined);
  assert.equal(orbit.Period,undefined);assert.equal(orbit.Inclination,undefined);assert.equal(orbit.Samples,'2');
  assert.equal(sample(epoch-1),null);assert.equal(sample(epoch+1001),null);
  assert.equal(sample(epoch+500).speed,7);
  assert.equal(createTelemetrySampler(null,library)(epoch),null);
});
