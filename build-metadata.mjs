import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { catalogIdentity } from './elements.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
export const catalogSources = {
  satcat: ['satcat-metadata.csv', 'https://celestrak.org/pub/satcat.csv'],
  owners: ['satcat-owners.html', 'https://celestrak.org/satcat/sources.php'],
  payloads: ['gcat-payloads.tsv', 'https://planet4589.org/space/gcat/tsv/cat/psatcat.tsv'],
  active: ['gcat-active.tsv', 'https://planet4589.org/space/gcat/tsv/derived/active.tsv'],
};
const types = { PAY: 'payload', 'R/B': 'rocket-body', DEB: 'debris' };
const missionGroups = {
  COM: 'Communications', NAV: 'Navigation', IMG: 'Earth observation', 'IMG-R': 'Earth observation', EOSCI: 'Earth observation',
  MET: 'Weather', 'MET-RO': 'Weather', AST: 'Science', BIO: 'Science', GEOD: 'Science', MGRAV: 'Science', SCI: 'Science', PLAN: 'Science',
  SS: 'Spaceflight & support', INF: 'Spaceflight & support', RV: 'Spaceflight & support',
  EW: 'Defense & intelligence', SIG: 'Defense & intelligence', TARG: 'Defense & intelligence', WEAPON: 'Defense & intelligence',
  CAL: 'Technology & education', TECH: 'Technology & education', EDU: 'Technology & education', MISC: 'Other mission',
};

function text(fragment) {
  return fragment.replace(/<[^>]+>/g, '').replace(/&(?:amp|nbsp|quot|#39);/g, entity => ({
    '&amp;': '&', '&nbsp;': ' ', '&quot;': '"', '&#39;': "'",
  })[entity]).replace(/\s+/g, ' ').trim();
}

export function ownerNames(html) {
  const labels = Object.create(null);
  for (const match of html.matchAll(/<tr\b[^>]*>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<td\b[^>]*>([\s\S]*?)<\/td>/gi)) {
    const code = text(match[1]);
    if (/^[A-Z0-9]{2,5}$/.test(code)) labels[code] = text(match[2]);
  }
  if (!labels.US || !labels.PRC) throw new Error('The SATCAT owner-code table could not be read');
  return { ...labels, PRC: 'China', CIS: 'CIS / former USSR', SKOR: 'South Korea', NKOR: 'North Korea' };
}

export function catalogMissions(tsv) {
  const [header, ...rows] = tsv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const fields = header.split('\t');
  const category = fields.indexOf('Category');
  if (fields[0] !== '#JCAT' || category < 0) throw new Error('The GCAT payload table could not be read');
  const missions = new Map();
  for (const line of rows) {
    if (!line.startsWith('S')) continue;
    const fields = line.split('\t');
    const match = /^S(\d+)$/.exec(fields[0].trim());
    if (!match) continue;
    const groups = (fields[category] ?? '').split('/').map(token => missionGroups[token.trim().replace(/\*$/, '')]).filter(Boolean);
    if (groups.length) missions.set(String(Number(match[1])), [...new Set(groups)]);
  }
  if (!missions.size) throw new Error('The GCAT payload table returned no known purposes');
  return missions;
}

async function readSource([filename, url], local) {
  if (local) return fs.readFile(join(root, '.orbital-cache', filename), 'utf8');
  const response = await fetch(url, { headers: { 'User-Agent': 'OrbitalField/1.0' }, signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.text();
}

export function satelliteLabels(satcat) {
  const objects = Object.create(null);
  for (const row of parse(satcat, { columns: true, bom: true, skip_empty_lines: true })) {
    const id = row.NORAD_CAT_ID;
    if (!/^[1-9]\d{0,8}$/.test(id ?? '')) continue;
    const owner = /^[A-Z0-9]{2,5}$/.test(row.OWNER) && !['UNK', 'TBD'].includes(row.OWNER) ? row.OWNER : '';
    const type = types[row.OBJECT_TYPE] ?? '';
    const info = catalogIdentity(row);
    if (info) objects[id] = [owner, type, null, info];
    else if (owner || type) objects[id] = [owner, type];
  }
  if (Object.keys(objects).length < 10000) throw new Error('The SATCAT download does not contain a full catalog');
  return objects;
}

export function combineLabels(objects,missions){
  objects=structuredClone(objects);
  for (const [id, groups] of missions) {
    const record = objects[id] ?? ['', 'payload'];
    if (record[1] && record[1] !== 'payload') continue;
    objects[id] = [record[0], 'payload', groups, ...record.slice(3)];
  }
  return objects;
}

if(import.meta.main){
  const local = process.argv.includes('--local');
  const [satcat, owners, payloads, active] = await Promise.all(Object.values(catalogSources).map(source => readSource(source, local)));
  const objects=combineLabels(satelliteLabels(satcat),new Map([...catalogMissions(payloads),...catalogMissions(active)]));
  const snapshot = { generatedAt: new Date().toISOString(), owners: ownerNames(owners), objects };
  const path = join(root, 'data', 'catalog-labels.json.gz');
  await fs.writeFile(`${path}.part`, gzipSync(JSON.stringify(snapshot)));
  await fs.rename(`${path}.part`, path);
  console.log(`Catalog labels saved for ${Object.keys(objects).length.toLocaleString()} objects`);
}
