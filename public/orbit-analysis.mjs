import {budgetWorker} from './compute-settings.mjs';
import { satelliteRecord, stateAt, solarIllumination, geometricSun, earthPosition } from './astro.mjs';
export { solarIllumination };
import { trajectoryBounds } from './trajectory.mjs';
import {stationHorizon} from './station-horizon.mjs';

const DAY = 86400000;
export const EVENT_STEP_MS = 10000;
const RAD = Math.PI / 180;
// A timeline and its analysis panel often request the same pinned window.
// Keep four completed solutions, keyed by all inputs including the exact
// elements. Avoid serializing a large ephemeris on the rendering thread.
const recent = new Map();

// Sample the same piecewise propagator used by the saved vehicle. Insert
// exact event times so even sub-step finite burns and shared impulses survive.
export function sampleDraftOrbit(record,library) {
  const orbit=satelliteRecord(record,library),spec=record[16];
  const insertion=spec?.insertion??record[2],bounds=trajectoryBounds(record);
  const start=spec?.samples?bounds.start:insertion;
  const period=2*Math.PI*60000/orbit.no;
  const segments=orbit.mission?.segments??[],final=segments.at(-1);
  const finish=final?.end??insertion;
  const finalPeriod=final?2*Math.PI*1000*Math.sqrt((6378.137+(final.perigeeKm+final.apogeeKm)/2)**3/398600.4418):period;
  const end=Math.min(finish+finalPeriod,bounds.end);
  if(!(end>start&&Number.isFinite(end)))throw Error('No orbital arc available after insertion.');
  const points=[],phases=[];
  function sample(time){
    const p=stateAt(orbit,time,library)?.position;
    if(!p||!Number.isFinite(p.x+p.y+p.z))throw Error('Propagation stopped at '+new Date(time).toISOString());
    const fixed=earthPosition(orbit,p,time,library);
    const {latitude,longitude,height}=library.eciToGeodetic(fixed,0);
    if(!Number.isFinite(latitude+longitude+height))throw Error('Ground position unavailable.');
    // Use a reference axis for the globe rotation. The longitude of the
    // spacecraft itself is singular when a polar orbit crosses the pole.
    const axis=earthPosition(orbit,{x:1,y:0,z:0},time,library);
    return {time,x:p.x,y:p.y,z:p.z,lat:latitude/RAD,lon:longitude/RAD,height,spin:Math.atan2(-axis.y,axis.x)};
  }
  // Refine fast perigee passes and rapid changes in longitude near the poles.
  function append(b){
    const a=points.at(-1);
    if(a&&b.time-a.time>1){
      const angle=Math.abs((b.lon-a.lon+540)%360-180);
      const chord=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
      if(angle>4||chord>.025*Math.min(Math.hypot(a.x,a.y,a.z),Math.hypot(b.x,b.y,b.z))){
        append(sample((a.time+b.time)/2));
        append(b);return;
      }
    }
    points.push(b);
  }
  append(sample(start));
  function phase(type,name,until,count,row){
    const first=points.length-1,from=points[first].time;
    if(until>from){
      for(let i=1;i<=count;i++){
        const t=i===count?until:from+(until-from)*i/count;
        if(t>points.at(-1).time)append(sample(t));
      }
    }
    phases.push({type,name,first,last:points.length-1,start:from,end:until,
      ...(row&&{index:row.index,uid:row.uid,deltaV:row.deltaVMps,remaining:row.propellantKg})});
  }
  if(start<insertion)phase('launch',spec.illustrative?'Illustrative ascent':'Recorded ascent',insertion,240);
  if(segments.length&&insertion<record[2])phase('coast','Coast to epoch',record[2],Math.ceil(360*(record[2]-insertion)/period));
  let currentPeriod=period;
  for(const row of segments){
    phase(row.type,row.name,row.end,Math.max(row.type==='finite'?32:1,Math.ceil(360*(row.end-row.start)/currentPeriod)),row);
    currentPeriod=2*Math.PI*1000*Math.sqrt((6378.137+(row.perigeeKm+row.apogeeKm)/2)**3/398600.4418);
  }
  const partial=end<finish+finalPeriod-1||spec?.kind==='ephemeris';
  if(end>finish)phase(final?'final':'orbit',final?(partial?'Final coast · partial':'Final orbit · projected'):(partial?'Sampled arc':'Insertion orbit'),end,480);
  return {points,phases,start,end,partial,finish,deltaV:final?.cumulativeDeltaVMps};
}

