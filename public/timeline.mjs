import { analyzeOrbit } from './orbit-analysis.mjs';
// Sorted, non-overlapping, half-open UTC intervals. Navigation, hit testing
// and export use the original rows even when an overview is rasterized.
export function nextIntervalIndex(rows,t){
  let a=0,b=rows.length;
  while(a<b){
    const i=Math.floor((a+b)/2);
    if(rows[i].end<=t)a=i+1;else b=i;
  }
  return a;
}
export function intervalAt(rows,t){
  const item=rows[nextIntervalIndex(rows,t)];
  return item?.start<=t?item:null;
}
export function nextBoundary(rows,t,direction){
  // Integer instants let us include a pass ending at t for reverse jumps.
  const i=nextIntervalIndex(rows,direction<0?t-1:t),row=rows[i];
  if(direction<0)return row?.start<t?row.start:rows[i-1]?.end;
  return row?.start>t?row.start:row?.end;
}

// Avoid a DOM node per event in long scenarios. Use a small fixed-height
// strip, draw only visible contacts, and preserve single-pixel short passes.
export function intervalStrip(host,{start,end},tracks){
  const canvas=document.createElement('canvas');
  canvas.width=Math.min(8192,Math.max(1024,Math.ceil(window.innerWidth*window.devicePixelRatio)));
  canvas.height=18;
  canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  const ctx=canvas.getContext('2d');
  const x=t=>canvas.width*(t-start)/(end-start);
  for(const {rows,color,edge=0} of tracks){
    for(let i=nextIntervalIndex(rows,start);i<rows.length&&rows[i].start<end;i++){
      const row=rows[i],left=x(row.start);
      ctx.fillStyle=typeof color==='function'?color(row):color;
      ctx.fillRect(left,edge,Math.max(1,x(row.end)-left),18-2*edge);
    }
  }
  host.replaceChildren(canvas);
}
const palette={sunlight:'#ffd293',eclipse:'#8ca2ce',penumbra:'#d9b6ff'};
export const orbitStrip=(host,rows,range)=>intervalStrip(host,range,[{
  rows,color:r=>'peakTime' in r?'#67dcf9':palette[r.light],
}]);

const DAY = 86400000;
const get = id => document.getElementById('timeline-' + id);
const iso = ms => new Date(ms).toISOString().slice(0, 19);
const stamp = ms => iso(ms).replace('T', ' ') + ' UTC';
const lightNames = { sunlight: 'Sunlit', eclipse: 'Eclipse', penumbra: 'Partial' };
const clamp = (time, range) => Math.max(range.start, Math.min(range.end, time));

// Native datetime-local editors have no zone. Always interpret their digits
// directly as UTC, including on machines in a different daylight saving zone.
export function parseJump(value, range) {
  const time = Date.parse(value + 'Z');
  if (!Number.isFinite(time)) throw new Error('Enter a valid UTC date and time.');
  if (!range) return time;
  // A stored scenario boundary can include milliseconds hidden by the editor.
  if (time < Math.floor(range.start / 1000) * 1000 || time > range.end) {
    throw new Error('Use a UTC time inside this scenario.');
  }
  return clamp(time, range);
}

export function timelineWindow(scenario, previous, now) {
  if (scenario) return { start: scenario.start, end: scenario.end };
  if (previous && now >= previous.start && now <= previous.end) return previous;
  const start = Math.floor(now) - (previous && now < previous.start ? DAY / 4 : 0);
  return { start, end: start + DAY };
}

export function timelineTicks({ start, end }) {
  const span = end - start;
  return Array.from({ length: 5 }, (_, i) => {
    const time = Math.round(start + span * i / 4);
    const text = iso(time);
    if(span>=90*DAY)return {time,label:text.slice(0,10)};
    const clock = text.slice(11, span < 3600000 ? 19 : 16);
    const date = i === 0 || i === 4 || span > DAY ? text.slice(5, 10) + ' ' : '';
    return { time, label: date + clock };
  });
}

