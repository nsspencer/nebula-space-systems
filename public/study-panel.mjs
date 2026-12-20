import { runCoverage,coverageDiagnostics,confirmCoverageRun,coverageProgress } from './coverage.mjs';
import { createRegionMap } from './region-map.mjs';
import { createReport, exportReportBlob, importReport, compareReports, saveReport, getReport, listReports, checkReproduction } from './reports.mjs';
import { createScenario } from './scenarios.mjs';
import { coverageInputs, coverageWorkspace } from './definitions.mjs';
import { tradeCases, tradeSummary, tradeProject } from './trades.mjs';
import { reportFigures, tradePanel, downloadFigures } from './trade-panel.mjs';
import { formatValue } from './figures.mjs';
import {coverageBasis,basisText} from './coverage-stages.mjs';
import * as satellite from '/assets/satellite.mjs';

const utc = t => new Date(t).toISOString().slice(0,19).replace('T',' ');
const stamp = t => t == null ? '—' : utc(t).slice(5);
const pct = n => n == null ? '—' : n.toFixed(2) + '%';
const sign = n => n > 0 ? '+' : n < 0 ? '−' : '';
const delta = n => n == null ? 'No match' : sign(n) + Math.abs(n).toFixed(3) + ' pp';
function duration(ms, signed = false) {
  if (ms == null) return '—';
  const s = Math.round(Math.abs(ms)/1000);
  const h = Math.floor(s/3600), m = Math.floor(s/60) % 60;
  return (signed ? sign(ms) : '') + (h ? h + 'h ' : '') + (h || m ? m + 'm ' : '') + s%60 + 's';
}
const get = name => document.getElementById('report-' + name);
const el = (tag, label, className) => {
  const element = document.createElement(tag);
  if (label != null) element.textContent = label;
  if (className) element.className = className;
  return element;
};
function pair(label, value) {
  const row = el('div', null, 'study-pair');
  row.append(el('span',label),el('strong',value));
  return row;
}
function fold(title, parent, open = false) {
  const d = el('details');
  d.open = open;
  d.append(el('summary', title));
  parent.append(d);
  return d;
}
function intervals(host, rows, choose) {
  if (!rows.length) { host.append(el('p','No intervals in this window.')); return; }
  const list = el('div',null,'study-intervals');
  host.append(list);
  let index = 0;
  function append() {
    if (list.lastElementChild?.matches('.more')) list.lastElementChild.remove();
    const end = Math.min(index+40,rows.length);
    for (; index < end; index++) {
      const row = rows[index];
      const button = el('button',null,'inspect-interval');
      button.append(pair(stamp(row.start) + ' → ' + stamp(row.end), row.light || duration(row.end-row.start)));
      button.title = 'Select this interval for a midpoint preview on Earth';
      button.onclick = () => choose(Math.floor((row.start+row.end)/2));
      list.append(button);
    }
    if (index < rows.length) {
      const more = el('button','More intervals ↓','more');
      more.onclick = append;
      list.append(more);
    }
  }
  append();
}

