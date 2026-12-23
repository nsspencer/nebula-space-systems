import { compareCoverage, coverageSummary, coverageProvenance, unionIntervals, validateCoverage,
  coverageAvailability, intersect, summarizeContacts } from './coverage.mjs';
import { newId, isAdvancedV1, LEGACY_SCENARIO_PROVENANCE, SCENARIO_PROVENANCE, snapshot, summarizeProviders, transact, validateSatelliteRecord } from './scenarios.mjs';

import { coverageCellGrid, coverageDefinition } from './definitions.mjs';
import { PREVIOUS_ANALYSIS } from './scenario-contract.mjs';
import { evaluateFigures } from './figures.mjs';
import { deliveryReport, observationWindows } from './delivery-coverage.mjs';
import { scheduleTransfers } from './delivery.mjs';

const FORMAT = 'orbital-field-coverage';
const VERSION = 1;
const collection = { name: 'orbital-field-reports', store: 'reports', keyPath: 'report.id' };
const validated = new WeakSet();
const lightStates = ['sunlight', 'penumbra', 'eclipse'];
const percent = value => Number.isFinite(value) && value >= -1e-8 && value <= 100 + 1e-8;
const close = (a, b) => Number.isFinite(a) && Math.abs(a - b) < 1e-6;

function check(condition, message = 'Inconsistent coverage report data.') {
  if (!condition) throw new Error(message);
}

function same(a, b) {
  if (a === b) return true;
  return !!a && !!b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)
    && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => Object.hasOwn(b, k) && same(a[k], b[k]));
}

// JS engines can round trig functions a few ulps apart. Allow that only for
// derived floating fields. Every time, count, input, flag and label remains
// exact, independently of the magnitude of UTC milliseconds.
export function checkReproduction(expected, actual) {
  let rounded=false, mismatch='';
  const derived=new Set(['coveragePct','meanCoveragePct','areaKm2','meanRevisitMs','deltaPct','spatialMeanCoveragePct','spatialDeltaPct']);
  function compare(a,b,key,path) {
    if(a===b)return true;
    if(derived.has(key)&&Number.isFinite(a)&&Number.isFinite(b)&&
      Math.abs(a-b)<=1e-9+1e-12*Math.max(Math.abs(a),Math.abs(b))) {
      rounded=true;
      return true;
    }
    // Older multi-vote reports only recorded voted geometry. Compare every
    // recorded field without claiming the old run measured the added flag.
    const newGeometry=a?.stages&&b?.stages&&a.anyGeometric===undefined&&typeof b.anyGeometric==='boolean';
    const newLosses=a?.stages&&b?.stages&&a.stageLosses===undefined&&Array.isArray(b.stageLosses);
    if(newGeometry||newLosses)rounded=true;
    if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)||
        Object.keys(a).length+(newGeometry?1:0)+(newLosses?1:0)!==Object.keys(b).length) {
      mismatch=path;
      return false;
    }
    for(const k of Object.keys(a)){
      if(!Object.hasOwn(b,k)){mismatch=path+'.'+k;return false;}
      if(!compare(a[k],b[k],k,path+'.'+k))return false;
    }
    return true;
  }
  const matches=compare(expected,actual,'','result');
  return {matches,exact:matches&&!rounded,mismatch};
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Array.isArray(value)?value:Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function provenance(inputs, legacy, historicalHeader, analysis) {
  const { timeScale, units, frame, propagator, solarModel } = SCENARIO_PROVENANCE;
  const earthFixed=legacy||historicalHeader?SCENARIO_PROVENANCE.earthFixed:coverageProvenance(inputs,inputs.records).earthFixed;
  const sources = inputs.records.map(record => ({
    id: record[0], epoch: record[2], kind: record[16]?.kind ?? (typeof record[3] === 'string' ? 'tle' : 'omm'),
    provider: record[16]?.provider ?? propagator,
    insertion: record[16]?.insertion ?? null, illustrativeDepartureExcluded: !!record[16]?.illustrative,
  }));
  const stationLimits=inputs.inheritStationConstraints&&inputs.targets.map(({label,stationLimits})=>({label,...stationLimits}));
  return { timeScale, units, frame, earthFixed, sources,
    ...(stationLimits&&{stationLimits}),
    ...(!legacy && {analysis, solarModel, propagator:summarizeProviders(sources)}) };
}

