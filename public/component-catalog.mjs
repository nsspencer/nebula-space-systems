// Declarative schemas shared by the computation layer, graph editor and API.
import {radioAxes,radioFields,pathQuantities,carrierQuantities} from './studio-link-budget.mjs';
import {gimbalFields,mountSignals,driveSources,driveSeries} from './gimbal.mjs';
import {antennaFields} from './rf-antenna.mjs';
import {altimeterChannels,altimeterFields} from './civil-altimeter.mjs';
import {antennaParameters} from './rf-paths.mjs';
import {hardware,sourceKeys,assignmentKeys} from './rf-equipment.mjs';
import {systemsFields,systemsChoices} from './vehicle-systems-model.mjs';
import {lunarFields,lunarOrbitFields,lunarStationFields,lunarSource} from './lunar-schema.mjs';
import {clockDefaults,normalizeClock} from './pnt-clock.mjs';
const obj = ['satellite','point','body'];
const dir = ['vector'];
const num = ['scalar'];
const event = ['condition','interval'];
const slot = (key,label,types) => ({key,label,types});
const n = (key,label,value,min,max) => ({key,label,type:'number',default:value,step:'any',
  ...(min == null ? {} : {min}),...(max == null ? {} : {max})});
const pick = (key,label,value,options) => ({key,label,type:'select',default:value,options});
const formula = value => ({key:'formula',label:'Expression',type:'text',default:value});
const dimension = {key:'unit',label:'Unit (optional)',type:'text',default:''};
const unitPolicy=pick('unitPolicy','Formula units','manual',{manual:'Manual · raw input values',checked:'Checked · automatic conversion'});
const op = (group,label,type,unit,slots=[],params=[]) => ({group,label,type,unit,slots,params});
const object = slot('object','Object',obj);
const sat = slot('satellite','Spacecraft',['satellite']);
const pair = [slot('from','From',obj),slot('to','To',obj)];
const sitePair = [slot('from','Observer',['point']),slot('to','Look toward',obj)];
const eopPair = [sitePair[0],slot('to','Spacecraft',['satellite'])];
const fixed = (label,unit,slots=eopPair,params=[])=>op('Earth orientation',label,'scalar',unit,slots,params);
const vector = slot('vector','Vector',dir);
const ab = types => [slot('a','A',types),slot('b','B',types)];
const scalar = slot('value','Value',num);
const source = slot('source','Intervals',event);
const frame = pick('frame','Reference frame','RIC',{TEME:'TEME',GCRF:'GCRF',EME2000:'EME2000 · J2000',ITRF:'ITRF · IAU 2006/2000A',ECEF:'ECEF · orbit settings',RIC:'Radial / in-track / cross-track',
  LVLH:'LVLH · CCSDS',VNB:'Velocity / normal / binormal',ENU:'East / north / up',FRD:'Platform · forward / right / down'});
const axis = pick('axis','Axis','x',{x:'X',y:'Y',z:'Z'});
export const componentFrames=frame.options;
export function frameReferenceIssue(frame,node){
  if(frame==='ENU'&&node?.type!=='point')return 'East / north / up needs a ground point.';
  if(frame==='FRD'&&node?.point?.geometry?.kind!=='route')return 'Platform frame needs a moving route.';
  if(['RIC','VNB','LVLH'].includes(frame)&&node?.type!=='satellite')return 'Choose a spacecraft for local orbital axes.';
  return '';
}
const law = pick('law','Pointing law','target',{target:'Follow target',nadir:'Nadir',sun:'Sun',velocity:'Velocity',inertial:'Hold initial target in TEME'});
const component = (label,unit,slots,params) => op('Geometry',label,'scalar',unit,slots,params);
const vec = (label,unit,slots,params) => op('Vectors',label,'vector',unit,slots,params);
const condition = (label,slots,params) => op('Conditions',label,'condition','',slots,params);
const times = (label,slots,params) => op('Intervals',label,'interval','',slots,params);
const attitude = (label,type,unit,slots,params) => op('Pointing',label,type,unit,slots,params);
const power = (label,unit,slots,params) => op('Power',label,'scalar',unit,slots,params);
const radio = (label,unit,params) => op('Communications',label,'scalar',unit,pair,params);
const path = [slot('from','Transmitter',obj),slot('to','Receiver',obj)];
const signal = (label,unit,description,params=[]) => ({
  ...op('Communications',label,'scalar',unit,path,params),description,
});
const timeStep = n('stepSeconds','Integration step · s',10,0.1,600);
const delta = n('deltaSeconds','Difference interval · s',1,.002,600);
const maximumRate = n('rateDegS','Max slew rate · °/s',1,.000001);
const attitudeSlots = [slot('primary','Body +Z direction',dir),slot('reference','Body +X reference',dir)];
const mask = n('mask','Minimum elevation · °',0,0,90);
const maximumRange = n('maxRangeKm','Range limit · km (0 for none)',0,0);
const center=pick('center','Central body','Moon',Object.fromEntries(
  ['Moon','Sun','Mercury','Venus','Earth','Mars','Jupiter','Saturn','Uranus','Neptune','Pluto'].map(k=>[k,k])));
const customFrame=slot('basis','Named coordinate system',dir);
const frequency = n('frequencyMHz','Carrier · MHz',2200,.000001);
const carrier = [frequency,n('txPowerW','Transmitter · W',5,.000001),n('txGainDbi','Transmit gain · dBi',3),
  n('rxGainDbi','Receive gain · dBi',28),n('lossDb','Other losses · dB',2,0)];
