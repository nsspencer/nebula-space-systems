import {releaseAssets} from './site-mode.mjs';
// Both the server's asset allowlist and the browser use this catalog.
// The slug is a local file name. Never build paths from live element names.
const models = {
  'grab-1': 'GRAB-1 · SOLRAD 1 (GREB)',
  iss: 'International Space Station', satellite: 'GOES-R',
  hubble: 'Hubble Space Telescope', tiangong: 'Tiangong',
  'starlink-v1': 'Starlink V1', 'starlink-v2mini': 'Starlink V2 Mini',
  oneweb: 'OneWeb', 'iridium-next': 'Iridium NEXT', 'globalstar-2': 'Globalstar 2',
  'galileo-foc': 'Galileo FOC', 'galileo-iov': 'Galileo IOV',
  'gps-iii': 'GPS III', 'gps-iif': 'GPS IIF', 'gps-iir': 'GPS IIR',
  'beidou-3-meo': 'BeiDou-3 MEO', 'beidou-3-igso': 'BeiDou-3 IGSO',
  'glonass-m': 'GLONASS-M', 'glonass-k': 'GLONASS-K',
  'sentinel-1': 'Sentinel-1', 'sentinel-2': 'Sentinel-2', 'sentinel-3': 'Sentinel-3', 'sentinel-5p': 'Sentinel-5P',
  noaa21: 'NOAA-21', metop: 'Metop', himawari: 'Himawari', 'fengyun-3': 'Fengyun-3', 'meteor-m2': 'Meteor-M2',
  iceye: 'ICEYE', skysat: 'SkySat', 'capella-acadia': 'Capella Acadia', umbra: 'Umbra',
  'worldview-3': 'WorldView-3', 'terrasar-x': 'TerraSAR-X', earthcare: 'EarthCARE',
  'cryosat-2': 'CryoSat-2', envisat: 'Envisat', 'xmm-newton': 'XMM-Newton',
  pace: 'PACE', nisar: 'NISAR', swarm: 'Swarm', lageos: 'LAGEOS',
  'dragon-crew': 'Crew Dragon', 'dragon-cargo': 'Cargo Dragon', 'soyuz-ms': 'Soyuz MS',
  'progress-ms': 'Progress MS', shenzhou: 'Shenzhou', tianzhou: 'Tianzhou',
  'cubesat-1u': '1U CubeSat', 'cubesat-3u': '3U CubeSat', 'cubesat-3u-wings': '3U CubeSat with arrays',
  'cubesat-6u-wings': '6U CubeSat with arrays', 'cubesat-12u-wings': '12U CubeSat with arrays',
  'bus-boeing-702': 'Boeing 702', 'bus-eurostar-e3000': 'Eurostar E3000', 'bus-dfh-4': 'DFH-4', 'bus-a2100ax': 'A2100AX',
  'falcon9-upper': 'Falcon 9 upper stage', 'atlas5-centaur': 'Centaur upper stage',
  'cz2c-stage2': 'Long March 2C stage 2', 'cz2d-stage2': 'Long March 2D stage 2',
  'cz4-stage3': 'Long March 4 stage 3', fregat: 'Fregat', 'blok-dm': 'Blok DM',
  'kosmos3m-stage2': 'Kosmos-3M stage 2',
  'debris-honeycomb': 'Honeycomb panel', 'debris-mli-gold': 'Thermal blanket', 'debris-strut': 'Strut',
  'debris-tank-skin': 'Tank fragment', 'debris-solar-shard': 'Solar cell fragment', 'debris-box-chunk': 'Equipment fragment',
};
if(!releaseAssets.grab)delete models['grab-1'];
export const modelFiles = Object.keys(models).map(key => key + '.glb');

