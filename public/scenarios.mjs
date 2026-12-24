import { normalizeObserver } from './astro.mjs';
import { validateTrajectory, trajectoryProvider, earthFixedProvider } from './trajectory.mjs';
import { normalizeSequence, segmentLabels } from './mission-sequence.mjs';
import { normalizeOrbitDefinition } from './orbit-inputs.mjs';
import { normalizeDefinitions } from './definitions.mjs';
import { buildGraph,bindAttitudeInputs } from './lab-engine.mjs';
import { normalizeForces } from './forces.mjs';
import { normalizeWorkspace,pruneAppearance } from './workspace-model.mjs';
import {normalizeObjectTemplates} from './object-templates.mjs';
import {catalogReceipts} from './catalog-freeze.mjs';
import {validateScience} from './science-model.mjs';
import {scienceCycles} from './science-graph.mjs';

const DAY = 86400000;
import {FORMAT,readEnvelope,newId,snapshot,SCENARIO_VERSION,SCENARIO_PROVENANCE,LEGACY_SCENARIO_PROVENANCE,PREVIOUS_ANALYSIS,summarizeProviders,validateTle,isAdvancedV1} from './scenario-contract.mjs';
export {newId,snapshot,SCENARIO_VERSION,SCENARIO_PROVENANCE,LEGACY_SCENARIO_PROVENANCE,summarizeProviders,validateTle,isAdvancedV1};

