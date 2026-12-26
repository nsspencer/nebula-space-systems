import {gimbalPath,gimbalOptions,mountSignals,rayMargin,validateDriveParent,inDriveWindow} from './gimbal.mjs';
import {engineeringScalars} from './mission-sequence.mjs';
import {installAttitudeEvaluator} from './attitude-program.mjs';
import {compileBehavior,behaviorHistory} from './behavior.mjs';
import {pythonHistory} from './behavior-trace.mjs';
import * as attitudeAstronomy from './assets/astronomy.mjs';
import { satelliteRecord, stateAt, geometricSun, busSolution, busInspection, busSchedule, busDriveTasks, busSystems } from './astro.mjs';
import {radioObservables,pathQuantities,carrierQuantities,carrierOptions,liveRadioValue} from './studio-link-budget.mjs';
import {systemsOutputs,systemsParameters,normalizeVehicleSystems,runVehicleSystems,systemsAt,systemsAxis,systemsPose} from './vehicle-systems-model.mjs';
import {antennaReader,mountBasis,phaseCenterM} from './rf-antenna.mjs';
import {installedTiming} from './rf-installation.mjs';
import {waterAltimeter,altimeterChannels} from './civil-altimeter.mjs';
import {linkContext,resolvedProfile,antennaSettings,radioContext} from './rf-paths.mjs';
import {hardware,validateHardware} from './rf-equipment.mjs';
import {downlinkReader,compileRadio} from './studio-link-pass.mjs';
import {radioEdges} from './rf-timing.mjs';
import {locationAt,movingStation,environmentAt,regionMargin,routeBreaks} from './geography.mjs';
import { trajectoryBounds } from './trajectory.mjs';
import {checkProvider} from './analysis-providers.mjs';
import {mountedAxes,fieldMargin,pairedProfile,interpolateProfile,gainAt} from './instrument-math.mjs';
import {arc,slewPath,parseAttitude,createAttitudePath,axesQuaternion,articulated,attitudePhase,phaseWindows} from './attitude-history.mjs';
import {stationKey,stationHorizon} from './station-horizon.mjs';
import {checkCoordinateInputs,checkFormula,scaledFormula,conversionFactor} from './studio-units.mjs';
import { temeToEarthFixed,hasEarthOrientation,dateAxes,observedSun } from './forces.mjs';
import {frameBasis,terrestrialBasis} from './studio-frames.mjs';
import {lunarFields} from './lunar-schema.mjs';
import {lunarFrame,moonOrbiter,moonStation,lunarGeometry,checkOrbit} from './body-services.mjs';
import { solveMaskIntervals, solarIllumination } from './orbit-analysis.mjs';
import { operations, componentSlots, clockOutputs, frameReferenceIssue } from './component-catalog.mjs';
import {clockStats,stability} from './pnt-clock.mjs';
import {nativeParameters,parseMeasurements,measurementAt,paramRef,paramUnit,canBind} from './studio-data.mjs';
import { RAD, AU_KM, add, sub, scale, dot, cross, angle, norm, unit, rotate, project as plane, spin,
  frameAxes, compose, resolve, attitudeAxes, trackStep, clamp, limbClearance, linkBudget, signalMetrics, LIGHT_SPEED_KM_S,
  compileScalar, discFraction } from './component-math.mjs';

export { operations, componentSlots, componentTemplates, instantiateTemplate } from './component-catalog.mjs';
export { compileScalar, formulaFunctions, validateVariables, frameAxes, compose, resolve } from './component-math.mjs';

const DAY = 86400000;
const XYZ = {x:0,y:1,z:2};
const array = ({x,y,z}) => [x,y,z];
const xyz = ([x,y,z]) => ({x,y,z});
const native = new Set(['satellite','point','body']);
const check = (ok,message) => { if (!ok) throw new Error(message); };
const valid = value => typeof value==='boolean'||Number.isFinite(value)||Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
// Internal marker. Numeric callers continue to see null for both classes of
// unavailable value unless they explicitly request a distinct exclusion token.
const EXCLUDED=Symbol('excluded');
const typeOf = node => node?.type ?? operations[node?.op]?.type;
const offsetStep = seconds => Math.max(1, Math.round(seconds*1000));
const squareUnit=a=>/[·/²³^]/.test(a)?'('+a+')²':a+'²';
const formulaUnits=(node,input)=>Object.fromEntries(Object.keys(node.refs??{}).map(k=>[k,input(k)]));

export function componentUnit(id,objects,seen=new Set(),memo=new Map()) {
  if (memo.has(id))return memo.get(id);
  if (seen.has(id)) throw new Error('Circular component dependency.');
  const node = objects.get(id);
  if (!node) return '';
  if (native.has(node.type)) return 'km';
  seen.add(id);
  const refs=node.bindings?Object.fromEntries(node.bindings):node.refs;
  const input = key => componentUnit(refs?.[key],objects,seen,memo);
  let result;
  switch (node.op) {
    case 'calculate':case 'expression':case 'formula':
      result=node.params?.unitPolicy==='checked'?checkFormula(node.params.formula,formulaUnits({refs},input),node.params.unit??'').unit:
        node.params?.unit??'';
      break;
    case 'convertUnit':result=node.params?.unit?.trim()??'m';break;
    case 'liveScalar': result=node.linkUnit??'';break;
    case 'modelInput': {
      const source=objects.get(node.refs.producer);
      result=source?paramUnit(source,node.params.key,k=>componentUnit(k,objects,seen,memo)):'';
      break;
    }
    case 'downlinkValue':result=radioObservables[node.quantity]?.[1];break;
    case 'rfPathValue':case 'rfCarrierValue':
      result=(node.op==='rfPathValue'?pathQuantities:carrierQuantities)[node.params?.quantity??operations[node.op].params.at(-1).default]?.[1];break;
    case 'altimeterValue':result=altimeterChannels[node.params?.quantity??'heightSigmaM']?.[1]??'';break;
    case 'lunarValue':case 'lunarStationValue':case 'lunarRelayValue':
      result=lunarFields[node.params?.quantity??operations[node.op].params[0].default]?.[1]??'';break;
    case 'vehicleValue':result=systemsOutputs[node.params?.quantity??'charge']?.[1]??'';break;
    case 'pntClock':result=clockOutputs[node.params?.quantity??'sigmaNs']?.[1]??'';break;
    case 'property':result=nativeParameters(objects.get(node.refs.object)??{}).find(f=>f.key===node.params.key)?.unit;break;
    case 'arithmetic': {
      const a=input('a')||'1',b=input('b')||'1',op=node.params.operator;
      result=op==='divide'?(a===b?'1':b==='1'?a:a+'/('+b+')'):
        op==='multiply'?(a==='1'?b:b==='1'?a:a===b?squareUnit(a):a+'·'+b):a;
      break;
    }
    case 'scale': case 'magnitude': case 'rotate': case 'projection': case 'component': case 'frameProjection':
      result=input('vector'); break;
    case 'sum': case 'difference': result=input('a')||input('b'); break;
    case 'dot': case 'cross': {
      const a=input('a'), b=input('b');
      result=!a||!b?'':a==='1'?b:b==='1'?a:a===b?squareUnit(a):a+'·'+b;
      break;
    }
    case 'derivative': result=(input('value')||'1')+'/s'; break;
    case 'integral': result=(input('value')||'1')+'·s'; break;
    case 'restrict':case 'gate': result=input('value'); break;
    default: result=operations[node.op]?.unit||node.params?.unit||'';
  }
  seen.delete(id);
  if(result.length>128)result='';
  memo.set(id,result);
  return result;
}

export function validateComponent(node,objects) {
  const {slots,fn,samples,links,...result}=prepareComponent(node,objects);
  return result;
}

