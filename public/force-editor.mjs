import {budgetWorker} from './compute-settings.mjs';
import {DISCONNECTED} from './site-mode.mjs';
import { ECOM_TERMS, FORCE_DEFAULTS, FORCE_LIMITS, PRECISE_FORCES, normalizeForces, orbitUncertainty } from './forces.mjs';
import { attachTrajectory, idealState } from './trajectory.mjs';

const DAY = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const fields = {
  massKg: 'Mass · kg', dragAreaM2: 'Drag area · m²', srpAreaM2: 'Sunlit area · m²',
  cd: 'Drag coefficient', cr: 'Reflectivity Cᵣ', densityScale: 'Density scale',
  antennaPowerW: 'Nadir beam power · W',
  f107: 'Prior F10.7 · sfu', f107a: '81-day F10.7 · sfu', ap: 'Daily Ap',
  dut1Seconds: 'UT1 − UTC · s', xpArcsec: 'Pole x · ″', ypArcsec: 'Pole y · ″',
  rtol: 'Relative tolerance', maxStepSeconds: 'Max step · s',
  sigmaPositionM: 'Position σ · m', sigmaVelocityMps: 'Velocity σ · m/s',
};
const toggles = { sun: 'Solar gravity', moon: 'Lunar gravity', srp: 'Solar pressure', drag: 'Atmospheric drag',
  solidTides: 'Solid Earth tides', relativity: 'Relativity' };

// CelesTrak's CSV format uses unquoted scalar fields. Keep only the days
// surrounding the orbit epoch. The previous day's observed F10.7 is the
// correct input for a given density date. Retain data quality for replay.
export function parseEnvironment(text, key, epoch, arcDays=7) {
  if (!Number.isSafeInteger(arcDays) || arcDays < 1) throw new Error('Choose a positive whole number of days for the numerical arc.');
  if (!['weather', 'eop'].includes(key) || !Number.isFinite(epoch)) throw new Error('Enter a valid epoch first.');
  if (typeof text !== 'string' || text.length > 8 * 1024 * 1024) throw new Error('Choose a CelesTrak CSV up to 8 MB.');
  const day = Math.floor(epoch / DAY) * DAY;
  const lines = text.trim().split(/\r?\n/);
  const keys = lines.shift().split(',').map(a => a.trim().toUpperCase());
  const weather = key === 'weather';
  const corrections = ['DPSI','DEPS'].map(k => keys.indexOf(k));
  const cio = ['DX','DY'].map(k=>keys.indexOf(k));
  const extended = !weather && corrections.every(i => i >= 0);
  const modern = extended && cio.every(i=>i>=0);
  const cols = (weather ? ['DATE','F10.7_OBS','F10.7_OBS_CENTER81','AP_AVG','F10.7_DATA_TYPE']
    : ['DATE','UT1-UTC','X','Y','DATA_TYPE']).map(k => keys.indexOf(k));
  if (cols.includes(-1)) throw new Error('Expected a CelesTrak ' + (weather ? 'space weather' : 'EOP') + ' CSV.');
  const cells = new Map();
  for (const line of lines) {
    const row = line.split(',');
    const date = row[cols[0]]?.trim();
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) continue;
    const ms = Date.parse(date + 'T00:00:00Z');
    if (Math.abs(ms - day) > (arcDays+1) * DAY || !Number.isFinite(ms)) continue;
    if (iso(ms) !== date || cells.has(ms)) throw new Error('Invalid or duplicate daily timestamp.');
    const numbers = cols.slice(1,4).map(i => row[i]?.trim() ? Number(row[i]) : NaN);
    const status = row[cols[4]]?.trim().toUpperCase();
    const flag = ['OBS','O'].includes(status) ? 'OBS' : ['P','PRD','PRM'].includes(status) ? 'PRD' : 'EST';
    const tilt = extended ? corrections.map(i => row[i]?.trim() ? Number(row[i]) : NaN) : [];
    if(modern)tilt.push(...cio.map(i=>row[i]?.trim()?Number(row[i]):NaN));
    cells.set(ms, [...numbers, flag, ...tilt]);
  }
  const rows = [];
  // Visit only available data, even for an arc longer than the CSV.
  for (const time of Array.from(cells.keys()).sort((a,b)=>a-b)) {
    if (time < day - arcDays*DAY || time > day + (weather ? arcDays : arcDays+1)*DAY) continue;
    const row = cells.get(time), prior = cells.get(time - DAY);
    if (weather && !prior) continue;
    const flag = weather && prior[3] !== 'OBS' && row[3] === 'OBS' ? 'EST' : row[3];
    rows.push([time, weather ? prior[0] : row[0], row[1], row[2], flag, ...row.slice(4)]);
  }
  if (!rows.some(row => row[0] === day)) throw new Error('This CSV does not cover the orbit epoch. Check the date.');
  // Older CSVs may pad absent dX/dY with all zeroes. Retain the equinox
  // corrections in that case, never interpret blanks as measured offsets.
  if(modern&&!rows.some(r=>r[7]||r[8]))for(const r of rows)r.length=7;
  return normalizeForces({ [key]: rows })[key];
}

