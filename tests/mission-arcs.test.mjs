import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as library from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {trajectoryBounds} from '../public/trajectory.mjs';
import {createScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {parseEnvironment} from '../public/force-editor.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';

const {settings,environment,runs}=JSON.parse(readFileSync(new URL('../validation/inputs/mission-arcs.json',import.meta.url)));
const epoch=Date.parse(settings.epoch),day=86400000;
function vehicle(orbit,forces){
  return createVehicle({name:'Long arc',kind:'ideal',epoch,propagator:'advanced',definition:settings.orbits[orbit],
    forces:{...settings.spacecraft,gravity:12,sun:true,moon:true,srp:true,eop:environment.eop,...forces}},library);
}

test('automatic numerical arcs respect explicit limits and daily environment tables',()=>{
  assert.equal(trajectoryBounds(vehicle('polar')).end,environment.eop.at(-1)[0]+day-1);
  assert.equal(trajectoryBounds(vehicle('polar',{arcDays:7})).end,epoch+7*day);
  assert.equal(trajectoryBounds(vehicle('meo',{arcDays:14})).end,epoch+14*day);
  assert.equal(trajectoryBounds(vehicle('meo',{arcDays:30,eop:environment.eop.slice(0,12)})).end,epoch+12*day-1);
  assert.equal(trajectoryBounds(vehicle('meo',{arcDays:21})).end,epoch+21*day);
  assert.throws(()=>vehicle('meo',{arcDays:0}),/positive/);
  const table=['DATE,UT1-UTC,X,Y,DATA_TYPE',...Array.from({length:245},(_,i)=>new Date(epoch+(i-122)*day).toISOString().slice(0,10)+',0,0,0,O')].join('\n');
  assert.equal(parseEnvironment(table,'eop',epoch).length,16);
  assert.equal(parseEnvironment(table,'eop',epoch,30).length,62);
  const eop=parseEnvironment(table,'eop',epoch,90);
  assert.equal(eop.length,182);
  assert.equal(trajectoryBounds(vehicle('meo',{arcDays:90,eop})).end,epoch+90*day);
  assert.equal(parseEnvironment(table,'eop',epoch,10000000).length,245);
});

test('extended polar and MEO arcs agree with the independently integrated Orekit reference',()=>{
  // Matched 12x12 EGM96, Sun, Moon, radiation pressure and EOP in
  // the original TEME convention. See validation/mission-arc-orekit.py.
  for(const [key,rows] of Object.entries(runs)){
    const orbit=satelliteRecord(vehicle(key,{arcDays:30}),library);
    const limits=key==='polar'?[1.6,1.8]:[.04,.01];
    for(const [sec,...expected] of rows){
      const state=stateAt(orbit,epoch+sec*1000,library);
      const errors=[...Object.values(state.position),...Object.values(state.velocity)].map((x,i)=>1000*x-expected[i]);
      const distance=Math.hypot(...errors.slice(0,3)),velocity=1000*Math.hypot(...errors.slice(3));
      assert.ok(distance<limits[0]&&velocity<limits[1],key+' at '+sec+' s · '+distance+' m and '+velocity+' mm/s');
    }
    assert.equal(stateAt(orbit,epoch+30*day+1,library),null);
  }
});

test('shared extended scenario preserves physics and permits an extended coverage subwindow',()=>{
  const record=vehicle('meo',{arcDays:30});
  const project=createScenario({records:[record],start:epoch,end:epoch+30*day,extended:true,
    targets:[{id:'test',label:'Test',latitude:0,longitude:10}]});
  for(const includePrivate of [false,true]){
    const copy=importScenario(exportScenario(project,{includePrivate}));
    assert.ok(copy.extended);
    assert.equal(copy.end,epoch+30*day);
    assert.equal(copy.records[0][16].forces.arcDays,30);
  }
  const subset=coverageInputs(project,{window:{start:epoch+14*day,end:epoch+22*day}});
  assert.ok(subset.extended);
  const result=computeCoverage(subset,library);
  assert.equal(result.satellites[0].missingMs,0);
  assert.ok(result.targets[0].intervals.length>0);
  const longer=createScenario({...project,end:epoch+365*day});
  assert.equal(longer.end,epoch+365*day);
  assert.equal(trajectoryBounds(longer.records[0]).end,epoch+30*day);
});
