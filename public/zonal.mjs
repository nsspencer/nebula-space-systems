// Civil Earth-orbit model. The TEME axes at the initial epoch are treated as
// inertial with a fixed pole. Units are km, seconds and unnormalized Jn.
// No drag, tesseral terms, third bodies, maneuvers or radiation pressure.
export const EARTH_MU = 398600.4418;
export const EARTH_RADIUS_KM = 6378.137;
export const ZONAL_LIMIT_MS = Infinity;
const POLAR_SCALE = 1 / (1 - 1 / 298.257223563) ** 2;
// NASA/TP–2016–218956, §7 table 1 and equations 73–83.
// https://ntrs.nasa.gov/citations/20160002944
const J2 = 1.08262999e-3;
const J3 = -2.53215307e-6;

// Position-dependent part of the same model for continuously thrusting
// segments, integrated by DOP853 instead of the unforced symplectic steps.
export function zonalDerivative(state, mode, out) {
  const [x,y,z,vx,vy,vz] = state, r = Math.hypot(x,y,z), s=z/r;
  const ratio = EARTH_RADIUS_KM/r;
  const k2 = mode==='two-body' ? 0 : J2*ratio*ratio;
  const k3 = mode==='j3' ? J3*ratio**3 : 0;
  const legendre = 1.5*(5*s*s-1);
  const scale = EARTH_MU/r**3;
  const radial = scale*(-1 + k2*legendre + k3*2.5*s*(7*s*s-3));
  out[0]=vx; out[1]=vy; out[2]=vz;
  out[3]=radial*x; out[4]=radial*y;
  out[5]=radial*z-scale*r*(3*k2*s+k3*legendre);
}

// Kahan–Li s17odr8b, a symmetric eighth-order composition of Verlet steps.
// Merge adjacent half-drifts. Every stage uses positions in the same frame.
const HALF = [
  0.13020248308889008, 0.5611629817751084, -0.3894749626448473, 0.1588419065551556,
  -0.3959038941332376, 0.1845396409783157, 0.25837438768632204, 0.2950117236093103,
];
const KICK = Float64Array.from([...HALF, -0.6055085338300345, ...HALF.slice().reverse()]);
const DRIFT = KICK.map((weight, i) => (weight + (i ? KICK[i - 1] : 0)) * 0.5);

// Local scalar arithmetic keeps the hot loop allocation-free. Read the
// entire initial state before writing so that stepping in place is safe.
function advance(src, index, dt, j3, dst, offset) {
  let x = src[index], y = src[index + 1], z = src[index + 2];
  let vx = src[index + 3], vy = src[index + 4], vz = src[index + 5];
  for (let i = 0; i < KICK.length; i++) {
    const drift = DRIFT[i] * dt;
    x += vx * drift;
    y += vy * drift;
    z += vz * drift;
    const r = Math.sqrt(x * x + y * y + z * z);
    const inv = 1 / r, s = z * inv, s2 = s * s, ratio = EARTH_RADIUS_KM * inv;
    const k2 = J2 * ratio * ratio, k3 = j3 * ratio * ratio * ratio;
    // Gradient of mu/r * [1 - sum Jn (R/r)^n Pn(z/r)]. The axial
    // derivative of P3 is finite even on the equator (no division by z).
    const p3Prime = 1.5 * (5 * s2 - 1);
    const scale = KICK[i] * dt * EARTH_MU * inv * inv * inv;
    const radial = scale * (-1 + k2 * p3Prime + k3 * 2.5 * s * (7 * s2 - 3));
    vx += radial * x;
    vy += radial * y;
    vz += radial * z - scale * r * (3 * k2 * s + k3 * p3Prime);
  }
  const drift = DRIFT[0] * dt;
  x += vx * drift;
  y += vy * drift;
  z += vz * drift;
  const radius2 = x * x + y * y + z * z * POLAR_SCALE;
  if (!Number.isFinite(radius2) || radius2 <= EARTH_RADIUS_KM ** 2) return false;
  dst[offset] = x;
  dst[offset + 1] = y;
  dst[offset + 2] = z;
  dst[offset + 3] = vx;
  dst[offset + 4] = vy;
  dst[offset + 5] = vz;
  return true;
}