function scenarioProvenance(records) {
  const sources = records.map(r => ({id:r[0], provider:trajectoryProvider(r[16])}));
  return { ...SCENARIO_PROVENANCE, earthFixed:earthFixedProvider(records), propagator: summarizeProviders(sources), sources };
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function text(value, field, max = 120) {
  check(typeof value === 'string' && value.trim() && value.length <= max && !/[\u0000-\u001f]/.test(value),
    'Enter a valid ' + field + ' (up to ' + max + ' characters).');
  return value.trim();
}

function utc(value) {
  check(Number.isFinite(value) && Number.isFinite(new Date(value).getTime()), 'Enter a valid UTC time.');
  return Math.round(value);
}

export function validateSatelliteRecord(value) {
  check(Array.isArray(value) && value.length >= 5 && value.length <= 17, 'Expected pinned satellite elements.');
  const [id, name, epoch, motion, ecc, inc] = value;
  const custom = value[16] != null;
  check(typeof id === 'string' && (custom ? /^3\d{9}$/ : /^[1-9]\d{0,8}$/).test(id), 'Invalid satellite ID.');
  // The worker pads TLEs to the same metadata offsets as OMM records. Convert
  // sparse slots to explicit nulls so JSON and IndexedDB agree byte for byte.
  const record = [id, text(name, 'satellite name'), utc(epoch)];
  if (typeof motion === 'string') {
    validateTle(motion, ecc, id, custom);
    record.push(motion, ecc, ...Array(7).fill(null));
  } else {
    const fields = Array.from(value.slice(3, 12));
    check(fields.length === 9 && fields.every(Number.isFinite) && motion > 0 && ecc >= 0 && ecc < 1 && inc >= 0 && inc <= 180,
      'Invalid orbital elements for ' + id + '.');
    record.push(...fields);
  }
  const purposes = value[15] ?? [];
  check(Array.isArray(purposes) && purposes.length <= 100, 'Invalid satellite purposes.');
  record.push(...[12, 13, 14].map(i => value[i] ? text(value[i], 'satellite category') : ''), purposes.map(p => text(p, 'purpose')));
  if (custom) {
    const {attitudeInputs,attitudeBindings,...authored}=value[16];
    const spec = snapshot(authored);
    check(['ideal', 'ephemeris', 'tle', 'omm'].includes(spec?.kind)
      && (spec.kind === 'tle') === (typeof motion === 'string'), 'Unknown or inconsistent trajectory type.');
    for (const key of ['model', 'attitude']) {
      check(spec[key] == null || typeof spec[key] === 'string' && /^[a-z0-9_-]{1,60}$/i.test(spec[key]), 'Invalid spacecraft ' + key + '.');
    }
    check(spec.color == null || typeof spec.color === 'string' && /^#[a-f0-9]{6}$/i.test(spec.color), 'Invalid spacecraft color.');
    if(spec.propagator==='advanced') {
      check(spec.kind==='ideal','Advanced forces require a designed spacecraft.');
      spec.forces=normalizeForces(spec.forces);
    } else check(spec.forces===undefined,'Force options require advanced propagation.');
    if(spec.sequence!=null)spec.sequence=normalizeSequence(spec.sequence,spec.forces);
    const provider=trajectoryProvider(spec);
    check(spec.provider==null || spec.provider===provider || isAdvancedV1(spec),'Orbit propagator and version do not match this spacecraft.');
    spec.provider = provider;
    if (spec.definition != null) {
      check(spec.kind==='ideal','An orbital definition requires a designed spacecraft.');
      spec.definition = normalizeOrbitDefinition(spec.definition);
    }
    record.push(spec);
    validateTrajectory(record);
  }
  return record;
}

function cameraPose(value) {
  if (value == null) return null;
  const { view, yaw = 0, pitch = 0, zoom = 0, band = 0, inertial = false, map } = value;
  check(['globe', 'map', 'sky', 'ride'].includes(view) && [yaw, pitch, zoom].every(Number.isFinite)
    && Math.abs(pitch) <= Math.PI && zoom >= -8.35 && zoom <= 3.62 && Number.isInteger(band)
    && band >= 0 && band <= 4 && typeof inertial === 'boolean', 'Invalid saved camera.');
  const camera = { view, yaw, pitch, zoom, band, inertial };
  if (value.rotation != null) {
    const q = value.rotation;
    check(Array.isArray(q) && q.length === 4 && q.every(Number.isFinite) &&
      Math.abs(Math.hypot(...q)-1) < 1e-6, 'Invalid saved camera rotation.');
    camera.rotation = [...q];
  }
  if (map != null) {
    const { x = 0.5, y = 0.5, zoom = 1 } = map;
    check([x, y, zoom].every(Number.isFinite) && zoom > 0, 'Invalid saved map position.');
    check(map.framed===undefined||typeof map.framed==='boolean','Invalid map framing.');
    camera.map = { x, y, zoom,...(map.framed&&{framed:true}) };
  }
  return camera;
}

import {bindPointingTargets} from './attitude-program.mjs';
import {normalizeGeometry,geoAnchor,normalizeEnvironment} from './geography.mjs';
export function validateScenario(value) {
  check(value && typeof value === 'object' && /^[\w-]{1,100}$/.test(value.id) && typeof value.id === 'string', 'Invalid scenario ID.');
  const name = text(value.name, 'scenario name');
  const start = utc(value.start), end = utc(value.end), time = utc(value.time);
  check(end - start >= 60000, 'Choose a stop time at least one minute after the start.');
  check(Number.isSafeInteger(end - start), 'Choose a UTC window with millisecond precision.');
  check(time >= start && time <= end, 'The displayed time must be inside the scenario window.');
  check(Array.isArray(value.targets) && Array.isArray(value.records), 'Expected target and satellite lists.');
  const targetIds = new Set();
  const targets = value.targets.map(value=>{
    const target=normalizeObserver(value);
    if(value.geometry){
      target.geometry=normalizeGeometry(value.geometry);
      Object.assign(target,geoAnchor(target.geometry));
    }
    if(value.environment)target.environment=normalizeEnvironment(value.environment);
    if(value.id!=null) {
      check(typeof value.id==='string' && /^[\w-]{1,96}$/.test(value.id) && !targetIds.has(value.id),'Invalid or duplicate target ID.');
      targetIds.add(value.id);
      target.id=value.id;
    }
    return target;
  });
  const { targetIndex, selectedId, mask } = value;
  check(Number.isInteger(targetIndex) && (targets.length ? targetIndex >= 0 && targetIndex < targets.length : targetIndex === -1),
    'Unknown scenario target.');
  check(Number.isFinite(mask) && mask >= 0 && mask < 90, 'Minimum elevation must be between 0° and less than 90°.');
  const records = value.records.map(validateSatelliteRecord);
  bindPointingTargets(records,targets);
  const ids = new Set(records.map(record => record[0]));
  check(ids.size === records.length, 'Satellite IDs must be unique.');
  check(selectedId === null || ids.has(selectedId), 'The selected satellite is missing from the scenario.');
  const project = { id: value.id, name, start, end, time, targets, targetIndex, records, selectedId, mask,
    camera: cameraPose(value.camera), provenance: scenarioProvenance(records) };
  if(value.catalogPins!=null)project.catalogPins=catalogReceipts(records,value.catalogPins);
  // Keep the legacy marker for existing study readers. It no longer gates duration.
  if (value.extended===true || end-start>7*DAY) project.extended=true;
  if (value.provenance != null) {
    // Live definitions will run with the current solver. Existing snapshots
    // keep the exact provenance recorded when they were frozen. Editing
    // orbits changes the provider list, which is rebuilt from the records.
    const legacy = value.provenance.analysis === LEGACY_SCENARIO_PROVENANCE.analysis;
    const model = legacy ? LEGACY_SCENARIO_PROVENANCE : SCENARIO_PROVENANCE;
    check((!legacy || !Object.hasOwn(value.provenance,'solarModel')) &&
      Object.entries(model).every(([key, expected]) => (!legacy && (key === 'propagator'||key === 'earthFixed')) ||
        (key === 'analysis' && value.provenance.analysis === PREVIOUS_ANALYSIS) || value.provenance[key] === expected),
      'This scenario requires a different calculation version.');
  }
  if (value.updatedAt != null) project.updatedAt = utc(value.updatedAt);
  if(value.coverageDefinitions!==undefined) Object.assign(project,normalizeDefinitions(project,value.coverageDefinitions,value.activeCoverageId));
  if(value.epoch!=null||value.workspace!=null)project.epoch=utc(value.epoch??start);
  if(value.workspace!=null)project.workspace=normalizeWorkspace(project,snapshot(value.workspace),cameraPose);
  if(value.science!==undefined)project.science=validateScience(value.science);
  if(value.lab!==undefined) {
    project.targets.forEach((point,i)=>{
      if(point.id!=null)return;
      let id='target-'+i;
      while(targetIds.has(id))id+='-';
      targetIds.add(id);
      point.id=id;
    });
    const graph=buildGraph({...project,lab:snapshot(value.lab)});
    project.lab=graph.lab;
    if(project.lab.nodes.some(n=>n.scienceLink)){
      const cycles=scienceCycles(project,graph);
      if(cycles.length)throw Object.assign(Error('Cyclic scientific dependency · '+cycles[0].join(' → ')),{code:'CYCLE',cycles});
    }
    bindAttitudeInputs(project,graph);
  }else bindAttitudeInputs(project);
  pruneAppearance(project);
  if(value.workspace?.objectTemplates!=null){
    // A native editor can override a value even if it knows nothing about templates.
    project.workspace.objectTemplates=normalizeObjectTemplates(project,buildGraph(project),snapshot(value.workspace.objectTemplates));
  }
  for (const key of ['study', 'reports', 'runs']) {
    if (value[key] !== undefined) project[key] = snapshot(value[key]);
  }
  return project;
}

export function createScenario(options = {}) {
  const start = options.start ?? Date.now();
  return validateScenario({
    id: newId(), name: 'Untitled scenario', start, end: start + DAY, time: start,
    targets: [], targetIndex: options.targets?.length ? 0 : -1, records: [], selectedId: null,
    mask: 0, camera: null, ...options,
  });
}

// Private export is an explicit opt-in. Whitelist public fields, rather than
// removing known coordinates from a structure that can gain new properties.
// A trajectory can encode an entire ascent from a named geographic point.
function publicCopy(project) {
  const { id, name, start, end, time, mask } = project;
  const records = [];
  for (const record of project.records) {
    const spec = record[16];
    if (!spec) records.push(record);
    else if (spec.kind !== 'ephemeris' && !spec.samples && spec.insertion == null && !spec.illustrative) {
      const { kind, model, color, attitude, start, end, propagator, definition } = spec;
      // Preserve maneuver physics while removing user-entered segment names.
      const sequence=spec.sequence?{...spec.sequence,segments:spec.sequence.segments.map(s=>({...s,name:segmentLabels[s.type]}))}:undefined;
      records.push([...record.slice(0, 16), { kind, model, color, attitude, start, end, propagator, definition, sequence,
        ...Object.fromEntries(Object.entries(spec).filter(([k])=>['busRateDegS','busAcceleration','busStepSeconds','busEpoch','solarReference'].includes(k))), forces:spec.forces, frame: 'TEME', timeScale: 'UTC' }]);
    }
  }
  // Profiles can carry a private title and reference an omitted ephemeris.
  // Preserve the solved maneuvers even when their design targets are private.
  const exported=new Set(records.map(r=>r[0]));
  for(const record of records){
    const sequence=record[16]?.sequence,profile=sequence?.targeting;
    if(!profile)continue;
    if(profile.referenceId&&!exported.has(profile.referenceId))delete sequence.targeting;
    else if(profile.name){sequence.targeting={...profile};delete sequence.targeting.name;}
  }
  const selectedId = records.some(record => record[0] === project.selectedId) ? project.selectedId : null;
  return { id, name, start, end, time, epoch:project.epoch, mask, ...(project.extended&&{extended:true}), provenance:scenarioProvenance(records),
    selectedId, records, targets: [], targetIndex: -1, camera: null };
}

function envelope(project) {
  return { format: FORMAT, version: SCENARIO_VERSION, project };
}

function unpack(data) {
  const project=validateScenario(readEnvelope(data));
  const { analysis, propagator, sources, earthFixed } = data.project.provenance;
  if (analysis === SCENARIO_PROVENANCE.analysis || analysis === PREVIOUS_ANALYSIS) {
    // Earlier editable files always said GMST, even for pinned EOP.
    check(earthFixed===SCENARIO_PROVENANCE.earthFixed||earthFixed===project.provenance.earthFixed,
      'Scenario Earth orientation and provenance do not match.');
    // Validate the original source list before upgrading editable v1
    // designs. Frozen reports preserve their own version separately.
    const original = project.provenance.sources.map((source,i) => {
      const spec = data.project.records[i][16];
      return isAdvancedV1(spec) ? {...source,provider:spec.provider} : source;
    });
    check(propagator === summarizeProviders(original) && Array.isArray(sources) &&
      sources.length === project.records.length && original.every((s,i) =>
        sources[i]?.id === s.id && sources[i].provider === s.provider),
      'Scenario orbit sources and provenance do not match.');
  }
  return project;
}

export function scenarioEnvelope(value, { includePrivate = false } = {}) {
  const project = validateScenario(value);
  return envelope(includePrivate === true ? project : publicCopy(project));
}

export function exportScenario(value, options) {
  return JSON.stringify(scenarioEnvelope(value,options));
}
export function importScenario(json,{onStudy}={}) {
  check(typeof json === 'string','Choose a scenario JSON file.');
  let data;
  try { data = JSON.parse(json); }
  catch { throw new Error('Invalid scenario JSON.'); }
  return importEnvelope(data,{onStudy});
}
export function importEnvelope(data,{onStudy}={}) {
  const project = unpack(data);
  if(project.science)validateScience(project.science,{deep:true});
  // A shared file must never overwrite a local project with a matching id.
  project.id = newId();
  delete project.updatedAt;
  if(data.study&&onStudy)onStudy(data.study,project);
  return project;
}

function database({ name = 'orbital-field-scenarios', store = 'projects', keyPath = 'project.id' } = {}) {
  return new Promise((resolve, reject) => {
    check(globalThis.indexedDB, 'IndexedDB is unavailable in this browser. Export a file instead.');
    const request = indexedDB.open(name, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      request.result.createObjectStore(store, { keyPath });
      request.result.createObjectStore('directory', { keyPath: 'id' });
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Close other Nebula Space Systems tabs and try again.'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

// Resolve writes only after the entire transaction commits. Listing projects
// never has to read the potentially large arrays of reports or ephemerides.
export async function transact(stores, mode, operation, collection) {
  const db = await database(collection);
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(stores, mode);
      transaction.onabort = () => reject(transaction.error ?? new Error('Browser storage was interrupted.'));
      try {
        const request = operation(transaction);
        transaction.oncomplete = () => resolve(request?.result);
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

// Shared by the browser library and isolated sessions. This step has no
// storage side effects. Only the local library assigns a persistence date.
export function scenarioForSave(value, { copy = false, name } = {}) {
  const project = validateScenario(value);
  if (copy) {
    project.id = newId();
    project.name = text(name ?? (project.name.slice(0, 115) + ' copy'), 'scenario name');
    delete project.updatedAt;
  }
  return project;
}

export async function saveScenario(value, options) {
  // Snapshot synchronously, before the first await, so the user can keep
  // editing while the browser opens the database and commits the write.
  const project = scenarioForSave(value, options);
  project.updatedAt = Date.now();
  const { id, start, end, updatedAt } = project;
  await transact(['projects', 'directory'], 'readwrite', transaction => {
    transaction.objectStore('projects').put(envelope(project));
    transaction.objectStore('directory').put({ id, name: project.name, start, end, updatedAt });
  });
  return project;
}

export async function listScenarios() {
  const rows = await transact(['directory'], 'readonly', transaction => transaction.objectStore('directory').getAll());
  return rows.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
}

export async function openScenario(id) {
  const data = await transact(['projects'], 'readonly', transaction => transaction.objectStore('projects').get(id));
  check(data, 'This scenario is no longer available in this browser.');
  return unpack(data);
}
