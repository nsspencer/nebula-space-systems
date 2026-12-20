import { normalizeObserver, satelliteRecord, stateAt } from './astro.mjs';
import { validateSatelliteRecord, validateTle } from './scenarios.mjs';
import { EARTH_MU } from './trajectory.mjs';
import { normalizeForces, PRECISE_FORCES, temeToEarthFixed } from './forces.mjs';
import { normalizeSequence } from './mission-sequence.mjs';
import { idealElements, normalizeOrbitDefinition, inertialOrbitState } from './orbit-inputs.mjs';

const RADIUS = 6378.137, DAY = 86400000, TAU = Math.PI * 2, RAD = Math.PI / 180;
const motionAt = radius => Math.sqrt(EARTH_MU / radius ** 3) * 86400 / TAU;

function check(valid, message) {
  if (!valid) throw new Error(message);
}

function number(value, field) {
  if (typeof value === 'string' && value.trim()) value = Number(value);
  check(Number.isFinite(value), 'Enter a valid ' + field + '.');
  return value;
}

function utc(value) {
  if (typeof value === 'string') {
    const input = value.trim();
    if (/^-?\d+$/.test(input)) value = Number(input);
    else {
      check(/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|\+00:00)?$/i.test(input),
        'Use UTC ISO timestamps or Unix milliseconds.');
      value = Date.parse(/Z|\+00:00$/i.test(input) ? input : input + 'Z');
      check(Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === input.slice(0, 10),
        'Check the UTC date.');
    }
  }
  check(Number.isSafeInteger(value) && Math.abs(value) <= 8640000000000000, 'Enter a valid UTC epoch.');
  return value;
}

function angle(value, name, limit = 360) {
  const result = number(value, name);
  check(result >= 0 && result <= limit, name + ' must be between 0° and ' + limit + '°.');
  return result;
}

function sourceString(value) {
  check(typeof value === 'string' && value.trim(), 'Paste the source data first.');
  return value.trim();
}

function parseJson(source) {
  try { return JSON.parse(source); }
  catch { throw new Error('The source is not valid JSON.'); }
}

function reference(frame, scale) {
  check((frame ?? 'TEME') === 'TEME' && (scale ?? 'UTC') === 'UTC', 'Use TEME coordinates and UTC times.');
}