const noise = [...carrier,n('noiseK','System noise · K',290,.001)];
const bits = [...noise,n('bitRateMbps','Data rate · Mbit/s',1,.000001)];
const link = [...bits,n('requiredDb','Required Eb/N0 · dB',6)];
const relation = pick('relation','Comparison','gte',{gte:'≥',lte:'≤'});
const factor = (key,label,value) => n(key,label,value,0,100);

export const clockOutputs = {
  sigmaNs:['Time uncertainty · 1σ','ns'], sigmaPpb:['Frequency uncertainty · 1σ','ppb'],
  meanNs:['Expected time error','ns'], meanPpb:['Expected frequency error','ppb'],
  boundNs:['Time bound · absolute terms + kσ','ns'], boundPpb:['Frequency bound · absolute terms + kσ','ppb'],
  adev:['Allan deviation · elapsed time','1'], adevTau:['Allan deviation · reference τ','1']
};
// An editable copy keeps each trade independent from future profile revisions.
// Analytical outputs have no stochastic seed.
export function clockParameters(profile,quantity='sigmaNs',offsetS=0,k=3){
  const {seed,...parameters}=normalizeClock(profile);
  return {quantity,offsetS,k,...parameters};
}
const clockFields=[
  pick('quantity','Output','sigmaNs',Object.fromEntries(Object.entries(clockOutputs).map(([key,[name,unit]])=>
    [key,name+' · '+(unit==='1'?'fraction':unit)]))),
  n('offsetS','Calibration from scenario start · s',0),
  n('biasNs','Time offset · ns',clockDefaults.biasNs),
  n('offsetPpb','Frequency offset · ppb',clockDefaults.offsetPpb),
  n('agingPpbDay','Aging · ppb/day',clockDefaults.agingPpbDay),
  n('phaseSigmaNs','Initial time σ · ns',clockDefaults.phaseSigmaNs,0),
  n('frequencySigmaPpb','Initial frequency σ · ppb',clockDefaults.frequencySigmaPpb,0),
  n('whitePpb','White FM Allan deviation · ppb',clockDefaults.whitePpb,0),
  n('walkPpb','Random walk FM Allan deviation · ppb',clockDefaults.walkPpb,0),
  n('tauS','Allan reference τ · s',clockDefaults.tauS,Number.MIN_VALUE),
  n('gateS','Frequency readout gate · s',clockDefaults.gateS,Number.MIN_VALUE),
  n('k','Design margin · σ',3,Number.MIN_VALUE)
];

