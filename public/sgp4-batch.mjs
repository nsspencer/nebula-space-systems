// Keep the batch runtime in the catalog worker. The current time is shared by
// all heads. Individual past and future samples still go through scalar SGP4.
export function preloadRuntime() {
  return Promise.all([
      import('/vendor/sgp4/wasm-build/base-release/index.js'),
      import('/vendor/sgp4/dist/wasm/runtimes/single-thread-runtime.js'),
      import('/vendor/sgp4/dist/wasm/bulk-propagator.js'),
      import('/vendor/sgp4/dist/wasm/calculators/eci-base-calculator.js'),
      import('/vendor/sgp4/dist/ext.js'),
    ]);
}
export async function loadRuntime() {
  const [{ default: module }, { createSingleThreadRuntimeFromModule }, { BulkPropagator }, { EciBaseCalculator }, { jday }] =
    await preloadRuntime();
  const runtime = await createSingleThreadRuntimeFromModule(await module());
  return { runtime, BulkPropagator, EciBaseCalculator, jday };
}

// Only low-eccentricity orbits with periods above 11 hours qualify. Use
// four nearby SGP4 samples so the position and velocity remain continuous.
// All four slots are refreshed on large clock jumps and catalog replacement.
function slowOrbits(propagator, jday) {
  const step = 20000;
  const slots = Array.from({ length: 4 }, () => ({}));
  let a, b, c, d;
  function knot(t) {
    const slot = slots[((t / step) % 4 + 4) % 4];
    if (slot.time === t) return slot;
    const date = new Date(t);
    propagator.setDates([date]);
    propagator.run({});
    const state = propagator.getRawOutput().eci;
    // WASM owns the output only until the next run.
    for (const field of ['position', 'velocity', 'error']) {
      if (slot[field]) slot[field].set(state[field]);
      else slot[field] = state[field].slice();
    }
    slot.time = t;
    slot.jd = jday(date);
    return slot;
  }
  function component(field, i) {
    return a.weight * a[field][i] + b.weight * b[field][i] + c.weight * c[field][i] + d.weight * d[field][i];
  }
  return {
    update(time, jd) {
      const start = Math.floor(time / step) * step;
      a = knot(start - step);
      b = knot(start);
      c = knot(start + step);
      d = knot(start + 2 * step);
      // Use the Julian dates actually passed to WASM. Rounding to a fixed
      // number of seconds here can introduce centimetres of apparent motion.
      for (const x of slots) {
        x.weight = 1;
        for (const y of slots) if (x !== y) x.weight *= (jd - y.jd) / (x.jd - y.jd);
      }
    },
    read(i, result) {
      if (a.error[i] || b.error[i] || c.error[i] || d.error[i]) return false;
      const j = i * 3;
      result.position.x = component('position', j);
      result.position.y = component('position', j + 1);
      result.position.z = component('position', j + 2);
      result.velocity.x = component('velocity', j);
      result.velocity.y = component('velocity', j + 1);
      result.velocity.z = component('velocity', j + 2);
      return Number.isFinite(result.position.x);
    },
  };
}

export function catalogPropagator(scalar, load = loadRuntime, warn = console.warn) {
  let engine, bulk, distant, slow, disabled = false;
  let julian, state;
  // Calls in look() and orbitalSnapshot() consume this value synchronously.
  // Reuse it instead of allocating 33,000 position/velocity pairs each time.
  const sample = { position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } };
  const library = {
    ...scalar,
    sgp4(record, minutes) {
      if (record.custom || minutes !== (julian - record.jdsatepoch) * 1440) return scalar.sgp4(record, minutes);
      const index = record.batchIndex;
      if (index < 0) return slow.read(-1 - index, sample) ? sample : scalar.sgp4(record, minutes);
      const j = 3 * index;
      const { position: p, velocity: v, error } = state;
      if (error[index] !== 0 || !Number.isFinite(p[j])) return scalar.sgp4(record, minutes);
      sample.position.x = p[j];
      sample.position.y = p[j + 1];
      sample.position.z = p[j + 2];
      sample.velocity.x = v[j];
      sample.velocity.y = v[j + 1];
      sample.velocity.z = v[j + 2];
      return sample;
    },
  };

  function clear() {
    state = slow = undefined;
    bulk?.dispose();
    distant?.dispose();
    distant = undefined;
    bulk = undefined;
  }
  function allocate(count) {
    return new engine.BulkPropagator({ runtime: engine.runtime, satRecsCount: count,
      datesCount: 1, calculators: [new engine.EciBaseCalculator()] });
  }
  function dispose() {
    clear();
    engine?.runtime.dispose();
    engine = undefined;
  }
  function fallback(error) {
    disabled = true;
    try { dispose(); } catch { /* A trapped module can no longer free its own heap. */ }
    warn('Using JavaScript SGP4 for this worker.', error);
  }
  return {
    get mode() { return bulk || distant ? 'wasm' : 'js'; },
    async initialize() {
      if (disabled || engine) return;
      try { engine = await load(); } catch (error) { fallback(error); }
    },
    setCatalog(catalog) {
      if (disabled || !engine) return;
      try {
        clear();
        if (!catalog.size) return;
        const records = [], distantRecords = [];
        for (const { satrec } of catalog.values()) {
          // Scenario trajectories are resolved by stateAt. Keep the WASM
          // input restricted to the ordinary initialized SGP4 records.
          if (satrec.custom) continue;
          if (satrec.no < 0.0092 && satrec.ecco < 0.05) {
            satrec.batchIndex = -1 - distantRecords.length;
            distantRecords.push(satrec);
          } else {
            satrec.batchIndex = records.length;
            records.push(satrec);
          }
        }
        if (records.length) {
          bulk = allocate(records.length);
          bulk.setSatRecs(records);
        }
        if (distantRecords.length) {
          distant = allocate(distantRecords.length);
          distant.setSatRecs(distantRecords);
          slow = slowOrbits(distant, engine.jday);
        }
      } catch (error) { fallback(error); }
    },
    at(time) {
      if ((!bulk && !slow) || !Number.isInteger(time)) return scalar;
      try {
        julian = time / 86400000 + 2440587.5;
        slow?.update(time, julian);
        if (bulk) {
          bulk.setDates([new Date(time)]);
          bulk.run({});
          state = bulk.getRawOutput().eci;
        }
        return library;
      } catch (error) {
        fallback(error);
        return scalar;
      }
    },
    dispose,
  };
}
