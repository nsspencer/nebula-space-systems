// Local Node entry point. Scenario and report files are data only. Callbacks
// come from the importing script and are never serialized or run by the server.
import { readFileSync } from 'node:fs';
import {graphicsThemes as themeTools} from './public/workspace-view.mjs';
import {buildGraph as themeGraph} from './public/lab-engine.mjs';
export const graphicsThemes=Object.freeze({...themeTools,
  create:(project,name,options)=>themeTools.create(project,name,options,themeGraph(project))});
export {packProject,inspectProject,unpackProject} from './public/portable-project.mjs';
export {publishResultColumn} from './public/result-channel.mjs';
export {rfPaths} from './public/rf-paths.mjs';
export {rfStudyCost} from './public/rf-study.mjs';
export {rfOperationsCost} from './public/rf-operations-model.mjs';
export {pntAvailabilityCeiling} from './public/pnt-settings.mjs';
export {lunarRecipe,lunarFields,lunarEvents} from './public/lunar-schema.mjs';
export {lunarEstimate} from './public/lunar-study.mjs';
export {bodies,lunarFrame,surfacePoint,orbitAt,moonOrbiter,moonStation,lunarGeometry} from './public/body-services.mjs';
import {analyzeLunar as analyzeMoon} from './public/lunar-study.mjs';
export const analyzeLunar=(input,options)=>analyzeMoon(input,satellite,options);
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {applyActions as apply,orbitOem as writeOem,replayStudy as replay} from './public/analysis-api.mjs';
import {fitPriorForces as fitPrior} from './public/force-calibration.mjs';
export {parseCalibrationWeather} from './public/force-calibration.mjs';
export const fitPriorForces=(request,progress)=>fitPrior(request,satellite,progress);
import {orbitCzml as writeCzml} from './public/analysis-api.mjs';
import { normalizeObserver, satelliteRecord, stateAt as propagate, geometricSun } from './public/astro.mjs';
import { createScenario as makeScenario, importScenario, validateSatelliteRecord } from './public/scenarios.mjs';
import { createVehicle as makeVehicle } from './public/vehicles.mjs';
import { trajectoryBounds } from './public/trajectory.mjs';
import { hasEarthOrientation, temeToEarthFixed } from './public/forces.mjs';
import { computeOrbitAnalysis, EVENT_STEP_MS, solarIllumination, solveMaskIntervals } from './public/orbit-analysis.mjs';
import { computeCoverage, unionIntervals } from './public/coverage.mjs';
import { coverageDefinition, coverageInputs } from './public/definitions.mjs';
import { evaluateFigures } from './public/figures.mjs';
import { createReport, importReport } from './public/reports.mjs';
import { tradeCases } from './public/trades.mjs';

export { importScenario, trajectoryBounds, coverageDefinition, coverageInputs, evaluateFigures, createReport, importReport };
export { exportScenario, validateScenario } from './public/scenarios.mjs';
export { exportReport, compareReports } from './public/reports.mjs';
export { figureCsv, csvTable, locationMetrics } from './public/figures.mjs';
export { coverageBasis, basisText, stageSummary, stageValues, cellChain } from './public/coverage-stages.mjs';
export { deliveryProblem, compareDeliveryPolicies } from './public/delivery-planning.mjs';
export { dispatchPolicies } from './public/dispatch-order.mjs';
export { planSchedule, scheduleCSV, scheduledFields } from './public/studio-schedule.mjs';
export { annualReplay, compareControl, propagateControl, comparisonColumns, readAnnual, loadAnnual,
  perturbControl, sourceChecks, sourceDifference, sensitivityColumns } from './public/annual-checks.mjs';
