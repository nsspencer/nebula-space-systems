// Direct clock comparison and software time correction. All calculations use
// elapsed SI seconds, fractional frequency and ECEF metres. See PNT-TRANSFER.md.
import {clockDiffusion, normalStream, normalizeClock} from './pnt-clock.mjs';
import {earthOccluded, gnssLocalFrame} from './pnt-gnss.mjs';

const C = 299792458, OMEGA = 7.2921151467e-5;
export const transferDefaults = Object.freeze({
  mode: 'two-way', intervalS: 60, turnaroundMs: 1,
  timestampSigmaNs: 1, pathBiasNs: 0, pathSigmaNs: 1,
  asymmetryNs: 0, asymmetrySigmaNs: 1, minElevationDeg: 0,
  outageStartS: 0, outageDurationS: 0, seed: 43
});

export function normalizeTransfer(raw = {}) {
  const result = {};
  for (const [key, fallback] of Object.entries(transferDefaults)) {
    const value = raw[key] === undefined ? fallback : raw[key];
    if (key === 'mode') {
      if (value !== 'one-way' && value !== 'two-way')
        throw new RangeError('Choose one-way or two-way time transfer.');
      result.mode = value;
      continue;
    }
    const n = typeof value === 'string' && value.trim() ? Number(value) : value;
    const signed = key === 'pathBiasNs' || key === 'asymmetryNs' || key === 'minElevationDeg';
    if (!Number.isFinite(n) || (!signed && n < 0) ||
        (key === 'intervalS' && n === 0) || (key === 'minElevationDeg' && Math.abs(n) > 90) ||
        (key === 'seed' && (!Number.isInteger(n) || n > 0xffffffff)))
      throw new RangeError(`Invalid time transfer setting ${key}.`);
    result[key] = n;
  }
  return result;
}

const vector = v => v?.length === 3 && v.every(Number.isFinite);
const valid = s => vector(s?.position) && vector(s.velocity) && Math.hypot(...s.position) > 0;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const at = (s, dt) => s.position.map((x, i) => x + dt * s.velocity[i]);

function aboveMask(p, q, range, mask) {
  const {heightM, up} = gnssLocalFrame(p);
  // Orbital crosslinks routinely look below the local horizontal.
  if (heightM > 20000) return true;
  const vertical = up[0]*(q[0]-p[0]) + up[1]*(q[1]-p[1]) + up[2]*(q[2]-p[2]);
  return vertical >= range * (mask - 1e-12);
}

// Solve backwards from reception. Rotate the transmitter at emission into
// reception-time ECEF. Linear motion is local to each short exchange.
function leg(tx, rx, receiveOffset, mask) {
  const p = at(rx, receiveOffset);
  let delay = 0;
  for (let i = 0; i < 10; i++) {
    const [x,y,z] = at(tx, receiveOffset - delay);
    const c = Math.cos(OMEGA * delay), s = Math.sin(OMEGA * delay);
    const q = [c*x + s*y, c*y - s*x, z], range = distance(p, q);
    const next = range / C;
    if (Math.abs(next - delay) <= 1e-15)
      return {delay: next, visible: range === 0 || (!earthOccluded(p, q) &&
        aboveMask(p, q, range, mask) && aboveMask(q, p, range, mask))};
    delay = next;
  }
  throw new RangeError('Check time transfer positions and velocities in metres and metres per second.');
}

function geometry(local, ref, turn, mask) {
  if (!valid(local) || !valid(ref))
    return {visible: false, rangeM: null, forwardS: null, reverseS: null};
  const reverse = turn === null ? null : leg(local, ref, 0, mask);
  const forward = leg(ref, local, reverse ? -reverse.delay - turn : 0, mask);
  return {
    visible: forward.visible && (reverse?.visible ?? true),
    rangeM: distance(local.position, ref.position),
    forwardS: forward.delay, reverseS: reverse?.delay ?? null
  };
}

function oscillator(raw) {
  const c = normalizeClock(raw), {qPhase, qFreq} = clockDiffusion(c);
  return {qPhase, qFreq, gateVariance: qPhase / c.gateS, aging: c.agingPpbDay * 1e-9 / 86400,
    y0: c.offsetPpb * 1e-9, variance: (c.frequencySigmaPpb * 1e-9) ** 2};
}

