import { tileArgs, tileSource } from './orbit-imagery.mjs';
import {DISCONNECTED} from './site-mode.mjs';

// Opt in only after receiving the server policy. Offline, embedded and old
// installations that omit it must never initiate third-party requests.
export let directTiles = false;
let packRows;
export function configureTiles(mode,rows) {
  directTiles = DISCONNECTED || mode === 'direct';
  if(DISCONNECTED)packRows=rows;
}

// Only queue detail present in the installed pack. Sparse maps retain the
// global base raster without 404s or retries every time the camera moves.
export function tilePresent(key) {
  if(!DISCONNECTED)return true;
  const slash=key.lastIndexOf('/');
  const runs=packRows?.[key.slice(0,slash)];
  if(!runs)return false;
  const x=Number(key.slice(slash+1));
  for(let i=0;i<runs.length;i+=2){
    if(x<runs[i])return false;
    if(x<=runs[i+1])return true;
  }
  return false;
}

export function tileBudget(connection = globalThis.navigator?.connection) {
  if (connection?.saveData || /2g/.test(connection?.effectiveType)) return 2;
  if (connection?.effectiveType === '3g') return 4;
  return 10;
}

// A small cross-view queue. The browser HTTP cache owns persistent storage,
// validators and expiration (including VIIRS responses marked no-store).
// Only compressed, in-flight bytes are shared. Each atlas owns its bitmap.
export function createTileQueue(download = globalThis.fetch, budget = tileBudget) {
  const jobs = new Map();
  let running = 0, speculative = 0;
  const nasa = {running: 0, until: 0}, eox = {running: 0, until: 0};
  let timer;

  async function run(job) {
    const {provider, controller, url} = job;
    job.active = true;
    running++;
    provider.running++;
    const predicted = job.predicted;
    if (predicted) speculative++;
    const timeout = setTimeout(() => controller.abort(), 12500);
    try {
      // Stable provider URLs let 2D, 3D and later visits reuse the same
      // cache entries. Omit cookies and never send the scenario URL.
      const response = await download(url, {
        signal: controller.signal, mode: 'cors', redirect: 'error',
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'default',
        priority: predicted ? 'low' : 'auto',
      });
      if (response.status === 429 || response.status === 503) {
        const retry = response.headers.get('retry-after');
        const delay = Number(retry) * 1000 || Date.parse(retry) - Date.now() || 5000;
        provider.until = Math.max(provider.until, Date.now() + Math.max(1000, delay));
      }
      if (!response.ok || !/^image\/(png|jpeg)\b/i.test(response.headers.get('content-type') || '')
          || Number(response.headers.get('content-length')) > 2097152) {
        controller.abort();
        throw Error('Tile unavailable');
      }
      const blob = await response.blob();
      if (blob.size < 128 || blob.size > 2097152) throw Error('Invalid tile size');
      for (const client of job.clients) client.finish(blob);
    } catch (error) {
      for (const client of job.clients) client.finish(null, error);
    } finally {
      clearTimeout(timeout);
      if (jobs.get(url) === job) jobs.delete(url);
      running--;
      provider.running--;
      if (predicted) speculative--;
      pump();
    }
  }

  function pump() {
    clearTimeout(timer);
    const limit = budget();
    const now = Date.now();
    let wake = Infinity;
    for (const predicted of [false, true]) {
      for (const job of jobs.values()) {
        if (running >= limit || (predicted && speculative >= 2)) return;
        if (job.active || job.predicted !== predicted) continue;
        if (job.provider.until > now) {
          wake = Math.min(wake, job.provider.until);
          continue;
        }
        if (job.provider.running < 6) void run(job);
      }
    }
    if (wake < Infinity) timer = setTimeout(pump, Math.min(wake - now, 60000));
  }

  return function load(key, signal, predicted = false) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const args = tileArgs(key);
      const source = args && (DISCONNECTED
        ? tilePresent(key)&&{url:'/tiles/'+key+(args[0]==='night'?'.png':'.jpg')}
        : tileSource(...args));
      if (!source) throw Error('Invalid tile address');
      const {url} = source;
      let job = jobs.get(url);
      if (!job) {
        job = {url, provider: args[0] === 'surface' ? eox : nasa, predicted,
          controller: new AbortController(), clients: new Set()};
        jobs.set(url, job);
      }
      if (!predicted) job.predicted = false;
      const client = {
        finish(blob, error) {
          signal.removeEventListener('abort', cancel);
          if (error) reject(error);
          else resolve(blob);
        },
      };
      function cancel() {
        job.clients.delete(client);
        reject(signal.reason);
        if (!job.clients.size) {
          jobs.delete(url);
          job.controller.abort();
          // Allow a whole camera change to cancel before admitting more work.
          queueMicrotask(pump);
        }
      }
      job.clients.add(client);
      signal.addEventListener('abort', cancel, {once: true});
      pump();
    });
  };
}

export const loadTile = createTileQueue();

// The blob URL also keeps canvas readback and map exports origin-clean.
export async function tileImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
