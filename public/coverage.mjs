import { satelliteRecord, stateAt, geometricSun, earthPosition } from './astro.mjs';
import {applyDelivery,deliveryInputs} from './delivery-coverage.mjs';
import {locationAt,normalizeGeometry,normalizeEnvironment} from './geography.mjs';
import { computeOrbitAnalysis, EVENT_STEP_MS, solveMaskIntervals, stationWindows } from './orbit-analysis.mjs';
import {stationHorizon} from './station-horizon.mjs';
import { trajectoryBounds, earthFixedProvider } from './trajectory.mjs';
import { SCENARIO_PROVENANCE } from './definitions.mjs';
import {createEvaluator,operations} from './components.mjs';
import {fieldMargin,pairedProfile,interpolateProfile} from './instrument-math.mjs';
import {angle,resolve} from './component-math.mjs';
import {obstructions,rayMargin,scheduledDrive} from './gimbal.mjs';
import {phases} from './attitude-history.mjs';
import {getCompute,computeSettings,recordExecution,workerLimit,scheduleJob} from './compute-settings.mjs';
import {runtimeFor,executionLabel} from './compute-engine.mjs';

const DAY = 86400000;
const RAD = Math.PI / 180;
const EARTH = 6371;
const STAGES = ['geometric', 'attitude', 'daylight', 'lighting'];
const total = rows => rows.reduce((sum, row) => sum + row.end - row.start, 0);
const plain = ({ start, end }) => ({ start, end });
const spanPct = (a, b) => 100 * a / b;
const constrain = value => Math.max(0, Math.min(100, value));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export async function runCoverage(input, { signal, onProgress, onTile, onExecution, compute=getCompute(), preview=true } = {}) {
  signal?.throwIfAborted();
  const started=performance.now(),policy=computeSettings(compute);
  const log=(status,execution={})=>{
    const report={kind:'Coverage',status,requested:policy.engine,timing:input.grid?.mode??(input.grid?'sampled':'points'),
      workers:1,assets:input.records?.length,policy,engine:status==='Completed'?'JavaScript':'No counters',
      ...execution,elapsedMs:performance.now()-started};
    recordExecution(report);
    onExecution?.(report);
  };
  const estimate=coverageEstimate(input);
  const desired=input.grid&&(input.grid.mode==='refined'||policy.parallel==='always')?workerLimit(policy):1;
  let abort,receiver,worker,stopped;
  const job=scheduleJob({label:'Coverage',desired,workerMiB:32+policy.scratchMiB,
    baseMiB:(estimate?.high??0)/1048576,
    cancel:()=>{stopped=new DOMException('Coverage stopped in Active jobs.','AbortError');abort?.();}});
  const timeline=[];
  try {
    abort=()=>job.release();
    signal?.addEventListener('abort',abort,{once:true});
    const slots=await job.ready;
    signal?.removeEventListener('abort',abort);
    if(stopped||signal?.aborted||!slots){log('Stopped',{workers:0});throw stopped??signal.reason;}
    worker = new Worker(new URL('./coverage-worker.mjs', import.meta.url), { type: 'module' });
    return await new Promise((resolve, reject) => {
      abort = () => {log('Stopped');reject(stopped??signal.reason);};
      signal?.addEventListener('abort', abort, { once: true });
      worker.onerror = event => {log('Error');reject(new Error(event.message || 'Unable to start the coverage worker.'));};
      worker.onmessage = ({ data }) => {
        if (data.error) {log('Error',data.execution);reject(new Error(data.error));}
        else if (data.timeline) timeline.push(data.timeline);
        else if (data.packet) {
          try {
            receiver ??= coverageReceiver(input);
            receiver.append(data.packet);
          } catch(error) {log('Error');reject(error);}
        }
        else if ('tile' in data) onTile?.(data.tile);
        else if ('progress' in data) {job.progress(data.progress);onProgress?.(data.progress);}
        else {
          if(receiver) {
            if(receiver.cells.length!==receiver.count){log('Error');reject(Error('Incomplete coverage grid.'));return;}
            data.result.cells=receiver.cells;
          }
          if(timeline.length)attachCoverageTimeline(data.result,timeline);
          log('Completed',data.execution);resolve(data.result);
        }
      };
      worker.postMessage({input,compute:{...policy,workers:slots},tiles:!!onTile,preview});
    });
  } finally {
    signal?.removeEventListener('abort', abort);
    worker?.terminate();job.release();
  }
}

import {coverageCellGrid,coverageGridCount,validCoordinate,coverageFleet} from './definitions.mjs';
export {coverageGrid,coverageGridCount} from './definitions.mjs';

// A planning estimate, never an admission check. The number of passes isn't
// knowable in advance. Use a range of contact densities and include transient
// per-orbit state, worker transfers, retained cells and figure lookups.
export function coverageEstimate(input){
  const {grid,start,end,stepSeconds=60,sensitivity}=input;
  if(!grid)return null;
  const count=coverageGridCount(grid),seconds=(end-start)/1000;
  const assets=input.sensor?.members?.length??input.assetCount??input.records?.length;
  if(!count||!(seconds>0)||!(assets>0)||!(stepSeconds>0))return null;
  const refined=grid.mode==='refined'||count===1;
  const frames=Math.ceil(seconds/(refined?EVENT_STEP_MS/1000:stepSeconds));
  const pairs=assets*count;
  let checks=frames*pairs;
  if(sensitivity&&count>1){
    const step=refined?stepSeconds:stepSeconds<=300?stepSeconds*2:Math.round(stepSeconds/2);
    checks+=Math.ceil(seconds/step)*pairs;
    const spacing=Math.min(90,2*grid.spacing);
    if(spacing!==grid.spacing)checks+=coverageGridCount({...grid,spacing})*assets*frames;
  }
  const detail=!!(input.sensor||input.sensorId||input.assets||input.delivery);
  const chunk=coverageTimeStep(grid,stepSeconds,assets,input);
  const windows=Math.ceil((end-start)/chunk);
  const base=16*1024**2+Math.min(STATE_BUDGET,assets*frames*stateBytes(grid,input))+count*1024;
  const days=seconds/86400;
  const memory=rate=>base+pairs*(detail?240:16)+pairs*days*rate*
    (detail?640:refined?208:32);
  const low=memory(2),high=memory(10);
  const format=n=>n>=1024**3?(n/1024**3).toFixed(1)+' GiB':Math.ceil(n/1024**2)+' MiB';
  const large=high>=384*1024**2||checks>=1e9||refined&&pairs*days>=6000;
  const memoryLabel=format(low)===format(high)?format(high):format(low)+' – '+format(high);
  const label=count.toLocaleString()+' cells · '+assets.toLocaleString()+' assets · '+checks.toLocaleString()+' nominal checks';
  return {count,assets,checks,pairs,frames,low,high,memoryLabel,windows,large,refined,
    label:label+(windows>1&&count>1?' · '+windows.toLocaleString()+' time blocks':'')};
}

export function confirmCoverageRun(inputs,totalCases=inputs.length){
  const estimates=inputs.map(coverageEstimate).filter(Boolean);
  if(!estimates.length)return true;
  const peak=estimates.reduce((a,b)=>a.high>=b.high?a:b);
  const sampled=totalCases>inputs.length;
  const checks=Math.ceil(estimates.reduce((sum,e)=>sum+e.checks,0)*(totalCases/inputs.length));
  if(!sampled&&!estimates.some(e=>e.large)&&checks<1e9)return true;
  const dialog=document.createElement('dialog');
  dialog.className='coverage-cost';
  dialog.setAttribute('aria-labelledby','coverage-cost-heading');
  dialog.innerHTML='<form method="dialog"><h2 id="coverage-cost-heading">Run a large coverage study?</h2>'+
    '<strong></strong><p></p><p>This runs on this device. Actual memory varies with contact density. Very large studies may exhaust browser memory. You can stop the calculation and reuse saved tiles.</p>'+
    '<footer><button value="cancel" autofocus>Cancel</button><button value="run">Run anyway</button></footer></form>';
  dialog.querySelector('strong').textContent=(sampled?'Peak in '+inputs.length+' sampled cases':'Estimated working memory')+' · '+peak.memoryLabel;
  dialog.querySelector('p').textContent=estimates.length===1?peak.label:
    totalCases+' cases · '+checks.toLocaleString()+' nominal checks · largest '+(sampled?'sampled ':'')+'case '+peak.count.toLocaleString()+' cells';
  document.body.append(dialog);
  return new Promise(resolve=>{
    dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='run');};
    dialog.showModal();
  });
}

