import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import {computeCoverage} from '../public/coverage.mjs';
import {createReport, exportReport, importReport} from '../public/reports.mjs';
import {createScenario, exportScenario, importScenario, validateScenario} from '../public/scenarios.mjs';
import {createVehicle} from '../public/vehicles.mjs';

const start = Date.UTC(2026,11,16), end = start+60000;
const full = {includePrivate:true};
const oldModel = {
  timeScale:'UTC', units:'ms since Unix epoch', frame:'TEME', earthFixed:'GMST rotation, WGS84',
  propagator:'SGP4 · satellite.js 6.0.1', analysis:'Orbital Field · geometric access and solar disc overlap v1',
  sampleSeconds:10
};
const model = 'Astronomy Engine geometric Sun · TEME of date · WGS84 limb · 695700 km solar radius';
const craft = propagator => createVehicle({
  name:propagator, kind:'ideal', epoch:start, perigeeKm:550, inclination:51.6, propagator
}, satellite);
const j2 = craft('j2'), kepler = craft('two-body');
const inputs = {start,end,targets:[{label:'Cape May',latitude:38.94,longitude:-74.91}],records:[j2,kepler]};

test('Earth rotation labels follow advanced trajectories, including old GMST headers and edited fleets',()=>{
  const advanced=createVehicle({kind:'ideal',name:'Imaging',epoch:start,perigeeKm:475,inclination:97.55,
    propagator:'advanced',forces:{iau:true,eop:[[start,.2,.1,.2,'PRD'],[start+86400000,.19,.1,.2,'PRD']]}},satellite);
  const p=createScenario({...inputs,records:[advanced]});
  const label=p.provenance.earthFixed;
  assert.match(label,/IAU 2006\/2000A · daily pinned Earth orientation/);
  assert.equal(computeCoverage({...inputs,records:[advanced]},satellite).provenance.earthFixed,label);
  const old=JSON.parse(exportScenario(p,full));
  old.project.provenance.earthFixed=oldModel.earthFixed;
  assert.equal(importScenario(JSON.stringify(old)).provenance.earthFixed,label);
  old.project.provenance.earthFixed='unsupported';
  assert.throws(()=>importScenario(JSON.stringify(old)),/provenance/);
  p.records.push(j2);
  const mixed=importScenario(exportScenario(p,full));
  assert.match(mixed.provenance.earthFixed,/pinned Earth orientation.*nominal GMST/);
  mixed.records.shift();
  assert.equal(importScenario(exportScenario(mixed,full)).provenance.earthFixed,oldModel.earthFixed);
});

test('project orbit metadata follows edits and exports, including mixed propagation', () => {
  const p = createScenario({start,end,records:[j2]});
  assert.equal(p.provenance.propagator,'J2 · Numerical v1');
  p.records.push(kepler);
  const q = validateScenario(p);
  assert.equal(q.provenance.solarModel,model);
  assert.deepEqual(q.provenance.sources,[
    {id:j2[0],provider:'J2 · Numerical v1'}, {id:kepler[0],provider:'Two-body · Kepler'}
  ]);
  assert.deepEqual(importScenario(exportScenario(q,full)).provenance,q.provenance);
  q.records[0] = createVehicle({kind:'ephemeris',name:'Private trajectory',
    source:JSON.stringify([[start,7000,0,0,0,7,0],[start+1000,7000,7,0,0,7,0]])},satellite);
  const redacted = exportScenario(q);
  assert.ok(!redacted.includes(q.records[0][0]));
  assert.equal(importScenario(redacted).provenance.propagator,'Two-body · Kepler');
  for(const corrupt of [
    m=>m.solarModel='unknown', m=>m.propagator=oldModel.propagator, m=>m.sources[0].provider='unknown'
  ]) {
    const changed = JSON.parse(redacted);
    corrupt(changed.project.provenance);
    assert.throws(()=>importScenario(JSON.stringify(changed)),/version|provenance/);
  }
});