function inspectPoint(host, point, report, time, choose) {
  if (!point) { host.append(el('p','Missing from this run.')); return; }
  const { satellites } = report.result;
  if(point.stationLimits){
    const {mask,maxRangeKm}=point.stationLimits;
    host.append(pair('Effective elevation floor', Math.max(mask,report.inputs.mask)+'°'),
      pair('Station slant range',maxRangeKm?maxRangeKm+' km':'Unlimited'));
    const h=point.stationLimits.horizon;
    if(h)host.append(pair('Local horizon',(h.site?'ETOPO 2022 · '+h.builtUTC:'Manual')+' · lift '+h.liftDeg+'°'));
  }
  host.append(pair('Contact',duration(point.contactMs) + ' · ' + pct(point.coveragePct)),
    pair('First access · UTC', stamp(point.firstAccess)), pair('Longest gap',duration(point.longestGapMs)),
    pair('Mean revisit gap',duration(point.meanRevisitMs)),pair('Peak simultaneous',point.maxSimultaneous));
  const visit = fold('Access windows · UTC (' + point.intervals.length + ')',host,true);
  intervals(visit, point.intervals, t => {
    const source = point.contributors.find(row=>row.intervals.some(i=>i.start<=t && i.end>t));
    if (source) choose(report,t,source.id,point);
  });
  if (point.revisitsMs.length) {
    const list = fold('Revisit gaps (' + point.revisitsMs.length + ')', host);
    list.append(el('p',point.revisitsMs.map(ms=>duration(ms)).join('  ·  ')));
  }
  const stages = fold('Time after constraints',host,true);
  let prev = report.end-report.start;
  for (const [key,label] of [['geometric','Elevation'],['attitude','Pointing'],['daylight','Target light'],['lighting','Orbit light']]) {
    const now = point.stages[key];
    stages.append(pair(label,duration(now) + (prev-now >= 500 ? '  ·  −' + duration(prev-now) : '  ·  —')));
    prev = now;
  }
  if(point.assetContacts){
    const status=coverageDiagnostics(point,report.result.settings,time,satellites);
    const label=status.met?'Met':status.missing.length?'Missing '+status.missing.join(', '):'Insufficient contributors';
    const assets=fold('At cursor · '+status.count+' of '+status.requiredCount+' required · '+label,host,true);
    for(const r of status.rows){
      const list=fold(r.name+' · '+r.status,assets,r.active);
      intervals(list,point.assetContacts.find(a=>a.assetId===r.id)?.intervals??[],t=>choose(report,t,r.recordId,point));
    }
    if(report.inputs.assets)return;
  }
  const group = fold('Contributors (' + point.contributors.length + ')',host,true);
  if(report.inputs.requiredCount>1)group.append(el('p','Individual windows include periods below the required count. The access list above applies the count.'));
  for (const source of point.contributors) {
    const active = source.intervals.some(i=>i.start<=time && time<i.end);
    const name = satellites.find(s=>s.id===source.id)?.name ?? source.id;
    const list = fold((active ? '● ' : '') + name + ' · ' + source.intervals.length,group,active);
    intervals(list,source.intervals,t=>choose(report,t,source.id,point));
  }
}

function definition(input) {
  const { grid, stepSeconds, attitude, halfCone, mask, daylight, lighting } = input;
  const combined=input.assets?input.sensor.members.map(m=>m.name).join(', ')+' · by '+input.countBy+
    (input.sensor.requirements.length?' · required '+input.sensor.requirements.map(r=>r.name).join(', '):''):null;
  return [input.records.length + ' spacecraft', mask + '° min'+(input.inheritStationConstraints?' + station limits':''), combined??input.sensor?.name??(attitude === 'track' ? 'tracking' : attitude + ' ' + halfCone + '° half-cone'),
    'ground ' + daylight,'orbit ' + lighting, '≥ '+(input.requiredCount??1)+' simultaneous',grid ? grid.spacing + '° · ' + (grid.mode==='refined'?'refined events':stepSeconds + ' s') : 'refined events'].join('  /  ');
}

// A step plot preserves event edges. Use the previous interval at each cursor
// position. The source interval list remains precise even at subpixel widths.
function plotSeries(canvas, runs, cursor) {
  const box = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(box.width)), height = Math.max(1,Math.round(box.height));
  const scale = Math.min(2,devicePixelRatio);
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  let max = 0;
  for (const run of runs) for (const row of run.result.series) max=Math.max(max,row.coveragePct);
  const top = Math.max(0.01, Math.ceil(max * 100)/100);
  const x = t => (t-runs[0].start)/(runs[0].end-runs[0].start)*width;
  const y = f => (height-9)*(1-f/top)+4;
  for (const f of [0,.5,1]) {
    ctx.fillStyle = '#7ec4ef2e'; ctx.fillRect(0,y(f*top),width,1);
  }
  runs.forEach(({result},i) => {
    const color = i ? '#ffca7d' : '#6fe1ef';
    const line = new Path2D();
    let h = y(0);
    line.moveTo(0,h);
    for (const row of result.series) {
      const t = x(row.time);
      line.lineTo(t,h);
      h = y(row.coveragePct);
      line.lineTo(t,h);
    }
    ctx.strokeStyle=color; ctx.lineWidth=1.3; ctx.stroke(line);
    line.lineTo(width,y(0)); line.closePath(); ctx.fillStyle=color+'20'; ctx.fill(line);
  });
  ctx.fillStyle='#fff4d9'; ctx.fillRect(x(cursor),0,1,height);
  get('scale').textContent='0 – ' + pct(top);
}