export function coverageProgress(){
  const start=performance.now();
  return ({completed,total,reused,name,engine,workers,block,blocks})=>{
    const elapsed=(performance.now()-start)/1000;
    const left=Math.ceil(elapsed*(total-completed)/completed);
    const eta=elapsed>1&&completed<total&&completed>=total*.02?
      ' · ~'+(left>=120?Math.ceil(left/60)+' min':left+' s')+' left in grid':'';
    return Math.floor(completed/total*100)+'%'+eta+' · '+completed.toLocaleString()+' / '+total.toLocaleString()+
      (blocks>1?' asset–cell blocks · time block '+block+'/'+blocks:' asset–cell pairs')+
      ' · '+reused.toLocaleString()+' reused · '+name+(engine?' · '+engine+(workers>1?' × '+workers:''):'');
  };
}

// Companion to packCoverageTile. The atlas and figures read scalar fields.
// Expand exact histories only for inspectors, interval metrics and exports.
// Own enumerable getters keep JSON and structuredClone report-compatible.
export function coverageReceiver({grid,records,start,end}){
  const layout=coverageCellGrid(grid),cells=[],ids=records.map(r=>r[0]);
  const duration=Math.round(end)-Math.round(start);
  const offset=Symbol('history');
  function append({first,count,data,histories,losses}){
    check(first===cells.length&&first+count<=layout.length,'Coverage tiles arrived out of order.');
    function read(i){
      const rows=[];
      for(let n=data[i++];n>0;n--)rows.push({start:data[i++],end:data[i++]});
      return rows;
    }
    const attributes={
      [offset]:{value:0},
      passCount:{get(){return data[this[offset]];}},
      coveredAt:{value(time){
        const first=this[offset]+1;
        let lo=0,hi=data[first-1];
        while(lo<hi){
          const mid=(lo+hi)>>>1;
          if(data[first+mid*2+1]<=time)lo=mid+1;else hi=mid;
        }
        return lo<data[first-1]&&data[first+lo*2]<=time;
      }},
      intervals:{enumerable:true,get(){return read(this[offset]);}},
      revisitsMs:{enumerable:true,get(){
        const i=this[offset],gaps=[];
        for(let j=1;j<data[i];j++)gaps.push(data[i+2*j+1]-data[i+2*j]);
        return gaps;
      }},
      contributors:{enumerable:true,get(){
        const rows=[];
        let i=this[offset];
        i+=1+2*data[i];
        for(let n=data[i++];n>0;n--){
          const id=ids[data[i++]];
          rows.push({id,intervals:read(i)});
          i+=1+2*data[i];
        }
        return rows;
      }},
    };
    let i=0;
    for(let j=0;j<count;j++){
      const cell=layout.at(first+j);
      cell.contactMs=data[i++];cell.coveragePct=spanPct(cell.contactMs,duration);
      cell.longestGapMs=data[i++];cell.maxSimultaneous=data[i++];
      const mean=data[i++];
      cell.meanRevisitMs=mean<0?null:mean;
      cell.stages={geometric:data[i++],attitude:data[i++],daylight:data[i++],lighting:cell.contactMs};
      const any=data[i++];
      if(any>=0)cell.anyGeometric=Boolean(any);
      cell.firstAccess=data[i]?data[i+1]:null;
      if(histories)cell.assetContacts=histories[j];
      if(losses?.[j])cell.stageLosses=losses[j];
      attributes[offset].value=i;
      Object.defineProperties(cell,attributes);
      cells.push(cell);
      i+=1+2*data[i];
      for(let n=data[i++];n>0;n--){i++;i+=1+2*data[i];}
    }
    check(i===data.length,'Incomplete coverage tile.');
  }
  return {cells,count:layout.length,append};
}

function settingsFor(input) {
  const { start, end, records, targets = [], mask = 0, halfCone = 90, attitude = 'nadir', daylight = 'any',
    lighting = 'any', grid = null, stepSeconds = 60, sensitivity = false } = input;
  check([start, end].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 8640000000000000)
    && end > start && Number.isSafeInteger(end-start), 'Choose a valid UTC window with the end after the start.');
  check(Array.isArray(records) && records.length >= 1, 'Select at least one satellite.');
  check(Array.isArray(targets) && (targets.length || grid), 'Choose a grid or one or more ground points.');
  check(Number.isFinite(mask) && mask >= 0 && mask < 90, 'Minimum elevation must be 0° to less than 90°.');
  check(input.inheritStationConstraints===undefined||typeof input.inheritStationConstraints==='boolean','Select a station constraint policy.');
  check(Number.isFinite(halfCone) && halfCone > 0 && halfCone <= 90, 'Sensor half-cone must be above 0° and at most 90°.');
  check(['track', 'nadir', 'solar', 'inertial'].includes(attitude), 'Unknown sensor pointing mode.');
  check(['any', 'day', 'night'].includes(daylight), 'Choose any, day or night at the target.');
  check(['any', 'sunlight', 'penumbra', 'eclipse'].includes(lighting), 'Choose a valid spacecraft lighting state.');
  check(Number.isInteger(stepSeconds) && stepSeconds >= 1 && stepSeconds <= 600, 'Use a sample step of 1 to 600 whole seconds.');
  check(grid?.mode === undefined || ['sampled', 'refined'].includes(grid.mode), 'Choose sampled or refined grid timing.');
  const { requiredCount = 1 } = input;
  if(input.sensorId!=null||input.sensor||input.assets){
    const s=input.sensor;
    check(s&&s.start<=start&&s.end>=end&&Array.isArray(s.nodes)&&Array.isArray(s.records)&&Array.isArray(s.targets),
      'Refresh the saved sensor and its parent before running coverage.');
    if(input.assets){
      check(Array.isArray(s.groups),'Refresh the saved coverage groups.');
      const expected=coverageFleet({records,lab:s},input);
      const included=new Set(expected.members.map(m=>m.recordId));
      check(expected.capacity===s.capacity&&Array.isArray(s.members)&&s.members.length===expected.members.length&&
        expected.members.every((row,i)=>['id','recordId','sensorId','chainId','key','name'].every(k=>row[k]===s.members[i]?.[k]))&&
        Array.isArray(s.requirements)&&s.requirements.length===expected.requirements.length&&
        expected.requirements.every(({name,ids},i)=>name===s.requirements[i]?.name&&JSON.stringify(ids)===JSON.stringify(s.requirements[i].ids))&&
        records.every(r=>included.has(r[0])),
        'Coverage assets differ from the frozen sensors, groups or spacecraft. Refresh the definition.');
    }else check(input.sensorId===s.id&&s.device?.kind==='sensor'&&records.length===1&&s.device.parent==='sat:'+records[0][0]&&!s.members,
      'Refresh the saved sensor and its parent before running coverage.');
  }
  check(Number.isInteger(requiredCount) && requiredCount >= 1 && requiredCount <= (input.assets?input.sensor.capacity:records.length),
    input.assets?'Choose a simultaneous count between 1 and '+input.sensor.capacity+'.':
      'Required simultaneous spacecraft must be a whole number between 1 and the selected spacecraft count.');
  if (requiredCount > 1||input.assets) check(new Set(records.map(row => row?.[0])).size === records.length,
    'Use distinct spacecraft IDs for simultaneous coverage.');
  return { mask, attitude, halfCone, daylight, lighting, stepSeconds, grid, sensitivity: !!sensitivity,
    ...deliveryInputs(input),
    ...(input.sensorId&&{sensorId:input.sensorId,sensor:input.sensor}),
    ...(input.assets&&{assets:input.assets,countBy:input.countBy??'spacecraft',sensor:input.sensor}),
    ...(input.inheritStationConstraints&&{inheritStationConstraints:true}),
    ...(end-start>7*DAY&&{extended:true}),
    ...(input.requiredCount === undefined ? {} : { requiredCount }) };
}

// Each input stream has disjoint [start, end) intervals. Apply all changes
// at one time together, so a handoff cannot add or remove a zero-length gap.
export function unionIntervals(intervals, requiredCount = 1) {
  const rows = [];
  if (requiredCount > 1) {
    const changes = new Map();
    for (const { start, end } of intervals) {
      changes.set(start, (changes.get(start) ?? 0) + 1);
      changes.set(end, (changes.get(end) ?? 0) - 1);
    }
    let active = 0, start;
    for (const time of [...changes.keys()].sort((a, b) => a - b)) {
      const next = active + changes.get(time);
      if (active < requiredCount && next >= requiredCount) start = time;
      if (active >= requiredCount && next < requiredCount) rows.push({ start, end: time });
      active = next;
    }
    return rows;
  }
  for (const row of [...intervals].sort((a, b) => a.start - b.start)) {
    const tail = rows.at(-1);
    if (tail && row.start <= tail.end) tail.end = Math.max(tail.end, row.end);
    else rows.push(plain(row));
  }
  return rows;
}

export function intersect(a, b) {
  const result = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i].start, b[j].start), end = Math.min(a[i].end, b[j].end);
    if (end > start) result.push({ start, end });
    if (a[i].end <= b[j].end) i++;
    else j++;
  }
  return result;
}

