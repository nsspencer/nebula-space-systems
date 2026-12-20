import {budgetWorker} from './compute-settings.mjs';
import * as satellite from '/assets/satellite.mjs';
import {signalMetrics} from './component-math.mjs';
import {defaultLink,linkGeometry,receivingSite,inFootprint,linkSeries,plotWindow,signalNames,spans} from './link-geometry.mjs';
import {linkChart} from './link-chart.mjs';
import {csvTable} from './figures.mjs';

const fmt=(key,v)=>!Number.isFinite(v)?'—':key==='dopplerFactor'?v.toFixed(10):
  key==='delay'?v.toFixed(4)+' ms':(v>0?'+':'')+v.toLocaleString('en-US',{maximumFractionDigits:2,minimumFractionDigits:2})+' Hz';
const number=new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
function text(node,value) {if(node.textContent!==value)node.textContent=value;}
function options(select,items) {
  for(const [value,label] of Object.entries(items))select.add(new Option(label,value));
}
function exportSamples(record,settings,samples,data) {
  const {times,delay,dopplerFactor,doppler,visible}=data;
  const rows=[['utc','satellite_id','frequency_mhz','min_elevation_deg','nadir_half_cone_deg','range_km','range_rate_km_s',
    'elevation_deg','off_nadir_deg','in_footprint','delay_ms','doppler_factor','doppler_hz']];
  for(let i=0;i<times.length;i++)rows.push([new Date(times[i]).toISOString(),record[0],settings.frequencyMHz,settings.mask,settings.halfCone,
    samples.range[i],samples.rate[i],samples.elevation[i],samples.angle[i],Number.isFinite(delay[i])?visible[i]:'',
    delay[i],dopplerFactor[i],doppler[i]].map(x=>Number.isNaN(x)?'':x));
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([csvTable(rows)],{type:'text/csv;charset=utf-8'}));
  a.download='signal-'+record[0]+'-'+settings.frequencyMHz+'MHz.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}