function sampleRows(value) {
  const source = sourceString(value);
  let rows;
  if (/^[\[{]/.test(source)) {
    const data = parseJson(source);
    reference(data?.frame, data?.timeScale);
    rows = Array.isArray(data) ? data : data?.samples;
  } else {
    rows = source.split(/\r?\n/).filter(line => line.trim()).map(line => line.split(',').map(cell => cell.trim()));
    if (/^(?:t|time|utc|epoch|timestamp|time_utc)$/i.test(rows[0][0])) {
      const header = rows.shift().slice(1).map(key => key.toLowerCase().replace(/_km(?:_s)?$/, ''));
      check(header.join(',') === 'x,y,z,vx,vy,vz', 'Use CSV columns time,x,y,z,vx,vy,vz in TEME km and km/s.');
    }
  }
  check(Array.isArray(rows) && rows.length >= 2, 'Supply at least two TEME states.');
  return rows.map(row => {
    check(Array.isArray(row) && row.length === 7, 'Supply time, x, y, z, vx, vy, vz for each state.');
    return [utc(row[0]), ...row.slice(1).map(value => number(value, 'TEME state component'))];
  });
}

function omm(source) {
  const data = parseJson(sourceString(source));
  const row = Array.isArray(data) && data.length === 1 ? data[0] : data;
  check(row && typeof row === 'object' && !Array.isArray(row), 'Supply one OMM JSON object.');
  reference(row.REF_FRAME, row.TIME_SYSTEM);
  check((row.CENTER_NAME ?? 'EARTH').toUpperCase() === 'EARTH' && (row.MEAN_ELEMENT_THEORY ?? 'SGP4') === 'SGP4'
    && Number(row.EPHEMERIS_TYPE ?? 0) === 0, 'Expected Earth-centered SGP4 mean elements.');
  return [utc(row.EPOCH), number(row.MEAN_MOTION, 'mean motion'), number(row.ECCENTRICITY, 'eccentricity'),
    angle(row.INCLINATION, 'Inclination', 180), angle(row.RA_OF_ASC_NODE, 'RAAN'),
    angle(row.ARG_OF_PERICENTER, 'Argument of perigee'), angle(row.MEAN_ANOMALY, 'Mean anomaly'),
    ...['BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'].map(key => number(row[key] ?? 0, key))];
}

function tle(source, id, library) {
  const lines = sourceString(source).split(/\r?\n/).map(line => line.trimEnd()).filter(Boolean);
  if (lines.length === 3 && !lines[0].startsWith('1 ')) lines.shift();
  check(lines.length === 2, 'Supply a single two-line element set, optionally preceded by its name.');
  validateTle(lines[0], lines[1], id, true);
  const satrec = library.twoline2satrec(...lines);
  const epoch = Math.round((satrec.jdsatepoch - 2440587.5) * DAY);
  return [utc(epoch), ...lines, ...Array(7).fill(null)];
}

function orbitalState(record, time, library) {
  const orbit = satelliteRecord(record, library);
  const state = stateAt(orbit, time, library);
  const p = state?.position, v = state?.velocity;
  check(p && v && [p.x, p.y, p.z, v.x, v.y, v.z].every(Number.isFinite), 'Cannot evaluate this orbit at the requested time.');
  return { p, v, orbit };
}

// All stored inputs are numeric TEME/UTC elements or state samples. Only
// the project ID is synthetic. Original TLE lines keep their NORAD fields.
export function createVehicle(spec, library) {
  const id = String(spec.id ?? (3000000000 + crypto.getRandomValues(new Uint32Array(1))[0] % 1000000000));
  const { kind, name, model = 'auto', color = '#54d9ff', attitude = 'auto' } = spec;
  // A designed orbit validates its own input axes before conversion. The
  // resulting state and all uploaded data use TEME axes internally.
  reference(kind === 'ideal' ? 'TEME' : spec.frame, spec.timeScale);
  check(kind === 'ideal' || spec.propagator == null, 'Gravity model selection applies to designed orbits only.');
  check(spec.forces === undefined || spec.propagator === 'advanced', 'Force settings require the advanced propagator.');
  check(kind==='ideal'||spec.sequence==null, 'Mission sequences require a designed orbit.');
  const custom = { kind, model, color, attitude, frame: 'TEME', timeScale: 'UTC' };
  for(const k of ['busRateDegS','busAcceleration','busStepSeconds','busEpoch'])
    if(spec[k]!=null&&spec[k]!=='')custom[k]=Number(spec[k]);
  if(spec.solarReference!=null&&spec.solarReference!=='geometric')custom.solarReference=spec.solarReference;
  if(spec.attitudeProgram!=null)custom.attitudeProgram=structuredClone(spec.attitudeProgram);
  // Hidden fields remain in FormData when a draft switches back to orbit only.
  const insertion = spec.launch === 'orbit' || spec.insertion == null ? undefined : utc(spec.insertion);
  let elements;
  if (kind === 'ideal') {
    custom.propagator = spec.propagator ?? 'two-body';
    check(['two-body', 'j2', 'j3', 'advanced'].includes(custom.propagator), 'Choose two-body, J2, J2 + J3 or advanced propagation.');
    if (custom.propagator === 'advanced') custom.forces = normalizeForces(spec.forces ?? PRECISE_FORCES);
    if (spec.sequence!=null) custom.sequence=normalizeSequence(spec.sequence,custom.forces);
    custom.definition = normalizeOrbitDefinition(spec.definition ?? spec);
    elements = idealElements(custom.definition, utc(spec.epoch), library, custom.forces);
    custom.start = insertion ?? elements[0];
  } else if (kind === 'tle') elements = tle(spec.source, id, library);
  else if (kind === 'omm') elements = omm(spec.source);
  else if (kind === 'ephemeris') {
    const samples = sampleRows(spec.source);
    Object.assign(custom, { samples, start: samples[0][0], end: samples.at(-1)[0] });
    // An approximate circular period is only used for display framing.
    // All positions and velocities come from the supplied ephemeris.
    elements = [custom.start, motionAt(Math.hypot(...samples[0].slice(1, 4))), 0, 0, 0, 0, 0, 0, 0, 0];
  } else throw new Error('Choose a supported spacecraft source.');
  if (insertion != null) custom.insertion = insertion;
  if (spec.launch !== 'orbit' && spec.ascent?.trim()) {
    check(kind !== 'ephemeris', 'For an ephemeris, supply a single continuous file and mark the insertion time.');
    const samples = sampleRows(spec.ascent);
    check(insertion != null && samples.at(-1)[0] === insertion, 'The final recorded state must be at the insertion time.');
    Object.assign(custom, { start: samples[0][0], samples });
  }
  const record = validateSatelliteRecord([id, name, ...elements, 'payload', '', 'unknown', ['Project'], custom]);
  const time = insertion ?? record[2];
  const { orbit, p } = orbitalState(record, time, library);
  if (kind !== 'ephemeris') {
    check(orbit.altp > 0 && orbit.no > 0 && Number.isFinite(TAU / orbit.no), 'Check perigee and orbital period.');
    record[14] = orbit.alta * RADIUS <= 2000 ? 'LEO' : Math.abs(TAU / orbit.no - 1436) <= 60 && orbit.ecco < .1 ? 'GEO'
      : orbit.alta * RADIUS > 36000 || orbit.altp * RADIUS < 2000 && orbit.ecco >= .25 ? 'HEO' : 'MEO';
    if (custom.samples) {
      const last = custom.samples.at(-1);
      record[16].joinOffsetKm = Math.hypot(last[1] - p.x, last[2] - p.y, last[3] - p.z);
    }
  }
  return record;
}

// A display-only pitch-over in rotating coordinates. No mass, thrust,
// launch feasibility or access is inferred from this interpolation.
const array=p=>[p.x,p.y,p.z];
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const unit=a=>{const r=Math.hypot(...a);return a.map(x=>x/r);};
const padPosition=(site,library)=>array(library.geodeticToEcf({
  latitude:site.latitude*RAD,longitude:site.longitude*RAD,height:site.heightKm??0
}));
const surface=d=>1/Math.hypot(d[0]/RADIUS,d[1]/RADIUS,d[2]/6356.752314245);
const inertialAt=(r,time,lib,forces)=>inertialOrbitState({frame:'ECEF',positionKm:r,velocityKmS:[0,0,0]},time,lib,forces);

// Optional geometric alignment. Keep the requested inclination and apsides,
// choose the northbound or southbound plane and put perigee at insertion.
export function launchAlignment(record,site,start,insertion,south,lib){
  const [,, ,motion,e,inclination]=record;
  check(record[16].kind==='ideal'&&insertion>start,'Choose a designed orbit and a positive ascent duration.');
  const inc=inclination*RAD,forces=record[16].forces;
  const pad=unit(inertialAt(padPosition(site,lib),insertion,lib,forces)[0]);
  check(Math.abs(pad[2])<=Math.sin(inc)+1e-8,'The site is outside this inclination. Choose a higher latitude reach or another site.');
  const u0=Math.asin(Math.max(-1,Math.min(1,pad[2]/Math.max(1e-12,Math.sin(inc)))));
  const u=south?Math.PI-u0:u0;
  const node=Math.atan2(pad[1],pad[0])-Math.atan2(Math.cos(inc)*Math.sin(u),Math.cos(u));
  const meanRate=motion*TAU/86400;
  const sweep=(insertion-start)/1000*meanRate*Math.sqrt(1+e)/Math.pow(1-e,1.5)/2.5;
  const degrees=a=>(a/RAD%360+360)%360;
  return {raan:degrees(node),argument:degrees(u+sweep),anomaly:0};
}

export function withIllustrativeDeparture(record, site, departureUtcMs, insertionUtcMs, library) {
  const start=utc(departureUtcMs), insertion=utc(insertionUtcMs);
  check(start<insertion,'Departure must be before insertion.');
  check(record[16]&&!record[16].samples,'Choose an orbit without recorded samples for an illustrative departure.');
  const location=normalizeObserver({...site,label:site.label??site.name??'Launch site'});
  const vehicle=validateSatelliteRecord(record),spec=vehicle[16];
  Object.assign(spec,{start:insertion,insertion});
  const {orbit,p,v}=orbitalState(vehicle,insertion,library);
  const terminal=orbit.mission&&insertion===vehicle[2]?orbit.mission.initial:{position:p,velocity:v};
  const end=temeToEarthFixed(terminal,insertion,spec.forces,library);
  const from=padPosition(location,library),to=array(end.position),velocity=array(end.velocity);
  const a=unit(from),b=unit(to),seconds=(insertion-start)/1000,r1=Math.hypot(...to);
  const cos=Math.max(-1,Math.min(1,dot(a,b))),angle=Math.acos(cos);
  const radial=dot(b,velocity),tangent=velocity.map((x,i)=>x-radial*b[i]);
  let normal=b.map((x,i)=>x-cos*a[i]);
  if(Math.hypot(...normal)<1e-9)normal=tangent.map(x=>cos*x);
  if(Math.hypot(...normal)<1e-9)normal=Math.abs(a[2])<.9?[-a[1],a[0],0]:[0,-a[2],a[1]];
  normal=unit(normal);
  const arrival=a.map((x,i)=>normal[i]*cos-x*Math.sin(angle));
  const turn=tangent.map((v,i)=>v*seconds/r1-2.5*angle*arrival[i]);
  const h0=Math.hypot(...from)-surface(a),h1=r1-surface(b);
  const pad=inertialAt(from,start,library,spec.forces);
  function position(time){
    if(time===start)return pad[0];
    if(time===insertion)return array(terminal.position);
    const f=(time-start)/(insertion-start),s=angle*f**2.5;
    // Slow horizontal buildup, then bend toward the actual orbital tangent.
    const direction=unit(a.map((x,i)=>x*Math.cos(s)+normal[i]*Math.sin(s)+turn[i]*f**5*(f-1)));
    const loft=f*f*(3-2*f);
    const height=Math.max(0,h0+(h1-h0)*loft+radial*seconds*f**5*(f-1));
    const r=surface(direction)+height;
    return inertialAt(direction.map(x=>x*r),time,library,spec.forces)[0];
  }
  const count=Math.min(240,insertion-start);
  const samples=Array.from({length:count+1},(_,i)=>{
    const time=start+Math.round((insertion-start)*i/count);
    if(i===0)return [time,...pad[0],...pad[1]];
    if(i===count)return [time,...array(terminal.position),...array(terminal.velocity)];
    const dt=Math.min(250,time-start,insertion-time);
    const left=position(time-dt),right=position(time+dt);
    return [time,...position(time),...right.map((x,j)=>(x-left[j])*500/dt)];
  });
  Object.assign(spec,{start,samples,illustrative:true,site:location});
  return validateSatelliteRecord(vehicle);
}
