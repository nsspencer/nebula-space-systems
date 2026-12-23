import { DEFAULT_FILTERS, ORBITS, TRAIL_SECONDS, TRAIL_STEPS, TYPES, matchesFilters, distantEpoch } from './display.mjs';
import { bodyProfile,profileAt,heldProfile } from './mission-sequence.mjs';
import {constraintReader,planTransitions,transitionCommand,verifyConstraints} from './attitude-transition.mjs';
import {assessPointing,selectedAt,applyProtection} from './attitude-schedule.mjs';
import {compileProgram,protectionController,programmedAxes,historySample,telemetry,estimateOf,attitudeError} from './attitude-program.mjs';
import { slewPath } from './attitude-history.mjs';
import { attitudeAxes,norm,scale,sub } from './component-math.mjs';
import { attachTrajectory, idealState, sampledState } from './trajectory.mjs';
import { bodyVectors,sunVector,solarSight, solarIllumination, hasEarthOrientation, temeToEarthFixed } from './forces.mjs';
export { solarIllumination };

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const DAY = 86400000;
const EARTH_RADIUS = 6378.137;
const EARTH_ROTATION = 7.292115e-5;

const sunKnots = new Map();
function solarKnot(time) {
  if (sunKnots.has(time)) return sunKnots.get(time);
  const v = sunVector(time);
  if (sunKnots.size >= 2048) sunKnots.delete(sunKnots.keys().next().value);
  sunKnots.set(time, v);
  return v;
}

// The Sun moves slowly in TEME. Interpolate there, before Earth rotation,
// so an event search or a constellation needs only two vectors per minute.
export function geometricSun(time, library) {
  const step = 60000, t = Math.floor(time / step)*step;
  const a = solarKnot(t), b = solarKnot(t+step), u = (time-t)/step;
  return {x:a.x+u*(b.x-a.x), y:a.y+u*(b.y-a.y), z:a.z+u*(b.z-a.z)};
}

// Validate points from the map, the location dialog and older browser storage
// before passing them to either the sky worker or the orbital renderer.
export function normalizeObserver(value) {
  const { latitude, longitude, heightKm = 0, timeZone } = value ?? {};
  const label = typeof value?.label === 'string' ? value.label.trim().slice(0, 60) : '';
  if (!label) throw new RangeError('Enter a place name.');
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) throw new RangeError('Latitude must be between −90° and 90°.');
  if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) throw new RangeError('Longitude must be between −180° and 180°.');
  if (!Number.isFinite(heightKm)) throw new RangeError('Enter a valid observer height.');
  const point = { label, latitude, longitude, heightKm };
  if (timeZone) {
    if (typeof timeZone !== 'string') throw new RangeError('Enter a valid time zone.');
    point.timeZone = new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
  }
  return point;
}

// A physical trajectory and a slew integrator remain private to each orbit.
// Only immutable schedules are shared, keyed by complete input and library.
const planSources=new WeakMap(),planPools=new WeakMap();
function scheduleCache(orbit,library){
  const source=planSources.get(orbit);
  if(!source||!library)return null;
  const key=JSON.stringify(source);
  const budget=16*1024*1024;
  if(key.length*2>budget)return null;
  if(!planPools.has(library))planPools.set(library,{bytes:0,plans:new Map()});
  const pool=planPools.get(library),plans=pool.plans;
  const hit=plans.get(key);
  if(hit){plans.delete(key);plans.set(key,hit);}
  function save(plan,route){
    let bytes=key.length*2+1024;
    // Bound nested legs, phase coefficients and hold triads as well as
    // contact rows. Shared references (e.g. a data series) count once.
    const seen=new Set();
    function visit(obj){
      if(bytes>budget||!obj||typeof obj!=='object'||seen.has(obj))return;
      seen.add(obj);
      bytes+=Array.isArray(obj)?64+obj.length*12:96+Object.keys(obj).length*32;
      for(const k in obj){
        if(bytes>budget)break;
        const x=obj[k];
        if(typeof x==='string')bytes+=x.length*2;
        else if(typeof x==='object')visit(x);
      }
    }
    visit(plan);visit(route);
    if(bytes>budget)return;
    for(const obj of seen)Object.freeze(obj);
    if(plans.has(key))pool.bytes-=plans.get(key).bytes;
    while(pool.bytes+bytes>budget){
      const first=plans.keys().next().value;
      pool.bytes-=plans.get(first).bytes;plans.delete(first);
    }
    pool.bytes+=bytes;
    plans.set(key,{plan,route,bytes});
  }
  return {plan:hit?.plan,route:hit?.route,save};
}
// Keep a private copy so callers can export or transfer an entire run without
// detaching the motion buffers of another window. Skip oversized histories.
const coupledPools=new WeakMap();
function coupledRun(record,library,compute,progress){
  if(!coupledPools.has(library))coupledPools.set(library,{bytes:0,runs:new Map()});
  const pool=coupledPools.get(library),key=JSON.stringify(record),hit=pool.runs.get(key);
  if(hit){
    pool.runs.delete(key);pool.runs.set(key,hit);
    progress?.(1);
    return structuredClone(hit.result);
  }
  const result=compute(),budget=48*1024*1024;
  const bytes=key.length*2+result.rotation.pages.reduce((v,p)=>v+p.byteLength,0)+result.rows.length*2400+result.safety.length*300+8192;
  if(bytes<=budget){
    while(pool.bytes+bytes>budget){
      const first=pool.runs.keys().next().value;
      pool.bytes-=pool.runs.get(first).bytes;pool.runs.delete(first);
    }
    pool.runs.set(key,{bytes,result:structuredClone(result)});pool.bytes+=bytes;
  }
  return result;
}
export function satelliteRecord(record, library, onProgress) {
  const orbit=typeof onProgress==='function'&&record[16]?.kind==='ideal'?
    attachTrajectory(record,undefined,undefined,onProgress):makeOrbit(record,library);
  if(record[16]?.attitudeProgram?.schedule||record[16]?.attitudeProgram?.dynamics)planSources.set(orbit,record);
  return orbit;
}
function makeOrbit(record, library) {
  const [id, name, epoch, motion, eccentricity, inclination, raan, perigee, anomaly, bstar, ndot, nddot] = record;
  if (['ideal', 'ephemeris'].includes(record[16]?.kind)) return attachTrajectory(record);
  const satrec = typeof motion === 'string' ? library.twoline2satrec(motion, eccentricity)
    : library.json2satrec({ NORAD_CAT_ID: id, OBJECT_NAME: name, EPOCH: new Date(epoch).toISOString(), MEAN_MOTION: motion,
    ECCENTRICITY: eccentricity, INCLINATION: inclination, RA_OF_ASC_NODE: raan, ARG_OF_PERICENTER: perigee,
    MEAN_ANOMALY: anomaly, BSTAR: bstar, MEAN_MOTION_DOT: ndot, MEAN_MOTION_DDOT: nddot });
  return record[16] ? attachTrajectory(record, satrec) : satrec;
}