function streamsFor(contacts,key,stage) {
  const byId=new Map();
  for(const row of contacts)if(row[stage].length){
    const id=key(row);
    if(!byId.has(id))byId.set(id,[]);
    for(const w of row[stage])byId.get(id).push(w);
  }
  return [...byId].map(([id,rows])=>({id,intervals:unionIntervals(rows)}));
}

// First collapse contacts by voting unit, then apply k-of-N, then all
// mandatory assets. A mandatory group needs at least one of its members.
// A required camera cannot be replaced by a sibling on the same bus.
function qualify(rows,settings,stage='intervals') {
  const {sensor,requiredCount=1}=settings;
  const votes=sensor?.members?streamsFor(rows,r=>r.key,stage):rows.map(r=>({id:r.id,intervals:r[stage]}));
  // One sweep for both the k-of-N windows and the peak count. Group equal
  // timestamps before changing state so a handoff never creates a false gap.
  const starts=[],ends=[];
  for(const vote of votes)for(const w of vote.intervals){
    starts.push(w.start);ends.push(w.end);
  }
  starts.sort((a,b)=>a-b);ends.sort((a,b)=>a-b);
  let intervals=[],maxSimultaneous=0,opened;
  for(let a=0,b=0;b<ends.length;){
    const t=a<starts.length?Math.min(starts[a],ends[b]):ends[b];
    const previous=a-b;
    while(starts[a]===t)a++;
    while(ends[b]===t)b++;
    const active=a-b;
    maxSimultaneous=Math.max(maxSimultaneous,active);
    if(previous<requiredCount&&active>=requiredCount)opened=t;
    if(previous>=requiredCount&&active<requiredCount)intervals.push({start:opened,end:t});
  }
  for(const requirement of sensor?.requirements??[]){
    if(!intervals.length)break;
    const ids=new Set(requirement.ids);
    const eligible=rows.filter(r=>ids.has(r.assetId)).flatMap(r=>r[stage]);
    intervals=intersect(intervals,unionIntervals(eligible));
  }
  return {intervals,maxSimultaneous};
}
export const qualifiedContacts=(rows,settings)=>qualify(rows,settings).intervals;
export function coverageAvailability(satellites,settings) {
  const sources=satellites.filter(s=>s.start!=null);
  if(!settings.sensor?.members)return unionIntervals(sources,settings.requiredCount);
  const byId=new Map(sources.map(s=>[s.id,s]));
  return qualify(settings.sensor.members.map(m=>({key:m.key,assetId:m.id,
    intervals:byId.has(m.recordId)?[byId.get(m.recordId)]:[]})),settings).intervals;
}

export function coverageDiagnostics(site,settings,time,satellites=[]) {
  const active=spans=>spans?.some(w=>time>=w.start&&time<w.end);
  const members=settings.sensor?.members??[];
  const keys=new Set(),passing=new Set();
  const listed=members.length?members.map(m=>site.assetContacts.find(r=>r.assetId===m.id)??emptyContact(m.recordId,m)):
    site.assetContacts??site.contributors;
  const rows=listed.map(r=>{
    const member=members.find(m=>m.id===r.assetId),source=satellites.find(s=>s.id===r.id);
    const id=r.assetId??r.id,pass=!!active(r.intervals);
    if(pass){passing.add(id);keys.add(member?.key??id);}
    const rejection=r.pointing?.find(w=>time>=w.start&&time<w.end);
    const status=pass?'In contact':
      source&&(source.start==null||time<source.start||time>=source.end)?'No orbital data':
      rejection?phases[rejection.phase]:
      !r.geometric?'No contact':!active(r.geometric)?(site.stationLimits?.maxRangeKm?'Below elevation or outside station range':'Below elevation floor'):
      r.sensorAvailable&&!active(r.sensorAvailable)?'Outside sensor availability':
      r.available&&!active(r.available)?(member?.chainId?'Relay chain unavailable':'Outside sensor availability'):
      !active(r.attitude)?(r.sensorId?'Outside mounted field, range or mask':'Outside pointing cone'):
      !active(r.daylight)?'Target lighting':'Spacecraft lighting';
    return {id,recordId:r.id,name:member?.name??settings.sensor?.name??source?.name??id,status,active:pass};
  });
  const missing=(settings.sensor?.requirements??[]).filter(r=>!r.ids.some(id=>passing.has(id))).map(r=>r.name);
  const requiredCount=settings.requiredCount??1;
  return {count:keys.size,requiredCount,missing,met:keys.size>=requiredCount&&!missing.length,rows};
}

export function summarizeContacts(place, contacts, start, end, settings) {
  const {sensor}=settings;
  let rows=contacts;
  if(sensor?.members){
    const byId=new Map(contacts.map(row=>[row.assetId,row]));
    const sparse=place.areaKm2>0&&(settings.grid?.streamed||sensor.members.length>48);
    rows=sensor.members.filter(m=>!sparse||byId.has(m.id))
      .map(m=>({...byId.get(m.id)??emptyContact(m.recordId,m),key:m.key}));
  }else if(settings.sensorId&&!rows.length){
    rows=[emptyContact(sensor.device.parent.slice(4),{id:sensor.id,sensorId:sensor.id})];
  }
  const {intervals,maxSimultaneous}=qualify(rows,settings);
  const contactMs = total(intervals);
  const revisitsMs = [];
  let last = start, longestGapMs = 0;
  for (const interval of intervals) {
    const gap = interval.start - last;
    if (last > start) revisitsMs.push(gap);
    longestGapMs = Math.max(longestGapMs, gap);
    last = interval.end;
  }
  longestGapMs = Math.max(longestGapMs, end - last);
  const stages = {};
  // In the common open-cone case all four stages share a single contact
  // stream. Skip repeated group voting, sorting and union work when identical.
  for (const key of ['geometric','attitude','daylight']) {
    stages[key] = rows.every(row=>row[key]===row.intervals)
      ? contactMs : total(qualify(rows,settings,key).intervals);
  }
  stages.lighting = contactMs;
  const contributors=sensor?.members?streamsFor(rows,r=>r.id,'intervals'):
    rows.filter(row=>row.intervals.length).map(({id,intervals})=>({id,intervals}));
  // Store only reductions for plain assets that lost time to a filter.
  // Retaining the full geometric interval history on every grid cell would
  // duplicate the bulk of the tile. Without this sparse evidence an asset
  // with zero surviving intervals disappeared from the contributor trace.
  let stageLosses;
  if(!sensor)for(const row of rows){
    if(row.geometric===row.intervals||!row.geometric.length)continue;
    const geometry=total(row.geometric);
    if(geometry>total(row.intervals))(stageLosses??=[]).push([row.id,geometry,total(row.attitude),total(row.daylight)]);
  }
  return { ...place, intervals, contactMs, coveragePct: spanPct(contactMs, end - start),
    firstAccess: intervals[0]?.start ?? null, longestGapMs, revisitsMs,
    meanRevisitMs: revisitsMs.length ? revisitsMs.reduce((a, b) => a + b, 0) / revisitsMs.length : null,
    maxSimultaneous, stages, contributors,...(sensor&&{assetContacts:rows}),...(stageLosses&&{stageLosses}),
    ...(!sensor&&settings.requiredCount>1&&{anyGeometric:rows.some(r=>r.geometric.length>0)}) };
}
function emptyContact(id,member){
  return {id,assetId:member.id,...(member.sensorId&&{sensorId:member.sensorId}),
    geometric:[],available:[],attitude:[],daylight:[],intervals:[]};
}

function targetVectors(place, lib) {
  const latitude = place.latitude * RAD, longitude = place.longitude * RAD;
  const position = lib.geodeticToEcf({ latitude, longitude, height: place.heightKm });
  const cl = Math.cos(latitude);
  return { ...position, nx: cl * Math.cos(longitude), ny: cl * Math.sin(longitude), nz: Math.sin(latitude) };
}

function unit(x, y, z) {
  const length = Math.hypot(x, y, z);
  return { x: x / length, y: y / length, z: z / length };
}

function makeState(record, start, settings, lib, mounted) {
  const satrec = satelliteRecord(record, lib);
  const { attitude, daylight, halfCone } = settings;
  const steer = mounted||attitude === 'track' || (attitude === 'nadir' && halfCone === 90);
  const solar = !mounted&&attitude === 'solar' || daylight !== 'any';
  let inertial;
  if (!mounted&&attitude === 'inertial') {
    const p = stateAt(satrec, start, lib)?.position;
    check(p, 'Unable to establish the initial attitude for ' + record[1] + '.');
    inertial = unit(-p.x, -p.y, -p.z);
  }
  return time => {
    const jd = time / DAY + 2440587.5, rotation = lib.gstime(jd);
    const position = stateAt(satrec, time, lib, jd)?.position;
    check(position && Number.isFinite(position.x + position.y + position.z), 'Missing state for ' + record[1] + '.');
    const p = earthPosition(satrec,position,time,lib,rotation);
    const sun = solar ? earthPosition(satrec,geometricSun(time,lib),time,lib,rotation) : null;
    const axis = steer ? null : inertial ? earthPosition(satrec,inertial,time,lib,rotation)
      : attitude === 'solar' ? unit(sun.x - p.x, sun.y - p.y, sun.z - p.z) : unit(-p.x, -p.y, -p.z);
    return { p, axis, sun };
  };
}