const layout = `
  <div class="tl-bar">
    <div class="tl-controls">
      <button type="button" id="timeline-back" title="Back one minute" aria-label="Back one minute"><svg viewBox="0 0 24 24"><path d="M5 5v14M19 5 9 12l10 7z"/></svg></button>
      <button type="button" id="timeline-play" aria-label="Play">
        <svg viewBox="0 0 24 24"><path d="M7 5v14l11-7z"/><path d="M8 5v14M16 5v14"/></svg>
      </button>
      <button type="button" id="timeline-next" title="Forward one minute" aria-label="Forward one minute"><svg viewBox="0 0 24 24"><path d="M19 5v14M5 5l10 7-10 7z"/></svg></button>
      <select id="timeline-rate" aria-label="Playback rate" title="Playback rate"><option value="1">1×</option><option value="24">24×</option><option value="360">360×</option></select>
    </div>
    <button type="button" id="timeline-jump" aria-expanded="false" aria-controls="timeline-form" title="Jump to a UTC date and time" aria-label="Jump to UTC"><time></time><svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg></button>
    <button type="button" id="timeline-live" title="Return to live time">Live</button>
    <div class="tl-context"><span id="timeline-object"></span><label id="timeline-mask-label">Min el. <select id="timeline-mask" aria-label="Minimum elevation"></select></label></div>
    <button type="button" id="timeline-close" aria-label="Close timeline" title="Close timeline">×</button>
  </div>
  <form id="timeline-form" hidden>
    <label>Jump to UTC<input type="datetime-local" id="timeline-utc" step="1" required></label>
    <button type="submit">Go</button><button type="button" id="timeline-cancel">Cancel</button>
    <span id="timeline-error" role="alert"></span>
  </form>
  <div class="tl-plot">
    <div class="tl-names"><span>Access</span><span>Light</span></div>
    <div class="tl-axis">
      <div class="tl-track" id="timeline-access"></div>
      <div class="tl-track" id="timeline-light"></div>
      <div id="timeline-marker"></div>
      <input id="timeline-range" type="range" min="0" step="1" aria-label="Simulation time in UTC">
      <div id="timeline-ticks"></div>
    </div>
    <div class="tl-state"><span id="timeline-contact"></span><span id="timeline-sun"></span></div>
  </div>
  <div id="timeline-status" role="status"></div>`;

function drawIntervals(node, rows, range) {
  if(rows.length>1024)return orbitStrip(node,rows,range);
  const span = range.end - range.start;
  const bars = document.createDocumentFragment();
  for (const interval of rows) {
    const bar = document.createElement('span');
    bar.className = interval.light && !('peakTime' in interval) ? interval.light : 'pass';
    bar.style.left = 100 * (interval.start - range.start) / span + '%';
    bar.style.width = 100 * (interval.end - interval.start) / span + '%';
    bars.append(bar);
  }
  node.replaceChildren(bars);
}

