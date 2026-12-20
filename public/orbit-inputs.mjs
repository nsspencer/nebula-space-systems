import { EARTH_MU } from './trajectory.mjs';
import { hasEarthOrientation, temeToEarthFixed, temeToItrf } from './forces.mjs';
import {inertialPV} from './studio-frames.mjs';

const RADIUS = 6378.137, RAD = Math.PI / 180, TAU = 2 * Math.PI;
const SPIN = 7.292115e-5; // rad/s, same convention as the sky chart
const degrees = angle => (angle / RAD % 360 + 360) % 360;
const vector = ([x, y, z]) => ({ x, y, z });
const array = ({ x, y, z }) => [x, y, z];
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function numeric(n, label) {
  if (typeof n === 'string' && n.trim()) n = Number(n);
  check(Number.isFinite(n), 'Enter a finite ' + label + '.');
  return n;
}

function angle(value, label, max = 360) {
  const n = numeric(value, label);
  check(n >= 0 && n <= max, label + ' must be between 0° and ' + max + '°.');
  return n;
}

function components(value, label) {
  check(Array.isArray(value) && value.length === 3, 'Supply three ' + label + ' components.');
  return Array.from(value, n => numeric(n, label + ' component'));
}

function checkOrbit(a, e) {
  check(e >= 0 && e < 1, 'Use eccentricity from 0 to less than 1.');
  check(a * (1 - e) > RADIUS, 'Perigee must be above Earth’s 6,378.137 km reference radius.');
  check(Number.isFinite(TAU * Math.sqrt(a ** 3 / EARTH_MU)), 'Check the orbital period.');
}

// Only store numeric fields that describe the epoch orbit. A form can also
// carry a site, an uploaded file and inactive fields from a prior input mode.
export function normalizeOrbitDefinition(input) {
  const sourceType = input.sourceType ?? (input.semiMajorAxisKm != null ? 'keplerian' : input.positionKm != null ?
    'cartesian' : Number(input.apogeeKm ?? input.perigeeKm) === Number(input.perigeeKm) ? 'circular' : 'elliptical');
  const frame = input.frame ?? 'TEME';
  if (sourceType === 'cartesian') {
    check(['TEME','ECEF','ITRF','GCRF','EME2000'].includes(frame), 'Choose TEME, GCRF, EME2000, ECEF or ITRF.');
    return { sourceType, frame, positionKm: components(input.positionKm, 'position'),
      velocityKmS: components(input.velocityKmS, 'velocity') };
  }
  check(frame === 'TEME', 'Orbital elements use inertial TEME axes.');
  const anomalyType = input.anomalyType ?? 'mean';
  check(anomalyType === 'true' || anomalyType === 'mean', 'Choose true or mean anomaly.');
  const angles = { inclination: angle(input.inclination, 'Inclination', 180), raan: angle(input.raan ?? 0, 'RAAN'),
    argument: angle(input.argument ?? 0, 'Argument of perigee'), anomaly: angle(input.anomaly ?? 0, 'Anomaly'), anomalyType };
  if (sourceType === 'keplerian') {
    const semiMajorAxisKm = numeric(input.semiMajorAxisKm, 'semimajor axis');
    const eccentricity = numeric(input.eccentricity, 'eccentricity');
    checkOrbit(semiMajorAxisKm, eccentricity);
    return { sourceType, semiMajorAxisKm, eccentricity, ...angles };
  }
  check(sourceType === 'circular' || sourceType === 'elliptical', 'Unknown orbit definition.');
  const perigeeKm = numeric(input.perigeeKm, 'perigee altitude');
  const apogeeKm = sourceType === 'circular' ? perigeeKm : numeric(input.apogeeKm, 'apogee altitude');
  check(perigeeKm > 0 && apogeeKm >= perigeeKm, 'Perigee must be above Earth and apogee must be at least as high.');
  checkOrbit(RADIUS + (perigeeKm + apogeeKm) / 2, 0);
  return { sourceType, perigeeKm, apogeeKm, ...angles };
}

function meanFromTrue(nu, e) {
  const E = Math.atan2(Math.sqrt(1 - e*e) * Math.sin(nu), e + Math.cos(nu));
  return degrees(E - e * Math.sin(E));
}

function trueFromMean(mean, e) {
  // E - e sin E is monotone for a bound orbit. Only the editor needs this
  // inverse, so a bracketed solve also works near e = 1 and periapsis.
  let lo = 0, hi = TAU;
  for (let i = 0; i < 56; i++) {
    const E = (lo + hi) / 2;
    if (E - e * Math.sin(E) < mean) lo = E;
    else hi = E;
  }
  const E = (lo + hi) / 2;
  return Math.atan2(Math.sqrt(1 - e*e) * Math.sin(E), Math.cos(E) - e);
}