// One state convention for analysis and all projections. Callers sampling
// the whole live catalog can supply a single Julian date per step.
export function stateAt(satrec, time, library, julian = time / DAY + 2440587.5) {
  if (satrec.custom) {
    if (time < satrec.bounds.start || time > satrec.bounds.end) return null;
    const { kind, samples, insertion } = satrec.custom;
    if (kind === 'ephemeris' || (samples && time < insertion)) return sampledState(samples, time);
    if (kind === 'ideal') return idealState(satrec, time);
  }
  return library.sgp4(satrec, (julian - satrec.jdsatepoch) * 1440);
}

// Keep sub-millisecond offsets for event refinement and the marker shown
// at the event. The high-throughput Live batch still shares its Julian date.
export function eventStateAt(orbit,time,library){
  return orbit.custom?stateAt(orbit,time,library):
    library.sgp4(orbit,(time-(orbit.jdsatepoch-2440587.5)*DAY)/60000);
}

export function project(azimuth, elevation) {
  const r = 1 - elevation / (Math.PI / 2);
  return [Math.sin(azimuth) * r, -Math.cos(azimuth) * r];
}

export function celestialBodies(observer, time, astronomy) {
  const date = new Date(time);
  const site = new astronomy.Observer(observer.latitude, observer.longitude, (observer.heightKm ?? 0) * 1000);
  return [astronomy.Body.Sun, astronomy.Body.Moon].map(name => {
    const equatorial = astronomy.Equator(name, date, site, true, true);
    const { azimuth, altitude: elevation } = astronomy.Horizon(date, site, equatorial.ra, equatorial.dec);
    const [x, y] = project(azimuth * RAD, Math.max(0, elevation) * RAD);
    return { name, azimuth, elevation, x, y };
  });
}

export function solarDirection(time, library, astronomy) {
  const date = new Date(time);
  const equatorial = astronomy.RotateVector(astronomy.Rotation_EQJ_EQD(date), astronomy.GeoVector(astronomy.Body.Sun, date, true));
  return library.eciToEcf(equatorial, astronomy.SiderealTime(date) * TAU / 24);
}

// Bracket the moving Sun in Earth-fixed coordinates. At this cadence the
// short chord and the solar arc are indistinguishable at display resolution.
export function solarTimeline(library, astronomy) {
  const step = 10000;
  let start, a, b;
  return time => {
    const key = Math.floor(time / step) * step;
    if (key !== start) {
      a = key === start + step ? b : solarDirection(key, library, astronomy);
      b = solarDirection(key + step, library, astronomy);
      start = key;
    }
    const t = (time - start) / step;
    return { x: blend(a.x, b.x, t), y: blend(a.y, b.y, t), z: blend(a.z, b.z, t) };
  };
}