const regularMetrics = {coveragePct:'Coverage',longestGapMs:'Longest gap',meanRevisitMs:'Mean revisit gap',contactMs:'Contact time',maxSimultaneous:'Peak simultaneous'};
const differences = {deltaPct:'Coverage difference',deltaMs:'Contact difference',deltaGapMs:'Longest gap difference'};

function showResults(current, baseline, choose) {
  const result = current.result;
  const comparison = baseline ? compareReports(baseline,current) : null;
  const sameTime = baseline && baseline.start === current.start && baseline.end === current.end;
  const runs = sameTime ? [baseline,current] : [current];
  const views=reportFigures(get('figures'),current,baseline,comparison);
  const metrics = comparison ? differences : regularMetrics;
  const data = comparison || result;
  let selected, time = current.start;
  const head = get('numbers'), about = get('details');
  head.replaceChildren(pair(comparison ? 'Coverage · B' : 'Mean coverage',pct(result.meanCoveragePct)));
  if (comparison) head.append(pair('Coverage · A',pct(baseline.result.meanCoveragePct)),pair('B − A',delta(comparison.deltaPct)));
  else head.append(pair('Spacecraft',result.satellites.length),pair('Named targets',result.targets.length));
  head.append(result.cells.length ? pair('Cells · ' + current.inputs.grid.spacing + '°',result.cells.length.toLocaleString()) :
    pair('Window',duration(current.end-current.start)));
  get('setup').textContent = (baseline ? 'B   ' : '') + definition(current.inputs) + (baseline ? '\nA   ' + definition(baseline.inputs) : '');
  // Reuse the evaluated figures for pinned reports. Older files without a
  // metric definition still have a run window and a population denominator.
  const basis=get('figures').querySelector('.figure-caption')?.title??
    ((baseline?'A · '+basisText(coverageBasis(baseline.result))+'\nB · ':'')+basisText(coverageBasis(result)));
  get('calculation').textContent=basis;
  get('map').setAttribute('aria-description',basis);
  get('series').setAttribute('aria-description','Instantaneous qualified opportunity share. '+basis);
  const warnings = [...result.warnings];
  if (baseline) warnings.push(...baseline.result.warnings.map(note=>'A · ' + note));
  if (comparison?.reason) warnings.push(comparison.reason);
  else if (comparison?.deltaPct === null) warnings.push('Regions or targets differ. Only matching locations have differences.');
  if (result.satellites.some(r=>r.missingMs)) warnings.push('Coverage is a lower bound for the full window. Gaps may include missing data.');
  get('warnings').textContent = warnings.join(' ');
  const metric = get('metric');
  metric.replaceChildren(...Object.entries(metrics).map(([key,label])=>new Option(label,key)));
  for(const [key,view] of views) {
    metric.add(new Option(view.title,key));
    view.button.onclick=()=>{metric.value=key;draw();};
    if(!comparison && view.figure.threshold!=null)metric.add(new Option('Meets · '+view.title,'meets-'+key));
  }
  if(!comparison && views.size)metric.value=views.keys().next().value;
  const map = createRegionMap(get('map'),inspect);
  const sites = get('sites');
  function draw() {
    const selectedKey=metric.value.replace(/^meets-/,'');
    const view=views.get(selectedKey);
    const figure=metric.value.startsWith('meets-')?{...view,requirement:true}:view;
    for(const [key,view] of views)view.button.setAttribute('aria-pressed',String(key===selectedKey));
    map.draw({cells:data.cells,targets:data.targets,polygon:current.inputs.grid?.polygon,metric:metric.value,figure});
    if(selected)inspect(selected);
    listLocations();
  }
  metric.onchange = draw;
  function inspect(entry) {
    if (!entry) return;
    map.select(entry);
    selected = entry;
    const host = get('point');
    host.replaceChildren(el('h3',entry.label),el('p',entry.latitude.toFixed(3) + '°, ' + entry.longitude.toFixed(3) + '° · ' +
      (entry.areaKm2 ? Math.round(entry.areaKm2).toLocaleString()+' km²' : Math.round(entry.heightKm*1000)+' m')));
    for (const view of views.values()) {
      const value=view.values.get(entry),f=view.figure;
      const status=comparison||f.threshold==null||value==null?'':(f.relation==='lte'?value<=f.threshold:value>=f.threshold)?' · Met':' · Missed';
      host.append(pair(view.title,formatValue(value,view.unit)+status));
    }
    if (comparison) {
      host.append(pair('B − A',delta(entry.deltaPct)), pair('Contact change',duration(entry.deltaMs,true)),pair('Gap change',duration(entry.deltaGapMs,true)));
      inspectPoint(fold('A · ' + baseline.name,host),entry.a,baseline,time,choose);
      inspectPoint(fold('B · ' + current.name,host,true),entry.b,current,time,choose);
    } else inspectPoint(host,entry,current,time,choose);
    host.scrollTop=0;
  }
  function menu(entry) {
    const b = el('button');
    const figure=views.get(metric.value.replace(/^meets-/,'')),value=entry[metric.value];
    const caption=figure?formatValue(figure.values.get(entry),figure.unit):
      metric.value.endsWith('Ms') ? duration(value,comparison) :
      metric.value==='maxSimultaneous'?String(value):comparison?delta(value):pct(value);
    b.append(pair(entry.label,caption));
    b.onclick = () => inspect(entry);
    return b;
  }
  function listLocations() {
    sites.replaceChildren();
    if (data.targets.length) {
      const points = fold('Targets · ' + data.targets.length,sites,true);
      for (const entry of data.targets) points.append(menu(entry));
    }
    const view=views.get(metric.value.replace(/^meets-/,''));
    const value=site=>view?view.values.get(site):site[metric.value];
    const high=view?(view.figure.threshold!=null?view.figure.relation==='lte':
      ['longestGapS','firstAccessS','meanRevisitS','p95RevisitS'].includes(view.figure.metric)):
      ['deltaGapMs','longestGapMs','meanRevisitMs'].includes(metric.value);
    // Keep only the ten displayed rows. Preserve grid order on equal scores.
    const ranked=[];
    for(const site of data.cells){
      const score=value(site);
      if(!Number.isFinite(score))continue;
      const order=high?-score:score;
      if(ranked.length===10 && ranked[9].order<=order)continue;
      let index=ranked.length;
      while(index>0 && ranked[index-1].order>order)index--;
      ranked.splice(index,0,{site,order});
      if(ranked.length>10)ranked.pop();
    }
    if (ranked.length) {
      const title=metric.selectedOptions[0].textContent;
      const worst = fold((high?'Highest':'Lowest') + ' cells · '+title,sites,true);
      for (const {site} of ranked) worst.append(menu(site));
    }
    if(!selected)inspect(data.targets[0] || ranked[0]?.site || data.cells[0]);
  }
  draw();
  const plot = get('series');
  const slider = get('cursor');
  slider.min=current.start; slider.max=current.end-1; slider.value=current.start;
  const paint = () => plotSeries(plot,runs,time);
  const observer = new ResizeObserver(paint);
  observer.observe(plot);
  const rows = data.cells.length ? data.cells : data.targets;
  const active = (row,t) => row?.coveredAt?.(t)??row?.intervals.some(i=>i.start<=t && i.end>t);
  function pickInstant() {
    time = Number(slider.value);
    const at = runs.map(({result}) => {
      const series = result.series;
      let lo=0,hi=series.length;
      while (hi-lo>1) {
        const mid=(lo+hi)>>1;
        if (series[mid].time<=time) lo=mid; else hi=mid;
      }
      return pct(series[lo].coveragePct);
    });
    get('time').textContent = stamp(time) + ' UTC  ·  ' + (runs.length===2 ? 'A ' + at[0] + '  /  B ' + at[1] : at[0]);
    paint();
  }
  function contributors() {
    const subset = rows.filter(row=>comparison ? active(row.b,time) || (sameTime && active(row.a,time)) : active(row,time));
    const host = get('active');
    host.replaceChildren();
    const d = fold('Active ' + (data.cells.length ? 'cells' : 'targets') + ' at cursor · ' + subset.length, host,true);
    let i=0;
    const more = el('button','Show more ↓');
    more.onclick = () => {
      more.remove();
      const end = Math.min(subset.length,i+20);
      for (;i<end;i++) d.append(menu(subset[i]));
      if (i<subset.length) d.append(more);
    };
    more.onclick();
    if (subset.length) inspect(subset.includes(selected) ? selected : subset[0]);
    else inspect(selected);
  }
  slider.oninput = pickInstant;
  slider.onchange = contributors;
  plot.onclick = event => {
    const f = event.offsetX / plot.clientWidth;
    slider.value = current.start + (current.end-current.start)*f;
    pickInstant(); contributors();
  };
  pickInstant();
  get('active').replaceChildren();
  get('basis').textContent = (result.cells.length ? 'Area covered' : 'Targets covered') + ' · Qualified opportunity' + (runs.length===2 ? '  ·  A cyan  /  B gold' : '');
  const fleet = get('fleet');
  fleet.replaceChildren();
  function lighting(node, sat, run) {
    if (!sat) return node.append(el('p','Missing spacecraft.'));
    node.append(pair('Sunlight',duration(sat.sunlightMs)), pair('Penumbra',duration(sat.penumbraMs)),
      pair('Eclipse',duration(sat.eclipseMs)), pair('Longest eclipse',duration(sat.longestEclipseMs)),
      pair('Missing',duration(sat.missingMs)));
    intervals(node,sat.lighting,t=>choose(run,t,sat.id));
  }
  for (const sat of data.satellites) {
    const group = fold(sat.name + '   ·   ' + (sat.missing ? 'No match' : comparison ?
      duration(sat.deltaEclipseMs,true)+' eclipse  /  '+duration(sat.deltaLongestEclipseMs,true)+' longest' :
      sat.start == null ? 'No orbital data' : duration(sat.eclipseMs)+' eclipse'), fleet);
    if (comparison) {
      lighting(fold('A · UTC',group),sat.a,baseline);
      lighting(fold('B · UTC',group),sat.b,current);
    } else lighting(group,sat,current);
  }
  about.replaceChildren();
  for (const run of baseline ? [baseline,current] : [current]) {
    const { sensitivity:s, provenance:p, cells }=run.result;
    const prefix=baseline ? (run===current?'B · ':'A · '):'';
    if (cells.length) {
      const text = Math.round(run.result.areaKm2).toLocaleString() + ' km² sampled. ' + (s ?
        (run.inputs.grid.mode==='refined'?'Sampled minus refined at ':'Mean change at ') + s.stepSeconds + ' s is ' + delta(s.deltaPct) +
        (s.spacing ? '. At ' + s.spacing + '° it is ' + delta(s.spatialDeltaPct) : '') + '.' : run.inputs.grid.mode==='refined'?'Cell centers use refined event timing.':'Short contacts can fall between grid samples.');
      about.append(el('p',prefix+text));
    }
    const sources = fold(prefix+'Inputs and calculation methods',about);
    sources.append(el('p',utc(run.start)+' → '+utc(run.end)+' UTC · '+definition(run.inputs)));
    for (const row of run.inputs.records) {
      const kind = row[16]?.kind;
      const text = kind === 'ideal' ? 'Simulated · '+row[16].provider : kind==='ephemeris' ? 'Supplied states · Hermite interpolation' :
        'Estimated · ' + (kind ?? 'catalog') + ' · ' + p.propagator;
      sources.append(pair(row[1],text + ' · epoch ' + utc(row[2])));
    }
    sources.append(el('p',[p.coverage,p.analysis,p.frame,p.earthFixed,p.grid,p.sampling,p.constraints].join('  /  ')),
      el('p','All times UTC. Pointing is independent of model animation. Terrain, terrain blockage, clouds and refraction are excluded. Revisit gaps exclude the window edges. Longest gaps include both edges. pp means percentage points.'));
  }
  return () => { map.destroy(); observer.disconnect(); slider.oninput=slider.onchange=metric.onchange=plot.onclick=null; };
}