// Checks are independent of propagation. They catch incomplete files,
// stale result/definition pairings and inconsistent derived metrics without
// running an entire regional study on the browser's main thread.
function intervals(rows, start, end, contiguous = false) {
  check(Array.isArray(rows));
  let previous = start, total = 0, gap = 0;
  for (const row of rows) {
    check(Number.isFinite(row?.start) && Number.isFinite(row.end) && row.start >= previous &&
      row.start < row.end && row.end <= end && (!contiguous || row.start === previous), 'Invalid report intervals.');
    gap = Math.max(gap, row.start - previous);
    total += row.end - row.start;
    previous = row.end;
  }
  if (contiguous) check(previous === end, 'Incomplete lighting timeline.');
  return { total, longestGap: Math.max(gap, end - previous) };
}

function validateLight(row, record, start, end) {
  check(row?.id === record[0] && row.name === record[1] && row.epoch === record[2], 'Satellite and lighting records differ.');
  const totals = { sunlight: 0, penumbra: 0, eclipse: 0 };
  let longest = 0;
  if (row.start == null) {
    check(row.end == null && row.missingMs === end - start && row.lighting.length === 0);
  } else {
    check(row.start >= start && row.end <= end && row.end > row.start && row.missingMs === end - start - (row.end - row.start));
    intervals(row.lighting, row.start, row.end, true);
    for (const item of row.lighting) {
      check(lightStates.includes(item.light), 'Invalid lighting state.');
      const length = item.end - item.start;
      totals[item.light] += length;
      if (item.light === 'eclipse') longest = Math.max(longest, length);
    }
  }
  check(lightStates.every(state => totals[state] === row[state + 'Ms']) && row.longestEclipseMs === longest,
    'Inconsistent eclipse or illumination durations.');
}