// The catalog worker must keep producing animation frames during analysis.
// A one-shot worker lets us also stop SGP4 immediately on a selection change.
export async function analyzeOrbit(record, observer, time, { minElevation = 0, signal, end = time + DAY } = {}) {
  signal?.throwIfAborted();
  const key = record[16]?.samples?.length > 512 ? null : JSON.stringify([record,observer,time,end,minElevation]);
  if (key && recent.has(key)) return structuredClone(recent.get(key));
  const worker = budgetWorker(new URL('./analysis-worker.mjs', import.meta.url),'Orbit analysis',{interactive:true});
  let abort;
  try {
    const result = await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal?.addEventListener('abort', abort, { once: true });
      worker.onerror = event => reject(new Error(event.message || 'Unable to start orbit analysis.'));
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.result);
      worker.postMessage({ record, observer, time, minElevation, end });
    });
    if (key) {
      if (recent.size >= 4) recent.delete(recent.keys().next().value);
      recent.set(key, structuredClone(result));
    }
    return result;
  } finally {
    signal?.removeEventListener('abort', abort);
    worker.terminate();
  }
}

import {locationAt,routeBreaks} from './geography.mjs';
function sampleAt(time, site, satrec, library) {
  const jd = time / DAY + 2440587.5;
  const point = stateAt(satrec, time, library, jd)?.position;
  if (!point || !Number.isFinite(point.x + point.y + point.z)) {
    throw new Error('Unable to propagate this orbit through the requested window.');
  }
  const rotation = library.gstime(jd);
  const look = library.ecfToLookAngles(site, earthPosition(satrec,point,time,library,rotation));
  const { x, y, z } = geometricSun(time, library);
  const { light, clearance } = solarIllumination(point, { x, y, z });
  return { time, clearance, light, elevation: look.elevation / RAD, azimuth: look.azimuth / RAD, rangeKm: look.rangeSat,
    sunElevation: library.ecfToLookAngles(site, earthPosition(satrec,{ x, y, z },time,library,rotation)).elevation / RAD };
}

// Refine an extremum between consecutive coarse samples. This also catches
// grazing passes whose entire duration can fit between two samples.
function extremum(sample, left, right, key, sign, threshold) {
  while (right - left > 50) {
    const d = Math.floor((right - left) / 3);
    if (sign * sample(left + d)[key] > sign * sample(right - d)[key]) right -= d;
    else left += d;
  }
  const peak = sample(Math.round((left + right) / 2));
  // Retain the original peak estimate when it already resolves the contact.
  // A grazing contact or a narrow cone can fit entirely in the remaining
  // 50 ms bracket. Search down to the actual integer sample resolution.
  if (threshold === undefined || (peak[key] >= threshold) === (sign > 0)) return peak;
  while (right - left > 4) {
    const d = Math.floor((right - left) / 3);
    if (sign * sample(left + d)[key] > sign * sample(right - d)[key]) right -= d;
    else left += d;
  }
  let best = peak;
  for (let t = left; t <= right; t++) {
    const candidate = sample(t);
    if (sign * candidate[key] > sign * best[key]) best = candidate;
  }
  return (best[key] >= threshold) === (sign > 0) ? best : peak;
}

function samples(sample, start, end, threshold, keys = ['elevation', 'clearance'], stepMs = EVENT_STEP_MS, anchors, base=0, nearMask) {
  const points = [];
  if(anchors){
    // The SIMD scan removes only interior samples with no zero crossing
    // or turn. Preserve the exact neighbors of every retained extremum.
    const last=Math.ceil((end-1-start)/stepMs);
    let prior=-1;
    const add=i=>{
      if(i>prior&&i<=last){points.push(sample(Math.min(end-1,start+i*stepMs)));prior=i;}
    };
    add(0);add(1);
    for(const i of anchors){add(i-base-1);add(i-base);add(i-base+1);}
    add(last-1);add(last);
  }else for (let t = start; t < end; t += stepMs) points.push(sample(t));
  if (points.at(-1).time < end - 1) points.push(sample(end - 1));
  const extra = [];
  for (const key of keys) {
    const limit = key === 'elevation' ? threshold : undefined;
    for (let i = 1; i < points.length - 1; i++) {
      const a = points[i - 1], b = points[i], c = points[i + 1];
      const sign = Math.sign(b[key] - a[key]);
      if (sign && sign * (b[key] - c[key]) >= 0) {
        // For simple geometric visibility, only an as-yet hidden peak or
        // trough can introduce another contact. Keep grazing cases.
        if(nearMask&&((b.elevation>=0)===(sign>0)||!nearMask(b,Math.max(b.time-a.time,c.time-b.time))))continue;
        extra.push(extremum(sample, a.time, c.time, key, sign, limit));
      }
    }
    // At a clipped edge only one side of a potential extremum is sampled.
    for (const sign of [-1, 1]) {
      if(!nearMask||nearMask(points[0],stepMs))
        extra.push(extremum(sample, start, Math.min(start + stepMs, end - 1), key, sign, limit));
      if(!nearMask||nearMask(points.at(-1),stepMs))
        extra.push(extremum(sample, Math.max(start, end - stepMs), end - 1, key, sign, limit));
    }
  }
  return points.concat(extra).sort((a, b) => a.time - b.time);
}

