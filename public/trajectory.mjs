import {solarReferences,validateProgram} from './attitude-program.mjs';
import { EARTH_MU, EARTH_RADIUS_KM as RADIUS, ZONAL_LIMIT_MS, zonalTrajectory } from './zonal.mjs';
import { ADVANCED_LIMIT_MS, advancedTrajectory, normalizeForces, hasEarthOrientation } from './forces.mjs';
import { SCENARIO_PROVENANCE,trajectoryProvider } from './scenario-contract.mjs';
export {trajectoryProvider};
import { normalizeSequence, resolveMission } from './mission-sequence.mjs';

export { EARTH_MU } from './zonal.mjs';

// Metadata must describe the rotations used by the selected trajectories.
// Preserve the two historical labels so archived coverage stays verifiable.
export function earthFixedProvider(records) {
  if(!records.some(r=>hasEarthOrientation(r[16]?.forces)))return SCENARIO_PROVENANCE.earthFixed;
  if(!records.some(r=>r[16]?.forces?.iau))return 'Per spacecraft · pinned Earth orientation or GMST, WGS84';
  const models=new Set(records.map(r=>{
    const f=r[16]?.forces;
    if(!f?.iau)return hasEarthOrientation(f)?'legacy pinned Earth orientation':'nominal GMST';
    return 'IAU 2006/2000A · '+(f.eop?.length?'daily pinned Earth orientation':'assumed UT1 and pole constants');
  }));
  return 'Per spacecraft · '+[...models].join(' / ')+', WGS84';
}

const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;
const DAY = 86400000;
const axisKm = motion => Math.cbrt(EARTH_MU / (TAU * motion / 86400) ** 2);
const utc = value => Number.isFinite(value) && Math.abs(value) <= 8640000000000000;
const modelSpan = spec => spec?.propagator === 'advanced' ? (spec.forces?.arcDays ? spec.forces.arcDays*DAY : ADVANCED_LIMIT_MS)
  : spec?.propagator === 'j2' || spec?.propagator === 'j3' ? ZONAL_LIMIT_MS : null;

// UTC milliseconds. Ascent samples may be displayed before insertion but
// orbital access and lighting windows are clipped at the insertion event.
export function trajectoryBounds(record) {
  const options = record?.[16];
  let start = options?.start ?? options?.samples?.[0]?.[0] ?? options?.insertion ?? -Infinity;
  let end = options?.end ?? (options?.kind === 'ephemeris' ? options.samples?.at(-1)?.[0] : undefined) ?? Infinity;
  const span = modelSpan(options);
  if (span) {
    start = Math.max(start, record[2] - span);
    end = Math.min(end, record[2] + span);
    if (options.propagator === 'advanced') {
      const f = options.forces;
      for (const table of [f?.eop, f?.drag && f.weather]) {
        if (!Array.isArray(table) || !table.length) continue;
        start = Math.max(start, table[0]?.[0]);
        end = Math.min(end, table.at(-1)?.[0] + DAY - 1);
      }
    }
  }
  return { start, end, analysisStart: Math.max(start, options?.insertion ?? -Infinity) };
}

