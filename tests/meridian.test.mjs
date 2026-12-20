import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {pntWorkspace} from '../public/pnt-settings.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {runPnt,caseSummary,receptionRows,receptionHeader,measurementRows,measurementHeader} from '../public/pnt-model.mjs';

function setup(id='zenith'){
  const p=pntExample(true),bank=p.workspace.pnt;
  bank.active=id;
  const c=bank.studies.find(s=>s.id===id);
  return {p,c,bank,run:()=>runPnt(p,bank,lib)};
}
const close=(a,b,t)=>assert.ok(Math.abs(a-b)<t,a+' vs '+b);
test('Meridian spacecraft pointing controls reception while geometry only remains reproducible',()=>{
  const {p,c,run}=setup();
  const base=caseSummary(run().result);
  p.records[0][16].attitude='solar';
  const solar=caseSummary(run().result);
  assert.equal(base.fixes,1441);assert.equal(solar.fixes,1304);assert.equal(solar.longest,450);
  assert.equal(solar.geometric,base.geometric);assert.ok(solar.tracked<base.tracked);
  c.pose.mode='lvlh';
  assert.deepEqual(caseSummary(run().result),base);
  c.hardware.enabled=false;
  const control=run().result;
  p.records[0][16].attitude='inertial';c.pose.mode='studio';
  assert.deepEqual(run().result.rows,control.rows);
  assert.equal(control.summary.fixes,1441);
});
test('Receiver offsets are in the antenna and body axes. Calibration removes the appropriate range and rate contributions.',()=>{
  const {c,run}=setup();
  c.durationS=600;c.gnss.noise=false;
  const a=c.hardware.antennas[0];
  a.pcoM=[.03,.04,0];a.pattern.rollDeg=90;
  a.codeBiasMm=[[0,30],[180,30]];
  c.calibration='none';const raw=run();
  c.calibration='mount';const mount=run();
  c.calibration='full';const corrected=run();
  for(let i=0;i<corrected.result.rows.length;i++){
    close(raw.result.rows[i].positionM,Math.hypot(.16,.05),2e-6);
    close(mount.result.rows[i].positionM,.05,2e-6);
    close(corrected.result.rows[i].positionM,0,2e-6);
    close(corrected.result.rows[i].velocityMps,0,1e-8);
    close(mount.result.rows[i].gnssNs,-.03/299792458*1e9,2e-6);
  }
  const first=raw.inspect(0).nav.observations[0],last=corrected.inspect(0).nav.observations[0];
  assert.equal(first.pseudorangeM,last.pseudorangeM);assert.equal(first.dopplerHz,last.dopplerHz);
});
test('Unobserved outages end acquisition. Random seeks and bulk exports retain the same multi-antenna hysteresis.',()=>{
  const {c,run}=setup('six');
  c.durationS=2000;c.hardware.acquireS=15;
  c.outageStartS=31;c.outageDurationS=4;
  const q=run(),rows=q.result.rows;
  assert.equal(rows[0].visible,0);assert.ok(rows[2].visible>=4);assert.equal(rows[4].visible,0);
  assert.ok(rows[6].visible>=4);
  const full=rows.map((_,i)=>q.inspect(i));
  for(const i of [160,0,64,63,64,7,199,146,45,1,130]){
    const e=q.inspect(i);
    assert.deepEqual(e,full[i]);assert.equal(e.nav.visible,rows[i].visible);
    const channels=receptionRows(e);
    assert.equal(channels.length,rows[i].geometric*6);
    assert.equal(channels.filter(row=>row[3]==='Yes').length,e.nav.visible);
    assert.equal(channels[0].length,receptionHeader.length);
    for(const row of measurementRows(e))assert.equal(row.length,measurementHeader.length);
  }
});
test('A panel shadow depends on physical location. Sensor quality gates withhold estimates and keep diagnostics.',()=>{
  const moving=setup('relocated'),fixed=setup('obstructed');
  const a=caseSummary(moving.run().result),b=caseSummary(fixed.run().result);
  assert.equal(a.geometric,b.geometric);assert.ok(a.tracked>b.tracked+1);assert.ok(a.position<b.position);
  const {c,run}=setup('nadir');c.gnss.maxPdop=8;
  const q=run();
  assert.ok(q.result.summary.fixes<767);
  assert.equal(q.result.summary.stats.pdop.count,q.result.summary.fixes);
  assert.ok(caseSummary(q.result).pdop<=8);
  const failed=q.result.rows.find(x=>x.reason==='PDOP exceeds the receiver limit');
  assert.ok(failed.pdop>8);assert.equal(failed.used,0);assert.equal(failed.positionM,null);
  c.gnss.maxPdop=0;c.gnss.minSignals=20;
  assert.equal(run().result.summary.fixes,0);
});
test('Private scenario keeps the mounts, public export omits them, and pre-hardware studies preserve geometry only',()=>{
  const {p,c,bank}=setup('dual');
  const saved=importScenario(exportScenario(p,{includePrivate:true}));
  assert.deepEqual(saved.workspace.pnt,pntWorkspace(p,bank));
  assert.equal(importScenario(exportScenario(p)).workspace?.pnt,undefined);
  delete c.hardware;delete c.pose;delete c.calibration;
  const old=pntWorkspace(p,bank).studies.find(s=>s.id==='dual');
  assert.equal(old.hardware.enabled,false);assert.equal(old.calibration,'full');
});