function controllerSpec(node,objects,params=node.params){
  return compileBehavior(params,Object.fromEntries(Object.entries(node.refs??{}).map(([k,id])=>[k,objects.get(id)?.type])));
}
function prepareComponent(node,objects) {
  check(node && Object.hasOwn(operations,node.op),'Unknown operation.');
  if(node.external!=null)checkProvider(node);
  const schema=operations[node.op];
  check(!node.type||node.type===schema.type,'Component output type does not match the operation.');
  if(!schema.dynamicInputs&&!schema.behaviorInputs) {
    for(const key of Object.keys(node.refs??{})) check(schema.slots.some(f=>f.key===key)||
      schema.params.some(f=>paramRef(f.key)===key&&canBind({...node,type:schema.type},f)),'Unknown input '+key+' on '+schema.label+'.');
  }
  for (const key of Object.keys(node.params??{})) check(schema.params.some(f=>f.key===key),'Unknown parameter '+key+' on '+schema.label+'.');
  const params={};
  for (const field of schema.params) {
    // Existing scenarios may keep newer sweepable parameters only in the profile.
    const saved=node.op==='downlinkRate'?node.downlink?.[field.key]:undefined;
    const value=node.params?.[field.key] ?? saved ?? (node.op==='downlinkRate'&&field.key==='rxMHz'?params.frequencyMHz:field.default);
    if (field.type==='number') check(Number.isFinite(value) && value>=(field.min??-Infinity) && value<=(field.max??Infinity),
      'Check '+field.label+'.');
    else if (field.type==='select') check(typeof value==='string'&&Object.hasOwn(field.options,value),'Choose a valid '+field.label+'.');
    else if (field.key==='unit') check(typeof value==='string'&&value.length<=24&&!/[<>\x00-\x1f]/.test(value),'Use a unit label of up to 24 characters.');
    else if(field.key==='program'&&schema.behaviorInputs)check(typeof value==='string','Use JSON text for the controller program.');
    else if(field.key!=='formula'&&field.key!=='csv')check(typeof value==='string'&&value.length<=(['profile','obstructions'].includes(field.key)?8192:256),'Check '+field.label+'.');
    params[field.key]=value;
  }
  let fn=null,profile;
  if(Object.hasOwn(hardware,node.op)){
    validateHardware(node,key=>objects.get(key));
    profile=params[hardware[node.op].axis];
  }
  if(node.op==='frameDirection'||node.op==='frameProjection')
    check(objects.get(node.refs?.basis)?.op==='namedFrame','Select a named coordinate system as the basis.');
  if(node.op==='rfAntenna'){
    const ant=antennaSettings(node);
    validateDriveParent(ant,objects.get(node.refs.parent)?.record?.[16]?.attitudeProgram);
    if(ant.installation)check(objects.get(node.refs.parent)?.record,'Attach a shared LVLH installation to a spacecraft.');
    profile=antennaReader(ant)(ant.frequencyMHz,0,0);
  }
  if(node.op==='waterAltimeter'){
    const mount=objects.get(node.refs?.mount);
    check(mount?.op==='rfAntenna'&&mount.antenna?.installation&&objects.get(mount.refs.parent)?.record,
      'Insert an RF antenna on the spacecraft and enable Shared installation & oscillator before choosing it here.');
    check(params.mode!=='observed'||node.refs?.[paramRef('observedM')]||params.observedM>0,
      'Enter a positive measured range or link the measured range field to a data series.');
  }
  if(node.op==='altimeterValue')check(objects.get(node.refs?.instrument)?.op==='waterAltimeter','Choose a nadir altimeter as the source.');
  if(node.op==='downlinkRate'){
    if(node.refs.upstream){
      const previous=objects.get(node.refs.upstream);
      check(previous?.op==='downlinkRate'&&previous.refs.station===node.refs.satellite,'Previous RF hop must end at this transmitter.');
    }
    linkContext(objects.get(node.refs.satellite),objects.get(node.refs.station));
    resolvedProfile(node,id=>objects.get(id),params);
  }
  if(node.op==='downlinkValue')check(objects.get(node.refs?.rate)?.op==='downlinkRate'&&Object.hasOwn(radioObservables,node.quantity),
    'Choose a valid RF link and budget quantity.');
  if(node.op==='rfPathValue'||node.op==='rfCarrierValue'){
    const rate=objects.get(node.refs?.rate);
    check(rate?.op==='downlinkRate','Select the RF rate component of an adaptive link or relay hop.');
    if(node.op==='rfCarrierValue')check(Object.hasOwn(carrierOptions(rate,objects),params.carrier),
      'Select an incident signal or a uniquely named manual signal on this RF path.');
  }
  if(node.op==='vehicleBus'){
    systemsParameters(params);
    check(!Object.keys(node.refs??{}).some(k=>k.startsWith('parameter-')),
      'Vary hardware parameters between runs or connect the payload power and availability fields.');
    if(node.refs?.payloadSource)check(componentUnit(node.refs.payloadSource,objects)==='W','Supply the payload load in watts.');
  }
  if(node.op==='lunarOrbit')checkOrbit(params);
  if(node.op.startsWith('lunar')&&node.op.endsWith('Value'))check(objects.get(node.refs?.orbiter)?.op==='lunarOrbit'&&
    (node.op!=='lunarStationValue'||objects.get(node.refs?.station)?.op==='lunarStation'),
    'Choose a Moon orbiter and Moon station from Lunar mission.');
  if(node.op==='vehicleValue'||node.op==='vehicleAxis')
    check(objects.get(node.refs?.bus)?.op==='vehicleBus','Choose the spacecraft systems object as the model source.');
  if(node.op==='directionRule')check(objects.get(node.refs.vector)?.op==='selectDirection','Choose a conditional direction.');
  if(['mountX','mountRate','mountError','mountAcceleration'].includes(node.op))
    check(objects.get(node.refs.vector)?.op==='mountMotion','Choose a limited mount motion.');
  if((Object.hasOwn(mountSignals,node.op)&&node.op!=='mountAcceleration')||node.op==='mountService'||node.op==='mountClearance'||node.op==='mountClear'){
    const mount=objects.get(node.refs.vector);
    check(mount?.op==='mountMotion'&&mount.params.mountModel==='joints','Choose a mechanical mount.');
  }
  if(node.op==='mountService')check(Number.isSafeInteger(params.task),'Choose an integer task ID.');
  if(node.op==='mountMotion'){
    gimbalOptions(params);
    validateDriveParent(params,objects.get(node.refs.object)?.record?.[16]?.attitudeProgram);
    check(params.mountModel==='joints'||params.rateDegS||params.acceleration,'Enable a rate or acceleration limit.');
    check(!Object.keys(node.refs).some(k=>k.startsWith('parameter-')),'Use fixed motion limits for each run.');
  }
  if(node.op==='assignmentWindow'){
    check(Number.isInteger(params.rule),'Select an integer rule number or zero for all rules.');
    check(params.series!=='violations'||!params.rule,'Realized constraints apply throughout the schedule. Use rule zero.');
  }
  if(node.op==='attitudePath'){
    if(params.mode!=='law')parseAttitude(params.csv);
    else check(!params.csv,'Remove the attitude file when using the generated pointing law.');
    check(!Object.keys(node.refs).some(k=>k.startsWith('parameter-')),
      'Use fixed dynamics within each history. Vary limits between study cases.');
  }
  if(['attitudeX','trackingRate','trackingError','hingeAngle','pointingPhase'].includes(node.op))
    check(objects.get(node.refs.history)?.op==='attitudePath','Choose a spacecraft attitude history.');
  if(node.op==='instrumentField'&&params.shape==='custom')profile=pairedProfile(params.profile,'field');
  if(node.op==='directionalGain'&&params.pattern==='table')profile=pairedProfile(params.profile,'gain');
  if(node.op==='horizonElevation'){
    profile=pairedProfile(params.profile,'horizon');
    const station=objects.get(node.refs?.station)?.point;
    check(!params.site||!station||stationKey(station)===params.site,'Station moved. Recompute or clear the terrain mask in device properties.');
  }
  if(schema.behaviorInputs)fn=controllerSpec(node,objects,params);
  if(['behaviorValue','behaviorMode','behaviorDirection'].includes(node.op)){
    const root=objects.get(node.refs?.controller);
    check(root?.op==='behavior','Choose a stateful controller.');
    const model=controllerSpec(root,objects);
    const names=node.op==='behaviorMode'?model.states:node.op==='behaviorDirection'?model.vectorKeys:model.names;
    check(names.includes(params.key),'Unknown behavior output “'+params.key+'”. Choose '+names.join(', ')+'.');
  }
  if(schema.dynamicInputs)fn=compileScalar(params.formula,Object.keys(node.refs??{}));
  else if(node.op==='formula'||node.op==='expression')fn=compileScalar(params.formula,node.op==='expression');
  const slots=componentSlots(node);
  for (const slot of slots) {
    check(slot.types.includes(typeOf(objects.get(node.refs?.[slot.key]))),schema.dynamicInputs?
      'Choose a scalar for “'+slot.key+'”.':'Choose a valid '+slot.label+' for '+schema.label+'.');
  }
  if(fn&&params.unitPolicy==='checked'){
    checkCoordinateInputs(node,objects);
    const units=formulaUnits(node,key=>componentUnit(node.refs[key],objects));
    fn=scaledFormula(fn,checkFormula(params.formula,units,params.unit));
  }
  if(node.op==='convertUnit'){
    const factor=conversionFactor(componentUnit(node.refs.value,objects),params.unit);
    fn=values=>values.value*factor;
  }
  if(node.external&&node.op==='threshold'){
    checkCoordinateInputs(node,objects);
    const factor=conversionFactor(componentUnit(node.refs.value,objects),node.external.unit);
    fn=values=>(values.value*factor-params.threshold)*(params.relation==='gte'?1:-1);
  }
  if(node.op==='directionalGain'||node.op==='horizonElevation'){
    const u=componentUnit(node.refs[node.op==='directionalGain'?'angle':'azimuth'],objects);
    check(!u||u==='°','Choose an angular field in degrees.');
  }
  const links=schema.params.filter(f=>node.refs?.[paramRef(f.key)]);
  for(const f of links){
    const unit=paramUnit(node,f.key,k=>componentUnit(k,objects)),source=componentUnit(node.refs[paramRef(f.key)],objects);
    check(!unit||unit===source,f.label+' requires a source in '+unit+'.');
  }
  if(node.op==='measurements'){
    check(params.source.trim()&&params.frame.trim()&&params.unit.trim(),'Enter the series units, reference context and data version.');
    const samples=parseMeasurements(params.csv);
    return {...node,type:schema.type,params,slots,fn,samples};
  }
  if(node.op==='modelInput'){
    const owner=objects.get(node.refs.producer);
    check(operations[owner?.op]?.params.some(f=>f.type==='number'&&f.key===params.key),
      'Choose a numeric input on the referenced component.');
  }
  if(node.op==='property'){
    const source=objects.get(node.refs.object);
    if(source.record||source.point)check(nativeParameters(source).some(q=>q.key===params.key),
      (source.name||source.id)+' has no property “'+params.key+'”. Choose a compatible object or replace the field in '+(node.name||'this component')+'.');
  }
  if(node.op==='missionWindow'){
    check(Number.isSafeInteger(params.uid),'Choose a whole segment ID from the spacecraft’s Time fields.');
    const source=objects.get(node.refs.satellite);
    if(source.record){
      const segment=source.record[16]?.sequence?.segments.find((s,i)=>(s.uid??i+1)===params.uid);
      check(segment,(node.name||'Segment window')+' references missing mission segment '+params.uid+
        '. Update or remove this interval in Components before deleting the segment.');
      check(segment.type==='finite'||segment.type==='coast',
        segment.name+' has zero duration. Choose a coast or finite burn for '+(node.name||'this interval')+'.');
    }
  }
  if (params.frame) {
    const issue=frameReferenceIssue(params.frame,objects.get(node.refs.object));
    check(!issue,issue);
  }
  if (node.op==='between') check(params.low<=params.high,'Lower bound exceeds upper bound.');
  if (node.op==='window') check(params.endSeconds>params.startSeconds,'End offset must follow the start offset.');
  if(node.op==='arithmetic'&&!['multiply','divide'].includes(params.operator))
    check((componentUnit(node.refs.a,objects)||'1')===(componentUnit(node.refs.b,objects)||'1'),'Arithmetic requires matching units. Convert one input before combining.');
  if (['sum','difference','compare'].includes(node.op)) {
    const a=componentUnit(node.refs.a,objects),b=componentUnit(node.refs.b,objects);
    check(!a||!b||a===b,'The two operands must have matching units.');
  }
  if (node.op==='battery') {
    const unit=componentUnit(node.refs.power,objects);
    check(!unit||unit==='W','Battery input must be in watts.');
  }
  return {...node,type:schema.type,params,slots,fn,...(profile!=null?{profile}:{}),...(links.length?{links}:{})};
}

function join(rows, gap=0) {
  const result=[];
  for (const {start,end} of [...rows].sort((a,b)=>a.start-b.start)) {
    if (end<=start) continue;
    const last=result.at(-1);
    if (last && start<=last.end+gap) last.end=Math.max(last.end,end);
    else result.push({start,end});
  }
  return result;
}
function both(a,b) {
  let i=0,j=0;
  const result=[];
  while(i<a.length&&j<b.length) {
    const start=Math.max(a[i].start,b[j].start),end=Math.min(a[i].end,b[j].end);
    if(end>start)result.push({start,end});
    if(a[i].end<=b[j].end)i++;else j++;
  }
  return result;
}
function minus(a,b) {
  const result=[];
  let j=0;
  for(const row of a){
    let start=row.start;
    while (b[j]?.end<=start)j++;
    for(let i=j;i<b.length&&b[i].start<row.end;i++){
      if(b[i].start>start)result.push({start,end:b[i].start});
      start=Math.max(start,b[i].end);
    }
    if(start<row.end)result.push({start,end:row.end});
  }
  return result;
}
const duration = rows => rows.reduce((sum,r)=>sum+r.end-r.start,0);
function contains(rows,time) {
  let lo=0,hi=rows.length;
  while(lo<hi) {
    const mid=(lo+hi)>>>1;
    if (rows[mid].end<=time)lo=mid+1;else hi=mid;
  }
  return !!rows[lo] && rows[lo].start<=time;
}

function eventSets(op,inputs,p,domain) {
  if (op==='window') {
    const base=domain[0].start;
    return {yes:both(domain,[{start:base+Math.round(p.startSeconds*1000),end:base+Math.round(p.endSeconds*1000)}]),known:domain};
  }
  const {source,a,b}=inputs;
  if (source) {
    const {yes,known}=source;
    if (op==='not')return {known,yes:minus(known,yes)};
    if (op==='shift'){
      const ms=Math.round(p.seconds*1000);
      const shifted=rows=>both(domain,rows.map(r=>({start:r.start+ms,end:r.end+ms})));
      return {known:shifted(known),yes:shifted(yes)};
    }
    if (op==='minDuration')return {known,yes:yes.filter(row=>row.end-row.start>=p.seconds*1000)};
    if (op==='trim')return {known,yes:join(yes.map(row=>({start:row.start+Math.round(1000*p.startSeconds),end:row.end-Math.round(1000*p.endSeconds)})))};
    if (op==='bridge')return {known,yes:known.flatMap(span=>join(both([span],yes),p.seconds*1000))};
  }
  // Three-valued logic. Missing measurements do not turn into opportunities
  // under negation, and a known true operand still satisfies a union.
  const falseA=minus(a.known,a.yes),falseB=minus(b.known,b.yes);
  const yes=op==='or'?join([...a.yes,...b.yes]):both(a.yes,op==='minus'?falseB:b.yes);
  const no=op==='or'?both(falseA,falseB):join([...falseA,...(op==='minus'?b.yes:falseB)]);
  return {yes,known:join([...yes,...no])};
}