function validateSite(site, start, end, sources, settings) {
  const {requiredCount,sensor}=settings;
  check(typeof site?.label === 'string' && Number.isFinite(site.latitude) && Math.abs(site.latitude) <= 90 &&
    Number.isFinite(site.longitude) && Math.abs(site.longitude) <= 180 && Number.isFinite(site.heightKm));
  // Packet-backed cells decode a fresh, private copy on each read.
  const {intervals:windows,contributors:legs}=site;
  const { total, longestGap } = intervals(windows, start, end);
  check(site.contactMs === total && site.longestGapMs === longestGap && site.firstAccess === (windows[0]?.start ?? null)
    && close(site.coveragePct, 100 * total / (end - start)), 'Inconsistent contact or blackout duration.');
  check(Number.isInteger(site.maxSimultaneous) && site.maxSimultaneous >= 0 && site.maxSimultaneous <= (sensor?.capacity??sources.size));
  let remaining = end - start;
  for (const stage of ['geometric', 'attitude', 'daylight', 'lighting']) {
    const next = site.stages?.[stage];
    check(Number.isFinite(next) && next >= 0 && next <= remaining, 'Invalid constraint breakdown.');
    remaining = next;
  }
  check(remaining === total);
  if(site.anyGeometric!==undefined)check(typeof site.anyGeometric==='boolean'&&
    (site.anyGeometric||!site.stages.geometric),'Invalid pre-vote geometry.');
  const gaps = windows.slice(1).map((item, i) => item.start - windows[i].end);
  check(same(gaps, site.revisitsMs) && (gaps.length ? close(site.meanRevisitMs, gaps.reduce((a,b) => a+b, 0) / gaps.length)
    : site.meanRevisitMs === null), 'Inconsistent revisit times.');
  check(Array.isArray(legs));
  const changes = [], contributors = new Set();
  for (const contributor of legs) {
    const source = sources.get(contributor.id);
    check(source?.start != null && !contributors.has(contributor.id), 'Unknown or duplicate contributing spacecraft.');
    contributors.add(contributor.id);
    intervals(contributor.intervals, source.start, source.end);
    for (const item of contributor.intervals) changes.push([item.start, 1], [item.end, -1]);
  }
  if(site.stageLosses!==undefined){
    check(!sensor&&Array.isArray(site.stageLosses)&&site.stageLosses.length>0,'Invalid contributor loss history.');
    const prior=new Set(),duration=new Map(legs.map(r=>[r.id,r.intervals.reduce((t,w)=>t+w.end-w.start,0)]));
    for(const row of site.stageLosses){
      check(Array.isArray(row)&&row.length===4,'Malformed contributor loss record.');
      const [id,geometry,pointing,light]=row,source=sources.get(id),qualified=duration.get(id)??0;
      check(source?.start!=null&&!prior.has(id)&&[geometry,pointing,light].every(Number.isFinite)&&
        geometry<=source.end-source.start&&geometry>qualified&&geometry>=pointing&&pointing>=light&&light>=qualified,
        'Inconsistent contributor loss durations.');
      prior.add(id);
    }
  }
  if(settings.assets||site.assetContacts){
    const members=sensor?.members??[{id:settings.sensorId,sensorId:settings.sensorId,recordId:sensor?.device?.parent?.slice(4)}];
    const sparse=!!settings.assets&&site.areaKm2>0&&(settings.grid?.streamed||members.length>48);
    check(sensor&&Array.isArray(site.assetContacts)&&(sparse?site.assetContacts.length<=members.length:site.assetContacts.length===members.length),'Missing sensor contacts.');
    let last=-1;
    for(const [i,r] of site.assetContacts.entries()){
      const index=sparse?members.findIndex(m=>m.id===r.assetId):i;
      check(index>last,'Invalid or duplicate member contacts.');
      last=index;
      const m=members[index],source=sources.get(m.recordId);
      check(r.assetId===m.id&&r.sensorId===m.sensorId&&r.id===m.recordId&&r.key===m.key,'Unexpected sensor or parent spacecraft.');
      let previous=source.start==null?[]:[source];
      for(const key of ['geometric','available','attitude','daylight','intervals']){
        intervals(r[key],start,end);
        check(same(intersect(previous,r[key]),r[key]),'A sensor contact is outside its preceding constraint.');
        previous=r[key];
      }
      if(r.pointing){
        intervals(r.pointing,start,end);
        const rejected=r.pointing.map(({start,end})=>({start,end}));
        check(r.pointing.every(w=>['slew','settle','sun','earth','missing'].includes(w.phase))&&
          same(intersect(r.geometric,rejected),rejected)&&!intersect(r.available,rejected).length,
          'The pointing rejection history conflicts with a sensor window.');
      }
      if(r.sensorAvailable){
        intervals(r.sensorAvailable,start,end);
        check(same(intersect(r.geometric,r.sensorAvailable),r.sensorAvailable)&&same(intersect(r.sensorAvailable,r.available),r.available),
          'Sensor availability disagrees with the combined service windows.');
      }
    }
    const expected=summarizeContacts({areaKm2:site.areaKm2},site.assetContacts,start,end,settings);
    check(['stages','intervals','maxSimultaneous','contributors'].every(k=>same(expected[k],site[k])),
      'Contact windows differ from the individual asset intervals.');
    return;
  }
  let active = 0, simultaneous = 0;
  for (const [, delta] of changes.sort((a,b) => a[0] - b[0] || a[1] - b[1])) simultaneous = Math.max(simultaneous, active += delta);
  check(simultaneous === site.maxSimultaneous && same(unionIntervals(legs.flatMap(row => row.intervals),requiredCount), windows),
    'Contact windows differ from the individual spacecraft intervals.');
}