// A hint owns at most one local GLB and never creates textures or geometry.
// A flight that claims it uses the very same bytes, even while still in transit.
export function modelTransfer(decode, request = fetch) {
  let current, decoding;
  function cancel() {
    const old = current;
    current = null;
    if (!old) return;
    clearTimeout(old.timeout);
    old.controller.abort();
  }
  function start(key, hint) {
    if (!Object.hasOwn(models, key)) throw Error('Unknown spacecraft model.');
    cancel();
    const controller = new AbortController();
    const job = current = { key, controller };
    job.data = (async () => {
      const response = await request('/orbit-assets/' + key + '.glb', {
        signal:controller.signal, mode:'same-origin', priority:hint ? 'low' : 'auto',
      });
      if (!response.ok) throw Error('Spacecraft model unavailable (HTTP ' + response.status + ').');
      return response.arrayBuffer();
    })();
    if (hint) {
      // Keep a failed speculative fetch from poisoning a subsequent flight.
      job.data.catch(() => { if (current === job && !job.ready) cancel(); });
      job.timeout = setTimeout(() => { if (current === job && !job.ready) cancel(); }, 15000);
    }
    return job;
  }
  function prefetch(key, connection = globalThis.navigator?.connection) {
    if (current?.ready) return;
    if (!key || connection?.saveData || /2g/.test(connection?.effectiveType)) return cancel();
    if (current?.key !== key) start(key, true);
  }
  function prepare(key,beforeUse) {
    const job = current?.key === key ? current : start(key, false);
    if (job.ready) return job.ready;
    clearTimeout(job.timeout);
    const {signal} = job.controller;
    job.ready = job.data.then(async bytes => {
      // Parsing and shader compilation aren't interruptible. Overlap the
      // next download with them but never decode two models simultaneously.
      if (decoding) await decoding;
      signal.throwIfAborted();
      const work = Promise.resolve(decode(key, bytes, signal, beforeUse));
      decoding = work.catch(() => {});
      await work;
      signal.throwIfAborted();
    }).finally(() => { if (current === job) current = null; });
    return job.ready;
  }
  return { prefetch, prepare, cancel };
}

const missions = {
  46: 'grab-1',
  25544: 'iss', 25575: 'iss', 26400: 'iss', 26700: 'iss', 49044: 'iss',
  48274: 'tiangong', 53239: 'tiangong', 54216: 'tiangong',
  20580: 'hubble', 25989: 'xmm-newton', 58928: 'pace', 8820: 'lageos', 22195: 'lageos',
  41866: 'satellite', 43226: 'satellite', 51850: 'satellite', 60133: 'satellite',
  54234: 'noaa21', 40267: 'himawari', 41836: 'himawari',
};
const families = [
  [/^ISS(?: \((?:ZARYA|UNITY|ZVEZDA|DESTINY|NAUKA)\))?$/, 'iss'],
  [/^(?:HST|HUBBLE SPACE TELESCOPE)$/, 'hubble'],
  [/^CSS \((?:TIANHE|WENTIAN|MENGTIAN)\)$/, 'tiangong'],
  [/^ONEWEB[- ]/, 'oneweb'], [/^IRIDIUM 1\d\d\b/, 'iridium-next'],
  [/^GLOBALSTAR M(?:0[89]|1)\d+/, 'globalstar-2'],
  [/^GSAT01\d\d\b/, 'galileo-iov'], [/^GSAT02\d\d\b/, 'galileo-foc'],
  [/^BEIDOU-3 M\d/, 'beidou-3-meo'], [/^BEIDOU-3 IGSO/, 'beidou-3-igso'],
  [/\bGLONASS-K/, 'glonass-k'], [/\bGLONASS-M/, 'glonass-m'],
  [/^GOES[- ]1[6-9]\b/, 'satellite'], [/^NOAA[- ]21\b/, 'noaa21'],
  [/^SENTINEL[- ]1[A-D]\b/, 'sentinel-1'], [/^SENTINEL[- ]2[A-C]\b/, 'sentinel-2'],
  [/^SENTINEL[- ]3[A-D]\b/, 'sentinel-3'], [/^SENTINEL[- ]5P\b/, 'sentinel-5p'],
  [/^METOP-[ABC]\b/, 'metop'], [/^(?:FENGYUN[- ]?3|FY-3)/, 'fengyun-3'], [/^METEOR-M 2/, 'meteor-m2'],
  [/^ICEYE[- ]/, 'iceye'], [/^SKYSAT[- ]/, 'skysat'], [/^UMBRA[- ]/, 'umbra'],
  [/^WORLDVIEW-3\b/, 'worldview-3'], [/^TERRASAR-X\b/, 'terrasar-x'], [/^EARTHCARE\b/, 'earthcare'],
  [/^CRYOSAT[- ]2\b/, 'cryosat-2'], [/^ENVISAT\b/, 'envisat'], [/^NISAR\b/, 'nisar'], [/^SWARM [ABC]\b/, 'swarm'],
  [/^CREW DRAGON\b/, 'dragon-crew'], [/^(?:CARGO DRAGON|DRAGON CRS)\b/, 'dragon-cargo'],
  [/^SOYUZ[- ]MS/, 'soyuz-ms'], [/^PROGRESS[- ]MS/, 'progress-ms'],
  [/^SHENZHOU[- ]\d/, 'shenzhou'], [/^TIANZHOU[- ]\d/, 'tianzhou'],
];
const stages = [
  [/^FALCON 9\b/, 'falcon9-upper'], [/^ATLAS (?:5|V)\b/, 'atlas5-centaur'],
  [/^CZ-2C\b/, 'cz2c-stage2'], [/^CZ-2D\b/, 'cz2d-stage2'], [/^CZ-4/, 'cz4-stage3'],
  [/^FREGAT\b/, 'fregat'], [/^SL-8\b/, 'kosmos3m-stage2'], [/^SL-12 R\/B\(2\)/, 'blok-dm'],
];
const fragments = Object.keys(models).filter(key => key.startsWith('debris-'));
const buses = ['bus-boeing-702', 'bus-eurostar-e3000', 'bus-a2100ax'];
const small = ['cubesat-1u', 'cubesat-3u', 'cubesat-3u-wings', 'cubesat-6u-wings', 'cubesat-12u-wings'];