function daylightMargin(target, sun, day) {
  const height = (sun.x - target.x) * target.nx + (sun.y - target.y) * target.ny + (sun.z - target.z) * target.nz;
  return day ? height : -height;
}

const pointMask=(place,settings)=>Math.max(settings.mask,place?.stationLimits?.mask??0);

// A single evaluator shares device commands, propagated states and relay
// interval sets. Resolve endpoint limits as in the Workbench graph.
function instrumentContext(sensor,records,lib){
  const objects=new Map(sensor.nodes.map(n=>{
    const row={...n,type:operations[n.op]?.type};
    if(n.op==='access'&&n.inheritConstraints){
      const limits=[n.params,...[n.refs.from,n.refs.to].map(k=>sensor.constraints?.[k]??{})];
      const ranges=limits.map(p=>p.maxRangeKm).filter(x=>x>0);
      row.params={...n.params,mask:Math.max(...limits.map(p=>p.mask??0)),maxRangeKm:ranges.length?Math.min(...ranges):0};
    }
    return [n.id,row];
  }));
  const project={start:sensor.start,end:sensor.end,epoch:sensor.epoch,records:[...records,...sensor.records],targets:sensor.targets,
    workspace:{constraints:sensor.constraints}};
  const e=createEvaluator({project,library:lib,objects});
  return {e,objects,targets:sensor.targets,authored:new Map(sensor.nodes.map(n=>[n.id,n]))};
}

// Replay the same Workbench axes used by the 3D beam. The commanded target
// stays fixed while each ground site's ray is tested against the moving field.
function mountedField({e,objects,targets,authored},id,record,lib){
  const device=objects.get(id)?.device,sat=satelliteRecord(record,lib);
  check(device?.kind==='sensor'&&device.parent==='sat:'+record[0],'Refresh the selected sensor and its spacecraft.');
  // Endpoint limits on the original steering target only constrain fixed
  // relay links. For a grid ray use the instrument's own saved limits.
  const cone=objects.get(id+'-cone'),visible=authored.get(id+'-visible');
  check(cone&&visible&&objects.has(id+'-axis'),'The selected sensor has an incomplete field or mount.');
  const profile=cone.params.shape==='custom'?pairedProfile(cone.params.profile,'field'):null;
  const horizon=objects.get(id+'-horizon');
  const horizonSite=horizon&&targets.find(t=>'point:'+t.id===device.target);
  const horizonVector=horizonSite&&targetVectors(horizonSite,lib);
  const horizonRows=horizonSite&&pairedProfile(horizon.params.profile,'horizon');
  const schedule=device.availability?e.intervalSets(device.availability).yes:null;
  const pointing=device.history?e.pointingWindows(id+'-ready'):null;
  let available=pointing?(schedule?intersect(schedule,pointing.ready):pointing.ready):schedule;
  const mechanism=objects.get(id+'-axis').params;
  if(scheduledDrive(mechanism)){
    const ready=e.intervalSets(id+'-drive-service').yes;
    available=available?intersect(available,ready):ready;
  }
  const blockers=mechanism.mountModel==='joints'?obstructions(mechanism.obstructions):[];
  const shape=cone.params.shape??'circle';
  const parameter=(n,key)=>{
    const source=n.refs['parameter-'+key],spec=operations[n.op].params.find(p=>p.key===key);
    const constant=n.params[key]??spec?.default;
    return t=>{
      const v=source?e.at(source,t):constant;
      if(!Number.isFinite(v)||v<(spec?.min??-Infinity)||v>(spec?.max??Infinity))
        throw Error('Invalid sensor '+key+' at '+new Date(t).toISOString()+'.');
      return v;
    };
  };
  const width=parameter(cone,'halfCone'),height=parameter(cone,'halfHeight');
  const mask=parameter(visible,'mask'),range=parameter(visible,'maxRangeKm');
  function basis(suffix,t,gmst){
    const v=e.at(id+suffix,t);
    if(!v&&device.history)return [0,0,0];
    if(!v)throw Error('Sensor pointing unavailable at '+new Date(t).toISOString()+'. Review the command, reference and tracked object.');
    const {x,y,z}=earthPosition(sat,{x:v[0],y:v[1],z:v[2]},t,lib,gmst);
    return [x,y,z];
  }
  function frame(t){
    const gmst=lib.gstime(t/DAY+2440587.5),config={shape,halfCone:width(t)};
    if(shape==='rectangle'||shape==='ellipse')config.halfHeight=height(t);
    const body=blockers.length?e.mountSample(id+'-axis',t)?.frame.map(([x,y,z])=>{
      const v=earthPosition(sat,{x,y,z},t,lib,gmst);return [v.x,v.y,v.z];
    }):null;
    return {body,z:basis('-axis',t,gmst),x:shape==='circle'?null:basis('-horizontal',t,gmst),config,
      floor:mask(t),range:range(t)};
  }
  function margin({z,x,config,floor,range,body},target,dx,dy,dz){
    if(!z[0]&&!z[1]&&!z[2])return -Infinity;
    const ray=[dx,dy,dz],length=Math.hypot(dx,dy,dz);
    let quality=x?fieldMargin(z,x,ray,config,profile):config.halfCone-angle(z,ray);
    if(quality==null||!length)return -Infinity;
    if(blockers.length){
      if(!body)return -Infinity;
      quality=Math.min(quality,rayMargin(blockers,resolve(body,ray))-1e-10);
    }
    if(range>0)quality=Math.min(quality,(range-length)/length/RAD);
    if(horizonVector&&Math.hypot(target.x-horizonVector.x,target.y-horizonVector.y,target.z-horizonVector.z)<1e-6){
      const lon=horizonSite.longitude*RAD,lat=horizonSite.latitude*RAD;
      const east=dx*Math.sin(lon)-dy*Math.cos(lon);
      const north=(dx*Math.cos(lon)+dy*Math.sin(lon))*Math.sin(lat)-dz*Math.cos(lat);
      floor=Math.max(floor,interpolateProfile(horizonRows,Math.atan2(east,north)/RAD));
    }
    if(floor>0){
      const up=-(dx*target.nx+dy*target.ny+dz*target.nz)/length;
      quality=Math.min(quality,Math.asin(Math.max(-1,Math.min(1,up)))/RAD-floor);
    }
    return quality;
  }
  // Store only the two directions and active limits in the raster. Reuse a
  // scratch record when testing cells, including large multi-day studies.
  function raster(count){
    const x=shape==='circle'?null:[0,0,0],z=[0,0,0],offset=x?10:6;
    const body=blockers.length?Array.from({length:3},()=>[0,0,0]):null;
    const stride=offset+(body?9:0);
    const saved=new Float64Array(stride*count),sample={x,z,body,config:{shape}};
    return {
      save(i,t){
        const v=frame(t),j=i*stride;
        if(v.body)for(let k=0;k<3;k++)saved.set(v.body[k],j+offset+3*k);
        saved.set(v.z,j);saved[j+3]=v.config.halfCone;saved[j+4]=v.floor;saved[j+5]=v.range;
        if(x){saved.set(v.x,j+6);saved[j+9]=v.config.halfHeight??0;}
      },
      inside(i,target,dx,dy,dz){
        const j=i*stride;
        z[0]=saved[j];z[1]=saved[j+1];z[2]=saved[j+2];
        sample.config.halfCone=saved[j+3];sample.floor=saved[j+4];sample.range=saved[j+5];
        if(x){x[0]=saved[j+6];x[1]=saved[j+7];x[2]=saved[j+8];sample.config.halfHeight=saved[j+9];}
        if(body)for(let k=0;k<9;k++)body[Math.floor(k/3)][k%3]=saved[j+offset+k];
        return margin(sample,target,dx,dy,dz)>=0;
      }
    };
  }
  return {frame,margin,available,raster,pointing};
}

function pointRows(orbit, place, settings, lib, start, end, report) {
  report ??= computeOrbitAnalysis(orbit.record, place, start, pointMask(place,settings), lib, end, settings);
  const fixed=targetVectors(place,lib);
  const moving=place.geometry?.kind==='route'?t=>{
    const current=locationAt(place,t);
    return current?targetVectors(current,lib):null;
  }:null;
  const geometric=stationWindows(orbit.record,place,report,lib);
  return restrictContacts(orbit, fixed, settings, lib, geometric,moving);
}

