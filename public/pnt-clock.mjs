// Free-running oscillator. Internal units are ns, ppb and seconds (1 ppb = 1 ns/s).
// Public state and stability are seconds and dimensionless fractional frequency.
export const clockDefaults = Object.freeze({
  biasNs: 0, offsetPpb: 0, agingPpbDay: 0,
  phaseSigmaNs: 1, frequencySigmaPpb: 0.02,
  whitePpb: 0.05, walkPpb: 0.0002, tauS: 1, gateS: 1, seed: 17
});
const keys = Object.keys(clockDefaults);

function number(value, name, minimum = -Infinity) {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (!Number.isFinite(n) || n < minimum)
    throw new RangeError(`${name} must be ${minimum === 0 ? 'nonnegative and ' : ''}finite.`);
  return n;
}
function positive(value, name) {
  const n = number(value, name);
  if (n <= 0) throw new RangeError(`${name} must be positive.`);
  return n;
}

export function normalizeClock(raw = {}) {
  const c = {};
  for (const key of keys) {
    const value = raw[key] === undefined ? clockDefaults[key] : raw[key];
    if (key === 'gateS' || key === 'tauS') c[key] = positive(value, key);
    else if (key === 'biasNs' || key === 'offsetPpb' || key === 'agingPpbDay') c[key] = number(value, key);
    else c[key] = number(value, key, 0);
  }
  if (!Number.isInteger(c.seed) || c.seed > 0xffffffff)
    throw new RangeError('Clock seed must be a 32-bit unsigned integer.');
  return c;
}

// Zucca–Tavella two-state diffusion with deterministic aging. Each coefficient
// is specified by its own Allan deviation at the same reference averaging time.
function model(raw) {
  const c = normalizeClock(raw);
  c.aging = c.agingPpbDay / 86400;
  c.white = c.whitePpb * Math.sqrt(c.tauS);
  c.walk = c.walkPpb * Math.sqrt(3 / c.tauS);
  return c;
}

/** Continuous noise intensities for a phase [s] and fractional frequency state. */
export function clockDiffusion(raw) {
  const c = model(raw);
  return {qPhase: c.white ** 2 * 1e-18, qFreq: c.walk ** 2 * 1e-18};
}

function moments(c, t) {
  const root = Math.sqrt(t), walkY = c.walk * root;
  // Frequency includes white FM averaged over the trailing gate. Only the
  // portion of this gate since initialization is correlated with phase error.
  return {
    meanS: (c.biasNs + (c.offsetPpb + c.aging * t / 2) * t) * 1e-9,
    meanY: (c.offsetPpb + c.aging * t) * 1e-9,
    sigmaS: Math.hypot(c.phaseSigmaNs, c.frequencySigmaPpb * t, c.white * root, walkY * t / Math.sqrt(3)) * 1e-9,
    sigmaY: Math.hypot(c.frequencySigmaPpb, c.white / Math.sqrt(c.gateS), walkY) * 1e-9,
    covSY: ((c.frequencySigmaPpb ** 2 + walkY ** 2 / 2) * t
      + c.white ** 2 * Math.min(t / c.gateS, 1)) * 1e-18
  };
}

export function clockStats(raw, t) {
  return moments(model(raw), number(t, 'Elapsed seconds', 0));
}

