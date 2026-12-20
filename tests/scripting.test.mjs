import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createVehicle, createScenario, loadScenario, loadReport, exportScenario, exportReport, importReport,
  createStateEvaluator, stateAt, analyzeOrbit, sampleScalar, scalarSamples, conditionIntervals,
  union, intersect, minDuration, coverageDefinition, coverageInputs, runStudy, runSweep,
  evaluateFigures, figureCsv, tradeSummary, tradeCSV,
} from '../analysis.mjs';
import { solveMaskIntervals, EVENT_STEP_MS } from '../public/orbit-analysis.mjs';

const start = Date.UTC(2026,2,20,12);
const end = start + 86400000;
const target = { id:'station', label:'Station', latitude:38, longitude:-77 };
const spec = { id:'3000000001', name:'Test', kind:'ideal', epoch:start, perigeeKm:420, raan:50, inclination:51.6, anomaly:70 };
const record = createVehicle(spec);
const query = { record, target, start, end };
const definition = coverageDefinition({
  id:'study', name:'Contact', assetIds:[record[0]], targetIds:[target.id], settings:{mask:10},
  figures:[{metric:'contactS'},{metric:'custom',expression:'2*contactS',name:'Downlink',unit:'MB',threshold:1}],
  sweep:{parameter:'mask',values:[0,10,30]},
});
const project = createScenario({ start, end, records:[spec], targets:[target], coverageDefinitions:[definition] });
const close = (a, b, tolerance=1e-7) => assert.ok(Math.abs(a-b) <= tolerance, a + ' vs ' + b);
const plain = ({ start, end }) => ({ start, end });

test('TEME and rotating ECEF state vectors preserve their units and Earth spin', () => {
  const cartesian = createVehicle('ideal',{ name:'Round trip', epoch:start, frame:'ECEF',
    positionKm:[6878,0,0], velocityKmS:[0,7.2,0] });
  const state = stateAt(cartesian,start,{latitude:0,longitude:0});
  close(state.ecef.position.x,6878);
  close(state.ecef.velocity.y,7.2);
  close(Math.hypot(...Object.values(state.teme.velocity)),7.2 + 6878 * 7.292115e-5);
  close(state.subpoint.heightKm,499.863);
  close(state.look.elevation,90);
  close(state.look.rangeKm,499.863);
  const at = createStateEvaluator(record,target);
  const t = start + 1234567;
  const measured = (at(t+1000).look.rangeKm - at(t-1000).look.rangeKm)/2;
  close(at(t).look.rangeRateKmS,measured,.0001);
  assert.equal(stateAt(record,start).look,null);
});

test('shared solar physics and default ten-second solver preserve the reference SGP4 contacts', () => {
  const omm = createVehicle('omm',{name:'Synthetic OMM',source:{
    EPOCH:new Date(start).toISOString(), MEAN_MOTION:15.5, ECCENTRICITY:.0001, INCLINATION:51.6,
    RA_OF_ASC_NODE:50, ARG_OF_PERICENTER:0, MEAN_ANOMALY:70,
  }});
  const result = analyzeOrbit(omm,target,start);
  assert.equal(result.access[0].start,1774040706656);
  // Independent TLEPropagator + DE440 + WGS84 EclipseDetector run in
  // validation/orekit-reference.py. Allow cumulative boundary quantization
  // and differences between the geometric solar ephemerides over the day.
  close(result.eclipseMs/1000,31930.0999795,.05);
  const options = { ...query,record:omm };
  assert.deepEqual(conditionIntervals(options,s=>s.look.elevation),result.access.map(plain));
  assert.deepEqual(conditionIntervals(options,s=>-s.solarClearanceDeg-s.solarRadiusDeg),
    result.lighting.filter(row=>row.light==='eclipse').map(plain));
  const peak = result.access[0];
  const state = stateAt(omm,peak.peakTime,target);
  assert.equal(state.light,peak.light);
  close(state.look.sunElevation,peak.sunElevation);
  close(state.look.elevation,peak.peakElevation);
  assert.equal(EVENT_STEP_MS,10000);
  const margin = t => 123 - Math.abs(t-12345);
  assert.deepEqual(solveMaskIntervals(0,60000,margin,10000),solveMaskIntervals(0,60000,margin));
  assert.throws(()=>solveMaskIntervals(0,60000,margin,0),/step/);
});