export function validateTrajectory(record) {
  const spec = record[16];
  if (!spec) return record;
  const { start, end, analysisStart } = trajectoryBounds(record);
  if (!/^3\d{9}$/.test(record[0])) throw new Error('Custom satellite IDs must use the project namespace.');
  const { kind, samples, insertion } = spec;
  trajectoryProvider(spec);
  for(const k of ['busRateDegS','busAcceleration','busStepSeconds']){
    if(spec[k]!=null&&(!Number.isFinite(spec[k])||spec[k]<(k==='busStepSeconds'?.001:0)))
      throw Error('Use nonnegative spacecraft slew limits and an integration step of at least 0.001 seconds.');
  }
  if(spec.solarReference!=null&&!Object.hasOwn(solarReferences,spec.solarReference))throw Error('Invalid spacecraft solar reference.');
  if(spec.attitudeProgram!=null)validateProgram(spec.attitudeProgram);
  if(spec.busEpoch!=null&&!Number.isSafeInteger(spec.busEpoch))throw Error('Invalid spacecraft attitude epoch.');
  if (spec.sequence != null) {
    normalizeSequence(spec.sequence,spec.forces);
    if (record[2] < analysisStart || record[2] > end) throw new Error('Start the mission at an orbit epoch on or after insertion.');
  }
  const span = modelSpan(spec);
  if (Number.isFinite(span) && (start >= end || (insertion != null && Math.abs(insertion - record[2]) > span))) {
    throw new Error('Choose a numerical orbit epoch within ' + span / DAY + ' days of the requested trajectory.');
  }
  if (spec.propagator === 'advanced') {
    const f = normalizeForces(spec.forces);
    for (const table of [f.eop, f.drag && f.weather]) {
      if (table?.length && (record[2] < table[0][0] || record[2] >= table.at(-1)[0] + DAY)) {
        throw new Error('Pinned force tables must cover the orbit epoch.');
      }
    }
  }
  else if (spec.forces !== undefined) throw new Error('Force settings require the advanced propagator.');
  if ((spec.frame != null && spec.frame !== 'TEME') || (spec.timeScale != null && spec.timeScale !== 'UTC')) {
    throw new Error('Use TEME coordinates and UTC times.');
  }
  if (!utc(record[2]) || [spec.start, spec.end, insertion].some(t => t != null && !utc(t)) ||
    !(start < end && analysisStart <= end) || (insertion != null && insertion < start)) {
    throw new Error('Check the trajectory epoch and time bounds.');
  }
  if (kind === 'ideal') {
    const [, , , motion, e, inclination] = record;
    if (!record.slice(3, 9).every(Number.isFinite) || !(motion > 0 && e >= 0 && e < 1 && inclination >= 0 && inclination <= 180)) {
      throw new Error('Use positive mean motion, eccentricity from 0 to below 1, and inclination from 0° to 180°.');
    }
    const axis = axisKm(motion);
    if (!Number.isFinite(axis) || axis * (1 - e) <= RADIUS) throw new Error('The orbit perigee must be above Earth.');
    if (span && (axis * (1 + e) > 1000000 || record.slice(6, 9).some(angle => Math.abs(angle) > 360))) {
      throw new Error('For numerical propagation use an apogee radius up to 1,000,000 km and angles within one turn.');
    }
    if (spec.propagator === 'advanced') {
      if (axis * (1 - e) < RADIUS + 150 - 1e-8 || axis * (1 + e) > 150000) {
        throw new Error('Advanced Earth orbits require perigee altitude ≥150 km and apogee radius ≤150,000 km.');
      }
      if (record[2] < Date.UTC(1990, 0) || record[2] >= Date.UTC(2101, 0)) {
        throw new Error('Choose an advanced orbit epoch from 1990 to 2100.');
      }
    }
  }
  if (kind === 'ephemeris' || samples != null) {
    if (!Array.isArray(samples) || samples.length < 2) throw new Error('At least two TEME state samples are required.');
    let last = -Infinity;
    for (const row of samples) {
      if (!Array.isArray(row) || row.length !== 7 || !row.every(Number.isFinite) ||
        !utc(row[0]) || row[0] <= last || Math.hypot(row[1], row[2], row[3]) < 6350) {
        throw new Error('Check the increasing UTC times, positions in km and velocities in km/s.');
      }
      last = row[0];
    }
    const through = kind === 'ephemeris' ? end : insertion;
    if (start < samples[0][0] || !(start <= through && through <= last)) {
      throw new Error('Samples must cover the requested interval through insertion or the last displayed time.');
    }
  }
  if (spec.illustrative && (insertion == null || !samples)) throw new Error('An illustrative departure requires samples and an insertion event.');
  return record;
}

// Each synchronous design study owns a small LRU of resolved mission arcs.
// Different consumers can ask for copies of the same design. Key by the
// complete values including pinned forces and maneuvers, never by object ID.
// Drop the cache even when a study fails or is cancelled.
let studyArcs;
export function withStudyArcs(run){
  const previous=studyArcs;
  studyArcs=new Map();
  try{return run();}
  finally{studyArcs=previous;}
}

