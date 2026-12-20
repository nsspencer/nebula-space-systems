// UTC milliseconds, active body-to-TEME axes, scalar-last unit quaternions.
import {RAD,frameAxes,compose,resolve,rotate,attitudeAxes,scale,sub,unit,cross,dot,limbClearance,angle} from './component-math.mjs';
import {axisStep,axesQuaternion,quaternionAxes,attitudeTable,parseAttitude} from './attitude-history.mjs';
import {frameBasis} from './studio-frames.mjs';
import {validateSlew} from './attitude-transition.mjs';
import {planPointing,selectedAt,validateSchedule} from './attitude-schedule.mjs';
import {locationAt} from './geography.mjs';
import {solarIllumination,bodyVectors,solarSight,solarReferences} from './forces.mjs';
import {checkYaw,navigationProfiles} from './gnss-yaw.mjs';
import {profileKinds,profileOffsets} from './attitude-history.mjs';
import {solarProfiles,bodyProfiles,profileAt,earthTrack,eclipticNorth} from './mission-sequence.mjs';

export {profileKinds,solarReferences,solarProfiles};

export const axesNames=['GCRF','J2000','EME2000','TEME','ITRF','ECEF','LVLH','RIC','VNB'];
export const directions={axis:'Vector in selected frame',nadir:'Nadir',zenith:'Radial outward',sun:'Sun',antisun:'Anti-Sun',velocity:'Velocity',groundVelocity:'Earth-fixed velocity',ecliptic:'Ecliptic north · J2000',pole:'GCRF north',normal:'Orbit normal',along:'Along track'};
export const lights={any:'Any illumination',sunlight:'Full sunlight',penumbra:'Penumbra',eclipse:'Umbra'};
const I=[[1,0,0],[0,1,0],[0,0,1]],X=I[0],Z=I[2];
const xyz=v=>[v.x,v.y,v.z];
const check=(ok,msg)=>{if(!ok)throw Error('Attitude program · '+msg);};
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
// Workbench vectors use TEME. Install its evaluator in each analysis or
// visualization entry point without importing the entire graph from astro.
let createInputs;
export function installAttitudeEvaluator(fn){createInputs=fn;}
const linked=value=>typeof value==='string'&&value.startsWith('workbench:')&&value.length>10?value.slice(10):null;
export const protectionSources={
  charge:'Battery charge · %',batteryT:'Battery temperature · K',busT:'Bus temperature · K',
  panelT:'Panel temperature · K',radiatorT:'Radiator temperature · K',momentum:'Wheel momentum · %',
  rate:'Body rate · °/s',unservedWh:'Unserved energy · Wh',condition:'Workbench fault condition'
};
export const protectionProfiles=Object.fromEntries(Object.entries(bodyProfiles).filter(([k])=>k!=='inertial'));
export function* attitudeLinks(p){
  if(p?.engineering?.modelId&&!p.dynamics)yield [p.engineering.modelId,'geometry'];
  for(const z of p?.schedule?.slew?.zones??[])if(linked(z.source))yield [linked(z.source),'vector'];
  if(p?.dynamics){
    yield [p.dynamics.modelId,'dynamics'];
    for(const r of p.dynamics.guards??[])if(r.source==='condition')yield [r.conditionId,'condition or interval'];
  }
  for(const r of p?.rules??[]){
    if(r.conditionId)yield [r.conditionId,'condition or interval'];
    if(r.scalarId)yield [r.scalarId,'scalar'];
    if(linked(r.frame))yield [linked(r.frame),'named frame'];
    for(const k of ['align','constrain'])if(linked(r[k]))yield [linked(r[k]),'vector'];
  }
}
function checkOffset(r,key){
  checkYaw(r,key);
  if(r.solarReference!=null&&r.solarReference!=='inherit'){
    check(Object.hasOwn(solarReferences,r.solarReference),'Unknown solar reference.');
    check(solarProfiles.has(key)||['align','target','spin'].includes(key),'This profile uses its own reference geometry.');
  }
  if(r.profileOffset!=null)check(Object.hasOwn(profileOffsets,key)&&Number.isFinite(r.profileOffset),'Check the offset for this profile.');
}
export function validateProgram(p){
  check(p?.version===1,'Expected version 1.');
  check(p.epoch==null||Number.isSafeInteger(p.epoch),'Epoch must be UTC milliseconds.');
  check(Array.isArray(p.rules??[]),'Expected a list of rules.');
  const ids=new Set();
  for(const [i,r] of (p.rules??[]).entries()){
    const uid=r?.uid??i+1;
    check(Number.isSafeInteger(uid)&&uid>0&&!ids.has(uid),'Pointing rules need distinct positive identifiers.');
    ids.add(uid);
    check(r&&Object.hasOwn(profileKinds,r.kind),'Select a valid profile.');
    checkOffset(r,r.kind);
    if(r.kind==='inertialNadir')check(['GCRF','J2000','EME2000'].includes(r.frame??'GCRF'),'Select inertial axes for nadir yaw.');
    if(r.quaternion!=null){
      const q=r.quaternion;
      check(r.kind==='fixed'&&Array.isArray(q)&&q.length===4&&q.every(Number.isFinite)&&Math.abs(Math.hypot(...q)-1)<1e-5,
        'Enter a unit quaternion in X, Y, Z, W order for fixed orientation.');
    }
    if(r.yawDeg!=null||r.pitchDeg!=null||r.bankDeg!=null)
      check(r.kind==='fixed'&&r.quaternion==null,'Choose either Euler angles or a quaternion for fixed orientation.');
    if(r.kind==='target'){
      check(typeof r.target==='string'&&/^(?:sun|moon|point:[\w-]+|sat:\d+)$/.test(r.target),'Choose an existing target.');
      check(Number.isFinite(r.mask??0)&&Math.abs(r.mask??0)<=90,'Elevation mask must be within ±90 degrees.');
      check(['visible','always'].includes(r.access??'visible'),'Choose a target visibility policy.');
    }
    check(axesNames.includes(r.frame??'GCRF')||linked(r.frame),'Invalid frame.');
    check(Object.hasOwn(lights,r.light??'any'),'Invalid lighting mode.');
    for(const k of ['start','stop','priority','roll','ra','dec','spin','precession','precessionPhase','cone','yawDeg','pitchDeg','bankDeg'])
      check(r[k]==null||Number.isFinite(r[k]),'Invalid '+k+'.');
    check((r.start??-Infinity)<(r.stop??Infinity),'End must follow start.');
    check(Math.abs(r.dec??0)<=90,'Declination must be within ±90 degrees.');
    for(const k of ['body','secondary','direction','reference'])
      check(r[k]==null||vector(r[k])&&unit(r[k]),'Supply three nonzero-vector components for '+k+'.');
    if(r.kind==='spin'&&(r.align??'axis')===(r.constrain??'axis'))
      check((r.align??'axis')==='axis'&&attitudeAxes(r.direction??Z,r.reference??X),'Precession axis and phase reference cannot be parallel.');
    check(attitudeAxes(r.body??Z,r.secondary??X),'Body alignment and constraint axes cannot be parallel.');
    for(const k of ['align','constrain'])check(Object.hasOwn(directions,r[k]??'axis')||linked(r[k]),'Unknown reference vector.');
    if(r.kind==='align'&&(r.align??'axis')===(r.constrain??'axis'))
      check((r.align??'axis')==='axis'&&attitudeAxes(r.direction??Z,r.reference??X),'Choose independent reference directions.');
  }
  check(p.nextRule==null||Number.isSafeInteger(p.nextRule)&&p.nextRule>0,'Check next rule number.');
  if(p.engineering!=null){
    const e=p.engineering;
    check(typeof e==='object'&&!Array.isArray(e),'Expected engineering settings.');
    check(e.modelId==null||typeof e.modelId==='string'&&e.modelId.length,'Choose a valid geometry model.');
    check(!e.modelId||!p.dynamics||e.modelId===p.dynamics.modelId,'Choose the same spacecraft model for geometry and closed-loop dynamics.');
    check(e.minPanelPct==null||Number.isFinite(e.minPanelPct)&&e.minPanelPct>=0&&e.minPanelPct<=100,'Panel incidence must be between 0 and 100 percent.');
    check(e.radiatorKeepOut==null||Number.isFinite(e.radiatorKeepOut)&&e.radiatorKeepOut>=90&&e.radiatorKeepOut<=180,'Keep the radiator at least 90 and at most 180 degrees from the Sun.');
    check(['nadir','power'].includes(e.dragClock??'nadir'),'Choose how to clock the minimum drag attitude.');
  }
  validateSchedule(p);
  validateSlew(p);
  if(p.dynamics!=null){
    const d=p.dynamics;
    check(typeof d.modelId==='string'&&d.modelId&&Array.isArray(d.guards??[]),'Choose a dynamics model.');
    check(!p.actualCsv,'Choose either recorded realized attitude or closed-loop dynamics.');
    const keys=new Set();
    check(d.nextGuard==null||Number.isSafeInteger(d.nextGuard)&&d.nextGuard>0,'Check next protection rule number.');
    for(const [i,r] of (d.guards??[]).entries()){
      const uid=r?.uid??i+1;
      check(Number.isSafeInteger(uid)&&uid>0&&!keys.has(uid),'Use distinct positive protection rule identifiers.');
      keys.add(uid);
      check(r&&Object.hasOwn(protectionSources,r.source)&&Object.hasOwn(protectionProfiles,r.profile),'Choose a protection input and safe profile.');
      checkOffset(r,r.profile);
      check(!r.name||typeof r.name==='string','Name the protection rule.');
      if(r.source==='condition')check(typeof r.conditionId==='string'&&r.conditionId,'Choose a fault condition.');
      else check(Number.isFinite(r.threshold)&&['above','below'].includes(r.relation??'below'),'Choose a threshold and direction.');
      for(const k of ['deadband','delay','recovery'])check(Number.isFinite(r[k]??0)&&(r[k]??0)>=0,'Check protection '+k+'.');
      check(Number.isFinite(r.priority??0)&&Number.isFinite(r.roll??0),'Check protection priority and roll.');
      check((r.shed==null||typeof r.shed==='boolean')&&(r.failSafe==null||typeof r.failSafe==='boolean'),'Check fault policy.');
      check(vector(r.body??Z)&&vector(r.secondary??X)&&attitudeAxes(r.body??Z,r.secondary??X),'Check safe pointing body axes.');
    }
  }
  check(p.bias==null||vector(p.bias),'Supply three estimate bias angles in degrees.');
  for(const k of ['commandCsv','actualCsv','estimateCsv'])if(p[k]!=null)parseAttitude(p[k]);
  return p;
}
function basis(r,t,state,forces,lib,inputs){
  if(linked(r.frame))return inputs.frame(linked(r.frame),t);
  const frame=r.frame??'GCRF';
  return ['LVLH','RIC','VNB'].includes(frame)?frameAxes(frame,{p:xyz(state.position),v:xyz(state.inertialVelocity??state.velocity)}):frameBasis(frame,t,forces,lib);
}
export function programmedAxes(r,t,epoch,state,sun,forces,lib,inputs,status){
  let a;
  const elapsed=t-(r.startUtc??(epoch+Math.round((r.start??0)*1000)));
  const period=Math.round((r.repeat??0)*1000);
  const dt=(period?((elapsed%period)+period)%period:elapsed)/1000;
  const phase=(r.roll??0)+(r.spin??0)*dt;
  if(r.kind==='xpopHold'){
    // Evaluate at the authored window, even on reverse seeks or after a
    // higher priority rule interrupts it. Repeat windows reinitialize.
    const start=t-Math.round(dt*1000);
    const entry=start===t?state:status?.entry?.(start);
    if(!entry?.velocity)return null;
    const axes=programmedAxes({...r,kind:'xpop'},start,epoch,entry,sun,forces,lib,inputs,status);
    const then=frameBasis('GCRF',start),now=frameBasis('GCRF',t);
    return axes?.map(e=>compose(now,resolve(then,e)))??null;
  }
  if(Object.hasOwn(bodyProfiles,r.kind)||r.kind==='spinNadir'){
    const g=profileAt(r.kind==='spinNadir'?'lvlh':r.kind,t,state,sun,forces,status?.stateAt,r);
    if(status&&g.navigation)status.navigation=g.navigation;
    if(status&&g.reason)status.reason=g.reason;
    a=attitudeAxes(g.primary,g.reference);
    if(r.profileOffset){
      const [axis,sign]=profileOffsets[r.kind];
      a=a.map(v=>rotate(v,a[axis],sign*r.profileOffset));
    }
    const roll=r.kind==='spinNadir'?phase:r.roll;
    if(roll)a=a.map(v=>rotate(v,a[2],roll));
  }else if(r.kind==='spinSun'){
    a=attitudeAxes(solarSight(t,state,r.solarReference,sun),eclipticNorth(t),phase);
  }else{
    const b=basis(r,t,state,forces,lib,inputs);
    if(!b)return null;
    if(r.kind==='align'||r.kind==='spin'){
      // Resolve only the requested vectors. An inertial spinner does not
      // depend on an ephemeris for the Sun or the spacecraft.
      const referenceVector=k=>{
        if(k==='axis'||!k)return null;
        const p=xyz(state.position),v=xyz(state.inertialVelocity??state.velocity);
        if(k==='sun'||k==='antisun')return scale(solarSight(t,state,r.solarReference,sun),k==='sun'?1:-1);
        return {nadir:scale(p,-1),zenith:p,velocity:v,normal:cross(p,v),along:cross(cross(p,v),p)}[k];
      };
      const direction=(k,defaultAxis)=>{
        if(linked(k))return inputs.at(linked(k),t);
        if(k==='groundVelocity')return earthTrack(t,state,forces);
        if(k==='pole')return frameBasis('GCRF',t)[2];
        if(k==='ecliptic')return eclipticNorth(t);
        return referenceVector(k)??compose(b,defaultAxis);
      };
      const primary=direction(r.align,r.direction??Z),reference=direction(r.constrain,r.reference??X);
      if(!primary||!reference)return null;
      if(r.kind==='spin'){
        const prec=(r.precessionPhase??0)+(r.precession??0)*dt;
        const axes=attitudeAxes(primary,reference);
        if(!axes)return null;
        a=I.map(e=>compose(axes,rotate(rotate(rotate(e,Z,phase),I[1],r.cone??0),Z,prec)));
      }else a=attitudeAxes(primary,reference,r.roll);
    }else if(r.kind==='radec'||r.kind==='inertialNadir'){
      const u=(r.ra??0)*RAD,d=(r.dec??0)*RAD;
      a=attitudeAxes(compose(b,[Math.cos(u)*Math.cos(d),Math.sin(u)*Math.cos(d),Math.sin(d)]),
        r.kind==='inertialNadir'?scale(xyz(state.position),-1):compose(b,[-Math.sin(u),Math.cos(u),0]),r.roll);
    }else{
      // Active intrinsic 3-2-1 (yaw, pitch, bank), or scalar-last quaternion.
      const q=r.quaternion;
      const axes=q?quaternionAxes(scale(q,1/Math.hypot(...q))):
        I.map(e=>rotate(rotate(rotate(e,X,r.bankDeg??0),I[1],r.pitchDeg??0),Z,r.yawDeg??0));
      a=I.map(e=>compose(b,compose(axes,rotate(e,Z,r.roll??0))));
    }
  }
  if(!a)return null;
  const body=attitudeAxes(r.body??Z,r.secondary??X);
  return I.map(e=>compose(a,resolve(body,e)));
}
// Workers can receive just one vehicle. Bind its target ephemerides on scenario
// validation. Strip other programs so that reciprocal pointing never recurses.
export function bindPointingTargets(records,targets){
  const requested=records.filter(rec=>rec[16]?.attitudeProgram?.rules?.some(r=>r.kind==='target'));
  for(const rec of records)if(rec[16])delete rec[16].attitudeBindings;
  if(!requested.length)return;
  const catalog=new Map(records.map(rec=>['sat:'+rec[0],rec]));
  const sites=new Map(targets.map((p,i)=>['point:'+(p.id??'target-'+i),p]));
  for(const rec of requested){
    const bindings={};
    for(const r of rec[16].attitudeProgram.rules){
      if(r.kind!=='target'||['sun','moon'].includes(r.target))continue;
      const point=sites.get(r.target);
      if(point){
        const {latitude,longitude,heightKm,geometry}=point;
        bindings[r.target]={latitude,longitude,heightKm,...(geometry&&{geometry})};
        continue;
      }
      const peer=catalog.get(r.target);
      check(peer&&peer!==rec,'Missing or self-referencing target '+r.target+' on '+rec[1]+'. Reassign the rule before removing a target.');
      const copy=peer.slice();
      if(peer[16]){
        const {attitudeBindings,attitudeProgram,attitudeInputs,...orbit}=peer[16];
        copy[16]=orbit;
      }
      bindings[r.target]=copy;
    }
    rec[16].attitudeBindings=bindings;
  }
}
function targetGeometry(r,t,state,forces,lib,sun,bindings,propagate){
  if(!state?.position)return null;
  const source=bindings?.[r.target],p=xyz(state.position);
  let q,elevation,ground=Infinity;
  if(r.target==='moon')q=bodyVectors(t).slice(3);
  else if(r.target==='sun')q=xyz(sun(t));
  else if(!source)return null;
  else if(Array.isArray(source)){
    const other=propagate(source,t);
    if(!other?.position)return null;
    q=xyz(other.position);
  }else{
    const site=locationAt(source,t);
    if(!site)return null;
    const lat=site.latitude*RAD,lon=site.longitude*RAD;
    const b=frameBasis('ECEF',t,forces,lib);
    q=compose(b,xyz(lib.geodeticToEcf({latitude:lat,longitude:lon,height:site.heightKm??0})));
    const up=compose(b,[Math.cos(lat)*Math.cos(lon),Math.cos(lat)*Math.sin(lon),Math.sin(lat)]);
    elevation=90-angle(up,sub(p,q));
    if(r.ground&&r.ground!=='any'){
      const h=90-angle(up,sub(xyz(sun(t)),q))-(r.sunElevation??0);
      ground=r.ground==='day'?h:-h-Number.EPSILON;
    }
  }
  const direction=unit(sub(q,p));
  if(!direction)return null;
  let margin=ground;
  if(r.access!=='always'){
    const limb=limbClearance(p,q)+1e-4;
    if(elevation==null)margin=Math.min(ground,limb);
    else{
      // Hysteresis may extend tracking below the acquisition mask,
      // but cannot extend it through solid Earth or a lighting cutoff.
      if(limb<0||ground<0)margin=-Infinity;
      else margin=Math.min(ground,elevation-(r.mask??0));
    }
  }
  // Visibility remains geometric. Only the commanded boresight changes.
  return {direction:r.target==='sun'?solarSight(t,state,r.solarReference,sun):direction,margin};
}
export function compileProgram(p,origin,forces,lib,sun,bindings,propagate,context={}){
  validateProgram(p);
  const needsInputs=[...attitudeLinks(p)].some(([,type])=>type!=='geometry');
  check(!needsInputs||context.inputs&&createInputs,'Resolve live Workbench links in the scenario before evaluating this vehicle.');
  const inputs=needsInputs?createInputs(context.inputs,lib):null;
  const epoch=p.epoch??p.schedule?.start??origin;
  const rules=[...(p.rules??[])].sort((a,b)=>(b.priority??0)-(a.priority??0));
  const index=new Map((p.rules??[]).map((r,i)=>[r,i]));
  const read=k=>p[k]?attitudeTable(p[k],epoch):null;
  const command=read('commandCsv'),actual=read('actualCsv'),estimate=read('estimateCsv');
  const resolved=new Map();
  for(const r of rules){
    const inherit=!r.solarReference||r.solarReference==='inherit';
    const pointing=inherit&&context.solarReference?{...r,solarReference:context.solarReference}:r;
    resolved.set(r,['minDrag','maxPower','thermalSafe'].includes(r.kind)?{...pointing,vehicle:context.vehicle??{attitudeProgram:p,attitudeInputs:context.inputs}}:pointing);
  }
  const geometry=(r,t,state)=>targetGeometry(resolved.get(r)??r,t,state,forces,lib,sun,bindings,propagate);
  function solar(t){
    const state=context.state(t);
    if(!state?.velocity)return null;
    const pos=xyz(state.position),normal=cross(pos,xyz(state.inertialVelocity??state.velocity)),s=sun(t);
    const {clearance,solarRadius}=solarIllumination(state.position,s);
    const daylight=clearance-solarRadius,shadow=-clearance-solarRadius;
    return {sunlight:daylight,eclipse:shadow,inShadow:-daylight-Number.EPSILON,outsideCore:-shadow-Number.EPSILON,
      beta:90-angle(normal,sub(xyz(s),pos))};
  }
  const plan=p.schedule?context.cachedPlan??planPointing(p,{epoch,command,bindings,solar,inputs,bounds:context.bounds,state:context.state,segments:context.segments,progress:context.progress,
    contact:(r,t)=>geometry(r,t,context.state(t))?.margin??-Infinity}):null;
  const events=plan?[...plan.selected,...plan.preparations].flatMap(w=>[w.start,w.end]):rules.flatMap(r=>[r.start,r.stop].filter(Number.isFinite).map(s=>epoch+s*1000));
  if(command)events.push(command.rows[0].t,command.rows.at(-1).t+.001);
  const entries=new Map();
  function entry(time){
    if(entries.has(time))return entries.get(time);
    const value=context.state?.(time);
    if(entries.size>=64)entries.delete(entries.keys().next().value);
    entries.set(time,value);
    return value;
  }
  function at(t,state,planned){
    const file=command?.at(t);
    if(file)return {axes:quaternionAxes(file.q),name:'Command CSV',selection:command,segment:-1};
    let light;
    const dt=(t-epoch)/1000;
    const assignment=planned??(plan&&selectedAt(plan.selected,t));
    if(plan&&!assignment){
      const prep=selectedAt(plan.preparations,t);
      if(!prep)return null;
      const stateAtEntry=context.state(prep.end);
      if(!stateAtEntry?.velocity)return null;
      const pose=at(prep.end,stateAtEntry);
      return pose&&{...pose,selection:prep,assignment:null,preparing:prep,name:'Prepare · '+pose.name};
    }
    for(const r of assignment?[p.rules[assignment.rule]]:rules){
      if(!plan&&(dt<(r.start??-Infinity)||dt>=(r.stop??Infinity)))continue;
      if(!plan&&r.light&&r.light!=='any'&&r.light!==(light??=solarIllumination(state.position,sun(t)).light))continue;
      let axes;
      const active=resolved.get(r);
      const status=r.kind==='xpopHold'?{entry}:Object.hasOwn(navigationProfiles,r.kind)?{stateAt:context.state}:{};
      if(r.kind==='target'){
        const target=geometry(r,t,state);
        if(!target||target.margin<(plan?-(r.hysteresis??0):0))continue;
        const {direction}=target;
        const b=basis(r,t,state,forces,lib,inputs);
        if(b)axes=programmedAxes({...active,kind:'align',align:'axis',direction:resolve(b,direction),constrain:r.constrain??'normal'},t,epoch,state,sun,forces,lib,inputs);
      }else axes=programmedAxes(active,t,epoch,state,sun,forces,lib,inputs,status);
      if(axes)return {axes,...(status.navigation&&{navigation:status.navigation}),...(status.reason&&{reason:status.reason}),name:r.name||r.target||profileKinds[r.kind],selection:r,segment:index.get(r),assignment};
      return {axes:null,name:r.name||profileKinds[r.kind],reason:'Undefined alignment or frame'};
    }
    return null;
  }
  return {at,actual,estimate,bias:p.bias,events,plan,inputs,dynamic:!plan&&rules.some(r=>r.kind==='target'||r.light&&r.light!=='any')};
}