export { tradeCSV, tradeSummary } from './public/trades.mjs';
export { solveTrade, tradeDesign, tradeProject, rankTrade, tradeSensitivity, tradeStatistics } from './public/trades.mjs';
export { buildGraph, newEngine, reportCSV, reportBlocks } from './public/lab-engine.mjs';
export {shellRecords} from './public/trades.mjs';
export { compileRecipe, makeNode, studioExample } from './public/studio-script.mjs';
export { createEvaluator, operations, componentTemplates, instantiateTemplate } from './public/components.mjs';
export { normalizeForces, orbitUncertainty } from './public/forces.mjs';
export { hasEarthOrientation, temeToEarthFixed };
export { solveLabTrade, labTradeProject, labTradeCSV, labTradePlan } from './public/lab-trade.mjs';
export { experimentBatches, experimentDiff, revisionOf } from './public/experiment.mjs';
export { coverageExperiment } from './public/trades.mjs';
export { engineeringExperiment, engineeringDesign, engineeringChanges, promoteEngineeringDesign } from './public/engineering-trades.mjs';
export { readOrbitFile, writeOrbitFile, attitudeAem } from './public/orbit-exchange.mjs';
export { frameProvenance, frameSummary, stationFile, importStation } from './public/frame-metadata.mjs';
import {estimateTracking as trackOrbit} from './public/tracking-estimation.mjs';
import {replayForecasts as replayOrbitForecasts} from './public/orbit-estimation.mjs';
export {forecastCsv} from './public/orbit-estimation.mjs';
export const replayForecasts=(request,progress)=>replayOrbitForecasts(request,satellite,progress);
export {readTracking,trackingCsv,trackingDefaults} from './public/tracking-estimation.mjs';
export const estimateTracking=(request,progress)=>trackOrbit(request,satellite,progress);
export { providerChannel, describeProvider } from './public/analysis-providers.mjs';
export {analysisRecipe} from './public/analysis-recipe.mjs';
export { readExtension, compileExtension, commandFor } from './public/extension-schema.mjs';
export {normalizeSequence,sequenceEstimate,sequenceSteps} from './public/mission-sequence.mjs';
export {studyFields} from './public/study-outputs.mjs';
export {expandScript,recordedEdit,recordedDigest} from './public/script-program.mjs';
export {commandCatalog,validateCommands,operationCatalog,unitCatalog} from './public/command-catalog.mjs';
export const applyActions=(project,document,outputs)=>apply(project,document,satellite,undefined,outputs);
export const orbitOem=(project,id,options)=>writeOem(project,id,options,satellite);
export const orbitCzml=(project,id,options)=>writeCzml(project,id,options,satellite);
export const replayStudy=text=>replay(text,satellite,astronomy);

const RAD = Math.PI / 180;
const DAY = 86400000;

function timestamp(value) {
  if (!Number.isSafeInteger(value) || Math.abs(value) > 8640000000000000) {
    throw new RangeError('Use UTC timestamps in integer Unix milliseconds.');
  }
  return value;
}

export function loadScenario(path) {
  return importScenario(readFileSync(path, 'utf8'));
}

export function loadReport(path) {
  return importReport(readFileSync(path, 'utf8'));
}

// Accept a full vehicle spec or (kind, options). OMM objects and arrays of
// ephemeris samples can be supplied directly, alongside the app's text inputs.
export function createVehicle(kind, options) {
  const spec = typeof kind === 'string' ? { ...options, kind } : { ...kind };
  if (spec.source && typeof spec.source === 'object') {
    spec.source = spec.kind === 'tle' && Array.isArray(spec.source) ? spec.source.join('\n') : JSON.stringify(spec.source);
  }
  return makeVehicle(spec, satellite);
}

export function createScenario(options = {}) {
  const records = (options.records ?? []).map(row => Array.isArray(row) ? row : createVehicle(row));
  const targets = (options.targets ?? []).map((site, i) => ({
    id: 'target-' + i, label: 'Target ' + (i + 1), ...site,
  }));
  return makeScenario({ ...options, records, targets });
}