// Find the first millisecond in a new state. A single step can include both
// eclipse contacts, so restart the search at each intermediate state.
function intervals(points, sample, state, smooth=false) {
  const result = [];
  let first = points[0], peak = first;
  for (let i = 1; i < points.length; i++) {
    let a = points[i - 1];
    const b = points[i];
    while (state(a) !== state(b)) {
      let low = a, high = b, tries=0;
      while (high.time - low.time > 1) {
        // Use the secant only to propose a time. Both sides of every
        // crossing are still evaluated by the actual propagator to 1 ms.
        const span=high.time-low.time;
        const guess=smooth&&tries++<5?Math.round(-low.elevation*span/(high.elevation-low.elevation)):NaN;
        const mid = sample(low.time+(Number.isFinite(guess)?Math.min(span-1,Math.max(1,guess)):Math.floor(span/2)));
        if (state(mid) === state(a)) low = mid;
        else high = mid;
      }
      if (low.elevation > peak.elevation) peak = low;
      result.push({ start: first.time, end: high.time, value: state(first), peak });
      first = peak = a = high;
    }
    if (b.elevation > peak.elevation) peak = b;
  }
  result.push({ start: first.time, end: points.at(-1).time + 1, value: state(first), peak });
  return result;
}

// A daily working set bounds sample memory for any scenario length. Rejoin
// events crossing a chunk boundary and keep the highest peak of the full pass.
function appendIntervals(rows, next) {
  const previous = rows.at(-1);
  if (previous && previous.value === next[0].value) {
    const first = next.shift();
    previous.end = first.end;
    if (first.peak.elevation > previous.peak.elevation) previous.peak = first.peak;
  }
  rows.push(...next);
}

// A sensor or solar constraint can clip either end of a geometric pass or
// split it. Use the same grazing-event search as the access and light panels.
// Times and optional search step are UTC milliseconds. A nonnegative margin
// satisfies the condition. Return half-open intervals with refined boundaries.
export function solveMaskIntervals(start, end, marginAt, stepMs = EVENT_STEP_MS, anchors, nearMask) {
  if (!Number.isSafeInteger(stepMs) || stepMs < 1) throw new Error('The event step must be a positive number of milliseconds.');
  if (end <= start) return [];
  if(!Number.isFinite(end-start))throw new Error('Use a finite event window.');
  const sample = time => ({ time, elevation: marginAt(time) });
  const solve=(a,b,marks,base)=>intervals(samples(sample, a, b, 0, ['elevation'], stepMs, marks, base, nearMask), sample, p => p.elevation >= 0,!!nearMask)
    .filter(row => row.value).map(({ start, end }) => ({ start, end }));
  // Bound the temporary sample list. Keep the original search lattice and
  // two neighboring brackets so a grazing pass at a seam still has its peak.
  const block=32768;
  if(end-start<=block*stepMs || (anchors && anchors.length<=block/3)) return solve(start,end,anchors,0);
  const rows=[];
  let lo=0,hi=0;
  for(let index=0;index*stepMs<end-start;index+=block){
    const base=Math.max(0,index-2),limit=index+block+2;
    const a=start+index*stepMs,b=Math.min(end,a+block*stepMs);
    let marks;
    if(anchors){
      while(lo<anchors.length && anchors[lo]<base)lo++;
      while(hi<anchors.length && anchors[hi]<=limit)hi++;
      marks=anchors.subarray?anchors.subarray(lo,hi):anchors.slice(lo,hi);
    }
    const tile=solve(start+base*stepMs,Math.min(end,start+limit*stepMs+1),marks,base);
    for(const row of tile){
      if(row.start>=b||row.end<=a)continue;
      const first=Math.max(a,row.start),last=Math.min(b,row.end);
      if(rows.at(-1)?.end===first)rows.at(-1).end=last;
      else rows.push({start:first,end:last});
    }
  }
  return rows;
}

