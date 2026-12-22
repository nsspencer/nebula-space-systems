import { promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import sharp from 'sharp';
import {boundedWriter} from './hosting/cache.mjs';
const write = boundedWriter(workerData?.weatherLimit);

const compress = promisify(gzip);
const MINUTE = 60000;
const PX = 20; // source samples per degree
const LIMIT = 80;
const HEIGHT = 2 * LIMIT * PX;
const GIBS = 'https://gibs.earthdata.nasa.gov';
const EUMET = 'https://view.eumetsat.int/geoserver/ows';
const iso = time => new Date(time).toISOString().slice(0, 19) + 'Z';

// A few degrees of overlap keep the change of viewing angle gradual.
export const sectors = [
  ['GOES West', 'GOES-West_ABI', -180, -102],
  ['GOES East', 'GOES-East_ABI', -110, -34],
  ['Meteosat', 'msg_fes', -42, 27],
  ['Indian Ocean', 'msg_iodc', 19, 98],
  ['Himawari', 'Himawari_AHI', 90, 180],
].map(([name, id, west, east]) => ({
  name, id, west, east, width: (east - west) * PX, msg: id.startsWith('msg_'),
}));

async function get(url, timeout) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout), redirect: 'error' });
  if (!response.ok) throw Error('Weather service HTTP ' + response.status);
  return response;
}

// GetCapabilities lists when each MSG product became available. Select
// the last scan common to infrared and the matching cloud classification.
export function meteosatTime(xml, id) {
  const times = {};
  for (const layer of xml.split('<Layer')) {
    const name = layer.match(/<Name>([^<]+)<\/Name>/)?.[1];
    if (name === id + ':clm' || name === id + ':ir108') {
      times[name] = Date.parse(layer.match(/<Dimension name="time" default="([^"]+)"/)?.[1]);
    }
  }
  return Math.min(times[id + ':clm'], times[id + ':ir108']);
}

export function nasaTimes(xml, now) {
  const dates = new Set();
  for (const interval of xml.match(/<Domain>([^<]+)<\/Domain>/)?.[1].split(',') ?? []) {
    const [from, to] = interval.trim().split('/');
    const first = Date.parse(from);
    for (let t = Date.parse(to || from); t >= first && t > now - 90 * MINUTE; t -= 10 * MINUTE) {
      if (t <= now) dates.add(t);
    }
  }
  return [...dates].sort((a, b) => b - a);
}

async function candidates(s, capabilities, now) {
  if (s.msg) {
    const t = meteosatTime(await capabilities, s.id);
    return [t, t - 15 * MINUTE].filter(d => d <= now && d > now - 90 * MINUTE);
  }
  const endpoint = GIBS + '/wmts/epsg4326/best/1.0.0/' + s.id + '_Band13_Clean_Infrared/default/2km/all/';
  const response = await get(endpoint + iso(now - 90 * MINUTE) + '--' + iso(now) + '.xml', 10000);
  return nasaTimes(await response.text(), now).slice(0, 5);
}

export function validCoverage(rgba, width, height) {
  // The WMS may return an entirely transparent PNG even after the time
  // catalog lists a scan. Reject missing central coverage and flat frames.
  let count = 0, valid = 0, min = 255, max = 0;
  for (let y = height >> 2; y < height * 0.75; y += 13) {
    for (let x = 0; x < width; x += 13) {
      const i = (y * width + x) * 4;
      count++;
      if (rgba[i + 3] < 128) continue;
      valid++;
      min = Math.min(min, rgba[i]);
      max = Math.max(max, rgba[i]);
    }
  }
  return valid > count * 0.9 && max - min > 14;
}

async function meteosatRaster(s, time, mask = false) {
  const layer = s.id + (mask ? ':clm' : ':ir108');
  const query = new URLSearchParams({
    SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.1.1', LAYERS: layer, STYLES: '',
    SRS: 'EPSG:4326', BBOX: [s.west, -LIMIT, s.east, LIMIT].join(','),
    WIDTH: s.width, HEIGHT, TIME: iso(time), FORMAT: 'image/png', TRANSPARENT: 'TRUE',
  });
  const response = await get(EUMET + '?' + query, 60000);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 24000000 || bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 ||
      bytes.readUInt32BE(16) !== s.width || bytes.readUInt32BE(20) !== HEIGHT) throw Error('Invalid image');
  const pixels = await sharp(bytes, { limitInputPixels: s.width * HEIGHT }).toColourspace('srgb').ensureAlpha().raw().toBuffer();
  if (!validCoverage(pixels, s.width, HEIGHT)) throw Error('Incomplete scan');
  return pixels;
}

// GIBS Clean Longwave Infrared Window Band uses a gray ramp for warmer
// pixels and false color for high, cold tops. Derive display opacity,
// never a claim of measured cloud fraction or optical depth.
function coldness(r, g, b) {
  if (Math.max(r, g, b) - Math.min(r, g, b) <= 6) return r;
  if (r < 10 && b > 112) return 198 + (255 - g) * 0.095;
  return 227 + Math.min(27, r * 0.12 + (255 - b) * 0.03);
}

