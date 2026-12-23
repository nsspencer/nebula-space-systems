const MINUTE = 60000;
const PX = 20; // source samples per degree
const LIMIT = 80;
export const HEIGHT = 2 * LIMIT * PX;
const GIBS = 'https://gibs.earthdata.nasa.gov';
export const EUMET = 'https://view.eumetsat.int/geoserver/ows';
export const iso = time => new Date(time).toISOString().slice(0, 19) + 'Z';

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

export async function get(url, timeout) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout), redirect: 'error',credentials:'omit',referrerPolicy:'no-referrer' });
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

export async function candidates(s, capabilities, now) {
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

export async function requestMeteosat(s,time,mask,scale){
  const width=s.width/scale, height=HEIGHT/scale;
  const layer = s.id + (mask ? ':clm' : ':ir108');
  const query = new URLSearchParams({
    SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.1.1', LAYERS: layer, STYLES: '',
    SRS: 'EPSG:4326', BBOX: [s.west, -LIMIT, s.east, LIMIT].join(','),
    WIDTH: width, HEIGHT: height, TIME: iso(time), FORMAT: 'image/png', TRANSPARENT: 'TRUE',
  });
  return get(EUMET + '?' + query, scale===1?60000:25000);
}
export async function readMeteosat(decode, s, time, mask = false, scale = 1) {
  const width=s.width/scale, height=HEIGHT/scale;
  const response = await requestMeteosat(s,time,mask,scale);
  const pixels = await decode(response, width, height, s.width, HEIGHT);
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

export async function readGibs(decode, resize, s, time) {
  const url = GIBS + '/wmts/epsg4326/best/' + s.id + '_Band13_Clean_Infrared/default/' + iso(time) + '/2km/3/';
  const side = 512, degrees = 36;
  const left = Math.floor((s.west + 180) / degrees);
  const right = Math.ceil((s.east + 180) / degrees);
  const width = (right - left) * side;
  const height = 5 * side;
  const data = new Uint8Array(width * height);
  const center = Math.floor((left + right) / 2);
  async function tile(x, y) {
    const response = await get(url + y + '/' + x + '.png', 12000);
    if (!exactScan(response.headers.get('layer-time-actual'), time)) {
      await response.body.cancel();
      throw Error('Unexpected tile time');
    }
    const pixels = await decode(response, side, side);
    if (!validCoverage(pixels, side, side) && x === center && y === 2) {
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
  return resize(data, width, height, offset, top, end-offset, height-2*top, s.width, HEIGHT);
}

// Preserve the provider's infrared, mask and validity channels. The
// browser infers the local warm surface and optical coverage from them.
export function packChannels(ir, mask) {
  if (!ir.length || ir.length % 4 || mask.length !== ir.length) throw Error('Mismatched sensor buffers');
  const n = ir.length / 4;
  const data = new Uint8Array(n * 3);
  for (let i=0, p=0; i<n; i++,p+=4) {
    data[i] = ir[p];
    data[n+i] = Math.min(mask[p], mask[p+1]);
    data[2*n+i] = (ir[p+3] ? 1 : 0) | (mask[p+3] ? 2 : 0);
  }
  return data;
}