const busPaths=new WeakMap();
// One replayable history per orbit. Positions-only workloads never compile it.
function createBus(orbit,library,progress){
  const spec=orbit.custom??{},law=bodyProfile(spec.attitude);
  const epoch=Math.max(orbit.bounds?.analysisStart??-Infinity,orbit.epoch??((orbit.jdsatepoch-2440587.5)*DAY));
  const start=Math.max(orbit.bounds?.analysisStart??-Infinity,spec.busEpoch??epoch);
  const peers=new Map();
  function propagate(peer,time){
    if(!peers.has(peer))peers.set(peer,satelliteRecord(peer,library));
    const other=peers.get(peer);
    if(time<other.bounds?.analysisStart||time>other.bounds?.end)return null;
    return stateAt(other,time,library);
  }
  const readState=t=>stateAt(orbit,t,library);
  const dynamics=spec.attitudeProgram?.dynamics,slew=spec.attitudeProgram?.schedule?.slew;
  const timing=dynamics ? .2 : 1,selection=slew?timing*.4:timing;
  const cache=spec.attitudeProgram?.schedule&&scheduleCache(orbit,library);
  const program=spec.attitudeProgram&&compileProgram(spec.attitudeProgram,epoch,spec.forces,library,geometricSun,spec.attitudeBindings,propagate,{
    vehicle:spec,solarReference:spec.solarReference,cachedPlan:cache?.plan,inputs:spec.attitudeInputs,bounds:orbit.bounds,state:readState,segments:orbit.mission?.segments,progress:f=>progress?.(selection*f)
  });
  if(program?.plan&&cache&&!cache.plan&&!slew)cache.save(program.plan);
  if(cache?.plan)progress?.(selection);
  function nominal(time,state,planned){
    if(program){
      state??=stateAt(orbit,time,library);
      if(!state?.velocity)return null;
      const override=program.at(time,state,planned);
      if(planned&&!override)return null;
      if(override)return {...override,attitude:'program'};
    }
    let g;
    if(orbit.mission)g=orbit.mission.pointingAt(time,state,geometricSun);
    else if(law==='inertial'){
      const initial=stateAt(orbit,epoch,library);
      g=initial&&heldProfile(initial,epoch,time);
    }else{
      state??=stateAt(orbit,time,library);
      if(state?.velocity)g=profileAt(law,time,state,geometricSun,spec.forces,readState,spec);
    }
    return g&&{attitude:g.attitude,name:g.name,reason:g.reason,navigation:g.navigation,axes:attitudeAxes(g.primary,g.reference)};
  }
  const events=[...(orbit.mission?.boundaries()??[]),...(program?.events??[])];
  let run,plan=program?.plan??null,safety,field;
  if(slew){
    const vector=v=>[v.x,v.y,v.z];
    field=constraintReader(slew,(key,t)=>{
      if(key.startsWith('workbench:')){
        const direction=program.inputs.at(key.slice(10),t);
        return direction?{direction}:null;
      }
      const state=stateAt(orbit,t,library);
      if(!state?.velocity)return null;
      const p=vector(state.position);
      if(key==='velocity')return {direction:vector(state.inertialVelocity??state.velocity)};
      if(key==='sun'||key==='apparentSun')return {direction:solarSight(t,state,key==='sun'?'geometric':'apparent',geometricSun)};
      if(key==='moon')return {direction:sub(bodyVectors(t).slice(3),p)};
      return {direction:scale(p,-1),radius:key==='earth'?Math.asin(Math.min(1,6378.137/norm(p)))/RAD:0};
    });
    const limits={...slew,rate:Math.min(slew.rate,spec.busRateDegS||Infinity),
      acceleration:Math.min(slew.acceleration||Infinity,spec.busAcceleration||Infinity)};
    if(slew.mode==='rate'&&spec.busAcceleration)throw Error('Select a ramped slew law for a bus with acceleration limits.');
    plan=cache?.route??planTransitions(plan,spec.attitudeProgram,limits,field,nominal,f=>progress?.(selection+(timing-selection)*f));
    if(cache&&!cache.route)cache.save(program.plan,plan);
    if(cache?.route)progress?.(timing);
    for(const row of [...plan.selected,...plan.transitions]){
      events.push(row.start,row.end);
      for(const leg of row.legs??[])events.push(leg.end);
    }
  }
  const goal=slew?(time,state)=>transitionCommand(plan,time,planned=>nominal(time,state,planned)):nominal;
  const limited=!!(spec.busRateDegS||spec.busAcceleration);
  const path=limited&&!dynamics&&!program?.actual&&slewPath(start,orbit.bounds.end,{
    rateDegS:spec.busRateDegS,acceleration:spec.busAcceleration,stepSeconds:spec.busStepSeconds
  },time=>program?.dynamic?goal(time):goal(time)?.axes,events);
  const safeAxes=(r,t,status={stateAt:readState})=>programmedAxes({...r,vehicle:spec,kind:r.profile,solarReference:r.solarReference&&r.solarReference!=='inherit'?r.solarReference:spec.solarReference},t,epoch,readState(t),geometricSun,spec.forces,library,undefined,status);
  if(dynamics){
    const record=planSources.get(orbit)??Object.assign([],{0:orbit.satnum,1:'Spacecraft',2:epoch,16:spec});
    run=coupledRun(record,library,()=>{
      const controller=protectionController(dynamics,program.inputs,safeAxes,{rateDegS:spec.busRateDegS,acceleration:spec.busAcceleration});
      const result=program.inputs.simulate(record,orbit,t=>goal(t)?.axes,controller.control,f=>progress?.(.2+.8*f));
      result.safety=controller.finish(result.settings.end);
      return result;
    },progress);
    safety=run.safety;
    if(plan){
      const guards=dynamics.guards??[];
      plan=applyProtection(plan,safety,run.settings,guards.map((r,i)=>r.name||'Protection '+(i+1)));
    }
  }
  const sample=(t,current)=>{
    const alarm=safety&&selectedAt(safety,t),guard=alarm&&dynamics.guards[alarm.rule];
    const status=guard&&{stateAt:readState};
    const g=guard?{attitude:'program',name:guard.name||'Protection '+(alarm.rule+1),reason:alarm.reason,
      axes:safeAxes(guard,t,status),navigation:status.navigation,segment:-2-alarm.rule}:goal(t,current),attitude=g?.attitude??law;
    const commanded=historySample(g?.axes,g?.name??attitude,g?.rate);
    const row=path&&t>=start?path.at(t):null;
    const physical=run&&program.inputs.pose(run,t);
    const realized=run?historySample(physical?.axes,physical?(run.settings.law==='tumble'?'Uncontrolled tumble':'Closed-loop rigid body'):'Outside dynamics window',physical?.rate):
      program?.actual?telemetry(program.actual,t,'Realized CSV'):
      path&&t>=start?historySample(row?.axes,'Slew limits',row?.rate):{...commanded,source:'Ideal tracking'};
    const estimated=estimateOf(realized,program,t);
    const check=field?.zones.length&&t>=plan.start&&t<plan.end?field.inspect(realized.axes,t):null;
    return {time:t,attitude,mode:g?.name??(attitude==='thrust'?'Engine alignment':undefined),segment:g?.segment,...(g?.navigation&&{navigation:g.navigation}),...(check??{}),
      ...(g?.transition&&{transition:g.transition,slewAcceleration:g.acceleration,slewJerk:g.jerk}),...(alarm&&{alarm}),assignment:g?.assignment,preparing:g?.preparing,reason:g?.reason,commanded,realized,estimated,
      error:attitudeError(commanded,realized),estimateError:attitudeError(realized,estimated),
      authoritative:!!program||limited&&t>=start};
  };
  return Object.assign(sample,{plan,field,systems:run});
}
export function busSystems(orbit,library,progress){
  if(!orbit.custom?.attitudeProgram?.dynamics)return null;
  if(!busPaths.has(orbit))busPaths.set(orbit,createBus(orbit,library,progress));
  return busPaths.get(orbit).systems;
}
export function busSchedule(orbit,library,progress,assess=true){
  const p=orbit.custom?.attitudeProgram,options=assess&&p?.schedule?.assess;
  const verify=p?.schedule?.slew?.zones?.length,planned=verify||options ? .4 : 1,checked=options?(verify ? .7 : .4):1;
  if(!busPaths.has(orbit))busPaths.set(orbit,createBus(orbit,library,f=>progress?.(f*planned)));
  const sampler=busPaths.get(orbit);
  if(sampler.field&&!sampler.plan.violations){
    const violations=verifyConstraints(sampler.plan,sampler.field,sampler,f=>progress?.(planned+(checked-planned)*f));
    sampler.plan={...sampler.plan,violations};
  }
  if(options&&!sampler.assessed)sampler.assessed=assessPointing(sampler.plan,p,sampler,f=>progress?.(checked+(1-checked)*f));
  return sampler.assessed??sampler.plan;
}
// Resolve through the authoritative spacecraft plan. Rule identities
// survive list reordering. No generated windows are saved in the project.
export function busDriveTasks(orbit,library,settings){
  const {driveSource,driveRule=0}=settings;
  if(!driveSource||driveSource==='calendar')return;
  const p=orbit?.custom?.attitudeProgram;
  if(!p?.schedule)throw Error('A linked drive requires a timed pointing program on its parent spacecraft.');
  const plan=busSchedule(orbit,library,undefined,driveSource==='tracked');
  const rows=driveSource==='tracked'?plan.tracked:driveSource==='executed'?plan.executed:plan.selected;
  if(!rows)throw Error(driveSource==='tracked'?'Enable Tracking check in the parent pointing program.':'Enable closed-loop dynamics in the parent pointing program.');
  if(driveRule&&!p.rules.some((r,i)=>(r.uid??i+1)===driveRule))throw Error('The pointing rule selected for this drive no longer exists.');
  const tasks=[];
  for(const w of rows){
    const id=p.rules[w.rule].uid??w.rule+1;
    if(!driveRule||id===driveRule)tasks.push({id,start:w.start,end:w.end,kind:'track',priority:0,name:plan.labels[w.rule]});
  }
  return tasks;
}
export function busSolution(orbit,t,library,current){
  if(!busPaths.has(orbit))busPaths.set(orbit,createBus(orbit,library));
  return busPaths.get(orbit)(t,current);
}
// Used by the draft worker. Keep reference geometry and UTC conventions
// identical to the ones used for trajectory verification.
export function busInspection(orbit,t,library,index){
  const solution=busSolution(orbit,t,library);
  const field=busPaths.get(orbit).field,z=field?.zones[index];
  return {t,index,reason:solution.reason,navigation:solution.navigation,reference:z?field.read(z,t):null,command:solution.commanded.axes,
    actual:solution.realized.axes,estimate:solution.estimated.axes,rate:solution.commanded.rate,
    error:solution.error,source:solution.realized.source};
}
export function busPointing(orbit,t,library,current){
  const s=busSolution(orbit,t,library,current),r=s.realized;
  return r.valid?{attitude:s.attitude,primary:r.axes[2],reference:r.axes[0],
    ...(s.authoritative&&{realized:true,rate:r.rate,error:s.error,mode:s.mode,...(s.segment!=null&&{segment:s.segment})})}:null;
}

