import { promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import sharp from 'sharp';
import {boundedWriter} from './hosting/cache.mjs';
import {HEIGHT,EUMET,iso,sectors,get,candidates,readGibs,readMeteosat,packChannels as pack} from './public/cloud-sources.mjs';
export {sectors,meteosatTime,nasaTimes,validCoverage,exactScan} from './public/cloud-sources.mjs';

const write = boundedWriter(workerData?.weatherLimit);
const compress = promisify(gzip);
const MINUTE = 60000;
export function packChannels(ir,mask) {
  return Buffer.from(pack(ir,mask).buffer);
}
async function decode(response,width,height) {
  const bytes=Buffer.from(await response.arrayBuffer());
  if (bytes.length > 24000000 || bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 ||
      bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height) throw Error('Invalid image');
  return sharp(bytes,{limitInputPixels:width*height}).toColourspace('srgb').ensureAlpha().raw().toBuffer();
}
function resize(data,width,height,left,top,w,h,outWidth,outHeight) {
  return sharp(data,{raw:{width,height,channels:1}})
    .extract({left,top,width:w,height:h}).resize(outWidth,outHeight,{fit:'fill'}).greyscale().raw().toBuffer();
}
const gibsRaster = (s,time)=>readGibs(decode,resize,s,time);
const meteosatRaster = (s,time,mask)=>readMeteosat(decode,s,time,mask);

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
