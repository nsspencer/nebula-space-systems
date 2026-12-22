const MINUTE=60000;
const gibs = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';

const isoSecond = time => new Date(Math.floor(time / 1000) * 1000).toISOString().replace('.000', '');

export function liveCloudTime(value, time = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d0:00Z$/.test(value ?? '')) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && isoSecond(parsed) === value && time - parsed >= 0 && time - parsed <= 4 * 60 * MINUTE;
}

export async function latestRegionalTime(product, now) {
  const window = `${isoSecond(now - 4 * 60 * MINUTE)}--${isoSecond(now)}`;
  const response = await fetch(`${gibs}/1.0.0/${product}/default/1km/all/${window}.xml`, {
    credentials:"omit",referrerPolicy:"no-referrer",signal: AbortSignal.timeout(6500),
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

export function cloudStatus(observations, now, offline) {
  const times = Object.values(observations ?? {});
  if (offline || !times.length || times.some(t => !Number.isFinite(t) || t > now || now - t >= 60 * MINUTE)) return 'cached';
  return times.length === 5 ? 'live' : 'partial';
}
