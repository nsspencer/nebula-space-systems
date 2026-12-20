import * as satellite from '/assets/satellite.mjs';
import * as THREE from '/vendor/three/three.module.js';
import {budgetWorker} from './compute-settings.mjs';
import {chartDayRaster,drawDayRaster} from './orbit-raster.mjs';
import {rateChoices} from './timeline.mjs';
import {solarReferences} from './forces.mjs';
import {bodyProfiles,sequenceEstimate} from './mission-sequence.mjs';
import { createVehicle, withIllustrativeDeparture, launchAlignment } from './vehicles.mjs';
import { trajectoryBounds, EARTH_MU } from './trajectory.mjs';
import { satelliteRecord } from './astro.mjs';
import { convertOrbitDefinition, normalizeOrbitDefinition } from './orbit-inputs.mjs';
import { createForceEditor } from './force-editor.mjs';
import {environmentSeed} from './workspace-view.mjs';
import { createSequenceEditor } from './mission-sequence-editor.mjs';
import { exchangeRecord,frameSummary } from './frame-metadata.mjs';
import { selectedArc,samplesInTeme } from './orbit-exchange.mjs';

const designed = ['circular', 'elliptical', 'keplerian', 'cartesian'];
const vectorFields = ['x', 'y', 'z', 'vx', 'vy', 'vz'];
const geoAltitude = Math.cbrt(EARTH_MU / (2 * Math.PI / 86164.0905) ** 2) - 6378.137;
const starters = [
  ['Low Earth', 550, 550, 51.6, 45, 0],
  ['Polar', 700, 700, 90, 0, 0],
  ['MEO', 20200, 20200, 55, 60, 0],
  ['Geosynchronous', geoAltitude, geoAltitude, 0, 0, 0],
  ['High ellipse', 700, 39700, 63.4, 20, 270],
];

const utc = time => new Date(time).toISOString().slice(0, 19);
const utcField = time => new Date(time).toISOString().slice(0,-1);
const valueUTC = field => Date.parse(field.value + 'Z');
const sourceLabels = {
  tle: 'Paste a TLE pair, including both checksum digits.',
  omm: 'Paste one OMM JSON object with UTC epochs and TEME mean elements.',
  ephemeris: 'Load one continuous OEM or SP3 arc, or paste TEME CSV or JSON states. Columns are UTC time, x, y, z, vx, vy, vz in km and km/s. For multiple arcs use Analysis → Orbit comparison & estimation.',
};
export const choices = {
  auto:'Automatic', 'cubesat-3u-wings':'CubeSat · 3U', 'cubesat-6u-wings':'CubeSat · 6U',
  'cubesat-12u-wings':'CubeSat · 12U', 'starlink-v2mini':'Starlink · V2 Mini', 'bus-boeing-702':'Boeing 702',
  'sentinel-2':'Sentinel-2', hubble:'Hubble', iss:'Space station',
};
function sourceFor(record) {
  if (!record) return '';
  const spec = record[16];
  if (spec.kind === 'tle') return record.slice(3, 5).join('\n');
  if (spec.kind === 'ephemeris') return JSON.stringify(spec.samples);
  if (spec.kind === 'omm') {
    const fields = ['MEAN_MOTION','ECCENTRICITY','INCLINATION','RA_OF_ASC_NODE','ARG_OF_PERICENTER','MEAN_ANOMALY','BSTAR','MEAN_MOTION_DOT','MEAN_MOTION_DDOT'];
    return JSON.stringify({ EPOCH:new Date(record[2]).toISOString(), ...Object.fromEntries(fields.map((key,i)=>[key,record[3+i]])) }, null, 2);
  }
  return '';
}
async function fileText(file) {
  if (!file) throw new Error('Choose a text file.');
  return file.text();
}