// GIBS WMTS returns the actual time of each tile. The WMS overview can
// lag a scan or return an empty PNG even when the tiles are available.
export function exactScan(header, time) {
  return Number.isFinite(time) && Date.parse(header) === time;
}

async function gibsRaster(s, time) {
  const url = GIBS + '/wmts/epsg4326/best/' + s.id + '_Band13_Clean_Infrared/default/' + iso(time) + '/2km/3/';
  const side = 512, degrees = 36;
  const left = Math.floor((s.west + 180) / degrees);
  const right = Math.ceil((s.east + 180) / degrees);
  const width = (right - left) * side;
  const height = 5 * side;
  const data = Buffer.alloc(width * height);
  const center = Math.floor((left + right) / 2);
  async function tile(x, y) {
    const response = await get(url + y + '/' + x + '.png', 12000);
    if (!exactScan(response.headers.get('layer-time-actual'), time)) {
      await response.body.cancel();
      throw Error('Unexpected tile time');
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const { data: pixels, info } = await sharp(bytes, { limitInputPixels: side * side })
      .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.width !== side || info.height !== side || !validCoverage(pixels, side, side) && x === center && y === 2) {
      throw Error('Incomplete infrared scan');
    }
    for (let row = 0, p = 0; row < side; row++) {
      const offset = (row + y * side) * width + (x - left) * side;
      for (let i = 0; i < side; i++, p += 4) {
        if (pixels[p + 3]) data[offset + i] = Math.max(1, coldness(pixels[p], pixels[p + 1], pixels[p + 2]));
      }
    }
  }
  // Probe the center before requesting the rest of a newly indexed scan.
  await tile(center, 2);
  const queue = [];
  for (let x = left; x < right; x++) {
    for (let y = 0; y < 5; y++) if (x !== center || y !== 2) queue.push([x, y]);
  }
  async function drain() {
    while (queue.length) {
      try { await tile(...queue.pop()); }
      catch (error) { queue.length = 0; throw error; }
    }
  }
  await Promise.all([drain(), drain()]);
  const offset = Math.round(((s.west + 180) / degrees - left) * side);
  const end = Math.round(((s.east + 180) / degrees - left) * side);
  const top = Math.round((90 - LIMIT) * side / degrees);
  return sharp(data, { raw: { width, height, channels: 1 } })
    .extract({ left: offset, top, width: end - offset, height: height - 2 * top })
    .resize(s.width, HEIGHT, { fit: 'fill' }).greyscale().raw().toBuffer();
}

// Preserve the provider's infrared, mask and validity channels. The
// browser infers the local warm surface and optical coverage from them.
export function packChannels(ir, mask) {
  if (!ir.length || ir.length % 4 || mask.length !== ir.length) throw Error('Mismatched sensor buffers');
  const n = ir.length / 4;
  const data = Buffer.allocUnsafe(n * 3);
  for (let i=0, p=0; i<n; i++,p+=4) {
    data[i] = ir[p];
    data[n+i] = Math.min(mask[p], mask[p+1]);
    data[2*n+i] = (ir[p+3] ? 1 : 0) | (mask[p+3] ? 2 : 0);
  }
  return data;
}

// Never interpret an older display opacity cache as infrared sensor input.
const scanPath = (directory, s) => join(directory, (s.msg ? 'scan-v2-' : 'scan-v1-') + s.id + '.bin');
const sourcePath = (directory, s) => join(directory, 'scan-v3-' + s.id + '.bin');

async function updateSector(directory, s, capabilities, now) {
  const file = sourcePath(directory, s);
  const history = file + '.previous';
  const cached = await fs.readFile(file).catch(() => null);
  const previous = cached?.length === 8 + s.width * HEIGHT * (s.msg ? 3 : 1) ? cached.readDoubleLE() : 0;
  let issue;
  try {
    const dates = await candidates(s, capabilities, now);
    for (const time of dates) {
      if (time <= previous) break;
      try {
        const [ir, mask] = s.msg
          ? await Promise.all([meteosatRaster(s, time), meteosatRaster(s, time, true)])
          : [await gibsRaster(s, time), null];
        const data = s.msg ? packChannels(ir, mask) : ir;
        const header = Buffer.alloc(8);
        header.writeDoubleLE(time);
        const temp = file + '.' + randomUUID() + '.part';
        await write(temp, Buffer.concat([header, data]));
        if (previous && time - previous <= 30 * MINUTE) {
          const backup = history + '.' + randomUUID() + '.part';
          await write(backup, cached);
          await fs.rename(backup, history);
        }
        await fs.rename(temp, file);
        return { ...s, data, time, history };
      } catch (error) {
        issue = error.message;
        if (process.env.CLOUD_DEBUG) console.warn(s.name, iso(time), issue);
        if (error.name === 'TimeoutError') break;
      }
    }
  } catch (error) { issue = error.message; }
  if (previous > now - 90 * MINUTE && previous <= now) return { ...s, time: previous, data: cached.subarray(8), history };
  // During migration retain the previous observation if its provider is
  // temporarily offline. Explicitly label its contents for the browser.
  const legacy = scanPath(directory,s);
  const old = await fs.readFile(legacy).catch(()=>null);
  if (old?.length === 8+s.width*HEIGHT && old.readDoubleLE()>now-90*MINUTE && old.readDoubleLE()<=now) {
    return { ...s,time:old.readDoubleLE(),data:old.subarray(8),history:legacy+'.previous',coverage:true };
  }
  console.warn(s.name + ' cloud scan unavailable: ' + (issue || 'no recent observation'));
  return null;
}