export function mountLink(host,{flight,record,project,point,settings,changeReceiver,addReceiver,save,report,seek,close,timeNow,chartHost}) {
  const studio=!!chartHost;
  const state={...defaultLink,...settings,satelliteId:record[0]};
  if(!project&&state.span==='scenario')state.span='90';
  host.classList.add('link-panel');
  host.innerHTML=`
    <div class="link-head">
      <strong></strong><button type="button" data-follow title="Keep the footprint centered on the ground track">Follow</button>
      <button type="button" data-minimize title="Collapse signal panel">−</button>
      <button type="button" data-close aria-label="Close footprint panel">×</button>
    </div>
    <div class="link-body">
      <div class="link-grid">
        <label>Min elevation · °<input name="mask" type="number" min="0" max="89.999" step="any" required></label>
        <label>Nadir half-cone · °<input name="halfCone" type="number" min="0.001" max="90" step="any" required></label>
      </div>
      <div class="link-grid">
        <label>Earth layer<select name="metric"></select></label>
        <label>Carrier · MHz<input name="frequencyMHz" type="number" min="0.000001" max="1000000000" step="any" required></label>
      </div>
      <div class="link-toolbar"><label><input type="checkbox" name="enabled"> Show on Earth</label><span data-size></span></div>
      <div class="link-scale" hidden><i></i><div><span></span><span></span></div></div>
      <div class="link-station">
        <div class="link-toolbar"><span>Ground receiver</span><button type="button" data-receiver></button></div>
        <select name="pointId" aria-label="Ground receiver"></select>
      </div>
      <section data-readings>
        <div class="link-toolbar"><b data-access></b><span data-elevation></span></div>
        <div class="link-values"></div>
      </section>
      <div data-inline></div>
      <button type="button" data-report>Create three-channel report ↗</button>
      <p class="link-note">One-way vacuum delay · first-order Doppler. Positive shift means closing. Dim traces show geometry outside coverage.</p>
    </div>`;
  const find=q=>host.querySelector(q),field=k=>find('[name="'+k+'"]');
  const title=find('.link-head strong'),size=find('[data-size]'),scale=find('.link-scale');
  title.textContent=record[1];title.title=record[1];
  find('[data-close]').onclick=close;
  const follow=find('[data-follow]');
  function track(enabled) {
    flight.followFootprint(enabled);
    follow.setAttribute('aria-pressed',String(flight.followingFootprint));
  }
  follow.onclick=()=>track(!flight.followingFootprint);
  find('[data-minimize]').hidden=studio;
  find('[data-minimize]').onclick=e=>{
    const folded=host.classList.toggle('folded');
    e.target.textContent=folded?'+':'−';
    e.target.title=folded?'Expand signal panel':'Collapse signal panel';
  };
  const receiver=find('[data-receiver]'),picker=field('pointId');
  picker.hidden=!studio||!project.targets.length;
  receiver.textContent=studio?'＋ Location':point?.label??'Choose location';
  receiver.onclick=studio?addReceiver:changeReceiver;
  if(studio) {
    for(const target of project.targets)picker.add(new Option(target.label,target.id));
    point=project.targets.find(t=>t.id===state.pointId)??project.targets[project.targetIndex]??project.targets[0];
    picker.value=point?.id??'';
    state.pointId=point?.id??null;
  }
  options(field('metric'),{outline:'Outline',...signalNames});
  const chartBox=chartHost??find('[data-inline]');
  const plot=document.createElement('div');plot.className='link-plot';
  chartBox.append(plot);
  plot.innerHTML=`<div class="link-toolbar"><strong>Signal</strong><select aria-label="Plot time range"></select><button type="button" data-csv disabled>CSV ↓</button></div>
    <canvas></canvas><div role="status"></div>`;
  const heading=plot.querySelector('strong'),span=plot.querySelector('select'),csv=plot.querySelector('[data-csv]');
  const canvas=plot.querySelector('canvas'),message=plot.querySelector('[role=status]');
  const station=find('[data-readings]'),badge=find('[data-access]'),elevation=find('[data-elevation]');
  const reportButton=find('[data-report]');
  reportButton.hidden=!report||!point;
  reportButton.onclick=()=>report({...state});
  station.hidden=plot.hidden=!point;
  if(!point) {
    const hint=document.createElement('p');hint.className='link-note';
    hint.textContent='Insert a ground location to plot its received signal over time.';
    find('.link-station').append(hint);
  }
  const values={};
  for(const [key,label] of Object.entries(signalNames)) {
    const button=document.createElement('button');button.type='button';button.dataset.signal=key;
    const name=document.createElement('span');name.textContent=label;
    const output=document.createElement('strong');values[key]=output;
    button.append(name,output);
    button.title='Plot '+label.toLowerCase()+' over time and on Earth';
    button.onclick=()=>{state.chart=key;state.metric=key;field('metric').value=key;state.enabled=true;field('enabled').checked=true;update();};
    find('.link-values').append(button);
  }
  options(span,Object.fromEntries(Object.entries(spans).filter(([key])=>project||key!=='scenario')));
  span.value=state.span;
  const chart=point?linkChart(canvas,{seek}):null;
  let site=point?receivingSite(point,satellite):null;
  let worker,samples,data,window,queued,busy=false,serial=0,frame,disposed=false,lastPaint=-Infinity;
  function plotData() {
    if(!samples||!chart)return;
    data=linkSeries(samples,state);
    chart.draw(data,state.chart);
    chart.sync(flight.footprintTime??timeNow());
    csv.disabled=busy;
  }
  // Coalesce time jumps and transfer only the new geometry. Mask, beam and
  // frequency edits reuse all the propagated states and never block on a job.
  function request() {
    if(!point||disposed)return;
    window=plotWindow(timeNow(),state.span,project);
    queued={...window,id:++serial,point};
    if(!worker) {
      worker=budgetWorker('/link-worker.mjs','Link preview',{interactive:true});
      queued.record=record;
      worker.onmessage=({data:reply})=>{
        if(disposed)return;
        busy=false;
        if(queued)return dispatch();
        if(reply.id!==serial)return;
        if(reply.error){message.textContent=reply.error;return;}
        samples=reply.samples;message.textContent='';plotData();
      };
      worker.onerror=()=>{message.textContent='Could not sample this trajectory.';busy=false;};
    }
    if(!samples)message.textContent='Sampling orbit…';
    csv.disabled=true;
    if(!busy)dispatch();
  }
  function dispatch() {
    busy=true;worker.postMessage(queued);queued=null;
  }
  picker.onchange=()=>{
    point=project.targets.find(p=>p.id===picker.value);
    site=receivingSite(point,satellite);state.pointId=point.id;
    samples=data=null;csv.disabled=true;save({...state});request();paint();
  };
  span.onchange=()=>{state.span=span.value;save({...state});request();};
  csv.onclick=()=>{if(data)exportSamples(record,state,samples,data);};
  function paint() {
    const focus=flight.record?.[0]===record[0]?flight.footprintState:null;
    if(follow.getAttribute('aria-pressed')!==String(flight.followingFootprint))follow.setAttribute('aria-pressed',String(flight.followingFootprint));
    const footprint=focus?flight.footprint:null;
    text(size,footprint?'≈ '+number.format(footprint.radiusKm)+' km radius':state.enabled?'Outside arc':'Layer off');
    const show=state.enabled&&state.metric!=='outline'&&Number.isFinite(footprint?.min)&&footprint.metric===state.metric;
    scale.hidden=!show;
    if(show) {
      const [a,b]=scale.querySelectorAll('span');
      text(a,fmt(state.metric,footprint.min));text(b,fmt(state.metric,footprint.max));
      const ramp=footprint.colors.join(',');
      if(scale.dataset.ramp!==ramp) {
        scale.dataset.ramp=ramp;
        scale.firstElementChild.style.background='linear-gradient(90deg,'+ramp+')';
      }
    }
    if(!site)return;
    const g=linkGeometry(focus,site);
    const visible=inFootprint(g,state);
    const v=g&&signalMetrics(g.range,g.rate,state.frequencyMHz);
    text(badge,!g?'Outside arc':visible?'In footprint':g.elevation<0?'Below horizon':g.elevation<state.mask?'Below mask':'Outside beam');
    badge.classList.toggle('covered',visible);
    text(elevation,g?g.elevation.toFixed(1)+'° · '+number.format(g.range)+' km':'');
    for(const [k,output] of Object.entries(values))text(output,fmt(k,v?.[k]));
  }
  function update() {
    for(const [k,output] of Object.entries(values))output.parentNode.setAttribute('aria-pressed',String(state.chart===k));
    text(heading,signalNames[state.chart]);
    save({...state});
    flight.setFootprint(state.enabled?state:null);
    plotData();paint();
  }
  for(const key of ['metric','frequencyMHz','mask','halfCone','enabled']) {
    const control=field(key);
    if(key==='enabled')control.checked=state.enabled;else control.value=state[key];
    control.oninput=()=>{
      if(!control.validity.valid)return;
      state[key]=key==='enabled'?control.checked:key==='metric'?control.value:control.valueAsNumber;
      if(key==='metric') {
        if(state.metric!=='outline')state.chart=state.metric;
        field('enabled').checked=state.enabled=true;
      }
      update();
    };
    control.onblur=()=>{if(!control.validity.valid)control.value=state[key];};
  }
  function tick(now) {
    if(disposed)return;
    if(now-lastPaint>=33) {
      // During fast playback the next animation callback may be several
      // simulated seconds ahead of the last Earth frame and its readouts.
      const time=flight.footprintTime??timeNow();
      if(window&&(time<window.start||time>window.end))request();
      if(!host.classList.contains('folded')) {
        paint();
        if(data)chart.sync(time);
      }
      lastPaint=now;
    }
    frame=requestAnimationFrame(tick);
  }
  update();track(true);request();frame=requestAnimationFrame(tick);
  return {
    destroy() {
      disposed=true;cancelAnimationFrame(frame);flight.followFootprint(false);
      chart?.destroy();worker?.terminate();plot.remove();host.replaceChildren();
      host.classList.remove('folded','link-panel');
    },
  };
}