function contactRow(orbit,geometric,available,attitude,daylight,intervals) {
  if(!orbit.member)return {id:orbit.record[0],geometric,attitude,daylight,intervals};
  const {id:assetId,sensorId}=orbit.member;
  const status=orbit.field?.pointing;
  const pointing=status&&Object.entries(status).filter(([phase])=>phase!=='ready')
    .flatMap(([phase,windows])=>intersect(geometric,windows).map(w=>({...w,phase}))).sort((a,b)=>a.start-b.start);
  return {id:orbit.record[0],assetId,...(sensorId&&{sensorId}),geometric,
    ...(pointing?.length&&{pointing}),
    ...(orbit.member.chainId&&orbit.field?.available&&{sensorAvailable:intersect(geometric,orbit.field.available)}),
    available,attitude,daylight,intervals};
}
function restrictContacts(orbit, fixedTarget, settings, lib, geometric,moving) {
  const field=orbit.field;
  const free = !field&&(settings.attitude === 'track' || (settings.attitude === 'nadir' && settings.halfCone === 90));
  const spans=orbit.available?intersect(geometric,orbit.available):geometric;
  const halfAngle = settings.halfCone * RAD;
  const attitude = free ? spans : spans.flatMap(row => solveMaskIntervals(row.start, row.end, time => {
    const target=moving?moving(time):fixedTarget;
    if(!target)return -Infinity;
    const { p, axis } = orbit.state(time);
    const x = target.x - p.x, y = target.y - p.y, z = target.z - p.z;
    if(field)return field.margin(field.frame(time),target,x,y,z);
    // atan2 retains precision near the boresight for very small cone angles.
    const cross = Math.hypot(axis.y * z - axis.z * y, axis.z * x - axis.x * z, axis.x * y - axis.y * x);
    return halfAngle - Math.atan2(cross, axis.x * x + axis.y * y + axis.z * z);
  }));
  const daylight = settings.daylight === 'any' ? attitude : attitude.flatMap(row => solveMaskIntervals(row.start, row.end, time => {
    const target=moving?moving(time):fixedTarget;
    return target?daylightMargin(target, orbit.state(time).sun, settings.daylight === 'day'):-Infinity;
  }));
  const intervals = orbit.allowed ? intersect(daylight, orbit.allowed) : daylight;
  return contactRow(orbit,geometric,spans,attitude,daylight,intervals);
}

// Reuse the regular 10 s search samples across all observers. Evaluate SGP4
// (or the supplied trajectory) again at each candidate extremum and crossing,
// never interpolating positions between the regular samples.
function refinedOrbit(orbit, settings, lib, cache, runtime, maxMemo) {
  const { start, end } = orbit;
  const sine = Math.sin(settings.mask * RAD);
  const count = Math.ceil((end - start - 1) / EVENT_STEP_MS)+1;
  const prior=cache.get(orbit.record),positions = prior??new Float64Array(3 * count);
  if(!prior)for (let i = 0; i < count; i++) {
    const p = orbit.state(Math.min(end-1,start + i * EVENT_STEP_MS)).p;
    positions[3 * i] = p.x;
    positions[3 * i + 1] = p.y;
    positions[3 * i + 2] = p.z;
  }
  cache.set(orbit.record,positions);
  const spec=orbit.record[16];
  const bound=spec?.kind==='ideal'&&!spec.sequence&&['two-body','j2','j3'].includes(spec.propagator);
  // Many clipping and root searches evaluate the same off-grid UTC state.
  // Cache positions by exact millisecond. Never round or interpolate.
  const memo=maxMemo?new Map():null;
  function position(time){
    if(!memo)return orbit.state(time).p;
    const hit=memo.get(time);
    if(hit){runtime.stats.reusedStates++;return hit;}
    const p=orbit.state(time).p;
    if(memo.size<maxMemo)memo.set(time,p);
    return p;
  }
  function solve(target,anchors){
    // For free, bound Earth orbits, 14 km/s exceeds escape speed at the
    // surface. Add Earth rotation at this radius. |up − sin(mask)·range|
    // can change by at most (1+sin(mask)) times the displacement.
    const nearMask=bound?({time,elevation},dt)=>{
      const index=time===end-1?count-1:(time-start)/EVENT_STEP_MS;
      if(!Number.isInteger(index))return true;
      const j=3*index;
      const x=positions[j],y=positions[j+1],z=positions[j+2];
      const dx=x-target.x,dy=y-target.y,dz=z-target.z;
      const speed=14+.00008*Math.sqrt(x*x+y*y+z*z);
      return Math.abs(elevation)*Math.sqrt(dx*dx+dy*dy+dz*dz)<=speed*(1+sine)*dt/1000;
    }:undefined;
    const geometric = solveMaskIntervals(start, end, time => {
      const i = (time - start) / EVENT_STEP_MS;
      let x, y, z;
      if (Number.isInteger(i)) {
        x = positions[3 * i]; y = positions[3 * i + 1]; z = positions[3 * i + 2];
      } else if(time===end-1){
        x=positions[3*count-3];y=positions[3*count-2];z=positions[3*count-1];
      } else {
        ({ x, y, z } = position(time));
      }
      x -= target.x; y -= target.y; z -= target.z;
      const up = x * target.nx + y * target.ny + z * target.nz;
      return up / Math.sqrt(x * x + y * y + z * z) - sine;
    },EVENT_STEP_MS,anchors,nearMask);
    return geometric.length ? restrictContacts(orbit, target, settings, lib, geometric) : null;
  }
  const read=target=>solve(target);
  if(runtime)read.tile=targets=>runtime.tile({states:positions,count,stride:3,sine,refined:true},targets,read,solve);
  return read;
}

// Keep propagated states rather than propagating per grid cell. Store just
// the vectors the active constraints actually need in a contiguous buffer.
function rasterOrbit(orbit, settings, lib, cache, runtime) {
  const field=orbit.field;
  const sensor = !field&&settings.attitude !== 'track' && !(settings.attitude === 'nadir' && settings.halfCone === 90);
  const localSun = settings.daylight !== 'any';
  const stride = 3 + (sensor ? 3 : 0) + (localSun ? 3 : 0);
  const step = settings.stepSeconds * 1000;
  const count = Math.ceil((orbit.end - orbit.start) / step);
  const frames=field?.raster(count);
  const key=orbit.record[0]+'#'+stride,prior=cache.get(key);
  const states = prior??new Float64Array(count * stride);
  for (let i = 0; i < count; i++) {
    const start = orbit.start + i * step;
    const t=start+Math.floor(Math.min(orbit.end-start,step)/2);
    if(frames)frames.save(i,t);
    if(prior)continue;
    const { p, axis, sun } = orbit.state(t);
    let j = i * stride;
    states[j++] = p.x; states[j++] = p.y; states[j++] = p.z;
    if (sensor) { states[j++] = axis.x; states[j++] = axis.y; states[j++] = axis.z; }
    if (localSun) { states[j++] = sun.x; states[j++] = sun.y; states[j++] = sun.z; }
  }
  cache.set(key,states);
  const elevation = Math.sin(settings.mask * RAD), cosine = Math.cos(settings.halfCone * RAD);
  const day = settings.daylight === 'day' ? 1 : -1;
  const unrestricted = !frames && !sensor && !localSun;
  function unconstrainedRow(intervals) {
    if(!intervals)return null;
    const available=orbit.available?intersect(intervals,orbit.available):intervals;
    const passing=orbit.allowed?intersect(available,orbit.allowed):available;
    return contactRow(orbit,intervals,available,available,available,passing);
  }
  // Even the scalar reference need only allocate contact data after the
  // first visible sample. Retain the original stage test at each instant.
  function scalarContacts(target){
    let intervals,entered=-1;
    const {x,y,z,nx,ny,nz}=target;
    for(let i=0,j=0;i<count;i++,j+=3){
      const dx=states[j]-x,dy=states[j+1]-y,dz=states[j+2]-z;
      const up=dx*nx+dy*ny+dz*nz;
      const visible=up>=0&&up>=elevation*Math.sqrt(dx*dx+dy*dy+dz*dz);
      if(visible===(entered>=0))continue;
      if(visible)entered=i;
      else {
        (intervals??=[]).push({start:orbit.start+entered*step,end:orbit.start+i*step});
        entered=-1;
      }
    }
    if(entered>=0)(intervals??=[]).push({start:orbit.start+entered*step,end:orbit.end});
    return unconstrainedRow(intervals);
  }
  // The CPU visibility mask is exact. Decode only transitions between
  // samples, including runs spanning words, and avoid allocating three
  // identical sets of intervals for unconstrained spacecraft. GPU masks
  // are conservative: every candidate there still needs a double check.
  function maskedContacts(bits,offset){
    let intervals,entered,prior=0;
    for(let i=0;i<count;i+=32){
      const word=bits[offset++];
      let changes=word^((word<<1)|prior);
      while(changes){
        const bit=changes&-changes;
        const j=i+31-Math.clz32(bit);
        if(j>=count)break;
        const time=orbit.start+j*step;
        if(word&bit)entered=time;
        else (intervals??=[]).push({start:entered,end:time});
        changes&=changes-1;
      }
      prior=word>>>31;
    }
    if((bits[offset-1]>>>((count-1)&31))&1)(intervals??=[]).push({start:entered,end:orbit.end});
    return unconstrainedRow(intervals);
  }
  function stage(target, i) {
    let j = i * stride;
    const x = states[j++] - target.x, y = states[j++] - target.y, z = states[j++] - target.z;
    const up = x * target.nx + y * target.ny + z * target.nz;
    if (up < 0) return 0;
    const range = Math.sqrt(x * x + y * y + z * z);
    if (up < elevation * range) return 0;
    if(frames&&!frames.inside(i,target,-x,-y,-z))return 1;
    if (sensor && -(states[j++] * x + states[j++] * y + states[j++] * z) < cosine * range) return 1;
    if (localSun && day * ((states[j++] - target.x) * target.nx +
      (states[j++] - target.y) * target.ny + (states[j] - target.z) * target.nz) < 0) return 2;
    return 3;
  }
  function solve(target,bits,offset,gpu){
    if(unrestricted&&!gpu)return bits?maskedContacts(bits,offset):scalarContacts(target);
    // Skip empty visibility words before allocating any stage history.
    // Most short windows never reach a given center of a global grid.
    let first=0;
    if(bits){
      while(first<count&&!bits[offset]){first+=32;offset++;}
      if(first>=count)return null;
    }
    const rows = [[], [], []], entered = [0, 0, 0];
    let active = 0;
    function update(i,level){
      const time = i === count ? orbit.end : orbit.start + i * step;
      while (active < level) entered[active++] = time;
      while (active > level) {
        active--;
        rows[active].push({ start: entered[active], end: time });
      }
    }
    if(bits){
      let next=0,word=offset;
      for(let i=first;i<count;i+=32){
        let mask=bits[word++];
        while(mask){
          const j=i+31-Math.clz32(mask&-mask);
          if(j>=count)break;
          if(active&&next!==j)update(next,0);
          const level=stage(target,j);
          if(active!==level)update(j,level);
          next=j+1;mask&=mask-1;
        }
      }
      if(active)update(next,0);
    }else for(let i=0;i<=count;i++){
      const level=i===count?0:stage(target,i);
      if(active!==level)update(i,level);
    }
    if (!rows[0].length) return null;
    const [geometric,a,b]=rows;
    const available=orbit.available?intersect(geometric,orbit.available):geometric;
    const attitude=orbit.available?intersect(a,orbit.available):a;
    const daylight=orbit.available?intersect(b,orbit.available):b;
    const intervals = orbit.allowed ? intersect(daylight, orbit.allowed) : daylight;
    return contactRow(orbit,geometric,available,attitude,daylight,intervals);
  }
  const read=target=>solve(target);
  if(runtime)read.tile=targets=>runtime.tile({states,count,stride,sine:elevation,refined:false},targets,read,solve);
  return read;
}