function validateResult(inputs, result, legacy, historicalHeader) {
  const { start, end, records, targets, ...settings } = inputs;
  const expectedProvenance = { ...coverageProvenance(settings,records) };
  // Older exports used nominal GMST in both places, then identified EOP
  // only on the result. Preserve either archived form on import. New solves
  // must agree with the orientation model pinned on the input records.
  if(historicalHeader&&result?.provenance?.earthFixed===SCENARIO_PROVENANCE.earthFixed)
    expectedProvenance.earthFixed=SCENARIO_PROVENANCE.earthFixed;
  // Frozen reports keep their original labels. Check the v2 pair together
  // so neither an unrelated model nor mixed labels can pass validation.
  if (result?.provenance?.analysis === PREVIOUS_ANALYSIS) {
    expectedProvenance.analysis = PREVIOUS_ANALYSIS;
    expectedProvenance.coverage = 'Orbital Field · coverage v1';
  }
  if (legacy) {
    // Imported results are historical data. Authenticate the entire old
    // schema, including its grid settings, without relabeling its samples.
    delete expectedProvenance.solarModel;
    Object.assign(expectedProvenance, LEGACY_SCENARIO_PROVENANCE);
    if (result.provenance.coverage === 'Orbital Field · coverage v1')
      expectedProvenance.coverage = result.provenance.coverage;
  }
  check(result?.start === start && result.end === end && same(result.provenance, expectedProvenance)
    && same(result.settings, settings), 'Coverage window, settings or calculation version differs from the definition.');
  check(Array.isArray(result.satellites) && result.satellites.length === records.length);
  records.forEach((record, i) => validateLight(result.satellites[i], record, start, end));
  const sources = new Map(result.satellites.map(row => [row.id, row]));
  check(sources.size === records.length, 'Duplicate spacecraft ID.');
  const availability = coverageAvailability(result.satellites,settings);
  check(result.missingMs === end - start - intervals(availability, start, end).total, 'Invalid missing-data interval.');
  check(Array.isArray(result.targets) && result.targets.length === targets.length);
  result.targets.forEach((site, i) => {
    check(['label', 'latitude', 'longitude', 'heightKm'].every(k => site[k] === targets[i][k]), 'Report target does not match its definition.');
    check(same(site.stationLimits,targets[i].stationLimits),'Station limits differ from the frozen coverage inputs.');
    check(same(site.geometry,targets[i].geometry)&&same(site.environment,targets[i].environment),'Geographic inputs differ from the frozen study.');
    check(site.areaKm2 === 0);
    validateSite(site, start, end, sources, settings);
  });
  const grid = inputs.grid ? coverageCellGrid(inputs.grid) : [];
  check(Array.isArray(result.cells) && grid.length === result.cells.length, 'Missing regional grid or grid definition.');
  let area = 0;
  for (const [index, cell] of result.cells.entries()) {
    check(Object.entries(grid.at(index)).every(([key, expected]) => typeof expected === 'number' ? close(cell[key], expected)
      : cell[key] === expected), 'Grid geometry differs from the study definition.');
    area += cell.areaKm2;
    validateSite(cell, start, end, sources,settings);
  }
  if(settings.delivery){
    const sites=[...result.targets,...result.cells];
    const {contacts,observations,stats}=result.delivery??{};
    check(Array.isArray(contacts)&&contacts.every(c=>sources.has(c.satId)&&settings.delivery.stations.includes(c.station)&&
      Number.isSafeInteger(c.start)&&Number.isSafeInteger(c.end)&&c.start>=start&&c.end<=end&&c.end>c.start&&
      (settings.delivery.links?.some(l=>l.satId===c.satId&&l.station===c.station)?
        Number.isFinite(c.rateMbps)&&c.rateMbps>=0&&Number.isFinite(c.delayS)&&c.delayS>=0:c.rateMbps==null&&c.delayS==null)),
      'Invalid receiving station contact.');
    const requests=observationWindows(sites,settings.delivery.exposureS);
    const ledger=scheduleTransfers({start,end,delivery:settings.delivery,requests,contacts});
    check(same(ledger,observations),'Image ledger differs from the observation and transfer windows.');
    const summary=deliveryReport(sites,ledger);
    check(same(summary.stats,stats)&&sites.every((site,i)=>same(summary.locations[i],site.delivery)),
      'Delivery metrics differ from the image ledger.');
  }else check(!result.delivery&&result.targets.every(site=>!site.delivery)&&result.cells.every(site=>!site.delivery),'Unexpected image ledger.');
  check(percent(result.meanCoveragePct) && close(result.areaKm2, area), 'Invalid coverage totals.');
  check(Array.isArray(result.warnings) && result.warnings.every(w => typeof w === 'string'));
  const expected = coverageSummary(grid.length ? result.cells : result.targets, start, end);
  check(close(result.meanCoveragePct, expected.meanCoveragePct) && Array.isArray(result.series)
    && result.series.length === expected.series.length && expected.series.every((point, i) =>
      point.time === result.series[i]?.time && close(point.coveragePct, result.series[i].coveragePct)),
    'Coverage curve does not agree with contact intervals.');
  const sense = result.sensitivity;
  if (inputs.sensitivity && grid.length > 1) {
    check(Number.isInteger(sense?.stepSeconds) && sense.stepSeconds >= 1 && sense.stepSeconds <= 600 &&
      percent(sense.meanCoveragePct) && close(sense.deltaPct, sense.meanCoveragePct - result.meanCoveragePct));
    check(sense.spacing === null ? sense.spatialMeanCoveragePct === null && sense.spatialDeltaPct === null :
      Number.isFinite(sense.spacing) && percent(sense.spatialMeanCoveragePct)
        && close(sense.spatialDeltaPct, sense.spatialMeanCoveragePct - result.meanCoveragePct));
  } else check(sense === null);
}