export function vehicleEditor(host, { record, project, site, onSave, cancel, say }) {
  const custom = record?.[16];
  host.innerHTML = `<div class="vehicle-builder"><form id="vehicle-form">
    <div class="mission-dates">
      <label>Spacecraft name<input name="vehicleName" maxlength="80" required></label>
      <label>Orbit source<select name="sourceType">
        <option value="circular">Circular · altitude</option><option value="elliptical">Perigee and apogee</option>
        <option value="keplerian">Keplerian elements</option><option value="cartesian">Cartesian state</option>
        <option value="tle">TLE · SGP4</option><option value="omm">OMM · SGP4</option>
        <option value="ephemeris">Ephemeris · TEME, OEM or SP3</option>
      </select></label>
    </div>
    <div class="vehicle-visual">
      <label>3D model<select name="model"></select></label>
      <label title="Used by solar pointing profiles. Geometric illumination and forces stay unchanged.">Sun reference<select name="solarReference">${Object.entries(solarReferences).map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join('')}</select></label>
      <label>Attitude<select name="attitude"><option value="auto">Automatic</option>${Object.entries(bodyProfiles).map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join('')}</select></label>
      <label>Color<input type="color" name="color"></label>
    </div>
    <details><summary>Spacecraft slew limits</summary>
      <div class="vehicle-visual">
        <label>Max rate · °/s<input type="number" name="busRateDegS" min="0" step="any" required></label>
        <label>Max acceleration · °/s²<input type="number" name="busAcceleration" min="0" step="any" required></label>
        <label>Integration step · s<input type="number" name="busStepSeconds" min=".001" step="any" required></label>
      </div>
      <p>Zero disables each limit. Start at rest on the first command. Limits follow segment changes. Choose Mission pointing on a device to follow this bus.</p>
    </details>
    <section id="vehicle-ideal">
      <div class="vehicle-presets" id="vehicle-presets" role="group" aria-label="Starting orbits"><span>Start from</span></div>
      <div class="mission-dates">
        <label>Epoch · UTC<input name="epoch" type="datetime-local" step="any" required></label>
        <label>Propagation<select name="propagator"><option value="two-body">Two-body · Kepler</option>
          <option value="j2">J2 · numerical</option><option value="j3">J2 + J3 · numerical</option>
          <option value="advanced">Advanced · force model</option></select></label>
      </div>
      <div class="vehicle-angles" id="vehicle-classical">
        <label id="vehicle-peri"><span id="vehicle-altitude">Altitude · km</span><input name="perigeeKm" type="number" min=".001" step="any" required></label>
        <label id="vehicle-apo">Apogee · km<input name="apogeeKm" type="number" min=".001" step="any" required></label>
        <label id="vehicle-axis">Semimajor axis a · km<input name="semiMajorAxisKm" type="number" min="6378.137" step="any" required></label>
        <label id="vehicle-ecc">Eccentricity e<input name="eccentricity" type="number" min="0" max="1" step="any" required></label>
        <label>Inclination · °<input name="inclination" type="number" min="0" max="180" step="any" required></label>
        <label title="Right ascension of the ascending node">RAAN · °<input name="raan" type="number" min="0" max="360" step="any" required></label>
        <label>Arg. of perigee · °<input name="argument" type="number" min="0" max="360" step="any" required></label>
        <label>Anomaly type<select name="anomalyType"><option value="mean">Mean</option><option value="true">True</option></select></label>
        <label><span id="vehicle-anomaly">Mean anomaly · °</span><input name="anomaly" type="number" min="0" max="360" step="any" required></label>
      </div>
      <div id="vehicle-vectors">
        <label>Position and velocity frame<select name="frame">
          <option value="TEME">TEME · inertial</option><option value="ECEF">ECEF · rotating with Earth</option>
          <option value="GCRF">GCRF</option><option value="EME2000">EME2000 · J2000</option>
          <option value="ITRF">ITRF · IAU 2006/2000A</option>
        </select></label>
        <div class="vehicle-components"></div>
      </div>
      <p class="mission-help" id="vehicle-frame-help"></p>
      <section id="vehicle-forces" hidden></section>
      <section id="vehicle-sequence"></section>
    </section>
    <section id="vehicle-elements" hidden>
      <label><span id="vehicle-source-help"></span><textarea name="source" rows="4" spellcheck="false"></textarea></label>
      <label>Load source file<input type="file" name="sourceFile" accept=".txt,.csv,.tle,.json,.oem,.kvn,.sp3"></label>
    </section>
    <label>Mission start<select name="launch">
      <option value="orbit">Orbit only</option>
      <option value="illustrative">Illustrative departure from a launch site</option>
      <option value="recorded">Recorded ascent · TEME states</option>
    </select></label>
    <div id="vehicle-launch" hidden>
      <div id="vehicle-from">
        <label>Launch site<select name="site"></select></label>
        <label>Departure · UTC<input name="departure" type="datetime-local" step="any"></label>
      </div>
      <label>Orbital insertion · UTC<input name="insertion" type="datetime-local" step="any"></label>
      <div id="vehicle-align" class="vehicle-presets">
        <button type="button" id="vehicle-north">Align northbound</button>
        <button type="button" id="vehicle-south">Align southbound</button>
        <span>Set epoch, RAAN, argument and phase for launch from this site.</span>
      </div>
      <section id="vehicle-ascent">
        <label>Ascent states · UTC, x, y, z, vx, vy, vz · TEME km and km/s<textarea name="ascent" rows="3" spellcheck="false"></textarea></label>
        <label>Load ascent CSV or JSON<input name="ascentFile" type="file" accept=".csv,.json,.txt"></label>
      </section>
      <p id="vehicle-disclosure" class="mission-help"></p>
    </div>
    <output id="vehicle-check"></output>
    <div class="mission-actions">
      <button type="submit" id="vehicle-add" class="mission-primary">Add spacecraft</button>
      <button type="button" id="vehicle-cancel">Back</button>
    </div>
  </form><section class="orbit-draft" aria-label="Orbit preview"></section></div>`;
  const form = host.querySelector('form'), f = form.elements;
  const preview=orbitPreview(host.querySelector('.orbit-draft'));
  const el = id => form.querySelector('#vehicle-' + id);
  const ideal = () => designed.includes(f.sourceType.value);
  const components = form.querySelector('.vehicle-components');
  for (const [i,key] of vectorFields.entries()) {
    const label = document.createElement('label'), field = document.createElement('input');
    field.name = key;
    field.type = 'number';
    field.step = 'any';
    field.required = true;
    label.append(key + (i < 3 ? ' · km' : ' · km/s'), field);
    components.append(label);
  }
  function fillDefinition(definition) {
    f.sourceType.value = definition.sourceType;
    if (definition.sourceType === 'cartesian') {
      f.frame.value = definition.frame;
      const data = [...definition.positionKm, ...definition.velocityKmS];
      vectorFields.forEach((key,i) => { f[key].value = data[i]; });
    } else {
      for (const [key,value] of Object.entries(definition)) f[key].value = value;
    }
  }
  function readDefinition() {
    const sourceType = f.sourceType.value;
    if (sourceType === 'cartesian') {
      const data = vectorFields.map(key => f[key].valueAsNumber);
      return { sourceType, frame: f.frame.value, positionKm: data.slice(0,3), velocityKmS: data.slice(3) };
    }
    const input = { sourceType, anomalyType: f.anomalyType.value };
    const pair = sourceType === 'keplerian' ? ['semiMajorAxisKm', 'eccentricity'] : ['perigeeKm', 'apogeeKm'];
    for (const key of [...pair, 'inclination', 'raan', 'argument', 'anomaly']) input[key] = f[key].valueAsNumber;
    return input;
  }
  function convert(definition, sourceType) {
    const epoch = valueUTC(f.epoch);
    const fixed = ['ECEF','ITRF'].includes(definition.frame) || (sourceType === 'cartesian' && ['ECEF','ITRF'].includes(f.frame.value));
    return convertOrbitDefinition(definition, Number.isFinite(epoch) ? epoch : initial, satellite, {
      sourceType, anomalyType: f.anomalyType.value, frame: f.frame.value,
      forces: fixed && f.propagator.value === 'advanced' ? forces.read() : undefined,
    });
  }
  for (const [label,perigeeKm,apogeeKm,inclination,raan,argument] of starters) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = Math.round(perigeeKm) + (perigeeKm === apogeeKm ? '' : ' × ' + apogeeKm) + ' km · ' + inclination + '°';
    button.onclick = () => {
      const source = f.sourceType.value;
      const type = source === 'circular' && perigeeKm !== apogeeKm ? 'elliptical' : source;
      const preset = normalizeOrbitDefinition({ perigeeKm, apogeeKm, inclination, raan, argument });
      try { fillDefinition(type === 'cartesian' || type === 'keplerian' ? convert(preset, type) : preset); }
      catch (error) { say(error.message); return; }
      update();
    };
    el('presets').append(button);
  }
  const initial = record?.[2] ?? project.epoch ?? project.start;
  f.vehicleName.value = record?.[1] ?? 'Aurora ' + (project.records.length + 1);
  f.model.replaceChildren(...Object.entries(choices).map(([value,label])=>new Option(label,value)));
  f.model.value = custom?.model ?? 'cubesat-6u-wings';
  f.attitude.value = custom?.attitude ?? 'lvlh';
  f.solarReference.value=custom?.solarReference??'geometric';
  f.busRateDegS.value=custom?.busRateDegS??0;
  f.busAcceleration.value=custom?.busAcceleration??0;
  f.busStepSeconds.value=custom?.busStepSeconds??1;
  f.color.value = custom?.color ?? '#6ff2da';
  f.epoch.value = utcField(initial);
  f.propagator.value = custom?.propagator ?? 'two-body';
  if (!record) f.frame.value = project.workspace?.calculation?.inputFrame ?? 'TEME';
  let lastDefinition = normalizeOrbitDefinition({ perigeeKm: 550, inclination: 51.6, raan: 45 });
  if (custom?.kind === 'ideal') {
    const axis = Math.cbrt(EARTH_MU / (2*Math.PI*record[3]/86400)**2);
    lastDefinition = normalizeOrbitDefinition(custom.definition ?? {
      perigeeKm: axis * (1 - record[4]) - 6378.137, apogeeKm: axis * (1 + record[4]) - 6378.137,
      inclination:record[5], raan:record[6], argument:record[7], anomaly:record[8],
    });
  }
  fillDefinition(lastDefinition);
  if (custom && custom.kind !== 'ideal') f.sourceType.value = custom.kind;
  f.source.value = sourceFor(record);
  let exchange=custom?.kind==='ephemeris'?custom.exchange:null;
  f.source.addEventListener('input',()=>{exchange=null});
  f.launch.value = site || custom?.illustrative ? 'illustrative' : custom?.insertion != null ? 'recorded' : 'orbit';
  f.departure.value = utcField(custom?.start ?? project.start);
  f.insertion.value = utcField(custom?.insertion ?? project.start + Math.min(600000,(project.end-project.start)/2));
  f.ascent.value = custom?.samples && custom.kind !== 'ephemeris' && !custom.illustrative ? JSON.stringify(custom.samples) : '';
  el('add').textContent = record ? 'Apply edits' : 'Add spacecraft';
  el('cancel').onclick = cancel;
  const seed=!record&&environmentSeed(project);
  const forces = createForceEditor(el('forces'), { previous: custom?.forces??seed?.forces, build:()=>build(false), epoch: () => valueUTC(f.epoch), refresh: update, project });
  if(seed){
    const note=document.createElement('p');note.className='mission-help';
    note.textContent='Environment copied from '+seed.name+'. Check the weather and EOP dates. Vehicle properties are independent.';
    el('forces').prepend(note);
  }
  const sequence = createSequenceEditor(el('sequence'), {previous:custom?.sequence,previousForces:custom?.forces,build,refresh:update,project,fillDefinition});
  let sites;
  const loadSites = async () => {
    const response = await fetch('/orbit-assets/spaceports/sites.geojson');
    if (!response.ok) throw new Error('Launch sites unavailable.');
    sites = (await response.json()).features.map(({geometry,properties})=>({
      id:properties.id,label:properties.name,longitude:geometry.coordinates[0],latitude:geometry.coordinates[1],
    })).sort((a,b)=>a.label.localeCompare(b.label));
    f.site.replaceChildren(...sites.map(s => new Option(s.label,s.id)));
    f.site.value = site?.id || sites.find(s => s.label === custom?.site?.label)?.id || 'kennedy';
  };
  function build(includeMission=true) {
    const spec = Object.fromEntries(new FormData(form));
    spec.id = record?.[0];
    if(custom?.attitudeProgram)spec.attitudeProgram=custom.attitudeProgram;
    if(+spec.busRateDegS||+spec.busAcceleration)spec.busEpoch=custom?.busEpoch??project.start;
    spec.name = f.vehicleName.value.trim();
    spec.kind = ideal() ? 'ideal' : spec.sourceType;
    spec.epoch = valueUTC(f.epoch);
    if (ideal()) spec.definition = readDefinition();
    if (ideal() && spec.propagator === 'advanced') spec.forces = forces.read();
    if (ideal() && includeMission) spec.sequence = sequence.read(true);
    if (spec.launch !== 'orbit') spec.insertion = valueUTC(f.insertion);
    if (spec.launch !== 'recorded' || spec.kind === 'ephemeris') delete spec.ascent;
    else if (!spec.ascent.trim()) throw new Error('Supply the recorded ascent states.');
    let next = createVehicle(spec, satellite);
    if(spec.kind==='ephemeris'&&exchange)next[16].exchange=exchange;
    if (spec.launch === 'illustrative') {
      const origin = sites?.find(s => s.id === spec.site);
      if (!origin) throw new Error('Choose a launch site.');
      next = withIllustrativeDeparture(next, origin, valueUTC(f.departure), spec.insertion, satellite);
    }
    const bounds = trajectoryBounds(next);
    if (bounds.end <= project.start || bounds.analysisStart >= project.end || (spec.launch !== 'orbit' && bounds.start < project.start)) {
      throw new Error('Adjust the scenario window to include this trajectory and its insertion.');
    }
    return next;
  }
  for(const direction of ['north','south'])el(direction).onclick=()=>{
    try{
      const origin=sites?.find(s=>s.id===f.site.value);
      if(!origin)throw Error('Choose a launch site.');
      const alignment=launchAlignment(build(false),origin,valueUTC(f.departure),valueUTC(f.insertion),direction==='south',satellite);
      f.epoch.value=f.insertion.value;
      for(const [k,v] of Object.entries(alignment))f[k].value=v;
      f.epoch.dispatchEvent(new Event('input',{bubbles:true}));
      say('');
    }catch(error){say(error.message);el('disclosure').textContent=error.message;}
  };
  let previousInsertion=f.insertion.value;
  function update(event) {
    const type = f.sourceType.value, recorded = f.launch.value === 'recorded';
    const samples = type === 'ephemeris', cartesian = type === 'cartesian';
    // Re-express the same epoch state when changing axes or anomaly type.
    // Use the last complete orbit while another group of fields is hidden.
    if (ideal() && ['sourceType', 'frame', 'anomalyType'].includes(event?.target.name)) {
      if (type === lastDefinition.sourceType && event.target.name === 'sourceType') fillDefinition(lastDefinition);
      else {
        try { fillDefinition(convert(lastDefinition, type)); }
        catch (error) { fillDefinition(lastDefinition); say(error.message); return; }
      }
    }
    el('ideal').hidden = !ideal();
    el('elements').hidden = ideal();
    el('classical').hidden = cartesian;
    el('vectors').hidden = !cartesian;
    el('axis').hidden = el('ecc').hidden = type !== 'keplerian';
    el('peri').hidden = type === 'keplerian';
    el('apo').hidden = type !== 'elliptical';
    forces.update(ideal() && f.propagator.value === 'advanced');
    sequence.sync(ideal() && f.propagator.value === 'advanced');
    for (const field of el('ideal').querySelectorAll('input,select')) {
      field.disabled = !ideal() || field.matches('#vehicle-ideal [hidden] *');
    }
    el('altitude').textContent = type === 'elliptical' ? 'Perigee · km' : 'Altitude · km';
    el('anomaly').textContent = (f.anomalyType.value === 'mean' ? 'Mean' : 'True') + ' anomaly · °';
    el('frame-help').textContent = (cartesian ? ['ECEF','ITRF'].includes(f.frame.value)
      ? 'Velocity is relative to rotating Earth. ITRF uses IAU 2006/2000A. ECEF follows orbit settings. Pin Earth orientation in Advanced for measured UT1 and pole motion.'
      : f.frame.value+' state relative to Earth’s center at epoch. Conversion to TEME uses IAU 1976/1980 and the equation of the equinoxes. GCRF includes frame bias.'
      : 'TEME axes at epoch. Altitudes use a 6,378.137 km Earth radius.') +
      (['j2', 'j3'].includes(f.propagator.value) ? ' States are computed on demand and cached in two-hour blocks.' : '');
    el('source-help').textContent = (sourceLabels[f.sourceType.value] || '')+
      (samples&&exchange?.provenance?' Original · '+frameSummary(exchange.provenance):'');
    f.launch.options[1].disabled = samples;
    if (samples && f.launch.value === 'illustrative') f.launch.value = 'orbit';
    el('launch').hidden = f.launch.value === 'orbit';
    el('align').hidden=recorded||!ideal()||cartesian;
    if(ideal()&&!el('launch').hidden&&(
      (event?.target===f.launch&&valueUTC(f.epoch)<valueUTC(f.insertion))||
      (event?.target===f.insertion&&f.epoch.value===previousInsertion)||
      (!event&&site&&!record&&valueUTC(f.epoch)===project.start)))f.epoch.value=f.insertion.value;
    previousInsertion=f.insertion.value;
    el('from').hidden = recorded;
    el('ascent').hidden = !recorded || samples;
    el('disclosure').textContent = (recorded ?
      (samples ? 'Use one continuous ephemeris. ' : 'The final recorded state must fall at insertion. ') :
      'Illustrative pitch-over only. Align the orbit for a plausible downrange path. Use recorded states for flight data. ') + 'Access and lighting calculations start at insertion.';
    const out = el('check');
    try {
      // Editing an input validates the seed. Explicit preview and submit
      // resolve the mission so long arcs never rerun on each keystroke.
      const vehicle = build(false);
      if (ideal()) lastDefinition = vehicle[16].definition;
      const orbit = satelliteRecord(vehicle,satellite);
      const join = vehicle[16].joinOffsetKm;
      out.textContent = samples ? 'Sampled path · ' + utc(vehicle[16].start) + ' to ' + utc(vehicle[16].end) + ' UTC'
        : vehicle[14] + ' · ' + (2*Math.PI/orbit.no).toFixed(2) + ' min period · ' +
          (orbit.altp*6378.137).toFixed(1) + ' km perigee · ' + (orbit.alta*6378.137).toFixed(1) + ' km apogee';
      if (join != null) out.textContent += ' · Insertion position mismatch ' + join.toFixed(3) + ' km';
      if (ideal() && el('sequence').querySelector('[data-sequence]').checked) out.textContent='Initial orbit · '+out.textContent;
      const partial=vehicle[16].propagator==='advanced' && orbit.bounds.end < project.end-1;
      if(partial) {
        const days=vehicle[16].forces.arcDays;
        const remedy=days && vehicle[2]+days*86400000<=orbit.bounds.end
          ? 'Choose Automatic to follow the scenario.'
          : 'Refresh the pinned environment tables or choose constant inputs.';
        out.textContent+=' · Orbit ends early at '+utc(orbit.bounds.end)+' UTC. '+remedy;
      }
      out.dataset.state = partial ? 'review' : 'ready';
      if(vehicle[16].illustrative){
        const peak=vehicle[16].samples.reduce((v,s)=>Math.max(v,Math.hypot(...s.slice(4))),0);
        if(peak>12)el('disclosure').textContent='This illustrative connection reaches '+peak.toFixed(1)+' km/s. Check the launch geometry, altitude and ascent duration. Access starts at insertion.';
      }
      try{
        const plan=ideal()?sequence.previewPlan():undefined;
        if(plan)vehicle[16].sequence=plan;
        preview.update(vehicle);
      }catch(error){preview.invalid(error.message);}
    } catch (error) {
      out.textContent = error.message;
      out.dataset.state = 'review';
      preview.invalid(error.message);
    }
  }
  form.oninput = update;
  for (const key of ['source','ascent']) f[key+'File'].onchange = async event => {
    try {
      const file=event.target.files[0],text=await fileText(file);
      if(key==='source'&&f.sourceType.value==='ephemeris'&&/^\s*(CCSDS_OEM_VERS|#[cd][PV])/i.test(text)){
        const arc=selectedArc(text),settings=custom?.forces??seed?.forces;
        const rows=samplesInTeme(arc,settings,satellite);
        exchange=exchangeRecord(arc,settings,file.name);
        f.source.value=JSON.stringify(rows);
      }else{
        if(key==='source')exchange=null;
        f[key].value=text;
      }
      update();
    }
    catch (error) { say(error.message); }
  };
  form.onsubmit = event => {
    event.preventDefault();
    try { onSave(build()); } catch (error) { say(error.message); }
  };
  void loadSites().then(update).catch(error => say(error.message));
  update();
}

