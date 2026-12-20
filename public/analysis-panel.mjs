import { analyzeOrbit, EVENT_STEP_MS } from './orbit-analysis.mjs';
import {studyRun} from './run-manifest.mjs';
import {orbitStrip} from './timeline.mjs';
import { SCENARIO_PROVENANCE } from './scenarios.mjs';
import { trajectoryBounds, trajectoryProvider, earthFixedProvider } from './trajectory.mjs';

const get = id => document.getElementById(id);
const DAY = 86400000;
const utc = ms => new Date(ms).toISOString();
const clock = ms => utc(ms).slice(11, 19);
const calendar = new Intl.DateTimeFormat('en-GB', {day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'});
const date = ms => calendar.format(ms);
const stamp = ms => date(ms) + ' ' + clock(ms);
const lights = { sunlight: 'Sunlit', eclipse: 'Eclipse', penumbra: 'Partial' };

function eventClock(ms, start) {
  const days = Math.floor(ms / DAY) - Math.floor(start / DAY);
  return clock(ms) + (days ? ' +' + days + 'd' : '');
}

export function analysisSource(record, requestedStart, requestedEnd) {
  const spec = record[16];
  const kind = spec?.kind ?? (typeof record[3] === 'string' ? 'tle' : 'omm');
  const ephemeris = kind === 'ephemeris', ideal = kind === 'ideal';
  const model = ideal ? (record[4] === 0 ? 'Idealized circular orbit' : 'Idealized elliptical orbit')
    : ephemeris ? 'Sampled ephemeris' : (spec ? 'Project ' : 'Catalog ') + kind.toUpperCase();
  const provider = ideal ? trajectoryProvider(spec) : ephemeris ? 'Cubic Hermite interpolation' : SCENARIO_PROVENANCE.propagator;
  const title = model + ' · ' + (ideal ? provider.split(' · ')[0] : ephemeris ? 'Cubic Hermite' : 'SGP4');
  const bounds = trajectoryBounds(record);
  const available = bounds.analysisStart < requestedEnd && bounds.end > requestedStart && bounds.analysisStart < bounds.end;
  const clipped = requestedStart < bounds.analysisStart || requestedEnd > bounds.end;
  const notes = [];
  if (spec?.insertion != null) {
    notes.push('Insertion ' + stamp(spec.insertion) + ' UTC.');
    if (spec.illustrative) notes.push('Illustrative departure excluded.');
    else if (spec.samples && spec.samples[0][0] < spec.insertion) notes.push('Pre-insertion samples excluded.');
  } else if (Number.isFinite(bounds.analysisStart) && (clipped || ephemeris)) {
    notes.push('Orbit begins ' + stamp(bounds.analysisStart) + ' UTC.');
  }
  if (Number.isFinite(bounds.end)) notes.push('Data ends ' + stamp(bounds.end) + ' UTC.');
  if (!available) notes.push('Choose a window with orbital data.');
  else if (clipped) notes.push('Totals and gaps cover only the available interval.');
  return { kind, title, provider, available, clipped, bounds, note: notes.join(' ') };
}

function duration(ms) {
  const s = Math.round(ms / 1000);
  if (s === 0 && ms > 0) return '<1s';
  return s > 3599 ? Math.floor(s / 3600) + 'h ' + Math.floor(s / 60 % 60) + 'm'
    : s > 59 ? Math.floor(s / 60) + 'm ' + s % 60 + 's' : s + 's';
}

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function timeline(result) {
  const plot = get('analysis-plot');
  plot.replaceChildren();
  const span = result.end - result.start;
  for (const [name, rows] of [['Light', result.lighting], ['Access', result.access]]) {
    const row = element('div', undefined, 'time-row');
    const track = element('div', undefined, 'time-track');
    if(rows.length>1024)orbitStrip(track,rows,result);
    else for (const item of rows) {
      const bar = element('span', undefined, name === 'Access' ? 'pass' : item.light);
      bar.title = (name === 'Access' ? name : lights[item.light]) + ' · ' + stamp(item.start) + ' – ' + stamp(item.end) + ' UTC';
      bar.style.left = (item.start - result.start) * 100 / span + '%';
      bar.style.width = (item.end - item.start) * 100 / span + '%';
      track.append(bar);
    }
    row.append(name, track);
    plot.append(row);
  }
  const ticks = element('div', undefined, 'time-ticks');
  for (let i = 0; i <= 4; i++) {
    const elapsed = i * span / 4;
    const unit = span >= 7*DAY ? DAY : span >= 14400000 ? 3600000 : span >= 240000 ? 60000 : 1000;
    const label = unit === DAY ? 'd' : unit === 3600000 ? 'h' : unit === 60000 ? 'm' : 's';
    ticks.append(element('span', '+' + Number((elapsed / unit).toFixed(2)) + label));
  }
  plot.append(ticks);
}

function statistics(result, lighting) {
  let last = result.start, longestGap = 0, total = 0;
  for (const pass of result.access) {
    total += pass.end - pass.start;
    longestGap = Math.max(longestGap, pass.start - last);
    last = pass.end;
  }
  longestGap = Math.max(longestGap, result.end - last);
  const stats = element('dl', undefined, 'analysis-stats');
  const items = lighting ? [['Sunlit', result.sunlightMs], ['Eclipse', result.eclipseMs], ['Partial', result.penumbraMs]]
    : [['Passes', String(result.access.length)], ['In view', total], ['Longest gap', longestGap]];
  for (const [name, value] of items) {
    const item = element('div');
    item.append(element('dt', name), element('dd', typeof value === 'number' ? duration(value) : value));
    stats.append(item);
  }
  return stats;
}

function renderTable(result, lighting, preview, offset=0) {
  const host = get('analysis-table');
  host.replaceChildren(statistics(result, lighting));
  const items = lighting ? result.lighting : result.access;
  if (!items.length) {
    host.append(element('p', 'No passes above this elevation in the selected window.'));
    return;
  }
  const size=250;
  if(items.length>size){
    const change=delta=>()=>{
      renderTable(result,lighting,preview,offset+delta);
      host.scrollTop=0;
    };
    const previous=element('button','Earlier'),next=element('button','Later');
    previous.type=next.type='button';
    previous.disabled=!offset;next.disabled=offset+size>=items.length;
    previous.onclick=change(-size);next.onclick=change(size);
    host.append(previous,' '+(offset+1)+'–'+Math.min(items.length,offset+size)+' of '+items.length+' ',next);
  }
  const table = element('table');
  table.setAttribute('aria-label', lighting ? 'Spacecraft lighting in UTC' : 'Geometric passes in UTC');
  const head = table.createTHead().insertRow();
  const headers = lighting ? ['Start UTC', 'End UTC', 'Duration', 'State'] : ['Start UTC', 'End UTC', 'Max el.', 'At peak'];
  for (const title of headers) head.append(element('th', title));
  const body = table.createTBody();
  let day;
  for (const item of items.slice(offset,offset+size)) {
    const dateKey = date(item.start);
    if (day !== dateKey) {
      day = dateKey;
      const cell = body.insertRow().insertCell();
      cell.className = 'analysis-day';
      cell.colSpan = 4;
      cell.textContent = day;
    }
    const row = body.insertRow();
    const inspect = element('button', clock(item.start) + ' ↗', 'preview-event');
    inspect.type = 'button';
    inspect.title = lighting ? 'Preview this lighting interval at its midpoint' : 'Preview this pass at maximum elevation';
    inspect.setAttribute('aria-label', inspect.title + ' · ' + day + ' ' + clock(item.start) + ' UTC');
    inspect.addEventListener('click', () => preview(item.peakTime ?? Math.floor((item.start + item.end) / 2)));
    row.insertCell().append(inspect);
    row.insertCell().textContent = eventClock(item.end, item.start);
    row.insertCell().textContent = lighting ? duration(item.end-item.start) : item.peakElevation.toFixed(1) + '°';
    const state = row.insertCell();
    state.textContent = lights[item.light];
    state.className = item.light;
    if (!lighting) {
      const extra = body.insertRow().insertCell();
      extra.colSpan = 4;
      extra.className = 'peak-info';
      extra.textContent = 'Peak ' + eventClock(item.peakTime, item.start) + ' · ' + Math.round(item.rangeKm) + ' km · Sun ' + item.sunElevation.toFixed(1) + '°';
    }
  }
  host.append(table);
}

function csvValue(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

// Preserve the catalog column order used by earlier exports. Project IDs
// never stand in for a NORAD number, even for an imported two-line set.
function analysisRows(result, record, point, lighting) {
  const source = analysisSource(record, result.requestedStart, result.requestedEnd);
  const { bounds, provider, kind } = source;
  const spec = record[16];
  const labels = [spec ? 'project_satellite_id' : 'norad_id', spec ? 'trajectory_epoch_utc' : 'elements_epoch_utc',
    'window_start_utc','window_end_utc','start_utc','end_utc','duration_s'];
  const columns = lighting ? ['lighting'] : ['latitude_deg', 'longitude_deg','height_km','minimum_elevation_deg',
    'peak_utc','peak_elevation_deg','azimuth_at_peak_deg','range_at_peak_km','lighting_at_peak','solar_elevation_at_peak_deg'];
  const rows = [[...labels, ...columns, 'event_type', 'satellite_name', 'orbit_source', 'propagator', 'reference_frame',
    'time_scale', 'earth_fixed', 'analysis_method', 'sample_step_s', 'requested_start_utc', 'requested_end_utc',
    'available_orbit_start_utc', 'available_orbit_end_utc', 'insertion_utc', 'illustrative_departure_excluded']];
  const { frame, timeScale, analysis, sampleSeconds } = SCENARIO_PROVENANCE;
  const earthFixed=earthFixedProvider([record]);
  const timestamp = value => Number.isFinite(value) ? utc(value) : '';
  // Names come from imported files too. Keep a leading formula marker inert.
  const name = /^\s*[=+@-]/.test(record[1]) ? "'" + record[1] : record[1];
  const provenance = [name, kind, provider, frame, timeScale, earthFixed, analysis, sampleSeconds,
    utc(result.requestedStart), utc(result.requestedEnd), timestamp(bounds.analysisStart), timestamp(bounds.end),
    timestamp(spec?.insertion), !!spec?.illustrative];
  const items = lighting ? result.lighting : result.access;
  for (const item of lighting || items.length ? items : [null]) {
    const common = [record[0], utc(result.epoch), utc(result.start), utc(result.end),
      timestamp(item?.start), timestamp(item?.end), item ? (item.end - item.start) / 1000 : 0];
    const details = lighting ? [item.light] : [point.latitude, point.longitude, point.heightKm ?? 0, result.minElevation,
      timestamp(item?.peakTime), item?.peakElevation ?? '', item?.azimuth ?? '', item?.rangeKm ?? '', item?.light ?? '', item?.sunElevation ?? ''];
    rows.push([...common, ...details, lighting ? 'lighting' : item ? 'access' : 'no_access', ...provenance]);
  }
  return rows;
}
export function analysisCsv(result, record, point, lighting = false) {
  return analysisRows(result,record,point,lighting).map(row => row.map(csvValue).join(',')).join('\r\n');
}
export function intervalRun(result,record,point,lighting){
  const {requestedStart:start,requestedEnd:end,epoch,minElevation}=result;
  const model=analysisSource(record,start,end);
  const run=studyRun({name:record[1],epoch,start,end},'intervals',lighting?'@lighting':'@access',
    {record,start,end,...(!lighting&&{point,minElevation})},['sat:'+record[0]],
    {eventStepSeconds:EVENT_STEP_MS/1000,boundaryMs:1,actualStart:result.start,actualEnd:result.end,
      frame:SCENARIO_PROVENANCE.frame,propagator:model.provider,earthFixed:earthFixedProvider([record])});
  return {...run,state:'frozen'};
}

function download(result, record, point, lighting,run) {
  const file = new Blob([analysisCsv(result, record, point, lighting)], {type:'text/csv;charset=utf-8'});
  const link = element('a');
  link.href = URL.createObjectURL(file);
  link.download = 'orbital-' + (record[16] ? 'project-' : '') + record[0] + '-' + (lighting ? 'lighting' : 'access') + '-' + utc(result.start).slice(0,10) + '-' + run.revision + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function createAnalysisPanel({ timeNow, observer, record, choose, find, changeTarget, preview, showCoverage,
  window: scenarioWindow = () => null, onReport }) {
  const panel = get('analysis-panel');
  const toggle = get('analysis-toggle');
  const status = get('analysis-status');
  const mask = get('analysis-mask');
  const liveMask = get('live-mask');
  const period = get('analysis-period');
  const refresh = get('analysis-refresh');
  const results = get('analysis-results');
  let job, report, target, reportRecord;
  let lighting = false;

  function switchTab(value) {
    lighting = value;
    get('light-tab').setAttribute('aria-pressed', String(value));
    get('access-tab').setAttribute('aria-pressed', String(!value));
    if (report) renderTable(report, lighting, preview);
  }

  async function update() {
    job?.abort();
    report = null;
    get('coverage-size').textContent = '—';
    if (panel.hidden) return;
    // Project analyses inherit the scenario interval and its shared timeline mask.
    const window = scenarioWindow();
    mask.parentElement.hidden = !window;
    liveMask.parentElement.hidden = period.parentElement.hidden = !!window;
    liveMask.value = mask.value;
    liveMask.setCustomValidity('');
    const selected = structuredClone(record());
    target = structuredClone(observer());
    get('analysis-location').querySelector('strong').textContent = target.label;
    get('analysis-record').querySelector('strong').textContent = selected?.[1] || 'Find a satellite';
    get('analysis-empty').hidden = !!selected;
    refresh.disabled = mask.disabled = liveMask.disabled = period.disabled = !selected;
    results.inert = false;
    results.hidden = true;
    status.textContent = '';
    if (!selected) return;
    const start = Math.round(window?.start ?? timeNow());
    const hours = Number(period.value);
    const end = window?.end ?? start + hours * 3600000;
    const source = analysisSource(selected, start, end);
    if (!source.available) {
      status.textContent = source.title + ' · ' + source.note;
      return;
    }
    const { signal } = job = new AbortController();
    status.textContent = window ? 'Calculating scenario intervals…' : 'Calculating the next ' + hours + ' h…';
    try {
      const data = await analyzeOrbit(selected, target, start, { end, minElevation: Number(mask.value), signal });
      if (signal.aborted) return;
      report = data;
      reportRecord = selected;
      const times = window || source.clipped
        ? stamp(data.start) + ' – ' + stamp(data.end) + ' UTC'
        : hours + ' h from ' + stamp(data.start) + ' UTC';
      status.replaceChildren(source.title, element('br'), times);
      if (source.clipped) status.append(element('br'), source.note);
      timeline(data);
      switchTab(lighting);
      const reference = source.kind === 'ephemeris' ? 'First sample' : 'Epoch';
      get('analysis-note').textContent = [
        'Select a start time to preview a peak or lighting midpoint. Day offsets are relative to the interval start.',
        source.provider + ' · TEME · ' + reference + ' ' + stamp(data.epoch) + ' UTC.',
        source.clipped ? '' : source.note,
        'The footprint follows the scene clock on a sphere. Access uses geometric elevation without terrain or refraction. Sun elevation is local. Lighting is at the spacecraft.',
      ].filter(Boolean).join(' ');
      results.hidden = false;
      onReport?.(data, selected, target);
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    }
  }

  function show(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) panel.querySelector('.analysis-body').scrollTop = 0;
    update();
  }
  function setElevation(value) {
    if (!Number.isFinite(value) || value < 0 || value >= 90 || Number(mask.value) === value) return;
    if (![...mask.options].some(option => Number(option.value) === value)) mask.add(new Option(value + '°', String(value)));
    mask.value = String(value);
    mask.dispatchEvent(new Event('change', { bubbles: true }));
  }
  toggle.addEventListener('click', () => show(panel.hidden));
  get('globe-analyze').addEventListener('click', () => show(true));
  get('analysis-close').addEventListener('click', () => { show(false); toggle.focus(); });
  refresh.addEventListener('click', update);
  get('view-coverage').addEventListener('click', () => showCoverage(Number(mask.value)));
  get('analysis-location').addEventListener('click', changeTarget);
  get('analysis-record').addEventListener('click', find);
  get('analysis-iss').addEventListener('click', () => choose('25544'));
  get('access-tab').addEventListener('click', () => switchTab(false));
  get('light-tab').addEventListener('click', () => switchTab(true));
  const plain=get('analysis-save'),exporter=element('button');
  plain.title='Plain CSV. Use Export… for the saved inputs and event settings.';
  exporter.type='button';exporter.id='analysis-export';exporter.textContent='Export…';
  plain.before(exporter);
  exporter.onclick=async()=>{
    if(!report)return;
    const run=intervalRun(report,reportRecord,target,lighting);
    const rows=analysisRows(report,reportRecord,target,lighting);
    const name=lighting?'Lighting':'Access';
    const {openExport}=await import('./studio-export.mjs');
    openExport({title:run.scenario+' · '+name,filename:name+'-'+run.revision,rows,metadata:{run}});
  };
  plain.addEventListener('click', () => {
    if(report)download(report,reportRecord,target,lighting,intervalRun(report,reportRecord,target,lighting));
  });
  mask.addEventListener('change', update);
  period.addEventListener('change', update);
  function validateElevation() {
    const value = liveMask.valueAsNumber;
    const valid = value >= 0 && value < 90;
    liveMask.setCustomValidity(valid ? '' : 'Enter an elevation from 0° to less than 90°.');
    refresh.disabled = period.disabled = results.inert = !valid;
  }
  function commitElevation() {
    validateElevation();
    if (liveMask.reportValidity()) setElevation(liveMask.valueAsNumber);
  }
  liveMask.addEventListener('input', validateElevation);
  liveMask.addEventListener('change', commitElevation);
  liveMask.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); commitElevation(); }
  });
  document.addEventListener('observerchange', update);
  return { show, update, setElevation, get report() { return report; },
    get elevation() { return Number(mask.value); }, get visible() { return !panel.hidden; } };
}
