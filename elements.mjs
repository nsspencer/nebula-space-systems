import { parse } from 'csv-parse/sync';

const requiredNumbers = ['MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY'];
const otherNumbers = ['BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'];

function utcEpoch(value) {
  if (typeof value !== 'string') return NaN;
  value = value.trim();
  // Date.parse normalizes impossible dates such as 2025-02-29.
  const parts = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.exec(value);
  if (!parts) return NaN;
  const [year, month, day] = parts.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return NaN;
  const timestamp = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`;
  return Date.parse(timestamp);
}

function numeric(value) {
  return typeof value === 'number' ? Number.isFinite(value) :
    typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim()) && Number.isFinite(Number(value));
}

// Keep identity separate from the fixed-width element records used by SGP4,
// scenario exports and overlays. Decode only the satellite a viewer selects.
export function catalogIdentity(row) {
  const code = String(row.OBJECT_ID || row.cospar || '').trim().toUpperCase();
  const designator = /^\d{4}-\d{3}[A-Z0-9]{0,4}$/.test(code) ? code : '';
  const value = String(row.LAUNCH_DATE || row.launchDate || '').trim();
  const date = /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(utcEpoch(value+'T00:00:00Z')) ? value : '';
  const status = /^[+\-PBDXS]$/.test(row.OPS_STATUS_CODE ?? '') ? row.OPS_STATUS_CODE : '';
  const site = /^[A-Z0-9-]{2,8}$/.test(row.SITE ?? '') && !['UNK','TBD'].includes(row.SITE) ? row.SITE : '';
  return designator || date || status || site ? [designator,date,status,site].join('|') : '';
}

function ommRecord(row, identities) {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.NORAD_CAT_ID ?? '').trim().replace(/^0+/, '');
  const epoch = utcEpoch(row.EPOCH);
  if (!/^[1-9]\d{0,8}$/.test(id) || !Number.isFinite(epoch)) return null;
  if (row.MEAN_ELEMENT_THEORY && row.MEAN_ELEMENT_THEORY !== 'SGP4') return null;
  if (row.EPHEMERIS_TYPE && Number(row.EPHEMERIS_TYPE) !== 0) return null;
  const values = requiredNumbers.map(key => row[key]);
  if (!values.every(numeric)) return null;
  const [motion, eccentricity, inclination] = values.map(Number);
  if (motion <= 0 || eccentricity < 0 || eccentricity >= 1 || inclination < 0 || inclination > 180 ||
      values.slice(3).some(v => Number(v) < 0 || Number(v) > 360)) return null;
  const fit = otherNumbers.map(key => row[key] == null || row[key] === '' ? 0 : row[key]);
  if (!fit.every(numeric)) return null;
  const record = [id, cleanName(row.OBJECT_NAME, id), epoch, ...values.map(Number), ...fit.map(Number)];
  if (row.objectType || row.countryCode || row.orbitClass) {
    record.push(String(row.objectType ?? ''), String(row.countryCode ?? ''), String(row.orbitClass ?? ''));
  }
  if (identities) {
    const info = catalogIdentity(row);
    if (info) identities[id] = info;
  }
  return record;
}

function cleanName(value, id) {
  return String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 90) || `NORAD ${id}`;
}

function tleId(field) {
  const lead = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.indexOf(field[0]);
  return lead < 0 ? String(Number(field)) : String((lead + 10) * 10000 + Number(field.slice(1)));
}

function tleChecksum(line) {
  if (line.length !== 69 || !/\d$/.test(line)) return false;
  let sum = 0;
  for (const character of line.slice(0, 68)) {
    if (character === '-') sum += 1;
    if (/\d/.test(character)) sum += Number(character);
  }
  return sum % 10 === Number(line[68]);
}

// Validate the data at ingestion without initializing an orbit. Even
// satellite.js twoline2satrec() initializes and propagates to epoch.
function tleEpoch(line, second) {
  if (!/^\d{2}\d{3}\.\d{8}$/.test(line.slice(18, 32))) return NaN;
  const yy = Number(line.slice(18, 20)), year = yy < 57 ? 2000 + yy : 1900 + yy;
  const day = Number(line.slice(20, 23));
  const jan1 = Date.UTC(year, 0, 1);
  // Day 000 is the previous December 31 in historical TLEs.
  if (day > (Date.UTC(year + 1, 0, 1) - jan1) / 86400000) return NaN;
  const packed = /^[ +\-]\d{5}[+-]\d$/;
  if (!numeric(line.slice(33, 43)) || !packed.test(line.slice(44, 52)) || !packed.test(line.slice(53, 61))) return NaN;
  const angle = (start, max) => {
    const field = second.slice(start, start + 8);
    return numeric(field) && Number(field) >= 0 && Number(field) <= max;
  };
  const motion = second.slice(52, 63);
  if (!angle(8, 180) || !angle(17, 360) || !/^\d{7}$/.test(second.slice(26, 33)) ||
      !angle(34, 360) || !angle(43, 360) || !numeric(motion) || Number(motion) <= 0) return NaN;
  const fractionMs = Math.round(Number(line.slice(24, 32)) * 86400000 / 1e8);
  return jan1 + (day - 1) * 86400000 + fractionMs;
}

function parseTles(raw) {
  const rows = raw.split(/\r?\n/).map(line => line.trimEnd()).filter(line => line.trim());
  const records = [];
  let name = '';
  for (let index = 0; index < rows.length; index += 1) {
    const line = rows[index];
    if (!line.startsWith('1 ')) {
      name = line.startsWith('0 ') ? line.slice(2) : line;
      continue;
    }
    const second = rows[++index] ?? '';
    const field = line.slice(2, 7);
    if (!second.startsWith('2 ') || field !== second.slice(2, 7) || !/^(?:\d{5}|[A-HJ-NP-Z]\d{4})$/.test(field) || !tleChecksum(line) || !tleChecksum(second)) {
      throw new Error(`Invalid TLE pair at line ${index}`);
    }
    const id = tleId(field);
    const epoch = tleEpoch(line, second);
    if (!Number.isFinite(epoch)) throw new Error(`Invalid orbital elements for ${id}`);
    records.push([id, cleanName(name, id), epoch, line, second]);
    name = '';
  }
  return records;
}

export function parseElements(raw, { strict = false, identities } = {}) {
  const trimmed = raw.trimStart();
  let records;
  if (/^[\[{]/.test(trimmed)) {
    const parsed = JSON.parse(trimmed);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    records = rows.map(row=>ommRecord(row,identities));
  } else if (/^"?(?:OBJECT_NAME|noradId|CCSDS_OMM_VERS|NORAD_CAT_ID)"?,/i.test(trimmed)) {
    records = parse(trimmed, { columns: true, bom: true, skip_empty_lines: true }).map(row=>ommRecord(row,identities));
  } else {
    records = parseTles(trimmed);
  }
  if (strict && records.some(record => !record)) throw new Error('An OMM record has missing or invalid elements');
  records = records.filter(Boolean);
  if (!records.length) throw new Error('No valid TLE or OMM records in the input');
  return records;
}

export function catalogElements(raw, options) {
  const identities=Object.create(null);
  const elements=parseElements(raw,{...options,identities});
  return {elements,...(Object.keys(identities).length && {identities})};
}

export function mergeElements(...catalogs) {
  const merged = new Map();
  for (const catalog of catalogs) {
    for (const record of catalog) {
      const existing = merged.get(record[0]);
      if (!existing || record[2] >= existing[2]) merged.set(record[0], record);
    }
  }
  return [...merged.values()];
}

// Keep the newest raw public record available to the browser if a pushed
// replacement passes syntax checks but cannot be propagated at its epoch.
export function catalogInputs(full, active, push) {
  const base = mergeElements(full, active);
  if (!push.length) return { elements: base };
  const byId = new Map(base.map(row => [row[0], row]));
  const pushFallbacks = Object.create(null);
  for (const row of push) {
    const id = row[0], previous = byId.get(id);
    if (previous && row[2] < previous[2]) continue;
    if (!Object.hasOwn(pushFallbacks, id)) pushFallbacks[id] = previous ?? null;
    byId.set(id, row);
  }
  return { elements: [...byId.values()], pushFallbacks };
}