const STEP_MS = 60000;
const BLOCK = 120;
const CHECKPOINTS_PER_PAGE = 256;
const FIELDS = 6;
// Seven days plus a partial leading block covers a rolling weekly event
// search at arbitrary start times. Blocks are allocated only when queried.
const RECENT = 7 * 12 + 1;

// A fixed grid anchored at the osculating epoch makes an arbitrary seek
// identical to forward playback. Keep the boundary states and a few recent
// blocks. Allocate sparse checkpoints on demand (48 bytes every two hours)
// and recycle dense blocks after about 482 KiB per direction.
// A partial step can answer a query but never enters the grid.
function direction(initial, sign, j3) {
  const dt = sign * STEP_MS / 1000;
  const checkpoints = [];
  function checkpoint(i) {
    const page = Math.floor(i / CHECKPOINTS_PER_PAGE);
    const data = checkpoints[page] ??= new Float64Array(CHECKPOINTS_PER_PAGE * FIELDS);
    const start = (i % CHECKPOINTS_PER_PAGE) * FIELDS;
    return data.subarray(start, start + FIELDS);
  }
  checkpoint(0).set(initial);
  let through = 0, stop = Infinity;
  const recent = new Map(), scratch = new Float64Array(FIELDS);
  function block(index) {
    let rows = recent.get(index);
    if (rows) {
      recent.delete(index);
      recent.set(index, rows);
      return rows;
    }
    if (recent.size === RECENT) {
      const oldest = recent.keys().next().value;
      rows = recent.get(oldest);
      recent.delete(oldest);
    } else rows = new Float64Array((BLOCK + 1) * FIELDS);
    // Skip intermediate blocks without retaining their dense state arrays.
    for (let k = Math.min(index, through); k <= index; k++) {
      rows.set(checkpoint(k));
      for (let step = 0; step < BLOCK; step++) {
        const i = step * FIELDS;
        if (!advance(rows, i, dt, j3, rows, i + FIELDS)) {
          // Stop at the first invalid grid point in this direction.
          stop = k * BLOCK + step + 1;
          if (k < index) return null;
          break;
        }
      }
      if (k === through && stop > (k + 1) * BLOCK) {
        checkpoint(++through).set(rows.subarray(BLOCK * FIELDS));
      }
    }
    recent.set(index, rows);
    return rows;
  }
  let active = -1, rows;
  return elapsed => {
    const step = Math.floor(elapsed / STEP_MS);
    if (step >= stop) return null;
    const page = Math.floor(step / BLOCK);
    if (page !== active) {
      rows = block(page);
      active = page;
    }
    if (!rows || step >= stop) return null;
    const i = (step - page * BLOCK) * FIELDS;
    const remainder = elapsed - step * STEP_MS;
    if (!remainder) return unpack(rows, i);
    return advance(rows, i, sign * remainder / 1000, j3, scratch, 0) ? unpack(scratch, 0) : null;
  };
}

function unpack(row, i) {
  return { position: { x: row[i], y: row[i + 1], z: row[i + 2] },
    velocity: { x: row[i + 3], y: row[i + 4], z: row[i + 5] } };
}

export function zonalTrajectory({ position: p, velocity: v }, epoch, mode) {
  if (mode !== 'j2' && mode !== 'j3') throw new Error('Select j2 or j3 for numerical propagation.');
  const initial = new Float64Array([p.x, p.y, p.z, v.x, v.y, v.z]);
  if (!initial.every(Number.isFinite) || !Number.isFinite(epoch) || Math.hypot(p.x, p.y, p.z) <= EARTH_RADIUS_KM) {
    throw new Error('A finite initial state above Earth is required.');
  }
  const j3 = mode === 'j3' ? J3 : 0;
  let forward, backward;
  return time => {
    const elapsed = time - epoch;
    if (!Number.isFinite(time) || Math.abs(time)>8640000000000000) return null;
    if (!elapsed) return unpack(initial, 0);
    if (elapsed > 0) return (forward ??= direction(initial, 1, j3))(elapsed);
    return (backward ??= direction(initial, -1, j3))(-elapsed);
  };
}