function describe(key, representative = false) {
  const source = key === 'grab-1' ? 'V4 flight reconstruction'
    : key === 'iss' || key === 'satellite' ? 'NASA' : 'Space Radar';
  const label = (representative ? 'Representative model · ' : '') + models[key] + ' · ' + source;
  return { key, label, representative };
}

export function spacecraftFor(record) {
  const model = record[16]?.model;
  if (model && Object.hasOwn(models, model)) return describe(model);
  const [id, rawName] = record;
  if(!releaseAssets.grab && (Number(id)===46 || model==='grab-1'))return describe('lageos',true);
  const [type, owner, orbit, purposes = []] = record.slice(12);
  const name = rawName.trim().toUpperCase();
  // Keep the same stand-in across reloads, even when the element epoch changes.
  const pick = options => describe(options[(Number(id) >>> 0) % options.length], true);
  // A fragment can inherit its parent's mission name.
  if (type === 'debris' || /\b(?:DEB|DEBRIS|FRAGMENT)\b/.test(name)) return pick(fragments);
  if (type === 'rocket-body' || /\b(?:R\/B|AKM|RB\/)\b/.test(name)) {
    const stage = stages.find(([pattern]) => pattern.test(name));
    return stage ? describe(stage[1]) : pick(['atlas5-centaur', 'kosmos3m-stage2', 'cz4-stage3']);
  }
  if (Object.hasOwn(missions, id)) return describe(missions[id]);
  const family = families.find(([pattern]) => pattern.test(name));
  if (family) return describe(family[1]);
  const starlink = /^STARLINK[- ](\d+)/.exec(name);
  if (starlink) return describe(Number(starlink[1]) < 10000 ? 'starlink-v1' : 'starlink-v2mini', true);
  const gps = Number(/^NAVSTAR (\d+)/.exec(name)?.[1]);
  if (gps >= 77) return describe('gps-iii');
  if (gps >= 65) return describe('gps-iif');
  if (gps >= 43) return describe('gps-iir');
  if (/^IRIDIUM\b/.test(name)) return describe('iridium-next', true);
  if (/^GLOBALSTAR\b/.test(name)) return describe('globalstar-2', true);
  if (/^CAPELLA[- ]/.test(name)) return describe('capella-acadia', true);
  if (/\bGLONASS\b/.test(name)) return describe('glonass-m', true);
  if (/^(?:FLOCK|LEMUR)[- ]/.test(name)) return describe('cubesat-3u-wings', true);
  if (orbit === 'GEO') return owner === 'PRC' ? describe('bus-dfh-4', true) : pick(buses);
  if (purposes.includes('Navigation')) return describe('gps-iir', true);
  if (purposes.includes('Weather')) return describe('metop', true);
  if (purposes.includes('Earth observation')) return pick(['skysat', 'iceye', 'cubesat-12u-wings']);
  if (purposes.includes('Communications') || /^(?:KUIPER|QIANFAN)[- ]/.test(name)) return pick(['oneweb', 'iridium-next', 'globalstar-2']);
  return pick(small);
}
