// Rebuild the viewer's public, site-level snapshot from Jonathan McDowell's
// GCAT launch history and sites table. No launch-pad coordinates are used.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { buildModel } from './spaceport-model.mjs';

const dir = 'public/orbit-assets/spaceports';
export const sources = {
  sites: 'https://planet4589.org/space/gcat/tsv/tables/sites.tsv',
  history: 'https://planet4589.org/space/gcat/tsv/launch/launch.tsv',
};
async function table(key) {
  const file = '.orbital-cache/spaceport-' + key + '.tsv';
  if (process.argv.includes('--refresh')) {
    const response = await fetch(sources[key]);
    if (!response.ok) throw Error(response.statusText);
    const text = await response.text();
    if (!text.startsWith(key === 'sites' ? '#Site\t' : '#Launch_Tag\t')) throw Error('Invalid GCAT table');
    await writeFile(file, text);
  }
  return parseTable(await readFile(file,'utf8'));
}

export function parseTable(text) {
  const [header, stamp, ...lines] = text.trimEnd().split(/\r?\n/);
  const keys = header.slice(1).split('\t');
  return { stamp: stamp.slice(10, 21).trim(), rows: lines.map(line => {
    const cells = line.split('\t');
    return Object.fromEntries(keys.map((k, i) => [k, cells[i]?.trim()]));
  }) };
}