// Rotation of a vector and the derivative of its rotating coordinates
// differ by omega cross r. With EOP, invert the exact rotation and its
// derivative used for analysis, including daily pole and UT1 rates.
export {inertial as inertialOrbitState};
function inertial(input, epoch, library, forces) {
  const { positionKm: r, velocityKmS: v } = input;
  if (input.frame === 'TEME') return [r, v];
  if (input.frame==='GCRF'||input.frame==='EME2000')return inertialPV(input.frame,epoch,r,v);
  if (input.frame==='ITRF'||hasEarthOrientation(forces)) {
    // Columns of R and R-dot give p = Rᵀ r and p-dot = Rᵀ v + R-dotᵀ r.
    const convert=input.frame==='ITRF'?temeToItrf:temeToEarthFixed;
    const basis = [[1,0,0],[0,1,0],[0,0,1]].map(axis=>convert(
      {position:vector(axis),velocity:vector([0,0,0])},epoch,forces,library));
    return [basis.map(e=>dot(array(e.position),r)),
      basis.map(e=>dot(array(e.position),v)+dot(array(e.velocity),r))];
  }
  const gmst = library.gstime(epoch / 86400000 + 2440587.5);
  const velocity = [v[0] - SPIN * r[1], v[1] + SPIN * r[0], v[2]];
  return [r, velocity].map(row => array(library.ecfToEci(vector(row), gmst)));
}

function classical(input, epoch, library, forces) {
  if (input.sourceType !== 'cartesian') {
    const a = input.semiMajorAxisKm ?? RADIUS + (input.perigeeKm + input.apogeeKm) / 2;
    const e = input.eccentricity ?? (input.apogeeKm - input.perigeeKm) / (2 * a);
    const mean = input.anomalyType === 'true' ? meanFromTrue(input.anomaly * RAD, e) : input.anomaly;
    return [a, e, input.inclination, input.raan, input.argument, mean];
  }
  const [r, v] = inertial(input, epoch, library, forces);
  const radius = Math.hypot(...r), h = cross(r, v), momentum = Math.hypot(...h);
  check(radius > RADIUS, 'Position must be outside Earth, in km from its center.');
  check(momentum > 1e-10 && Number.isFinite(momentum), 'Position and inertial velocity must span an orbital plane.');
  const inverseAxis = 2 / radius - dot(v, v) / EARTH_MU;
  check(inverseAxis > 0, 'Use a bound Earth orbit. Check the velocity units and frame.');
  const a = 1 / inverseAxis;
  const n = h.map(x => x / momentum);
  const ecc = cross(v, h).map((x, i) => x / EARTH_MU - r[i] / radius);
  const magnitude = Math.hypot(...ecc);
  const e = magnitude < 1e-12 ? 0 : magnitude;
  checkOrbit(a, e);
  // Equatorial orbits use the x axis for an undefined ascending node.
  // Circular orbits use the node for periapsis, preserving orbital phase.
  const tilt = Math.hypot(n[0], n[1]);
  const node = tilt < 1e-12 ? [1, 0, 0] : [-n[1] / tilt, n[0] / tilt, 0];
  const peri = e === 0 ? node : ecc.map(x => x / e);
  const directed = (p, q) => Math.atan2(dot(cross(p, q), n), dot(p, q));
  return [a, e, Math.atan2(tilt, n[2]) / RAD, degrees(Math.atan2(node[1], node[0])),
    degrees(directed(node, peri)), meanFromTrue(directed(peri, r), e)];
}

export function idealElements(definition, epoch, library, forces) {
  const [a, e, inclination, raan, argument, mean] = classical(normalizeOrbitDefinition(definition), epoch, library, forces);
  const motion = Math.sqrt(EARTH_MU / a ** 3) * 86400 / TAU;
  return [epoch, motion, e, inclination, raan, argument, mean, 0, 0, 0];
}

function cartesian([a, e, inclination, raan, argument, mean], frame, epoch, library, forces) {
  const i = inclination * RAD, node = raan * RAD, arg = argument * RAD;
  const nu = trueFromMean(mean * RAD, e), p = a * (1 - e*e);
  const radius = p / (1 + e * Math.cos(nu)), speed = Math.sqrt(EARTH_MU / p);
  const plane = (x, y) => {
    const u = x * Math.cos(arg) - y * Math.sin(arg), v = x * Math.sin(arg) + y * Math.cos(arg);
    return [u * Math.cos(node) - v * Math.cos(i) * Math.sin(node), u * Math.sin(node) + v * Math.cos(i) * Math.cos(node), v * Math.sin(i)];
  };
  let positionKm = plane(radius * Math.cos(nu), radius * Math.sin(nu));
  let velocityKmS = plane(-speed * Math.sin(nu), speed * (e + Math.cos(nu)));
  if (frame==='GCRF'||frame==='EME2000'){
    [positionKm,velocityKmS]=inertialPV(frame,epoch,positionKm,velocityKmS,false);
  } else if (frame === 'ECEF'||frame==='ITRF') {
    const convert=frame==='ITRF'?temeToItrf:temeToEarthFixed;
    const fixed = convert({position:vector(positionKm),velocity:vector(velocityKmS)},epoch,forces,library);
    positionKm = array(fixed.position);
    velocityKmS = array(fixed.velocity);
  }
  return { sourceType: 'cartesian', frame, positionKm, velocityKmS };
}

export function convertOrbitDefinition(input, epoch, library, options) {
  const { sourceType, anomalyType = 'mean', frame = 'TEME' } = options;
  const elements = classical(normalizeOrbitDefinition(input), epoch, library, options.forces);
  if (sourceType === 'cartesian') return cartesian(elements, frame, epoch, library, options.forces);
  const [a, e, inclination, raan, argument, mean] = elements;
  const anomaly = anomalyType === 'true' ? degrees(trueFromMean(mean * RAD, e)) : mean;
  return normalizeOrbitDefinition({ sourceType, inclination, raan, argument, anomaly, anomalyType,
    semiMajorAxisKm: a, eccentricity: e, perigeeKm: a * (1 - e) - RADIUS, apogeeKm: a * (1 + e) - RADIUS });
}