// Keep only the current report and optional baseline in memory while this
// dialog is open. The directory can be listed without loading any map data.
export function openStudies({ project, downloadJSON, loadInputs, preview, resume, trade, activateCase }) {
  const modal = el('dialog');
  modal.id = 'study';
  modal.setAttribute('aria-labelledby','report-title');
  modal.innerHTML = `
    <header>
      <div><small>MISSION ANALYSIS   /   COVERAGE</small><h2 id="report-title">Coverage reports</h2></div>
      <button id="report-close" aria-label="Close report">×</button>
    </header>
    <div class="report-body">
      <div id="report-actions">
        <select id="report-open" aria-label="Open a pinned report"></select>
        <button id="report-import">Import report</button>
        <input type="file" id="report-file" accept="application/json,.json" hidden>
        <button id="report-pin" hidden>Pin run</button>
        <button id="report-rerun" hidden>Reproduce</button>
        <button id="report-edit" hidden>Copy to scenario</button>
        <select id="report-compare" aria-label="Compare with baseline A" hidden></select>
      </div>
      <p id="report-status" role="status"></p>
      <div id="report-busy" hidden><progress max="1"></progress><button id="report-cancel">Cancel</button></div>
      <div id="report-trades" hidden></div>
      <div id="report-result" hidden>
        <div id="report-setup"></div>
        <details><summary>Coverage basis and thresholds</summary><p id="report-calculation" style="white-space:pre-line"></p></details>
        <div id="report-figures"></div>
        <p id="report-warnings"></p>
        <div id="report-numbers"></div>
        <div class="report-grid">
          <div class="report-geography">
            <div class="study-pair"><strong id="report-window"></strong><select id="report-metric" aria-label="Map metric"></select></div>
            <canvas id="report-map"></canvas>
            <div class="study-pair"><strong id="report-basis"></strong><span id="report-scale"></span></div>
            <canvas id="report-series" aria-label="Instantaneous coverage versus time"></canvas>
            <input id="report-cursor" type="range" step="1" aria-label="Inspect coverage at time">
            <output id="report-time" for="report-cursor"></output>
            <div id="report-active"></div>
          </div>
          <section id="report-point" aria-label="Selected location"></section>
        </div>
        <div class="report-directory">
          <section><h4>Locations</h4><div id="report-sites"></div></section>
          <section><h4>Spacecraft lighting · UTC</h4><div id="report-fleet"></div></section>
        </div>
        <div id="report-details"></div>
        <div class="study-export">
          <label><input type="checkbox" id="report-consent"> Include private coordinates, orbit inputs and results</label>
          <button id="report-table" disabled>Export figures…</button>
          <button id="report-trade" hidden disabled>Export trade…</button>
          <button id="report-csv" disabled>Figures CSV ↓</button>
          <button id="report-export" disabled>Export report JSON ↓</button>
        </div>
      </div>
    </div>
    <div id="report-event" hidden><span></span><button id="report-preview">Preview on Earth ↗</button>
      <button id="report-dismiss" aria-label="Dismiss event">×</button></div>`;
  document.body.append(modal);
  let current, baseline, cleanup, task, storageError, eventScenario, tradeExport, sequence = 0;
  const say = text => { get('status').textContent = text; };
  const guard = action => async event => {
    try { await action(event); }
    catch (error) {
      if (modal.open) say(error.name === 'AbortError' ? 'Calculation canceled.' : error.message);
    }
  };
  const on = (key, action, type='click') => get(key).addEventListener(type,guard(action));
  async function directory() {
    const request = ++sequence;
    let rows = [];
    try { rows=await listReports(); }
    catch (error) { storageError = error.message; }
    if (!modal.open || request !== sequence) return;
    const option = r => new Option(r.name + ' · ' + utc(r.createdAt).slice(5),r.id);
    get('open').replaceChildren(new Option('Pinned runs (' + rows.length + ')',''),...rows.map(option));
    get('open').disabled = !rows.length;
    const choices = rows.filter(r=>r.id !== current?.id);
    get('compare').replaceChildren(new Option('Compare against A…',''),...choices.map(option));
    get('compare').value=baseline?.id || '';
    get('compare').hidden=!current || !choices.length;
    const pinned = rows.some(r=>r.id===current?.id);
    get('pin').textContent=pinned?'Pinned ✓':'Pin run';
    get('pin').disabled=pinned;
    if (storageError) say('Browser storage unavailable. ' + storageError);
    else if (!current && !task) say(rows.length ? 'Choose a pinned run above or import a report.' :
      'No pinned runs yet. Run Coverage from a scenario or import a report to begin.');
  }
  function display(run, base = null) {
    cleanup?.();
    current=run;
    baseline=base;
    get('title').textContent = base ? 'B · ' + run.name + '  −  A · ' + base.name : run.name;
    get('window').textContent = utc(run.start) + ' → ' + stamp(run.end) + ' UTC';
    for (const key of ['result','pin','rerun','edit']) get(key).hidden=false;
    get('consent').checked=false;
    get('table').disabled=get('trade').disabled=get('csv').disabled=get('export').disabled=true;
    get('open').value='';
    say('');
    get('event').hidden=true;
    cleanup = showResults(run,base,choose);
    void directory();
  }
  function choose(report,time,selectedId,point) {
    const {records,targets:points,start,end,mask,sensor,...study}=report.inputs;
    const targets=points.map((point,i)=>({...point,id:report.definition?.targetIds[i]??'target-'+i}));
    let targetIndex=point ? report.result.targets.indexOf(point) : targets.length ? 0 : -1;
    if (point && targetIndex < 0) {
      targetIndex=targets.length;
      targets.push(point);
    }
    eventScenario=createScenario({name:report.name,records,targets,targetIndex,start,end,mask,time,selectedId,study,
      ...coverageWorkspace(targets,sensor,records,study.deliveryTerminals,study.regionTarget),...(study.extended&&{extended:true}),
      coverageDefinitions:report.definition?[report.definition]:undefined});
    const object=records.find(row=>row[0]===selectedId);
    get('event').querySelector('span').textContent = [object[1],point?.label,utc(time)+' UTC','Temporary scenario'].filter(Boolean).join(' · ');
    get('event').hidden=false;
  }
  on('dismiss',()=>{get('event').hidden=true;});
  on('preview',async()=>{
    get('preview').disabled=true;
    try {
      await preview(eventScenario,{current,baseline});
      modal.close();
    } finally { if (modal.open) get('preview').disabled=false; }
  });
  async function run(name,inputs,reference,source=reference?.definition,cases=null) {
    if (task) return;
    // Preflight very large plans by evenly spaced probes. Never enumerate a
    // Cartesian product simply to decide whether to show a cost warning.
    const preview=!cases?[inputs]:cases.length<=512?cases.map(c=>c.estimate):
      Array.from({length:64},(_,i)=>cases[Math.round(i*(cases.length-1)/63)].estimate);
    if(!await confirmCoverageRun(preview,cases?.length)){say('Coverage cancelled before starting.');return;}
    const job = task = new AbortController();
    const busy = get('busy'), bar = busy.querySelector('progress');
    get('actions').inert=true;
    get('result').inert=true;
    get('trades').inert=true;
    get('event').hidden=true;
    busy.hidden=false;
    bar.value=0;
    say('Computing access and lighting…');
    try {
      let result,panel;
      if(cases) {
        const activate=activateCase&&guard(async entry=>{
          get('trades').inert=true;
          try {
            await activateCase(tradeProject(project,entry));
            modal.close();
          } finally { if(modal.open)get('trades').inert=false; }
        });
        panel=tradePanel(get('trades'),source,cases,(entry,index)=>guard(async ()=>{
          if(await run(entry.name,entry.inputs,null,entry.definition))panel.select(index);
        })(),activate,{name,inputs});
      }
      const batch=cases||[{name,inputs,definition:source}];
      for(const [index,entry] of batch.entries()) {
        if(cases) say('Case '+(index+1)+' of '+batch.length+'  ·  '+entry.name);
        const describe=coverageProgress();
        result=await runCoverage(entry.inputs,{signal:job.signal,preview:false,onProgress:f=>{bar.value=(index+f)/batch.length;},
          onTile:event=>{
            say((cases?'Case '+(index+1)+' of '+batch.length+' · ':'')+
              (event.completed===event.total&&entry.inputs.sensitivity?'Testing resolution…':describe(event)));
          }});
        if (!modal.open || job.signal.aborted) return;
        if(panel)panel.add(tradeSummary(entry,result));
      }
      const selected=panel?.preferred??batch.length-1;
      const final=batch[selected];
      if(selected!==batch.length-1){
        say('Opening the highest-ranked feasible case…');
        result=await runCoverage(final.inputs,{signal:job.signal});
        if(!modal.open||job.signal.aborted)return;
      }
      const next=createReport(final.name,final.inputs,result,final.definition,{takeOwnership:true});
      if(panel){tradeExport=panel.exportTable;get('trade').hidden=false;}
      display(next);
      panel?.select(selected);
      if (reference) {
        // Compare unrounded events, including individual contributors and the
        // light intervals, before claiming a successful reproduction.
        const check = checkReproduction(reference.result,result);
        say(check.exact ? 'Reproduced from saved inputs. All intervals and metrics match.' :
          check.matches ? 'Reproduced. All event times match exactly. Derived values agree within floating-point tolerance.' :
          'Recomputed. Results differ at '+check.mismatch+'. Check the inputs, versions and numerical precision.');
      }
      return true;
    } finally {
      task=null;
      if (modal.open) { get('actions').inert=get('trades').inert=get('result').inert=false; busy.hidden=true; }
    }
  }
  on('close',()=>modal.close());
  on('cancel',()=>task?.abort());
  modal.addEventListener('close',()=>{
    sequence++;
    task?.abort(); cleanup?.(); modal.remove();
  },{once:true});
  on('open',async event=>{
    const id = event.target.value;
    if (id) {
      const report = await getReport(id);
      if (modal.open && id===get('open').value) display(report);
    }
  },'change');
  on('compare',async event=>{
    const id = event.target.value, active = current;
    const base=id ? await getReport(id) : null;
    if (modal.open && id===get('compare').value && active===current) display(active,base);
  },'change');
  on('pin',async()=>{
    const saved = current;
    get('pin').disabled=true;
    try {
      await saveReport(saved);
      if (modal.open && current===saved) say('Pinned in this browser. Change settings and run again to compare.');
    } finally { if (modal.open) await directory(); }
  });
  on('consent',()=>{get('table').disabled=get('trade').disabled=get('csv').disabled=get('export').disabled=!get('consent').checked;},'change');
  on('csv',()=>{if(get('consent').checked)return downloadFigures(current);});
  on('table',()=>{if(get('consent').checked)return downloadFigures(current,true);});
  on('trade',()=>{if(get('consent').checked)return tradeExport?.();});
  on('export',async()=>{
    const report=current;
    get('export').disabled=true;
    try {
      const file=await exportReportBlob(report,{includePrivate:get('consent').checked});
      if(modal.open&&current===report&&get('consent').checked)downloadJSON(file,report.name+'-coverage');
    } finally {
      if(current===report)get('export').disabled=!get('consent').checked;
    }
  });
  on('import',()=>get('file').click());
  on('file',async event=>{
    const file=event.target.files[0];
    event.target.value='';
    if (!file) return;
    let json;
    try { json=await file.text(); }
    catch { throw new Error('The browser could not read the report into memory. Check the file and available memory.'); }
    const report=importReport(json);
    if (modal.open) { display(report); say('Imported a copy. Choose Reproduce to verify against the saved inputs.'); }
  },'change');
  on('rerun',()=>run(current.name,current.inputs,current));
  on('edit',()=>{
    const {records,targets:points,start,end,mask,sensor,...study}=current.inputs;
    const targets=points.map((p,i)=>({...p,id:current.definition?.targetIds[i]??'target-'+i}));
    const project = createScenario({ name:current.name,records,targets,start,end,...coverageWorkspace(targets,sensor,records,study.deliveryTerminals,study.regionTarget),...(study.extended&&{extended:true}),
      selectedId:records[0][0],mask,study,coverageDefinitions:current.definition?[current.definition]:undefined });
    loadInputs(project);
    modal.close();
  });
  modal.showModal();
  void directory();
  if (resume) display(resume.current,resume.baseline);
  else if (project) {
    void guard(()=>{
      const source=project.coverageDefinitions.find(def=>def.id===project.activeCoverageId);
      const cases=trade?tradeCases(project,source,satellite,{lazy:true}):null;
      return run(project.name,coverageInputs(project,source),null,source,cases);
    })();
  }
}