// Separate reproducible xoshiro128** streams for initial calibration, white
// noise, gate interpolation and random walk. Box–Muller supplies normal pairs.
export function normalStream(seed, stream) {
  let state = seed ^ Math.imul(stream, 0x85ebca6b);
  function word() {
    state = state + 0x9e3779b9 | 0;
    let x = Math.imul(state ^ (state >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return x ^ (x >>> 16);
  }
  let a = word(), b = word(), c = word(), d = word(), spare = null;
  function uniform() {
    const x = Math.imul(b, 5), result = Math.imul((x << 7) | (x >>> 25), 9);
    const shift = b << 9;
    c ^= a; d ^= b; b ^= c; a ^= d; c ^= shift;
    d = (d << 11) | (d >>> 21);
    return ((result >>> 0) + 0.5) / 4294967296;
  }
  return () => {
    if (spare !== null) {
      const z = spare;
      spare = null;
      return z;
    }
    const radius = Math.sqrt(-2 * Math.log(uniform())), angle = 2 * Math.PI * uniform();
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

// Brownian bridges recover the path at t - gateS without changing the phase
// samples when the readout gate changes. A moving index keeps total work O(N).
function gateReadout(times, whitePath, c) {
  const z = normalStream(c.seed, 3);
  let left = -c.gateS, value = Math.sqrt(c.gateS) * z(), next = 0;
  return (i, t) => {
    const lag = t - c.gateS;
    if (lag >= 0 && left < 0) { left = 0; value = 0; }
    while (next <= i && times[next] <= lag) {
      left = times[next];
      value = whitePath[next++];
    }
    if (lag > left) {
      const right = lag < 0 ? 0 : times[next], end = lag < 0 ? 0 : whitePath[next];
      const fraction = (lag - left) / (right - left);
      value += fraction * (end - value) + Math.sqrt(fraction * (right - lag)) * z();
      left = lag;
    }
    return c.white * (whitePath[i] - value) / c.gateS;
  };
}

/** One realization at sorted elapsed seconds, including irregular steps. */
export function clockSeries(raw, times) {
  const c = model(raw), calibration = normalStream(c.seed, 1);
  const x0 = c.phaseSigmaNs * calibration(), y0 = c.frequencySigmaPpb * calibration();
  const white = normalStream(c.seed, 2), walk = normalStream(c.seed, 4);
  const path = new Float64Array(times.length), read = gateReadout(times, path, c);
  const states = new Array(times.length);
  let previous = 0, walkX = 0, walkY = 0, whiteX = 0;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (!Number.isFinite(t) || t < previous)
      throw new RangeError('Clock times must be finite, nonnegative and nondecreasing.');
    const dt = t - previous;
    if (dt > 0) {
      const root = Math.sqrt(dt), dy = c.walk * root * walk();
      // The integral conditional on the walk's endpoints still has variance
      // r dt³ / 12. A trapezoid alone would underestimate phase variance.
      walkX += dt * (walkY + dy / 2 + c.walk * root * walk() / Math.sqrt(12));
      walkY += dy;
      whiteX += root * white();
    }
    path[i] = whiteX;
    const state = moments(c, t);
    state.biasS = state.meanS + (x0 + y0 * t + c.white * whiteX + walkX) * 1e-9;
    state.fractional = state.meanY + (y0 + walkY + read(i, t)) * 1e-9;
    states[i] = state;
    previous = t;
  }
  return states;
}

/** Noise-only Allan deviation at averaging time tau in seconds. */
export function stability(raw, tau) {
  const c = normalizeClock(raw), ratio = Math.sqrt(positive(tau, 'Averaging time') / c.tauS);
  return Math.hypot(c.whitePpb / ratio, c.walkPpb * ratio) * 1e-9;
}

/** Overlapping Allan deviation of uniformly sampled phase in seconds, including drift. */
export function empiricalAllan(biasSeconds, stepS, m = 1) {
  const step = positive(stepS, 'Sample interval');
  if (!Number.isSafeInteger(m) || m < 1) throw new RangeError('Averaging factor must be a positive integer.');
  const count = biasSeconds.length - 2 * m;
  if (count < 1) return null;
  for (let i = 0; i < biasSeconds.length; i++)
    if (!Number.isFinite(biasSeconds[i])) throw new RangeError('Allan deviation requires finite phase samples.');
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const a = biasSeconds[i], b = biasSeconds[i+m], c = biasSeconds[i+2*m];
    sum += ((c - b) - (b - a)) ** 2;
  }
  return Math.sqrt(sum / (2 * count)) / (m * step);
}

// Both bounds are monotone. Never count on accidental cancellation of signed
// systematics. k sigma gives a pointwise margin for each quantity separately.
function budget(c, t, k) {
  const timing = [t, Math.sqrt(t * c.tauS), t * Math.sqrt(t / c.tauS)];
  const frequency = [1, Math.sqrt(c.tauS / c.gateS), Math.sqrt(3 * t / c.tauS)];
  const initial = [c.frequencySigmaPpb, c.whitePpb, c.walkPpb];
  const offset = Math.abs(c.offsetPpb), drift = Math.abs(c.aging) * t;
  function metric(base, prior, coefficients) {
    const noise = initial.map((v, i) => v * coefficients[i]);
    return {base, prior, coefficients, noise, bound: base + k * Math.hypot(prior, ...noise)};
  }
  return [
    metric(Math.abs(c.biasNs) + t * (offset + drift / 2), c.phaseSigmaNs, timing),
    metric(offset + drift, 0, frequency)
  ];
}

/** Conservative holdover and one-variable-at-a-time oscillator sizing. */
export function holdover(raw, {durationS, timeLimitNs = 0, frequencyLimitPpb = 0, k = 3}) {
  const c = model(raw), duration = positive(durationS, 'Holdover duration');
  k = positive(k, 'Confidence multiplier');
  const limits = [number(timeLimitNs, 'Timing limit', 0), number(frequencyLimitPpb, 'Frequency limit', 0)];
  if (!limits.some(Boolean)) throw new RangeError('Set a positive timing or frequency limit.');
  // Decimal GUI limits such as 0.3 and computed 3 × 0.1 represent the same boundary.
  const atLimit = (value, j) => Math.abs(value - limits[j]) <= 4 * Number.EPSILON * limits[j];
  const passes = bounds => bounds.every((b, j) => !limits[j] || b.bound < limits[j] || atLimit(b.bound, j));
  const end = budget(c, duration, k);

  function maximum() {
    const start = budget(c, 0, k);
    const growing = [c.offsetPpb || c.aging || c.frequencySigmaPpb || c.whitePpb || c.walkPpb,
      c.aging || c.walkPpb];
    if (!passes(start) || start.some((b, j) => limits[j] && atLimit(b.bound, j) && growing[j])) return 0;
    if (!limits.some((limit, j) => limit && growing[j])) return null;
    let lo = 0, hi = 1;
    while (passes(budget(c, hi, k))) {
      lo = hi;
      hi *= 2;
      if (!Number.isFinite(hi)) throw new RangeError('Holdover exceeds numeric range.');
    }
    while (true) {
      const t = lo + (hi - lo) / 2;
      if (t === lo || t === hi) return lo;
      if (passes(budget(c, t, k))) lo = t;
      else hi = t;
    }
  }

  function size(i) {
    let capacity = Infinity;
    for (let j = 0; j < limits.length; j++) {
      if (!limits[j]) continue;
      const {base, prior, noise, coefficients} = end[j];
      const residual = (limits[j] - base) / k;
      const fixed = Math.hypot(prior, ...noise.filter((_, index) => index !== i));
      if (residual < fixed && !atLimit(base + k * fixed, j)) return null;
      const available = residual <= fixed ? 0 : Math.sqrt((residual - fixed) * (residual + fixed));
      capacity = Math.min(capacity, available / coefficients[i]);
    }
    return capacity;
  }
  return {
    timeBoundNs: end[0].bound, frequencyBoundPpb: end[1].bound,
    maxHoldS: maximum(), meets: passes(end),
    maxInitialPpb: size(0), maxWhitePpb: size(1), maxWalkPpb: size(2)
  };
}
