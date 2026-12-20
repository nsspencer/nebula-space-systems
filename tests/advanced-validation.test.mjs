import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import { cases, compare, reference, vehicle } from '../validation/advanced-studio.mjs';
import { parseEnvironment } from '../public/force-editor.mjs';
import { normalizeForces } from '../public/forces.mjs';
import { createScenario, exportScenario, importScenario } from '../public/scenarios.mjs';
import { createReport, exportReport, importReport } from '../public/reports.mjs';
import { computeCoverage } from '../public/coverage.mjs';
import { createVehicle } from '../public/vehicles.mjs';
import { satelliteRecord, stateAt } from '../public/astro.mjs';
import { convertOrbitDefinition } from '../public/orbit-inputs.mjs';

test('Orekit 13.1.9 · independent numerical propagator at all quarter-hour epochs', () => {
  assert.equal(reference.meta.orekit,'orekit-13.1.9.jar');
  assert.deepEqual(Object.keys(reference.runs),cases.runs.map(c=>c.id));
  assert.equal(cases.runs.length,19);
  for (const run of cases.runs) {
    const {summary:s,samples} = compare(run);
    assert.ok(samples[0].positionM < 1e-6 && samples[0].velocityMmS < 1e-6, run.id);
    assert.equal(s.count,run.hours*4+1);
    const positionLimit = run.id==='control'||run.id.startsWith('field-') ? .002 : .025;
    assert.ok(s.maxM < positionLimit, run.id+' position '+s.maxM+' m');
    assert.ok(s.maxMmS < .03, run.id+' velocity '+s.maxMmS+' mm/s');
    if (run.forces.includes('eop')) {
      assert.ok(s.maxFrameM < .12 && s.maxFrameMmS < .04, run.id+' frame '+s.maxFrameM+' m');
      assert.ok(s.maxFixedM < .13,run.id+' ECEF '+s.maxFixedM+' m');
    }
  }
});

test('advanced ECEF editor uses the force frame for both velocity and position', () => {
  const epoch=Date.parse(cases.epoch),forces={eop:reference.environment.eop};
  for (const id of ['all-leo','all-geo']) {
    const ref=reference.runs[id][0];
    const fixed={sourceType:'cartesian',frame:'ECEF',positionKm:ref.slice(7,10).map(x=>x/1000),
      velocityKmS:ref.slice(10,13).map(x=>x/1000)};
    const record=createVehicle({name:'Check',kind:'ideal',propagator:'advanced',epoch,definition:fixed,forces},satellite);
    const pv=stateAt(satelliteRecord(record,satellite),epoch,satellite);
    const difference=(v,w)=>Math.hypot(...v.map((x,i)=>x-w[i]));
    assert.ok(difference(Object.values(pv.position).map(x=>x*1000),ref.slice(1,4))<.12);
    assert.ok(difference(Object.values(pv.velocity).map(x=>x*1000),ref.slice(4,7))<.00003);
    const inertial=convertOrbitDefinition(fixed,epoch,satellite,{sourceType:'cartesian',frame:'TEME',forces});
    const back=convertOrbitDefinition(inertial,epoch,satellite,{sourceType:'cartesian',frame:'ECEF',forces});
    assert.ok(difference(back.positionKm,fixed.positionKm)<1e-7);
    assert.ok(difference(back.velocityKmS,fixed.velocityKmS)<1e-10);
  }
});

test('EOP import uses IAU 1980 arcseconds, accepts original tables and rejects mixed rows', () => {
  const [row,next] = reference.environment.eop;
  const csv = 'DATE,X,Y,UT1-UTC,DPSI,DEPS,DX,DY,DATA_TYPE\n'+[row,next].map(
    ([ms,u,x,y,flag,p,e])=>[new Date(ms).toISOString().slice(0,10),x,y,u,p,e,0,0,flag].join(',')).join('\n');
  assert.deepEqual(parseEnvironment(csv,'eop',row[0]),[row,next]);
  assert.throws(()=>normalizeForces({eop:[row,next.slice(0,5)]}));
  assert.throws(()=>normalizeForces({eop:[[...row.slice(0,5),NaN,0]]}));
  assert.ok(!normalizeForces({drag:true}).extrapolateDrag);
});

test('editable v1 spacecraft upgrade on open while frozen v1 reports retain provenance', () => {
  const start = Date.parse(cases.epoch), end = start+60000;
  const craft = vehicle(cases.runs.find(run=>run.id==='drag'));
  const inputs = {start,end,records:[craft],targets:[{label:'Example',latitude:30,longitude:50}]};
  const old = 'Advanced · Numerical v1', current = 'Advanced · Numerical v2';
  function emulateV1({records,provenance}) {
    records[0][16].provider = old;
    delete records[0][16].forces.extrapolateDrag;
    provenance.propagator = old;
    provenance.sources[0].provider = old;
  }
  const file = JSON.parse(exportScenario(createScenario(inputs),{includePrivate:true}));
  emulateV1(file.project);
  assert.equal(importScenario(JSON.stringify(file)).records[0][16].provider,current);
  file.project.provenance.sources[0].provider = 'incorrect';
  assert.throws(()=>importScenario(JSON.stringify(file)),/provenance/);
  const frozen = JSON.parse(exportReport(createReport('Historic',inputs,computeCoverage(inputs,satellite)),{includePrivate:true}));
  emulateV1({records:frozen.report.inputs.records, provenance:frozen.report.provenance});
  const report = importReport(JSON.stringify(frozen));
  assert.equal(report.provenance.propagator,old);
  assert.equal(report.inputs.records[0][16].provider,old);
  assert.deepEqual(report.result,frozen.report.result);
});