// The application clock is authoritative. This panel reads its current value
// and issues transport commands, without advancing a second independent clock.
export function createTimeline({ timeNow, playbackRate, setPlaybackRate, isLive = () => playbackRate() === 1,
  observer, record, window: scenarioWindow = () => null, elevation = () => 0, onReport }) {
  const host = document.getElementById('timeline');
  const toggles = document.querySelectorAll('#timeline-toggle, [data-timeline]');
  const panelMask = document.getElementById('analysis-mask');
  host.setAttribute('aria-label', 'Mission timeline');
  host.innerHTML = layout;
  const slider = get('range'), marker = get('marker'), rate = get('rate');
  const form = get('form'), field = get('utc'), jump = get('jump');
  const play = get('play'), live = get('live'), mask = get('mask');
  let timer, job, range, report, scenario, opener, pending;
  let activeRate = 1;
  const setRateChoice=rateChoices(rate);

  function drawAxis() {
    slider.max = String(range.end - range.start);
    get('ticks').replaceChildren(...timelineTicks(range).map(({ time, label }) => {
      const tick = document.createElement('span');
      tick.textContent = label;
      tick.title = stamp(time);
      return tick;
    }));
    drawIntervals(get('access'), report?.access ?? [], range);
    drawIntervals(get('light'), report?.lighting ?? [], range);
  }

  function sync() {
    if (host.hidden || !range || pending) return;
    const t = Math.round(timeNow());
    if (!scenario && (t < range.start || t > range.end)) return void update();
    const offset = clamp(t, range) - range.start;
    slider.value = String(offset);
    const caption = stamp(t);
    slider.setAttribute('aria-valuetext', caption);
    marker.style.left = 100 * offset / (range.end - range.start) + '%';
    marker.hidden = t < range.start || t > range.end;
    jump.querySelector('time').textContent = caption;
    const playing = playbackRate();
    if (playing) activeRate = playing;
    setRateChoice(Math.abs(activeRate));
    play.dataset.playing = String(playing > 0);
    play.title = playing ? 'Pause' : 'Play';
    play.setAttribute('aria-label', play.title);
    live.setAttribute('aria-pressed', String(isLive()));
    const access = report && intervalAt(report.access,t);
    const light = report && intervalAt(report.lighting,t)?.light;
    get('contact').textContent = light ? access ? 'In view' : 'Below' : '—';
    get('contact').className = access ? 'pass' : '';
    get('sun').textContent = lightNames[light] ?? '—';
    get('sun').className = light ?? '';
  }

  async function update() {
    job?.abort();
    report = null;
    if (host.hidden) return;
    const next = scenarioWindow();
    range = timelineWindow(next, scenario ? null : range, Math.round(timeNow()));
    scenario = next;
    drawAxis();
    const selected = record(), target = { ...observer() };
    const name = get('object'), status = get('status');
    const minElevation = elevation();
    name.textContent = selected ? selected[1] + ' · ' + target.label : 'Select a satellite for access and lighting';
    name.title = name.textContent;
    get('mask-label').hidden = !selected;
    if (panelMask) mask.replaceChildren(...Array.from(panelMask.options, o => o.cloneNode(true)));
    else mask.replaceChildren(...[0, 5, 10, 20, 30, 45, 60].map(n => new Option(n + '°', n)));
    mask.value = String(minElevation);
    status.textContent = '';
    sync();
    if (!selected) return;
    const { signal } = job = new AbortController();
    name.textContent = selected[1] + ' · Calculating…';
    try {
      const result = await analyzeOrbit(selected, target, range.start, { end: range.end, minElevation, signal });
      if (signal.aborted) return;
      report = result;
      drawAxis();
      sync();
      onReport?.(result, selected, target);
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      if (!signal.aborted) name.textContent = name.title;
    }
  }

  function seek(time, speed = 0) {
    setPlaybackRate(speed, scenario ? clamp(time, range) : time);
    sync();
  }
  function resume() {
    const now = timeNow();
    seek(scenario && now >= range.end ? range.start : now, activeRate);
  }
  function editor(open) {
    form.hidden = !open;
    jump.setAttribute('aria-expanded', String(open));
    get('error').textContent = '';
    if (open) {
      field.value = iso(timeNow());
      field.focus();
    }
  }
  function show(open) {
    host.hidden = !open;
    for (const button of toggles) button.setAttribute('aria-expanded', String(open));
    clearInterval(timer);
    cancelAnimationFrame(pending);
    pending = null;
    editor(false);
    if (open) {
      update();
      timer = setInterval(sync, 125);
    } else job?.abort();
  }
  function close() { show(false); opener?.focus(); }
  for (const button of toggles) button.addEventListener('click', () => {
    opener = button;
    show(host.hidden);
  });
  get('close').addEventListener('click', close);
  get('back').addEventListener('click', () => seek(Math.round(timeNow()) - 60000));
  get('next').addEventListener('click', () => seek(Math.round(timeNow()) + 60000));
  play.addEventListener('click', () => playbackRate() ? seek(timeNow()) : resume());
  rate.addEventListener('change', () => { activeRate = Number(rate.value); resume(); });
  live.addEventListener('click', () => {
    setPlaybackRate(1);
    range = null;
    update();
  });
  jump.addEventListener('click', () => editor(form.hidden));
  get('cancel').addEventListener('click', () => { editor(false); jump.focus(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    try {
      seek(parseJump(field.value, scenario));
      editor(false);
      jump.focus();
    } catch (error) {
      get('error').textContent = error.message;
    }
  });
  host.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key !== 'Escape') return;
    if (form.hidden) close();
    else { editor(false); jump.focus(); }
  });
  slider.addEventListener('input', () => {
    // Coalesce touch/mouse samples to one playback update per display frame.
    if (!pending) pending = requestAnimationFrame(() => {
      pending = null;
      seek(range.start + Number(slider.value));
    });
  });
  slider.addEventListener('keydown', event => {
    const step = event.shiftKey ? 60000 : 1000;
    const delta = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -600000, PageUp: 600000 }[event.key];
    if (!delta) return;
    event.preventDefault();
    seek(clamp(range.start + Number(slider.value) + delta, range));
  });
  mask.addEventListener('change', () => {
    if (!panelMask) return;
    panelMask.value = mask.value;
    panelMask.dispatchEvent(new Event('change', { bubbles: true }));
  });
  panelMask?.addEventListener('change', update);
  document.addEventListener('observerchange', update);
  return { show, update, sync, get visible() { return !host.hidden; } };
}