// Clock profiles use elapsed SI seconds from calibration. Advance directly to
// the requested sample so scrubbing a long scenario needs no clock history.
function clockValue(p,t) {
  if(t<0)return null;
  if(p.quantity==='adev')return t>0?stability(p,t):null;
  if(p.quantity==='adevTau')return stability(p,p.tauS);
  const {meanS,meanY,sigmaS,sigmaY}=clockStats(p,t);
  const aging=Math.abs(p.agingPpbDay)*t/86400;
  switch(p.quantity){
    case 'sigmaNs':return sigmaS*1e9;
    case 'sigmaPpb':return sigmaY*1e9;
    case 'meanNs':return meanS*1e9;
    case 'meanPpb':return meanY*1e9;
    case 'boundNs':return Math.abs(p.biasNs)+t*(Math.abs(p.offsetPpb)+aging/2)+p.k*sigmaS*1e9;
    case 'boundPpb':return Math.abs(p.offsetPpb)+aging+p.k*sigmaY*1e9;
  }
}

function clockDetails(p,t){
  if(!p)return [{label:'Clock input unavailable',value:null}];
  if(t<0)return [{label:'Seconds until calibration',value:-t,unit:'s'}];
  const rows=[{label:'Time since calibration',value:t,unit:'s'}];
  const add=(label,value,unit)=>rows.push({label,value,unit});
  if(p.quantity.startsWith('adev')){
    const tau=p.quantity==='adev'?t:p.tauS;
    add('Averaging time',tau,'s');
    if(tau>0){
      add('White FM',p.whitePpb*Math.sqrt(p.tauS/tau),'ppb');
      add('Random walk FM',p.walkPpb*Math.sqrt(tau/p.tauS),'ppb');
    }
  }else if(p.quantity.endsWith('Ns')){
    add('Initial time σ',p.phaseSigmaNs,'ns');
    add('Initial frequency contribution',p.frequencySigmaPpb*t,'ns');
    add('White FM contribution',p.whitePpb*Math.sqrt(t*p.tauS),'ns');
    add('Random walk contribution',p.walkPpb*t*Math.sqrt(t/p.tauS),'ns');
    add('Signed mean',clockStats(p,t).meanS*1e9,'ns');
  }else{
    add('Initial frequency σ',p.frequencySigmaPpb,'ppb');
    add('White FM contribution',p.whitePpb*Math.sqrt(p.tauS/p.gateS),'ppb');
    add('Random walk contribution',p.walkPpb*Math.sqrt(3*t/p.tauS),'ppb');
    add('Signed mean',clockStats(p,t).meanY*1e9,'ppb');
  }
  if(p.quantity.startsWith('bound'))add('Design margin',p.k,'σ');
  return rows;
}

