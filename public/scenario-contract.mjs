// Portable schema constants, identities and detached data without solver imports.
export const FORMAT = 'orbital-field-scenario';
export const SCENARIO_VERSION = 1;

// A product rename did not change the calculation. Accept only this exact
// earlier v2 label and subject it to the same source and frame checks.
export const PREVIOUS_ANALYSIS = 'Orbital Field · geometric access and solar disc overlap v2';

export function summarizeProviders(sources) {
  return [...new Set(sources.map(s => s.provider))].join(' / ') || 'No spacecraft input';
}

// Shared by the scenario loader and the coverage engine. Keep these outside
// the graph compiler so a linked field can execute coverage in a worker.
export const LEGACY_SCENARIO_PROVENANCE = Object.freeze({
  timeScale: 'UTC', units: 'ms since Unix epoch', frame: 'TEME', earthFixed: 'GMST rotation, WGS84',
  propagator: 'SGP4 · satellite.js 6.0.1', analysis: 'Orbital Field · geometric access and solar disc overlap v1',
  sampleSeconds: 10,
});
export const SCENARIO_PROVENANCE = Object.freeze({
  ...LEGACY_SCENARIO_PROVENANCE,
  analysis: 'Nebula Space Systems · geometric access and solar disc overlap v2',
  solarModel: 'Astronomy Engine geometric Sun · TEME of date · WGS84 limb · 695700 km solar radius',
});

// randomUUID() is unavailable on a plain HTTP LAN. getRandomValues works there.
export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

// Keep JSON extension fields detached, including nested study parameters and
// pinned results. Reject values that JSON would silently change on round trip.
export function snapshot(value, depth = 0) {
  check(depth <= 32, 'Scenario data is nested too deeply.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(item => snapshot(item, depth + 1));
  check(typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype, 'Expected plain JSON scenario data.');
  const copy = {};
  for (const [key, item] of Object.entries(value)) {
    check(!['__proto__', 'constructor', 'prototype'].includes(key), 'Invalid scenario property.');
    if (item !== undefined) copy[key] = snapshot(item, depth + 1);
  }
  return copy;
}

export function validateTle(first, second, id, custom = false) {
  const field = first.slice(2, 7);
  const alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.indexOf(field[0]);
  const number = alpha < 0 ? Number(field) : (alpha + 10) * 10000 + Number(field.slice(1));
  check(first.startsWith('1 ') && typeof second === 'string' && second.startsWith('2 ') && field === second.slice(2, 7)
    && /^(?:\d{5}|[A-HJ-NP-Z]\d{4})$/.test(field)
    && (custom || String(number) === id), 'Invalid TLE pair for ' + id + '.');
  for (const line of [first, second]) {
    check(line.length === 69 && /^[\x20-\x7e]+\d$/.test(line), 'Invalid TLE length for ' + id + '.');
    let sum = 0;
    for (const ch of line.slice(0, 68)) sum += ch === '-' ? 1 : Number(ch) || 0;
    check(sum % 10 === Number(line[68]), 'TLE checksum mismatch for ' + id + '.');
  }
}

export function trajectoryProvider(spec) {
  if (spec?.sequence != null) {
    if (spec.kind !== 'ideal') throw new Error('Mission sequences require a designed orbit.');
    const {sequence,...base} = spec;
    return trajectoryProvider(base) + ' · Mission sequence v1';
  }
  if (spec?.kind === 'ideal') {
    switch (spec.propagator) {
      case undefined:
      case 'two-body': return 'Two-body · Kepler';
      case 'j2': return 'J2 · Numerical v1';
      case 'j3': return 'J2 + J3 · Numerical v1';
      case 'advanced': {
        const f=spec.forces;
        return f?.arcDays && f.arcDays!==7 || f?.inertialAxes || f?.solidTides || f?.relativity || f?.antennaPowerW || f?.ecom || f?.gravity>12
          ? 'Advanced · Numerical v3' : 'Advanced · Numerical v2';
      }
      default: throw new Error('Choose a supported orbit propagator (two-body, j2, j3 or advanced).');
    }
  }
  if (spec?.propagator !== undefined) throw new Error('Propagator selection requires a designed orbit.');
  if (spec?.kind === 'ephemeris') return 'Cubic Hermite · TEME samples';
  if (spec && !['tle', 'omm'].includes(spec.kind)) throw new Error('Unknown orbit source.');
  return 'SGP4 · satellite.js 6.0.1';
}

export function isAdvancedV1(spec) {
  return spec?.propagator === 'advanced' && spec.provider === 'Advanced · Numerical v1' &&
    trajectoryProvider(spec)==='Advanced · Numerical v2' &&
    !spec.forces?.extrapolateDrag && !spec.forces?.eop?.some(row => row.length > 5);
}

export function readEnvelope(data){
  check(data?.format===FORMAT,'Choose a Nebula Space Systems scenario JSON file.');
  check(data.version===SCENARIO_VERSION,'Unsupported scenario file version.');
  check(data.project?.provenance,'Missing calculation provenance.');
  return data.project;
}