// Ordered, bounded-memory provider for CSV, AEM and analysis scripts.
export function* busHistory(record,library,{start,end,stepMs,history='realized'}){
  if(![start,end,stepMs].every(Number.isSafeInteger)||stepMs<1||end<=start||
    !['commanded','realized','estimated'].includes(history))throw Error('Choose a history, increasing UTC times and a positive step in milliseconds.');
  const orbit=satelliteRecord(record,library);
  let prev;
  for(let t=start;;t=Math.min(t+stepMs,end)){
    const sample=busSolution(orbit,t,library)[history];
    if(!sample.valid)throw Error('No '+history+' attitude at '+new Date(t).toISOString()+'. Choose a continuous valid arc.');
    let q=sample.q;
    if(prev&&prev.reduce((v,x,i)=>v+x*q[i],0)<0)q=q.map(x=>-x);
    yield [t,...q];
    prev=q;
    if(t===end)break;
  }
}

// Keep the same pole convention as the Workbench geodetic components.
export function earthGeodetic(fixed,library){
  if(Math.hypot(fixed.x,fixed.y)<1e-6)
    return {latitude:Math.sign(fixed.z)*Math.PI/2,longitude:0,height:Math.abs(fixed.z)-6356.752314245};
  return library.eciToGeodetic(fixed,0);
}
export function earthPosition(satrec,position,time,library,gmst){
  return temeToEarthFixed({position},time,satrec.custom?.forces,library,gmst).position;
}
export function rideState(satrec, observer, time, library, astronomy, sunAt, override) {
  const julian = time / DAY + 2440587.5;
  const rotation = library.gstime(julian);
  const state = stateAt(satrec, time, library, julian);
  if (!state?.position || !state.velocity || !Number.isFinite(state.position.x)) return null;

  const {position,velocity:fixedVelocity}=temeToEarthFixed(state,time,satrec.custom?.forces,library,rotation);
  const track = hasEarthOrientation(satrec.custom?.forces)
    ? {x:fixedVelocity.x-EARTH_ROTATION*position.y,y:fixedVelocity.y+EARTH_ROTATION*position.x,z:fixedVelocity.z}
    : library.eciToEcf(state.velocity, rotation);
  const local = library.geodeticToEcf({ latitude: observer.latitude * RAD, longitude: observer.longitude * RAD, height: observer.heightKm ?? 0 });
  const ground = earthGeodetic(position,library);
  if (!Number.isFinite(ground.height) || ground.height < (satrec.custom?.samples ? -0.001 : 0)) return null;

  const sun = sunAt ? sunAt(time) : solarDirection(time, library, astronomy);
  const spec=satrec.custom;
  const command=override?profileAt(override,time,state,geometricSun,spec?.forces,at=>stateAt(satrec,at,library),spec):(satrec.mission||spec?.attitudeProgram||spec?.busRateDegS||spec?.busAcceleration||spec?.attitude&&spec.attitude!=='auto')
    ?busPointing(satrec,time,library,state):null;
  let guidance;
  if(command){
    const fixed=([x,y,z])=>temeToEarthFixed({position:{x,y,z}},time,satrec.custom?.forces,library,rotation).position;
    guidance={attitude:command.attitude,...(command.mode&&{mode:command.mode}),...(command.realized&&{realized:true}),primary:fixed(command.primary),reference:fixed(command.reference)};
  }
  const physical=state.inertialVelocity??state.velocity;
  return { position, track, local, sun, ...(guidance&&{guidance}), altitude: Math.max(0, ground.height), latitude: ground.latitude / RAD, longitude: ground.longitude / RAD,
    speed: Math.hypot(physical.x,physical.y,physical.z) };
}