export function createEvaluator({project,library,objects,astronomy,eventStepSeconds=10},shared,override) {
  const all = shared?.all??new Map();
  if (!shared) {
    for (const id of ['earth','sun','moon']) all.set(id,{id,type:'body'});
    for (const record of project.records??[]) {
      const id='sat:'+record[0]; all.set(id,{id,type:'satellite',record});
    }
    for (const [index,point] of (project.targets??[]).entries()) {
      const id='point:'+(point.id??'target-'+index); all.set(id,{id,type:'point',point});
    }
    for (const [id,node] of objects??[]) all.set(id,node);
  }
  // Grid sites share compiled definitions and native states. Point-dependent
  // results and time histories always belong to the individual observer.
  const orbits=shared?.orbits??new Map(), nativeCache=shared?.cache;
  const {start,end}=project;
  // A graphics member changes explicit input references, never the project's
  // Earth orientation or the underlying vehicles. Resolve those just once.
  const definitions=shared?.member??all;
  const common=shared?.member?shared.common:[...all.values()].find(n=>n.record&&hasEarthOrientation(n.record[16]?.forces))?.record[16].forces;
  function withMember(member){
    return createEvaluator({project,library,astronomy,eventStepSeconds},{all,orbits,member,common,original:prepare});
  }
  function terrestrial(ctx,forces=common,itrf=false){
    if(!forces&&!itrf)return null;
    if(forces?.eop?.length&&(ctx.time<forces.eop[0][0]||ctx.time>=forces.eop.at(-1)[0]+DAY))return null;
    const frames=itrf?(ctx.itrf??=new Map()):(ctx.frames??=new Map());
    if(!frames.has(forces))frames.set(forces,terrestrialBasis(ctx.time,forces,library,itrf));
    return frames.get(forces);
  }
  function station(node,ctx,forces){
    if(node.route){
      const moving=movingStation(node.point,ctx.time,library);
      if(!moving)return null;
      node={...node,...moving};
    }
    const frame=terrestrial(ctx,forces);
    if(frame){
      const v=array(node.fixed);
      const speed=compose(frame.rate,v);
      return {p:compose(frame.basis,v),v:node.rate?add(speed,compose(frame.basis,node.rate)):speed,site:node.site,
        ...(node.body&&{body:node.body.map(a=>compose(frame.basis,a))}),
        enu:frameAxes('ENU',node,0).map(axis=>compose(frame.basis,axis))};
    }
    const p=array(library.ecfToEci(node.fixed,ctx.gmst));
    return {p,v:node.rate?add(spin(p),array(library.ecfToEci(xyz(node.rate),ctx.gmst))):spin(p),site:node.site,
      ...(node.body&&{body:node.body.map(a=>array(library.ecfToEci(xyz(a),ctx.gmst)))})};
  }
  check([start,end].every(Number.isSafeInteger)&&end>start,'A UTC project window is required.');
  const prepared=new Map(),visiting=new Set(),times=new Map(),sets=shared?.member?.sets??new Map(),tracks=new Map(),linkedCache=new Map();
  // Pin each immutable design once per evaluator. Grid sites and trade
  // overrides have their own native objects, so their values never leak.
  const physical=new Map();
  const systemRuns=new Map();
  function systems(model){
    const {payloadSource,payloadGate,satellite}=model.refs;
    // A grid replacement cannot affect a spacecraft-only model. Histories with
    // site-dependent power schedules must remain local to each evaluator.
    const bound=prepare(satellite);
    if(bound.record[16]?.attitudeProgram?.dynamics?.modelId===model.id)return busSystems(bound.orbit,library);
    const memo=shared&&!payloadSource&&!payloadGate?(shared.systems??=new Map()):systemRuns;
    if(!memo.has(model.id)){
      const vehicle=prepare(satellite),settings=normalizeVehicleSystems(project,model.params);
      const loads={power:payloadSource&&((t)=>at(payloadSource,t)),gate:payloadGate&&((t)=>at(payloadGate,t))};
      memo.set(model.id,runVehicleSystems(vehicle.record,settings,library,undefined,vehicle.orbit,loads));
    }
    return memo.get(model.id);
  }
  const domain=[{start,end}];
  const mountPaths=new Map();
  // A relative quaternion avoids losing tiny rotations to acos(1).
  // Resolve each endpoint in the same inertial frame before subtraction.
  function angularRate(id,time,node,s,history,component,halfStep){
    const orbit=prepare(id).orbit,program=orbit.custom?.attitudeProgram;
    const rule=program?.rules?.[s.segment];
    const spin=Math.abs(rule?.spin??0)+Math.abs(rule?.precession??0);
    const step=Math.max(1,Math.floor(Math.min(halfStep*1000,spin?45000/spin:Infinity)));
    const at=s[history];
    const measured=history==='estimated'&&program?.estimateCsv||history!=='commanded'&&
      (program?.actualCsv||program?.dynamics||orbit.custom?.busRateDegS||orbit.custom?.busAcceleration);
    // A command discontinuity is not a finite angular velocity. Take the
    // one-sided derivative of the active rule instead of spanning a switch.
    function beside(t){
      if(t===time)return s;
      const v=bus(id,t);
      if(!v?.[history].valid)return s;
      if(!measured&&(s.segment!==v.segment||s.attitude!==v.attitude||s.transition!==v.transition||
        s.assignment?.start!==v.assignment?.start||s.preparing?.start!==v.preparing?.start))return s;
      return v;
    }
    const a=beside(Math.max(node.start,time-step)),b=beside(Math.min(node.end,time+step));
    if(!(b.time>a.time))return null;
    const inertial=sample=>{
      const basis=dateAxes(sample.time);
      return axesQuaternion(sample[history].axes.map(v=>resolve(basis,v)));
    };
    const w=scale(arc(inertial(a),inertial(b)),1000/(b.time-a.time));
    if(component==='total')return norm(w);
    return dot(w,resolve(dateAxes(time),at.axes[XYZ[component]]));
  }
  function bus(id,t){
    const ctx=context(t),cache=ctx.missionDirections??=new Map();
    if(!cache.has(id)){
      const sat=state(id,t);
      cache.set(id,sat&&busSolution(prepare(id).orbit,t,library,{position:xyz(sat.p),velocity:xyz(sat.v),
        inertialVelocity:sat.inertial&&xyz(sat.inertial)}));
    }
    return cache.get(id);
  }
  // Keep the selected command separate from the physical pose. A direction
  // jump is a change in setpoint, never a target velocity or an instant slew.
  function selectedRule(node,t){
    let ordinal=1;
    const owner=node.owner;
    while(node.op==='selectDirection'&&node.owner===owner){
      const active=at(node.refs.when,t);
      if(active==null)return null;
      if(active)return ordinal;
      node=prepare(node.refs.no);
      ordinal++;
    }
    return 0;
  }
  function switchingCommand(primary){
    let root=prepare(primary);
    if(root.op==='mountAxis')root=prepare(root.refs.primary);
    if(root.op!=='selectDirection'&&root.op!=='behaviorDirection')return null;
    const cuts=new Set(),seen=new Set();
    const ticks=new Set();
    function visit(node){
      if(seen.has(node.id))return;
      seen.add(node.id);
      if(node.op==='behaviorMode'||node.op==='behaviorDirection'){
        ticks.add(prepare(node.refs.controller).fn.step);
        return;
      }
      if(node.op==='window'){
        for(const s of [node.params.startSeconds,node.params.endSeconds])cuts.add(start+Math.round(s*1000));
      }
      if(node.type==='interval'||node.op==='selectDirection')
        for(const id of Object.values(node.refs))if(id)visit(prepare(id));
    }
    visit(root);
    // Merge controller knots lazily. Never expand a multi-day run into an
    // array of clock times just to display its first camera frame.
    // Keep the number of intermediate commands per history knot bounded
    // even when a fine controller drives a comparatively slow mount.
    if(ticks.size)cuts.maxStepMs=Math.min(...ticks);
    if(ticks.size)cuts.between=(a,b)=>{
      const times=new Set();
      for(const dt of ticks){
        for(let i=Math.floor((a-start)/dt)+1;start+i*dt<=b;i++)times.add(start+i*dt);
      }
      return times;
    };
    return {cuts,selection(t){
      let node=root;
      while(node.op==='selectDirection'){
        const active=at(node.refs.when,t);
        if(active==null)return null;
        node=prepare(active?node.refs.yes:node.refs.no);
      }
      return node.id;
    }};
  }
  function mountSample(id,t){
    const n=prepare(id),r=n.refs;
    function base(time){
      if(n.params.limitFrame==='inertial')return [[1,0,0],[0,1,0],[0,0,1]];
      const primary=prepare(r.primary);
      if(primary.op==='mountAxis'&&prepare(primary.refs.primary).op==='attitudePath')
        return attitudeSample(primary.refs.primary,time)?.axes;
      if(prepare(r.object).record){
        const pose=bus(r.object,time);
        return pose?.realized.axes;
      }
      return axes(r.object,'ENU',time);
    }
    if(!mountPaths.has(id)){
      const build=n.params.mountModel==='joints'?gimbalPath:slewPath;
      const switching=build===slewPath&&switchingCommand(r.primary);
      mountPaths.set(id,build(n.start,n.end,n.params,time=>{
        if(switching)time=Math.floor(time);
        const z=at(r.primary,time),x=at(r.reference,time),frame=base(time);
        const desired=z&&x&&mountedAxes(z,x,z);
        if(!desired||!frame)return null;
        const axes=desired.map(axis=>resolve(frame,axis));
        return switching?{axes,selection:switching.selection(time)}:axes;
      },build===gimbalPath?busDriveTasks(prepare(r.object).orbit,library,n.params):switching?.cuts));
    }
    const cache=context(t).mounts??=new Map();
    if(!cache.has(id)){
      const path=mountPaths.get(id),row=path.at(t),frame=base(t);
      cache.set(id,row&&frame?{...row,frame,blockers:path.blockers,axes:row.axes.map(axis=>compose(frame,axis))}:null);
    }
    return cache.get(id);
  }
  const attitudePaths=new Map(),phaseSets=new Map();
  function attitudePath(id){
    if(!attitudePaths.has(id)){
      const n=prepare(id),refs=n.refs;
      const switching=n.params.mode==='law'?switchingCommand(refs.primary):null;
      const path=createAttitudePath({start:n.start,end:n.end,epoch:start,params:n.params,events:switching?.cuts,
        initial:t=>{const frame=axes(refs.satellite,'LVLH',t);return frame&&axesQuaternion(frame);},
        command:t=>{
          if(switching)t=Math.floor(t);
          const z=at(refs.primary,t),x=at(refs.reference,t);
          const frame=z&&x&&mountedAxes(z,x,z);
          return frame?{q:axesQuaternion(frame),hinge:0,selection:switching?.selection(t)}:null;
        }});
      attitudePaths.set(id,path);
    }
    return attitudePaths.get(id);
  }
  function attitudeSample(id,t){
    const ctx=context(t),values=ctx.attitudes??=new Map();
    if(!values.has(id))values.set(id,attitudePath(id).at(t));
    return values.get(id);
  }
  function pointingStatus(id,t){
    const gate=prepare(id),{history,boresight}=gate.refs;
    const body=prepare(history),sample=attitudeSample(history,t);
    return attitudePhase(sample,sample&&at(boresight,t),state(body.refs.satellite,t)?.p,
      body.params.sunKeepoutDeg?state('sun',t)?.p:null,t,body.params);
  }
  function pointingWindows(id){
    const {history,boresight}=prepare(id).refs;
    if(!phaseSets.has(boresight))phaseSets.set(boresight,phaseWindows(attitudePath(history),t=>pointingStatus(id,t),start,end));
    return phaseSets.get(boresight);
  }
  function prepare(id) {
    if(prepared.has(id)) return prepared.get(id);
    const specialist=all.get(id);
    if(specialist?.scienceLink){
      check(specialist.guardScience,'Rebuild the scientific link before sampling '+id+'.');
      specialist.guardScience(all,override);
    }
    if(specialist?.specialist){
      check(specialist.guardSpecialist,'Rebuild the study graph before sampling '+id+'.');
      specialist.guardSpecialist(all,override);
    }
    // The varying location gets a new state, but definitions reference it
    // by ID. Compile each expression once even when mapping 50,000 sites.
    if(override?.id!==id&&shared?.prepared?.has(id)){
      const compiled=shared.prepared.get(id);
      if(!compiled.reader||!override)return compiled;
      // A linked result captures its inputs. Reusing the original reader for
      // every grid point would repeat the station's value across the map.
      if(compiled.reader.forSite){
        const node={...compiled,reader:compiled.reader.forSite(override)};
        prepared.set(id,node);
        return node;
      }
    }
    check(!visiting.has(id),'Circular component dependency at '+id+'.');
    const source=override?.id===id?override:definitions.get(id);
    check(source,'Missing component '+id+'.');
    visiting.add(id);
    try {
      const isNative=native.has(source.type);
      if(shared?.member&&isNative)return shared.original(id);
      // A checked scalar expression has the same input types and units for
      // compatible members. Reuse its compiled function but re-intersect the
      // time bounds below against the substituted dependencies.
      const compiled=shared?.member&&source===all.get(id)&&
        (operations[source.op]?.dynamicInputs||['expression','formula'].includes(source.op))&&shared.original(id);
      const node=isNative?{...source}:compiled?{...compiled}:prepareComponent(source,definitions);
      if(node.op==='access'&&(node.inheritConstraints||node.limitOwner)){
        for(const key of node.limitOwner?[node.limitOwner]:[node.refs.from,node.refs.to]){
          const horizon=project.workspace?.constraints?.[key]?.horizon;
          if(!horizon)continue;
          const point=all.get(key)?.point;
          const {floor}=stationHorizon(point,horizon);
          (node.horizons??=new Map()).set(key,{floor,site:stationKey(point)});
        }
      }
      if(source.live){
        const inputs=override?new Map(all).set(override.id,override):all;
        node.reader=source.linkReader({library,astronomy,objects:inputs,cache:linkedCache});
      }
      node.start=start; node.end=end;
      if(node.op==='pntClock'&&!node.refs?.[paramRef('offsetS')]){
        const first=start+Math.round(node.params.offsetS*1000)+(node.params.quantity==='adev'?1:0);
        node.start=Math.max(start,first);
      }
      if(node.external){
        node.start=Math.max(start,node.external.from);node.end=Math.min(end,node.external.until);
      }
      if (node.type==='satellite') {
        const bounds=trajectoryBounds(node.record);
        // A shared trade pool can reuse position samples but a live pointing
        // plan depends on this case's upstream Workbench definitions.
        if(shared&&node.record[16]?.attitudeInputs)node.orbit=satelliteRecord(node.record,library);
        else{
          if(!orbits.has(id))orbits.set(id,satelliteRecord(node.record,library));
          node.orbit=orbits.get(id);
        }
        node.start=Math.max(start,bounds.analysisStart);
        node.end=Math.min(end,bounds.end);
      } else if (node.type==='point') {
        const {latitude,longitude,heightKm=0}=node.point;
        check(Number.isFinite(latitude)&&Math.abs(latitude)<=90&&Number.isFinite(longitude)&&Math.abs(longitude)<=180&&Number.isFinite(heightKm),'Invalid ground point.');
        node.site={latitude:latitude*RAD,longitude:longitude*RAD,height:heightKm};
        node.fixed=library.geodeticToEcf(node.site);
        if(node.point.geometry?.kind==='route'){
          node.route=true;
          node.start=Math.max(start,node.point.geometry.vertices[0][3]);
          node.end=Math.min(end,node.point.geometry.vertices.at(-1)[3]);
        }
      } else if (!isNative) {
        for(const slot of node.slots) {
          const dep=prepare(node.refs[slot.key]);
          if (node.op==='behavior'||node.op==='selectDirection'||node.op==='directionRule'||node.op==='rfEnvironment'||node.type==='interval'||node.op==='property'||node.op==='modelInput'||node.op==='available'||(node.op==='pointing'&&slot.key==='target'&&node.params.law!=='target')||
            (node.op==='attitudePath'&&node.params.mode!=='law'&&slot.key!=='satellite')) continue;
          node.start=Math.max(node.start,dep.start); node.end=Math.min(node.end,dep.end);
        }
      }
      prepared.set(id,node);
      return node;
    } finally {
      visiting.delete(id);
    }
  }
  function context(time) {
    if(times.has(time))return times.get(time);
    const jd=time/DAY+2440587.5;
    const ctx={time,jd,gmst:library.gstime(jd),state:new Map(),values:new Map(),solar:new Map()};
    if(times.size>=16)times.delete(times.keys().next().value);
    times.set(time,ctx);
    return ctx;
  }
  function body(id,time) {
    if(id==='earth')return [0,0,0];
    if(id==='sun')return array(geometricSun(time,library));
    if(id==='moon' && astronomy) {
      const moon=astronomy.GeoMoon(new Date(time));
      return scale(compose(dateAxes(time),array(moon)),astronomy.KM_PER_AU);
    }
    return null;
  }
  function centerPosition(center,time){
    const key=center.toLowerCase();
    if(['earth','sun','moon'].includes(key))return body(key,time);
    if(!astronomy?.HelioVector)return null;
    const date=new Date(time);
    const p=sub(array(astronomy.HelioVector(center,date)),array(astronomy.HelioVector('Earth',date)));
    return scale(compose(dateAxes(time),p),astronomy.KM_PER_AU);
  }
  function relativeOrbit(p,time){
    if(!astronomy?.MassProduct)return null;
    const mu=astronomy.MassProduct(p.center)*astronomy.KM_PER_AU**3/86400**2;
    const dt=(time-(project.epoch??start))/1000-p.epochOffsetS;
    const a=p.axisKm,e=p.eccentricity;
    const mean=(p.meanDeg*RAD+Math.sqrt(mu/a**3)*dt)%(2*Math.PI);
    // Bracket the eccentric anomaly even for high-eccentricity orbits.
    let low=mean-e,high=mean+e;
    for(let i=0;i<55&&high>low;i++){
      const E=(low+high)/2;
      if(E-e*Math.sin(E)>mean)high=E;else low=E;
    }
    const E=(low+high)/2;
    const perifocal=[a*(Math.cos(E)-e),a*Math.sqrt(1-e*e)*Math.sin(E),0];
    const z=[0,0,1];
    const eq=rotate(rotate(rotate(perifocal,z,p.periDeg),[1,0,0],p.inclinationDeg),z,p.nodeDeg);
    return compose(dateAxes(time),eq);
  }
  function state(id,time) {
    const ctx=context(time);
    if(ctx.state.has(id))return ctx.state.get(id);
    const node=prepare(id);
    const key=nativeCache&&node.type!=='point'?id+'@'+time:null;
    if(key&&nativeCache.has(key)&&node.type!=='body')return nativeCache.get(key);
    let value=null;
    if(time>=node.start&&time<=node.end){
      if(node.type==='satellite') {
        const data=stateAt(node.orbit,time,library,ctx.jd);
        if(data?.position && data.velocity) {
          const p=array(data.position),v=array(data.velocity);
          // Keep coordinate derivatives for range rates and state reports.
          // LVLH and other orbital pointing laws use physical velocity.
          if(valid(p)&&valid(v)) value=data.inertialVelocity?{p,v,inertial:array(data.inertialVelocity)}:{p,v};
        }
      } else if(node.type==='point'){
        value=station(node,ctx,common);
      } else if(node.type==='body'){
        const p=(key&&nativeCache.get(key))??body(id,time);
        if(p)value={p,get v(){return sub(body(id,time+500),body(id,time-500));}};
      }
    }
    ctx.state.set(id,value);
    // Body velocities are lazy and keep a reference to this observer's
    // contexts. Share the position only with other observers.
    if(key&&nativeCache.size<24000&&!nativeCache.has(key)){
      nativeCache.set(key,node.type==='body'?value?.p:value);
    }
    return value;
  }

  function solar(id,time){
    const ctx=context(time);
    if(ctx.solar.has(id))return ctx.solar.get(id);
    const sat=state(id,time),sun=state('sun',time);
    if(!sat||!sun)return null;
    const info=solarIllumination(xyz(sat.p),xyz(sun.p));
    const r=info.earthRadius;
    const fraction=discFraction(info.solarRadius,r,info.clearance+r);
    const result={...info,fraction,direction:sub(sun.p,sat.p)};
    ctx.solar.set(id,result);
    return result;
  }
  function axes(id,frame,time) {
    const s=state(id,time);
    if(!s||(['RIC','VNB','LVLH'].includes(frame)&&prepare(id).type!=='satellite'))return null;
    if(['GCRF','EME2000'].includes(frame))return frameBasis(frame,time);
    if(frame==='ITRF'||frame==='ECEF'){
      const rec=prepare(id).record;
      if(frame==='ITRF')return terrestrial(context(time),rec?rec[16]?.forces??null:common,true)?.basis??null;
      return terrestrial(context(time),rec?rec[16]?.forces??null:common)?.basis??frameAxes('ECEF',s,context(time).gmst);
    }
    if(frame==='ENU'&&s.enu)return s.enu;
    if(frame==='FRD')return s.body??null;
    return frameAxes(frame,s.inertial?{p:s.p,v:s.inertial}:s,context(time).gmst);
  }
  function transform(vector,{from='TEME',to='TEME',object,fromObject=object,toObject=object,time}) {
    const a=axes(fromObject??'earth',from,time),b=axes(toObject??'earth',to,time);
    return a&&b?resolve(b,compose(a,vector)):null;
  }
  function look(observer,target,gmst) {
    const frame=observer.enu??frameAxes('ENU',observer,gmst);
    const [e,n,u]=resolve(frame,sub(target.p,observer.p));
    return {elevation:Math.atan2(u,Math.hypot(e,n))/RAD,azimuth:(Math.atan2(e,n)/RAD+360)%360};
  }

  // Preserve the common TEME axes used by every graph vector. Earth-fixed
  // coordinates and derivatives are explicitly exposed as scalar channels.
  function oriented(node,ctx) {
    const {op,refs:r,params:p}=node;
    const id=r.satellite??r.to;
    ctx.fixed??=new Map();
    if(!ctx.fixed.has(id)) {
      const sat=state(id,ctx.time);
      const record=prepare(id).record;
      const teme={position:xyz(sat.p),velocity:xyz(sat.v)};
      ctx.fixed.set(id,temeToEarthFixed(teme,ctx.time,record[16]?.forces,library));
    }
    const {position,velocity}=ctx.fixed.get(id);
    if(op==='eopPosition')return position[p.axis];
    if(op==='eopVelocity')return velocity[p.axis];
    const source=prepare(r.from);
    const ground=source.route?movingStation(source.point,ctx.time,library):source;
    if(!ground)return null;
    const d=sub(array(position),array(ground.fixed));
    const range=norm(d);
    if(op==='eopRange')return range;
    if(range<1e-10)return null;
    if(op==='eopRangeRate')return dot(d,ground.rate?sub(array(velocity),ground.rate):array(velocity))/range;
    const {azimuth,elevation}=library.ecfToLookAngles(ground.site,position);
    if(op==='eopAzimuth')return azimuth/RAD;
    if(op==='eopElevation')return elevation/RAD;
    const margin=elevation/RAD-p.mask;
    return p.maxRangeKm?Math.min(margin,p.maxRangeKm-range):margin;
  }

  function parameters(node,t){
    if(!node.links)return node.params;
    const params={...node.params};
    for(const f of node.links){
      const v=at(node.refs[paramRef(f.key)],t);
      if(!Number.isFinite(v)||v<(f.min??-Infinity)||v>(f.max??Infinity))return null;
      params[f.key]=v;
    }
    if(node.op==='between'&&params.low>params.high)return null;
    return params;
  }
  function history(node,time) {
    const {op,params:p,refs:r}=node;
    const step=offsetStep(p.stepSeconds);
    const count=Math.floor((time-node.start)/step);
    if(!tracks.has(node.id)) {
      const initial=op==='integral'?p.initial:op==='battery'?p.initialPct:at(r.command,node.start);
      tracks.set(node.id,{seeds:[op==='rateLimited'?(initial&&unit(initial)):initial],pages:new Map()});
    }
    const {seeds,pages}=tracks.get(node.id);
    function advance(last,t0,t1) {
      if(last==null)return null;
      const p=parameters(node,Math.floor((t0+t1)/2));if(!p)return null;
      const seconds=(t1-t0)/1000;
      if(op==='rateLimited') {
        const cmd=at(r.command,t1);
        return cmd && trackStep(last,cmd,p.rateDegS*seconds);
      }
      const value=at(op==='integral'?r.value:r.power,Math.floor((t0+t1)/2));
      if(value==null)return null;
      if(op==='integral')return last+value*seconds;
      const net=value-p.loadW;
      const watts=net>=0?net*p.chargePct/100:net*100/p.dischargePct;
      return clamp(last+watts*seconds/(36*p.capacityWh),0,100);
    }
    // Retain exact integration checkpoints, with just a few pages of
    // detailed samples for local scrubbing and event boundary refinement.
    const size=4096,index=Math.floor(count/size),offset=count%size;
    for(let page=Math.min(index,seeds.length-1);page<=index;page++){
      let rows=pages.get(page);
      if(!rows){
        if(pages.size>=4)pages.delete(pages.keys().next().value);
        pages.set(page,rows=[seeds[page]]);
      }
      const last=page===index?offset:size;
      while(rows.length<=last) {
        const t=node.start+(page*size+rows.length)*step;
        rows.push(advance(rows.at(-1),t-step,t));
      }
      if(page<index)seeds[page+1]=rows[size];
    }
    const t=node.start+count*step,value=pages.get(index)[offset];
    return time===t?value:advance(value,t,time);
  }

  const radios=new Map();
  function downlink(source,ctx){
    const {time}=ctx;
    const cached=radios.get(source.id);
    if(cached?.time===time)return cached.value;
    const settings=parameters(source,time);
    if(!settings)return null;
    let read=cached?.settings===settings?cached.read:null;
    if(!read){
      const b=prepare(source.refs.station);
      const pool=source.links?null:shared?.radioModels;
      let model=pool?.get(source.id);
      if(!model){
        model=compileRadio(resolvedProfile(source,prepare,settings));
        if(pool)pool.set(source.id,model);
      }
      const context=radioContext(source,prepare,model.profile);
      read=downlinkReader(model.profile,{...context,lib:library,peerOrbit:context.peer?b.orbit:undefined},undefined,model);
    }
    const value=read(time);
    radios.set(source.id,{read,value,settings,time});
    return value;
  }
  const altimeters=new Map();
  function altimeterAt(node,ctx){
    const cache=ctx.altimetry??=new Map();
    if(cache.has(node.id))return cache.get(node.id);
    const {time}=ctx,p=parameters(node,time);
    if(!p)return null;
    const mount=prepare(node.refs.mount),sat=mount.refs.parent;
    let model=altimeters.get(mount.id);
    if(!model){
      const antenna=antennaSettings(mount);
      model={offset:phaseCenterM(antenna),beam:mountBasis(antenna.mountAzDeg,antenna.mountOffDeg,antenna.rollDeg)[2],
        installation:antenna.installation};
      altimeters.set(mount.id,model);
    }
    const body=axes(sat,'LVLH',time),earth=axes(sat,'ECEF',time);
    if(!body||!earth)return null;
    const origin=resolve(earth,add(scale(state(sat,time).p,1000),compose(body,model.offset)));
    const direction=resolve(earth,compose(body,model.beam));
    const result=waterAltimeter(origin,direction,installedTiming(model.installation,time),p);
    cache.set(node.id,result);
    return result;
  }
  const controllers=new Map();
  function control(node,time){
    if(!controllers.has(node.id)){
      const read=(k,t)=>at(node.refs[k],t);
      controllers.set(node.id,node.fn.python?pythonHistory(node.fn,start,end,definitions.get(node.id),read):behaviorHistory(node.fn,start,read));
    }
    return controllers.get(node.id)(time);
  }
  function calculate(node,ctx) {
    const {op,refs:r}=node;
    const {time,gmst}=ctx;
    if(node.external&&(time<node.start||time>node.end))return null;
    if(native.has(node.type))return state(node.id,time)?.p??null;
    if(node.reader)return node.reader.at(time);
    if(op==='behavior')return control(node,time).values?.mode??null;
    if(op==='behaviorMode'||op==='behaviorDirection'||op==='behaviorValue'){
      const root=prepare(r.controller),sample=control(root,time),key=node.params.key;
      if(!sample.values)return null;
      if(op==='behaviorMode')return root.fn.states[sample.values.mode-1]===key?1:-1;
      return op==='behaviorDirection'?sample.directions[key]:sample.values[key];
    }
    if(op==='vehicleBus')return systemsAt(systems(node),time,'charge');
    if(op==='vehicleValue')return systemsAt(systems(prepare(r.bus)),time,node.params.quantity);
    if(op==='vehicleAxis')return systemsAxis(systems(prepare(r.bus)),time,node.params.bodyAxis);
    if(op==='rfAntenna'||Object.hasOwn(hardware,op))return node.profile;
    if(op==='downlinkRate'||op==='downlinkValue'||op==='rfPathValue'||op==='rfCarrierValue'){
      const b=downlink(op==='downlinkRate'?node:prepare(r.rate),ctx);
      if(!b)return null;
      node.trace?.push({label:b.reason??b.mode,value:b.rateMbps,unit:'Mbit/s'},{label:'Available symbol energy',value:b.esNo,unit:'dB'});
      if(op==='rfPathValue'||op==='rfCarrierValue')return liveRadioValue(b,node.params);
      return op==='downlinkRate'?b.rateMbps:node.quantity==='delayMs'?1000*b.delayS:b[node.quantity];
    }
    const p=parameters(node,time);if(!p)return null;
    if(op==='waterAltimeter'||op==='altimeterValue'){
      const result=altimeterAt(op==='waterAltimeter'?node:prepare(r.instrument),ctx);
      if(!result)return null;
      node.trace?.push({label:'Measured range',value:result.rawM,unit:'m'},
        {label:'Corrected range',value:result.correctedM,unit:'m'},{label:'Height σ',value:result.heightSigmaM,unit:'m'});
      return result[op==='waterAltimeter'?'retrievedM':p.quantity];
    }
    if(op==='pntClock')return clockValue(p,(time-start-Math.round(p.offsetS*1000))/1000);
    if(op==='measurements')return measurementAt(node.samples,time,p,EXCLUDED);
    if(op==='pointingPhase')return time<end&&pointingStatus(node.id,time)===p.phase;
    if(op==='mountMotion')return mountSample(node.id,time)?.axes[2]??null;
    if(op==='mountX')return mountSample(r.vector,time)?.axes[0]??null;
    if(op==='mountAcceleration'){
      const sample=mountSample(r.vector,time);
      return sample?.acceleration??null;
    }
    if(Object.hasOwn(mountSignals,op)){
      const sample=mountSample(r.vector,time);
      return sample?.joints?mountSignals[op][2](sample):null;
    }
    if(op==='mountClear'||op==='mountClearance'){
      const sample=mountSample(r.vector,time),ray=at(r.direction,time);
      if(!sample||!ray||!norm(ray))return null;
      const margin=rayMargin(sample.blockers,resolve(sample.frame,ray));
      return op==='mountClear'?margin-1e-10:margin;
    }
    if(op==='mountRate')return mountSample(r.vector,time)?.rate??null;
    if(op==='mountError')return mountSample(r.vector,time)?.error??null;
    if(op==='attitudePath')return attitudeSample(node.id,time)?.axes[2]??null;
    if(op==='attitudeX')return attitudeSample(r.history,time)?.axes[0]??null;
    if(op==='trackingError')return attitudeSample(r.history,time)?.error??null;
    if(op==='trackingRate')return attitudeSample(r.history,time)?.rate??null;
    if(op==='hingeAngle')return attitudeSample(r.history,time)?.hinge??null;
    if(op==='modelInput'){
      const owner=prepare(r.producer),linked=owner.refs?.[paramRef(p.key)];
      if(!linked)return owner.params[p.key];
      const value=at(linked,time),def=operations[owner.op].params.find(f=>f.key===p.key);
      return Number.isFinite(value)&&value>=(def.min??-Infinity)&&value<=(def.max??Infinity)?value:null;
    }
    if(op==='property'){
      if(!physical.has(r.object))physical.set(r.object,new Map(nativeParameters(prepare(r.object)).map(f=>[f.key,f.value])));
      return physical.get(r.object).get(p.key)??null;
    }
    if(op==='available')return at(r.value,time)==null?-1:1;
    if(op==='directionRule')return selectedRule(prepare(r.vector),time);
    if(op==='selectDirection'){
      const active=at(r.when,time);
      if(active==null)return null;
      const direction=at(active?r.yes:r.no,time,EXCLUDED);
      return direction===EXCLUDED||direction==null?direction:unit(direction);
    }
    if(node.type==='interval'){
      if(time>=end)return false;
      if(op==='mountService'){
        const row=mountSample(r.vector,time);
        return row?inDriveWindow(p.series,row.task,row.phase,time,p.task):null;
      }
      if(op==='window')return time>=start+Math.round(p.startSeconds*1000)&&time<start+Math.round(p.endSeconds*1000);
      if(op==='not'){
        const value=at(r.source,time);
        return value==null?null:!value;
      }
      if(op==='and'||op==='or'||op==='minus'){
        const a=at(r.a,time),b=at(r.b,time);
        if(op==='or')return a||b?true:a==null||b==null?null:false;
        if(a===false||b===(op==='minus'))return false;
        return a==null||b==null?null:true;
      }
      // Studio supplies its event cadence so filtered intervals agree with
      // the displayed timeline. Other callers retain their existing default.
      const {known,yes}=intervalSets(node.id,eventStepSeconds);
      return contains(known,time)?contains(yes,time):null;
    }
    if(time<node.start||time>node.end)return null;
    if(['battery','integral','rateLimited'].includes(op))return history(node,time);
    if (op==='pointing'){
      const sat=state(r.satellite,time);
      if(!sat)return null;
      if(p.law==='nadir')return unit(scale(sat.p,-1));
      if(p.law==='velocity')return unit(sat.inertial??sat.v);
      const t=p.law==='inertial'?node.start:time;
      const target=state(p.law==='sun'?'sun':r.target,t),origin=state(r.satellite,t);
      return target&&origin?unit(sub(target.p,origin.p)):null;
    }
    if (['derivative','slewRate','attitudeRate'].includes(op)){
      const dt=offsetStep(p.deltaSeconds);
      const a=Math.max(node.start,time-Math.floor(dt/2)),b=Math.min(node.end,time+Math.ceil(dt/2));
      if(b<=a)return null;
      const rate=1000/(b-a);
      if(op==='attitudeRate'){
        function basis(t) {
          const primary=at(r.primary,t),reference=at(r.reference,t);
          return primary&&reference&&attitudeAxes(primary,reference);
        }
        const x=basis(a),y=basis(b);
        if(!x||!y)return null;
        const trace=x.reduce((s,axis,i)=>s+dot(axis,y[i]),0);
        return Math.acos(clamp((trace-1)/2,-1,1))/RAD*rate;
      }
      const x=at(r.value??r.vector,a),y=at(r.value??r.vector,b);
      if(x==null||y==null)return null;
      const delta=op==='derivative'?y-x:angle(x,y);
      return delta==null?null:delta*rate;
    }
    if(op==='restrict'){
      // A closed gate excludes a sample even when its value is missing.
      const enabled=at(r.source,time,EXCLUDED);
      if(enabled==null)return null;
      return enabled===true?at(r.value,time,EXCLUDED):EXCLUDED;
    }
    const v={};
    let missing=false;
    for(const {key} of node.slots) {
      v[key]=at(r[key],time,EXCLUDED);
      if(v[key]===EXCLUDED)return EXCLUDED;
      if(v[key]==null){
        // An exclusion wins over an ordinary gap independent of alias order,
        // matching report-transform formulas. Native geometry can bail early.
        if(!node.fn&&op!=='arithmetic')return null;
        missing=true;
      }
    }
    if(missing)return null;
    // Formula aliases such as “from” and “to” are scalars, never a request
    // to run the native object-pair path below.
    if(node.fn) {
      v.t=(time-start)/1000;
      return node.fn(v);
    }
    if(op.startsWith('eop'))return oriented(node,ctx);
    if(op.startsWith('lunar')){
      const frame=ctx.lunar??=lunarFrame(time);
      if(op==='lunarOrbit')return moonOrbiter(p,project.epoch??start,frame);
      if(op==='lunarStation')return moonStation(p,frame);
      const key=JSON.stringify([r.orbiter,r.station,r.relay]),rows=ctx.lunarRows??=new Map();
      if(!rows.has(key))rows.set(key,lunarGeometry(frame,v.orbiter,v.station,v.relay));
      return rows.get(key)[p.quantity];
    }
    if(op==='centralPosition')return centerPosition(p.center,time);
    if(op==='centralOrbit'){
      const relative=relativeOrbit(p,time);
      if(!relative||p.origin==='center')return relative;
      const origin=centerPosition(p.center,time);
      return origin&&add(origin,relative);
    }
    if(op==='namedFrame'){
      const axes=attitudeAxes(v.primary,v.reference,p.rollDeg);
      (ctx.customFrames??=new Map()).set(node.id,axes);
      return axes?.[2]??null;
    }
    if(op==='frameDirection'||op==='frameProjection'){
      const axis=ctx.customFrames?.get(r.basis)?.[XYZ[p.axis]];
      return !axis?null:op==='frameDirection'?axis:dot(v.vector,axis);
    }
    if(['locationLatitude','locationLongitude','locationHeight','cloudPct','terrainKm'].includes(op)){
      const point=prepare(r.from).point;
      if(op==='cloudPct'||op==='terrainKm')return environmentAt(point,time)?.[op]??null;
      const pt=locationAt(point,time);
      return op==='locationLatitude'?pt.latitude:op==='locationLongitude'?pt.longitude:pt.heightKm??0;
    }
    if(op==='inRegion'||op==='regionMargin'){
      const shape=prepare(r.region).point.geometry,source=prepare(r.object);
      if(!shape||shape.kind==='route')return null;
      let location=source.point&&locationAt(source.point,time);
      if(source.record){
        const fixed=temeToEarthFixed({position:xyz(v.object)},time,source.record[16]?.forces,library,gmst).position;
        const geo=library.eciToGeodetic(fixed,0);
        location={longitude:geo.longitude/RAD,latitude:geo.latitude/RAD,heightKm:geo.height};
      }
      const margin=regionMargin(shape,location,time);
      return margin==null?null:margin+(p.bufferKm??0);
    }
    if(op==='nadirAccess'){
      // The center-directed ray meets the ellipsoid before the center.
      // Its elevation is relative to the local surface normal there.
      const forces=prepare(r.satellite).record[16]?.forces;
      const fixed=temeToEarthFixed({position:xyz(v.satellite)},time,forces,library,gmst);
      const {x,y,z}=fixed.position,a=6378.137,b=6356.752314245;
      const radius=Math.hypot(x,y,z),k=Math.hypot(x/a,y/a,z/b);
      if(k<=1)return null;
      const range=radius*(1-1/k);
      const elevation=Math.asin(Math.min(1,k*k/(radius*Math.hypot(x/a/a,y/a/a,z/b/b))))/RAD;
      return Math.min(elevation-p.mask,p.maxRangeKm>0?p.maxRangeKm-range:Infinity);
    }
    if(r?.from && r.to) {
      let from=state(r.from,time),to=state(r.to,time);
      if(common){
        const a=prepare(r.from),b=prepare(r.to);
        if(a.point&&b.record)from=station(a,ctx,b.record[16]?.forces??null);
        if(b.point&&a.record)to=station(b,ctx,a.record[16]?.forces??null);
      }
      const d=sub(to.p,from.p),range=norm(d);
      if(op==='vector')return d;
      if(op==='range')return range;
      if(op==='delay')return 1000*range/LIGHT_SPEED_KM_S;
      if(op==='relativeVelocity')return sub(to.v,from.v);
      if(range<1e-10)return null;
      if(op==='elevation'||op==='azimuth')return look(from,to,gmst)[op];
      // Scalar radio observables need no limb, antenna or noise calculation.
      if(op==='rangeRate'||op==='dopplerFactor'||op==='doppler') {
        const radial=dot(d,sub(to.v,from.v))/range;
        return op==='rangeRate'?radial:signalMetrics(range,radial,p.frequencyMHz)[op];
      }
      const clearance=limbClearance(from.p,to.p);
      if(op==='clearance'||op==='los')return clearance;
      const access=()=>{
        let margin=from.site||to.site?Infinity:clearance;
        if(!from.site&&!to.site)node.trace?.push({label:'Limb clearance',value:clearance,unit:'km'});
        for(const side of from.site?(to.site?['from','to']:['from']):to.site?['to']:[]){
          const key=r[side],h=node.horizons?.get(key);
          if(h&&override?.id===key&&stationKey(override.point)!==h.site)return null;
          const angles=side==='from'?look(from,to,gmst):look(to,from,gmst);
          const floor=h?Math.max(p.mask,h.floor(angles.azimuth)):p.mask;
          const v=angles.elevation-floor;
          node.trace?.push({label:'Elevation above '+floor+'° '+(floor>p.mask?'horizon':'mask')+' · '+side,value:v,unit:'°'});
          margin=Math.min(margin,v);
        }
        if(p.maxRangeKm>0)node.trace?.push({label:'Range remaining to '+p.maxRangeKm+' km',value:p.maxRangeKm-range,unit:'km'});
        return p.maxRangeKm>0?Math.min(margin,p.maxRangeKm-range):margin;
      };
      if(op==='access')return access();
      const radial=dot(d,sub(to.v,from.v))/range;
      const budget=linkBudget(range,radial,p);
      node.trace?.push({label:'Link margin',value:budget.linkMargin,unit:'dB'});
      return op==='link'?Math.min(access(),budget.linkMargin):budget[op];
    }
    if(['axis','fixedVector','component'].includes(op)) {
      const basis=axes(r.object,p.frame,time);
      if(!basis)return null;
      if(op==='fixedVector')return compose(basis,[p.x,p.y,p.z]);
      return op==='axis'?basis[XYZ[p.axis]]:dot(v.vector,basis[XYZ[p.axis]]);
    }
    switch(op){
      case 'position':return v.object;
      case 'velocity':return state(r.object,time).v;
      case 'groundVelocity':{
        const s=state(r.object,time),rec=prepare(r.object).record;
        const frame=terrestrial(ctx,rec?rec[16]?.forces??null:common);
        if(!frame)return sub(s.v,spin(v.object));
        // d/dt of ECEF coordinates, then express the physical vector
        // in the common TEME basis used by all vector components.
        return add(s.v,compose(frame.basis,resolve(frame.rate,s.p)));
      }
      case 'unitVector':return unit(v.vector);
      case 'cross':return cross(v.a,v.b);
      case 'sum':return add(v.a,v.b);
      case 'difference':return sub(v.a,v.b);
      case 'scale':return scale(v.vector,p.factor);
      case 'rotate':return rotate(v.vector,v.axis,p.angle);
      case 'projection':return plane(v.vector,v.normal);
      case 'solarSight':case 'solarAberration':case 'solarLightTime':case 'solarPrecise':{
        const vehicle=state(r.satellite,time);
        if(!vehicle)return null;
        if(op==='solarSight'&&p.reference==='geometric')return unit(sub(state('sun',time).p,vehicle.p));
        const values=context(time).solarSights??=new Map();
        if(!values.has(r.satellite))values.set(r.satellite,observedSun(time,vehicle.p,vehicle.inertial??vehicle.v));
        const observation=values.get(r.satellite);
        if(!observation)return null;
        if(op==='solarSight')return p.reference==='apparent'?observation.apparent:observation.geometric;
        if(op==='solarPrecise')return observation.precise?1:-1;
        return op==='solarAberration'?observation.correction:observation.lightTime;
      }
      case 'busClearance':case 'slewRateCommand':case 'slewAcceleration':case 'slewJerk':
      case 'protectionRule':case 'pointingRule':case 'pointingElapsed':case 'pointingRemaining':
      case 'commandedPointing':case 'commandedReference':case 'estimatedPointing':case 'estimatedReference':
      case 'missionPointing':case 'missionReference':case 'navigationYaw':case 'navigationTurn':case 'navigationApproximate':case 'busAngularVelocity':case 'busRate':case 'busError':case 'estimateError':{
        const s=bus(r.satellite,time);
        if(!s)return null;
        if(op==='navigationYaw')return s.navigation?.[p.quantity]??null;
        if(op==='navigationTurn')return s.navigation?.mode??null;
        if(op==='navigationApproximate')return s.navigation?(s.navigation.approximate?1:-1):null;
        if(op==='busClearance')return s.clearance??null;
        if(op==='slewRateCommand')return s.transition?s.commanded.rate:null;
        if(op==='slewAcceleration'||op==='slewJerk')return s[op]??null;
        if(op==='protectionRule')return s.realized.valid&&prepare(r.satellite).record[16]?.attitudeProgram?.dynamics?(s.alarm?s.alarm.rule+1:0):null;
        if(op==='pointingRule')return !s.commanded.valid?null:s.segment==null?0:s.segment<0?s.segment:s.segment+1;
        if(op==='pointingElapsed')return s.assignment?(time-s.assignment.start)/1000:null;
        if(op==='pointingRemaining')return s.assignment?(s.assignment.end-time)/1000:null;
        if(op==='busError')return s.error;
        if(op==='estimateError')return s.estimateError;
        const pose=op==='busAngularVelocity'?s[p.history]:op.startsWith('commanded')?s.commanded:op.startsWith('estimated')?s.estimated:s.realized;
        if(!pose.valid)return null;
        if(op==='busRate')return pose.rate??angularRate(r.satellite,time,node,s,'realized','total',.1);
        if(op==='busAngularVelocity')return angularRate(r.satellite,time,node,s,p.history,p.component,p.stepSeconds);
        return pose.axes[op.endsWith('Pointing')?2:0];
      }
      case 'ramArea':case 'panelIncidence':case 'panelCollection':case 'radiatorSun':case 'radiatorEarth':{
        const id=r.satellite,cache=context(time).engineering??=new Map(),key=id+'|'+p.history;
        if(!cache.has(key)){
          const sat=state(id,time),axes=bus(id,time)?.[p.history]?.axes;
          cache.set(key,sat&&engineeringScalars(prepare(id).record[16],{position:xyz(sat.p),velocity:xyz(sat.v),
            inertialVelocity:sat.inertial&&xyz(sat.inertial)},time,axes,geometricSun));
        }
        return cache.get(key)?.[op]??null;
      }
      case 'missionThrustDirection':case 'missionEngineDirection':case 'missionThrustError':{
        const active=prepare(r.satellite).orbit.mission?.burning(time);
        if(!active)return null;
        if(op==='missionThrustDirection')return active.direction;
        if(!active.row.thrustAxis)return null;
        const axes=bus(r.satellite,time)?.[p.history]?.axes;
        if(!axes)return null;
        const force=unit(compose(axes,active.row.thrustAxis));
        return op==='missionEngineDirection'?force:angle(force,active.direction);
      }
      case 'missionMass':case 'missionFuel':case 'missionDeltaV':case 'missionSegment':case 'missionThrust':{
        const value=prepare(r.satellite).orbit.mission?.at(time);
        if(!value)return null;
        return op==='missionMass'?value.massKg:op==='missionFuel'?value.propellantKg:op==='missionDeltaV'?value.deltaVMps:
          op==='missionSegment'?value.segmentIndex:value.thrustN;
      }
      case 'latitude':case 'longitude':case 'altitude':{
        const forces=prepare(r.satellite).record?.[16]?.forces;
        const fixed=temeToEarthFixed({position:xyz(v.satellite)},time,forces,library,gmst).position;
        const geo=library.eciToGeodetic(fixed,0);
        if(Math.hypot(fixed.x,fixed.y)<1e-6)return op==='latitude'?Math.sign(fixed.z)*90:op==='altitude'?Math.abs(fixed.z)-6356.752314245:0;
        return op==='altitude'?geo.height:geo[op]/RAD;
      }
      case 'angle':return angle(v.a,v.b);
      case 'signedAngle':{
        const n=unit(v.normal);
        if(!n)return null;
        const a=plane(v.a,n),b=plane(v.b,n);
        return unit(a)&&unit(b)?Math.atan2(dot(n,cross(a,b)),dot(a,b))/RAD:null;
      }
      case 'dot':return dot(v.a,v.b);
      case 'magnitude':return norm(v.vector);
      case 'constant':return p.value;
      case 'northern':return v.satellite[2];
      case 'arithmetic':return p.operator==='divide'?(v.b===0?null:v.a/v.b):p.operator==='multiply'?v.a*v.b:
        p.operator==='subtract'?v.a-v.b:p.operator==='min'?Math.min(v.a,v.b):p.operator==='max'?Math.max(v.a,v.b):v.a+v.b;
      case 'flag':return +v.source;
      case 'elapsed':return (time-start)/1000;
      case 'gate':return v.source?v.value:p.fallback;
      case 'threshold':return (v.value-p.threshold)*(p.relation==='gte'?1:-1);
      case 'between':return Math.min(v.value-p.low,p.high-v.value);
      case 'compare':return (v.a-v.b)*(p.relation==='gte'?1:-1);
      case 'inCone':{
        const theta=angle(v.boresight,v.direction);
        return theta==null?null:p.halfCone-theta;
      }
      case 'mountAxis':{
        const frame=mountedAxes(v.primary,v.reference,v.direction,p);
        const hinge=prepare(r.primary).op==='attitudePath'?attitudeSample(r.primary,time)?.hinge:0;
        return articulated(frame,hinge)?.[XYZ[p.axis]]??null;
      }
      case 'instrumentField':return fieldMargin(v.boresight,v.reference,v.direction,p,node.profile);
      case 'directionalGain':return gainAt(v.angle,p,node.profile);
      case 'horizonElevation':
        // A terrain horizon belongs to one station. During a coverage sweep
        // its graph identifier can be rebound to thousands of other sites.
        if(p.site&&override?.id===r.station&&stationKey(override.point)!==p.site)return null;
        return interpolateProfile(node.profile,v.azimuth);
      case 'daylight':return look(state(r.point,time),state('sun',time),gmst).elevation-p.elevation;
      case 'beta':{
        const normal=cross(v.satellite,state(r.satellite,time).v);
        const theta=angle(normal,solar(r.satellite,time).direction);
        return theta==null?null:90-theta;
      }
      case 'illumination':case 'sunlit':case 'eclipse':case 'penumbra':case 'solarPower':{
        const {fraction,direction,solarRadius,clearance}=solar(r.satellite,time);
        if(op==='illumination')return fraction;
        if(op==='sunlit')return clearance-solarRadius;
        if(op==='eclipse')return -clearance-solarRadius;
        if(op==='penumbra')return solarRadius-Math.abs(clearance)-Number.EPSILON;
        const normal=unit(v.normal);
        if(!normal)return null;
        const incidence=Math.max(0,dot(unit(direction),normal));
        return p.fluxWm2*(AU_KM/norm(direction))**2*p.areaM2*p.efficiencyPct/100*incidence*fraction;
      }
      case 'bodyAxis':return attitudeAxes(v.primary,v.reference,p.rollDeg)?.[XYZ[p.axis]]??null;
      case 'slewTime':{
        const theta=angle(v.a,v.b);
        if(theta==null)return null;
        const speed=p.rateDegS,accel=p.acceleration;
        return p.settleSeconds+(theta<=speed*speed/accel?2*Math.sqrt(theta/accel):theta/speed+speed/accel);
      }
      default:throw new Error('Unsupported operation '+op+'.');
    }
  }
  function raw(id,time,keepMask=false) {
    const ctx=context(time);
    if(!ctx.values.has(id)){
      const value=calculate(prepare(id),ctx);
      ctx.values.set(id,value===EXCLUDED||valid(value)?value:null);
    }
    const result=ctx.values.get(id);
    return result===EXCLUDED&&!keepMask?null:result;
  }
  function at(id,time,excluded=null) {
    if(!Number.isFinite(time)||time<start||time>end)return null;
    const value=raw(id,Math.round(time),true);
    if(value===EXCLUDED)return excluded;
    return value!=null&&prepare(id).type==='condition'?value>=0:value;
  }
  // Ground access dominates spatial studies. Share exact Earth-fixed states
  // at regular sample times only. Refinement times are unique to each site
  // and should never evict the coarse positions used across the entire grid.
  function spatialMargin(node,step) {
    if(!shared?.fixed||node.links||!['access','eopAccess'].includes(node.op))return null;
    const from=prepare(node.refs.from),to=prepare(node.refs.to);
    const [ground,sat]=from.type==='point'?[from,to]:[to,from];
    if(ground.type!=='point'||ground.route||sat.type!=='satellite')return null;
    const {latitude,longitude}=ground.site;
    const nx=Math.cos(latitude)*Math.cos(longitude),ny=Math.cos(latitude)*Math.sin(longitude),nz=Math.sin(latitude);
    const {x,y,z}=ground.fixed;
    const {mask,maxRangeKm}=node.params;
    const cache=shared.fixed;
    const corrected=node.op==='eopAccess'||hasEarthOrientation(sat.record[16]?.forces);
    return time=>{
      const regular=(time-node.start)%step===0;
      const key=regular?node.op+sat.id+'@'+time:null;
      let p=regular&&cache.get(key);
      if(!p) {
        const jd=time/DAY+2440587.5;
        const pos=stateAt(sat.orbit,time,library,jd)?.position;
        if(!pos||!Number.isFinite(pos.x+pos.y+pos.z))return null;
        p=corrected?temeToEarthFixed({position:pos},time,sat.record[16]?.forces,library).position:
          library.eciToEcf(pos,library.gstime(jd));
        if(regular&&cache.size<24000)cache.set(key,p);
      }
      const dx=p.x-x,dy=p.y-y,dz=p.z-z;
      const range=Math.hypot(dx,dy,dz);
      if(range<1e-10)return null;
      const elevation=Math.asin(clamp((dx*nx+dy*ny+dz*nz)/range,-1,1))/RAD;
      return maxRangeKm?Math.min(elevation-mask,maxRangeKm-range):elevation-mask;
    };
  }
  // A scheduled outage may fit entirely between search samples. Split at
  // every authored epoch encountered upstream of this particular condition.
  function rfBoundaries(node){
    const seen=new Set(),cuts=new Set();
    function visit(n){
      if(seen.has(n.id))return;
      seen.add(n.id);
      if(n.route)for(const t of routeBreaks(n.point.geometry))if(node.start<t&&t<node.end)cuts.add(t);
      if(n.op==='downlinkRate'&&n.downlink){
        const profile=resolvedProfile(n,prepare);
        const path={profile,...radioContext(n,prepare,profile)};
        const read=time=>downlink(n,{time});
        if(profile.txAntenna?.driveWindows||profile.rxAntenna?.driveWindows||profile.txAntenna?.driveSource||profile.rxAntenna?.driveSource){
          read(node.start);
          read.driveEdges=radios.get(n.id)?.read.driveEdges;
        }
        for(const t of radioEdges(path,read,profile.clock,node.start,node.end))cuts.add(t);
      }
      for(const k of Object.values(n.refs??{}))visit(prepare(k));
    }
    visit(node);
    return [...cuts].sort((a,b)=>a-b);
  }
  function intervalSets(id,stepSeconds=10) {
    const key=id+'@'+stepSeconds;
    const cached=sets.get(key);
    if(cached)return cached;
    const node=prepare(id);
    let result;
    if(node.reader&&node.type==='interval'){
      result=node.reader.intervalSets(stepSeconds);
    }else if(node.op==='behaviorMode'){
      const root=prepare(node.refs.controller),known=[],yes=[];
      function append(rows,t){
        const stop=Math.min(end,t+root.fn.step);
        if(rows.at(-1)?.end===t)rows.at(-1).end=stop;
        else rows.push({start:t,end:stop});
      }
      for(let t=start;t<end;t+=root.fn.step){
        const row=control(root,t);
        if(row.reason)break; // Missing or stale Python trace for the entire span.
        if(!row.values)continue;
        append(known,t);
        if(root.fn.states[row.values.mode-1]===node.params.key)append(yes,t);
      }
      result={known,yes};
    }else if(node.op==='pointingPhase'){
      result={known:domain,yes:pointingWindows(id)[node.params.phase]};
    }else if(node.op==='assignmentWindow'){
      const sat=prepare(node.refs.satellite),{series,rule}=node.params;
      let plan=busSchedule(sat.orbit,library,undefined,series==='tracked'||series==='missed');
      if(!plan&&series==='safety'){
        const result=busSystems(sat.orbit,library);
        if(result)plan={safety:result.safety,start:result.settings.start,end:result.settings.end,
          protectionNames:sat.record[16].attitudeProgram.dynamics.guards??[]};
      }
      const rows=series==='missed'?plan?.decisions?.filter(w=>!w.met):plan?.[series];
      const coupled=plan?.modelStart!=null&&['safety','executed','tracked'].includes(series);
      const first=coupled?Math.max(plan.start,plan.modelStart):plan?.start;
      const last=coupled?Math.min(plan.end,plan.modelEnd):plan?.end;
      const known=rows&&first<last&&rule<=(series==='violations'?0:(series==='safety'?plan.protectionNames:plan.labels).length)?
        both(domain,[{start:first,end:last}]):[];
      result={known,yes:both(known,join((rows??[]).filter(w=>!rule||rule===w.rule+1)))};
    }else if(node.op==='mountService'){
      const vector=node.refs.vector,mount=prepare(vector);
      mountSample(vector,mount.start);
      const path=mountPaths.get(vector),known=both(domain,[{start:mount.start,end:mount.end}]);
      result={known,yes:both(known,path.service(mount.end,node.params.series,node.params.task))};
    }else if(node.op==='missionWindow'){
      // Use the resolved UTC boundaries, including apsis and node stops.
      // The segment can start and end between two ordinary search samples.
      const sat=prepare(node.refs.satellite);
      const segments=sat.orbit.mission?.segments.filter(s=>s.uid===node.params.uid)??[];
      const known=segments.length&&sat.start<sat.end?[{start:sat.start,end:sat.end}]:[];
      result={known,yes:both(known,join(segments))};
    }else if(node.type==='condition'){
      const step=offsetStep(stepSeconds);
      check(Number.isFinite(stepSeconds)&&stepSeconds>0&&Number.isSafeInteger(step),'Use a positive event step.');
      const margin=spatialMargin(node,step)??(t=>raw(id,t));
      const cuts=rfBoundaries(node);
      function solve(fn){
        if(!cuts.length)return solveMaskIntervals(node.start,node.end,fn,step);
        const rows=[];
        let start=node.start;
        for(const end of [...cuts,node.end]){
          for(const r of solveMaskIntervals(start,end,fn,step))rows.push(r);
          start=end;
        }
        return join(rows);
      }
      let missing=false;
      const yes=solve(t=>{
        const value=margin(t);
        if(value==null)missing=true;
        return value??-Infinity;
      });
      const known=missing?solve(t=>margin(t)==null?-1:1)
        :node.start<node.end?[{start:node.start,end:node.end}]:[];
      result={yes,known};
    } else {
      check(node.type==='interval','Choose an interval or condition.');
      const inputs={};
      for(const slot of node.slots)inputs[slot.key]=intervalSets(node.refs[slot.key],stepSeconds);
      result=eventSets(node.op,inputs,node.params,domain);
    }
    sets.set(key,result);
    return result;
  }
  function intervals(id,from=start,until=end,stepSeconds=10) {
    check([from,until].every(Number.isSafeInteger)&&until>from,'Choose a valid UTC interval.');
    return both(intervalSets(id,stepSeconds).yes,[{start:from,end:until}]);
  }
  function siteFactory(id){
    prepare(id);
    const pool={all,orbits,prepared,cache:new Map(),fixed:new Map(),radioModels:new Map()};
    return location=>createEvaluator({project,library,astronomy,eventStepSeconds},pool,location);
  }
  function siteBudget(id,budget,event){
    const seen=new Set();
    function count(key) {
      if(seen.has(key))return;
      seen.add(key);
      const node=prepare(key);
      if(['battery','integral','rateLimited','mountMotion','attitudePath'].includes(node.op)) budget+=Math.ceil((end-start)/offsetStep(node.params.stepSeconds));
      if(!event&&['minDuration','bridge','trim'].includes(node.op))budget+=Math.ceil((end-start)/10000);
      for(const dep of Object.values(node.refs??{}))count(dep);
    }
    count(id);
    return budget;
  }
  function overSites(id,pointId,sites,budget,event,callback) {
    check(all.get(pointId)?.type==='point','Choose a ground point to replace.');
    budget=siteBudget(id,budget,event);
    // Bound the lifetime of temporary evaluator caches for stand-alone maps.
    // Linked coverage maps also page their parent contacts outside this loop.
    const batch=Math.max(1,Math.floor(5000000/Math.max(1,budget)));
    let bind;
    return sites.map((point,i)=>{
      if(i%batch===0)bind=siteFactory(id);
      return callback(bind({id:pointId,type:'point',point}));
    });
  }
  function grid(id,pointId,sites,time) {
    return overSites(id,pointId,sites,1,false,e=>e.at(id,time));
  }
  function histories(id,pointId,sites,from,until,step){
    check(step>=1&&Number.isSafeInteger(step),'Invalid history cadence.');
    return overSites(id,pointId,sites,Math.ceil((until-from)/step)+1,false,e=>{
      const samples=[];
      for(let t=from;t<until;t+=step)samples.push([t,e.at(id,t)]);
      samples.push([until,e.at(id,until)]);
      return samples;
    });
  }
  function spatial(id,pointId,sites,from=start,until=end,stepSeconds=10,stat='mean') {
    check(Number.isFinite(stepSeconds)&&stepSeconds>0&&Number.isSafeInteger(from)&&Number.isSafeInteger(until)&&until>from,'Check sampling window and step.');
    const step=offsetStep(stepSeconds);
    const event=['condition','interval'].includes(prepare(id).type);
    check(event?['coverage','duration','longestGap','count'].includes(stat):prepare(id).type==='scalar'&&['min','max','mean'].includes(stat),'Choose a statistic matching the output type.');
    return overSites(id,pointId,sites,Math.ceil((event?end-start:until-from)/step),event,evaluator=>{
      if(event) {
        const {yes,known}=evaluator.intervalSets(id,stepSeconds);
        const requested=[{start:from,end:until}];
        if(duration(both(known,requested))!==until-from)return null;
        const rows=both(yes,requested);
        if(stat==='count')return rows.length;
        if(stat==='duration')return duration(rows)/1000;
        if(stat==='coverage')return 100*duration(rows)/(until-from);
        return minus([{start:from,end:until}],rows).reduce((max,row)=>Math.max(max,row.end-row.start),0)/1000;
      }
      let value=stat==='max'?-Infinity:stat==='min'?Infinity:0,weight=0;
      for(let t=from;t<until;t+=step) {
        const dt=Math.min(step,until-t);
        const n=evaluator.at(id,t+Math.floor(dt/2));
        if(n==null)continue;
        value=stat==='min'?Math.min(value,n):stat==='max'?Math.max(value,n):value+n*dt;
        weight+=dt;
      }
      return weight?(stat==='mean'?value/weight:value):null;
    });
  }
  const siteSets=(id,pointId,sites,stepSeconds)=>overSites(id,pointId,sites,Math.ceil((end-start)/offsetStep(stepSeconds)),true,e=>e.intervalSets(id,stepSeconds));
  function explain(id,time){
    const node=prepare(id);
    if(node.op==='behavior'){
      const sample=control(node,time);
      if(sample.reason)return [{label:sample.reason,value:null,unit:''}];
      if(sample.missing)return [{label:'Missing input · '+sample.missing,value:null,unit:''}];
      return [{label:'State · '+node.fn.states[sample.values.mode-1],value:sample.values.mode,unit:'1'},
        ...Object.entries(sample.values).map(([label,value])=>({label,value,unit:['dt','elapsed','t'].includes(label)?'s':''})),
        ...sample.streak.map((n,i)=>({label:'Rule '+(i+1)+' · matching ticks',value:n,unit:''})),
        ...Object.entries(sample.directions).flatMap(([name,d])=>['X','Y','Z'].map((axis,i)=>({label:name+'.'+axis,value:d?.[i]??null,unit:''})))];
    }
    if(node.op==='pntClock'){
      const p=parameters(node,time);
      return clockDetails(p,p?(time-start-Math.round(p.offsetS*1000))/1000:null);
    }
    if(node.op==='cloudPct'||node.op==='terrainKm'){
      const point=prepare(node.refs.from).point,env=point.environment;
      const missing=env?.[node.op]==null?'No observation supplied':!environmentAt(point,time)?'Outside environmental data validity':null;
      return [{label:missing??env.source,value:missing?null:env[node.op],unit:node.op==='cloudPct'?'%':'km'}];
    }
    if(node.reader?.explain)return node.reader.explain(time);
    if(node.op!=='access'&&node.op!=='link')return [];
    // Reuse exactly the evaluated positions, endpoint limits and geometry.
    const ctx=context(time),p=parameters(node,time);
    if(!p||!state(node.refs.from,time)||!state(node.refs.to,time))return [];
    const details=[];
    calculate({...node,trace:details},ctx);
    return details;
  }
  function namedAxes(id,t){
    if(!at(id,t))return null;
    return context(Math.round(t)).customFrames?.get(id)??null;
  }
  function graphicsState(id,time){
    if(!Number.isFinite(time)||time<start||time>end)return null;
    const sample=state(id,Math.round(time));
    return sample&&{position:sample.p.slice(),velocity:(sample.inertial??sample.v)?.slice()};
  }
  function graphicsBody(id,time){
    if(prepare(id).type!=='satellite'||!Number.isFinite(time)||time<start||time>end)return null;
    return bus(id,Math.round(time))?.realized?.axes?.map(a=>a.slice())??null;
  }
  function graphicsZone(id,time,index){
    if(!Number.isFinite(time)||time<start||time>end||!state(id,time))return null;
    const node=prepare(id),plan=node.record?.[16]?.attitudeProgram?.schedule;
    if(!plan?.slew?.zones?.[index]||time<plan.start||time>=plan.end)return null;
    return busInspection(node.orbit,Math.round(time),library,index);
  }
  return {at,withMember,graphicsState,graphicsBody,graphicsZone,namedAxes,intervals,intervalSets,axes,transform,grid,spatial,histories,siteSets,siteFactory,siteBudget,explain,
    pointingStatus,pointingWindows,attitudeSample,mountSample,
    gap:id=>prepare(id).reader?.gap?.()};
}

installAttitudeEvaluator(({nodes,...project},library)=>{
  const objects=new Map(nodes.map(n=>[n.id,n]));
  const e=createEvaluator({project,objects,library,astronomy:attitudeAstronomy});
  function simulate(record,orbit,reference,control,progress){
    const {params,refs}=project.controller;
    const settings=normalizeVehicleSystems(project,params);
    const result=runVehicleSystems(record,settings,library,progress,orbit,{reference,control,
      power:refs.payloadSource&&(t=>e.at(refs.payloadSource,t)),gate:refs.payloadGate&&(t=>e.at(refs.payloadGate,t))});
    return result;
  }
  return {at:e.at,frame:e.namedAxes,intervals:e.intervals,simulate,pose:systemsPose};
});
