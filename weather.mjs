import { Worker } from 'node:worker_threads';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { CLOUD_REGIONS } from './public/orbit-imagery.mjs';

const MINUTE = 60000;
const GLOBAL_CHECK = 5 * MINUTE;
const REGIONAL_CHECK = 10 * MINUTE;
const sizes = { small: '4096x2048', large: '8192x4096' };
const gibs = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';

const isoSecond = time => new Date(Math.floor(time / 1000) * 1000).toISOString().replace('.000', '');

export function liveCloudTime(value, time = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d0:00Z$/.test(value ?? '')) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && isoSecond(parsed) === value && time - parsed >= 0 && time - parsed <= 4 * 60 * MINUTE;
}

async function latestRegionalTime(product, now) {
  const window = `${isoSecond(now - 4 * 60 * MINUTE)}--${isoSecond(now)}`;
  const response = await fetch(`${gibs}/1.0.0/${product}/default/1km/all/${window}.xml`, {
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw new Error(`GIBS cloud timing HTTP ${response.status}`);
  const data = await response.text();
  let latest = '';
  for (const value of data.match(/<Domain>([^<]*)<\/Domain>/)?.[1].split(',') ?? []) {
    // A range contains start/end/cadence. A single entry is itself the observation time.
    const [start, end] = value.trim().split('/');
    const time = end ?? start;
    if (time > latest && liveCloudTime(time, now)) latest = time;
  }
  return latest || null;
}

function jpegSize(bytes) {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return '';
  for (let i = 2; i + 9 < bytes.length && bytes[i] === 0xff; ) {
    const marker = bytes[i + 1];
    const size = bytes.readUInt16BE(i + 2);
    if (size < 2 || i + 2 + size > bytes.length || marker === 0xda) break;
    if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && size >= 8) {
      return `${bytes.readUInt16BE(i + 7)}x${bytes.readUInt16BE(i + 5)}`;
    }
    i += size + 2;
  }
  return '';
}

function assemble(directory, known, weatherLimit) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./cloud-mosaic.mjs', import.meta.url), {
      workerData: { clouds: true, directory, known, weatherLimit },
    });
    const timeout = setTimeout(() => {
      reject(new Error('Cloud acquisition timed out'));
      void worker.terminate();
    }, 180000);
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => {
      clearTimeout(timeout);
      if (code) reject(new Error('Cloud worker exited with code ' + code));
    });
  });
}

export function cloudStatus(observations, now, offline) {
  const times = Object.values(observations ?? {});
  if (offline || !times.length || times.some(t => !Number.isFinite(t) || t > now || now - t >= 60 * MINUTE)) return 'cached';
  return times.length === 5 ? 'live' : 'partial';
}