function observerFrame(time, observer, library) {
  const julian = time / DAY + 2440587.5;
  const rotation = library.gstime(julian);
  const longitude = observer.longitude * RAD;
  const latitude = observer.latitude * RAD;
  const sidereal = longitude + rotation;
  const cosLon = Math.cos(sidereal), sinLon = Math.sin(sidereal);
  const cosLat = Math.cos(latitude), sinLat = Math.sin(latitude);
  const position = library.ecfToEci(library.geodeticToEcf({ latitude, longitude, height: observer.heightKm ?? 0 }), rotation);
  const sun = geometricSun(time, library);
  return { time, julian, position, sun, east: [-sinLon, cosLon, 0], north: [-sinLat * cosLon, -sinLat * sinLon, cosLat],
    up: [cosLat * cosLon, cosLat * sinLon, sinLat] };
}

function look(satellite, frame, library, detailed = false, marginSinSquared = 0) {
  const propagated = stateAt(satellite, frame.time, library, frame.julian);
  const point = propagated?.position;
  if (!point || !Number.isFinite(point.x)) return null;
  const x = point.x - frame.position.x;
  const y = point.y - frame.position.y;
  const z = point.z - frame.position.z;
  const up = frame.up[0] * x + frame.up[1] * y + frame.up[2] * z;
  // For objects below the horizon, compare squared sines before projecting.
  if (detailed && up < 0 && up * up > marginSinSquared * (x * x + y * y + z * z)) return null;
  const east = frame.east[0] * x + frame.east[1] * y;
  const north = frame.north[0] * x + frame.north[1] * y + frame.north[2] * z;
  const azimuth = (Math.atan2(east, north) + TAU) % TAU;
  const elevation = Math.atan2(up, Math.hypot(east, north));
  const [mapX, mapY] = project(azimuth, elevation);
  if (!detailed) return [mapX, mapY];

  // A finite solar disc distinguishes full Earth shadow from partial sunlight.
  const sunlit = solarIllumination(point,frame.sun).light !== 'eclipse';
  const range = Math.hypot(x, y, z);

  // Subtract Earth rotation before measuring motion in the observer's fixed sky.
  const { velocity } = propagated;
  const vx = velocity.x + EARTH_ROTATION * point.y;
  const vy = velocity.y - EARTH_ROTATION * point.x;
  const vz = velocity.z;
  const speed = Math.hypot(vx, vy, vz);
  const rangeRate = (x * vx + y * vy + z * vz) / range;
  const apparentSpeed = Math.hypot(vx - x * rangeRate / range, vy - y * rangeRate / range, vz - z * rangeRate / range) / range;
  return { x: mapX, y: mapY, azimuth: azimuth / RAD, elevation: elevation / RAD, range, sunlit, speed, rangeRate, apparentSpeed };
}