// An ordinary TLE/OMM keeps the initialized SGP4 object. Designed and
// sampled records use only the common fields needed by orbit displays.
export function attachTrajectory(record, sgp4, shootingNodes, onProgress) {
  validateTrajectory(record);
  const custom = record[16], bounds = trajectoryBounds(record);
  if (sgp4) return Object.assign(sgp4, { custom, bounds });
  const key=!shootingNodes&&studyArcs&&custom.kind==='ideal'&&!custom.samples&&(custom.sequence||modelSpan(custom))?
    JSON.stringify(record):null;
  if(key&&studyArcs.has(key)){
    const cached=studyArcs.get(key);
    studyArcs.delete(key);studyArcs.set(key,cached);
    return {...cached,custom,bounds};
  }
  const [id, , epoch, motion, e, inclination, node, argument, anomaly] = record;
  const no = motion * TAU / 1440, a = axisKm(motion) / RADIUS;
  const orbit = { satnum: id, custom, bounds, epoch, jdsatepoch: epoch / DAY + 2440587.5,
    no, ecco: e, a, alta: a * (1 + e) - 1, altp: a * (1 - e) - 1 };
  if (custom.kind === 'ideal') {
    const ci = Math.cos(inclination * DEG), si = Math.sin(inclination * DEG);
    const cn = Math.cos(node * DEG), sn = Math.sin(node * DEG);
    const cw = Math.cos(argument * DEG), sw = Math.sin(argument * DEG);
    orbit.p = [cn * cw - sn * sw * ci, sn * cw + cn * sw * ci, sw * si];
    orbit.q = [-cn * sw - sn * cw * ci, -sn * sw + cn * cw * ci, cw * si];
    orbit.mean = anomaly * DEG;
    if (custom.sequence != null) {
      orbit.mission = resolveMission(keplerState(orbit,epoch),epoch,custom,bounds,shootingNodes,onProgress);
      orbit.integrate = orbit.mission.propagate;
    } else if (custom.propagator === 'advanced') orbit.integrate = advancedTrajectory(keplerState(orbit, epoch), epoch, custom.forces);
    else if (modelSpan(custom)) orbit.integrate = zonalTrajectory(keplerState(orbit, epoch), epoch, custom.propagator);
  }
  if(key){
    if(studyArcs.size>=12)studyArcs.delete(studyArcs.keys().next().value);
    studyArcs.set(key,orbit);
  }
  return orbit;
}

export function idealState(orbit, time) {
  if (orbit.integrate) return orbit.integrate(time);
  return keplerState(orbit, time);
}

export function missionSummary(record,onProgress) {
  return record[16]?.sequence ? attachTrajectory(record,undefined,undefined,onProgress).mission.segments : [];
}

function keplerState(orbit, time) {
  const { p, q, ecco: e, epoch, mean } = orbit;
  const n = orbit.no / 60, a = orbit.a * RADIUS;
  const phase = mean + n * ((time - epoch) / 1000);
  const M = phase - TAU * Math.round(phase / TAU);
  let E = e < .8 ? M : Math.sign(M) * Math.PI;
  for (let i = 0; i < 32; i++) {
    const delta = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= delta;
    if (Math.abs(delta) < 1e-13) break;
  }
  const cos = Math.cos(E), sin = Math.sin(E), minor = Math.sqrt(1 - e * e);
  const speed = n * a / (1 - e * cos);
  function vector(x, y) {
    return { x: x * p[0] + y * q[0], y: x * p[1] + y * q[1], z: x * p[2] + y * q[2] };
  }
  return { position: vector(a * (cos - e), a * minor * sin), velocity: vector(-speed * sin, speed * minor * cos) };
}

// Cubic Hermite segments honor both the supplied TEME positions and the
// derivatives at every sample. Binary search also supports arbitrary seeks.
export function sampledState(samples, time) {
  let low = 0, high = samples.length - 1;
  if (time < samples[low][0] || time > samples[high][0]) return null;
  while (high > low + 1) {
    const mid = (low + high) >>> 1;
    if (samples[mid][0] <= time) low = mid;
    else high = mid;
  }
  const a = samples[low], b = samples[high];
  const span = (b[0] - a[0]) / 1000;
  const t = (time - a[0]) / (b[0] - a[0]), s = 1 - t;
  const pos = i => s * s * (1 + 2 * t) * a[i] + t * t * (1 + 2 * s) * b[i]
    + span * s * t * (s * a[i + 3] - t * b[i + 3]);
  const vel = i => 6 * s * t * (b[i] - a[i]) / span + s * (1 - 3 * t) * a[i + 3] + t * (3 * t - 2) * b[i + 3];
  return { position: { x: pos(1), y: pos(2), z: pos(3) }, velocity: { x: vel(1), y: vel(2), z: vel(3) } };
}