// Apply named-station limits inside geometric passes. Keep each event function
// separate so a distant elevation maximum cannot hide a range or ridge crossing.
export function stationWindows(record,place,report,library){
  const {mask=0,maxRangeKm=0,horizon}=place.stationLimits??{};
  const terrain=stationHorizon(place,horizon);
  let spans=report.access.map(({start,end})=>({start,end}));
  if(!terrain&&!maxRangeKm&&mask<=report.minElevation)return spans;
  const sat=satelliteRecord(record,library);
  const look=time=>{
    const p=locationAt(place,time);
    if(!p)throw Error('Station position unavailable within an access interval.');
    return sampleAt(time,{latitude:p.latitude*RAD,longitude:p.longitude*RAD,height:p.heightKm??0},sat,library);
  };
  if(mask>report.minElevation)spans=spans.flatMap(w=>solveMaskIntervals(w.start,w.end,t=>look(t).elevation-mask));
  if(maxRangeKm)spans=spans.flatMap(w=>solveMaskIntervals(w.start,w.end,t=>maxRangeKm-look(t).rangeKm));
  if(terrain)spans=spans.flatMap(w=>solveMaskIntervals(w.start,w.end,t=>{
    const a=look(t);
    return a.elevation-terrain.floor(a.azimuth);
  },1000));
  return spans;
}

// All times are Unix milliseconds. Intervals are clipped to [start, end).
// Geometric visibility omits terrain, refraction and sensor/link constraints.
export function computeOrbitAnalysis(record, observer, time, minElevation, library, stop = time + DAY) {
  const requestedStart = Math.round(time), requestedEnd = Math.round(stop);
  if (![time, stop].every(Number.isFinite) || ![requestedStart, requestedEnd].every(Number.isSafeInteger)) {
    throw new Error('Invalid analysis time.');
  }
  if (requestedEnd <= requestedStart || !Number.isSafeInteger(requestedEnd-requestedStart) ||
      Math.max(Math.abs(requestedStart),Math.abs(requestedEnd))>8640000000000000) {
    throw new Error('Choose a valid UTC analysis window with the stop after the start.');
  }
  const bounds = trajectoryBounds(record);
  const start = Math.max(requestedStart, bounds.analysisStart);
  const end = Math.min(requestedEnd, bounds.end);
  if (end <= start) throw new Error('No orbital data in this window. Use a time after insertion within the trajectory.');
  if (!Number.isFinite(minElevation) || minElevation < 0 || minElevation >= 90) throw new Error('Enter an elevation from 0° to less than 90°.');
  const { latitude, longitude } = observer;
  const heightKm = observer.heightKm ?? 0;
  if (![latitude, longitude, heightKm].every(Number.isFinite) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error('Invalid observer coordinates.');
  }
  const site = { latitude: latitude * RAD, longitude: longitude * RAD, height: heightKm };
  const satrec = satelliteRecord(record, library);
  const route=observer.geometry?.kind==='route';
  const sample = t => {
    if(!route)return sampleAt(t,site,satrec,library);
    const p=locationAt(observer,t);
    if(!p)return {...sampleAt(t,site,satrec,library),elevation:-90};
    return sampleAt(t,{latitude:p.latitude*RAD,longitude:p.longitude*RAD,height:p.heightKm},satrec,library);
  };
  const contactRows = [], lightRows = [];
  const cuts=route?routeBreaks(observer.geometry).filter(t=>t>start&&t<end):[];
  cuts.push(end);
  let i=0;
  for (let t = start,next; t < end; t=next) {
    next=Math.min(t+DAY,cuts[i]);
    if(next===cuts[i])i++;
    const points = samples(sample, t, next, minElevation);
    appendIntervals(contactRows, intervals(points, sample, p => p.elevation >= minElevation));
    appendIntervals(lightRows, intervals(points, sample, p => p.light));
  }
  const access = contactRows
    .filter(i => i.value)
    .map(({ start, end, peak }) => ({ start, end, peakTime: peak.time, peakElevation: peak.elevation,
      rangeKm: peak.rangeKm, azimuth: peak.azimuth, light: peak.light, sunElevation: peak.sunElevation }));
  const totals = { sunlightMs: 0, eclipseMs: 0, penumbraMs: 0 };
  const lighting = lightRows.map(({ start, end, value: light }) => {
    totals[light + 'Ms'] += end - start;
    return { start, end, light };
  });
  return { start, end, requestedStart, requestedEnd, minElevation, epoch: Math.round((satrec.jdsatepoch - 2440587.5) * DAY),
    access, lighting, ...totals };
}