export const operations = {
  waterAltimeter:{...op('Civil sensing','Nadir altimeter · water height','scalar','m',
    [{...slot('mount','Installed nadir antenna',num),sourceOp:'rfAntenna',installed:true}],[
      pick('mode','Input mode','predict',{predict:'Simulated echo',observed:'Measured range replay'}),
      pick('calibration','Calibration','allow',{allow:'Allow assumed settings',require:'Require valid calibration'}),
      ...altimeterFields.map(([key,label,unit,d,min,max])=>n(key,label+' · '+unit,d,min,max))]),
    description:'Choose an RF antenna with Shared installation enabled on a spacecraft. The antenna boresight and phase centre follow LVLH. Enter signed corrections and independent 1σ uncertainties. Use Altimeter channel for range, uncertainty or return location.'},
  altimeterValue:{...op('Civil sensing','Altimeter channel','scalar','',
    [{...slot('instrument','Nadir altimeter',num),sourceOp:'waterAltimeter'}],[
      pick('quantity','Output','heightSigmaM',Object.fromEntries(Object.entries(altimeterChannels).map(([k,[name,unit]])=>[k,name+' · '+unit])))]),
    description:'Reuse a water-height calculation, including its antenna and timing settings. Select one output to report or combine with other quantities.'},
  vehicleBus:{...op('Power','Spacecraft systems · charge','scalar','%',[sat,
    {...slot('payloadGate','Payload availability',event),optional:true},
    {...slot('payloadSource','Payload demand in watts',num),optional:true}],systemsFields),internal:true},
  vehicleValue:op('Power','Spacecraft systems output','scalar','',[slot('bus','Spacecraft systems',num)],
    [pick('quantity','Quantity','charge',systemsChoices)]),
  vehicleAxis:op('Pointing','Simulated body axis','vector','1',[slot('bus','Spacecraft systems',num)],
    [pick('bodyAxis','Axis in TEME','Z',{X:'Body +X',Y:'Body +Y',Z:'Body +Z',panel:'Panel normal'})]),
  ...Object.fromEntries(Object.entries(hardware).map(([key,spec])=>{
    const inputs=key==='rfEnvironment'?sourceKeys.map(k=>({...slot(k,'Source',num),optional:true})):
      [slot('parent','Mounted on',['satellite','point'])];
    if(spec.parent)inputs.push(slot('device',hardware[spec.parent].label,num));
    if(key==='rfFrontEnd'||key==='rfTransmitter')inputs.push({...slot('mount','RF antenna',num),optional:true});
    const params=spec.fields.map(k=>{const [label,unit,value,min,max]=radioFields[k];return n(k,label+' · '+unit,value,min,max);});
    return [key,{...op('Communications',spec.label,'scalar',spec.unit,inputs,params),internal:true}];
  })),
  lunarOrbit:{...op('Lunar mission','Moon orbiter','vector','km',[],lunarOrbitFields.map(f=>n(...f))),
    description:'Lunar two-body elements on GCRF axes. Position relative to Earth in TEME via DE440.'},
  lunarStation:{...op('Lunar mission','Moon station','vector','km',[],lunarStationFields.map(f=>n(...f))),
    description:'Fixed IAU lunar coordinates on a 1737.4 km sphere. Geocentric TEME position.'},
  ...Object.fromEntries([
    ['lunarValue','Lunar geometry and eclipses',[],'Negative shadow margins mean eclipse.'],
    ['lunarStationValue','Lunar station access',[slot('station','Moon station',dir)],'Elevation and range from the station at the same instant.'],
    ['lunarRelayValue','Earth relay geometry',[slot('relay','Earth relay',['satellite'])],'Positive limb clearance means unobstructed relay.']
  ].map(([key,title,extras,description])=>{
    const choices=Object.entries(lunarFields).filter(([k])=>lunarSource(k)===key).map(([k,[label]])=>[k,label]);
    return [key,{...op('Lunar mission',title,'scalar','',[slot('orbiter','Moon orbiter',dir),...extras],
      [pick('quantity','Quantity',choices[0][0],Object.fromEntries(choices))]),description}];
  })),
  centralPosition:{...vec('Central body position','km',[],[center]),
    description:'Geometric position of the body relative to Earth in TEME. Uses the local Astronomy Engine ephemeris.'},
  centralOrbit:{...vec('Two-body orbit about another body','km',[],[center,
    pick('origin','Output origin','center',{center:'Central body',earth:'Earth'}),
    n('axisKm','Semimajor axis · km',2000,1),n('eccentricity','Eccentricity',0,0,.999999),
    n('inclinationDeg','Inclination · °',30,0,180),n('nodeDeg','Ascending node · °',0),n('periDeg','Argument of periapsis · °',0),
    n('meanDeg','Mean anomaly at epoch · °',0),n('epochOffsetS','Epoch offset from scenario epoch · s',0)]),
    description:'Elliptical two-body motion with J2000 equatorial elements. Output axes are TEME of date. No surface collision or third-body check.'},
  namedFrame:{...vec('Named coordinate system','1',attitudeSlots,[n('rollDeg','Rotation about +Z · °',0)]),
    description:'Define a right-handed moving frame from two vectors. The vector output is its +Z. Reuse the system under Named axis or Resolve in named system.'},
  frameDirection:vec('Named axis','1',[customFrame],[axis]),
  frameProjection:component('Resolve in named system','',[customFrame,vector],[axis]),
  rfAntenna:{...op('Communications','RF antenna · reference gain','scalar','dBi',[slot('parent','Mounted on',['satellite','point'])],
    antennaParameters.map(k=>({...n(k,...antennaFields[k]),...(antennaFields[k][4]?{integer:true,step:1}:{})}))),internal:true},
  downlinkRate:{...op('Communications','RF data rate','scalar','Mbit/s',[
    slot('satellite','Transmitter',['satellite','point']),slot('station','Receiver',['satellite','point']),
    {...slot('txAntenna','Transmit antenna',num),optional:true},{...slot('rxAntenna','Receive antenna',num),optional:true},
    ...[...assignmentKeys,'upstream'].map(k=>({...slot(k,hardware[k]?.label??'Upstream hop',num),optional:true}))],
    radioAxes.map(key=>{const [label,unit,def,min,max]=radioFields[key];return n(key,label+' · '+unit,def,min,max);})),internal:true},
  downlinkValue:{...op('Communications','RF link budget','scalar','',[slot('rate','Usable rate',num)]),internal:true},
  ...Object.fromEntries([
    ['rfPathValue','RF path quantity',pathQuantities,'rangeKm',
      'Read the live link budget at the path clock. Flags are 0 or 1. Unavailable quantities are missing.'],
    ['rfCarrierValue','RF carrier contribution',carrierQuantities,'filteredDbw',
      'Select a named manual signal or shared environment signal at the receiver. Presence is 0 when absent. Other unavailable values are missing.']
  ].map(([key,title,values,initial,description])=>[key,{...op('Communications',title,'scalar','',
    [{...slot('rate','RF path',num),sourceOp:'downlinkRate'}],[
      ...(key==='rfCarrierValue'?[{key:'carrier',label:'Contributing signal',type:'text',default:''}]:[]),
      pick('quantity','Quantity',initial,Object.fromEntries(Object.entries(values).map(([id,[label,unit]])=>[id,label+' · '+unit])))
    ]),description}])),
  locationLatitude:component('Location latitude','°',[sitePair[0]]),
  locationLongitude:component('Location longitude','°',[sitePair[0]]),
  locationHeight:component('Location height','km',[sitePair[0]]),
  cloudPct:op('Environment','Cloud fraction at location','scalar','%',[sitePair[0]]),
  terrainKm:op('Environment','Terrain height at location','scalar','km',[sitePair[0]]),
  regionMargin:component('Region margin or negative line distance','km',[slot('region','Area, line or volume',['point']),slot('object','Location or spacecraft',['point','satellite'])]),
  inRegion:condition('Inside area, line corridor or volume',[slot('region','Area, line or volume',['point']),slot('object','Location or spacecraft',['point','satellite'])],[n('bufferKm','Edge buffer · km',0,0)]),
  liveScalar:{...op('Linked results','Live result','scalar',''),internal:true},
  liveIntervals:{...op('Linked results','Live group intervals','interval',''),internal:true},
  position:vec('Position','km',[object]),
  velocity:vec('Inertial velocity','km/s',[object]),
  groundVelocity:vec('Earth-relative velocity','km/s',[object]),
  vector:vec('Displacement','km',pair),
  relativeVelocity:vec('Relative velocity','km/s',pair),
  behavior:{...op('Behavior','Stateful controller','scalar','1',[],[
    {key:'program',label:'Version 1 controller JSON',type:'text',default:'{"version":1,"states":["Idle"]}'},
    n('stepSeconds','Control tick · s',1,.001),pick('engine','Runtime','auto',{auto:'WebAssembly or JS',wasm:'WebAssembly',js:'JavaScript',python:'Python · approved runs'})]),
    behaviorInputs:true,description:'One-based mode. Named scalar, condition, interval and vector inputs. See of_catalog guides behavior or python-controller. Python requires of_custom controllerRun then controllerApply.'},
  behaviorMode:{...condition('Controller in state',[slot('controller','Controller',num)],[{key:'key',label:'State name',type:'text',default:'Idle'}]),group:'Behavior'},
  behaviorValue:op('Behavior','Controller channel','scalar','',[slot('controller','Controller',num)],[
    {key:'key',label:'Channel',type:'text',default:'elapsed'},dimension]),
  behaviorDirection:{...vec('Controller direction','1',[slot('controller','Controller',num)],[
    {key:'key',label:'Vector name',type:'text',default:'zAxis'}]),group:'Behavior'},
  axis:vec('Frame axis','1',[object],[frame,axis]),
  fixedVector:vec('Vector in frame','',[object],[frame,n('x','X',1),n('y','Y',0),n('z','Z',0)]),
  unitVector:vec('Direction','1',[vector]),
  selectDirection:{...vec('Conditional direction','1',[slot('when','When',event),slot('yes','If true',dir),slot('no','Otherwise',dir)]),
    description:'Select and normalize one vector using a condition or interval. Chain Otherwise for ordered rules. Only the selected vector must exist. Unknown conditions give missing results.'},
  directionRule:{...attitude('Selected direction rule','scalar','1',[vector]),
    description:'First true rule in a chain of conditional directions, numbered from 1. Zero selects the fallback.'},
  cross:vec('Cross product','',ab(dir)),
  sum:vec('Vector sum','',ab(dir)),
  difference:vec('Vector difference','',ab(dir)),
  scale:vec('Scale vector','',[vector],[n('factor','Factor',1)]),
  rotate:vec('Rotate about axis','',[vector,slot('axis','Rotation axis',dir)],[n('angle','Angle · °',90)]),
  projection:vec('Project onto plane','',[vector,slot('normal','Plane normal',dir)]),
  range:component('Separation distance','km',pair),
  rangeRate:component('Range rate','km/s',pair),
  altitude:component('Geodetic altitude','km',[sat]),
  missionMass:op('Mission sequence','Spacecraft mass','scalar','kg',[sat]),
  missionFuel:op('Mission sequence','Remaining propellant','scalar','kg',[sat]),
  missionDeltaV:op('Mission sequence','Cumulative Δv','scalar','m/s',[sat]),
  missionSegment:op('Mission sequence','Active segment number','scalar','1',[sat]),
  missionThrustDirection:{...op('Mission sequence','Planned thrust direction','vector','1',[sat]),
    description:'Moving RIC direction of the planned force expressed in TEME during a finite burn. Independent of vehicle attitude.'},
  missionEngineDirection:{...op('Mission sequence','Engine direction','vector','1',[sat],[pick('history','History','realized',{realized:'Realized',commanded:'Commanded',estimated:'Estimated'})]),
    expandField:'history',description:'Body force axis in TEME during finite burns with a defined engine mount.'},
  missionThrustError:{...op('Mission sequence','Thrust pointing error','scalar','°',[sat],[pick('history','History','realized',{realized:'Realized',commanded:'Commanded',estimated:'Estimated'})]),
    expandField:'history',description:'Angle between mounted force axis and planned thrust. Trajectory uses the planned direction even when tracking fails.'},
  missionThrust:op('Mission sequence','Engine thrust','scalar','N',[sat]),
  missionWindow:{...op('Mission sequence','Segment window','interval','',[sat],[n('uid','Stable segment ID',1,1,4294967295)]),
    description:'Exact coast or finite burn interval. Browse the spacecraft’s Time fields for named windows. Impulses have no duration.'},
  missionPointing:{...op('Mission attitude','Mission pointing','vector','1',[sat]),
    description:'Realized payload +Z in TEME. Follows the spacecraft profile, segment overrides and slew limits. Use as a device primary direction.'},
  missionReference:{...op('Mission attitude','Mission roll reference','vector','1',[sat]),
    description:'Realized payload +X in TEME. Use with Mission pointing as the mount roll reference.'},
  latitude:component('Subpoint latitude','°',[sat]),
  longitude:component('Subpoint longitude','°',[sat]),
  elevation:component('Elevation','°',sitePair),
  azimuth:component('Azimuth','°',sitePair),
  eopPosition:fixed('Earth-fixed position · EOP','km',[sat],[axis]),
  eopVelocity:fixed('Earth-fixed velocity · EOP','km/s',[sat],[axis]),
  eopElevation:fixed('Elevation · EOP','°'),
  eopAzimuth:fixed('Azimuth · EOP','°'),
  eopRange:fixed('Slant range · EOP','km'),
  eopRangeRate:fixed('Range rate · EOP','km/s'),
  eopAccess:op('Earth orientation','Station access · EOP','condition','',eopPair,[mask,maximumRange]),
  clearance:component('Earth limb clearance','km',pair),
  angle:component('Angle between vectors','°',ab(dir)),
  signedAngle:component('Signed planar angle','°',[...ab(dir),slot('normal','Plane normal',dir)]),
  dot:component('Dot product','',ab(dir)),
  magnitude:component('Vector magnitude','',[vector]),
  component:component('Resolve in frame','',[vector,object],[frame,axis]),
  constant:op('Scalars','Constant','scalar','',[],[n('value','Value',1),dimension]),
  convertUnit:{...op('Scalars','Convert units','scalar','',[scalar],[{...dimension,label:'Output unit',default:'m'}]),
    description:'Convert the calculation itself, including downstream consumers. Choose a compatible unit or type a compound unit.'},
  property:op('Scalars','Object property','scalar','',[object],[{key:'key',type:'text',label:'Property key',default:'inclination'}]),
  modelInput:{...op('Scalars','Component input','scalar','',[slot('producer','Component',['scalar','vector','condition','interval'])],
    [{key:'key',type:'text',label:'Input key',default:'value'}]),internal:true},
  measurements:op('Scalars','Measured time series','scalar','',[],[
    {key:'source',label:'Source / version',type:'text',default:'Local CSV'},
    {key:'frame',label:'Reference frame or context',type:'text',default:'Scalar'},
    dimension,pick('interpolation','Interpolation','linear',{linear:'Linear',hold:'Previous',nearest:'Nearest',exact:'Exact instants only'}),
    n('gapSeconds','Maximum gap · s (0 for unlimited)',0,0),pick('outside','Outside availability','missing',{missing:'Missing',hold:'Hold endpoint'}),
    {key:'csv',type:'text',label:'UTC, value rows',default:''}]),
  calculate:{...op('Scalars','Custom formula','scalar','',[],[formula('0'),unitPolicy,dimension]),dynamicInputs:true,
    description:'Combine named scalar inputs. Use t for elapsed seconds, pi for π and degrees for angles.'},
  formula:op('Scalars','Function of A','scalar','',[slot('a','A',num)],[formula('abs(a)'),unitPolicy,dimension]),
  expression:op('Scalars','Function of A and B','scalar','',ab(num),[formula('a + b'),unitPolicy,dimension]),
  arithmetic:op('Scalars','Arithmetic with units','scalar','',ab(num),[pick('operator','Operation','add',
    {add:'A + B',subtract:'A − B',multiply:'A × B',divide:'A / B',min:'Minimum',max:'Maximum'})]),
  flag:op('Scalars','Condition as 1 or 0','scalar','1',[source]),
  derivative:op('Scalars','Rate of change','scalar','/s',[scalar],[delta]),
  integral:op('Scalars','Time integral','scalar','·s',[scalar],[timeStep,n('initial','Initial value',0)]),
  gate:op('Scalars','Conditional value','scalar','',[scalar,source],[n('fallback','Outside intervals',0)]),
  restrict:op('Scalars','Only inside intervals','scalar','',[scalar,source]),
  elapsed:op('Scalars','Elapsed scenario time','scalar','s'),
  pntClock:{...op('Navigation and timing','Clock stability and holdover','scalar','',[],clockFields),
    description:'Free oscillator after calibration. A positive calibration offset delays the start. A negative offset starts the clock before the scenario. Each sample uses its current inputs for the entire elapsed time. Allan deviation excludes drift.'},
  threshold:condition('Threshold',[scalar],[relation,n('threshold','Threshold',10)]),
  available:condition('Data available',[slot('value','Source',['scalar','vector','condition'])]),
  between:condition('Inside bounds',[scalar],[n('low','Lower bound',0),n('high','Upper bound',90)]),
  compare:condition('Compare A and B',ab(num),[relation]),
  los:condition('Earth line of sight',pair),
  access:condition('Geometric access',pair,[mask,maximumRange]),
  nadirAccess:condition('Nadir surface access',[sat],[mask,maximumRange]),
  inCone:condition('Inside sensor cone',[slot('boresight','Boresight',dir),slot('direction','Target direction',dir)],
    [n('halfCone','Half-angle · °',30,0,180)]),
  commandedPointing:op('Mission attitude','Commanded +Z','vector','1',[sat]),
  commandedReference:op('Mission attitude','Commanded +X','vector','1',[sat]),
  estimatedPointing:op('Mission attitude','Estimated +Z','vector','1',[sat]),
  estimatedReference:op('Mission attitude','Estimated +X','vector','1',[sat]),
  estimateError:op('Mission attitude','Attitude knowledge error','scalar','°',[sat]),
  assignmentWindow:{...op('Mission attitude','Pointing schedule windows','interval','',[sat],[
    pick('series','Windows','selected',{contacts:'Eligible after delay',selected:'Assigned',transitions:'Planned slew',blocked:'Skipped by planner',violations:'Realized pointing violation',executed:'Assigned command after protection',safety:'Protection active',preparations:'Preparing',tracked:'Within tolerance after settling',missed:'Unmet dwell'}),
    n('rule','Rule number · 0 for all',0,0)]),
    description:'Resolved UTC windows for the saved program. Enable a tracking check to report settled windows or unmet dwell.'},
  busClearance:op('Mission attitude','Minimum pointing clearance','scalar','°',[sat]),
  slewRateCommand:op('Mission attitude','Planned slew speed','scalar','°/s',[sat]),
  slewAcceleration:op('Mission attitude','Planned slew acceleration','scalar','°/s²',[sat]),
  slewJerk:op('Mission attitude','Planned slew jerk','scalar','°/s³',[sat]),
  protectionRule:{...op('Mission attitude','Active protection rule','scalar','1',[sat]),
    description:'One-based protection rule number. Zero means nominal. Unavailable outside the coupled systems run.'},
  pointingRule:{...op('Mission attitude','Active pointing rule','scalar','1',[sat]),
    description:'One-based rule number in the spacecraft program. Zero is the mission or body default. Minus one is a command file. Protection rules start at minus two and count down.'},
  pointingElapsed:op('Mission attitude','Assigned window elapsed','scalar','s',[sat]),
  pointingRemaining:op('Mission attitude','Assigned window remaining','scalar','s',[sat]),
  solarSight:{...op('Mission attitude','Sun direction at spacecraft','vector','1',[sat],[
    pick('reference','Sun reference','apparent',{apparent:'Apparent',precision:'Geometric · precision',geometric:'Geometric · standard'})]),
    expandField:'reference',description:'Unit direction in TEME at reception. The apparent vector includes light time and observer motion. Occultation is a separate condition.'},
  solarAberration:{...op('Mission attitude','Apparent Sun offset','scalar','arcsec',[sat]),
    description:'Separation from the precision geometric Sun at the same epoch, including light travel time and stellar aberration.'},
  solarLightTime:op('Mission attitude','Sun light travel time','scalar','s',[sat]),
  solarPrecise:{...op('Mission attitude','DE440 solar geometry available','condition','',[sat]),
    description:'True where the precision and apparent pointing models use bundled DE440. Outside this range both use the built-in analytical ephemeris.'},
  navigationYaw:{...op('Mission attitude','Navigation yaw law','scalar','°',[sat],[
    pick('quantity','Command geometry','yaw',{yaw:'Yaw about nadir',beta:'Solar beta',correction:'Departure from nominal yaw'})]),
    expandField:'quantity',
    description:'Yaw command before installation offsets. Positive yaw rotates from along-track toward negative orbit normal.'},
  navigationTurn:{...op('Mission attitude','Navigation yaw turn','scalar','1',[sat]),
    description:'0 nominal, 1 IOV, 2 FOC, 3 IIF shadow, 4 IIA shadow, 5 speed limit, 6 IIA recovery. Missing outside these profiles.'},
  navigationApproximate:op('Mission attitude','Yaw reference extrapolated','condition','',[sat]),
  busAngularVelocity:{...op('Mission attitude','Bus angular velocity','scalar','°/s',[sat],[
    pick('history','Attitude history','realized',{commanded:'Commanded',realized:'Realized',estimated:'Estimated'}),
    pick('component','Body component','total',{total:'Magnitude',x:'X · signed',y:'Y · signed',z:'Z · signed'}),
    n('stepSeconds','Derivative half-step · s',.1,.001)]),
    expandField:'component',
    description:'Inertial rotation per second, resolved in the selected body frame. Use a short step for rapid motion. Measured turns must be sampled before a half revolution.'},
  busRate:op('Mission attitude','Bus angular speed','scalar','°/s',[sat]),
  ...Object.fromEntries([
    ['ramArea','Drag area at design hinge','m²','Projected box and array area normal to the Earth-relative velocity. Undefined at zero relative speed.'],
    ['panelIncidence','Panel illumination cosine','%','Fraction of full face-on incidence for the geometric Sun. Does not include eclipse or shadows.'],
    ['panelCollection','Effective panel area','m²','Positive projected collector area with configured shade loss. Use the systems model for watts and eclipses.'],
    ['radiatorSun','Radiator to Sun angle','°','Separation of the +Z radiator normal from the geometric Sun.'],
    ['radiatorEarth','Radiator Earth view','%','Diffuse projected fraction of the radiator hemisphere occupied by Earth.']
  ].map(([key,label,units,help])=>[key,{...op('Engineering attitude',label,'scalar',units,[sat],
    [pick('history','History','realized',{realized:'Realized',commanded:'Commanded',estimated:'Estimated'})]),
    expandField:'history',description:help+' Geometry uses the selected design hinge or an ideal tracking panel. Use Spacecraft systems for hinge motion.'}])),
  busError:op('Mission attitude','Bus pointing error','scalar','°',[sat]),
  mountMotion:attitude('Limited mount motion','vector','1',[object,...attitudeSlots],[
    pick('limitFrame','Measure motion in','body',{body:'Parent body',inertial:'Inertial · TEME'}),
    n('rateDegS','Maximum rate · °/s',0,0),n('acceleration','Maximum acceleration · °/s²',0,0),
    n('stepSeconds','Integration step · s',1,.001),
    pick('mountModel','Mechanism','free',{free:'Free rotation',joints:'Mechanical'}),
    pick('driveSource','Drive schedule source','calendar',driveSources),n('driveRule','Pointing rule ID · 0 for all',0,0),
    ...gimbalFields.map(row=>n(...row)),{key:'driveWindows',type:'text',label:'Drive task CSV',default:''},{key:'obstructions',type:'text',label:'Obstruction spheres · m',default:''}]),
  ...Object.fromEntries(Object.entries(mountSignals).map(([key,[label,unit]])=>[key,attitude('Mount · '+label,'scalar',unit,[vector])])),
  mountService:{...op('Attitude','Drive schedule windows','interval','',[vector],[
    pick('series','Windows','ready',driveSeries),n('task','Task or rule ID · 0 for all',0,0)]),
    description:'Scheduled mechanical drive time in tolerance after settling. Target visibility and field limits are separate.'},
  mountClearance:attitude('Body obstruction clearance','scalar','°',[vector,slot('direction','Ray',dir)]),
  mountClear:condition('Unobstructed mount ray',[vector,slot('direction','Ray',dir)]),
  mountX:attitude('Realized mount +X','vector','1',[vector]),
  mountRate:attitude('Mount slew rate','scalar','°/s',[vector]),
  mountError:attitude('Mount attitude error','scalar','°',[vector]),
  mountAxis:attitude('Mounted instrument axis','vector','1',[...attitudeSlots,slot('direction','Gimbal target direction',dir)],
    [axis,n('tiltDeg','Mount tilt · °',0,0,180),n('clockDeg','Tilt azimuth · °',0,-360,360),
      n('rollDeg','Roll · °',0,-360,360),n('gimbalDeg','Maximum steering · °',0,0,180)]),
  instrumentField:condition('Inside instrument field',[slot('boresight','Boresight',dir),slot('reference','Instrument +X',dir),slot('direction','Target direction',dir)],
    [pick('shape','Shape','rectangle',{rectangle:'Rectangular',ellipse:'Elliptical',custom:'Radial profile'}),
      n('halfCone','Horizontal half-angle · °',15,.001,89.999),n('halfHeight','Vertical half-angle · °',10,.001,89.999),
      {key:'profile',label:'Azimuth, radius · °',type:'text',default:'0,20; 90,10; 180,20; 270,10'}]),
  directionalGain:op('Communications','Off-axis antenna gain','scalar','dBi',[slot('angle','Off-axis angle · °',num)],[
    pick('pattern','Gain pattern','gaussian',{flat:'Constant',gaussian:'Gaussian with floor',table:'Relative gain table'}),
    n('peakDbi','Peak gain · dBi',3),n('beamwidthDeg','Full 3 dB beamwidth · °',30,.001,360),n('maxLossDb','Maximum loss · dB',40,0,300),
    {key:'profile',type:'text',label:'Off-axis °, relative dB',default:'0,0; 15,-3; 45,-20; 90,-35; 180,-45'}]),
  horizonElevation:op('Geometry','Station horizon mask','scalar','°',[slot('azimuth','Station azimuth · °',num),slot('station','Station',['point'])],[
    {key:'profile',type:'text',label:'Azimuth, mask · °',default:'0,5; 90,10; 180,5; 270,10'},
    {key:'site',type:'text',label:'Terrain source coordinates (blank for manual mask)',default:''}]),
  daylight:condition('Ground daylight',[slot('point','Ground point',['point'])],[n('elevation','Minimum solar elevation · °',0,-90,90)]),
  illumination:op('Lighting','Visible solar disc','scalar','fraction',[sat]),
  beta:op('Lighting','Solar beta angle','scalar','°',[sat]),
  sunlit:condition('Full sunlight',[sat]),
  northern:condition('North of equator',[sat]),
  eclipse:condition('Full Earth shadow',[sat]),
  penumbra:condition('Partial Earth shadow',[sat]),
  and:times('Intersection',ab(event)),
  or:times('Union',ab(event)),
  minus:times('A minus B',ab(event)),
  not:times('Complement',[source]),
  shift:times('Offset intervals',[source],[n('seconds','Offset · s',60,-604800,604800)]),
  minDuration:times('Minimum duration',[source],[n('seconds','Minimum · s',60,0)]),
  bridge:times('Join small gaps',[source],[n('seconds','Maximum gap · s',30,0)]),
  trim:times('Trim endpoints',[source],[n('startSeconds','After entry · s',5,0),n('endSeconds','Before exit · s',5,0)]),
  window:times('Fixed time window',[],[n('startSeconds','Start offset · s',0,0),n('endSeconds','End offset · s',3600,0)]),
  pointing:attitude('Pointing direction','vector','1',[sat,slot('target','Reference target',obj)],[law]),
  bodyAxis:attitude('Constrained body axis','vector','1',attitudeSlots,[axis,n('rollDeg','Roll · °',0)]),
  slewRate:attitude('Boresight angular rate','scalar','°/s',[vector],[delta]),
  attitudeRate:attitude('Full attitude rate','scalar','°/s',attitudeSlots,[delta]),
  slewTime:attitude('Rest-to-rest slew time','scalar','s',ab(dir),[maximumRate,n('acceleration','Acceleration · °/s²',.2,.000001),n('settleSeconds','Settling · s',0,0)]),
  rateLimited:attitude('Rate-limited tracking','vector','1',[slot('command','Commanded direction',dir)],[maximumRate,timeStep]),
  attitudePath:{...attitude('Spacecraft attitude history','vector','1',[sat,...attitudeSlots],[
    pick('mode','Command','law',{law:'Follow pointing law',file:'Follow commanded quaternions',playback:'Measured quaternions'}),
    pick('initial','Initial orientation','nadir',{nadir:'LVLH nadir',command:'On command'}),
    maximumRate,n('acceleration','Max acceleration · °/s²',.2,.000001,10000),
    n('settleSeconds','Settling · s',5,0,86400),n('toleranceDeg','Lock tolerance · °',.2,.00001,180),
    n('sunKeepoutDeg','Sun avoidance · °',0,0,180),n('earthKeepoutDeg','Nadir avoidance · °',0,0,180),
    {...timeStep,default:2,max:60},{key:'csv',label:'Quaternion table',type:'text',default:''}
  ]),internal:true},
  attitudeX:{...attitude('Realized body +X','vector','1',[slot('history','Attitude history',dir)]),internal:true},
  trackingError:{...attitude('Command error','scalar','°',[slot('history','Attitude history',dir)]),internal:true},
  trackingRate:{...attitude('Realized slew rate','scalar','°/s',[slot('history','Attitude history',dir)]),internal:true},
  hingeAngle:{...attitude('Instrument articulation','scalar','°',[slot('history','Attitude history',dir)]),internal:true},
  pointingPhase:{...times('Pointing state',[slot('history','Attitude history',dir),slot('boresight','Instrument axis',dir)],
    [pick('phase','State','ready',{ready:'Ready',settle:'Settling',slew:'Slewing',sun:'Sun keep-out',earth:'Nadir keep-out',missing:'No attitude data'})]),internal:true},
  solarPower:power('Solar array output','W',[sat,slot('normal','Panel normal',dir)],
    [n('areaM2','Area · m²',1,0),factor('efficiencyPct','Efficiency · %',30),n('fluxWm2','Irradiance at 1 au · W/m²',1361,0)]),
  battery:power('Battery state of charge','%',[slot('power','Input power · W',num)],
    [n('capacityWh','Capacity · Wh',500,.001),factor('initialPct','Initial charge · %',80),n('loadW','Continuous load · W',80,0),
      n('chargePct','Charge efficiency · %',95,.01,100),n('dischargePct','Discharge efficiency · %',95,.01,100),timeStep]),
  freeSpaceLoss:radio('Free-space loss','dB',[frequency]),
  delay:signal('Time of arrival delay','ms','One-way geometric delay in vacuum. Range is measured at the timeline instant, including times without line of sight.'),
  dopplerFactor:{...signal('Doppler factor','1','Received frequency divided by transmitted frequency. Above 1 while approaching, below 1 while receding. First-order geometry.'),plot:'ratio'},
  doppler:{...signal('Doppler shift','Hz','Received minus transmitted frequency. Positive while approaching, negative while receding. First-order geometry.',[frequency]),plot:'diverging'},
  receivedPower:radio('Received power','dBW',carrier),
  cn0:radio('Carrier to noise density','dB-Hz',noise),
  ebNo:radio('Energy per bit to noise density','dB',bits),
  linkMargin:radio('Link margin','dB',link),
  link:condition('Usable link',pair,[mask,maximumRange,...link]),
};