// Reuse an initialized propagator across a time series. Vectors are {x,y,z}
// in km or km/s. Coordinates, look angles and solar disc angles are degrees.
// No state is returned outside the orbital span, including before insertion.
export function createStateEvaluator(record, target) {
  const row = validateSatelliteRecord(record);
  const satrec = satelliteRecord(row, satellite);
  const bounds = trajectoryBounds(row);
  const site = target && normalizeObserver({ label:'Target', ...target });
  const ground = site && { latitude:site.latitude * RAD, longitude:site.longitude * RAD, height:site.heightKm };
  const origin = ground && satellite.geodeticToEcf(ground);
  const forces = row[16]?.propagator === 'advanced' ? row[16].forces : undefined;
  const corrected = hasEarthOrientation(forces);
  return time => {
    timestamp(time);
    if (time < bounds.analysisStart || time > bounds.end) return null;
    const jd = time / DAY + 2440587.5;
    const rotation = corrected ? undefined : satellite.gstime(jd);
    const teme = propagate(satrec, time, satellite, jd);
    if (!teme?.position || !teme.velocity || ![...Object.values(teme.position), ...Object.values(teme.velocity)].every(Number.isFinite)) {
      throw new Error('Unable to evaluate ' + row[1] + ' at ' + new Date(time).toISOString() + '.');
    }
    const { position, velocity } = temeToEarthFixed(teme, time, forces, satellite, rotation);
    // A corrected position already includes both sidereal and pole rotation.
    const geo = corrected ? satellite.eciToGeodetic(position, 0) : satellite.eciToGeodetic(teme.position, rotation);
    // The usual cylindrical-radius / cos(latitude) expression is singular
    // at a pole. Report zero longitude there and use the WGS84 polar radius.
    const subpoint = Math.hypot(position.x, position.y) < 1e-6
      ? { latitude:Math.sign(position.z) * 90, longitude:0, heightKm:Math.abs(position.z) - 6356.752314245 }
      : { latitude:geo.latitude / RAD, longitude:geo.longitude / RAD, heightKm:geo.height };
    const sunTeme = geometricSun(time, satellite);
    const { light, clearance, solarRadius } = solarIllumination(teme.position, sunTeme);
    let look = null;
    if (ground) {
      const { azimuth, elevation, rangeSat } = satellite.ecfToLookAngles(ground, position);
      const radial = velocity.x * (position.x - origin.x) + velocity.y * (position.y - origin.y) + velocity.z * (position.z - origin.z);
      const sun = satellite.ecfToLookAngles(ground, temeToEarthFixed({ position:sunTeme }, time, forces, satellite, rotation).position);
      look = { azimuth:azimuth / RAD, elevation:elevation / RAD, rangeKm:rangeSat, rangeRateKmS:radial / rangeSat,
        sunElevation:sun.elevation / RAD };
    }
    return { time, teme:{ position:teme.position, velocity:teme.velocity }, ecef:{ position, velocity }, subpoint, look, light, sunTeme,
      solarClearanceDeg:clearance / RAD, solarRadiusDeg:solarRadius / RAD };
  };
}

export function stateAt(record, time, target) {
  return createStateEvaluator(record, target)(time);
}

export function analyzeOrbit(record, target, start, { end = start + DAY, minElevation = 0 } = {}) {
  return computeOrbitAnalysis(record, target, start, minElevation, satellite, end);
}

function sampling({ record, target, start, end, stepSeconds = EVENT_STEP_MS / 1000, signal }, callback, condition) {
  if (timestamp(end) <= timestamp(start)) throw new RangeError('End must be after start.');
  const step = Math.round(stepSeconds * 1000);
  if (!Number.isFinite(stepSeconds) || stepSeconds < .001 || !Number.isSafeInteger(step)) {
    throw new RangeError('Choose a finite sampling step of at least 0.001 seconds.');
  }
  if (typeof callback !== 'function') throw new TypeError('Supply a synchronous state callback.');
  signal?.throwIfAborted();
  const bounds = trajectoryBounds(record);
  const at = createStateEvaluator(record, target);
  function evaluate(time) {
    signal?.throwIfAborted();
    const value = callback(at(time));
    if (condition && typeof value === 'boolean') return value ? 1 : -1;
    if (!Number.isFinite(value)) throw new TypeError('Expected a finite scalar' + (condition ? ' or boolean' : '') +
      ' at ' + new Date(time).toISOString() + '.');
    return value;
  }
  return { from:Math.max(start, bounds.analysisStart), until:Math.min(end, bounds.end), step, evaluate };
}

