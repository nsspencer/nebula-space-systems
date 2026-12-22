// Browser-only GLM pipeline. Cache unpacked scans independently per sensor
// so a new scan can be reconciled with old detections across file boundaries.
const SPAN = 20_000;
const RADIUS = 6378.137;

// Read signed storage as unsigned where specified. Fill markers apply to
// packed values before calibration. NetCDF non-finite values arrive as null.
function unpack({ values, unsigned, scale, offset, fill }) {
  if (!Number.isFinite(scale) || !Number.isFinite(offset)) throw Error('Invalid GLM calibration');
  return i => {
    const value = values[i];
    if (!Number.isFinite(value) || value === fill || (unsigned && Number.isFinite(fill) && (value & 65535) === (fill & 65535))) return NaN;
    return (unsigned ? value & 65535 : value) * scale + offset;
  };
}

export function flashRows({ start, lat, lon, quality, first, last, area, energy }) {
  if (!Number.isSafeInteger(start) || !Array.isArray(lat) ||
      [lon, quality, first?.values, last?.values, area?.values, energy?.values].some(a => !Array.isArray(a) || a.length !== lat.length)) {
    throw Error('Incomplete GLM scan');
  }
  const begins = unpack(first), ends = unpack(last), squareMeters = unpack(area), joules = unpack(energy);
  const rows = [];
  for (let i = 0; i < lat.length; i++) {
    if (quality[i] !== 0 || !Number.isFinite(lat[i]) || !Number.isFinite(lon[i]) || Math.abs(lat[i]) > 90 || Math.abs(lon[i]) > 180) continue;
    const a = begins(i), b = ends(i), power = joules(i), m2 = squareMeters(i);
    if (!(a >= -5 && b >= a && b <= SPAN / 1000 + 0.001 && power > 0 && m2 > 0 && Number.isFinite(power) && Number.isFinite(m2))) continue;
    rows.push([start + Math.round(a * 1000), +lat[i].toFixed(4), +lon[i].toFixed(4),
      Math.round((b - a) * 1000), Math.round(m2 / 1e6), Math.round(power * 1e15)]);
  }
  return rows;
}

// Pair overlapping East/West observations once, preferring the nearer imager.
// Preserve detections seen by only one instrument, including during an outage.
export function mergeFlashes(east, west) {
  const ordered = [...east, ...west].sort((a, b) => a[0] - b[0]);
  const eastern = new Set(east);
  const paired = new Set(), omit = new Set();
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i];
    if (paired.has(a) || a[2] > -57 || a[2] < -155) continue;
    let best, score = Infinity;
    for (let j = i + 1; j < ordered.length && ordered[j][0] - a[0] <= 330; j++) {
      const b = ordered[j];
      if (paired.has(b) || eastern.has(a) === eastern.has(b)) continue;
      const km = 111.2 * Math.hypot(b[1] - a[1], (b[2] - a[2]) * Math.cos(a[1] * Math.PI / 180));
      const difference = km + (b[0] - a[0]) / 25;
      if (km <= 22 && difference < score) { best = b; score = difference; }
    }
    if (!best) continue;
    paired.add(a);
    paired.add(best);
    omit.add(eastern.has(a) === (a[2] > -106.2) ? best : a);
  }
  return ordered.filter(row => !omit.has(row));
}

// NOAA geodetic coordinates to the same oblate Earth and east convention used
// by the ground shader. GLM does not report height, so draw at cloud-top level.
export function flashPosition(latitude, longitude) {
  const lat = latitude * Math.PI / 180, lon = longitude * Math.PI / 180;
  const sin = Math.sin(lat), cos = Math.cos(lat);
  const n = 1 / Math.sqrt(1 - 0.00669438 * sin * sin);
  const height = 11 / RADIUS;
  return [(n + height) * cos * Math.cos(lon), (n * 0.99330562 + height) * sin, -(n + height) * cos * Math.sin(lon)];
}

export function flashBuffers(rows) {
  const origin = rows[0]?.[0] ?? 0;
  const positions = new Float32Array(rows.length * 12);
  const properties = new Float32Array(rows.length * 16);
  const corners = new Float32Array(rows.length * 8);
  const indices = new Uint32Array(rows.length * 6);
  for (let i = 0; i < rows.length; i++) {
    const [time, lat, lon, duration, area, energy] = rows[i];
    const position = flashPosition(lat, lon);
    const strength = Math.min(1.28, 0.44 + 0.22 * Math.log10(1 + energy));
    const diameter = Math.min(175, 47 + 3.6 * Math.sqrt(area));
    const attributes = [(time - origin) / 1000, Math.min(0.85, 0.11 + duration * 0.00089), strength, diameter / RADIUS];
    const base = 4 * i;
    for (let j = base; j < base + 4; j++) {
      positions.set(position, 3 * j);
      properties.set(attributes, 4 * j);
    }
    corners.set([-1, -1, 1, -1, 1, 1, -1, 1], 8 * i);
    indices.set([base, base + 1, base + 2, base + 2, base + 3, base], 6 * i);
  }
  return { positions, properties, corners, indices, origin };
}

function updateSensor(previous, starts, scans) {
  const current = new Map();
  for (const scan of scans) current.set(scan.start, flashRows(scan));
  for (const start of starts) {
    if (!current.has(start) && previous.has(start)) current.set(start, previous.get(start));
    if (!current.has(start)) throw Error('Missing GLM scan. Request the full window.');
  }
  if (current.size !== starts.length) throw Error('Invalid GLM inventory');
  return current;
}

export function createFlashFeed() {
  let east = new Map(), west = new Map(), known = '';
  return ({ serverTime, delay, revision, east: e, west: w, scans }) => {
    if (!Number.isFinite(serverTime) || !Number.isFinite(delay) || delay < 0 ||
        !Array.isArray(e) || !Array.isArray(w) || !e.every(Number.isSafeInteger) || !w.every(Number.isSafeInteger)) {
      throw Error('Invalid lightning metadata');
    }
    const key = e.join(',') + '/' + w.join(',');
    if (revision != null && revision !== key) throw Error('Inconsistent GLM revision');
    const result = { serverTime, delay, east: e, west: w, revision: key };
    if (key !== known) {
      // Commit both sides together, including the case where one goes dark.
      const nextEast = updateSensor(east, e, scans?.east ?? []);
      const nextWest = updateSensor(west, w, scans?.west ?? []);
      const rows = mergeFlashes(e.flatMap(t => nextEast.get(t)), w.flatMap(t => nextWest.get(t)));
      result.rows = rows;
      result.geometry = flashBuffers(rows);
      east = nextEast;
      west = nextWest;
      known = key;
    }
    return result;
  };
}

let direct;
export async function directFlashes(revision) {
  direct ??= import('./lightning.mjs').then(m=>m.createLightning());
  return (await direct)(revision);
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const consume = createFlashFeed();
  self.onmessage = async ({ data }) => {
    try {
      const result = consume(data.direct ? await directFlashes(data.revision) : JSON.parse(new TextDecoder().decode(data)));
      const g = result.geometry;
      self.postMessage(result, g ? [g.positions.buffer, g.properties.buffer, g.corners.buffer, g.indices.buffer] : []);
    } catch (error) {
      self.postMessage({ error: error.message });
    }
  };
}
