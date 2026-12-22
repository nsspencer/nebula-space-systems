// NOAA GOES GLM Level 2 flash centroids. Fetch only while the orbit view is
// active, sharing one short window between all browsers on the LAN.
const SPAN = 20_000;
const DELAY = 75_000;
const WINDOW = DELAY + SPAN;
const pad = (n, digits = 2) => String(n).padStart(digits, '0');
const bucket = id => `https://noaa-goes${id}.s3.amazonaws.com/`;

function granulePrefix(id, time) {
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const day = pad(Math.floor((time - Date.UTC(year, 0, 1)) / 86400000) + 1, 3);
  const hour = pad(date.getUTCHours());
  const path = `GLM-L2-LCFA/${year}/${day}/${hour}/`;
  const start = `${year}${day}${hour}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}0`;
  return `${path}OR_GLM-L2-LCFA_G${id}_s${start}_`;
}

async function download(url, limit) {
  const response = await fetch(url, { signal: AbortSignal.timeout(6500), redirect: 'error',credentials:'omit',referrerPolicy:'no-referrer' });
  if (!response.ok || Number(response.headers.get('content-length')) > limit) throw Error('GLM download unavailable');
  const pieces = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > limit) throw Error('Unexpected GLM response size');
    pieces.push(chunk);
  }
  const bytes=new Uint8Array(length);
  let offset=0;
  for(const piece of pieces){bytes.set(piece,offset);offset+=piece.length;}
  return bytes;
}

// Extract only NOAA's NetCDF columns and packing metadata. Keep all rows,
// including poor quality and missing observations. Each browser applies the
// quality checks, unit conversions and East/West association independently.
function column(file, name) {
  const data = file.get(name);
  const attrs = data.attrs;
  return {
    values: Array.from(data.value),
    unsigned: attrs._Unsigned?.value === 'true',
    scale: Number(attrs.scale_factor?.value ?? 1),
    offset: Number(attrs.add_offset?.value ?? 0),
    fill: Number(attrs._FillValue?.value ?? NaN),
  };
}

export async function decodeFlashes(bytes, id, start) {
  if (bytes.length < 8 || new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getBigUint64(0) !== 0x894844460d0a1a0an) throw Error('Invalid GLM file');
  const { default: h5 } = await import('h5wasm');
  const { FS } = await h5.ready;
  // Use the isolated in-memory filesystem. All HDF5 operations below are synchronous.
  const filename = '/lightning.nc';
  FS.writeFile(filename, bytes);
  let file;
  try {
    file = new h5.File(filename, 'r');
    if (file.attrs.platform_ID.value !== 'G' + id || Date.parse(file.attrs.time_coverage_start.value) !== start ||
        Date.parse(file.attrs.time_coverage_end.value) !== start + SPAN) throw Error('Unexpected GLM interval');
    const granule = {
      start,
      lat: Array.from(file.get('flash_lat').value),
      lon: Array.from(file.get('flash_lon').value),
      quality: Array.from(file.get('flash_quality_flag').value),
      first: column(file, 'flash_time_offset_of_first_event'),
      last: column(file, 'flash_time_offset_of_last_event'),
      area: column(file, 'flash_area'),
      energy: column(file, 'flash_energy'),
    };
    if ([granule.lon, granule.quality, granule.first.values, granule.last.values, granule.area.values,
      granule.energy.values].some(values => values.length !== granule.lat.length)) throw Error('Incomplete GLM granule');
    return granule;
  } finally {
    file?.close();
    FS.unlink(filename);
  }
}

async function collect(id, starts, cache) {
  const needed = starts.filter(t => !cache.has(t));
  if (!needed.length) return;
  // Object keys sort chronologically even across UTC day and year boundaries.
  const listing = new URL(bucket(id));
  listing.search = new URLSearchParams({ 'list-type': '2', prefix: 'GLM-L2-LCFA/',
    'start-after': granulePrefix(id, needed[0]), 'max-keys': '12' });
  const xml = new TextDecoder().decode(await download(listing, 75000));
  const keys = [...xml.matchAll(/<Key>(GLM-L2-LCFA\/[0-9/]+\/OR_GLM-L2-LCFA_G\d{2}_s\d{14}_e\d{14}_c\d{14}\.nc)<\/Key>/g)].map(m => m[1]);
  const queue = needed.reverse().map(start => ({ start, key: keys.find(k => k.startsWith(granulePrefix(id, start))) }))
    .filter(entry => entry.key);
  async function drain() {
    while (queue.length) {
      const { start, key } = queue.shift();
      try {
        const granule = await decodeFlashes(await download(bucket(id) + key, 12 * 1024 * 1024), id, start);
        cache.set(start, granule);
      } catch (error) {
        console.warn(`GOES-${id} flash data unavailable: ${error.message}`);
      }
    }
  }
  await Promise.all([drain(), drain()]);
}

// Send a complete inventory plus only the new immutable 20-second scans.
// A browser missing its previous inventory can request the full window.
export function lightningDelta(east, west, known = '') {
  const times = map => [...map.keys()].sort((a, b) => a - b);
  const a = times(east), b = times(west);
  const revision = a.join(',') + '/' + b.join(',');
  const snapshot = { revision, east: a, west: b };
  if (revision !== known) {
    const [e = '', w = ''] = (known ?? '').split('/');
    function missing(map, starts, cached) {
      const sent = new Set(cached.split(','));
      return starts.filter(t => !sent.has(String(t))).map(t => map.get(t));
    }
    snapshot.scans = { east: missing(east, a, e), west: missing(west, b, w) };
  }
  return snapshot;
}

export function createLightning(offline = false) {
  const east = new Map(), west = new Map();
  let pending, next = 0;
  async function refresh(now) {
    const starts = [];
    for (let t = Math.floor((now - WINDOW) / SPAN) * SPAN; t + SPAN <= now; t += SPAN) starts.push(t);
    for (const cache of [east, west]) for (const t of cache.keys()) if (t < starts[0]) cache.delete(t);
    if (!offline) await Promise.allSettled([collect(19, starts, east), collect(18, starts, west)]);
  }
  return async function latest(known) {
    const now = Date.now();
    if (!pending && now >= next) {
      next = now + 7000;
      pending = refresh(now).finally(() => { pending = null; });
    }
    await pending;
    return { serverTime: Date.now(), delay: DELAY, ...lightningDelta(east, west, known) };
  };
}
