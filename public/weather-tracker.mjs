// Runs only in the viewer's dedicated worker. The API describes the native
// north-first rasters. No velocity, interpolation or displacement is supplied.
import { motionGrid, trackSector } from '../cloud-motion.mjs';
import { coverage, cloudRaster } from './cloud-coverage.mjs';
import {staticSite} from './site-mode.mjs';
import {polarFeed} from './polar-clouds.mjs';

async function readScan(id) {
  if (staticSite) return (await import('./static-weather.mjs')).readStaticScan(id);
  const response = await fetch('/orbit-weather/scan/' + id + '.bin', {
    cache: 'force-cache', priority: 'low', signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw Error('Missing weather observation');
  return new Uint8Array(await response.arrayBuffer());
}

function validObservation(s, epoch) {
  return Number.isInteger(s.width) && s.width > 0 && s.width <= 1800 && s.width % 20 === 0 &&
    Number.isInteger(s.west) && s.west >= -180 && s.west + s.width / 20 <= 180 &&
    Number.isFinite(s.time) && s.time <= epoch && epoch - s.time < 90 * 60000 &&
    /^[0-9a-f]{24}$/.test(s.current);
}

function validPair(s, epoch) {
  return validObservation(s, epoch) && Number.isFinite(s.from) &&
    s.time - s.from >= 5 * 60000 && s.time - s.from <= 30 * 60000 && /^[0-9a-f]{24}$/.test(s.prior);
}

export function createCloudTracker(read = readScan) {
  // Only retain derived coverage for the latest epoch per instrument.
  // Handsets release all sector images after sending their field.
  const cache = new Map();
  const images = new Map();
  async function decode(scan, id, classified) {
    const bytes = await read(id);
    if (!classified) return coverage(scan, bytes);
    if (bytes.length !== scan.width * 3200) throw Error('Incomplete observation');
    return bytes;
  }
  return async function track({ pairs, epoch, revision, native, compact, textureLimit, requestImage = true }, emit = () => {}, caps) {
    if (!Number.isFinite(epoch) || !Array.isArray(pairs) || !pairs.length || pairs.length > 5) {
      throw Error('Invalid cloud scan manifest');
    }
    const fields = [];
    let missing = false;
    for (const key of cache.keys()) if (!pairs.some(s => s.name === key)) cache.delete(key);
    for (const key of images.keys()) if (!native || !pairs.some(s => s.name === key)) images.delete(key);
    const priorImages = new Map();
    if (native) {
      const scans = [];
      for (const scan of pairs) {
        if (!validObservation(scan,epoch)) throw Error('Invalid cloud geometry');
        const old = images.get(scan.name);
        if (!compact && old?.id && scan.prior === old.id) priorImages.set(scan.name,old.data);
        const data = old?.id === scan.current ? old.data : await decode(scan,scan.current,scan.coverage);
        images.set(scan.name,{id:scan.current,data});
        scans.push({...scan,data});
      }
      // No prior scan is needed to display the new observation. Preserve
      // the server's west-to-east order when joining overlapping disks.
      if (requestImage) emit(cloudRaster(scans,compact,textureLimit,caps));
    }
    for (const scan of pairs) {
      if (!validPair(scan,epoch)) continue;
      const { name, time, from, width, west, current, prior } = scan;
      const key = [time,from,width,west,current,prior,native,scan.coverage,scan.priorCoverage].join('/');
      let entry = cache.get(name);
      if (entry?.key !== key) {
        try {
          const previous = priorImages.get(name) ?? await decode(scan,prior,!native || scan.priorCoverage);
          const data = native ? images.get(name).data : current === prior ? previous : await decode(scan,current,true);
          const field = trackSector({ name, time, width, west, data }, { time: from, data: previous });
          entry = { key, field };
          cache.set(name,entry);
        } catch {
          // A failed pair never suppresses an observation or reuses an
          // older velocity at a new epoch. Retry only that pair next poll.
          missing = true;
          continue;
        }
      }
      if (entry.field?.tracked.length) fields.push(entry.field);
      priorImages.delete(name);
    }
    if (compact) images.clear();
    const grid = fields.length ? motionGrid(fields,epoch) : null;
    // A daily mosaic is not a velocity observation. Suppress displacement
    // along with the GEO signal, without altering the cached motion vectors.
    if(grid && caps)for(let y=0;y<180;y++){
      const lat=y-89.5;
      if(Math.abs(lat)<=60 || !caps[lat>0?'north':'south'])continue;
      const t=Math.min(1,(Math.abs(lat)-60)/8), keep=1-t*t*(3-2*t);
      for(let i=y*1440;i<(y+1)*1440;i+=4){
        grid[i]=128+Math.round((grid[i]-128)*keep);
        grid[i+1]=128+Math.round((grid[i+1]-128)*keep);
      }
    }
    const motion = grid ? { revision, epoch,
      from: Object.fromEntries(fields.map(f => [f.name,f.from])) } : null;
    return { grid, motion, missing };
  };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const track = createCloudTracker();
  const polar=polarFeed();
  let snapshot;
  self.onmessage = async ({ data }) => {
    try {
      if(data.polar){
        snapshot=polar(Date.now());
        self.postMessage({polar:snapshot.meta});
        return;
      }
      if (staticSite && data.acquire) {
        const weather = await (await import('./static-weather.mjs')).staticWeather();
        self.postMessage({weather});
        return;
      }
      const output = await track(data,raster=>self.postMessage({raster},[raster.coverage.buffer,raster.thumbnail.buffer]),snapshot?.frame);
      self.postMessage(output, output.grid ? [output.grid.buffer] : []);
    } catch {
      self.postMessage({ grid:null, motion:null, missing:true });
    }
  };
}