function prepare(value,takeOwnership=false) {
  check(typeof value?.name === 'string' && value.name.trim() && value.name.length <= 120, 'Give this report a name (up to 120 characters).');
  check(typeof value.id === 'string' && /^[a-f0-9]{32}$/.test(value.id) && Number.isSafeInteger(value.createdAt)
    && Number.isFinite(new Date(value.createdAt).getTime()), 'Invalid report ID or timestamp.');
  const { records, ...normalized } = validateCoverage(value.inputs);
  const inputs = { ...snapshot(normalized), records: records.map(validateSatelliteRecord) };
  if (value.provenance) records.forEach((row,i) => {
    if (row[16]?.propagator==='advanced') {
      for (const key of ['inertialAxes','solidTides','relativity','antennaPowerW']) {
        if (!Object.hasOwn(row[16].forces ?? {},key)) delete inputs.records[i][16].forces[key];
      }
    }
    if (isAdvancedV1(row[16])) {
      const spec = inputs.records[i][16];
      spec.provider = row[16].provider;
      delete spec.forces.extrapolateDrag;
    }
  });
  const { start, end } = inputs;
  // Studio transfers its private worker result, so we can freeze the
  // received cells in place. Scripted callers and imports still get a
  // complete independent snapshot. Both paths validate every center.
  const result = takeOwnership ? {...snapshot({...value.result,cells:[]}),cells:value.result.cells} : snapshot(value.result);
  const legacy = result?.provenance?.analysis === LEGACY_SCENARIO_PROVENANCE.analysis;
  const historicalHeader=!inputs.inheritStationConstraints&&value.provenance?.earthFixed===SCENARIO_PROVENANCE.earthFixed;
  validateResult(inputs, result, legacy, historicalHeader);
  if(takeOwnership&&Object.getOwnPropertyDescriptor(result.cells[0]??{},'passCount')?.get){
    // Freeze stored details. Interval lists decoded from private buffers
    // on demand never expose a mutable reference into a saved report.
    for(const cell of result.cells){
      Object.freeze(cell.stages);
      if(cell.assetContacts)freeze(cell.assetContacts);
      if(cell.stageLosses)freeze(cell.stageLosses);
      Object.freeze(cell);
    }
    Object.freeze(result.cells);
  }
  let definition;
  if (value.definition) {
    definition=coverageDefinition(value.definition);
    const {records,targets,...settings}=inputs;
    const resolved=coverageDefinition({...definition,settings,window:{start,end},assetIds:records.map(r=>r[0])});
    check(same(definition,resolved) && definition.targetIds?.length===targets.length,'Coverage definition and frozen inputs differ.');
  }
  const figures=definition && evaluateFigures(result,definition.figures,{lookupOnly:true}).map(({figure,value,validPct,satisfiedPct})=>({
    id:figure.id,value,validPct,satisfiedPct,
  }));
  if(definition && value.figures) check(value.figureVersion===1 && same(figures,value.figures),'Reported figures differ from the coverage results.');
  const report = freeze({ ...(definition?{definition,figures,figureVersion:1}:{}), id: value.id, name: value.name.trim(), createdAt: value.createdAt, start, end,
    inputs, result, provenance: provenance(inputs, legacy, historicalHeader, result.provenance.analysis) });
  validated.add(report);
  return report;
}