export function historySample(axes,source,rate){
  return axes?{valid:true,axes,q:axesQuaternion(axes),source,rate}:{valid:false,source};
}
export function telemetry(table,t,source){
  const row=table.at(t);
  return historySample(row&&quaternionAxes(row.q),source,row?.rate);
}
export function estimateOf(real,p,t){
  if(p?.estimate)return telemetry(p.estimate,t,'Estimate CSV');
  if(!real.valid)return historySample(null,'Unavailable');
  if(!p?.bias)return {...real,source:'Perfect knowledge'};
  const axes=I.map(e=>compose(real.axes,p.bias.reduce((v,d,i)=>rotate(v,I[i],d),e)));
  return historySample(axes,'Fixed XYZ bias');
}
export function attitudeError(a,b){
  if(!a.valid||!b.valid)return null;
  const sign=dot(a.q,b.q)+a.q[3]*b.q[3]<0?-1:1;
  return 4*Math.asin(Math.min(1,Math.hypot(...a.q.map((v,i)=>v-sign*b.q[i]))/2))/RAD;
}

// Evaluate protection only at integration boundaries using state accumulated
// through the previous interval. Both attack and recovery require uninterrupted
// evidence. A suppressed alarm continues accumulating its own timers.
export function protectionController(d,inputs,axes,limits){
  const guards=d.guards??[],memory=guards.map(()=>({active:false})),windows=[];
  let current,last;
  function control(t,state,nominal){
    let winner=-1,shed=false,unknown=false;
    for(const [i,r] of guards.entries()){
      const m=memory[i],flag=r.source==='condition';
      const v=flag?inputs.at(r.conditionId,t):state[r.source];
      const missing=flag?typeof v!=='boolean':!Number.isFinite(v);
      const margin=(r.relation==='above'?1:-1)*(v-r.threshold);
      const asserted=missing?r.failSafe!==false:flag?v:margin>=(m.active?-(r.deadband??0):0);
      if(asserted===m.active)m.since=null;
      else{
        m.since??=t;
        if(t-m.since>=Math.round(1000*((m.active?r.recovery:r.delay)??0))){
          m.active=asserted;m.since=null;
        }
      }
      if(!m.active)continue;
      shed||=!!r.shed;
      if(winner<0||(r.priority??0)>(guards[winner].priority??0)){winner=i;unknown=missing;}
    }
    if(current&&(current.rule!==winner||current.shed!==shed||current.unknown!==unknown)){
      current.end=t;current=null;
    }
    if(winner>=0&&!current){
      current={start:t,rule:winner,shed,unknown,reason:unknown?'Missing input':guards[winner].source};
      windows.push(current);
    }
    let desired=winner<0?nominal:axes(guards[winner],t);
    check(desired,'No control reference at '+new Date(t).toISOString()+'.');
    const reference=desired;
    if(limits.rateDegS||limits.acceleration){
      const goal={q:axesQuaternion(desired)};
      last={...(last?axisStep(last,goal,(t-last.t)/1000,{rateDegS:limits.rateDegS||Infinity,acceleration:limits.acceleration??0}):
        {q:goal.q,speed:[0,0,0]}),t,goal};
      desired=quaternionAxes(last.q);
    }
    return {axes:desired,reference,shed};
  }
  return {control,finish(end){
    if(current)current.end=end;
    return windows;
  }};
}