function prepare(input) {
  check(Number.isFinite(input?.start) && Number.isFinite(input?.end), 'Choose a valid UTC window.');
  input = { ...input, start: Math.round(input.start), end: Math.round(input.end) };
  const settings = settingsFor(input);
  const { records, start, end } = input;
  for (const row of records) check(Array.isArray(row) && row[0] && row[1] && Number.isFinite(row[2]), 'Each spacecraft needs orbital elements and a UTC epoch.');
  const targets = (input.targets ?? []).map(({ latitude, longitude, heightKm = 0, label, stationLimits,geometry,environment }, i) => {
    check(validCoordinate(longitude, latitude) && Number.isFinite(heightKm), 'Check target coordinates and height in km.');
    const place={ label: String(label || 'Target ' + (i + 1)), latitude, longitude, heightKm };
    if(geometry)place.geometry=normalizeGeometry(geometry);
    if(environment)place.environment=normalizeEnvironment(environment);
    if(settings.inheritStationConstraints){
      const {mask,maxRangeKm}=stationLimits??{};
      check(Number.isFinite(mask)&&mask>=0&&mask<90&&Number.isFinite(maxRangeKm)&&maxRangeKm>=0,
        'Resolve the station elevation and range for '+place.label+' before running coverage.');
      place.stationLimits={mask,maxRangeKm};
      if(stationLimits.horizon)place.stationLimits.horizon=stationHorizon(place,stationLimits.horizon).settings;
    }
    return place;
  });
  const cells = settings.grid ? coverageCellGrid(settings.grid) : [];
  if (settings.grid) {
    check(cells.length, 'No grid centers are inside the polygon. Use finer spacing or a larger region.');
    const { spacing, polygon, mode,regionId,streamed } = settings.grid;
    if(regionId){
      const region=input.regionTarget;
      check(region?.id===regionId&&region.geometry?.kind==='area'&&polygon?.length===region.geometry.vertices.length&&
        polygon.every(([x,y],i)=>region.geometry.vertices[i][0]===x&&region.geometry.vertices[i][1]===y),'Refresh the linked area boundary.');
      settings.regionTarget=region;
    }
    settings.grid = { spacing, ...(polygon == null ? {} : { polygon: polygon.map(([x, y]) => [x, y]) }),
      ...(regionId&&{regionId}),...(streamed&&{streamed:true}),
      ...(mode === undefined ? {} : { mode }) };
  }
  return { records, targets, start, end, settings, cells };
}

export function validateCoverage(input) {
  const { records, targets, start, end, settings } = prepare(input);
  return { records, targets, start, end, ...settings };
}

// Preserve center order and area weights as tiles arrive. Resolution checks
// need only the mean, so they never accumulate another full result or timeline.
export function coverageAccumulator(start, end, weightSum, meanOnly=false, onTimeline) {
  // One map per hour avoids a single giant hash table for years of
  // millisecond events. Release it before sorting the next hour.
  const bins=new Map();
  function delta(time,change){
    const key=Math.floor((time-start)/3600000);
    let bin=bins.get(key);
    if(!bin)bins.set(key,bin=new Map());
    bin.set(time,(bin.get(time)??0)+change);
  }
  if(!meanOnly){delta(start,0);delta(end,0);}
  let mean = 0;
  function add(row) {
    const weight = (row.areaKm2 || 1) / weightSum;
    mean += row.coveragePct * weight;
    if (meanOnly) return;
    for (const item of row.intervals) {
      delta(item.start,weight);
      delta(item.end,-weight);
    }
  }
  function finish(){
    let value = 0;
    const series = meanOnly||onTimeline?null:[];
    let chunk,used=0;
    for(const key of [...bins.keys()].sort((a,b)=>a-b)){
      const bin=bins.get(key);
      bins.delete(key);
      const times=Float64Array.from(bin.keys()).sort();
      for(const time of times){
        value+=bin.get(time);
        const coveragePct=constrain(100*value);
        if(onTimeline){
          chunk??=new Float64Array(65536);
          chunk[used++]=time;chunk[used++]=coveragePct;
          if(used===chunk.length){onTimeline(chunk);chunk=null;used=0;}
        }else series.push({time,coveragePct});
      }
    }
    if(used)onTimeline(chunk.slice(0,used));
    return { meanCoveragePct: constrain(mean), series, areaKm2: weightSum };
  }
  return { add, finish };
}

// Preserve the public report format. A map doesn't need millions of
// timestamp objects. Expand only when a curve or full export requests them.
export function attachCoverageTimeline(result,chunks){
  let rows;
  Object.defineProperty(result,'series',{enumerable:true,configurable:true,get(){
    if(!rows){
      rows=[];
      for(const chunk of chunks){
        for(let i=0;i<chunk.length;i+=2)rows.push({time:chunk[i],coveragePct:chunk[i+1]});
      }
      chunks.length=0;
    }
    return rows;
  }});
}

function summary(rows, start, end) {
  const stats=coverageAccumulator(start,end,rows.reduce((sum,item)=>sum+(item.areaKm2||1),0));
  for (const row of rows) stats.add(row);
  const {meanCoveragePct,series}=stats.finish();
  return {meanCoveragePct,series};
}

export { summary as coverageSummary };

export const COVERAGE_PROVENANCE = Object.freeze({
  ...SCENARIO_PROVENANCE, propagator: 'Per spacecraft · see report sources', coverage: 'Nebula Space Systems · coverage v1',
  grid: 'Cell center, spherical strip area · R 6371 km', sampling: 'Grid midpoint · named targets and single cell use event refinement',
  constraints: 'Geometric elevation, circular sensor, target daylight, spacecraft light',
});