// Immutable content addressing lets a previous scan double as the older
// input on a subsequent poll. The server only handles ingestion and storage.
async function packScan(directory, bytes) {
  const id = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
  const target = join(directory, 'scan-' + id + '.bin.gz');
  if (!await fs.stat(target).catch(() => null)) {
    const temp = target + '.' + randomUUID() + '.part';
    await write(temp, await compress(bytes, { level: 3 }));
    await fs.rename(temp, target);
  }
  return id;
}

export async function packObservations(directory, scans, native = false) {
  const pairs = [];
  for (const scan of scans) {
    if (!scan.data) continue;
    const { name, width, west, time, msg, id } = scan;
    const entry = { name, width, west, time };
    if (native) {
      Object.assign(entry, { id, msg, coverage:!!scan.coverage });
      const expected = width * HEIGHT * (msg && !scan.coverage ? 3 : 1);
      if (expected !== scan.data.length) throw Error('Incomplete weather observation');
    }
    // Current images do not require a matching prior. Prefer two original
    // sensor scans; only use a legacy image across the format transition.
    const candidates = scan.history ? [[scan.history, !!scan.coverage]] : [];
    if (native && !scan.coverage) {
      const old = scanPath(directory,scan);
      candidates.push([old,true], [old+'.previous',true]);
    }
    for (const [file,coverage] of candidates) {
      const previous = await fs.readFile(file).catch(()=>null);
      if (previous?.length !== 8 + (coverage ? width*HEIGHT : scan.data.length)) continue;
      const from = previous.readDoubleLE();
      if (!(time-from >= 5*MINUTE && time-from <= 30*MINUTE)) continue;
      try {
        entry.prior = await packScan(directory,previous.subarray(8));
        entry.from = from;
        if (coverage && native) entry.priorCoverage = true;
        break;
      } catch (error) {
        console.warn('Cloud history unavailable:', name, error.message);
      }
    }
    if (!native && !entry.prior) continue;
    entry.current = await packScan(directory, scan.data);
    pairs.push(entry);
  }
  if (!pairs.length) return null;
  const epoch = Math.max(...scans.map(s => s.time));
  const revision = createHash('sha256').update(JSON.stringify([epoch,pairs])).digest('hex').slice(0,24);
  return { revision, epoch, pairs, native };
}

// Upgrade the saved observation, including offline launches. A raw sector
// acquired after the last complete mosaic cannot be paired with that map.
export async function restoreObservations(directory, observations) {
  const scans = [];
  for (const sector of sectors) {
    const time = observations[sector.name];
    if (!Number.isFinite(time)) continue;
    const file = scanPath(directory, sector);
    const bytes = await fs.readFile(file).catch(() => null);
    const valid = bytes?.length === sector.width * HEIGHT + 8 && bytes.readDoubleLE() === time;
    scans.push({ ...sector, time, history: valid ? file + '.previous' : null, data: valid ? bytes.subarray(8) : null });
  }
  return packObservations(directory, scans);
}

export async function observationManifest(directory, scans, known) {
  if (!scans.length) throw Error('No recent satellite observations');
  const observations = Object.fromEntries(scans.map(s => [s.name, s.time]));
  if (JSON.stringify(observations) === known) return null;
  const tracking = await packObservations(directory, scans, true);
  if (!tracking) throw Error('Unable to package weather observations');
  const map = { native:true, revision:tracking.revision, observations, tracking, checkedAt:Date.now() };
  // Both paths use the same source. Each browser chooses its raster size.
  return { large:map, small:map };
}

export async function makeClouds(directory, known) {
  const now = Date.now();
  const capabilities = get(EUMET + '?service=WMS&version=1.3.0&request=GetCapabilities', 13000)
    .then(r => r.text()).catch(() => '');
  const result = await Promise.all(sectors.map(s => updateSector(directory, s, capabilities, now)));
  return observationManifest(directory, result.filter(Boolean), known);
}

if (parentPort && workerData?.clouds) {
  sharp.concurrency(2);
  sharp.cache(false);
  makeClouds(workerData.directory, workerData.known).then(maps => parentPort.postMessage(maps))
    .catch(error => { throw error; });
}