// Custom formula references are their own named scalar slots. The variable
// name is independent of the source component's title or stable object ID.
export function componentSlots(node) {
  const schema=operations[node.op];
  if(schema.behaviorInputs)return Object.keys(node.refs??{}).map(key=>slot(key,key,['scalar','vector','condition','interval']));
  if(schema.dynamicInputs)return Object.keys(node.refs??{}).map(key=>slot(key,key,num));
  return [...schema.slots.filter(f=>!f.optional||node.refs?.[f.key]),...schema.params.filter(f=>node.refs?.['parameter-'+f.key])
    .map(f=>slot('parameter-'+f.key,'Linked '+f.label,num))];
}

const station = slot('point','Station',['point']);
const peer = slot('peer','Second spacecraft',['satellite']);
export const componentTemplates = {
  pass:{label:'Evening pass',description:'Elevated, sunlit and locally dark for at least a minute.',slots:[sat,station]},
  crosslink:{label:'Crosslink',description:'Earth clearance, separation and line of sight between spacecraft.',slots:[sat,peer]},
  attitude:{label:'Target tracking',description:'Compare commanded and achievable boresight directions.',slots:[sat,station]},
  power:{label:'Array and battery',description:'Sun tracking, partial shadows, power and stored charge.',slots:[sat]},
  radio:{label:'Ground downlink',description:'Free-space loss, margin and ground contact with positive margin.',slots:[sat,station]},
  signals:{label:'Delay and Doppler',description:'One-way vacuum delay, received/transmitted frequency ratio and signed shift. The geometric values include times outside line of sight.',slots:[sat,station],params:[frequency]},
  ric:{label:'Relative position',description:'Resolve a second orbit into radial, in-track and cross-track offsets.',slots:[sat,peer]},
};