export async function createWeather(cache, offline, storeAtomically, weatherLimit=0) {
  const directory = join(cache, 'weather');
  await fs.mkdir(directory, { recursive: true });
  let maps = {};
  try {
    const stored = JSON.parse(await fs.readFile(join(directory, 'current.json'), 'utf8'));
    for (const type of Object.keys(sizes)) {
      const map = stored[type];
      if (!map?.observations || !/^[a-f0-9]{24}$/.test(map.revision)) continue;
      if (map.native) {
        const pairs = map.tracking?.pairs;
        if (!map.tracking?.native || !Array.isArray(pairs) || !pairs.length || pairs.length > 5) continue;
        const complete = await Promise.all(pairs.map(p => /^[a-f0-9]{24}$/.test(p.current) &&
          fs.stat(join(directory,'scan-'+p.current+'.bin.gz')).then(s => s.size>0,()=>false)));
        if (complete.every(Boolean)) maps[type] = map;
        continue;
      }
      const bytes = await fs.readFile(join(directory, `${type}-${map.revision}.jpg`)).catch(() => null);
      if (bytes && jpegSize(bytes) === sizes[type]) {
        // Never send a legacy server-computed vector field to a new client.
        delete map.motion;
        maps[type] = map;
      }
    }
  } catch { /* The reference cloud layer covers the initial download and an empty cache. */ }

  let nextMapCheck = 0;
  let updating;
  let regions = {};
  let nextRegionalCheck = 0;
  let updatingRegions;

  // The existing JPEG can be displayed immediately while older caches
  // acquire immutable URLs for their original scan pairs.
  function restoreSources() {
    const saved = maps.large ?? maps.small;
    if (!saved || 'tracking' in saved || weatherLimit) return;
    updating = import('./cloud-mosaic.mjs').then(async ({ restoreObservations }) => {
      const tracking = await restoreObservations(directory, saved.observations);
      for (const map of Object.values(maps)) map.tracking = tracking;
    }).catch(error => {
      console.warn('Previous cloud observations unavailable:', error.message);
      for (const map of Object.values(maps)) map.tracking = null;
    }).finally(() => { updating = null; });
  }

  // One acquisition for the LAN, regardless of how many desktop or mobile
  // viewers are open. Serve the last complete pair while the worker runs.
  function refreshMap() {
    if (offline || updating || Date.now() < nextMapCheck) return;
    const known = maps.large?.native && maps.small?.native ? JSON.stringify(maps.large.observations) : null;
    updating = prune().then(()=>assemble(directory, known,weatherLimit)).then(async next => {
      nextMapCheck = Date.now() + GLOBAL_CHECK;
      if (!next) return;
      await storeAtomically(join(directory, 'current.json'), Buffer.from(JSON.stringify(next)));
      maps = next;
    }).catch(error => {
      console.warn('Weather acquisition unavailable:', error.message);
      nextMapCheck = Date.now() + 2 * MINUTE;
    }).finally(() => { updating = null; });
  }

  async function prune() {
      const keep = new Set(Object.values(maps).map(map => map.revision));
      for (const map of Object.values(maps)) for (const pair of map.tracking?.pairs ?? []) {
        keep.add(pair.current);
        keep.add(pair.prior);
      }
      for (const file of await fs.readdir(directory)) {
        const old = file.match(/^(?:small|large|motion|scan)-([a-f0-9]{24})\.(?:jpg|bin|bin\.gz)$/);
        if (!old || keep.has(old[1])) continue;
        const path = join(directory, file);
        const age = await fs.stat(path).then(stat => Date.now() - stat.mtimeMs, () => 0);
        if (age > 2 * 60 * MINUTE) await fs.unlink(path).catch(() => {});
      }
  }

  async function refreshRegions() {
    if (offline || Date.now() < nextRegionalCheck) return;
    if (updatingRegions) return updatingRegions;
    const now = Date.now();
    updatingRegions = Promise.allSettled(CLOUD_REGIONS.map(async ({ product }) => {
      const observed = await latestRegionalTime(product, now);
      if (observed) regions[product] = observed;
    })).then(() => {
      regions = Object.fromEntries(Object.entries(regions).filter(([, value]) => liveCloudTime(value)));
      nextRegionalCheck = Date.now() + REGIONAL_CHECK;
    }).finally(() => { updatingRegions = null; });
    return updatingRegions;
  }

  return {
    async latest(type) {
      if (!updating) restoreSources();
      refreshMap();
      void refreshRegions();
      const map = maps[type];
      const serverTime = Date.now();
      const refreshing = Boolean(updating || updatingRegions);
      const recent = Object.entries(regions).filter(([, date]) => {
        const age = serverTime - Date.parse(date);
        return age >= 0 && age < 60 * MINUTE;
      });
      return {
        ...map, serverTime, refreshing, regions: Object.fromEntries(recent),
        status: map ? cloudStatus(map.observations, serverTime, offline) : refreshing ? 'checking' : 'reference',
      };
    },
    imagePath(type,revision) {
      const extension = type === 'scan' ? 'bin.gz' : 'jpg';
      return join(directory, `${type}-${revision}.${extension}`);
    },
    async image(type, revision) {
      return fs.readFile(this.imagePath(type,revision)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
    },
  };
}