function pathModel(c) {
  const z = normalStream(c.seed, 5);
  // Calibration is drawn once. Keep its variance outside the averaging filter.
  const common = (c.pathBiasNs + c.pathSigmaNs * z()) * 1e-9;
  const half = (c.asymmetryNs + c.asymmetrySigmaNs * z()) * 0.5e-9;
  const two = c.mode === 'two-way';
  return {
    turn: two ? c.turnaroundMs / 1000 : null,
    forward: common + half, reverse: common - half,
    floor: Math.hypot(two ? 0 : c.pathSigmaNs, c.asymmetrySigmaNs / 2) * 1e-9,
    variance: (two ? 1 : 2) * (c.timestampSigmaNs * 1e-9) ** 2
  };
}

function exchange(t, link, path, local, ref, noise, a, b) {
  const two = path.turn !== null;
  // Event offsets from the row epoch. The final reception occurs at t.
  const d3 = two ? -link.reverseS : 0, d2 = two ? d3 - path.turn : 0;
  const d1 = d2 - link.forwardS;
  const stamp = (clock, dt, aging) =>
    dt + clock.biasS + dt * (clock.fractional + 0.5 * dt * aging);
  const t1 = stamp(ref, d1, b.aging) + noise[0];
  const t2 = stamp(local, d2, a.aging) + noise[1] + path.forward;
  const t3 = two ? stamp(local, d3, a.aging) + noise[2] : null;
  const t4 = two ? ref.biasS + noise[3] + path.reverse : null;
  const stamps = {
    t1S: t + t1, t2S: t + t2, t3S: two ? t + t3 : null, t4S: two ? t + t4 : null,
    t1OffsetS: t1, t2OffsetS: t2, t3OffsetS: t3, t4OffsetS: t4
  };
  // Difference offsets before adding t, preserving precision on long runs.
  const forward = t2 - t1 - link.forwardS;
  const observableS = two ? (forward - (t4 - t3 - link.reverseS)) / 2 : forward;
  const scale = two ? 0.5 : 1;
  const h = [1, scale * (d2 + d3), -scale * d1];
  const aging = 0.5 * scale * ((d2*d2 + d3*d3) * a.aging - d1*d1 * b.aging);
  return {stamps, observableS, h, aging};
}

// Track local minus reference phase plus both slow rates. A single relative
// rate would lose the reference drift over the one-way propagation time.
function predict(f, dt, a, b) {
  const {x, p} = f, d2 = dt * dt;
  x[0] += dt * (x[1] - x[2]) + d2 * (a.aging - b.aging) / 2;
  x[1] += dt * a.aging;
  x[2] += dt * b.aging;
  p[0][0] += 2 * dt * (p[0][1] - p[0][2]) + d2 * (p[1][1] + p[2][2] - 2*p[1][2])
    + dt * (a.qPhase + b.qPhase) + dt * d2 * (a.qFreq + b.qFreq) / 3;
  p[1][0] = p[0][1] += dt * (p[1][1] - p[1][2]) + d2 * a.qFreq / 2;
  p[2][0] = p[0][2] += dt * (p[1][2] - p[2][2]) - d2 * b.qFreq / 2;
  p[1][1] += dt * a.qFreq;
  p[2][2] += dt * b.qFreq;
}

function correct(f, t, obs, a, b, path) {
  const {h, observableS, aging} = obs;
  const yL = f ? f.x[1] : a.y0 + a.aging * t;
  const yR = f ? f.x[2] : b.y0 + b.aging * t;
  const measuredS = observableS - aging - h[1] * yL - h[2] * yR;
  const r = path.variance + h[1]**2 * a.gateVariance + h[2]**2 * b.gateVariance;
  const measurementSigmaS = Math.sqrt(r + path.floor ** 2);
  if (!f) {
    // Diffuse initial phase. Frequency priors are oscillator specifications.
    const u = a.variance + t * a.qFreq, v = b.variance + t * b.qFreq;
    const p = [[r + h[1]**2 * u + h[2]**2 * v, -h[1]*u, -h[2]*v],
      [-h[1]*u, u, 0], [-h[2]*v, 0, v]];
    return {x: [measuredS, yL, yR], p, measuredS, measurementSigmaS, innovationS: null};
  }
  const {x, p} = f, innovationS = measuredS - x[0];
  const dot = (u, v) => u[0]*v[0] + u[1]*v[1] + u[2]*v[2];
  const ph = p.map(row => dot(row, h)), s = r + dot(ph, h);
  const k = s > 0 ? ph.map(v => v / s) : [1, 0, 0];
  for (let i = 0; i < 3; i++) x[i] += k[i] * innovationS;
  // Joseph covariance update keeps a small timing variance after long gaps.
  const m = k.map((gain, i) => h.map((v, j) => Number(i === j) - gain * v));
  const mp = m.map(row => p.map(col => dot(row, col)));
  for (let i = 0; i < 3; i++) for (let j = i; j < 3; j++)
    p[i][j] = p[j][i] = dot(mp[i], m[j]) + k[i] * k[j] * r;
  return {x, p, measuredS, measurementSigmaS, innovationS};
}