export function createReport(name, inputs, result, source, {takeOwnership=false}={}) {
  const {records,targets=[],start,end,...settings}=inputs;
  const definition=source && coverageDefinition({...source,settings,window:{start,end},assetIds:records.map(r=>r[0]),
    targetIds:targets.map((t,i)=>t.id??source.targetIds?.[i]??'target-'+i)});
  return prepare({ name, inputs, result, definition, id: newId(), createdAt: Date.now() },takeOwnership===true);
}

function unpack(data) {
  check(data?.format === FORMAT && data.version === VERSION, 'Choose a supported Nebula Space Systems coverage report.');
  if (validated.has(data.report)) return data.report;
  const report = prepare(data.report);
  check(data.report.start === report.start && data.report.end === report.end &&
    same(data.report.provenance, report.provenance), 'Report inputs and provenance do not match.');
  return report;
}

function envelope(report) {
  return { format: FORMAT, version: VERSION, report };
}

export async function saveReport(value) {
  const report = unpack(envelope(value));
  const { id, name, createdAt, start, end } = report;
  await transact(['reports', 'directory'], 'readwrite', transaction => {
    // add() makes a pinned result write-once, even across browser tabs.
    transaction.objectStore('reports').add(envelope(report));
    transaction.objectStore('directory').add({ id, name, createdAt, start, end });
  }, collection);
  return report;
}

export async function listReports() {
  const rows = await transact(['directory'], 'readonly', transaction => transaction.objectStore('directory').getAll(), collection);
  return rows.sort((a, b) => b.createdAt - a.createdAt || a.name.localeCompare(b.name));
}

export async function getReport(id) {
  const data = await transact(['reports'], 'readonly', transaction => transaction.objectStore('reports').get(id), collection);
  check(data, 'This report is unavailable in this browser.');
  return unpack(data);
}

export function exportReport(value, { includePrivate = false } = {}) {
  check(includePrivate === true, 'Confirm sharing the private target coordinates and study inputs before exporting.');
  const report = unpack(envelope(value));
  try { return JSON.stringify(envelope(report)); }
  catch(error) {
    if(error instanceof RangeError)throw new Error('The report exceeds this browser’s single-string limit. Pin it locally or export individual figures.');
    throw error;
  }
}