function orbitClass(satrec, supplied) {
  if (Object.hasOwn(ORBITS, supplied)) return supplied;
  const apogee = (satrec.a * (1 + satrec.ecco) - 1) * EARTH_RADIUS;
  const perigee = (satrec.a * (1 - satrec.ecco) - 1) * EARTH_RADIUS;
  if (!Number.isFinite(apogee)) return 'unknown';
  if (apogee <= 2000) return 'LEO';
  const period = TAU / satrec.no;
  if (Math.abs(period - 1436) <= 60 && satrec.ecco < .1) return 'GEO';
  if (apogee > 36000 || (perigee < 2000 && satrec.ecco >= .25)) return 'HEO';
  return 'MEO';
}

export function prepareCatalog(records, library, objects = {}, storeOrbit) {
  const satellites = new Map();
  for (const record of records) {
    const satrec = satelliteRecord(record, library);
    if (!satrec.error && Number.isFinite(satrec.jdsatepoch)) {
      const [id, catalogName, epoch] = record;
      const name = id === '46' ? 'GRAB-1' : catalogName;
      const [owner, suppliedType, purposes, orbit, identity] = objects[id] ?? [record[13], record[12], record[15], record[14]];
      const type = Object.hasOwn(TYPES, suppliedType) ? suppliedType : 'unknown';
      satellites.set(id, { id, name, epoch, satrec:storeOrbit?storeOrbit(satrec):satrec, owner: owner || '', type, purposes: purposes ?? [], orbit: orbitClass(satrec, orbit), identity });
    }
  }
  return satellites;
}

export function catalogFacets(satellites) {
  const facets = { owner: new Set(), type: new Set(), orbit: new Set(), purpose: new Set() };
  for (const { owner, type, orbit, purposes } of satellites.values()) {
    facets.owner.add(owner || 'unknown');
    facets.type.add(type);
    facets.orbit.add(orbit);
    if (purposes.length) for (const purpose of purposes) facets.purpose.add(purpose);
    else facets.purpose.add('unknown');
  }
  return Object.fromEntries(Object.entries(facets).map(([key, values]) => [key, [...values]]));
}

const preferred = new Set(['25544', '48274', '20580', '39084', '49260', '37849', '33591', '27424', '39634', '40267', '41866', '43226', '51850']);

