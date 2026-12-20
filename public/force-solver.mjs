import { A, C, E3, E5 } from './force-data.mjs';

export const ADVANCED_LIMIT_MS = Infinity;
const SIZE = 10, PAGE = 512, RECENT = 12;
const MIN_RADIUS = 6378.137 + 120;

function vector(a, i) {
  return { x: a[i], y: a[i + 1], z: a[i + 2] };
}

// The quintic interpolant and its derivative share position, velocity and
// acceleration at the accepted endpoints. Interpolation never advances the
// integrator, even if an event solver queries the same interval repeatedly.
function interpolate(a, i, b, j, elapsed, sign, outgoing) {
  const h = sign * (b[j] - a[i]);
  const u = sign * (elapsed - a[i]) / h;
  const state = { position: {}, velocity: {} };
  let axis=0;
  for (const key of ['x', 'y', 'z']) {
    const p = a[++i], v = h * a[i + 3], w = 0.5 * h * h * (outgoing ? outgoing[axis++] : a[i + 6]);
    const end = b[++j] - p - v - w;
    const slope = h * b[j + 3] - v - 2 * w;
    const curvature = 0.5 * h * h * b[j + 6] - w;
    const c = 10 * end - 4 * slope + curvature;
    const d = -15 * end + 7 * slope - 2 * curvature;
    const e = 6 * end - 3 * slope + curvature;
    state.position[key] = p + u * (v + u * (w + u * (c + u * (d + u * e))));
    state.velocity[key] = (v + u * (2 * w + u * (3 * c + u * (4 * d + u * 5 * e)))) / h;
  }
  return state;
}