test('sample and condition callbacks support fractional seconds and precise boundaries', () => {
  const options = { ...query, end:start + 5000, stepSeconds:.5 };
  const fn = s => s.time - start;
  const values = sampleScalar(options,fn);
  assert.deepEqual(values,Array.from(scalarSamples(options,fn)));
  assert.equal(values.length,10);
  assert.deepEqual(values.at(-1),{time:start+4500,value:4500});
  const expected = [{start:start+1111,end:start+2112}];
  assert.deepEqual(conditionIntervals(options,s=>fn(s)>=1111 && fn(s)<=2111),expected);
  // A very narrow positive margin occurs entirely between regular samples.
  assert.deepEqual(conditionIntervals(options,s=>.25-(fn(s)-1111)**2),[{start:start+1111,end:start+1112}]);
  assert.deepEqual(conditionIntervals({...options,stepSeconds:.001,end:start+30000},()=>1),
    [{start,end:start+30000}]);
  assert.throws(()=>conditionIntervals(options, 's => true'),/callback/);
  assert.throws(()=>conditionIntervals(options,()=>NaN),/finite scalar/);
  assert.throws(()=>sampleScalar({...options,stepSeconds:0},fn),/step/);
  assert.throws(()=>sampleScalar({...options,signal:AbortSignal.abort()},fn),{name:'AbortError'});
});

test('an ephemeris clips custom analysis to available post-insertion times and handles a polar state', () => {
  const record = createVehicle('ephemeris',{name:'Polar test',insertion:start+5000,
    source:[[start,0,0,7000,7,0,0],[start+10000,70,0,7000,7,0,0]]});
  const options = { record, start, end, stepSeconds:1 };
  assert.equal(stateAt(record,start),null);
  assert.equal(stateAt(record,start+10001),null);
  assert.equal(sampleScalar(options,s=>s.teme.position.z).length,5);
  assert.deepEqual(conditionIntervals(options,()=>true),[{ start:start+5000,end:start+10000 }]);
  const polar = createVehicle('ephemeris',{name:'Polar',source:record[16].samples});
  const state = stateAt(polar,start);
  close(state.subpoint.latitude,90);
  close(state.subpoint.heightKm,7000-6356.752314245);
});

test('interval algebra is half-open and normalizes each input before AND and minimum duration', () => {
  const a = [{start:5,end:20},{start:0,end:10}], b = [{start:12,end:25},{start:30,end:32}];
  const saved = structuredClone(a);
  assert.deepEqual(union(a,b),[{start:0,end:25},{start:30,end:32}]);
  assert.deepEqual(intersect(a,b),[{start:12,end:20}]);
  assert.deepEqual(intersect(a,[{start:20,end:23}]),[]);
  assert.deepEqual(minDuration(union(a,b),25),[{start:0,end:25}]);
  assert.deepEqual(a,saved);
  assert.throws(()=>union([{start:1,end:1}]),/duration/);
});

test('named definitions run offline, figures are tied to frozen report rows and inputs are exportable', () => {
  const inputs = coverageInputs(project,'study');
  assert.equal(inputs.records.length,1);
  assert.equal(inputs.targets[0].id,target.id);
  const { report,result,figures } = runStudy(project);
  assert.equal(report.definition.id,definition.id);
  assert.ok(Object.isFrozen(report.inputs.records[0]));
  assert.equal(figures[0].value,result.targets[0].contactMs/1000);
  assert.equal(figures[1].value,2*figures[0].value);
  assert.equal(figures[1].satisfiedPct,100);
  assert.equal(figures[1].bySite.get(report.result.targets[0]),figures[1].value);
  assert.equal(evaluateFigures(result,definition.figures)[1].value,figures[1].value);
  assert.match(figureCsv(result,definition.figures),/Downlink \(MB\)/);
  assert.throws(()=>exportReport(report),/private/);
  assert.throws(()=>runStudy(project,'missing'),/Unknown/);
  const dir = mkdtempSync(join(tmpdir(),'orbital-script-'));
  const paths = [];
  function file(name, json) {
    const path = join(dir,name);
    writeFileSync(path,json,{flag:'wx'});
    paths.push(path);
    return path;
  }
  try {
    const json = exportReport(report,{includePrivate:true});
    const reopened = loadReport(file('report.json',json));
    assert.deepEqual(reopened.result,importReport(json).result);
    const copy = loadScenario(file('scenario.json',exportScenario(project,{includePrivate:true})));
    assert.deepEqual(runStudy(copy,'study').result,result);
    const shared = loadScenario(file('public.json',exportScenario(project)));
    assert.equal(shared.targets.length,0);
  } finally {
    for (const path of paths) unlinkSync(path);
    rmdirSync(dir);
  }
});

test('sweeps use isolated cases from the same scenario, including numerical propagator trades', () => {
  const saved = structuredClone(project);
  const runs = [...runSweep(project,'study')];
  assert.deepEqual(runs.map(r=>r.value),[0,10,30]);
  assert.ok(runs[0].figures[0].value>runs[1].figures[0].value && runs[1].figures[0].value>runs[2].figures[0].value);
  assert.match(tradeCSV(definition,runs.map(run=>tradeSummary(run,run.result))),/Minimum elevation/);
  const sweep = {parameter:'propagator',values:['two-body','j2','j3']};
  const changed = [...runSweep(project,{ ...definition,window:{start,end:start+600000},sweep })];
  assert.deepEqual(changed.map(c=>c.inputs.records[0][16].propagator),sweep.values);
  assert.deepEqual(project,saved);
});