// The preview lives outside the input form so its camera, mode and time
// never become scenario properties or trigger draft recovery.
function orbitPreview(root){
  root.innerHTML=`
    <div class="op-header"><strong>Orbit preview</strong>
      <div role="group" aria-label="Preview views">
        <button type="button" data-view="space">3D</button>
        <button type="button" data-view="map">2D</button>
        <button type="button" data-view="both">Both</button>
      </div>
    </div>
    <div class="op-views">
      <div class="op-space">
        <span>3D · Inertial</span>
        <canvas aria-label="Inertial orbit. Drag to rotate, scroll to zoom or use arrow keys and plus or minus." tabindex="0"></canvas>
        <button type="button" class="op-reset" title="Reset camera">Reset</button>
        <small>Drag to rotate · Scroll to zoom</small>
      </div>
      <div class="op-map"><span>2D · Ground track</span>
        <canvas aria-label="Earth-fixed ground track"></canvas>
      </div>
      <div class="op-status" role="status"></div>
    </div>
    <div class="op-legend" hidden><span>Ascent</span><span>◆ Maneuver</span><span>Projected orbit</span></div>
    <div class="op-phases" hidden>
      <select aria-label="Preview segment"></select><span></span>
    </div>
    <div class="op-time">
      <button type="button" class="op-play"></button>
      <select aria-label="Preview speed" class="op-rate" title="Simulation seconds per real second">
        <option value="1">1×</option><option value="10">10×</option><option value="60">60×</option>
        <option value="120" selected>120×</option><option value="360">360×</option><option value="3600">3600×</option>
      </select>
      <div class="op-scrub"><input type="range" min="0" max="10000" value="0" step="any" aria-label="Preview time"><div></div></div>
      <time></time>
    </div>
    <div class="op-readout"><span></span><b></b></div>`;
  const get=s=>root.querySelector(s),space=get('.op-space canvas'),map=get('.op-map canvas');
  const range=get('input'),play=get('.op-play'),status=get('.op-status'),reset=get('.op-reset');
  const clock=get('time'),location=get('.op-readout b'),caption=get('.op-readout span');
  const modal=root.closest('dialog');
  let photo;
  let worker,busy=false,dead=false,timer,frame,track,signature,playing=false,lastTick=0;
  let color,view,zoom=1,drag,globe,framed=false,selected=null,active,span,previousLaunch=false;
  const phases=get('.op-phases'),picker=phases.querySelector('select'),stats=phases.querySelector('span');
  const speed=get('.op-rate'),ticks=get('.op-scrub div');
  rateChoices(speed);
  speed.onchange=()=>{lastTick=performance.now();};
  const burn=q=>q.deltaV!=null&&q.type!=='coast';
  const tint=q=>q.type==='launch'?'#bba0ff':q.type==='final'?'#7dbaff':burn(q)?'#ff9760':color;
  const closeUp=q=>q?.type==='launch'||q?.type==='finite';
  function selectPhase(q,restore=false){
    const wasClose=closeUp(selected);
    selected=q;
    if(!restore&&(wasClose||closeUp(q)))resetView();
    const {start,end}=track;
    span={start,end};
    // An impulse has zero duration. Show the approach and departure around it.
    if(q){
      span=q.end>q.start?q:{start:Math.max(start,q.start-180000),end:Math.min(end,q.end+180000)};
    }
    if(!restore)range.value=q?10000*(q.start-span.start)/(span.end-span.start):0;
    ticks.replaceChildren();
    const marks=new Set();
    for(const phase of track.phases){
      if(!burn(phase)||phase.start<span.start||phase.start>span.end)continue;
      const pct=100*(phase.start-span.start)/(span.end-span.start);
      if(marks.has(Math.round(pct*5)))continue;
      marks.add(Math.round(pct*5));
      const tick=document.createElement('i');tick.style.left=pct+'%';ticks.append(tick);
    }
    setPlay(false);
  }
  picker.onchange=()=>selectPhase(track.phases[picker.value]??null);
  function loadPhases(){
    const launch=track.phases[0].type==='launch';
    phases.hidden=!(launch||track.deltaV!=null);
    const legend=get('.op-legend');
    legend.hidden=phases.hidden;
    legend.children[0].hidden=!launch;
    legend.children[1].hidden=!track.phases.some(burn);
    legend.children[2].hidden=!track.phases.some(q=>q.type==='final');
    const old=selected;
    const choices=[new Option('Entire mission','all')];
    let keep=null;
    for(const [i,q] of track.phases.entries()){
      if(old&&old.uid===q.uid&&old.type===q.type&&(!keep||q.index===old.index))keep=q;
      choices.push(new Option((q.index?q.index+' · ':'')+q.name+(burn(q)?' · '+q.deltaV.toFixed(2)+' m/s':''),i));
    }
    picker.replaceChildren(...choices);
    picker.selectedIndex=keep?track.phases.indexOf(keep)+1:0;
    selectPhase(keep,previousLaunch===launch&&(!old||!!keep));
    previousLaunch=launch;
  }
  const orientation=new THREE.Quaternion();
  const vec=p=>new THREE.Vector3(p.x,p.z,-p.y);
  const north=new THREE.Vector3(0,1,0),rad=Math.PI/180;
  function requestDraw(){
    if(!dead&&!frame)frame=requestAnimationFrame(draw);
  }
  function setView(mode){
    view=root.dataset.view=mode;
    for(const button of root.querySelectorAll('[data-view]'))button.setAttribute('aria-pressed',String(button.dataset.view===mode));
    requestDraw();
  }
  for(const button of root.querySelectorAll('[data-view]'))button.onclick=()=>setView(button.dataset.view);
  setView('both');
  function setPlay(on){
    playing=on;
    play.textContent=on?'Ⅱ':'▶';
    play.title=on?'Pause preview':'Play preview';
    play.setAttribute('aria-label',play.title);
    lastTick=0;
    requestDraw();
  }
  setPlay(false);
  play.onclick=()=>{
    if(!playing&&+range.value===10000)range.value=0;
    setPlay(!playing);
  };
  range.oninput=()=>setPlay(false);
  function resetView(){
    if(!track)return;
    const p=track.points[0];
    orientation.setFromEuler(new THREE.Euler(23*rad,-Math.PI/2-Math.atan2(p.y,p.x)+32*rad,0));
    if(closeUp(selected)){
      // Look along the local horizon to make the pitch-over visible.
      const from=vec(track.points[selected.first]),to=vec(track.points[selected.last]);
      const up=from.clone().add(to).normalize(),forward=to.sub(from).projectOnPlane(up);
      if(forward.lengthSq()>1e-8){
        forward.normalize();
        const toward=new THREE.Vector3().crossVectors(forward,up);
        orientation.setFromRotationMatrix(new THREE.Matrix4().makeBasis(forward,up,toward)).invert();
        orientation.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),.13));
      }
    }
    framed=true;
    zoom=1;requestDraw();
  }
  reset.onclick=resetView;
  function rotate(dx,dy){
    const axis=new THREE.Vector3(dy,dx,0),angle=axis.length();
    if(angle)orientation.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.normalize(),angle)).normalize();
    requestDraw();
  }
  function magnify(by){zoom=Math.min(14,Math.max(.6,zoom*by));requestDraw();}
  space.onpointerdown=e=>{
    space.setPointerCapture(e.pointerId);
    drag=[e.clientX,e.clientY];
  };
  space.onlostpointercapture=()=>{drag=null;};
  space.onpointermove=e=>{
    if(!drag||!space.hasPointerCapture(e.pointerId))return;
    const k=3/space.clientHeight;
    rotate((e.clientX-drag[0])*k,(e.clientY-drag[1])*k);drag=[e.clientX,e.clientY];
  };
  space.onwheel=e=>{e.preventDefault();magnify(Math.exp(-Math.sign(e.deltaY)*.14));};
  space.onkeydown=e=>{
    const d={ArrowLeft:[-.14,0],ArrowRight:[.14,0],ArrowUp:[0,-.14],ArrowDown:[0,.14]}[e.key];
    if(d)rotate(...d);
    else if(e.key==='+'||e.key==='=')magnify(1.15);
    else if(e.key==='-')magnify(1/1.15);
    else if(e.key==='Home')resetView();
    else return;
    e.preventDefault();
  };
  const resize=new ResizeObserver(requestDraw);
  resize.observe(space);resize.observe(map);
  chartDayRaster().then(value=>{if(!dead){photo=value;requestDraw();}},()=>{});
  function canvas2D(canvas){
    const d=Math.min(2,devicePixelRatio||1),w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){
      canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
    }
    const c=canvas.getContext('2d');
    c.setTransform(d,0,0,d,0,0);c.clearRect(0,0,w,h);
    return {c,w,h};
  }
  function draw(now){
    frame=0;
    if(!track||dead)return;
    const {start,end}=span;
    if(playing){
      if(lastTick)range.value=(+range.value+Math.max(0,now-lastTick)*Number(speed.value)*10000/(end-start))%10000;
      lastTick=now;requestDraw();
    }
    const {points}=track,t=start+(end-start)*range.value/10000;
    let i=1,hi=points.length-1;
    while(i<hi){const mid=(i+hi)>>>1;if(points[mid].time<t)i=mid+1;else hi=mid;}
    active=selected??track.phases.find(q=>q.end>t)??track.phases.at(-1);
    if(!phases.hidden){
      const total=track.deltaV;
      stats.textContent=selected?(burn(selected)?'Δv '+selected.deltaV.toFixed(2)+' m/s':((end-start)/60e3).toFixed(2)+' min'):
        (total!=null?'Σ Δv '+total.toFixed(2)+' m/s':'Launch + orbit');
      caption.textContent=(active.index?active.index+' · ':'')+active.name;
      caption.style.color=tint(active);
      caption.title=caption.textContent+' · '+new Date(active.start).toISOString();
    }
    const a=points[i-1],b=points[i],f=(t-a.time)/(b.time-a.time);
    const blend=k=>a[k]+(b[k]-a[k])*f;
    const p={x:blend('x'),y:blend('y'),z:blend('z'),lat:blend('lat'),height:blend('height'),
      spin:a.spin+Math.atan2(Math.sin(b.spin-a.spin),Math.cos(b.spin-a.spin))*f,
      lon:((a.lon+((b.lon-a.lon+540)%360-180)*f+540)%360)-180};
    if(view!=='map')drawSpace(p);
    if(view!=='space')drawMap(p);
    const iso=new Date(t).toISOString();
    clock.textContent=(end-start>=86400000||iso.slice(0,10)!==new Date(track.start).toISOString().slice(0,10)?iso.slice(5,10)+' ':'')+iso.slice(11,19)+' UTC';
    clock.title=iso;
    range.setAttribute('aria-valuetext',iso);
    location.textContent=Math.abs(p.lat).toFixed(1)+'°'+(p.lat<0?'S':'N')+'  '+Math.abs(p.lon).toFixed(1)+'°'+(p.lon<0?'W':'E')+'  ·  '+(Math.round(p.height)||0).toLocaleString()+' km';
  }
  function stroke(c,path,q,behind=false){
    c.save();
    const muted=selected&&q!==selected&&q.end>q.start&&selected.end>selected.start;
    if(muted)c.globalAlpha=.28;
    c.lineJoin=c.lineCap='round';
    if(behind){c.setLineDash([3,5]);c.globalAlpha*=.56;}
    c.strokeStyle='#02111ec9';c.lineWidth=behind?2.5:4;c.stroke(path);
    c.strokeStyle=tint(q);c.lineWidth=behind?1.25:burn(q)?4:q===selected?3:2;c.stroke(path);
    c.restore();
  }
  function marker(c,x,y,behind=false){
    c.save();c.translate(x,y);
    c.shadowColor='#ffbd54';c.shadowBlur=9;
    c.beginPath();c.arc(0,0,6.5,0,Math.PI*2);
    c.strokeStyle='#ffda99';c.lineWidth=1.3;
    if(behind)c.setLineDash([2,2]);
    c.stroke();c.shadowBlur=0;
    c.beginPath();c.arc(0,0,3.8,0,Math.PI*2);
    c.fillStyle=behind?'#0a1a2c':'#ffda90';c.fill();
    c.setLineDash([]);c.strokeStyle=behind?'#ffda90':'#071221';c.stroke();c.restore();
  }
  function events(c,path,x,y,hidden=()=>false){
    for(const q of track.phases){
      if(!burn(q)&&q.type!=='launch')continue;
      const v=path[q.type==='launch'?q.last:q.first];
      c.save();c.translate(x(v),y(v));c.rotate(Math.PI/4);
      c.globalAlpha=hidden(v) ? .68 : 1;
      const r=q===selected?5.5:4;
      c.strokeStyle='#071221';c.lineWidth=2;c.fillStyle=tint(q);
      c.fillRect(-r,-r,2*r,2*r);c.strokeRect(-r,-r,2*r,2*r);c.restore();
    }
  }
  function directionIndex(){
    return Math.min(track.points.length-2,active.first+Math.floor((active.last-active.first)*.7));
  }
  function arrow(c,x,y,dx,dy){
    if(Math.hypot(dx,dy)<.3)return;
    c.save();c.translate(x,y);c.rotate(Math.atan2(dy,dx));
    c.beginPath();c.moveTo(-4,-4);c.lineTo(3,0);c.lineTo(-4,4);
    c.lineJoin=c.lineCap='round';c.lineWidth=4;c.strokeStyle='#071221';c.stroke();
    c.lineWidth=2;c.strokeStyle=tint(active);c.stroke();c.restore();
  }
  function drawMap(p){
    const surface=canvas2D(map);if(!surface)return;
    const {c,w,h}=surface;
    let width=Math.min(w-16,2*(h-16)),cx=.5,cy=.5;
    if(width<=0)return;
    const focus=closeUp(selected);
    if(focus){
      const ref=track.points[selected.first].lon;
      let west=0,east=0,north=-90,south=90;
      for(let i=selected.first;i<=selected.last;i++){
        const q=track.points[i],dx=((q.lon-ref+540)%360)-180;
        west=Math.min(west,dx);east=Math.max(east,dx);
        north=Math.max(north,q.lat);south=Math.min(south,q.lat);
      }
      cx=.5+(ref+(west+east)/2)/360;cy=.5-(north+south)/360;
      width=Math.max(width,360*Math.min(.77*w/Math.max(6,east-west),.64*h/Math.max(4,north-south)));
    }
    const height=width/2,left=w/2-cx*width,top=h/2-cy*height;
    c.save();c.translate(left,top);
    c.beginPath();c.rect(focus?-width:0,0,focus?3*width:width,height);c.clip();
    if(photo)for(const n of focus?[-1,0,1]:[0])drawDayRaster(c,photo,n*width,0,width,height);
    c.fillStyle='#05172e78';c.fillRect(-width,0,3*width,height);
    const divisions=focus?width>6000?180:72:12;
    for(let i=focus?-divisions:1;i<(focus?2:1)*divisions;i++){
      c.fillStyle=i===divisions/2?'#c9e8ff55':'#c9e8ff25';
      c.fillRect(width*i/divisions,0,.8,height);
      if(i>0&&i<divisions&&i%2===0)c.fillRect(-width,height*i/divisions,3*width,.8);
    }
    const x=q=>{
      const u=(q.lon+180)/360;
      return (focus?u+Math.round(cx-u):u)*width;
    },y=q=>(90-q.lat)*height/180;
    for(const phase of track.phases){
      if(phase.first===phase.last)continue;
      const path=new Path2D();
      let last;
      for(let j=phase.first;j<=phase.last;j++){
        const q=track.points[j];
        if(!last||Math.abs(q.lat)>89.99&&Math.abs(q.lon-last.lon)>4)path.moveTo(x(q),y(q));
        else if(Math.abs(x(last)-x(q))>width/2){
          const shift=x(last)>x(q)?width:-width;
          path.lineTo(x(q)+shift,y(q));path.moveTo(x(last)-shift,y(last));
        }
        path.lineTo(x(q),y(q));last=q;
      }
      stroke(c,path,phase);
    }
    const i=directionIndex(),a=track.points[i],b=track.points[i+1];
    if(Math.abs(b.lon-a.lon)<5)arrow(c,x(b),y(b),x(b)-x(a),y(b)-y(a));
    events(c,track.points,x,y);
    c.restore();
    marker(c,left+x(p),top+y(p));
  }

  function drawSpace(p){
    const surface=canvas2D(space);if(!surface)return;
    const {c,w,h}=surface;
    const project=q=>vec(q).applyQuaternion(orientation);
    const path=track.points.map(project);
    const R=6378.137;
    let xmin=-R,xmax=R,ymin=-R,ymax=R;
    if(closeUp(selected)){xmin=ymin=Infinity;xmax=ymax=-Infinity;}
    for(const v of closeUp(selected)?path.slice(selected.first,selected.last+1):path){
      xmin=Math.min(xmin,v.x);xmax=Math.max(xmax,v.x);
      ymin=Math.min(ymin,v.y);ymax=Math.max(ymax,v.y);
    }
    if(selected?.type==='finite')ymin=Math.min(ymin,.98*R);
    const scale=zoom*(closeUp(selected) ? .78 : 1)*Math.min((w-34)/Math.max(600,xmax-xmin),(h-42)/Math.max(500,ymax-ymin));
    if(scale<=0)return;
    const x0=w/2-scale*(xmin+xmax)/2,y0=h/2+scale*(ymin+ymax)/2,r=scale*R;
    const halo=c.createRadialGradient(x0,y0,r*.96,x0,y0,r*1.23+5);
    halo.addColorStop(0,'#80d8ffb0');halo.addColorStop(.23,'#2d90fa3b');halo.addColorStop(1,'#1d6da000');
    c.fillStyle=halo;c.fillRect(0,0,w,h);
    if(!globe&&photo)globe=previewGlobe(photo);
    if(globe?.render){
      const rotation=new THREE.Quaternion().setFromAxisAngle(north,p.spin);
      c.drawImage(globe.render(orientation.clone().multiply(rotation),w,h,x0,y0,r),0,0,w,h);
    }else{
      c.fillStyle='#184265';c.beginPath();c.arc(x0,y0,r,0,2*Math.PI);c.fill();
    }
    const x=v=>x0+v.x*scale,y=v=>y0-v.y*scale;
    const hidden=v=>v.z<0&&v.x*v.x+v.y*v.y<R*R;
    for(const phase of track.phases){
      if(phase.first===phase.last)continue;
      const front=new Path2D(),back=new Path2D();
      let lastLine;
      for(let i=phase.first+1;i<=phase.last;i++){
        const a=path[i-1],b=path[i],line=hidden(b)?back:front;
        if(lastLine!==line)line.moveTo(x(a),y(a));
        line.lineTo(x(b),y(b));lastLine=line;
      }
      stroke(c,back,phase,true);stroke(c,front,phase);
    }
    events(c,path,x,y,hidden);
    const i=directionIndex(),a=path[i],b=path[i+1];
    if(!hidden(b))arrow(c,x(b),y(b),x(b)-x(a),y(b)-y(a));
    const v=project(p);
    marker(c,x(v),y(v),hidden(v));
  }
  function message(text){
    status.textContent=text;
    status.hidden=!text;
    range.disabled=play.disabled=reset.disabled=picker.disabled=!!text;
    root.dataset.state=text?'waiting':'ready';
    if(text){clock.textContent='—';location.textContent='';caption.textContent='';}
  }
  function stopWork(){
    clearTimeout(timer);
    if(busy){worker.terminate();worker=null;busy=false;}
  }
  function invalid(reason){
    if(dead)return;
    stopWork();signature=null;track=null;setPlay(false);
    message(reason);root.dataset.state='invalid';
  }
  function update(record){
    if(dead)return;
    color=record[16].color;
    function describe(){
      if(phases.hidden){
        caption.style.color='';
        caption.textContent=(track.partial?'Sampled arc':'1 orbit')+' · '+((track.end-track.start)/60000).toFixed(1)+' min';
      }
    }
    // The synthetic ID changes on every validation. Appearance and name
    // edits can redraw the existing samples without recomputing the orbit.
    const {kind,propagator,insertion,forces,samples,sequence,illustrative}=record[16];
    const key=JSON.stringify([record.slice(2,12),kind,propagator,insertion,forces,samples,sequence,illustrative]);
    if(signature===key){if(track){describe();requestDraw();}return;}
    signature=key;
    stopWork();
    if(playing)setPlay(false);
    track=null;
    message(sequence?'Propagating mission…':'Computing orbit…');
    const cost=sequence&&sequenceEstimate(sequence);
    function compute(){
      try{
        worker??=budgetWorker(new URL('./analysis-worker.mjs',import.meta.url),'Orbit preview',{interactive:true,workerMiB:48+2*(cost?.historyMiB??0)});
        const current=worker;
        worker.onmessage=({data})=>{
          if(dead||current!==worker||signature!==key)return;
          busy=false;
          if(data.error)return invalid(data.error);
          track=data.result;
          if(!framed||previousLaunch!==(track.phases[0].type==='launch'))resetView();
          loadPhases();
          describe();cancelAnimationFrame(frame);draw(performance.now());message('');
        };
        worker.onerror=e=>{
          if(current===worker)invalid(e.message||'Orbit preview unavailable.');
        };
        busy=true;
        worker.postMessage({record,preview:true});
      }catch(error){invalid(error.message);}
    }
    if(cost?.historyMiB>=128||cost?.elapsedMs>30*86400000){
      message('Large mission · '+cost.count.toLocaleString()+' segments · ~'+cost.historyMiB+' MiB of history plus display samples. ');
      const run=document.createElement('button');run.type='button';run.textContent='Preview mission';
      run.onclick=()=>{message('Propagating mission…');compute();};
      status.append(run);
    }else timer=setTimeout(compute,sequence?140:60);
  }
  function dispose(){
    if(dead)return;
    dead=true;stopWork();worker?.terminate();resize.disconnect();observer.disconnect();
    modal?.removeEventListener('close',dispose);
    cancelAnimationFrame(frame);globe?.dispose?.();
    worker=globe=photo=track=selected=null;
    space.width=map.width=1;
  }
  // In the scenario manager, Back replaces the detail page without closing the dialog.
  const observer=new MutationObserver(()=>{if(!root.isConnected)dispose();});
  observer.observe(root.parentElement.parentElement,{childList:true});
  modal?.addEventListener('close',dispose,{once:true});
  return {update,invalid};
}