function featureScore(point) {
  const special = preferred.has(point.id) ? 34 : 0;
  const constellation = /^(STARLINK|ONEWEB|QIANFAN)/i.test(point.name) ? 15 : 0;
  const nearby = Math.min(18, 19000 / point.range);
  return point.elevation + special + nearby - constellation + (point.sunlit ? 8 : 0) - (point.old ? 65 : 0) - point.range / 3200;
}

function recentPath(point, satrec, frames, library, history, seconds) {
  const sweep = point.apparentSpeed * seconds;
  // A nearly fixed point's tail would be smaller than a pixel at normal display sizes.
  if (sweep < .0018) return null;

  // Sample faster tracks more densely without changing their age or length.
  const stride = sweep > .16 ? 1 : sweep > .05 ? 2 : 3;
  const points = [[point.x, point.y, 0]];
  for (let step = stride; step <= TRAIL_STEPS; step += stride) {
    const bucket = history?.[step];
    let past = bucket?.get(point.id);
    if (!past) {
      past = look(satrec, frames[step], library);
      if (past) bucket?.set(point.id, past);
    }
    if (!past) break;
    points.push([past[0], past[1], step / TRAIL_STEPS]);
    // Keep the first sub-horizon sample so the renderer clips the tail at the rim.
    if (Math.hypot(...past) > 1) break;
  }
  return points.length > 1 ? points : null;
}

// Per-worker history. Absolute sample times let successive 90 s paths share
// their knots. A catalog replacement creates a fresh history in the worker.
export function skyHistory() {
  const samples = new Map();
  let location, lastTime = -Infinity;
  return (observer, time, seconds = TRAIL_SECONDS) => {
    const key = [observer.latitude, observer.longitude, observer.heightKm ?? 0, seconds].join('/');
    if (key !== location || time < lastTime) samples.clear();
    location = key;
    lastTime = time;
    for (const t of samples.keys()) if (t < time - seconds * 1000) samples.delete(t);
    // Frames insert samples newest first, and interleaved frames revisit
    // the same timestamps. FIFO would evict the next frame's reusable knots.
    const times = Array.from({ length: TRAIL_STEPS + 1 }, (_, i) =>
      time - i * seconds * 1000 / TRAIL_STEPS);
    const buckets = times.map(t => {
      if (!samples.has(t)) samples.set(t, new Map());
      return samples.get(t);
    });
    const limit = 4 * TRAIL_STEPS;
    if (samples.size > limit) {
      // Preserve the entire current frame for paused redraws, then retain
      // the most recent samples from other frames, regardless of tail length.
      const current = new Set(times);
      const older = [...samples.keys()].filter(t => !current.has(t)).sort((a, b) => a - b);
      for (let i = 0; samples.size > limit; i++) samples.delete(older[i]);
    }
    return buckets;
  };
}

export function skyFrame(satellites, observer, time, library, { chosen, trails, filters = DEFAULT_FILTERS,
  margin = 0, history, automatic = false,trailSeconds=TRAIL_SECONDS,futureSeconds=200 } = {}) {
  const frame = observerFrame(time, observer, library);
  const buckets = trails && history?.(observer, time,trailSeconds);
  const marginSinSquared = Math.sin(margin * RAD) ** 2;
  const points = [];
  for (const satellite of satellites.values()) {
    const point = look(satellite.satrec, frame, library, true, marginSinSquared);
    if (!point) continue;
    if (buckets) buckets[0].set(satellite.id, [point.x, point.y]);
    const { satrec, epoch, ...details } = satellite;
    const observed = satrec.custom?.kind !== 'ideal' && satrec.custom?.kind !== 'ephemeris';
    points.push({ ...point, ...details, old: observed && distantEpoch(time,epoch) });
  }

  const visible = points.filter(point => matchesFilters(point, filters));
  if (filters.purpose && filters.purpose !== 'unknown') {
    for (const point of visible) point.displayPurpose = filters.purpose;
  }
  let featured = visible.find(point => point.id === chosen);
  if ((!featured && !chosen) || (automatic && (!featured || featured.elevation < 5))) {
    featured = visible.reduce((current, point) => !current || featureScore(point) > featureScore(current) ? point : current, null);
  }

  const paths = [];
  if (trails && points.length) {
    const previous = Array.from({ length: TRAIL_STEPS + 1 }, (_, step) =>
      observerFrame(time - step * trailSeconds * 1000 / TRAIL_STEPS, observer, library));
    const nearby = margin ? { ...filters, elevation: filters.elevation - margin, light: 'all' } : filters;
    for (const point of margin ? points : visible) {
      if (margin && !matchesFilters(point, nearby)) continue;
      const samples = recentPath(point, satellites.get(point.id).satrec, previous, library, buckets,trailSeconds);
      if (samples) paths.push({ points: samples, target: point, focus: point === featured });
    }
    if (featured&&futureSeconds>0) {
      const satellite = satellites.get(featured.id).satrec;
      const future = Array.from({length:8},(_,i)=>observerFrame(time+(i+1)*futureSeconds*125,observer,library));
      const points = [[featured.x, featured.y]];
      for (const next of future) {
        const point = look(satellite, next, library);
        if (!point) break;
        points.push(point);
      }
      if (points.length > 1) paths.push({ points, focus: true, future: true, target: featured });
    }
  }
  return { points, visible, paths, featured, time, total: satellites.size };
}