export function editPlaybackRate(value,apply,{allowPause=false}={}){
  const box=document.createElement('dialog');
  box.className='playback-editor';
  box.setAttribute('aria-label','Playback speed');
  box.innerHTML=`<form>
    <strong>Playback speed</strong>
    <label>Simulation seconds per real second
      <input type="number" aria-label="Speed multiplier" step="any" required>
    </label>
    <div><button type="button" data-scale=".5">÷ 2</button><button type="button" data-scale="2">× 2</button>
      <button type="button" data-rate="1">1×</button><button type="button" data-rate="60">60×</button>
      <button type="button" data-rate="3600">3600×</button></div>
    <div>${allowPause?'<button type="button" data-pause>Pause here</button>':''}<button type="button" data-cancel>Cancel</button><button type="submit">Apply speed</button></div>
  </form>`;
  const field=box.querySelector('input');
  field.value=allowPause&&value===0?0:Math.abs(value)||1;
  field.oninput=()=>field.setCustomValidity('');
  for(const b of box.querySelectorAll('[data-rate],[data-scale]'))b.onclick=()=>{
    field.value=b.dataset.rate??(field.valueAsNumber||1)*Number(b.dataset.scale);field.oninput();
  };
  box.querySelector('[data-cancel]').onclick=()=>box.close();
  if(allowPause)box.querySelector('[data-pause]').onclick=()=>{box.close();apply(0);};
  box.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    const speed=field.valueAsNumber;
    if(!(speed>0&&Number.isFinite(speed))&&!(allowPause&&speed===0)){
      field.setCustomValidity(allowPause?'Enter zero to pause or a positive multiplier.':'Enter a positive multiplier.');field.reportValidity();return;
    }
    box.close();apply(speed);
  };
  box.addEventListener('close',()=>box.remove(),{once:true});
  document.body.append(box);box.showModal();field.select();
}

// Retain the native preset selector and replay custom values from saved desks.
export function rateChoices(select){
  let last=+select.value;
  const edit=new Option('Custom…','custom');
  select.add(edit);
  function choose(n){
    const value=String(n);
    if(select.value!==value){
      if(!Array.from(select.options).some(o=>o.value===value)){
        select.querySelector('[data-user-rate]')?.remove();
        const option=new Option(value+'×',value);option.dataset.userRate='';
        select.add(option,edit);
      }
      select.value=value;
    }
    last=n;
  }
  select.addEventListener('change',e=>{
    if(select.value!=='custom'){last=+select.value;return;}
    e.stopImmediatePropagation();choose(last);
    editPlaybackRate(last,n=>{
      choose(n);select.dispatchEvent(new Event('change',{bubbles:true}));
    });
  },true);
  return choose;
}