// Times include the first available instant and exclude the window end.
// Use the iterator when a high-rate trace would exhaust memory.
export function* scalarSamples(options, callback) {
  const { from, until, step, evaluate } = sampling(options, callback, false);
  for (let time = from; time < until; time += step) yield { time, value:evaluate(time) };
}

export function sampleScalar(options, callback) {
  return Array.from(scalarSamples(options, callback));
}

// A continuous signed margin >= 0 is inside. Boolean predicates are also
// accepted, but an entire true interval between two samples can be missed.
// The solver probes nonsequential times, so callbacks should be pure.
export function conditionIntervals(options, callback) {
  const { from, until, step, evaluate } = sampling(options, callback, true);
  return solveMaskIntervals(from, until, evaluate, step);
}

function normalizeSet(rows) {
  for (const row of rows) {
    if (timestamp(row.end) <= timestamp(row.start)) throw new RangeError('Intervals must have positive duration.');
  }
  return unionIntervals(rows);
}

export function union(...sets) {
  return normalizeSet(sets.flat());
}

export function intersect(...sets) {
  // First merge overlaps within each set. Otherwise one set could meet the
  // multiplicity requirement by itself and produce a false intersection.
  return sets.length ? unionIntervals(sets.flatMap(normalizeSet), sets.length) : [];
}

export function minDuration(rows, milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) throw new RangeError('Use a nonnegative duration in milliseconds.');
  return normalizeSet(rows).filter(row => row.end - row.start >= milliseconds);
}

function definitionFor(project, reference) {
  if (reference == null) return coverageDefinition({ settings:{ ...project.study, mask:project.mask } });
  if (typeof reference === 'object') return coverageDefinition(reference);
  const found = project.coverageDefinitions?.find(row => row.id === reference);
  if (!found) throw new Error('Unknown coverage definition ' + reference + '.');
  return coverageDefinition(found);
}

function evaluateCase({ name, definition, inputs }) {
  const result = computeCoverage(inputs, satellite);
  const report = createReport(name, inputs, result, definition);
  const figures = evaluateFigures(report.result, report.definition.figures);
  return { name, inputs:report.inputs, definition:report.definition, result:report.result, figures, report };
}

export function runStudy(project, reference = project.activeCoverageId) {
  const definition = definitionFor(project, reference);
  return evaluateCase({ name:definition.name, definition, inputs:coverageInputs(project, definition) });
}

// Each iteration runs one case and yields a self-contained, exportable report.
// Consumers can retain summary values only and release large regional grids.
export function* runSweep(project, reference = project.activeCoverageId) {
  const definition = definitionFor(project, reference);
  for (const row of tradeCases(project, definition, satellite)) {
    yield { value:row.value, ...evaluateCase(row) };
  }
}
export {cameraAt,captureWorkspace,restoreWorkspace,markerInheritance,markerConflictIds,markerConflicts,estimatePathWork} from './public/workspace-view.mjs';
export {surfaceVertex,surfaceCoordinates,measureSurface,surveyCSV,rangeCSV} from './public/surface-geodesy.mjs';
export {plotCSV} from './public/figures.mjs';
export {networkInterval,checkedTransfers} from './public/engineering-dashboard.mjs';
export {catalogProposal,pinProposal,liveContext,describeCapture} from './public/catalog-freeze.mjs';
export {compareGmat} from './public/gmat-reference.mjs';