function input(key) {
  const [min, max] = FORCE_LIMITS[key];
  return `<label>${fields[key]}<input name="force-${key}" type="number" min="${min}" max="${max}" step="any" required></label>`;
}
function inputs(...keys) {
  return '<div class="force-fields">' + keys.map(input).join('') + '</div>';
}
function source(key) {
  return `<div class="force-source" data-env="${key}">
    <span role="status"></span>
    <div class="mission-actions">
      <button type="button" data-fetch>Fetch CelesTrak</button>
      <button type="button" data-import>Import CSV</button>
      <button type="button" data-clear hidden>Use constants</button>
      <input type="file" accept=".csv,text/csv" hidden>
    </div>
  </div>`;
}

export function createForceEditor(host, { previous, build, epoch, refresh, project }) {
  const initial = normalizeForces(previous ?? PRECISE_FORCES);
  const tables = { weather: initial.weather, eop: initial.eop };
  host.innerHTML = `
    <div class="force-header"><span>Force model</span><small>DOP853 · DE440</small></div>
    <div class="force-toggles">${Object.entries(toggles).map(([key, title]) =>
      `<label><input type="checkbox" name="force-${key}">${title}</label>`).join('')}</div>
    <div class="force-fields">
      <label>Earth gravity<select name="force-gravity"><option value="0">Point mass</option>
        ${[2,4,8,12,24,36,48].map(n => `<option value="${n}">EGM96 · ${n} × ${n}</option>`).join('')}</select></label>
      ${input('massKg')}
    </div>
    <label>Numerical arc from epoch<select name="force-arcDays">
      <option value="auto">Automatic · follow scenario</option>
      <option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option>
      <option value="custom">Custom limit</option>
    </select></label>
    <label data-custom-days hidden>Limit from epoch · days<input name="force-customDays" type="number" min="1" step="1" required></label>
    <p class="mission-help" data-extended hidden>Long arcs compute on demand and cache recent states. Refresh pinned data after extending the scenario. The measured forecast comparison covers only the first seven days. Check convergence and uncertainty.</p>
    <section data-part="srp">${inputs('srpAreaM2','cr')}
      <details><summary>Empirical solar pressure</summary>
        <p class="mission-help">Optional ECOM residuals in nm/s² at 1 au. D points to the Sun. Y follows the panel axis. B completes the frame. Zero leaves only the area and reflectivity model.</p>
        <div class="force-fields">${ECOM_TERMS.map((key,i)=>`<label>${key} · nm/s²<input type="number" name="force-ecom-${key}" min="-500" max="500" step="any" required value="${initial.ecom?.[i]??0}"></label>`).join('')}</div>
      </details>
    </section>
    <section data-part="drag">
      <div class="force-byline">NRLMSISE-00 · rotating atmosphere</div>
      ${inputs('dragAreaM2','cd','densityScale')}
      <div class="force-toggles"><label><input type="checkbox" name="force-extrapolateDrag">Extrapolate above 1,000 km</label></div>
      <p class="mission-help">For comparisons with unbounded NRLMSISE-00 runs. Density above 1,000 km is outside the model’s validated range. Leave off to taper drag to zero by 1,050 km.</p>
      <h3>Space weather</h3>
      ${source('weather')}
      <section data-manual="weather">${inputs('f107','f107a','ap')}</section>
    </section>
    <details><summary>Earth orientation &amp; accuracy</summary>
      <div class="force-toggles"><label><input type="checkbox" name="force-inertialAxes">Integrate in fixed inertial axes</label></div>
      <p class="mission-help">Recommended for multi-day predictions. States are reported in TEME of date.</p>
      <div class="force-toggles"><label><input type="checkbox" name="force-iau">IAU 2006 / 2000A Earth orientation</label></div>
      <p class="mission-help">Enable for precise terrestrial positions, gravity and dated inertial axes. Older designs keep their saved conventions until you enable this. Check the resulting trajectory before saving.</p>
      ${inputs('antennaPowerW')}
      <p class="mission-help">Use radiated power for a transmitter pointing toward Earth. Leave at zero for no recoil.</p>
      <p class="mission-help">Fetch or import daily EOP for UT1, polar motion and celestial pole offsets. Zero constants assume UT1 equals UTC and no polar motion.</p>
      ${source('eop')}
      <section data-manual="eop">${inputs('dut1Seconds','xpArcsec','ypArcsec')}</section>
      ${inputs('rtol','maxStepSeconds')}
    </details>
    <details data-fit><summary>Calibrate from earlier tracking</summary></details>
    <details><summary>Orbit uncertainty</summary>
      <p class="mission-help">Enter independent one-sigma errors per Cartesian axis at epoch. Preview first-order position and velocity spread from those initial errors alone.</p>
      ${inputs('sigmaPositionM','sigmaVelocityMps')}
      <div class="mission-actions">
        <select aria-label="Uncertainty horizon" data-horizon>
          <option value="1">+1 hour</option><option value="6">+6 hours</option><option value="24">+24 hours</option>
        </select>
        <button type="button" data-run>Estimate spread</button>
      </div>
      <output class="force-summary" aria-live="polite"></output>
    </details>
    <p class="mission-help">Designed Earth orbits only · perigee ≥150 km. Pinned tables limit the orbit to their date range.</p>`;
  const field = key => host.querySelector('[name="force-' + key + '"]');
  field('arcDays').value=initial.arcDays==null?'auto':[7,14,30].includes(initial.arcDays)?initial.arcDays:'custom';
  field('customDays').value=initial.arcDays??90;
  function arcLimit() {
    const value=field('arcDays').value;
    return value==='auto'?undefined:value==='custom'?field('customDays').valueAsNumber:Number(value);
  }
  for (const key of Object.keys(FORCE_DEFAULTS)) {
    if (typeof initial[key] === 'boolean') field(key).checked = initial[key];
    else field(key).value = initial[key];
  }
  const result = host.querySelector('output'), run = host.querySelector('[data-run]');
  let worker, displayedEpoch = epoch(), invalidate;
  const fit=host.querySelector('[data-fit]');
  fit.ontoggle=async()=>{
    if(!fit.open||invalidate)return;
    const {calibrationPanel}=await import('./force-calibration-panel.mjs');
    if(invalidate||!fit.isConnected)return;
    invalidate=calibrationPanel(fit,{build,apply:changes=>{
      for(const [key,value] of Object.entries(changes)){
        if(key==='ecom')ECOM_TERMS.forEach((name,i)=>field('ecom-'+name).value=value[i]);
        else field(key).value=value;
      }
      field('gravity').dispatchEvent(new Event('input',{bubbles:true}));
    }});
  };
  function cancel() {
    worker?.terminate();
    worker = null;
    run.disabled = false;
    result.textContent = '';
  }
  function describe(key) {
    const source = host.querySelector('[data-env="' + key + '"]');
    const span = source.querySelector('span');
    const rows = tables[key];
    source.querySelector('[data-clear]').hidden = !rows?.length;
    host.querySelector('[data-manual="' + key + '"]').hidden = !!rows?.length;
    if (!rows?.length) {
      span.textContent = key === 'weather' ? 'Constant flux and Ap · assumed' : 'Constant Earth orientation · assumed';
      return;
    }
    const flags = rows.filter(r => r[4] !== 'OBS').length;
    span.textContent = 'Pinned ' + iso(rows[0][0]) + ' → ' + iso(rows.at(-1)[0]) + ' · ' +
      (flags ? flags + ' forecast or estimated ' + (flags === 1 ? 'day' : 'days') : 'observed rows');
    const at = rows.find(row => row[0] === Math.floor(epoch() / DAY) * DAY);
    if (at) {
      const values = key === 'weather' ? 'Prior F10.7 ' + at[1] + ' · 81-day mean ' + at[2] + ' · Ap ' + at[3]
        : 'UT1 − UTC ' + at[1] + ' s · x ' + at[2] + '″ · y ' + at[3] + '″' +
          (at.length === 9 ? ' · dX/dY' : at.length===7?' · dψ/dε':' · basic EOP');
      span.append(document.createElement('br'), iso(at[0]) + ' · ' + at[4] + ' · ' + values);
    }
  }
  for (const key of ['weather','eop']) {
    const source = host.querySelector('[data-env="' + key + '"]');
    const fetchButton = source.querySelector('[data-fetch]'), file = source.querySelector('input');
    if(DISCONNECTED){
      fetchButton.textContent='Use offline pack';
      fetchButton.title='Use the dated snapshot installed on this network. Import CSV for other dates.';
    }
    const path = '/api/space-weather?type=' + (key === 'weather' ? 'space' : key);
    async function load(selected) {
      const span = source.querySelector('span');
      const time = epoch();
      for (const button of source.querySelectorAll('button')) button.disabled = true;
      span.textContent = selected ? 'Reading daily values…' : 'Fetching CelesTrak…';
      try {
        if (selected?.size > 8 * 1024 * 1024) throw new Error('Choose a CSV up to 8 MB.');
        const response = selected ? null : (await import('./site-mode.mjs')).staticSite
          ? await (await import('./static-catalog.mjs')).environmentTable(key==='weather'?'space':'eop')
          : await fetch(path, { signal: AbortSignal.timeout(18000) });
        if (response && !response.ok) throw new Error('CelesTrak unavailable. Import a saved CSV.');
        const days = arcLimit() ?? Math.ceil(Math.max(7, Math.abs((project?.start ?? time)-time)/DAY, Math.abs((project?.end ?? time)-time)/DAY));
        const rows = parseEnvironment(await (response ?? selected).text(), key, time, days);
        if (time !== epoch()) throw new Error('Epoch changed. Fetch again.');
        tables[key] = rows;
        if(key==='eop')field('iau').checked=true;
        describe(key);
        if(response?.headers.get('x-orbit-source')==='cached')span.textContent+=' · Cached snapshot';
        if(response?.headers.get('x-orbit-source')==='disconnected')span.textContent+=' · Offline pack';
        refresh();
      } catch (error) {
        describe(key);
        span.textContent += ' · ' + error.message;
      } finally {
        file.value = '';
        for (const button of source.querySelectorAll('button')) button.disabled = false;
      }
    }
    fetchButton.onclick = () => load(null);
    source.querySelector('[data-import]').onclick = () => file.click();
    file.onchange = () => { if (file.files[0]) void load(file.files[0]); };
    source.querySelector('[data-clear]').onclick = () => { tables[key] = undefined; describe(key); refresh(); };
    describe(key);
  }
  run.onclick = () => {
    cancel();
    try {
      const record = build(), hours = Number(host.querySelector('[data-horizon]').value);
      run.disabled = true;
      result.textContent = 'Propagating initial errors…';
      worker = budgetWorker(new URL('./force-editor.mjs', import.meta.url),'Orbit uncertainty');
      worker.onmessage = ({ data }) => {
        cancel();
        result.textContent = data.error || '3D RMS at +' + hours + ' h · ' + data.positionRmsM.toPrecision(4) +
          ' m · ' + data.velocityRmsMps.toPrecision(4) + ' m/s';
      };
      worker.onerror = () => { cancel(); result.textContent = 'Unable to start the uncertainty calculation.'; };
      worker.postMessage({ record, hours });
    } catch (error) {
      cancel();
      result.textContent = error.message;
    }
  };
  return {
    update(active) {
      host.hidden = !active;
      host.querySelector('[data-custom-days]').hidden=field('arcDays').value!=='custom';
      host.querySelector('[data-extended]').hidden=field('arcDays').value==='7';
      if (active && displayedEpoch !== epoch()) {
        displayedEpoch = epoch();
        describe('weather');
        describe('eop');
      }
      host.querySelector('[data-part="drag"]').hidden = !field('drag').checked;
      host.querySelector('[data-part="srp"]').hidden = !field('srp').checked;
      invalidate?.();
      cancel();
    },
    read() {
      const days=arcLimit();
      const options = days==null?{}:{arcDays:days};
      options.ecom = ECOM_TERMS.map((key,i)=>{
        const input=field('ecom-'+key);
        return input.disabled ? (initial.ecom?.[i]??0) : input.valueAsNumber;
      });
      for (const [key, fallback] of Object.entries(FORCE_DEFAULTS)) {
        const input = field(key);
        options[key] = typeof fallback === 'boolean' ? input.checked :
          input.disabled ? initial[key] : key === 'gravity' ? Number(input.value) : input.valueAsNumber;
      }
      const day = Math.floor(epoch() / DAY) * DAY;
      for (const [key, rows] of Object.entries(tables)) {
        if (!rows?.length || (key === 'weather' && !options.drag)) continue;
        if (rows[0][0] > day || rows.at(-1)[0] < day) {
          throw new Error('Pinned ' + key + ' data must cover the epoch. Refresh or use constants.');
        }
        options[key] = rows;
      }
      return normalizeForces(options);
    },
  };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data: { record, hours } }) => {
    try {
      const orbit = attachTrajectory(record);
      const initial = idealState(orbit, orbit.epoch);
      self.postMessage(orbitUncertainty(initial, orbit.epoch, orbit.epoch + hours * 3600000, record[16].forces));
    } catch (error) { self.postMessage({ error: error.message }); }
    self.close();
  };
}