// Render only the small globe. The projected orbit and its occluded segments
// use the same orthographic camera and remain sharp at any pixel density.
function previewGlobe(photo){
  const canvas=document.createElement('canvas'),context=canvas.getContext('webgl2',{alpha:true,antialias:true});
  if(!context)return {};
  const renderer=new THREE.WebGLRenderer({canvas,context,alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(2,Math.max(1.5,devicePixelRatio)));
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,5);
  camera.position.z=3;
  const scene=new THREE.Scene(),texture=new THREE.Texture(photo.image);
  texture.flipY=!photo.southFirst;
  texture.needsUpdate=true;
  const material=new THREE.ShaderMaterial({
    uniforms:{day:{value:texture}},
    vertexShader:`
      varying vec2 coords;
      varying vec3 normalEye;
      void main(){
        coords=uv;
        normalEye=normalMatrix*normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform sampler2D day;
      varying vec2 coords;
      varying vec3 normalEye;
      void main(){
        vec3 n=normalize(normalEye);
        vec3 base=texture2D(day,coords).rgb;
        float light=dot(n,normalize(vec3(-.65,.52,.83)));
        float edge=pow(1.-max(0.,n.z),2.7);
        vec3 col=base*(.33+.76*smoothstep(-.45,.9,light))+vec3(.018,.049,.09);
        gl_FragColor=vec4(col+vec3(.35,.73,1.)*edge,1.);
      }`
  });
  const globe=new THREE.Mesh(new THREE.SphereGeometry(1,96,64),material);
  scene.add(globe);
  return {
    render(rotation,w,h,x,y,r){
      // Render only the visible crop at display density, even in a close-up.
      if(canvas.width!==Math.floor(w*renderer.getPixelRatio())||canvas.height!==Math.floor(h*renderer.getPixelRatio()))renderer.setSize(w,h,false);
      camera.left=-x/r;camera.right=(w-x)/r;camera.top=y/r;camera.bottom=(y-h)/r;
      camera.updateProjectionMatrix();
      globe.quaternion.copy(rotation);renderer.render(scene,camera);return canvas;
    },
    dispose(){texture.dispose();material.dispose();globe.geometry.dispose();renderer.dispose();renderer.forceContextLoss();}
  };
}
