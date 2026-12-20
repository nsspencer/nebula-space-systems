import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as satellite from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {normalizeForces,PRECISE_FORCES,advancedTrajectory} from '../public/forces.mjs';
import {catalog,june,starts,makeForecast,precise,predict,score,velocity,fitHistory,DAY} from '../validation/forecast.mjs';

const read=name=>readFileSync(new URL('../validation/inputs/'+name+'.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
const {sha256,runs}=JSON.parse(read('forecast-results'));
const at=(id,day)=>runs.find(r=>r.id===id&&r.day===day);
test('precise orbit matrix covers the expected satellites, dates and exact epochs',()=>{
  for(const [key,hash] of Object.entries(sha256)){
    assert.equal(createHash('sha256').update(read(key)).digest('hex'),hash,key);
  }
  assert.equal(runs.length,51);
  assert.equal(runs.filter(r=>r.fit).length,36);
  assert.equal(Object.keys(catalog).length,17); // Sentinel-1A in two separate years
  for(const id of Object.keys(catalog)) for(const day of starts(id)){
    const r=at(id,day), {spec}=makeForecast(id,day,precise(id));
    assert.deepEqual(spec,r.spec);
    assert.equal(r.start,spec.epoch);
    assert.equal(r.maneuvers.length>0,id==='S1A');
    assert.ok(!spec.forces.weather && !spec.forces.ecom);
    assert.ok(spec.forces.eop.every(([t,,,,flag])=>(t+DAY<=r.start?flag==='OBS':flag==='EST')));
    for(const series of [r.previous,r.current,r.fit,r.hindsight].filter(Boolean)){
      assert.equal(series.length,169);
      assert.ok(series[0][0]<.001);
      for(const [n,...rtn] of series)assert.ok(Math.abs(n-Math.hypot(...rtn))<1e-7);
    }
    for(const h of [24,72,168]) assert.ok(catalog[id].rows.some(row=>row[0]===r.start+h*3600000));
  }
  assert.deepEqual([24,72,168].map(h=>runs.filter(r=>r.current[h][0]<r.previous[h][0]).length),[47,44,45]);
});

test('June holdout keeps the March spacecraft assumptions and independent reference files',()=>{
  const extra=JSON.parse(read('forecast-june'));
  for(const [key,hash] of Object.entries(extra.sha256)){
    assert.equal(createHash('sha256').update(read(key)).digest('hex'),hash,key);
  }
  assert.equal(extra.runs.length,15);
  assert.ok(!june.C38);
  assert.equal(extra.runs.filter(r=>r.fit).length,11);
  assert.deepEqual([24,72,168].map(h=>extra.runs.filter(r=>r.current[h][0]<r.previous[h][0]).length),[15,12,10]);
  const assumed=({eop,f107,f107a,ap,...rest})=>rest;
  for(const id of Object.keys(june)){
    const r=extra.runs.find(r=>r.id===id);
    const {spec}=makeForecast(id,'june',precise(id));
    assert.deepEqual(spec,r.spec);
    assert.deepEqual(assumed(spec.forces),assumed(at(id,starts(id)[0]).spec.forces));
    assert.equal(r.maneuvers.length>0,id==='S1A');
    assert.ok(spec.forces.eop.every(([t,,,,flag])=>(t+DAY<=r.start?flag==='OBS':flag==='EST')));
    assert.equal(r.current.length,169);
    assert.ok(r.current[0][0]<.001);
    assert.ok(r.current.flat().every(Number.isFinite));
  }
  const r=extra.runs.find(r=>r.id==='E04');
  const result=score('E04',predict(makeForecast('E04','june',precise('E04'),true).spec));
  for(const h of [24,72,168])assert.ok(Math.abs(result.series[h][0]-r.fit[h][0])<.05);
});

test('the seed and optional fit reject gaps and forward samples',()=>{
  const {spec,start}=at('G03',10);
  const rows=catalog.G03.rows.filter(r=>r[0]<=start);
  assert.equal(new Date(start).toISOString(),'2024-03-10T11:59:42.000Z');
  assert.throws(()=>velocity(rows.slice(-24)),/Insufficient/);
  assert.throws(()=>velocity([...rows.slice(0,-2),rows.at(-1)]),/gap/);
  assert.throws(()=>fitHistory(spec,[...rows,[start+300000],rows.at(-1)],[]),/Future/);
  assert.throws(()=>score('G03',[[start, ...rows.at(-1).slice(1)],[start+1,1,2,3]]),/epoch/);
});

test('precision settings apply to new designs and leave explicit legacy parameters reproducible',()=>{
  const {spec}=at('G03',10);
  const fresh=createVehicle({...spec,forces:undefined},satellite);
  assert.equal(fresh[16].provider,'Advanced · Numerical v3');
  assert.deepEqual(fresh[16].forces,normalizeForces(PRECISE_FORCES));
  const previous=createVehicle(makeForecast('G03',10).spec,satellite);
  assert.equal(previous[16].provider,'Advanced · Numerical v2');
  assert.equal(previous[16].forces.inertialAxes,false);
  assert.throws(()=>normalizeForces({ecom:[1]}),/seven/);
  assert.throws(()=>normalizeForces({antennaPowerW:-1}),/antennaPowerW/);
  assert.throws(()=>normalizeForces({gravity:49}),/degree/);
});

test('a seven-day propagation returns to the same epoch when initialized at the far end',()=>{
  const epoch=at('G03',10).start,end=epoch+7*DAY;
  const initial={position:{x:26500,y:0,z:0},velocity:{x:0,y:2.2,z:3.2}};
  const f={...PRECISE_FORCES,gravity:12,rtol:1e-12,srp:false};
  const forward=advancedTrajectory(initial,epoch,f)(end);
  const recovered=advancedTrajectory(forward,end,f)(epoch);
  for(const key of ['position','velocity']){
    const delta=Math.hypot(...['x','y','z'].map(k=>recovered[key][k]-initial[key][k]));
    assert.ok(delta<(key==='position'?1e-5:1e-8),key+' '+delta);
  }
});

test('production propagation reproduces hourly residual vectors across orbital regimes',()=>{
  for(const [id,day,fit] of [['SWA',17,false],['LAGEOS2',24,false],['G08',17,false],['E04',24,true],['C40',10,true]]){
    const r=at(id,day),{spec}=makeForecast(id,day,precise(id),fit);
    const series=score(id,predict(spec)).series;
    const saved=fit?r.fit:r.current;
    for(let h=0;h<=168;h++){
      const delta=Math.hypot(...series[h].slice(1).map((v,j)=>v-saved[h][j+1]));
      assert.ok(delta<.05,id+' '+h+'h '+delta+' m');
    }
  }
});