export function coverageProvenance(settings,records=[]) {
  const refined = settings.grid?.mode === 'refined';
  const earthFixed=earthFixedProvider(records);
  if (!refined && !(settings.requiredCount > 1) && earthFixed===COVERAGE_PROVENANCE.earthFixed && !settings.inheritStationConstraints&&!settings.sensor&&!settings.delivery) return COVERAGE_PROVENANCE;
  const result = { ...COVERAGE_PROVENANCE, earthFixed };
  if(settings.delivery)result.delivery='Store and forward v1 · common exposures, charge and storage, exclusive ground terminals, '+
    (settings.delivery.links?'link-specific modulation and signal delay':'no signal delay');
  if(settings.sensorId)result.constraints='Geometric elevation, mounted sensor field and availability, target daylight, spacecraft light · '+settings.sensorId;
  if(settings.assets)result.constraints='Elevation, individual fields, availability and relay gates, target daylight, spacecraft light · '+
    settings.sensor.members.length+' assets · '+settings.sensor.requirements.length+' required selections · distinct '+(settings.countBy==='sensor'?'sensors':'spacecraft');
  if (refined) result.sampling = 'Event refinement at every center and named target · 10 s brackets · 1 ms boundary search';
  if (settings.requiredCount > 1) result.constraints += ' · at least ' + settings.requiredCount + ' simultaneous '+(settings.assets?'contributors':'spacecraft');
  if(settings.inheritStationConstraints)result.constraints+=' · named targets also use station elevation and slant range limits';
  return result;
}

function satelliteSummary(row, record, duration) {
  const eclipses = row?.lighting.filter(i => i.light === 'eclipse') ?? [];
  return { id: record[0], name: record[1], epoch: record[2],
    start: row?.start ?? null, end: row?.end ?? null, missingMs: duration - (row ? row.end - row.start : 0),
    lighting: row?.lighting ?? [], eclipseMs: row?.eclipseMs ?? 0, sunlightMs: row?.sunlightMs ?? 0,
    penumbraMs: row?.penumbraMs ?? 0, longestEclipseMs: eclipses.reduce((m, i) => Math.max(m, i.end - i.start), 0) };
}

// Windows are an execution detail. Always cut on an original sample boundary,
// including for steps that do not divide a day. Only the final bin is short.
const STATE_BUDGET=128*1024**2;
function stateBytes(grid,settings){
  if(grid.mode==='refined')return 24;
  if(settings.sensor||settings.sensorId||settings.assets)return 224;
  const pointed=settings.attitude!=='track'&&((settings.attitude??'nadir')!=='nadir'||(settings.halfCone??90)!==90);
  return 24*(1+Number(pointed)+Number((settings.daylight??'any')!=='any'));
}
export function coverageTimeStep(grid,stepSeconds,assets=1,settings={}){
  const step=grid.mode==='refined'?EVENT_STEP_MS:stepSeconds*1000;
  const capacity=Math.max(1,Math.floor(STATE_BUDGET/(stateBytes(grid,settings)*assets))-1);
  return Math.min(capacity,65536,Math.floor(7*DAY/step))*step;
}
export function coverageTileSize(requested,assets,duration){
  // Limit temporary contact histories as both fleet and duration grow.
  return Math.min(requested,Math.max(32,Math.floor(8192/assets)),
    Math.max(1,Math.floor(65536*DAY/(assets*duration))));
}

// Stitch stages before voting or measuring gaps. A pass continuing across
// midnight or a window boundary must remain one pass. Never edit cached rows.
export function appendContactBlock(row,part){
  if(!part)return row;
  if(!row){
    row={...part};
    for(const key of Object.keys(row))if(Array.isArray(row[key]))row[key]=[];
  }
  for(const key of Object.keys(part)){
    if(!Array.isArray(part[key]))continue;
    const out=row[key]??=[];
    for(const item of part[key]){
      const last=out.at(-1);
      if(last&&last.end===item.start&&last.phase===item.phase)
        out[out.length-1]={...last,end:item.end};
      else out.push(item);
    }
  }
  return row;
}

// Share positions between mounts on a bus. Bound the working set even if
// the full trajectory cannot fit. A missed window can be rebuilt exactly.
export function gridReaders(orbits,settings,lib,runtime){
  const refined=settings.grid.mode==='refined',solver=refined?refinedOrbit:rasterOrbit;
  const span=coverageTimeStep(settings.grid,settings.stepSeconds,orbits.length,settings);
  const step=refined?EVENT_STEP_MS:settings.stepSeconds*1000;
  const weight=stateBytes(settings.grid,settings);
  const windows=new Map();
  let last;
  const frames=Math.ceil(Math.min(span,Math.max(...orbits.map(o=>o.end-o.start)))/step)+1;
  const slots=Math.max(1,Math.floor(STATE_BUDGET/(weight*frames*orbits.length)));
  const blocks=Math.max(...orbits.map(o=>Math.ceil((o.end-o.start)/span)));
  const maxMemo=runtime&&runtime.settings.engine!=='js'?Math.floor(runtime.settings.stateCache/(orbits.length*Math.min(blocks,slots))):0;
  return orbits.map((orbit,index)=>{
    const parts=Math.ceil((orbit.end-orbit.start)/span);
    function range(i){
      const start=orbit.start+i*span;
      return {start,end:Math.min(orbit.end,start+span)};
    }
    function get(i){
      let window=windows.get(i);
      if(!window){
        // Keep the leading windows hot instead of evicting every window
        // on each new spatial tile when the scan is larger than the budget.
        if(windows.size>=slots)windows.delete(last);
        windows.set(i,window={cache:new Map(),readers:[]});
        last=i;
      }
      if(window.readers[index])return window.readers[index];
      const part=parts===1?orbit:Object.assign(Object.create(orbit),range(i));
      return window.readers[index]=solver(part,settings,lib,window.cache,runtime,maxMemo);
    }
    function tile(targets,i){
      const reader=get(i);
      return reader.tile?.(targets)??targets.map(reader);
    }
    const one=target=>{
      if(parts===1)return get(0)(target);
      let row=null;
      for(let i=0;i<parts;i++)row=appendContactBlock(row,get(i)(target));
      return row;
    };
    one.parts=parts;
    one.range=range;
    one.block=(i,target)=>get(i)(target);
    one.tile=(targets,block)=>{
      if(block!==undefined||parts===1)return tile(targets,block??0);
      const rows=targets.map(()=>null);
      for(let i=0;i<parts;i++){
        const next=tile(targets,i);
        for(let j=0;j<rows.length;j++)rows[j]=appendContactBlock(rows[j],next[j]);
      }
      return rows;
    };
    return one;
  });
}
export {targetVectors};
// A synchronous calculation can call coverage indirectly through computed
// fields, chains or an optimizer. Scope the policy to this one worker call.
// Never retain an active solver across an await or modify a scenario definition.
let session;
export function withCoverageRuntime(runtime,calculate){
  const previous=session;
  session=runtime;
  try{return calculate();}finally{session=previous;}
}
export async function workerRuntime(project,policy){
  if(policy&&project?.coverageDefinitions?.some(d=>d.settings?.grid))return runtimeFor(policy);
}
export function workerReport(runtime,kind,started){
  if(!runtime?.stats.pairs)return;
  const stats=runtime.take();
  return {...stats,kind,status:'Completed',elapsedMs:performance.now()-started,workers:1,
    requested:runtime.settings.engine,engine:executionLabel(stats),policy:runtime.settings};
}
export function coverageBatch(orbits,settings,lib){
  const runtime=session;
  const readers=gridReaders(orbits,settings,lib,runtime);
  const audit=runtime?.settings.verify&&gridReaders(orbits,settings,lib);
  return sites=>{
    const vectors=sites.map(site=>targetVectors(site,lib));
    const rows=vectors.map(()=>[]);
    for(const [i,read] of readers.entries()){
      const values=read.tile(vectors);
      if(runtime){
        runtime.stats.pairs+=vectors.length;
        if(audit){
          const reference=vectors.map(audit[i]);
          if(JSON.stringify(reference)!==JSON.stringify(values))
            throw Error('Exact grid comparison failed. Select JavaScript reference before repeating the job.');
          runtime.stats.auditPairs+=vectors.length;
        }
      }
      for(const [j,v] of values.entries())if(v)rows[j].push(v);
    }
    return rows;
  };
}
export function gridAssembler(settings,start,end){
  return (place,contributions)=>summarizeContacts(place,contributions,start,end,settings);
}
export function computeGrid({grid, orbits, settings, lib, start, end, progress}) {
  if (!grid.length) return [];
  const assemble=gridAssembler(settings,start,end);
  if(grid.length>1&&(session||end-start>coverageTimeStep(settings.grid,settings.stepSeconds,orbits.length,settings))){
    const batch=coverageBatch(orbits,settings,lib);
    const size=coverageTileSize(session?.settings.tileSize??512,orbits.length,end-start);
    const result=[];
    for(let i=0;i<grid.length;i+=size){
      progress(i/grid.length);
      const places=grid.slice(i,i+size),rows=batch(places);
      for(let j=0;j<rows.length;j++)result.push(assemble(places[j],rows[j]));
    }
    return result;
  }
  const lookup = grid.length === 1 ? [] : gridReaders(orbits,settings,lib);
  return grid.map((place, i) => {
    if (i % Math.max(1, Math.floor(grid.length / 100)) === 0) progress(i / grid.length);
    const vectors = targetVectors(place, lib);
    const contributions = grid.length === 1 ? orbits.map(orbit => pointRows(orbit, place, settings, lib, start, end))
      : lookup.map(read => read(vectors)).filter(Boolean);
    return assemble(place,contributions);
  });
}