test('opening legacy projects updates live definitions while leaving frozen inputs and results unchanged', () => {
  const frozen = {
    id:'snapshot-test',source:'lighting',created:start,epoch:start,definition:{id:'lighting'},
    provenance:{...oldModel,propagator:'J2 · Numerical v1'},
    raw:{id:'lighting',kind:'report',times:[start],series:[{values:[1]}],passes:[]}
  };
  const project = createScenario({start,end,records:[j2],workspace:{desk:{frozen:[frozen]}}});
  const data = JSON.parse(exportScenario(project,full));
  data.project.provenance = oldModel;
  const loaded = importScenario(JSON.stringify(data));
  const saved = JSON.parse(exportScenario(loaded,full)).project;
  assert.equal(saved.provenance.solarModel,model);
  assert.equal(saved.provenance.propagator,'J2 · Numerical v1');
  assert.deepEqual(saved.workspace.desk.frozen,[frozen]);
});

test('the previous v2 name still verifies source identities and preserves frozen reports',()=>{
  const previous='Orbital Field · geometric access and solar disc overlap v2';
  const scenario=JSON.parse(exportScenario(createScenario(inputs),full));
  assert.match(scenario.project.provenance.analysis,/^Nebula Space Systems · /);
  scenario.project.provenance.analysis=previous;
  const imported=importScenario(JSON.stringify(scenario));
  assert.match(imported.provenance.analysis,/^Nebula Space Systems · /);
  scenario.project.provenance.sources[0].provider='other';
  assert.throws(()=>importScenario(JSON.stringify(scenario)),/provenance/);

  const report=createReport('Archive',inputs,computeCoverage(inputs,satellite));
  const data=JSON.parse(exportReport(report,full));
  assert.match(data.report.result.provenance.coverage,/^Nebula Space Systems · /);
  data.report.provenance.analysis=previous;
  data.report.result.provenance.analysis=previous;
  assert.throws(()=>importReport(JSON.stringify(data)),/version/);
  data.report.result.provenance.coverage='Orbital Field · coverage v1';
  const archived=importReport(JSON.stringify(data));
  assert.deepEqual(archived.result.provenance,data.report.result.provenance);
  assert.deepEqual(archived.provenance,data.report.provenance);
});

test('fresh coverage reports record the model and all propagators in their inputs', () => {
  const report = createReport('Fresh',inputs,computeCoverage(inputs,satellite));
  const copy = importReport(exportReport(report,full));
  assert.equal(copy.provenance.solarModel,model);
  assert.equal(copy.result.provenance.solarModel,model);
  assert.equal(copy.provenance.propagator,'J2 · Numerical v1 / Two-body · Kepler');
  assert.deepEqual(copy.provenance.sources.map(s=>s.provider),[j2[16].provider,kepler[16].provider]);
  const data = JSON.parse(exportReport(report,full));
  data.report.result.provenance.solarModel = 'unknown';
  assert.throws(()=>importReport(JSON.stringify(data)),/version/);
});

test('legacy coverage payloads retain their historical model and reject mixed-version metadata', () => {
  const report = createReport('Archive',inputs,computeCoverage(inputs,satellite));
  const data = JSON.parse(exportReport(report,full));
  const {solarModel,analysis,propagator,...legacy} = data.report.provenance;
  data.report.provenance = legacy;
  const details = data.report.result.provenance;
  delete details.solarModel;
  Object.assign(details,oldModel);
  const copy = importReport(JSON.stringify(data));
  const saved = JSON.parse(exportReport(copy,full)).report;
  assert.deepEqual(saved.provenance,legacy);
  assert.deepEqual(saved.result,data.report.result);
  data.report.provenance.solarModel = model;
  assert.throws(()=>importReport(JSON.stringify(data)),/provenance/);
  delete data.report.provenance.solarModel;
  details.frame = 'unknown';
  assert.throws(()=>importReport(JSON.stringify(data)),/version/);
});