const blend = (a, b, t) => a + (b - a) * t;

// Pair by catalog ID once, then reuse the drawing objects during this interval.
// Keys include a guard band below the horizon. Interpolating elevation before
// filtering prevents an entire second of delay at rise and set.
export function skyInterval(first, last, filters = DEFAULT_FILTERS, chosen) {
  const end = new Map(last.points.map(p => [p.id, p]));
  const paths = new Map(first.paths.map(p => [p.future ? 'future' : p.target.id, p]));
  const next = new Map(last.paths.map(p => [p.future ? 'future' : p.target.id, p]));
  const rows = first.points.map(a => {
    const b = end.get(a.id) ?? a;
    const point = { ...a };
    if (filters.purpose && filters.purpose !== 'unknown') point.displayPurpose = filters.purpose;
    const track = paths.get(a.id) ?? next.get(a.id);
    const other = next.get(a.id);
    const tail = track && (track.coords ? { target: point, coords: track.coords.slice() }
      : { ...track, target: point, points: track.points.map(p => p.slice()) });
    const smooth = other && (track.coords ? track.coords[5] === other.coords[5] : track.points[1][2] === other.points[1][2]);
    return { a, b, point, tail, track, other: smooth ? other : track };
  });
  const result = { points: [], visible: [], paths: [], total: first.total, bodies: first.bodies.map(p => ({ ...p })) };
  if(first.guideRecord)result.guideRecord=first.guideRecord;
  const future = paths.get('future');
  const prediction = future && { ...future, points: future.points.map(p => p?.slice()) };
  return time => {
    const t = Math.max(0, Math.min(1, (time - first.time) / (last.time - first.time || 1)));
    result.time = blend(first.time, last.time, t);
    result.points.length = result.visible.length = result.paths.length = 0;
    result.featured = undefined;
    const selected = chosen ?? first.featured?.id;
    for (const { a, b, point, tail, track, other } of rows) {
      point.elevation = blend(a.elevation, b.elevation, t);
      if (point.elevation < 0) continue;
      point.x = blend(a.x, b.x, t);
      point.y = blend(a.y, b.y, t);
      point.azimuth = (Math.atan2(point.x, -point.y) / RAD + 360) % 360;
      point.sunlit = t < 0.5 ? a.sunlit : b.sunlit;
      point.range = blend(a.range, b.range, t);
      point.rangeRate = blend(a.rangeRate, b.rangeRate, t);
      point.speed = blend(a.speed, b.speed, t);
      result.points.push(point);
      if (!matchesFilters(point, filters)) continue;
      result.visible.push(point);
      if (point.id === selected) result.featured = point;
      if (!tail) continue;
      tail.focus = point.id === selected;
      if (tail.coords) {
        const out = tail.coords, p = track.coords, q = other.coords;
        out[0] = point.x;
        out[1] = point.y;
        const n = Math.min(p.length, q.length);
        for (let i = 3; i < n; i += 3) {
          out[i] = blend(p[i], q[i], t);
          out[i + 1] = blend(p[i + 1], q[i + 1], t);
        }
        result.paths.push(tail);
        continue;
      }
      tail.points[0][0] = point.x;
      tail.points[0][1] = point.y;
      for (let i = 1; i < tail.points.length; i++) {
        const p = track.points[i], q = other.points[i] ?? p;
        tail.points[i][0] = blend(p[0], q[0], t);
        tail.points[i][1] = blend(p[1], q[1], t);
      }
      result.paths.push(tail);
    }
    if (prediction && result.featured?.id === future.target.id) {
      prediction.target = result.featured;
      const forecast = next.get('future');
      prediction.points[0][0] = result.featured.x;
      prediction.points[0][1] = result.featured.y;
      if (forecast?.target.id === selected) {
        for (let i = 1; i < prediction.points.length; i++) {
          const p = future.points[i], q = forecast.points[i];
          if (!p || !q) continue;
          prediction.points[i][0] = blend(p[0], q[0], t);
          prediction.points[i][1] = blend(p[1], q[1], t);
        }
      }
      result.paths.push(prediction);
    }
    result.bodies.forEach((body, i) => {
      const a = first.bodies[i], b = last.bodies[i];
      body.x = blend(a.x, b.x, t);
      body.y = blend(a.y, b.y, t);
      body.azimuth = (a.azimuth + ((b.azimuth - a.azimuth + 540) % 360 - 180) * t + 360) % 360;
      body.elevation = blend(a.elevation, b.elevation, t);
    });
    return result;
  };
}