// Same points and orbital inputs, varying the time step and spatial spacing
// independently. A coarse center grid can miss a very small region entirely.
function* compareResolution(grid, orbits, settings, lib, start, end, baseline, progress, warnings) {
  const refined = settings.grid.mode === 'refined';
  const stepSeconds = refined ? settings.stepSeconds
    : settings.stepSeconds <= 300 ? settings.stepSeconds * 2 : Math.round(settings.stepSeconds / 2);
  const timed = { ...settings, stepSeconds, grid: { ...settings.grid, mode: 'sampled' } };
  const atStep = yield {grid,orbits,settings:timed,lib,start,end,progress:t=>progress(t/2),test:'step'};
  const timeMean = (atStep.stats ?? summary(atStep, start, end)).meanCoveragePct;
  const spacing = Math.min(90, settings.grid.spacing * 2);
  const spatialSettings={...settings,grid:{...settings.grid,spacing}};
  const spatial = coverageCellGrid(spatialSettings.grid);
  let spaceMean = null;
  if (spatial.length && spacing !== settings.grid.spacing) {
    const atSpacing = yield {grid:spatial,orbits,settings:spatialSettings,lib,start,end,progress:t=>progress(.5+t/2),test:'spacing'};
    spaceMean = (atSpacing.stats ?? summary(atSpacing, start, end)).meanCoveragePct;
  } else warnings.push('There is no coarser grid with centers in this region.');
  return { stepSeconds: timed.stepSeconds, meanCoveragePct: timeMean, deltaPct: timeMean - baseline,
    spacing: spaceMean === null ? null : spacing, spatialMeanCoveragePct: spaceMean,
    spatialDeltaPct: spaceMean === null ? null : spaceMean - baseline };
}

// The worker can persist and resume individual tiles. In-memory study
// evaluations drive the same plan synchronously with no database dependency.
export function* coveragePlan(input, lib, progress = () => {}) {
  const { records, targets, start, end, settings, cells: grid } = prepare(input);
  const duration = end - start;
  const orbits = [], satellites = [], warnings = [];
  for(const p of targets){
    if(p.geometry?.kind==='route'&&(p.geometry.vertices[0][3]>start||p.geometry.vertices.at(-1)[3]<end))
      warnings.push(p.label+' has missing route data outside its waypoint times.');
    if(p.geometry?.gaps?.length)warnings.push(p.label+' has '+p.geometry.gaps.length+' declared route data gaps. No access during gaps.');
    if(p.environment&&(p.environment.start>start||p.environment.end<end))
      warnings.push(p.label+' has environmental data for only part of the study. No current imagery is substituted.');
  }
  const rows = targets.map(() => []);
  const byBus=new Map();
  for(const member of settings.sensor?.members??[]){
    if(!byBus.has(member.recordId))byBus.set(member.recordId,[]);
    byBus.get(member.recordId).push(member);
  }
  const context=settings.sensor&&instrumentContext(settings.sensor,records,lib);
  const exactShare = !grid.length ? 1 : .35;
  progress(0);
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    const bounds = trajectoryBounds(record);
    if (Math.min(end, bounds.end) <= Math.max(start, bounds.analysisStart)) {
      satellites.push(satelliteSummary(null, record, duration));
      warnings.push(record[1] + ' has no post-insertion orbital data during this window.');
      continue;
    }
    const first = computeOrbitAnalysis(record, targets[0] ?? grid[0], start, pointMask(targets[0],settings), lib, end, settings);
    const satellite = satelliteSummary(first, record, duration);
    satellites.push(satellite);
    if (satellite.missingMs) warnings.push(record[1] + ' contributes only during its post-insertion data interval.');
    const members=byBus.get(record[0])??
      [settings.sensorId?{id:settings.sensorId,sensorId:settings.sensorId}:null];
    const allowed=settings.lighting === 'any' ? null : first.lighting.filter(row => row.light === settings.lighting);
    const states=new Map();
    const singleBus=members.map(member=>{
      let field,available;
      const mounted=!!member?.sensorId;
      // A restored grid may never need this mount or relay calculation.
      // Defer the histories, keeping one state reader per pointing mode.
      return {record,member,allowed,start:first.start,end:first.end,
        get field(){return mounted?(field??=mountedField(context,member.sensorId,record,lib)):null;},
        get available(){
          if(available!==undefined)return available;
          available=this.field?.available??null;
          if(member?.chainId){
            const relay=context.e.intervalSets(member.chainId).yes;
            available=available?intersect(available,relay):relay;
          }
          return available;
        },
        state(t){
          if(!states.has(mounted))states.set(mounted,makeState(record,first.start,settings,lib,mounted));
          return states.get(mounted)(t);
        }};
    });
    orbits.push(...singleBus);
    for (let j = 0; j < targets.length; j++) {
      const report=j===0?first:computeOrbitAnalysis(record,targets[j],start,pointMask(targets[j],settings),lib,end,settings);
      for(const orbit of singleBus)rows[j].push(pointRows(orbit, targets[j], settings, lib, start, end, report));
      progress(exactShare * (i + (j + 1) / targets.length) / records.length);
    }
    if (!targets.length) progress(exactShare * (i + 1) / records.length);
  }
  check(orbits.length, 'No satellite has orbital data in this window. Choose a time after insertion.');
  const points = targets.map((target, i) => summarizeContacts({ ...target, areaKm2: 0 }, rows[i], start, end, settings));
  const sense = settings.sensitivity && grid.length > 1;
  const solved = yield {grid,orbits,settings,lib,start,end,progress:t=>progress(exactShare+t*(sense ? .35 : .65))};
  const cells = solved.stats ? [] : solved;
  const areaKm2 = solved.stats?.areaKm2 ?? cells.reduce((s, c) => s + c.areaKm2, 0);
  const { meanCoveragePct, series } = solved.stats ?? summary(cells.length ? cells : points, start, end);
  const sensitivity = sense ? (yield* compareResolution(grid, orbits, settings, lib, start, end,
    meanCoveragePct, t => progress(.7 + t * .3), warnings)) : null;
  if (settings.sensitivity && !sense) warnings.push('Named targets and single-cell studies use precise event times. Sensitivity needs multiple cells.');
  const missingMs = duration - total(coverageAvailability(satellites,settings));
  if (missingMs && settings.requiredCount > 1) warnings.push('Some times lack enough spacecraft with orbital data to meet the simultaneous requirement.');
  progress(1);
  const provenance=coverageProvenance(settings,records);
  const result={ start, end, settings, provenance, targets: points, satellites, cells, areaKm2,
    meanCoveragePct, series, sensitivity, missingMs, warnings };
  applyDelivery(result,records,lib);
  return result;
}

export function computeCoverage(input,lib,progress){
  const plan=coveragePlan(input,lib,progress);
  let next=plan.next();
  while(!next.done)next=plan.next(computeGrid(next.value));
  return next.value;
}

function matchRows(a, b) {
  function key(row) {
    const lon = Math.abs(row.latitude) === 90 ? 0 : row.longitude === 180 ? -180 : row.longitude;
    return [row.latitude, lon, row.heightKm ?? 0, row.west, row.east, row.south, row.north].join('/');
  }
  const index = new Map(), unmatched = new Set();
  b.forEach((row, i) => {
    const identity = key(row);
    if (!index.has(identity)) index.set(identity, []);
    index.get(identity).push(i);
    unmatched.add(i);
  });
  const pairs = a.map(row => {
    const indexB = index.get(key(row))?.shift() ?? null;
    unmatched.delete(indexB);
    const other = indexB === null ? null : b[indexB];
    return { ...row, indexB, deltaPct: other ? other.coveragePct - row.coveragePct : null,
      deltaMs: other ? other.contactMs - row.contactMs : null };
  });
  return { pairs, unmatched: [...unmatched] };
}

export function compareCoverage(a, b) {
  const cells = matchRows(a.cells, b.cells);
  const targets = matchRows(a.targets, b.targets);
  return { deltaPct: b.meanCoveragePct - a.meanCoveragePct, cells: cells.pairs, targets: targets.pairs,
    onlyCellsB: cells.unmatched, onlyTargetsB: targets.unmatched };
}