// The browser can write a much larger file than it can represent as one
// JavaScript string. Emit the same JSON envelope in independent row batches.
export async function exportReportBlob(value, {includePrivate=false}={}) {
  check(includePrivate===true,'Confirm sharing the private target coordinates and study inputs before exporting.');
  const {result,...metadata}=unpack(envelope(value));
  const {cells,series,...summary}=result;
  const parts=[JSON.stringify({format:FORMAT,version:VERSION}).slice(0,-1),',"report":',
    JSON.stringify(metadata).slice(0,-1),',"result":',JSON.stringify(summary).slice(0,-1)];
  let last=performance.now();
  for(const [name,rows] of [['cells',cells],['series',series]]){
    parts.push(',"'+name+'":[');
    for(let i=0;i<rows.length;i+=256){
      const body=JSON.stringify(rows.slice(i,i+256)).slice(1,-1);
      parts.push(new Blob([i?',':'',body]));
      if(performance.now()-last>48){
        await new Promise(resolve=>setTimeout(resolve,0));
        last=performance.now();
      }
    }
    parts.push(']');
  }
  parts.push('}}}');
  return new Blob(parts,{type:'application/json'});
}

export function importReport(json) {
  check(typeof json === 'string', 'Choose a JSON coverage report.');
  let data;
  try { data = JSON.parse(json); }
  catch { throw new Error('Invalid report JSON.'); }
  const report = Object.freeze({ ...unpack(data), id: newId() });
  validated.add(report);
  return report;
}

export function compareReports(a, b) {
  const left = a.result, right = b.result;
  const sameWindow = a.start === b.start && a.end === b.end;
  const partial = [left, right].some(r => r.missingMs > 0 || r.satellites.some(row => row.missingMs > 0));
  const comparable = sameWindow && !partial;
  const reason = !sameWindow ? 'Use the same UTC start and end for both runs.'
    : partial ? 'One or more spacecraft have incomplete data. Coverage differences are unavailable.' : '';
  const comparison = compareCoverage(left, right);
  const siteRow = (row, i, key) => {
    const a = left[key][i], b = row.indexB == null ? null : right[key][row.indexB];
    const missing = !comparable || !a || !b;
    return { ...row, a, b, missing, deltaMs: missing ? null : b.contactMs - a.contactMs,
      deltaPct: missing ? null : b.coveragePct - a.coveragePct,
      deltaGapMs: missing ? null : b.longestGapMs - a.longestGapMs };
  };
  const targets = comparison.targets.map((row, i) => siteRow(row, i, 'targets'));
  for (const index of comparison.onlyTargetsB) {
    const b = right.targets[index];
    targets.push({ ...b, a: null, b, missing: true, deltaMs: null, deltaPct: null, deltaGapMs: null });
  }
  const cells = comparison.cells.map((row, i) => siteRow(row, i, 'cells'));
  // Keep B-only locations selectable when a study expands in area. If grid
  // resolutions differ, overlapping unmatched footprints have no common
  // value and are shown as missing, never resampled into a fabricated delta.
  for (const index of comparison.onlyCellsB) {
    const b = right.cells[index];
    cells.push({ ...b, a:null, b, missing:true, deltaPct:null, deltaMs:null, deltaGapMs:null });
  }
  const sources = [left, right].map(r => new Map(r.satellites.map(row => [row.id, row])));
  const satellites = Array.from(new Set([...sources[0].keys(), ...sources[1].keys()]), id => {
    const a = sources[0].get(id) ?? null, b = sources[1].get(id) ?? null;
    const missing = !sameWindow || !a || !b || !!(a.missingMs || b.missingMs);
    return { id, name: (b ?? a).name, a, b, missing, deltaEclipseMs: missing ? null : b.eclipseMs - a.eclipseMs,
      deltaLongestEclipseMs: missing ? null : b.longestEclipseMs - a.longestEclipseMs };
  });
  const sameRegion = cells.length ? !comparison.onlyCellsB.length && cells.every(row => !row.missing)
    : !right.cells.length && targets.every(row => !row.missing);
  return { comparable, reason, targets, cells, satellites, deltaPct: comparable && sameRegion ? comparison.deltaPct : null };
}
