import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import * as library from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {advancedTrajectory} from '../public/forces.mjs';
import {stateAt,satelliteRecord} from '../public/astro.mjs';
import {readOrbitFile} from '../public/orbit-exchange.mjs';
import {fitPriorForces,parseCalibrationWeather,createScenario,applyActions} from '../analysis.mjs';

const H=3600000,D=24*H,t=Date.UTC(2024,2,20,12),mid=t-12*H;
const record=createVehicle({kind:'ideal',name:'Test',id:'3000000018',epoch:t,perigeeKm:465,
  inclination:89.5,raan:130,propagator:'advanced',forces:{gravity:2,drag:true,sun:false,moon:false,srp:false,
  f107a:150,f107:150,ap:4,massKg:400,dragAreaM2:1.1,cd:2.2,inertialAxes:true}},library);
const seed=stateAt(satelliteRecord(record,library),t,library);
const at=advancedTrajectory(seed,t,{...record[16].forces,densityScale:1.22});
const rows=Array.from({length:73},(_,i)=>{
 const time=t+(i-72)*H,rv=at(time);
 return [time,...Object.values(rv.position),...Object.values(rv.velocity)];
});
const arc={name:'Synthetic',basis:'TEME',type:'OEM',rows};
const daily=Array.from({length:93},(_,i)=>({ms:mid+(i-93)*D,flux:150,ap:4}));
test('raw weather rejects missing values and uses actual release times instead of centered means',()=>{
 const header='DATE,F10.7_OBS,AP_AVG,F10.7_DATA_TYPE,F10.7_OBS_CENTER81,AVAILABLE_UTC\n';
 const text=header+'2024-03-19,150,4,OBS,350,2024-03-20T07:00:00Z\n2024-03-20,200,30,PRD,300,2024-03-21T07:00:00Z';
 assert.deepEqual(parseCalibrationWeather(text),[{ms:mid-D,ap:4,flux:150,availableMs:mid+7*H}]);
 assert.throws(()=>parseCalibrationWeather(text.replace('07:00:00Z','07:00:00')),/ending in Z/);
 assert.throws(()=>fitPriorForces({record,arc,daily:daily.slice(-10)}),/81 preceding/);
 const delayed=structuredClone(daily);
 delayed.at(-1).availableMs=t+1;
 const q=fitPriorForces({record,arc,daily:delayed});
 assert.equal(q.weather.last,mid-2*D);assert.equal(q.anchor,mid-D-H);
 assert.ok(q.weather.availableBy<=t);
 assert.throws(()=>fitPriorForces({record,arc,daily:[...daily,daily.at(-1)]}),/Duplicate/);
});
test('past-only fit recovers synthetic density from known past states and ignores all later samples',()=>{
 const q=fitPriorForces({record,arc,daily,fraction:1});
 assert.equal(q.start,mid-D-H);assert.equal(q.end,mid-H);
 assert.equal(q.anchor,q.end);assert.equal(q.cutoff,t);
 assert.equal(q.count,25);assert.ok(q.fittedRmsM<q.initialRmsM*.01);
 assert.ok(Math.abs(q.changes.densityScale-1.22)<.001);
 const poison={...arc,rows:[...rows,[t+H,1,2,3]],windows:[[t+1,t+2*H]]};
 const weather=[...daily,{ms:mid,flux:480,ap:385}];
 assert.deepEqual(fitPriorForces({record,arc:poison,daily:weather,fraction:1}),q);
 const f=fitPriorForces({record,arc,daily});
 assert.ok(Math.abs(f.changes.densityScale-(q.changes.densityScale+1)/2)<1e-13);
 assert.equal(record[16].forces.densityScale,1);
});
test('script reads calibration without changing authored inputs',()=>{
 const p=createScenario({start:t,end:t+D,records:[record]});
 const action={action:'fitPriorForces',id:'sat:'+record[0],arc,hours:16,fraction:1};
 const result=applyActions(p,{version:1,commands:[action]});
 assert.equal(result.changed,false);assert.equal(result.responses[0].count,17);
 assert.ok(Math.abs(result.responses[0].changes.densityScale-1.22)<.001);
 assert.equal(result.project.records[0][16].forces.densityScale,1);
});
test('calibration blocks flagged burns, future EOP, opaque flux averages and absent velocity',()=>{
 const r=structuredClone(record);
 r[16].forces.eop=[[mid,0,0,0,'OBS']];
 assert.throws(()=>fitPriorForces({record:r,arc}),/Earth orientation/);
 delete r[16].forces.eop;
 r[16].forces.weather=[[mid,150,150,4,'EST']];
 assert.throws(()=>fitPriorForces({record:r,arc}),/Centered/);
 assert.throws(()=>fitPriorForces({record,arc:{...arc,windows:[[t-H,t+H]]},daily}),/maneuver/);
 assert.throws(()=>fitPriorForces({record,arc:{...arc,rows:rows.map(r=>r.slice(0,4))},daily}),/measured velocity/);
 assert.throws(()=>fitPriorForces({record,arc,fraction:1.01}),/fraction/);
});
test('one prior day of archived IGSO tracking recovers a solar-area correction without changing the forecast state',()=>{
 const read=key=>readFileSync(new URL('../validation/inputs/'+key+'.json',import.meta.url),'utf8');
 const source=JSON.parse(read('forecast-results')).runs.find(r=>r.id==='C38'&&r.day===10);
 const record=createVehicle({...source.spec,id:'3000000098'},library);
 const arc=readOrbitFile(read('truth-gnss')).find(a=>a.name==='C38'&&a.start<=source.start&&a.end>=source.start);
 const result=fitPriorForces({record,arc,kind:'srp'});
 assert.ok(result.fittedRmsM<result.initialRmsM);
 assert.equal(result.end,record[2]);assert.equal(result.count,289);
 assert.ok(Math.abs(result.changes.srpAreaM2-47.935)<.01);
 assert.ok(Object.keys(result.changes).length===1);
});