/** Pass two ECEF state readers for a physical link, or neither for the lab.
 *  Each row uses the latest exchange available at its epoch. */
export function transferSeries(raw, times, localTruth, refTruth, localState = null, refState = null,
                               localClock = {}, refClock = {}) {
  const c = normalizeTransfer(raw), path = pathModel(c);
  if (times.length !== localTruth.length || times.length !== refTruth.length)
    throw new RangeError('Supply one local and reference clock sample per epoch.');
  const lab = localState == null && refState == null;
  if (!lab && (typeof localState !== 'function' || typeof refState !== 'function'))
    throw new TypeError('Choose both time transfer endpoints or a co-located lab.');
  const a = oscillator(localClock), b = oscillator(refClock);
  const mask = Math.sin(c.minElevationDeg * Math.PI / 180);
  const bench = {visible: true, rangeM: 0, forwardS: 0, reverseS: path.turn === null ? null : 0};
  const random = normalStream(c.seed, 6);
  let f = null, last = null, next = times[0];
  const rows = new Array(times.length);
  for (let i = 0; i < times.length; i++) {
    const t = times[i], local = localTruth[i], ref = refTruth[i];
    if (!Number.isFinite(t) || t < 0 || (i && t <= times[i-1]))
      throw new RangeError('Transfer times must be finite, nonnegative and increasing.');
    if (![local?.biasS, local?.fractional, ref?.biasS, ref?.fractional].every(Number.isFinite))
      throw new RangeError('Time transfer requires finite clock phase and frequency samples.');
    if (f) predict(f, t - times[i-1], a, b);
    const link = lab ? bench : geometry(localState(t), refState(t), path.turn, mask);
    const tolerance = 8 * Number.EPSILON * Math.max(1, t);
    // Decimal schedule boundaries such as 0.1 + 0.2 must include the same
    // epochs as their directly sampled counterparts.
    const outage = t + tolerance >= c.outageStartS && t + tolerance < c.outageStartS + c.outageDurationS;
    const attempted = t + tolerance >= next, updated = attempted && link.visible && !outage;
    let obs = null;
    if (attempted) {
      const slot = Math.floor((t - times[0] + tolerance) / c.intervalS);
      next = times[0] + (slot + 1) * c.intervalS;
      // Keep a common timestamp-noise history across outage and mode trades.
      const noise = Array.from({length: 4}, () => random() * c.timestampSigmaNs * 1e-9);
      if (updated) {
        obs = exchange(t, link, path, local, ref, noise, a, b);
        f = correct(f, t, obs, a, b, path);
        last = t;
      }
    }
    const status = updated ? 'sync' : outage ? 'outage' : !link.visible ? 'blocked' : f ? 'tracking' : 'waiting';
    const rawS = local.biasS - ref.biasS, rawY = local.fractional - ref.fractional;
    const estimateS = f?.x[0] ?? null, estimateY = f ? f.x[1] - f.x[2] : null;
    const p = f?.p;
    rows[i] = {
      t, ...link, attempted, updated, status, outage, initialized: !!f,
      holding: !!f && (outage || !link.visible), ageS: f ? t - last : null,
      rawS, rawY, estimateS, estimateY,
      correctedS: f ? rawS - estimateS : null, correctedY: f ? rawY - estimateY : null,
      sigmaS: f ? Math.sqrt(Math.max(0, p[0][0]) + path.floor**2) : null,
      sigmaY: f ? Math.sqrt(Math.max(0, p[1][1]+p[2][2]-2*p[1][2]) + a.gateVariance + b.gateVariance) : null,
      covSY: f ? p[0][1] - p[0][2] : null,
      stamps: obs?.stamps ?? null, observableS: obs?.observableS ?? null,
      measuredS: updated ? f.measuredS : null, innovationS: updated ? f.innovationS : null,
      measurementSigmaS: updated ? f.measurementSigmaS : null, calibratedSigmaS: path.floor
    };
  }
  return rows;
}
