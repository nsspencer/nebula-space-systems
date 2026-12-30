import { createServer } from 'node:http';
import {annualExamples} from './public/meridian-examples.mjs';
import {scienceFiles} from './public/science-python-lock.mjs';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, readdirSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import { BlockList, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { createGzip, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { mergeElements, catalogElements } from './elements.mjs';
import { catalogRecords } from './catalog-records.mjs';
import { tileArgs, tileSource } from './public/orbit-imagery.mjs';
import { createWeather, liveCloudTime } from './weather.mjs';
import { createLightning } from './lightning.mjs';
import { modelFiles } from './public/spacecraft.mjs';
import { catalogPublisher } from './hosting/catalog.mjs';
import {refreshBroad,supplementalLabel} from './hosting/broad-catalog.mjs';
import { refreshActive, publicActive } from './hosting/active.mjs';
import { boundedWriter, MiB } from './hosting/cache.mjs';
import { accepts, productionAssets, sendFile, trafficGuard } from './hosting/http.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const hour = 3600000;
const maxInput = 25 * 1024 * 1024;
const aboveUs = 'https://aboveus.space';
const celesTrak = 'https://celestrak.org';
export const assets = new Map([
  ...['hdf5_hl.js','hdf5_util.js','file_handlers.js'].map(name=>['/vendor/h5/'+name,
    ['node_modules/h5wasm/dist/esm/'+name,'text/javascript; charset=utf-8']]),
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/credits.html', ['public/credits.html','text/html; charset=utf-8']],
  ...Object.entries({
    'nebula-space-systems':'LICENSE',
    'three':'node_modules/three/LICENSE',
    'echarts':'node_modules/echarts/LICENSE',
    'echarts-notice':'node_modules/echarts/NOTICE',
    'echarts-d3':'node_modules/echarts/licenses/LICENSE-d3',
    'zrender':'node_modules/zrender/LICENSE',
    'tslib':'node_modules/echarts/node_modules/tslib/LICENSE.txt',
    'satellite-js':'node_modules/satellite.js/LICENSE.md',
    'satellite-bulk':'node_modules/satellite-bulk/LICENSE.md',
    'ibm-plex-mono':'node_modules/@fontsource/ibm-plex-mono/LICENSE',
    'cormorant-garamond':'node_modules/@fontsource/cormorant-garamond/LICENSE',
    'h5wasm':'node_modules/h5wasm/LICENSE.txt',
    'csv-parse':'node_modules/csv-parse/LICENSE',
    'launch-sites':'public/orbit-assets/spaceports/README.txt',
  }).map(([name,file])=>['/notices/'+name+'.txt',[file,'text/plain; charset=utf-8']]),
  ['/style.css', ['public/style.css', 'text/css; charset=utf-8']],
  ['/app.mjs', ['public/app.mjs', 'text/javascript; charset=utf-8']],
  ['/tidewatch.json', ['output/Tidewatch-study.json', 'application/json; charset=utf-8']],
  ['/tidewatch-selected.json', ['output/Tidewatch-selected.json', 'application/json; charset=utf-8']],
  ['/tidewatch-advanced.json', ['output/Tidewatch-advanced.json', 'application/json; charset=utf-8']],
  ['/tidewatch-fleet.json', ['output/Tidewatch-fleet.json', 'application/json; charset=utf-8']],
  ['/tidewatch-fleet-study.json', ['output/Tidewatch-fleet-study.json', 'application/json; charset=utf-8']],
  ['/aster-rf.json', ['output/Aster-RF.json', 'application/json; charset=utf-8']],
  ['/sable.json', ['output/Sable/Sable-study.json', 'application/json; charset=utf-8']],
  ['/sable-system.json', ['output/Sable-system.json', 'application/json; charset=utf-8']],
  ['/kestrel.json', ['output/Kestrel/Kestrel.json', 'application/json; charset=utf-8']],
  ...Object.entries(annualExamples).flatMap(([id,folder])=>[
    ['/'+id+'.json', ['output/Meridian-Year/'+folder+'/scenario.json','application/json; charset=utf-8']],
    ['/'+id+'-flight.json', ['output/Meridian-Year/'+folder+'/flight.json','application/json; charset=utf-8']],
    ['/'+id+'-transfers.json', ['output/Meridian-Year/'+folder+'/transfers.json','application/json; charset=utf-8']],
    ['/'+id+'-products.json', ['output/Meridian-Year/'+folder+'/products.json','application/json; charset=utf-8']]
  ]),
  ['/meridian-year.html', ['output/Meridian-Year/Meridian-Year.html', 'text/html; charset=utf-8']],
  ['/meridian-orbits.html', ['output/Meridian-Orbit/orbits.html', 'text/html; charset=utf-8']],
  ['/meridian-planning.json', ['output/Meridian-Year/array-trade/scenario.json', 'application/json; charset=utf-8']],
  ['/systems.json', ['output/Spacecraft-systems/Orbit-lab.json', 'application/json; charset=utf-8']],
  ['/radiation.json', ['output/Radiation/Seven-orbits.json', 'application/json; charset=utf-8']],
  ['/polar-reference.json', ['output/Radiation/Polar-reference.json', 'application/json; charset=utf-8']],
  ['/radiation-maps.bin', ['public/radiation-maps.bin', 'application/octet-stream']],
  ['/kestrel/index.html', ['output/Kestrel/index.html', 'text/html; charset=utf-8']],
  ['/kestrel.zip', ['output/Kestrel.zip', 'application/zip']],
  ['/sable-selected.json', ['output/Sable/Sable-selected.json', 'application/json; charset=utf-8']],
  ['/sable-validation/index.html', ['output/Sable-validation/index.html', 'text/html; charset=utf-8']],
  ['/sable-validation/results.json', ['output/Sable-validation/results.json', 'application/json; charset=utf-8']],
  ['/sable-validation/trade.csv', ['output/Sable-validation/trade.csv', 'text/csv; charset=utf-8']],
  ...['study','selected'].flatMap(id=>['links','margin','duration'].map(field=>{
    const csv=id+'-'+field+'.csv';
    return ['/sable-validation/'+csv,['output/Sable-validation/'+csv,'text/csv; charset=utf-8']];
  })),
  ['/rf-reference.json', ['validation/rf-reference.json', 'application/json; charset=utf-8']],
  ['/validation-bundle.json', ['public/validation-bundle.json', 'application/json; charset=utf-8']],
  ['/annual-reference.json', ['public/annual-reference.json', 'application/json; charset=utf-8']],
  ...['stanford-reference','policy','eop'].map(name=>['/gmat-'+name+'.json',['validation/inputs/gmat-'+name+'.json','application/json; charset=utf-8']]),
  ['/inspect', ['public/inspect.html','text/html; charset=utf-8']],
  ['/science-python-frame',['public/science-python-frame.html','text/html; charset=utf-8']],
  ...scienceFiles.map(name=>['/science-python/'+name,['data/science-python/'+name,'application/octet-stream']]),
  ['/inspect.css', ['public/inspect.css','text/css; charset=utf-8']],
  ['/compute-kernel.wasm', ['public/compute-kernel.wasm', 'application/wasm']],
  ['/tidewatch-validation.html', ['output/Tidewatch-validation/index.html', 'text/html; charset=utf-8']],
  ['/tidewatch-footprint.jpg', ['output/Tidewatch-advanced-footprint.jpg', 'image/jpeg']],
  ['/art.mjs', ['public/art.mjs', 'text/javascript; charset=utf-8']],
  ['/sky-gpu.mjs', ['public/sky-gpu.mjs', 'text/javascript; charset=utf-8']],
  ['/sky-packet.mjs', ['public/sky-packet.mjs', 'text/javascript; charset=utf-8']],
  ['/sgp4-batch.mjs', ['public/sgp4-batch.mjs', 'text/javascript; charset=utf-8']],
  ['/astro.mjs', ['public/astro.mjs', 'text/javascript; charset=utf-8']],
  ['/display.mjs', ['public/display.mjs', 'text/javascript; charset=utf-8']],
  ['/analysis-charts.mjs',['public/analysis-charts.mjs','text/javascript; charset=utf-8']],
  ['/vendor/echarts/echarts.esm.min.js',['node_modules/echarts/dist/echarts.esm.min.js','text/javascript; charset=utf-8']],
  ['/worker.mjs', ['public/worker.mjs', 'text/javascript; charset=utf-8']],
  ['/flight.mjs', ['public/flight.mjs', 'text/javascript; charset=utf-8']],
  ['/satellite-panel.mjs', ['public/satellite-panel.mjs', 'text/javascript; charset=utf-8']],
  ['/satellite-telemetry.mjs', ['public/satellite-telemetry.mjs', 'text/javascript; charset=utf-8']],
  ['/satellite-panel.css', ['public/satellite-panel.css', 'text/css; charset=utf-8']],
  ['/workspace.css', ['public/workspace.css', 'text/css; charset=utf-8']],
  ['/panel-layout.css',['public/panel-layout.css','text/css; charset=utf-8']],
  ...['world-map', 'earth-picking', 'surface-geodesy', 'geographiclib-geodesic', 'analysis-panel', 'orbit-analysis', 'analysis-worker',
    'panel-layout','panel-controls','panel-controller','free-spin','ride-motion','ride-motion-editor',
    'mission', 'scenarios','portable-project','portable-dialog', 'timeline', 'trajectory', 'design', 'vehicles', 'studies',
    'coverage', 'coverage-worker', 'reports', 'study-panel', 'region-map', 'orbit-inputs',
    'delivery','delivery-coverage','delivery-editor','delivery-results','coverage-stages','coverage-chain',
    'dispatch-order','delivery-planning','delivery-planning-view','planning-worker',
    'gnss-yaw','attitude-program','attitude-program-editor','attitude-schedule','attitude-schedule-editor','attitude-schedule-worker','attitude-transition','attitude-transition-editor','gimbal','gimbal-editor','attitude-history','attitude-editor','mission-targeting','mission-target-editor','studio-link-budget','studio-link-panel',
    'studio-link-pass','geography','geography-editor','geography-layer','analysis-api','analysis-recipe','analysis-providers','coverage-stream',
    'zonal', 'definitions', 'figures', 'trades', 'coverage-editor', 'trade-panel','result-channel','study-outputs','constellation-panel','fleet-fixture',
    'components','component-catalog','component-math','behavior-wasm','behavior','behavior-library','behavior-editor',
    'behavior-trace','behavior-python','behavior-python-step','civil-altimeter','forces','force-editor','force-calibration','force-calibration-panel','force-data','force-solver','nrlmsise',
    'lab-trade','lab-trade-panel','trade-convergence','experiment','iau','iau-series','utc-offsets','orbit-file',
    'automation-contracts','automation-query','automation-recovery','automation-review-ui','automation-review',
    'workflow-expressions','workflow-plan','workflow-schema','workflow-service',
    'agent-render','agent-camera','automation-physics','plot-schema','mcp-chart','plot-statistics','trace-editor',
    'agent-live','agent-result','agent-policy','agent-settings','agent-site','agent-connect','codex-vscode','agent-relay','agent-guides','ai-chat','ai-providers',
    'lab-model','lab-engine','lab-worker','studio','script-program','script-editor','command-catalog','automation-session','automation-tools','automation-client','object-templates','object-template-panel','report-transform','report-transform-sort','report-transform-schema','automation-reports','automation-coverage','automation-campaign','automation-controls','automation-benchmark','automation-rf','automation-trades','automation-workflow','automation-workflow-panel','automation-catalog','automation-comparison','report-evidence','object-edits','property-edits','automation-lunar','automation-estimate','automation-engineering','engineering-pages','automation-artifacts','automation-artifact-worker','report-designer','report-download','report-input','report-figure','schedule-state','automation-analysis','automation-transfer','extension-contract','specialist-bindings','specialist-state','specialist-rf','specialist-rf-state','specialist-config','specialist-engineering','specialist-radiation','specialist-engineering-state','specialist-radiation-state','report-map','specialist-fields','specialist-panel','specialist-dispatch','automation-worker','automation-panel','studio-plot','studio-layer','studio-script',
    'access-boundaries','run-manifest','studio-desk','studio-catalog','studio-manager','studio-documents','studio-chart','studio-time','report-stream',
    'studio-properties','studio-browser','studio-actions','studio-data','studio-devices','studio-study',
    'studio-spatial','studio-camera','studio-scene','studio-settings','studio-layout','studio-timeline',
    'studio-frames','studio-links','studio-precision','studio-optimizer','studio-schedule','studio-jobs','studio-units','studio-library','studio-inspect',
    'studio-chains','studio-instrument-layer','instrument-math','station-horizon','chain-model',
    'rf-antenna','rf-antenna-editor','rf-antenna-layer','rf-installation','rf-paths','rf-studio','rf-study','rf-study-worker',
    'rf-spectrum','rf-spectrum-worker','rf-spectrum-panel','rf-spectrum-plot','rf-validation',
    'rf-equipment','rf-equipment-editor','rf-environment','rf-environment-editor','rf-electronics','rf-electronics-editor',
    'rf-operations','rf-operations-model','rf-operations-worker','rf-timing','rf-export',
    'studio-export','studio-data-tools',
    'vehicle-systems','vehicle-systems-model','vehicle-systems-worker','igrf14',
    'pnt','pnt-results','pnt-model','pnt-clock','pnt-gnss','pnt-transfer','pnt-settings','pnt-worker','pnt-example',
    'pnt-pose','pnt-hardware','pnt-mount-ui','local-sha256',
    'engineering','engineering-vehicle','engineering-signals','engineering-program','engineering-mission',
    'engineering-worker','engineering-trades','engineering-orbit','engineering-settings','engineering-rehearsal','engineering-geometry','engineering-qualification',
    'engineering-avionics','engineering-navigation','engineering-fleet','engineering-attitude','engineering-calibration',
    'meridian-examples','engineering-batch','engineering-design','engineering-service','engineering-lifetime','engineering-dashboard','engineering-ground','engineering-network','engineering-audit','engineering-meridian','engineering-radiation',
    'radiation','radiation-plots','radiation-settings','radiation-worker','radiation-model','radiation-orbit','radiation-irene','radiation-ephemeris',
    'radiation-transport','radiation-response','radiation-belts','radiation-effects','radiation-pedigree',
    'validation-desk','validation-compute','validation-worker','validation-store','validation-panel',
    'annual-checks','annual-panel','annual-worker','annual-checksum',
    'gmat-reference','gmat-worker','gmat-panel',
    'compute-panel','compute-engine','compute-bench','compute-settings','compute-queue','compute-gpu','compute-worker','mixed-load','mixed-worker',
    'studio-registry','studio-fields','studio-explore','studio-views','studio-workspace','studio-guide','studio-monitor',
    'studio-estimation','mission-sequence','mission-sequence-editor',
    'orbit-exchange','orbit-estimation','estimation-panel','estimation-worker','frame-metadata','tracking-estimation','tracking-panel',
    'calculation-builder','calculation-draft','calculation-library','calculation-preview',
    'mission-stops','systems-schema','measurement-data','scenario-contract','workspace-view','unit-catalog',
    'lunar-schema','body-services','lunar-precision','lunar-study','lunar-panel','lunar-worker',
    'estimation-provenance',
    'worker-protocol','scenario-inspect','inspection-page','inspection-worker','portable-index',
    'extension-schema','extension-worker','extension-client','extension-panel',
    'workflow-runner','science-digest','science-data','science-model','science-python-lock','science-python','science-python-worker',
    'report-chunks','science-contract','science-session','science-execution','science-consent','science-editor','science-results','science-library',
    'science-study','science-study-schema','science-validation','science-links','science-graph','science-dependencies','science-publish','science-environment',
    'science-store','science-memory','science-checkpoint','science-resources','science-estimate',
    'science-solver-schema','science-optimize','science-sampling','science-objective','science-study-editor','science-diagnostics',
    'science-actions','science-summary','science-plan-editor',
    'science-package','science-package-editor','science-modules',
    'science-controls','science-evidence','science-evidence-editor','science-rules',
    'science-code','science-code-editor','science-debug','science-tools',
    'science-vendor','science-columnar','science-arrays','science-mat','science-earth-files','science-netcdf',
    'science-codecs','science-exchange','science-exchange-panel','science-file-worker','science-figures','science-figure-editor',
    'workspace-model','workspace-ui','workspace-results','workspace-markers','catalog-freeze',
    'ground-footprint','link-geometry','link-chart','link-worker','link-panel']
    .map(name => ['/' + name + '.mjs', ['public/' + name + '.mjs', 'text/javascript; charset=utf-8']]),
  ...['science','mission', 'timeline', 'studies','workbench','studio','studio-desk','lab-trade','link','calculation-builder','calculation-library',
    'rf-antenna','rf-spectrum','rf-study','rf-equipment','rf-operations','studio-export','studio-data-tools',
    'vehicle-systems','engineering','radiation','pnt','pnt-mount','script-editor','automation','ai-chat','object-templates','report-designer','validation-desk','compute-panel','studio-engineering','studio-monitor'].map(name => ['/' + name + '.css', ['public/' + name + '.css', 'text/css; charset=utf-8']]),
  ['/spaceports.mjs', ['public/spaceports.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-assets/spaceports/sites.geojson', ['public/orbit-assets/spaceports/sites.geojson', 'application/geo+json']],
  ['/ground-map.mjs', ['public/ground-map.mjs', 'text/javascript; charset=utf-8']],
  ['/map-surface.mjs', ['public/map-surface.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-scene.mjs', ['public/orbit-scene.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-camera.mjs', ['public/orbit-camera.mjs', 'text/javascript; charset=utf-8']],
  ['/spacecraft.mjs', ['public/spacecraft.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-lightning.mjs', ['public/orbit-lightning.mjs', 'text/javascript; charset=utf-8']],
  ['/lightning-feed.mjs', ['public/lightning-feed.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-attitude.mjs', ['public/orbit-attitude.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-earth.mjs', ['public/orbit-earth.mjs', 'text/javascript; charset=utf-8']],
  ['/cloud-motion.mjs', ['cloud-motion.mjs', 'text/javascript; charset=utf-8']],
  ['/cloud-coverage.mjs', ['public/cloud-coverage.mjs', 'text/javascript; charset=utf-8']],
  ['/polar-clouds.mjs', ['public/polar-clouds.mjs', 'text/javascript; charset=utf-8']],
  ['/weather-tracker.mjs', ['public/weather-tracker.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-raster.mjs', ['public/orbit-raster.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-moon.mjs', ['public/orbit-moon.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-terrain.mjs', ['public/orbit-terrain.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-relief.mjs', ['public/orbit-relief.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-imagery.mjs', ['public/orbit-imagery.mjs', 'text/javascript; charset=utf-8']],
  ['/earth-tiles.mjs', ['public/earth-tiles.mjs', 'text/javascript; charset=utf-8']],
  ['/catalog-delivery.mjs', ['public/catalog-delivery.mjs', 'text/javascript; charset=utf-8']],
  ['/site-mode.mjs', ['public/site-mode.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-catalog.mjs', ['public/orbit-catalog.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit-objects.mjs', ['public/orbit-objects.mjs', 'text/javascript; charset=utf-8']],
  ['/orbit.css', ['public/orbit.css', 'text/css; charset=utf-8']],
  ['/vendor/three/three.module.js', ['node_modules/three/build/three.module.js', 'text/javascript; charset=utf-8']],
  ['/vendor/three/three.core.js', ['node_modules/three/build/three.core.js', 'text/javascript; charset=utf-8']],
  ['/vendor/three/addons/loaders/GLTFLoader.js', ['node_modules/three/examples/jsm/loaders/GLTFLoader.js', 'text/javascript; charset=utf-8']],
  ['/vendor/three/addons/libs/meshopt_decoder.module.js', ['node_modules/three/examples/jsm/libs/meshopt_decoder.module.js', 'text/javascript; charset=utf-8']],
  ['/vendor/three/addons/libs/fflate.module.js', ['node_modules/three/examples/jsm/libs/fflate.module.js', 'text/javascript; charset=utf-8']],
  ['/vendor/three/addons/utils/BufferGeometryUtils.js', ['node_modules/three/examples/jsm/utils/BufferGeometryUtils.js', 'text/javascript; charset=utf-8']],
  ['/vendor/three/addons/utils/SkeletonUtils.js', ['node_modules/three/examples/jsm/utils/SkeletonUtils.js', 'text/javascript; charset=utf-8']],
  ['/orbit-assets/earth-day.jpg', ['public/orbit-assets/earth-day.jpg', 'image/jpeg']],
  ['/orbit-assets/moon-lroc.jpg', ['public/orbit-assets/moon-lroc.jpg', 'image/jpeg']],
  ['/orbit-assets/moon-lola.jpg', ['public/orbit-assets/moon-lola.jpg', 'image/jpeg']],
  ['/orbit-assets/earth-day-mobile.jpg', ['public/orbit-assets/earth-day-mobile.jpg', 'image/jpeg']],
  ['/orbit-assets/earth-night.jpg', ['public/orbit-assets/earth-night.jpg', 'image/jpeg']],
  ['/orbit-assets/earth-city-lights-mobile.jpg', ['public/orbit-assets/earth-city-lights-mobile.jpg', 'image/jpeg']],
  ['/orbit-assets/earth-boundaries.json', ['public/orbit-assets/earth-boundaries.json', 'application/json; charset=utf-8']],
  ['/orbit-assets/earth-coastlines.json', ['public/orbit-assets/earth-coastlines.json', 'application/json; charset=utf-8']],
  ['/orbit-assets/earth-clouds.jpg', ['public/orbit-assets/earth-clouds.jpg', 'image/jpeg']],
  ['/orbit-assets/earth-clouds-hd.jpg', ['public/orbit-assets/earth-clouds-hd.jpg', 'image/jpeg']],
  ['/orbit-assets/earth-cloud-coverage.jpg', ['public/orbit-assets/earth-cloud-coverage.jpg', 'image/jpeg']],
  ['/orbit-assets/earth-cloud-coverage-mobile.jpg', ['public/orbit-assets/earth-cloud-coverage-mobile.jpg', 'image/jpeg']],
  ['/orbit-assets/earth-weather-reference.png', ['public/orbit-assets/earth-weather-reference.png', 'image/png']],
  ['/orbit-assets/earth-ocean.jpg', ['public/orbit-assets/earth-ocean.jpg', 'image/jpeg']],
  ...modelFiles.map(file => ['/orbit-assets/' + file, ['public/orbit-assets/' + file, 'model/gltf-binary']]),
  ['/orbit-assets/starlink-license.txt', ['public/orbit-assets/starlink-license.txt', 'text/plain; charset=utf-8']],
  ['/assets/satellite.mjs', ['node_modules/satellite.js/dist/satellite.es.js', 'text/javascript; charset=utf-8']],
  ['/assets/astronomy.mjs', ['node_modules/astronomy-engine/esm/astronomy.js', 'text/javascript; charset=utf-8']],
  ['/assets/serif-regular.woff2', ['node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-400-normal.woff2', 'font/woff2']],
  ['/assets/serif-italic.woff2', ['node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-400-italic.woff2', 'font/woff2']],
  ['/assets/mono.woff2', ['node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2', 'font/woff2']],
]);

for (const file of readdirSync(join(root, 'public/orbit-assets/spaceports'))) {
  if (!/^[a-z0-9-]+\.glb$/.test(file)) continue;
  const path = '/orbit-assets/spaceports/' + file;
  assets.set(path, ['public' + path, 'model/gltf-binary']);
}

// Module workers cannot resolve package import maps. Serve just the pinned
// single-thread runtime and its ES module dependencies, including inline WASM.
for (const file of [
  'wasm-build/base-release/index.js', 'dist/constants.js', 'dist/ext.js',
  ...['bulk-propagator', 'date-to-wasm', 'elsetrec-struct', 'run-data', 'toposort',
    'native-structs-from-js', 'struct-write', 'calculators/eci-base-calculator',
    'runtimes/single-thread-runtime', 'runtimes/runtime-dispose'].map(name => 'dist/wasm/' + name + '.js'),
]) assets.set('/vendor/sgp4/' + file, ['node_modules/satellite-bulk/' + file, 'text/javascript; charset=utf-8']);

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function readJson(path) {
  try { return JSON.parse(await fs.readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function responseError(response, source) {
  const retry = response.headers.get('retry-after');
  const wait = /^\d+$/.test(retry ?? '') ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
  return Object.assign(new Error(`${source} returned HTTP ${response.status}`), { status: response.status, wait });
}

async function request(url, headers = {}) {
  return fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'OrbitalField/1.0', ...headers }, signal: AbortSignal.timeout(120000) });
}

export function fetchFull(previous,load=request,now=Date.now()){
  return refreshBroad(previous,fetchAbove,load,now);
}
export async function fetchAbove(previous, load) {
  const response = await load(`${aboveUs}/api/v1/catalog/manifest.json`, previous.etag ? { 'If-None-Match': previous.etag } : {});
  if (response.status === 304) return null;
  if (response.status !== 200) throw responseError(response, 'Above Us manifest');
  const manifest = await response.json();
  if (manifest.version === (previous.manifest?.primary?.version??previous.version)) return null;
  const archive = manifest.files?.find(file => file.name === 'spacetrack.csv.gz');
  if (!/^\/api\/v1\/catalog\/snapshots\/[0-9a-f-]{36}\/spacetrack\.csv\.gz$/.test(archive?.url ?? '') || !/^[a-f0-9]{64}$/.test(archive?.sha256 ?? '')) {
    throw new Error('The Above Us manifest did not contain a valid Space-Track download');
  }
  const download = await load(aboveUs + archive.url);
  if (download.status !== 200) throw responseError(download, 'Above Us catalog');
  const gzip = Buffer.from(await download.arrayBuffer());
  if (digest(gzip) !== archive.sha256) throw new Error('Space-Track archive checksum mismatch');
  return { provider:'above', ...catalogElements(gunzipSync(gzip).toString('utf8')), etag: response.headers.get('etag'), version: manifest.version, manifest,
    publishedAt: manifest.sources?.spaceTrack?.fetchedAt ?? manifest.generatedAt, fetchedAt: new Date().toISOString() };
}

export async function activeSnapshot(seed) {
  const cache=process.env.CATALOG_CACHE||join(root,'.orbital-cache');
  const {source}=await refreshActive(cache,seed,request);
  return publicActive(source);
}

export async function readSeeds(directory) {
  const catalogs = {};
  const fullPath = join(directory, 'full-seed.csv.gz');
  const activePath = join(directory, 'active-seed.csv');
  try {
    const manifest = await readJson(join(directory, 'aboveus-manifest.json'));
    const archive = await fs.readFile(fullPath);
    const expected = manifest?.files?.find(file => file.name === 'spacetrack.csv.gz')?.sha256;
    if (!expected || digest(archive) !== expected) throw new Error('Bundled Space-Track archive checksum mismatch');
    catalogs.full = { ...catalogElements(gunzipSync(archive).toString('utf8')), version: manifest.version,
      publishedAt: manifest.sources?.spaceTrack?.fetchedAt ?? manifest.generatedAt, fetchedAt: manifest.generatedAt };
  } catch (error) { if (error.code !== 'ENOENT') console.error(error.message); }
  try {
    const active = await fs.readFile(activePath, 'utf8');
    const activeInfo = await readJson(join(directory, 'active-seed.json'));
    const fetchedAt = activeInfo?.fetchedAt ?? (await fs.stat(activePath)).mtime.toISOString();
    catalogs.active = { ...catalogElements(active), fetchedAt, publishedAt: activeInfo?.publishedAt ?? fetchedAt };
  } catch (error) { if (error.code !== 'ENOENT') console.error(error.message); }
  return catalogs;
}

function localSubnet(address) {
  const privateNetworks = new BlockList();
  privateNetworks.addSubnet('10.0.0.0', 8);
  privateNetworks.addSubnet('172.16.0.0', 12);
  privateNetworks.addSubnet('192.168.0.0', 16);
  if (!isIPv4(address) || !privateNetworks.check(address)) {
    throw new Error('Choose this computer’s private IPv4 address for LAN hosting.');
  }
  const adapter = Object.values(networkInterfaces()).flat().find(entry => !entry.internal && entry.address === address);
  if (!adapter?.cidr) throw new Error(`No active network interface has the address ${address}.`);
  const subnet = new BlockList();
  subnet.addSubnet(address, Number(adapter.cidr.split('/')[1]));
  return subnet;
}

function listen(server, port, address) {
  return new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, address, () => {
      server.off('error', reject);
      resolveListen();
    });
  });
}

export async function start({ port = Number(process.env.PORT ?? 4173), offline = false,
  host = process.env.HOST || '127.0.0.1', cache = process.env.CATALOG_CACHE,
  token = process.env.ORBIT_PUSH_TOKEN, lanAddress, preloadCatalog = true,
  imagery = process.env.ORBIT_IMAGERY || 'direct', production = false,
  shared = process.env.ORBIT_PUBLIC === '1' } = {}) {
  if (production && (host !== '127.0.0.1' || lanAddress || imagery !== 'direct'))
    throw Error('Production requires loopback and direct imagery.');
  cache ||= join(root,'.orbital-cache',production?'production':'');
  const scope = production && !shared ? 'private' : 'public';
  const release = production && await productionAssets(root,scope);
  const guard = trafficGuard();
  const snapshots = catalogPublisher();
  const budget = Number(process.env.ORBIT_CACHE_MIB || 1024);
  if (production && (!Number.isSafeInteger(budget) || budget<512)) throw Error('Set ORBIT_CACHE_MIB to at least 512 for the live feed cache');
  const weatherLimit = production ? (budget-128)*MiB : 0;
  const catalogWrite = boundedWriter(production ? 128*MiB : 0);
  const weatherWrite = boundedWriter(weatherLimit);
  const livePolicy = production && shared ? 'public, max-age=0, s-maxage=3' : 'no-store';
  if (offline) imagery = 'proxy';
  if (!['direct', 'proxy'].includes(imagery)) throw Error('ORBIT_IMAGERY must be direct or proxy.');
  // Offline browser fixtures supply their own catalog. Avoid materializing
  // the production catalog and its JSON response just to discard them.
  if (!preloadCatalog && (!offline || lanAddress || host !== '127.0.0.1' || port !== 0)) {
    throw Error('Skipping the catalog requires an ephemeral offline loopback server.');
  }
  const subnet = lanAddress ? localSubnet(lanAddress) : null;
  const observer = (production ? null : await readJson(join(root, 'observer.json'))) ?? await readJson(join(root, 'observer.example.json'));
  await fs.mkdir(cache, { recursive: true });
  const tileCache = join(cache, 'earth-tiles');
  if (imagery === 'proxy') await fs.mkdir(tileCache, { recursive: true });
  const tileRequests = new Map();
  const currentCloudTiles = new Map();
  const hotTiles = new Map();
  let hotBytes = 0;
  // Share compressed static tiles between viewers. Bound the cache by bytes,
  // since a coastal PNG can be much larger than an open-water JPEG.
  function rememberTile(key, bytes) {
    if (hotTiles.has(key)) hotBytes -= hotTiles.get(key).length;
    hotTiles.delete(key);
    hotTiles.set(key, bytes);
    hotBytes += bytes.length;
    while (hotBytes > 128 * 1024 * 1024) {
      const first = hotTiles.keys().next().value;
      hotBytes -= hotTiles.get(first).length;
      hotTiles.delete(first);
    }
  }
  // Cached pages never wait behind a slow upstream request. A shared limit
  // also prevents one camera sweep from starting hundreds of downloads.
  const tileQueue = [];
  let activeTiles = 0, activeSurface = 0;
  function drainTiles() {
    while (activeTiles < 12) {
      const index = tileQueue.findIndex(job => !job.surface || activeSurface < 7);
      if (index < 0) break;
      const [job] = tileQueue.splice(index, 1);
      if (job.cancelled()) { job.resolve(null); continue; }
      activeTiles++;
      if (job.surface) activeSurface++;
      job.run().then(job.resolve, () => job.resolve(null)).finally(() => {
        activeTiles--;
        if (job.surface) activeSurface--;
        drainTiles();
      });
    }
  }
  const cacheWriter = randomUUID();

  async function storeAtomically(target, bytes) {
    const temporary = `${target}.${cacheWriter}.part`;
    await (target.endsWith('current.json') ? weatherWrite : catalogWrite)(temporary,bytes);
    await fs.rename(temporary, target);
  }

  const weather = await createWeather(cache, offline, storeAtomically,weatherLimit);
  const lightning = createLightning(offline);

  async function earthTile(layer, z, y, x, weatherTime, cancelled = () => false) {
    const tile = tileSource(layer, z, y, x, weatherTime);
    if (!tile) return null;
    const {url, observed} = tile;
    const snapshot = observed ? `-${observed.replace(/\D/g, '')}` : '';
    // The 256px WGS84 pyramid has a different grid from the old WMS cache.
    const source = layer === 'surface' ? 's2-wgs84' : layer;
    const key = `${source}${snapshot}-${z}-${y}-${x}`;
    const extension = layer === 'day' || layer === 'surface' ? 'jpg' : 'png';
    const target = join(tileCache, `${key}.${extension}`);
    const stored = weatherTime ? currentCloudTiles.get(key) : hotTiles.get(key) ?? await fs.readFile(target).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (stored || offline) {
      if (stored && weatherTime) {
        currentCloudTiles.delete(key);
        currentCloudTiles.set(key, stored);
      } else if (stored) rememberTile(key, stored);
      return stored;
    }
    if (cancelled()) return null;
    if (tileRequests.has(key)) {
      const job = tileRequests.get(key);
      job.clients.push(cancelled);
      return job.result;
    }
    if (tileQueue.length >= 512) return null;
    const run = async () => {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(layer === 'surface' ? 5500 : 12500) });
      if (!response.ok || !/^image\/(png|jpeg)\b/.test(response.headers.get('content-type') ?? '')) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 128 || bytes.length > 2 * 1024 * 1024 || ![0x8950, 0xffd8].includes(bytes.readUInt16BE(0))) return null;
      if (weatherTime) {
        if (currentCloudTiles.size >= 80) currentCloudTiles.delete(currentCloudTiles.keys().next().value);
        currentCloudTiles.set(key, bytes);
      } else {
        rememberTile(key, bytes);
        await storeAtomically(target, bytes);
      }
      return bytes;
    };
    const clients = [cancelled];
    const result = new Promise(resolve => {
      tileQueue.push({ surface: layer === 'surface', run, resolve, cancelled: () => clients.every(gone => gone()) });
      drainTiles();
    }).finally(() => tileRequests.delete(key));
    tileRequests.set(key, { result, clients });
    return result;
  }

  function proxyArgs(key) {
    const args = tileArgs(key);
    return args && (!args[4] || liveCloudTime(args[4])) ? args : null;
  }
  const seed = preloadCatalog ? await readSeeds(join(root, 'data')) : {};
  const labels = !preloadCatalog ? {owners:{},objects:{}} : await fs.readFile(join(root, 'data', 'catalog-labels.json.gz'))
    .then(file => JSON.parse(gunzipSync(file).toString('utf8')))
    .catch(error => { if (error.code !== 'ENOENT') console.error(error.message); return { owners: {}, objects: {} }; });
  const sources = {};
  for (const [key, label] of [['full', 'Space-Track via Above Us'], ['active', 'CelesTrak Active'], ['push', 'Pushed feed']]) {
    const disk = !preloadCatalog || (production && key==='push') ? null : await readJson(join(cache, `${key}.json`)).catch(error => { console.error(error.message); return null; });
    const poll = await readJson(join(cache, `${key}-poll.json`)).catch(() => null);
    const seedNext = seed[key] ? Date.parse(seed[key].fetchedAt) + hour : 0;
    sources[key] = { elements: [], ...seed[key], ...disk, label:disk?.provider==='supplemented'?supplementalLabel:label, error: poll?.paused ?? null,
      next: poll?.paused ? Infinity : Math.max(disk?.next ?? 0, poll?.next ?? 0, seedNext) };
  }

  const listeners = new Set();
  let version = Date.now();
  let timer;
  let closed = false;
  let pushQueue = Promise.resolve();

  function publish() {
    version += 1;
    snapshots.publish(catalogRecords(sources,labels,offline,version,seed.full?.identities),production);
    for (const client of listeners) if (!client.write(`event: catalog\ndata: ${version}\n\n`)) client.destroy();
  }
  publish();

  async function store(key, value) {
    await storeAtomically(join(cache, `${key}.json`), JSON.stringify(value));
  }

  const schedules = ['full','active'];
  async function check() {
    if (closed || offline) return;
    for (const key of schedules) {
      const source = sources[key];
      if (Date.now() < source.next) continue;
      const priorError = source.error;
      try {
        if(key==='active'){
          const {source:latest,next}=await refreshActive(cache,source,request,{store});
          const changed=latest.publishedAt!==source.publishedAt;
          if(changed)Object.assign(source,latest);
          source.next=next;
          source.error=null;
          if(changed||priorError)publish();
          continue;
        }
        source.next = Date.now() + hour;
        await store(`${key}-poll`, { next: source.next });
        const next = await fetchFull(source);
        if (next) {
          await store(key, { ...next, next: source.next });
          Object.assign(source, next);
          source.label=next.provider==='supplemented'?supplementalLabel:'Space-Track via Above Us';
          console.log(`${source.label}: ${next.elements.length.toLocaleString()} elements`);
        }
        source.error = null;
        if (next || priorError) publish();
      } catch (error) {
        // Another publisher owns the file. Give it time to finish before
        // reading its durable schedule and snapshot.
        if(error.busy){source.next=Date.now()+60000;continue;}
        const suspend = key === 'active' && error.paused;
        source.next = suspend ? Infinity : Date.now() + Math.max(2 * hour, error.wait || 0);
        source.error = `${error.message}${suspend ? ' · refresh paused for review' : ''}`;
        console.error(source.error);
        if (priorError !== source.error) publish();
      }
    }
    if (!closed) timer = setTimeout(check, Math.min(hour, ...schedules.map(key => Math.max(1000, sources[key].next - Date.now()))));
  }

  function json(response, body, status = 200, policy = 'no-store') {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': policy });
    response.end(JSON.stringify(body));
  }

  const spaceTables = new Map();
  const flashes = new Map();
  async function handle(req, res) {
    try {
      let address;
      try { address = new URL(req.url, 'http://localhost'); }
      catch { return json(res,{error:'Invalid URL'},400); }
      const { pathname } = address;
      if (production) {
        if (!guard.allow(req,res,pathname)) return;
        if (req.method !== 'GET' && req.method !== 'HEAD') return json(res,{error:'Read only'},405);
        if (pathname === '/healthz') return json(res,{release:release.id,ready:!!snapshots.head,objects:snapshots.head.count});
        if (pathname === '/internal/metrics') {
          if (req.headers['x-orbit-peer']) return json(res,{error:'Not found'},404);
          return json(res,{...guard.stats,uptime:process.uptime(),memory:process.memoryUsage(),version,
            sources:Object.values(sources).map(s=>({label:s.label,publishedAt:s.publishedAt,failed:!!s.error}))});
        }
      }
      if (req.method === 'POST' && pathname === '/api/elements') {
        if (!token) return json(res, { error: 'Push feed is disabled' }, 404);
        if (!timingSafeEqual(Buffer.from(digest(req.headers.authorization ?? '')), Buffer.from(digest(`Bearer ${token}`)))) {
          return json(res, { error: 'Authorization required' }, 401);
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > maxInput) return json(res, { error: 'Element upload exceeds 25 MiB' }, 413);
          chunks.push(chunk);
        }
        let elements, identities;
        try { ({elements,identities} = catalogElements(Buffer.concat(chunks).toString('utf8'), { strict: true })); }
        catch (error) { return json(res, { error: error.message }, 400); }
        const update = pushQueue.catch(() => {}).then(async () => {
          const next = { elements: mergeElements(sources.push.elements, elements), publishedAt: new Date().toISOString() };
          if(identities||sources.push.identities){
            next.identities={...sources.push.identities};
            const received=new Set(elements);
            for(const row of next.elements)if(received.has(row)){
              const id=row[0];
              if(identities?.[id])next.identities[id]=identities[id];
              else delete next.identities[id];
            }
          }
          await store('push', next);
          Object.assign(sources.push, next);
          publish();
          return next.elements.length;
        });
        pushQueue = update;
        return json(res, { accepted: elements.length, feedSize: await update }, 202);
      }
      if (req.method !== 'GET') return json(res, { error: 'Method not allowed' }, 405);
      if (pathname === '/api/space-weather') {
        const type=address.searchParams.get('type');
        if (!['space','eop'].includes(type)) return json(res,{error:'Expected space or eop'},400);
        if (offline) return json(res,{error:'Offline. Import a saved CSV.'},503);
        let table=spaceTables.get(type);
        const lifetime = (type==='space' ? 3 : 24)*hour;
        if (!table || Date.now()>=table.expires) {
          const url=celesTrak+'/spacedata/'+(type==='space'?'SW':'EOP')+'-Last5Years.csv';
          const file=join(cache,type+'-table.json');
          table={expires:Date.now()+lifetime};
          spaceTables.set(type,table);
          table.csv=(async()=>{
            const saved=await readJson(file).catch(()=>null);
            if(saved?.expires>Date.now() && /^DATE,/i.test(saved.body?.trimStart())) {
              table.expires=saved.expires;
              return saved.body;
            }
            const response=await request(url);
            if(!response.ok) throw responseError(response,'CelesTrak');
            const body=await response.text();
            if(!/^DATE,/i.test(body.trimStart()) || body.length>maxInput) throw new Error('Unexpected table format.');
            await storeAtomically(file,JSON.stringify({expires:table.expires,body}))
              .catch(error=>console.warn('Cannot persist space data:',error.message));
            return body;
          })().catch(error=>{
            table.expires=Date.now()+hour;
            throw error;
          });
        }
        try {
          const body=await table.csv;
          res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Cache-Control':'private,max-age=1800'});
          res.end(body);
        } catch {
          return json(res,{error:'CelesTrak data unavailable. Import a saved CSV.'},502);
        }
        return;
      }
      if (pathname === '/api/lightning') {
        const known = address.searchParams.get('revision') || '';
        if (known.length>256) return json(res,{error:'Invalid revision'},400);
        const {serverTime,...data} = await lightning(known);
        const key = data.revision+'|'+known;
        let body = flashes.get(key);
        if (!body) {
          body = JSON.stringify(data).slice(1);
          if (flashes.size >= 6) flashes.delete(flashes.keys().next().value);
          if (body.length < 2000000) flashes.set(key,body);
        }
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':livePolicy});
        return res.end('{"serverTime":'+serverTime+','+body);
      }
      if (pathname === '/api/weather') {
        const type = address.searchParams.get('quality') === 'small' ? 'small' : 'large';
        return json(res, await weather.latest(type),200,livePolicy);
      }
      const weatherImage = pathname.match(/^\/orbit-weather\/(small|large)\/([a-f0-9]{24})\.jpg$/)
        ?? pathname.match(/^\/orbit-weather\/(scan)\/([a-f0-9]{24})\.bin$/);
      if (weatherImage) {
        const scan = weatherImage[1] === 'scan';
        const type = scan ? 'application/octet-stream' : 'image/jpeg';
        try {
          return await sendFile(res,weather.imagePath(weatherImage[1],weatherImage[2]),{
            'Content-Type': type, ...(scan ? { 'Content-Encoding': 'gzip' } : {}),
            'Cache-Control': scope+', max-age=2592000, immutable' });
        } catch (error) {
          if(error.code==='ENOENT'&&!res.headersSent) return json(res,{error:'Unknown cloud frame'},404);
          throw error;
        }
      }
      // Offline ETOPO relief is local, independent of the imagery request budget.
      const relief = pathname.match(/^\/orbit-relief\/(overview|(?:[0-9]|1[0-7])-(?:[0-9]|[12][0-9]|3[0-5]))$/);
      if (relief) {
        const file = join(root, 'public/orbit-assets/relief', relief[1] + '.bin.gz');
        const info = await fs.stat(file).catch(() => null);
        if (!info) return json(res, { error: 'No local elevation data' }, 404);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip',
          'Content-Length': info.size, 'Cache-Control': scope+', max-age=604800' });
        return createReadStream(file).pipe(res);
      }
      if (imagery === 'direct' && pathname.startsWith('/orbit-tiles/')) {
        return json(res, {error: 'Tile proxy disabled'}, 404);
      }
      if (pathname === '/orbit-tiles/stream') {
        const tiles = address.searchParams.getAll('tile').map(proxyArgs);
        if (!tiles.length || tiles.length > 64 || tiles.includes(null)) return json(res, { error: 'Invalid tile list' }, 400);
        // Return each page as soon as it is ready: index, big-endian byte
        // count, then the JPEG or PNG. Zero bytes indicate a missing tile.
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.flushHeaders();
        const gone = () => res.destroyed;
        await Promise.all(tiles.map(async (args, i) => {
          const bytes = await earthTile(...args, gone).catch(() => null);
          if (gone()) return;
          const header = Buffer.alloc(5);
          header[0] = i;
          header.writeUInt32BE(bytes?.length ?? 0, 1);
          res.write(header);
          if (bytes) res.write(bytes);
        }));
        return res.end();
      }
      if (pathname.startsWith('/orbit-tiles/')) {
        const args = proxyArgs(pathname.slice('/orbit-tiles/'.length) + address.search);
        if (!args) return json(res, { error: 'Unknown map tile' }, 404);
        const image = await earthTile(...args);
        if (!image) return json(res, { error: 'Map tile unavailable' }, 503);
        res.writeHead(200, { 'Content-Type': image.readUInt16BE(0) === 0x8950 ? 'image/png' : 'image/jpeg',
          'Content-Length': image.length, 'Cache-Control': 'public, max-age=2592000' });
        return res.end(image);
      }
      if (pathname === '/api/config') return json(res, { observer, imagery, ...(production && { versionedCatalog:true }) });
      if (production && pathname === '/api/catalog/head') return json(res,snapshots.head);
      if (pathname === '/api/catalog' || (production && pathname.startsWith('/catalog/'))) {
        const item = snapshots.find(pathname);
        if (!item) return json(res,{error:'Revision expired'},404);
        const encoded = accepts(req,'gzip');
        const bytes = encoded ? await item.gzip() : item.bytes;
        res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length,
          'Cache-Control':pathname==='/api/catalog'?'no-store':scope+', max-age=86400, immutable',
          Vary:'Accept-Encoding',...(encoded && {'Content-Encoding':'gzip'})});
        return res.end(bytes);
      }
      if (pathname === '/api/updates') {
        if (req.method !== 'GET') return json(res,{error:'GET required'},405);
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering':'no' });
        res.write(`retry: ${3000+Math.floor(Math.random()*7000)}\nevent: catalog\ndata: ${version}\n\n`);
        listeners.add(res);
        res.on('close', () => listeners.delete(res));
        return;
      }
      if (production) {
        if (!await release.serve(req,res,pathname)) return json(res,{error:'Not found'},404);
        return;
      }
      const asset = assets.get(pathname);
      if (!asset) return json(res, { error: 'Not found' }, 404);
      let file = join(root, asset[0]);
      const { size } = await fs.stat(file).catch(error => {
        if (error.code !== 'ENOENT' || !asset[0].startsWith('output/')) throw error;
        // Clean installations have the curated sample missions, without local analysis results.
        file = join(root, 'examples/bundled', asset[0].slice('output/'.length));
        return fs.stat(file);
      });
      if(pathname.startsWith('/meridian-year')&&size>131072&&/\bgzip\b/.test(req.headers['accept-encoding']??'')){
        res.writeHead(200, {'Content-Type':asset[1],'Cache-Control':'no-cache','Content-Encoding':'gzip','Vary':'Accept-Encoding'});
        return createReadStream(file).pipe(createGzip({level:2})).pipe(res);
      }
      const sandbox=pathname==='/extension-worker.mjs'||pathname==='/inspection-worker.mjs'
        ?{'Content-Security-Policy':"default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'none'"}:{};
      res.writeHead(200, { 'Content-Type': asset[1], 'Content-Length': size, 'Cache-Control': 'no-cache', ...sandbox });
      return createReadStream(file).pipe(res);
    } catch (error) {
      console.error(error.message);
      if (!res.headersSent) json(res, { error: 'Server could not complete the request' }, 500);
      else res.destroy();
    }
  }

  const server = createServer(handle);
  await listen(server, port, host);
  const boundPort = server.address().port;
  let lanServer;
  if (subnet) {
    lanServer = createServer((req, res) => {
      if (!subnet.check(req.socket.remoteAddress)) return json(res, { error: 'LAN access is limited to this subnet' }, 403);
      if (req.method !== 'GET') return json(res, { error: 'LAN viewing is read-only' }, 405);
      void handle(req, res);
    });
    try {
      await listen(lanServer, boundPort, lanAddress);
    } catch (error) {
      await new Promise(done => server.close(done));
      throw error;
    }
  }
  const heartbeat = setInterval(()=>{
    for(const client of listeners) if (!client.write(': keepalive\n\n')) client.destroy();
  },25000);
  heartbeat.unref();
  server.on('close', () => { closed = true; clearTimeout(timer); clearInterval(heartbeat); });
  const url = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${boundPort}`;
  const lanUrl = lanServer ? `http://${lanAddress}:${boundPort}` : undefined;
  console.log(`Nebula Space Systems · ${url}${offline ? ' · saved elements' : ''}`);
  if (lanUrl) console.log(`Home network · ${lanUrl}`);
  void check();
  function close() {
    closed = true;
    clearTimeout(timer);
    for (const client of listeners) client.end();
    return Promise.all([server, lanServer].filter(Boolean).map(listener => new Promise(done => listener.close(done))));
  }
  return { server, url, lanUrl, close };
}

// The entry script may have been started through a Windows directory junction.
if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  const lanFlag = process.argv.indexOf('--lan');
  const lanAddress = lanFlag === -1 ? undefined : process.argv[lanFlag + 1];
  if (lanFlag !== -1 && !lanAddress) throw new Error('Supply the host IPv4 address after --lan.');
  await start({ offline: process.argv.includes('--offline'), production:process.argv.includes('--production'), lanAddress,
    ...(lanAddress && { host: '127.0.0.1' }) });
}