export function instantiateTemplate(key, bindings, prefix=key, params={}) {
  if (!Object.hasOwn(componentTemplates,key)) throw new Error('Unknown component template.');
  for (const slot of componentTemplates[key].slots) {
    if (!bindings?.[slot.key]) throw new Error('Select '+slot.label+'.');
  }
  const {satellite,point,peer}=bindings;
  const list=[];
  function add(suffix,name,op,refs,params={}) {
    const id=prefix+'-'+suffix;
    const defaults=Object.fromEntries(operations[op].params.map(p=>[p.key,p.default]));
    list.push({id,name,op,type:operations[op].type,refs,params:{...defaults,...params}});
    return id;
  }
  if (key==='pass') {
    const a=add('access','Above 10°','access',{from:point,to:satellite},{mask:10});
    const b=add('sun','Spacecraft in sunlight','sunlit',{satellite});
    const day=add('day','Sun above twilight','daylight',{point},{elevation:-6});
    const night=add('night','Station in darkness','not',{source:day});
    const sun=add('visible','Sunlit access','and',{a,b});
    const source=add('dark','Dark sky access','and',{a:sun,b:night});
    add('pass','One minute or longer','minDuration',{source});
  } else if (key==='crosslink') {
    const refs={from:satellite,to:peer};
    add('distance','Spacecraft separation','range',refs);
    add('clearance','Clearance above Earth','clearance',refs);
    add('los','Crosslink windows','access',refs);
  } else if (key==='attitude') {
    const a=add('command','Desired pointing','pointing',{satellite,target:point});
    const b=add('limited','Rate-limited pointing','rateLimited',{command:a},{stepSeconds:1});
    add('error','Pointing error','angle',{a,b});
    add('rate','Requested slew rate','slewRate',{vector:a});
  } else if (key==='power') {
    const normal=add('normal','Sun tracker','unitVector',{vector:add('sun','Direction to Sun','vector',{from:satellite,to:'sun'})});
    const power=add('watts','Array generation','solarPower',{satellite,normal});
    const value=add('charge','Battery charge','battery',{power});
    add('low','Below 20% charge','threshold',{value},{relation:'lte',threshold:20});
  } else if (key==='radio') {
    const refs={from:satellite,to:point};
    add('loss','Free-space loss','freeSpaceLoss',refs);
    add('margin','Downlink margin','linkMargin',refs);
    add('times','Downlink windows','link',refs,{mask:10});
  } else if (key==='signals') {
    const refs={from:satellite,to:point};
    add('delay','Time of arrival delay','delay',refs);
    add('factor','Doppler factor','dopplerFactor',refs);
    add('shift','Doppler shift','doppler',refs,{frequencyMHz:params.frequencyMHz??bindings.frequencyMHz??frequency.default});
  } else {
    const vector=add('offset','Relative position','vector',{from:satellite,to:peer});
    for (const [axis,name] of [['x','Radial'],['y','In-track'],['z','Cross-track']]) {
      add(axis,name,'component',{object:satellite,vector},{axis,frame:'RIC'});
    }
  }
  return list;
}
