import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createScenario,applyActions,estimateTracking,readTracking,trackingCsv} from '../analysis.mjs';
import {request,fixture,plan,score} from './tracking-case.mjs';

test('geometric ranges, rates and angles agree with independent 4-station Orekit observables',()=>{
  const hash=createHash('sha256').update(readFileSync(new URL('../validation/tracking-orekit.py',import.meta.url))).digest('hex');
  assert.equal(hash,fixture.generator);
  assert.equal(fixture.version,'orekit-13.1.9.jar');
  const data=request({positionM:.0001,velocityMps:1e-8,noise:0,step:5,biasScale:0});
  const v=fixture.initial.map(x=>x/1000),{commands}=plan();
  Object.assign(commands[0].spec.definition,{positionKm:v.slice(0,3),velocityKmS:v.slice(3)});
  data.trial=applyActions(createScenario({start:Date.parse(fixture.epoch),end:Date.parse(fixture.end)}),
    {version:1,commands}).project.records[0];
  data.product.measurements.forEach((r,i)=>{r.value=fixture.expected[i].truth;r.bias=0});
  const result=estimateTracking(data);
  const limits={range:.001,rangeRate:.000002,azimuth:1e-8,elevation:1e-8};
  for(const row of result.rows)assert.ok(Math.abs(row.innovation)<limits[row.kind],JSON.stringify(row));
  assert.ok(score(result).finalM<.0001);
});
test('gates isolate the eight injected faults and produce calibrated out-of-sample innovations',()=>{
  const r=estimateTracking(request()),m=score(r);
  assert.deepEqual(m.rejected,m.injected);
  assert.equal(r.fitted.biases.length,4);
  assert.equal(r.training.count,1448);
  assert.equal(r.prediction.count,316);
  assert.ok(r.downweighted>0&&m.finalM<75&&m.finalMps<.015);
  assert.ok(r.prediction.rmsZ>.85&&r.prediction.rmsZ<1.15);
  assert.ok(r.prediction.contained>.90&&r.prediction.contained<.99);
  assert.ok(r.rows.every(row=>row.status!=='holdout'||row.weight==null&&row.inside===(row.lower<=row.value&&row.value<=row.upper)));
  assert.equal(r.predictionArc[0][0],Date.parse(fixture.cutoff));
  assert.equal(r.predictionArc.at(-1)[0],Date.parse(fixture.end));
  assert.equal(trackingCsv(r).trim().split('\n').length,1773);
  for(const [i,row] of r.final.covariance.entries())for(const [j,x] of row.entries()){
    assert.equal(x,r.final.covariance[j][i]);assert.ok(Number.isFinite(x)&&r.final.covariance[i][i]>0);
  }
});
test('holdout measurements never update the solution, even far outside model gates',()=>{
  const req=request(),baseline=estimateTracking(req);
  for(const m of req.product.measurements)if(m.utc>fixture.cutoff)m.value+=m.kind==='azimuth'?360:100;
  const next=estimateTracking(req);
  assert.deepEqual(next.fitted,baseline.fitted);assert.deepEqual(next.final,baseline.final);
  assert.equal(next.prediction.count,baseline.prediction.count);
  assert.ok(next.prediction.contained<.3);
  for(const [i,row] of next.rows.entries())if(row.kind==='azimuth')assert.ok(Math.abs(row.z-baseline.rows[i].z)<1e-8);
});
test('nominal dynamics, process noise, mask, mapping and channel overrides are effective',()=>{
  const req=request({model:'nominal',noise:1e-5,mask:11,channels:{range:{biasSigma:0}}});
  req.mapping={'point:site':'point:Dakar'};
  for(const m of req.product.measurements)if(m.station==='point:Dakar')m.station='point:site';
  const r=estimateTracking(req);
  assert.equal(r.fitted.biases.length,0);
  assert.ok(r.excluded>0);
  req.options.noise=0;
  const deterministic=estimateTracking(req);
  assert.ok(r.final.sigma[3]>deterministic.final.sigma[3]);
});
test('the versioned script action matches standalone output without mutating the project',()=>{
  const {commands}=plan(),{product,cutoff}=request();
  const p=applyActions(createScenario({start:Date.parse(fixture.epoch),end:Date.parse(fixture.end)}),{version:1,commands}).project;
  const run=applyActions(p,{version:1,commands:[{action:'tracking',id:commands[0].id,product,cutoff}]});
  assert.equal(run.changed,false);assert.deepEqual(run.responses[0].final,estimateTracking(request()).final);
});
test('CSV reader enforces station IDs, units, chronology, valid UTC and uncertainty',()=>{
  const header='utc,station,kind,unit,value,sigma\n';
  const row='2025-01-01T10:00:00Z,point:W,rangeRate,m/s,-15,0.005';
  assert.equal(readTracking(header+row).measurements[0].bias,0);
  for(const bad of ['km/s','deg','s'])assert.throws(()=>readTracking(header+row.replace('m/s',bad)),/units/);
  assert.throws(()=>readTracking(header+row.replace('0.005','0')),/deviation/);
  assert.throws(()=>readTracking(header+row.replace('01-01','02-30')),/UTC/);
  assert.throws(()=>readTracking(header+row+'\n'+row.replace('2025','2024')),/Sort/);
  assert.throws(()=>readTracking(header+row.replace('point:','')),/station ID/);
  assert.throws(()=>estimateTracking(request({model:'unknown'})),/Kepler/);
  assert.throws(()=>estimateTracking(request({reject:1,soft:2})),/hard gate/);
});