// Explicit DOP853 advancing stages with the embedded 5th/3rd order error
// estimator. State units km and km/s. All force calls use absolute UTC ms.
function integrate(initial, epoch, sign, derivative, options) {
  const {rtol, maxStepSeconds, drag, extrapolateDrag, stopSeconds, arcDays}=options;
  const k = Array.from({ length: 13 }, () => new Float64Array(6));
  const y = new Float64Array(initial), trial = new Float64Array(6);
  const limitSeconds = stopSeconds ?? (arcDays ?? Infinity) * 86400;
  let elapsed = 0, next = maxStepSeconds, count = 0, stop = Infinity;
  let block = new Float64Array((PAGE + 1) * SIZE), current = 0;
  function store() {
    const i = count++ * SIZE;
    block[i] = elapsed;
    block.set(y, i + 1);
    block[i + 7] = k[0][3];
    block[i + 8] = k[0][4];
    block[i + 9] = k[0][5];
  }
  let light = derivative(sign < 0 && epoch % 86400000 === 0 ? epoch - 0.01 : epoch, y, k[0]);
  store();

  // A page starts on the last accepted point of its predecessor. At a
  // weather change that point carries the left-hand acceleration for dense
  // interpolation but k[0] holds the right-hand derivative for the next step.
  // Preserve both, the next adaptive step and the illumination at restart.
  const checkpoint = () => ({elapsed, next, light, slope:k[0].slice(),
    point:block.slice((count-1)*SIZE, count*SIZE)});
  const anchors = [checkpoint()], recent = new Map();
  // A date change is continuous in position and velocity, but not in
  // acceleration. Keep the outgoing acceleration separately only at those
  // knots. The incoming acceleration belongs to the preceding polynomial.
  // Elapsed seconds are common to both pages if this knot is an anchor.
  let dayStarts;
  function move(index) {
    const saved = checkpoint();
    if (index === anchors.length) anchors.push(saved);
    recent.set(current, {block, count, saved});
    current = index;
    const hit = recent.get(index);
    const entry = hit?.saved ?? anchors[index];
    if (hit) {
      recent.delete(index);
      block = hit.block;
      count = hit.count;
    } else {
      if (recent.size >= RECENT) {
        const oldest = recent.keys().next().value;
        block = recent.get(oldest).block;
        recent.delete(oldest);
      } else block = new Float64Array((PAGE + 1) * SIZE);
      block.set(entry.point);
      count = 1;
    }
    ({elapsed, next, light} = entry);
    y.set(entry.point.subarray(1,7));
    k[0].set(entry.slope);
  }
  function step() {
    const r = Math.hypot(y[0], y[1], y[2]);
    // Limit the arc per interpolated segment near perigee. The step is
    // independent of the requested output cadence and timeline position.
    // A finite-thrust arc ends exactly at cutoff, including its final
    // integration stage. Never sample a changing mass beyond the burn.
    const remaining = limitSeconds - elapsed;
    const time = epoch + sign * elapsed * 1000;
    const midnight = (sign > 0 ? Math.floor(time / 86400000) + 1 : Math.ceil(time / 86400000) - 1) * 86400000;
    const untilMidnight = (midnight - time) / 1000;
    // A fast periapsis needs shorter dense-output segments even when the
    // integrator's endpoint error is small. v²r/μ is 1 for a circular orbit.
    const speedRatio = (y[3]**2 + y[4]**2 + y[5]**2)*r/398600.4418;
    const arc = 0.085 / (1 + 1.8*Math.max(0,speedRatio-1.05));
    let h = sign * Math.min(next, maxStepSeconds, arc * Math.sqrt(r ** 3 / 398600.4418), remaining, Math.abs(untilMidnight));
    // An eccentric orbit can traverse the entire 50 km upper-atmosphere
    // blend inside one accepted step. Resolve its edges on both passes.
    // Include the polar/equatorial radius difference in the crossing test.
    if (drag && !extrapolateDrag && r > 6300 && r < 9000) {
      const radial = Math.abs((y[0]*y[3]+y[1]*y[4]+y[2]*y[5])/r);
      const speed = radial + 0.03 + 0.006*Math.abs(h);
      const reach = speed*Math.abs(h);
      if (r+reach > 7356 && r-reach < 7429) h = sign*Math.min(Math.abs(h), 4/speed);
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      let range = 0, lastLight;
      for (let s = 1; s <= 12; s++) {
        const row = A[s];
        trial.set(y);
        for (let n = 0; n < s; n++) {
          const weight = row[n] * h;
          if (!weight) continue;
          const source = k[n];
          for (let j = 0; j < 6; j++) trial[j] += weight * source[j];
        }
        // Approach midnight on the current side of any daily Ap/F10.7 step.
        const t = C[s] === 1 && h === untilMidnight ? midnight - sign * 0.01 : time + 1000 * C[s] * h;
        lastLight = derivative(t, trial, k[s]);
        range = Math.max(range, Math.abs(lastLight - light));
      }
      // SRP is small enough to escape the ordinary local error estimate
      // when a long step crosses a penumbra. Resolve that forcing explicitly.
      if (range > 1e-7 && Math.abs(h) > 0.5) { h = sign * Math.max(0.5, Math.abs(h) / 4); continue; }
      let d3 = 0, d5 = 0;
      for (let j = 0; j < 6; j++) {
        let a = 0, b = 0;
        for (let s = 0; s < 12; s++) {
          a += E3[s] * k[s][j];
          b += E5[s] * k[s][j];
        }
        const scale = rtol * (Math.max(Math.abs(y[j]), Math.abs(trial[j])) + (j < 3 ? 1 : 0.001));
        d3 += (a / scale) ** 2;
        d5 += (b / scale) ** 2;
      }
      const error = d5 ? Math.abs(h) * d5 / Math.sqrt(6 * (d5 + 0.01 * d3)) : 0;
      if (!Number.isFinite(d5 + d3 + error)) throw new RangeError('Invalid numerical force evaluation.');
      const factor = Math.max(0.2, Math.min(4, 0.9 * error ** (-1 / 8)));
      if (error <= 1) {
        if (Math.hypot(trial[0], trial[1], trial[2]) <= MIN_RADIUS) {
          stop = elapsed;
          return;
        }
        const reached = Math.abs(h) === remaining ? limitSeconds :
          h === untilMidnight ? Math.abs(midnight - epoch) / 1000 : elapsed + Math.abs(h);
        if (!(reached > elapsed)) throw new RangeError('The numerical step is below the time resolution.');
        elapsed = reached;
        next = Math.abs(h) * factor;
        y.set(trial);
        k[0].set(k[12]);
        store();
        light = lastLight;
        if (h === untilMidnight) {
          light = derivative(midnight + sign * 0.01, y, k[0]);
          (dayStarts ??= new Map()).set(elapsed,k[0].slice(3));
        }
        return;
      }
      h *= factor;
      if (Math.abs(h) < 0.00001) break;
    }
    throw new RangeError('The numerical solver could not meet the selected tolerance.');
  }
  return (target,endpoint) => {
    if (target > stop) return null;
    // Jump directly to the closest prior checkpoint for a seek, then
    // regenerate at most one dense page for any previously visited time.
    if (target < block[0] || target > elapsed && current+1 < anchors.length && target >= anchors[current+1].elapsed) {
      let a = 0, b = anchors.length;
      while (b > a+1) {
        const mid = Math.floor((a+b)/2);
        if (anchors[mid].elapsed <= target) a = mid;
        else b = mid;
      }
      if (a !== current) move(a);
    }
    while (elapsed < target) {
      if (count > PAGE) move(current+1);
      else step();
      if (target > stop) return null;
    }
    if (target === block[0]) return { position: vector(block, 1), velocity: vector(block, 4) };
    let low = 0, high = count - 1;
    while (high > low + 1) {
      const mid = (low + high) >>> 1;
      if (block[mid * SIZE] < target) low = mid;
      else high = mid;
    }
    const i = low * SIZE, j = high * SIZE;
    if (target === block[j]) return { position: vector(block, j + 1), velocity: vector(block, j + 4) };
    if(endpoint){
      // Dense interpolation is appropriate for display. Reusing its velocity
      // as an initial condition can accumulate along-track error after a burn.
      // Integrate ONLY the final fractional step in a private branch. The main
      // solution, stored derivatives, anchors and query order stay unchanged.
      const offset=block[i],dt=target-offset;
      const branch=integrate(block.subarray(i+1,i+7),epoch+sign*offset*1000,sign,derivative,
        {...options,stopSeconds:dt});
      return branch(dt);
    }
    return interpolate(block, i, block, j, target, sign,dayStarts?.get(block[i]));
  };
}

export function solveTrajectory(initial, epoch, derivative, options) {
  let before, after;
  const limit=options.arcDays ? options.arcDays * 86400000 : ADVANCED_LIMIT_MS;
  return (time,request) => {
    const offset = time - epoch;
    if (!Number.isFinite(time) || Math.abs(time)>8640000000000000 || Math.abs(offset) > limit) return null;
    if (options.stopSeconds && (offset < 0 || offset / 1000 > options.stopSeconds)) return null;
    if (offset === 0) return { position: vector(initial, 0), velocity: vector(initial, 3) };
    if (offset < 0) return (before ??= integrate(initial, epoch, -1, derivative, options))(-offset / 1000,request?.endpoint===true);
    return (after ??= integrate(initial, epoch, 1, derivative, options))(offset / 1000,request?.endpoint===true);
  };
}