export function buildSites({rows:directory},{rows:history,stamp}){
  const sites = new Map(directory.map(entry => [entry.Site, entry]));

  // Primary GCAT code followed by aliases of the same complex. Keep adjacent
  // but distinct spaceports such as Kennedy and Canaveral separate.
  const groups = [
    ['kennedy','Kennedy Space Center','Florida, USA','KSC','assembly','coast'],
    ['canaveral','Cape Canaveral','Florida, USA','CC SPFL SPFLA','twin','coast'],
    ['vandenberg','Vandenberg','California, USA','V VS VSFB VSFBS PA','tower','coast','Point Arguello'],
    ['wallops','Wallops Island','Virginia, USA','WI WIMB MARS','lattice','coast','Mid-Atlantic Regional Spaceport'],
    ['starbase','Starbase','Texas, USA','STB','highbay','coast','Boca Chica'],
    ['kodiak','Pacific Spaceport Complex','Alaska, USA','PSCA KLC','tower','alpine','Kodiak'],
    ['kauai','Kauaʻi','Hawaiʻi, USA','KAU','lattice','island','Kauai'],
    ['mojave','Mojave Air & Space Port','California, USA','MHV','air','desert'],
    ['china-lake','China Lake','California, USA','NOTS','air','desert'],
    ['edwards','Edwards','California, USA','EAFB','air','desert'],
    ['baikonur','Baikonur Cosmodrome','Kazakhstan','GIK-5 NIIP-5','clamshell','steppe','Baykonur'],
    ['plesetsk','Plesetsk Cosmodrome','Russia','GIK-1 NIIP-53 GNIIPV GNIIP','clamshell','forest'],
    ['vostochny','Vostochny Cosmodrome','Russia','VOST','assembly','forest','Vostochniy'],
    ['kapustin-yar','Kapustin Yar','Russia','GTsP-4 GTsMP-4','lattice','steppe'],
    ['svobodny','Svobodny','Russia','GIK-2','tower','forest'],
    ['yasny','Yasny','Russia','YAS','tower','steppe'],
    ['barents','Barents Sea','Arctic Ocean','BLA','sea','alpine'],
    ['kourou','Guiana Space Centre','French Guiana, France','CSG','twin','tropical','Kourou'],
    ['alcantara','Alcântara Space Center','Brazil','ALCA','tower','tropical'],
    ['hammaguir','Hammaguir','Algeria','HMG','lattice','desert'],
    ['san-marco','San Marco Platform','Off Kenya','SMLC','sea','island','Malindi Broglio'],
    ['jiuquan','Jiuquan','China','JQ','twin','desert'],
    ['xichang','Xichang','China','XSC','tower','forest'],
    ['taiyuan','Taiyuan','China','TYSC TYSC?','lattice','steppe'],
    ['wenchang','Wenchang','Hainan, China','WEN','assembly','tropical'],
    ['hainan','Hainan Commercial Spaceport','China','HCSLS','twin','tropical','Wenchang'],
    ['yellow-sea','Yellow Sea','Off China','HHAI','sea','coast','Huang Hai'],
    ['east-china-sea','East China Sea','Western Pacific','ECS','sea','island'],
    ['yangjiang','Yangjiang','South China Sea','YJ','sea','tropical'],
    ['tanegashima','Tanegashima Space Center','Japan','TNSC','twin','island'],
    ['uchinoura','Uchinoura Space Center','Japan','USC KASC','lattice','forest','Kagoshima'],
    ['kii','Spaceport Kii','Japan','KII','tower','forest','Kushimoto'],
    ['sriharikota','Satish Dhawan Space Centre','India','SHAR SDSC','assembly','tropical','Sriharikota'],
    ['andoya','Andøya Spaceport','Norway','AND','lattice','alpine','Andoya'],
    ['gando','Gando','Canary Islands, Spain','GANC','air','island','Gran Canaria'],
    ['cornwall','Spaceport Cornwall','United Kingdom','NEWQ','air','coast','Newquay'],
    ['palmachim','Palmachim','Israel','PALB','tower','coast'],
    ['semnan','Semnan','Iran','SEM','lattice','desert'],
    ['shahroud','Shahroud','Iran','SHAHR','tower','desert'],
    ['sohae','Sohae','North Korea','SOHAE','tower','coast'],
    ['tonghae','Tonghae','North Korea','TONGH','lattice','forest'],
    ['naro','Naro Space Center','South Korea','NARO','twin','island'],
    ['jeju','Jeju','Off South Korea','JEJU','sea','island'],
    ['mahia','Māhia Peninsula','New Zealand','MAHIA','lattice','island','Rocket Lab LC-1'],
    ['woomera','Woomera','Australia','WOO','lattice','desert'],
    ['bowen','Bowen Orbital Spaceport','Australia','BOWEN','tower','tropical'],
    ['kwajalein','Kwajalein Atoll','Marshall Islands','KMR','lattice','island','Omelek'],
    ['sea-launch','Sea Launch','Equatorial Pacific','KLA','sea','tropical','Kiritimati Odyssey'],
    // Additional orbital projects. These have no orbital attempt in this snapshot.
    ['saxavord','SaxaVord Spaceport','Shetland, United Kingdom','','lattice','alpine','Unst',[-0.79,60.82],'https://www.caa.co.uk/newsroom/news/uks-first-vertical-launch-approved-by-civil-aviation-authority/'],
    ['esrange','Esrange Space Center','Sweden','ESR','tower','alpine','Kiruna',null,'https://sscspace.com/services/satellite-launch-and-rocket-test-services/satellite-launches/'],
    ['nova-scotia','Spaceport Nova Scotia','Canada','CANSO','lattice','forest','Canso',null,'https://cdn.maritimelaunch.com/news/isar-aerospace-starts-build-out-of-launch-site-at-spaceport-nova-scotia'],
    ['etlaq','Etlaq Spaceport','Oman','ETLAQ','tower','desert','Duqm',null,'https://www.etlaq.om/'],
    ['hokkaido','Hokkaido Spaceport','Japan','TAIKI','lattice','forest','Taiki',null,'https://hokkaidospaceport.com/en/news/2314'],
    ['kulasekarapattinam','Kulasekarapattinam','India','','tower','coast','Tamil Nadu',[78.05,8.44],'https://www.isro.gov.in/ISRO_EN/SSLVLaunchComplexKulasekarapattinam.html'],
  ];
  const aliases = new Map();
  const features = groups.map(([id,name,region,keys,design,terrain,alias='',point,source]) => {
    const codes = keys.split(' ').filter(Boolean);
    const location = sites.get(codes[0]);
    const coordinates = point ?? [location?.Longitude, location?.Latitude].map(v=>Number(parseFloat(v).toFixed(2)));
    if (!coordinates.every((n,i)=>Number.isFinite(n) && Math.abs(n)<=(i?90:180))) throw Error('Missing location for ' + id);
    const type = design === 'sea' ? 'Sea' : design === 'air' ? 'Air' : 'Land';
    const properties = {id, name, region, alias, type, modes:[type], codes, attempts:0, airDepartures:0, first:null, last:null,
      design, terrain, model:id+'.glb', source:source ?? 'https://planet4589.org/space/gcat/web/launch/ldes.html'};
    for (const k of codes) {
      if (aliases.has(k)) throw Error('Duplicated code '+k);
      aliases.set(k, properties);
    }
    return { type:'Feature', geometry:{type:'Point',coordinates}, properties };
  });
  const missing = new Set();
  for (const row of history) {
    if (!/^[OD][SF]/.test(row.LaunchCode)) continue;
    const p = aliases.get(row.Launch_Site);
    if (!p) { missing.add(row.Launch_Site); continue; }
    const year = Number(row.Launch_Date.slice(0,4));
    if (!Number.isInteger(year)) throw Error('Invalid launch year');
    p.attempts++;
    // Air-launched records list the departure airport under Launch_Site and
    // the airborne release region separately. Some airports also launch from land.
    if (row.Ascent_Site && row.Ascent_Site !== '-') {
      p.airDepartures++;
      if (!p.modes.includes('Air')) p.modes.push('Air');
    }
    p.first = Math.min(p.first ?? year, year);
    p.last = Math.max(p.last ?? year, year);
  }
  if (missing.size) throw Error('Review new GCAT sites before rebuilding: '+[...missing]);
  for(const {properties:p} of features)p.era=p.last===null?'New':p.last>=2020?'Recent':'Earlier';
  features.sort((a,b)=>b.properties.attempts-a.properties.attempts || a.properties.name.localeCompare(b.properties.name));
  const catalog = {type:'FeatureCollection', updated:stamp, sources,
    attribution:'Adapted from GCAT by Jonathan C. McDowell (https://planet4589.org/space/gcat/), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Historical aliases combined. Locations approximate. Includes selected additional projects. Models illustrative.',
    features};
  return catalog;
}

if(import.meta.main){
  await mkdir('.orbital-cache',{recursive:true});
  const catalog=buildSites(await table('sites'),await table('history'));
  const {features,updated:stamp}=catalog;
  await mkdir(dir,{recursive:true});
  for(const {properties:p} of features)await writeFile(dir+'/'+p.model,await buildModel(p));
  await writeFile(dir+'/sites.geojson',JSON.stringify(catalog,null,2)+'\n');
  const columns = ['id','name','region','longitude','latitude','type','modes','era','attempts','airDepartures','first','last','model','source'];
  const csv = features.map(({properties,geometry}) => {
    const [longitude,latitude] = geometry.coordinates;
    const row = {...properties,longitude,latitude,modes:properties.modes.join(' + ')};
    return columns.map(key=>typeof row[key] === 'string' ? '"'+row[key].replaceAll('"','""')+'"' : row[key]).join(',');
  });
  await writeFile(dir+'/sites.csv','\uFEFF'+[columns.join(','),...csv].join('\r\n')+'\r\n');
  console.log(stamp, features.length,'sites,',features.filter(f=>f.properties.attempts).length,'with orbital records,',features.reduce((t,f)=>t+f.properties.attempts,0),'attempts');
}
