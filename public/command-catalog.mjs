// Pure JSON contracts for version 1 object commands. Importing the catalog must
// not initialize an engine, solver or browser worker. Semantic checks requiring
// scenario state are deliberately left to applyActions on its detached copy.
import {systemsFields} from './systems-schema.mjs';
import {rideMotionSchema} from './ride-motion.mjs';
import {yawFields} from './gnss-yaw.mjs';
import {bodyProfiles,profileKinds} from './attitude-history.mjs';
import {gimbalKeys} from './gimbal.mjs';
import {coordinateContext,unitInfo,compatibleUnits,conversionFactor,dimensionPowers} from './unit-catalog.mjs';
const number={type:'number'},integer={type:'integer'},positive={type:'number',exclusiveMinimum:0},
  nonnegative={type:'number',minimum:0},count={type:'integer',minimum:1},
  text={type:'string'},label={type:'string',pattern:'\\S'},bool={type:'boolean'};
const choice=(...values)=>({type:'string',enum:values});
const note=(schema,description)=>({...schema,description});
const nullable=s=>({anyOf:[s,{type:'null'}]});
const obj=(properties,required=[],additionalProperties=false)=>({type:'object',properties,required,additionalProperties});
const open=(p={},required=[])=>obj(p,required,true);
const list=(items,minItems=0)=>({type:'array',items,minItems});
const tuple=(...prefixItems)=>({type:'array',prefixItems,minItems:prefixItems.length,maxItems:prefixItems.length});
const vector=tuple(number,number,number);
const names=keys=>Object.fromEntries(keys.split(' ').map(k=>[k,number]));
const utc=note({type:'integer',minimum:-8640000000000000,maximum:8640000000000000},'UTC milliseconds since the Unix epoch');
const instant={anyOf:[utc,note(label,'ISO UTC timestamp ending in Z')]};
const period=obj({start:utc,end:utc},['start','end']);
const id=note(label,'Stable object ID, not the display name. Discover IDs with list or inspect.');
const ids={...list(id,1),uniqueItems:true};
const refs=note(obj({},[],id),'Input name to graph ID.');
const localId=note({type:'string',pattern:'^(?!(?:point|sat|coverage|output):)(?!(?:__proto__|constructor|prototype)$)[\\w-][\\w:.-]{0,120}$'},'A unique local Workbench ID, for example view-angle.');
const satId=note({type:'string',pattern:'^sat:3[0-9]{9}$'},'Custom spacecraft ID such as sat:3000000701.');
const pointId=note({type:'string',pattern:'^point:[\\w-]{1,96}$'},'Location ID such as point:port.');
const coverageId=note({type:'string',pattern:'^coverage:[\\w-]{1,96}$'},'Coverage ID such as coverage:coast.');
const frame=choice('TEME','GCRF','EME2000','ITRF','ECEF');
const mask=note({type:'number',minimum:0,exclusiveMaximum:90},'Minimum elevation in degrees');
const step=note({type:'number',minimum:.1,maximum:86400},'Sample interval in seconds');
const range=note(nonnegative,'Upper bound in km. Zero disables this limit.');
const lat={type:'number',minimum:-90,maximum:90},lon={type:'number',minimum:-180,maximum:180};
const limits=obj({mask,maxRangeKm:range,horizon:nullable(obj({
  profile:note(label,'Azimuth and elevation in degrees, for example 0,0; 90,35; 180,0; 270,0'),
  site:text,builtUTC:text,liftDeg:{type:'number',minimum:0,maximum:90}
},['profile']))});
const dayRow=[utc,number,number,number,choice('OBS','EST','PRD')];
const forces=note(obj({
  gravity:{type:'integer',enum:[0,2,4,8,12,24,36,48]},drag:bool,extrapolateDrag:bool,sun:bool,moon:bool,srp:bool,
  iau:bool,inertialAxes:bool,solidTides:bool,relativity:bool,arcDays:count,
  ...names('massKg antennaPowerW dragAreaM2 srpAreaM2 cd cr densityScale f107 f107a ap dut1Seconds xpArcsec ypArcsec rtol maxStepSeconds sigmaPositionM sigmaVelocityMps'),
  ecom:note(tuple(...Array(7).fill(number)),'D0, Y0, B0, Bc, Bs, D2c and D2s in nm/s²'),
  eop:note(list({anyOf:[tuple(...dayRow),tuple(...dayRow,number,number),tuple(...dayRow,number,number,number,number)]}),
    'Consecutive UTC midnights with DUT1, xp, yp, source and optional dPsi/dEps and dX/dY in arcseconds.'),
  weather:note(list(tuple(...dayRow)),'Consecutive UTC midnights with F10.7, F10.7a, Ap and source.')
}), 'Advanced model settings. EOP and weather tables must span the required dates.');
const sequence=note(open({
  massKg:positive,propellantKg:nonnegative,ispSeconds:positive,exactIgnition:bool,
  segments:list(open({type:choice('coast','impulse','finite','transfer','circularize','repeat'),
    name:label,uid:count,seconds:positive,ricMps:vector,direction:vector,thrustN:positive,
    thrustAxis:note(vector,'Direction of force on the vehicle in body axes.'),thrustSecondary:vector,
    thrustReference:choice('auto','nadir','along','normal','sun'),thrustRoll:number,thrustLeadSeconds:note(nonnegative,'Seconds in the preceding coast to request the inertial ignition pose.'),
    stop:choice('duration','apogee','perigee','ascending','descending','custom'),altitudeKm:number,
    attitude:choice('inherit','thrust',...Object.keys(bodyProfiles)),solarReference:choice('inherit','geometric','precision','apparent'),count,segments:list(open(),1)
  },['type']),1),repeats:list(open()),targeting:open()
},['propellantKg','ispSeconds','segments']), 'Ordered maneuvers. Initial mass must match the Advanced model. RIC impulses are in m/s.');
// Orbit inputs accept numeric strings from editable forms.
const numeric={type:['number','string']};
const orbit={sourceType:choice('circular','elliptical','keplerian','cartesian'),frame,anomalyType:choice('mean','true'),
  ...Object.fromEntries('perigeeKm apogeeKm semiMajorAxisKm eccentricity inclination raan argument anomaly'.split(' ').map(k=>[k,numeric])),
  positionKm:tuple(numeric,numeric,numeric),velocityKmS:tuple(numeric,numeric,numeric)};
const orbitForms=['perigeeKm inclination','semiMajorAxisKm eccentricity inclination','positionKm velocityKmS'].map(s=>({required:s.split(' ')}));
const solarReference=choice('geometric','precision','apparent');
const ruleSolar=choice('inherit','geometric','precision','apparent');
const attitudeRule=obj({
  solarReference:ruleSolar,
  uid:count,name:text,kind:choice(...Object.keys(profileKinds)),...names(Object.keys(yawFields).join(' ')),
  frame:note(text,'Reference axes or workbench:<namedFrame id>.'),
  conditionId:id,scalarId:id,threshold:number,relation:choice('above','below'),deadband:nonnegative,
  light:choice('any','sunlight','penumbra','eclipse'),target:id,access:choice('visible','always'),
  quaternion:note(tuple(number,number,number,number),'Unit quaternion x, y, z, w from profile axes into reference frame. Fixed mode only.'),
  body:vector,secondary:vector,align:text,constrain:text,direction:vector,reference:vector,
  event:choice('any','ascending','descending','perigee','apogee','burn','coast','intervals'),intervals:list(period,1),openOffset:number,closeOffset:number,intervalSource:text,
  startUtc:utc,stopUtc:utc,count,protection:choice('immediate','dwell','window'),ground:choice('any','day','night'),
  ...names('mask priority start stop ra dec spin precession precessionPhase cone roll profileOffset yawDeg pitchDeg bankDeg repeat prepare dwell maxDwell delay cooldown weight hysteresis betaMin betaMax lead recovery sunElevation')
},['kind']);
const pointingProgram=note(obj({version:{const:1},epoch:utc,nextRule:count,
  schedule:obj({mode:choice('priority','value','duration'),start:utc,end:utc,step:positive,gap:nonnegative,
    slew:obj({mode:choice('minimum','trapezoid','sCurve','spline','time','rate','torque'),search:choice('direct','avoid'),
      handoff:choice('rest','match'),optimize:bool,minRamp:positive,handoffStep:positive,
      rate:positive,acceleration:nonnegative,jerk:nonnegative,rateAxes:vector,accelerationAxes:vector,jerkAxes:vector,
      torque:vector,inertia:vector,step:positive,reserve:nonnegative,settle:nonnegative,seconds:positive,allowLate:bool,nextZone:count,
      zones:list(obj({uid:count,name:text,body:vector,mode:choice('exclude','contain'),source:text,direction:vector,angle:nonnegative},['body','source','angle']))},['mode','rate']),
    assess:obj({tolerance:nonnegative,step:positive,settle:nonnegative},['tolerance','step'])},['start','end']),
  rules:list(attitudeRule),bias:vector,
  engineering:obj({modelId:id,minPanelPct:nonnegative,radiatorKeepOut:nonnegative,dragClock:choice('nadir','power')}),
  dynamics:obj({modelId:id,nextGuard:count,guards:list(obj({
    uid:count,name:text,source:choice('charge','batteryT','busT','panelT','radiatorT','momentum','rate','unservedWh','condition'),
    relation:choice('above','below'),conditionId:id,threshold:number,deadband:nonnegative,delay:nonnegative,recovery:nonnegative,
    priority:number,shed:bool,failSafe:bool,profile:text,solarReference:ruleSolar,profileOffset:number,...names(Object.keys(yawFields).join(' ')),body:vector,secondary:vector,roll:number
  },['source','profile']))},['modelId']),
  commandCsv:text,actualCsv:text,estimateCsv:text},['version']),
  'Time windows in seconds from epoch. Angles in degrees and rates in degrees/second. Body-to-TEME CSV uses qx,qy,qz,qw.');
const vehicle=note({...open({
  kind:choice('ideal','tle','omm','ephemeris'),name:label,epoch:instant,source:text,model:text,color:text,attitude:choice('auto',...Object.keys(bodyProfiles)),
  solarReference,attitudeProgram:pointingProgram,
  busRateDegS:nonnegative,busAcceleration:nonnegative,busStepSeconds:positive,busEpoch:integer,
  propagator:nullable(choice('two-body','j2','j3','advanced')),forces,sequence:nullable(sequence),...orbit,
  definition:{...open(orbit),anyOf:orbitForms},launch:text,insertion:nullable(instant),ascent:text,timeScale:{const:'UTC'}
},['kind','name']),anyOf:[
  {properties:{kind:{const:'ideal'}},required:['epoch'],anyOf:[{required:['definition']},...orbitForms]},
  {properties:{kind:choice('tle','omm','ephemeris')},required:['source']}
]},'For ideal orbits supply a definition or inline fields. Element angles are TEME degrees. Cartesian vectors use km and km/s.');
const location=note({...obj({label,latitude:lat,longitude:lon,heightKm:number,timeZone:text,environment:nullable(open()),
  geometry:nullable(open({
    kind:choice('route','area','line','volume'),vertices:note(list(list(number,2),2),'[lon, lat, heightKm, utcMs] for a route'),
    gaps:list(tuple(utc,utc)),limits:list({})
  },['kind','vertices'])),station:open({frame:{const:'ITRF'},units:{const:'km'},position:vector,epoch:label,label},['frame','units','position','epoch','label'])}),oneOf:[{required:['label','latitude','longitude']},{required:['station']}]},
  'Location in geodetic degrees. To import a versioned ITRF station use the station property alone.');
const access=open({name:label,from:id,to:id,mask,maxRangeKm:range,light:choice('any','sunlit','eclipse','penumbra'),
  seconds:note(nonnegative,'Minimum duration in seconds'),extra:note(text,'Independent condition ID'),period:nullable(period)},['name','from','to']);
const mechanical={mountModel:choice('free','joints'),driveWindows:text,driveSource:choice('calendar','assigned','executed','tracked'),driveRule:integer,obstructions:text,...names(gimbalKeys.join(' '))};
const pointLaw=choice('target','nadir','velocity','sun','inertial','zenith');
const pointingRule=obj({when:note(label,'@visible for the access reference above its mask and horizon within range, or a Workbench condition or interval ID.'),
  law:pointLaw,command:note(id,'Independent Workbench vector ID, instead of law.')},['when']);
pointingRule.oneOf=[{required:['law']},{required:['command']}];
const device=open({...mechanical,name:label,kind:choice('sensor','antenna','transmitter','receiver'),parent:id,target:id,mask,maxRangeKm:range,
  law:note(pointLaw,'Default or fallback when no pointing rule matches. Default target.'),availability:note(text,'Enables service only. For conditional pointing use pointingRules.'),
  pointingRules:note(list(pointingRule),'First true rule wins before slew limits. For visible target tracking with nadir fallback set law=nadir and pointingRules=[{"when":"@visible","law":"target"}]. Inspect <id>-rule (0 fallback), <id>-axis, <id>-mount-rate, <id>-mount-acceleration and <id>-command-error.'),
  command:note(text,'Fallback vector ID or @mission. Overrides the default law.'),reference:text,limitFrame:choice('body','inertial'),
  rateDegS:note(nonnegative,'Maximum angular speed in degrees/s. Zero disables the bound.'),acceleration:note(nonnegative,'Maximum angular acceleration in degrees/s². Zero disables the bound.'),
  stepSeconds:note({type:'number',minimum:.001},'Integration step in seconds. Set shorter than the shortest expected behavior.'),
  ...names('halfCone halfHeight frequencyMHz gainDb txPowerW noiseK beamwidthDeg maxLossDb tiltDeg clockDeg rollDeg gimbalDeg'),
  shape:text,pattern:text,fieldProfile:text,gainProfile:text,horizon:text,site:text},['name','kind','parent','target']);
const grid=open({name:label,pointId:id,component:id,stat:choice('instant','mean','min','max','coverage','duration','longestGap','count'),
  stepSeconds:step,colorRange:nullable(tuple(number,number)),south:lat,north:lat,west:lon,east:lon,spacing:positive,
  heights:note(list(number,1),'Distinct layer heights in km'),coverageId:text,assetId:id,assets:choice('single','min','max','mean','sum','any','all'),
  space:choice('min','max','mean','sum')},['name','pointId','component','stat','stepSeconds']);
grid.anyOf=[{required:['south','north','west','east','spacing','heights']},{required:['coverageId','assets','space']}];
const figure=open({id:label,name:label,
  metric:choice('coveragePct','contactS','longestGapS','meanRevisitS','p95RevisitS','firstAccessS','passes','maxSimultaneous','meanPassS',
    'shortestPassS','longestPassS','geometricS','sensorS','daylightS','geometricPct','visiblePct','capturedPct','deliveredPct','latencyS','deliveredMB','windowS','custom'),
  statistic:choice('mean','min','max','p05','p50','p95','p99'),relation:choice('gte','lte'),threshold:nullable(number)});
const coverage=open({name:label,window:nullable(period),assetIds:note(nullable(list(id)),'Bare record IDs, without sat:'),
  targetIds:note(nullable(list(id)),'Bare target IDs, without point:'),figures:list(figure,1),
  settings:open({mask,halfCone:positive,attitude:choice('nadir','track','solar','inertial'),daylight:choice('any','day','night'),
    lighting:choice('any','sunlight','penumbra','eclipse'),stepSeconds:{type:'integer',minimum:1,maximum:600},requiredCount:count,
    sensorId:nullable(id),countBy:choice('spacecraft','sensor'),inheritStationConstraints:bool,sensitivity:bool,
    assets:nullable(list(open({id,required:bool,grouped:bool,chainId:nullable(id)},['id']),1)),delivery:nullable(open()),
    grid:nullable(open({spacing:positive,mode:choice('sampled','refined'),streamed:bool,regionId:nullable(id),
      polygon:note(nullable(list(tuple(lon,lat),3)),'Longitude, latitude in degrees')},['spacing']))}),
  sweep:nullable(open({parameter:label,values:list({}),dimensions:list(open()),samples:count}))});
const live=obj({name:label,event:bool,live:open({source:id,group:id,role:id,reduction:choice('mean','min','max','sum','any','all'),
  column:id,stat:choice('samples','mean','min','max','count'),site:open({latitude:lat,longitude:lon,heightKm:number},['latitude','longitude'])},['source'])},['name','live']);
const providerMeta={name:label,source:label,revision:label,unit:text,frame:label,from:utc,until:utc};
const provider=(kind,fields,required=Object.keys(fields))=>obj({kind:{const:kind},...providerMeta,...fields},
  ['kind','source','revision','unit','from','until',...required]);
const providerSpec={oneOf:[
  provider('series',{samples:note(list({anyOf:[tuple(utc,nullable(number)),tuple(utc,{type:'null'},choice('excluded'))]},1),
    'Strictly increasing UTC ms and values. Use [time,null] for missing or [time,null,"excluded"] for excluded.'),
    interpolation:choice('linear','nearest','hold','exact'),gapSeconds:nonnegative},['samples']),
  provider('formula',{formula:label,refs}),
  provider('event',{value:id,relation:choice('gte','lte'),threshold:number})]};

const antenna=open({model:choice('isotropic','dipole','parabolic','horn','helical','array','measured'),law:text,
  ...mechanical,mountFrame:choice('local','bus'),rateDegS:nonnegative,acceleration:nonnegative,stepSeconds:positive,slewEpoch:integer,
  ...names('frequencyMHz tiltDeg mountAzDeg mountOffDeg rollDeg efficiency diameterM widthM heightM turns circumference pitch columns rows spacingX spacingY steerAzDeg steerOffDeg elementDbi exponent rearDb spanDb scaleKm')});
const profile=note(open({clock:text,service:text,txAntennaId:text,rxAntennaId:text,
  ...names('frequencyMHz rxMHz bandwidthMHz signalWidthMHz txPowerW minElevation txLossDb rxLossDb noiseK noiseFigureDb minSnrDb sensitivityDbw overloadDbw gainDb stepSeconds zenithDb symbolsMbaud'),
  signals:list(open({name:text,...names('frequencyMHz widthMHz powerDbw start end')}))
}),'Link profile. Use shared antenna IDs for installed equipment.');
const constellation=obj({name:label,planes:count,perPlane:count,epoch:utc,altitudeKm:positive,inclination:number,
  raan:number,anomaly:number,span:note({type:'number',exclusiveMinimum:0,maximum:360},'RAAN span in degrees'),
  phase:note(number,'Anomaly shift per plane in degrees'),color:text,attitude:text,model:text,
  propagator:choice('two-body','j2','j3','advanced')},['name','planes','perPlane','altitudeKm','inclination']);
const component=obj({op:note(label,'Public component operation key. See the operation catalog.'),name:text,params:open(),refs},['op']);
const ephemeris=obj({text:note(label,'Complete orbit exchange file contents'),index:{type:'integer',minimum:0},name:label,forces},['text']);
const report=obj({name:label,channels:note(ids,'Ordered scalar, vector or event IDs'),stepSeconds:step},['name','channels','stepSeconds'],true);

const epoch=1797292800000,exampleScenario={start:epoch,end:epoch+3600000,epoch};
const sat='sat:3000000701',site='point:gs';
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const seed=insert('vehicle',sat,{kind:'ideal',name:'Coast',epoch,perigeeKm:475,inclination:52});
const station=insert('point',site,{label:'South',latitude:0,longitude:-84,heightKm:0});
const pair=[station,seed];
const elevation=insert('component','el',{op:'elevation',name:'Look angle',refs:{from:site,to:sat}});
const look=[...pair,elevation];
const telemetry=insert('report','angles',{name:'Look angles',channels:['el'],stepSeconds:10});
const meta={unit:'W',source:'Synthetic calibration',revision:'v1',frame:'Scalar',from:epoch,until:epoch+60000};
const watts=insert('provider','power',{name:'Power',kind:'series',...meta,samples:[[epoch,20],[epoch+60000,40]],interpolation:'linear'});
const oem=`CCSDS_OEM_VERS = 2.0
CREATION_DATE = 2026-12-15T00:00:00
ORIGINATOR = Nebula Space Systems
META_START
OBJECT_NAME = Example
OBJECT_ID = 2026-999A
CENTER_NAME = EARTH
REF_FRAME = TEME
TIME_SYSTEM = UTC
START_TIME = 2026-12-15T00:00:00
STOP_TIME = 2026-12-15T00:00:01
META_STOP
2026-12-15T00:00:00 7000 0 0 0 7.546 0
2026-12-15T00:00:01 6999.99593 7.546 0 -0.00813 7.545996 0`;
const kinds=[];
function kind(description,inputSchema,example,setup=[],idSchema=localId){
  if(inputSchema.additionalProperties===true)inputSchema.properties.id=false;
  kinds.push({kind:example.kind,description,inputSchema,example,setup,idSchema,replaceable:example.kind!=='constellation'});
}
kind('Designed, TLE, OMM or uploaded spacecraft.',vehicle,seed,[],satId);
kind('Import a continuous orbit arc from a file supplied as text.',ephemeris,
  insert('ephemeris','sat:3000000702',{text:oem}),[],satId);
kind('Generate a shell of spacecraft and a group. Edit the group or members individually.',constellation,
  insert('constellation','fleet',{name:'Survey',planes:2,perPlane:3,phase:30,altitudeKm:550,inclination:52}));
kind('Ground site, time-tagged route, area, line, volume or ITRF station.',location,station,[],pointId);
kind('Geometric access with optional lighting, time and event constraints.',access,
  insert('access','contact',{name:'Ground contact',from:site,to:sat,seconds:5,mask:10}),pair);
kind('Mounted sensor or antenna with conditional pointing rules, target visibility, nadir fallback, angular rate and acceleration limits. Use pointingRules for behavior and availability for service.',device,
  insert('device','camera',{name:'Imager',kind:'sensor',parent:sat,target:'earth',law:'nadir'}),[seed]);
kind('Reusable RF antenna on a point or spacecraft.',obj({name:label,parent:id,antenna},['name','parent']),
  insert('rfAntenna','dish',{name:'Dish',parent:site,antenna:{model:'parabolic',diameterM:.5,law:'track',frequencyMHz:2200}}),[station]);
kind('Reusable radio hardware. Use device for the parent transmitter, front end or receiver. A link profile references rfSignalId, rfChannelId and rfEnvironmentId.',
  obj({name:label,op:choice('rfTransmitter','rfSignal','rfFrontEnd','rfReceiver','rfChannel','rfEnvironment'),parent:id,device:id,mount:id,sources:list(id),profile},['name','op']),
  insert('rfEquipment','front',{name:'Ground front end',op:'rfFrontEnd',parent:site,profile:{rxMHz:2200,noiseFigureDb:2}}),[station]);
kind('One or more simultaneous relay paths, each with a leg per hop. All alternatives share the same endpoints. Use routes to evaluate service intervals.',
  obj({name:label,mode:choice('geometry','radio','adaptive'),mask,maxRangeKm:range,seconds:nonnegative,bitRateMbps:positive,
    lossDb:nonnegative,zenithLossDb:nonnegative,requiredDb:number,paths:list(obj({nodes:list(id,2),legs:list(obj({tx:id,rx:id,gate:id,profile}),1)},['nodes','legs']),1)},['name','paths']),
  insert('chain','relay',{name:'Relay',mode:'geometry',paths:[{nodes:[site,sat,'point:other'],legs:[{},{}]}]}),
  [...pair,insert('point','point:other',{label:'Second station',latitude:1,longitude:-82,heightKm:0})]);
kind('One direct link with a radio profile and optional constraint.',obj({name:label,from:id,to:id,profile,gate:text,mask,maxRangeKm:range,seconds:nonnegative},['name','from','to']),
  insert('rfLink','downlink',{name:'Telemetry',from:sat,to:site,profile:{service:'data',clock:'transmit',frequencyMHz:2200,rxMHz:2200,txPowerW:5}}),pair);
const busFields=Object.fromEntries(systemsFields.map(f=>[f.key,{
  ...(f.type==='select'?choice(...Object.keys(f.options)):{type:'number',minimum:f.min,maximum:f.max}),
  description:f.label,default:f.default
}]));
kind('Spacecraft systems. Insert a vehicle, create this model and then reference its ID from the vehicle pointing program.',
  obj({name:label,refs:obj({satellite:id,payloadGate:id,payloadSource:id},['satellite']),params:obj(busFields)},['name','refs']),
  insert('vehicleBus','platform',{name:'Platform',refs:{satellite:sat},params:{law:'mission',drive:'fixed',spanS:300}}),[seed]);
kind('Workbench operation with ID references and parameters.',component,elevation,pair);
kind('Time series, unit-checked formula or threshold event.',providerSpec,watts);
kind('Report, group or coverage statistic linked to its source.',live,
  insert('reduction','maximum',{name:'Peak angle',live:{source:'angles',column:'el',stat:'max'}}),[...look,telemetry]);
kind('Named selection of Workbench objects.',open({name:label,members:ids},['name','members']),
  insert('group','platforms',{name:'Platforms',members:[sat]}),[seed]);
kind('One or more ordered channels at a shared sample cadence.',report,telemetry,look);
kind('Sample a component over a grid by varying a point.',grid,
  insert('grid','visibility',{name:'Elevation at epoch',component:'el',pointId:site,stat:'instant',
    stepSeconds:30,south:-2,north:2,west:-86,east:-82,spacing:1,heights:[0]}),look);
kind('Coverage assets, targets, time span, sampling and figures of merit.',coverage,
  insert('coverage','coverage:access',{name:'Contact',assetIds:['3000000701'],targetIds:['gs'],
    settings:{mask:10,requiredCount:1},figures:[{metric:'coveragePct',statistic:'mean'}]}),pair,coverageId);

kind('Coverage result window. Bind a curve, map or table to a coverage definition. A map requires a matching figure ID.',
  obj({name:label,coverageId,kind:choice('curve','map','table'),figureId:id},['name','coverageId','kind']),
  insert('output','output:curve',{name:'Contact by time',coverageId:'coverage:access',kind:'curve'}),
  [...pair,insert('coverage','coverage:access',{name:'Contact',assetIds:['3000000701'],targetIds:['gs'],
    settings:{mask:10,requiredCount:1},figures:[{metric:'coveragePct',statistic:'mean'}]})],{type:'string',pattern:'^output:[\\w-]{1,96}$'});

const measureTypes=['range','rangeRate','azimuth','elevation'];
const noise={sigma:positive,bias:number,biasSigma:nonnegative};
const measurements=list(open({utc:instant,station:pointId,kind:choice(...measureTypes),
  unit:note(choice('m','m/s','deg'),'Use m for range, m/s for rangeRate and deg for angles'),value:number,...noise},
  ['utc','station','kind','unit','value','sigma']),1);
const tracking={id,cutoff:instant,product:note({anyOf:[label,measurements,open({measurements,eop:list(list({},4))},['measurements'])]},
  'Observations ordered by UTC. Include observations on or before the cutoff and at least one later observation.'),
  options:obj({model:choice('kepler','nominal'),positionM:positive,velocityMps:positive,noise:nonnegative,
    step:positive,mask:{type:'number',minimum:-90,exclusiveMaximum:90},soft:nonnegative,reject:nonnegative,bounds:positive,biasScale:nonnegative,
    channels:obj(Object.fromEntries(measureTypes.map(k=>[k,obj(noise)])))}),
  mapping:note(obj({},[],pointId),'Observation station ID to scenario station ID')};
const fit={id,kind:choice('density','srp','ecom'),hours:positive,lagHours:nonnegative,sigmaM:positive,priorPct:positive,
  fraction:{type:'number',exclusiveMinimum:0,maximum:1},
  daily:note(list(open({ms:utc,flux:number,ap:number,availableMs:utc},['ms','flux','ap'])),'Completed UTC days and observed solar activity'),
  arc:open({type:text,name:text,basis:label,windows:list(tuple(utc,utc)),
    rows:note(list({anyOf:[tuple(utc,number,number,number),tuple(utc,number,number,number,number,number,number)]},4),
      'Time, position in km, optional velocity in km/s. ECOM needs at least eight prior observations.')},['basis','rows'])};
// Prior positions sampled from the included Advanced orbit with a 12%
// density perturbation. These synthetic points are a command example only.
const prior=[[1797291900000,3690.5307513969815,-3553.3218170961245,-4545.773755783838],
  [1797292200000,5379.593175948215,-2612.2419823802556,-3342.8139558569897],
  [1797292500000,6474.236500326484,-1382.5396273394088,-1769.482309542037],[epoch,6853.136999999999,0,0]];
const orient=note(label,'Scalar or recognized coordinate frame');
const policy=choice('source','destination');
const recipe=obj({version:{const:1},clock:policy,context:obj({start:utc,end:utc,epoch:utc,mask,
  calculation:obj({stepSeconds:step,eventStep:positive,inputFrame:text,boundaryTolerance:nonnegative})},
  ['start','end','epoch','mask','calculation']),
  inputs:obj({records:list(list({})),targets:list(open()),lab:obj({version:{const:1},nodes:list(open()),
    groups:list(open()),grids:list(open()),reports:list(open()),publications:open()}),
    workspace:open(),coverageDefinitions:list(open()),catalogPins:open()},['records','targets','lab','workspace'])
},['version','clock','context','inputs']);
const assemble={id:site,spec:{version:1,clock:'source',context:{...exampleScenario,mask:0,calculation:{stepSeconds:30,eventStep:10,inputFrame:'TEME'}},
  inputs:{records:[],targets:[{...station.spec,id:'gs'}],lab:{version:1,nodes:[],groups:[],grids:[],reports:[]},workspace:{}}}};
const scopes=['scenario','study','records','targets','coverageDefinitions','reports','groups','grids','nodes','outputs','explorations',
  'constraints','vehicleSystems','radiation','publications','catalogPins'];
const changes=list(obj({scope:choice(...scopes),id:note(label,'Local key, without the graph prefix.'),
  index:note({type:'integer',minimum:0},'Zero-based destination index for ordered collections.'),
  before:note(nullable({type:'string',pattern:'^[a-f0-9]{64}$'}),'Expected canonical SHA-256 hash, or null if absent.'),
  after:note({type:['null','object','array','string','number']},'Full replacement, or null to delete.')},['scope','id','before','after']),1);

const commands=[];
function command(action,description,properties,required,example={},setup=[],mutates=false){
  const inputSchema=obj({action:{const:action},...properties},['action',...required]);
  commands.push({action,description,inputSchema,example:{action,...example},setup,mutates});
}
command('list','List graph object IDs, kinds and names.',{},[]);
command('inspect','Inspect a registered object, revision, dependencies and editor. editor.sections lists supported editProperties controls. Include editor.revision as expectedRevision to reject stale changes.',{id},['id'],{id:site},[station]);
command('impact','Preview dependent objects and frozen results before editing.',{id},['id'],{id:site},look);
command('describe','Read fields, native property names, units, limits and consumers. Include a partner for pair quantities.',
  {id,partner:nullable(id)},['id'],{id:site,partner:sat},pair);
command('providers','Search reusable quantities. Choose compatible owner and partner IDs to discover native field keys.',
  {query:nullable(text),owner:nullable(text),partner:nullable(text)},[],{query:'elevation',owner:site,partner:sat},pair);
command('bindQuantity','Create a field from a catalog key. Reuse existing calculation IDs directly.',
  {id:localId,key:label,owner:nullable(text),partner:nullable(text),name:text},['id','key'],
  {id:'look',key:'field:elevation',owner:site,partner:sat},pair,true);
command('requireInput','Verify a scalar input has compatible units and frame before use.',
  {id,unit:text,frame:orient},['id','unit','frame'],{id:'power',unit:'W',frame:'Scalar'},[watts]);
command('frames','Inspect time and frame provenance. A fixed station uses ITRF.',
  {id,frame,epoch:utc},['id'],{id:sat,epoch,frame:'GCRF'},[seed]);
command('templates','List shared numeric templates and bindings. Include an object ID for compatible source fields.',
  {id},[],{id:site},[station]);
command('scenario','Edit the scenario interval, epoch, current time, name or minimum elevation. Existing element epochs are preserved.',
  {spec:{...obj({name:label,start:utc,end:utc,epoch:utc,time:utc,mask}),minProperties:1}},['spec'],{spec:{name:'Revised scenario',mask:12}},[],true);
command('workspace','Inspect active views, camera controls, task names, timeline and result windows.',{},[]);
const pose=obj({view:choice('globe','map'),yaw:number,pitch:number,zoom:number,band:integer,inertial:bool,
  rotation:tuple(number,number,number,number),map:obj({x:number,y:number,zoom:positive,framed:bool})});
const cameraTrack=obj({from:nullable(id),to:id,up:choice('local','north')},['to']);
const displayStyle=obj({color:text,size:positive,label:bool,visible:bool});
const propertyPatch={...obj({
  native:note({...obj({},[],number),minProperties:1},'Fixed native input values in inspector units. Use a separate command for settings.'),
  limits:note({...limits,minProperties:1},'Merge local endpoint limits. Set horizon to null to remove it.'),
  params:note({...obj({},[],{type:['number','string']}),minProperties:1},'Fixed component parameters, including formulas and menu choices.'),
  refs:note({...refs,minProperties:1},'Reconnect existing component input slots by name.'),
  drivers:note({...obj({},[],nullable(id)),minProperties:1},'Bind a numeric parameter to a scalar. Set its driver to null to use the fixed value.'),
  settings:note({...open(),minProperties:1},'Owner-specific settings from inspect.editor.sections.settings. Arrays replace entire lists.'),
  graphics:list(obj({scope:choice('scenario','object','window'),projection:choice('map','globe'),view:id,
    style:note(nullable({...displayStyle,minProperties:1}),'Patch a local style or reset this scope to inherited with null.')},
    ['scope','projection','style']),1),
  hops:list(obj({path:{type:'integer',minimum:0},leg:{type:'integer',minimum:0},profile:{...open(),minProperties:1},
    gate:nullable(text)},['path','leg']),1)
}),minProperties:1};
command('editProperties','Patch authored fields and preserve unrelated values. Inspect the object first. Edit generated fields on their owner. RF path and leg indices are zero-based.',
  {id,expectedRevision:label,patch:propertyPatch},['id','patch'],
  {id:site,patch:{native:{heightKm:.25},limits:{mask:8},graphics:[{scope:'object',projection:'map',style:{size:9}}]}},[station],true);
const displayPercent={type:'number',minimum:0,maximum:100};
const cameraSweep={
  turns:note(integer,'Extra complete revolutions on this leg. Positive is east on maps. Requires a moving transition and a camera.'),
  turnAxis:note(choice('north','up','right','roll'),'3D only. World north for globe or a camera-local axis. Default north on globe and up on ride.')
};
const shotView=obj({...pose.properties,view:choice('globe','map','ride')});
const captureSpec=obj({format:choice('png','webm'),width:integer,height:integer,fps:positive,step:number,duration:nonnegative,offset:number,quality:positive,background:choice('scene','transparent'),fit:choice('contain','crop','map'),annotations:bool,
  panelPlacement:note(choice('auto','frame','viewer'),'Reposition docked readouts and legends at the output edges or retain viewer placement.'),
  floatingPlacement:note(choice('auto','frame','viewer'),'Fit free and attached cards to the output, preserve viewer coordinates, or follow the docked layout automatically. Frame fitting omits attachments outside the crop.'),
  panelMargin:note(nonnegative,'Inset as percentage of the shorter output dimension in frame mode, less than 50.'),
  shots:list(obj({name:text,offset:number,duration:nonnegative,step:number,
    frameCount:note({type:'integer',minimum:2},'Exact output frame count including both endpoints. Step sign sets direction. Set duration to zero to freeze simulation time.'),
    ...cameraSweep,transition:choice('smooth','linear','hold','cut-in','ease-in','ease-out'),from:nullable(shotView),to:nullable(shotView)}))});
const graphicInputMap=note(obj({},[],id),'Override explicit Workbench endpoints for this visual only. Map original sat: or point: IDs to same-type IDs or @member. All replacements apply simultaneously. Omit the role used by the separate member selector.');
const independentInputs=note(obj({},[],id),'Independent condition endpoints. Omit to share value substitutions. An empty object keeps original condition inputs. Map original sat: or point: IDs to same-type IDs or @member.');
const geometryEffect=note(obj({id,effect:choice('color','width','opacity','length','turn','turnSecondary','aperture','label','highlight','visible','pulse'),
  axis:note(vector,'Only for turn or turnSecondary. Nonzero axis in the selected frame, normalized automatically. Default [0,0,1].'),
  time:choice('clock','epoch','start'),when:text,invert:bool,inputMap:graphicInputMap,whenMap:independentInputs,missing:choice('base','hide','muted'),
  low:number,high:number,from:text,to:text,unit:text,ramp:choice('linear','smooth','steps','threshold'),bands:integer,min:number,max:number,period:positive,digits:integer},
  ['id','effect']),'Ordered Workbench styling. Width in px, length in km for guides only, opacity in percent. turn adds right-handed degrees after the authored rotation in list order. turnSecondary rotates the second angle arm. aperture replaces the guide cone half-angle, strictly between 0 and 180 degrees. @member resolves to the origin or instrument parent. Chains require explicit inputs. Events drive highlight, visible and pulse. RF antennas accept visible, pulse and opacity with base or hide fallback.');
const windowDisplay=obj({
  maskColor:text,maskWidth:positive,maskOpacity:displayPercent,
  gridSpacing:note({type:'number',minimum:0,maximum:180},'Grid spacing in degrees on 2D Earth maps. Zero selects automatic spacing.'),gridLabels:bool,
  gridLabelSize:positive,gridLabelColor:text,gridLabelOpacity:displayPercent,
  ...Object.fromEntries(['grid','coasts','borders','states'].flatMap(key=>[
    [key+'Color',text],[key+'Width',nonnegative],[key+'Opacity',displayPercent]
  ])),
  trailSeconds:nonnegative,trailPixels:nonnegative,trailOpacity:displayPercent,trailFade:positive,markerScale:positive,avoidLabels:bool,labelGap:nonnegative,labelReach:note(nonnegative,'Maximum callout distance in CSS pixels for object labels covered by a panel. Zero disables callouts.'),
  pastMinutes:nullable(nonnegative),futureMinutes:nullable(nonnegative),pathWidth:positive,pathOpacity:displayPercent,
  pastColor:nullable(text),futureColor:nullable(text),textVisible:bool,legendVisible:bool,
  legendAnchor:choice('top-left','top-center','top-right','bottom-left','bottom-center','bottom-right'),
  legendWidth:note(positive,'Preferred legend width in CSS pixels, at least 160 to fit paging controls.'),
  legendBackground:note(nonnegative,'Legend background opacity from 0 to 100 percent.'),legendInk:text,
  avoidPanels:note(bool,'Arrange docked panels to prevent overlap in this viewer and its exports.'),panelGap:note(nonnegative,'Gap between docked stacks in CSS pixels before fitting.'),
  clearPanelCenter:note(bool,'Prefer the opposite edge over the center when resolving panel overlaps.'),
  panelCenterReserve:note({type:'number',minimum:0,exclusiveMaximum:100},'Keep docked panels outside the central fraction of both dimensions, in percent. Requires prevent overlap.'),
  capture:captureSpec,capturePresets:list(obj({name:label,settings:captureSpec},['name','settings'])),
  geometry:list(obj({kind:choice('axes','vector','distance','angle','plane','cone','zone','device','polyline','range'),effects:list(geometryEffect),
    range:note(obj({startDeg:number,sweepDeg:number,edges:bool,levels:list(positive),unit:choice('km','m','nmi'),digits:{type:'integer',minimum:0,maximum:8}}),
      'Ground range on WGS84 from the geodetic subpoint. km is the outer radius. levels are increasing inner percentages. Bearings clockwise from true north, signed sweep up to 360 degrees.'),
    routeColors:note(list(text),'Relay base colors in priority order, as #RRGGBB. Color effects can override them.'),
    routeLabels:note(bool,'Include the active route number in visible relay hop labels.'),
    rotation:note(obj({axis:vector,degrees:number},['axis','degrees']),'Right-handed display offset about a nonzero axis in the selected frame. Applies to vector, axes, angle first arm, plane normal or cone axis.'),
    secondaryRotation:note(obj({axis:vector,degrees:number},['axis','degrees']),'Independent angle offset for the second arm in the same frame.'),
    ride:note(obj({mode:choice('diagram','scene'),spanKm:positive,only:bool,occlude:bool},['mode']),'Optional ride-along overlay. Scene projects physical positions. Set occlude in scene mode to hide strokes behind the rendered spacecraft. Diagram follows the origin spacecraft with spanKm across the shorter dimension. Set only to omit it from Earth windows.'),
    geodesic:note(bool,'Use shortest WGS84 geodesics between surface vertices.'),measure:choice('none','length','area','both'),measureUnit:choice('km','m','nmi'),measureDigits:{type:'integer',minimum:0,maximum:8},
    vertices:list(vector),closed:bool,surface:note(bool,'Custom polyline with earth origin and ECEF frame. Project vertices radially to WGS84 and draw surface arcs.'),caption:text,origin:id,frame:text,source:id,secondary:id,when:text,zoneId:note(text,'Slew constraint UID, as a string. Empty selects every constraint.'),alarmColor:text,beamMode:choice('auto','footprint','volume'),statusTint:bool,obstructions:bool,km:positive,degrees:positive,color:text,width:positive,opacity:displayPercent,visible:bool,label:bool},['kind','origin'])),
  paths:list(obj({target:note(id,'Spacecraft ID, group ID or @selected.'),visible:bool,inputMap:graphicInputMap,highlightMap:graphicInputMap,
    effects:note(list(obj({effect:choice('width','opacity','color','visible'),id,inputMap:graphicInputMap,
      when:id,whenMap:graphicInputMap,invert:bool,unit:text,low:number,high:number,
      min:number,max:number,from:text,to:text,ramp:choice('linear','smooth','steps','threshold'),bands:integer,
      missing:choice('base','muted','hide')},['effect','id'])),
      'Ordered along-track effects. Use an orbital or Workbench scalar for width (min/max px), opacity (min/max percent of base), color (from/to hex), optionally gated by when. Set visible with an event ID to require a window. Invert uses known outside times. Maps accept @member.'),
    frame:choice('viewer','ECEF','ECI','ground'),
    units:note(choice('orbits','seconds','minutes','hours','days','utc','scenario'),'Start mode and default end mode. Relative amounts refer to the viewer clock. Scenario uses the corresponding Studio boundary.'),
    futureUnits:note(choice('','orbits','seconds','minutes','hours','days','utc','scenario'),'Override the end mode. Empty inherits units. Revolutions use the individual nominal orbital period.'),
    startUTC:note(text,'ISO UTC start ending in Z when units is utc. Otherwise empty.'),
    endUTC:note(text,'ISO UTC stop ending in Z when the effective end mode is utc. Otherwise empty.'),
    endpoints:note(bool,'Mark clipped path start and end as inspectable events.'),
    past:nonnegative,future:nonnegative,stepSeconds:positive,tolerance:positive,width:positive,
    opacity:displayPercent,fade:displayPercent,dash:choice('solid','future','dashed','dotted','custom'),
    dashPattern:note({anyOf:[label,list(positive,2)]},'Alternating dash and gap lengths in CSS pixels. Use pairs such as [12,5,2,5] or "12 5 2 5".'),
    dashOffset:note(number,'Signed dash phase in CSS pixels.'),dashCap:choice('butt','round','square'),
    dashRate:note(number,'Dash travel in CSS pixels per simulation second. Positive toward later vertices.'),
    dashEpoch:note(text,'UTC reference for the dash offset, ending in Z. Empty uses the Unix epoch.'),
    quantity:note(text,'Color each segment by @altitude, @speed, @latitude, @radial, @sunlight (visible disc in %), @solarClearance (degrees above Earth limb) or a Workbench scalar ID. Sky also supports @elevation, @slantRange and @lightTime. Use pastColor and futureColor for low and high.'),memberInput:note(text,'Replace this spacecraft input of the path scalar with each tracked vehicle.'),unit:text,low:number,high:number,
    ramp:choice('linear','smooth','steps','threshold'),bands:integer,missing:choice('base','muted','hide'),
    maskCrossings:note(bool,'Mark the geometric rise and set at a local sky comparison’s elevation limit.'),
    lightFilter:note(choice('all','sunlight','lit','penumbra','shadow','eclipse'),'Show path arcs in these lighting conditions. Lit includes partial sunlight. Shadow includes partial and full shadow.'),
    penumbra:note(bool,'Mark first and last contact of the solar disc with the Earth limb.'),
    umbra:note(bool,'Mark entry to and exit from full Earth shadow.'),
    eventLabels:choice('type','utc','relative','off'),eventColor:text,eventRadius:positive,
    ticks:note(bool,'Mark exact propagation times. In 3D drop lines follow the same times when enabled.'),
    tickSeconds:note(positive,'Mark spacing in seconds with millisecond precision.'),
    tickMajorDrops:note(bool,'With projections and time marks on, draw 3D drop lines only at major marks.'),
    tickEvery:note(integer,'Positive number of marks per major division. Labels appear on major marks.'),
    tickEpoch:note(text,'UTC grid origin ending in Z. Empty aligns to the Unix epoch. Required for elapsed labels.'),
    tickLabels:choice('utc','elapsed','clock','relative','off'),tickColor:text,tickRadius:positive,
    tickPrecision:note(choice('auto','0','1','2','3'),'Label decimal places in seconds. Inspection and positions always keep the precise time.'),
    head:note(choice('off','dot','name','id'),'Place a marker at the current simulation time on each path.'),headColor:text,headRadius:positive,
    pastColor:text,futureColor:text,gradient:bool,projections:bool,nodes:bool,apsides:bool,maneuvers:bool,plane:bool,dataStyle:bool,highlight:text,highlightInput:note(text,'Recalculate the highlight event for each tracked vehicle by replacing this spacecraft input. Independent from memberInput for the path color.'),eventMode:choice('highlight','highlightOutside','inside','outside'),highlightColor:text})),
  blocks:list(obj({text:note(text,'Literal text and {utc}, {name}, {altitude|2}, {value:nodeId}, {unit:nodeId}, {title:nodeId}.'),
    subject:note(id,'Spacecraft supplying native readout fields and plot samples. Defaults to selection. Independent of the panel attachment.'),
    inputMap:note(obj({},[],id),'Rebind calculation endpoints for block values, visibility, accent and plot. @member uses the explicit subject, then the attachment, then selection.'),
    whenMap:independentInputs,conditionMap:note(obj({},[],id),'Independent inputs for panel.condition (accent and priority). Omit to share value substitutions. Empty keeps the original inputs.'),
    anchor:choice('top-left','top-center','top-right','bottom-left','bottom-center','bottom-right'),
    panel:obj({kind:choice('text','table','gauge','trend','legend','image'),free:bool,x:number,y:number,width:positive,object:text,leader:bool,snap:bool,avoid:bool,
      offscreen:note(choice('hide','park'),'Park at screen percentages without a leader when the attachment is unavailable. Use {attachment} to display its status.'),
      parkX:displayPercent,parkY:displayPercent,followHidden:note(bool,'In comparisons, follow projected positions even with marker visibility off.'),
      leaderTip:choice('none','dot','ring'),tipDiameter:note(positive,'Diameter in CSS pixels centered on the projected attachment.'),
      priority:note(number,'Higher priorities claim space first among floating cards with overlap avoidance.'),
      priorityBoost:note(number,'Add to priority while the accent condition is true.'),
      plotHeight:note(nonnegative,'Chart height in CSS pixels. Zero selects the default. Use at least 24 for a trend and at least 1 for a gauge or color legend.'),
      crowding:choice('overlap','hide','shrink'),minScale:note({...positive,maximum:100},'Lowest allowed shrink scale in percent. Hide if still crowded.'),
      leaderPattern:choice('solid','dashed','dotted'),leaderWidth:positive,leaderOpacity:displayPercent,
      leaderInk:choice('text','accent','custom'),leaderColor:note(text,'Use #RRGGBB with custom leader ink.'),
      source:note(text,'Selected property such as altitude or value:<Workbench scalar ID>.'),low:number,high:number,
      seriesName:note(text,'Primary mini plot line label.'),
      series:note(list(obj({source:text,subject:id,name:text,ink:text,pattern:choice('solid','dashed','dotted'),inputMap:obj({},[],id)},['source'])),
        'Extra mini plot lines sharing the first line’s units and time axis. Omit subject to use the panel spacecraft. Each named line has independent Workbench inputs.'),
      seconds:positive,sampling:note(choice('playback','window','scenario'),'Mini plot samples from displayed frames, a moving scenario window, or the full scenario.'),
      ahead:note(displayPercent,'Percent of the moving window after the clock.'),sampleSeconds:note(nonnegative,'Minimum scenario sampling interval. Zero follows plot width.'),
      autoRange:bool,unit:text,accent:text,condition:text,image:note(text,'Local PNG, WebP or JPEG as a base64 data URL.')}),
    ink:text,size:positive,precision:integer,background:displayPercent,visible:bool,when:note(text,'Show only while this Workbench condition or interval is true.')},['text']))
});
const graphicsEffect={id:note(id,'Workbench field or @altitude, @speed, @radial, @latitude, @longitude evaluated separately for each member.'),when:id,invert:bool,memberInput:note(id,'Replace this spacecraft or location in the driver and its condition with each styled member. Omit to retain all named inputs.'),effect:choice('color','size','label','visible','highlight','opacity','angle','pulse'),
  low:number,high:number,from:text,to:text,unit:text,time:choice('clock','epoch','start'),missing:choice('base','hide','muted'),
  min:number,max:number,ramp:choice('linear','smooth','steps','threshold'),bands:integer,digits:integer,period:positive};
graphicsEffect.inputMap=graphicInputMap;
graphicsEffect.whenMap=independentInputs;
const graphicsBinding=obj({...graphicsEffect,also:list(obj(graphicsEffect,['id','effect']))},['id','effect']);
const comparisonPose={oneOf:[pose,obj({view:choice('sky'),observer:note(id,'Station or moving platform, e.g. point:west'),minElevation:{type:'number',minimum:0,maximum:90}},['view','observer'])]};
const presetParts=list(choice('motion','orbit','paths','cartography','annotations','geometry','catalog','layers'),1);
const displayPreset=obj({
  preset:obj({format:choice('orbital-field-display/1'),name:label,sections:presetParts,
    display:obj({...windowDisplay.properties,catalog:open(),objects:open()}),
    layers:obj({},[],bool),labels:obj({},[],text)},['format','name','sections','display']),
  sections:presetParts,append:bool,remap:note(obj({},[],id),'Map preset IDs to compatible IDs in this scenario, or @selected for paths and attachments.')
},['preset']);
const viewer=obj({id,name:label,camera:pose,displayPreset:note(displayPreset,'Apply selected sections before explicit layer and display edits.'),display:nullable(windowDisplay),
  appendBlocks:note({...windowDisplay.properties.blocks,minItems:1},'Append readouts after display edits, preserving existing blocks.'),
  layers:obj({},[],bool),graphics:obj({},[],nullable(displayStyle)),
  tracks:note(obj({},[],nullable(obj({interval:text,color:text,scale:number,roll:number,pitch:number,yaw:number,motion:rideMotionSchema}))),
    'Track settings keyed by sat:ID. Supply motion for object rotation in ride view. Use null to remove a track.'),
  bindings:note(obj({},[],nullable(graphicsBinding)),'Effects by @satellites, @locations, group ID or individual ID. Use null to remove a stack.')},['id']);
const workspaceControl=note({oneOf:[
  obj({action:choice('show','hide'),ids,window:id},['action','ids']),
  obj({action:{const:'focus'},id,window:id,aspect:note(positive,'Map viewport width / height, default 1. Resolves a static pose at the current scenario time.')},['action','id']),
  obj({action:choice('pin','unpin'),ids:note(ids,'Condition or interval IDs for the timeline.')},['action','ids']),
  obj({action:{const:'seek'},time:utc},['action','time']),
  {...obj({action:{const:'playback'},rate:{type:'number',exclusiveMinimum:0},stepSeconds:{type:'number',minimum:.001},
    transport:choice('pause','forward','reverse')},['action']),minProperties:2},
  obj({action:{const:'overlay'},key:localId,reports:note({...tuple(id,id),uniqueItems:true},'Two saved report IDs with compatible X and Y display units.')},['action','key','reports']),
  obj({action:{const:'closeOverlay'},key:localId},['action','key'])
]},'Ordered viewer changes. Seek pauses playback. Focus releases tracking. Opening the saved copy in Studio applies the playback request.');
const sharedAppearance=obj({
  presets:list(obj({id:localId,name:label,style:{...displayStyle,minProperties:1}},['id','name','style'])),
  rules:list(obj({target:note(id,'Workbench group ID, @satellites or @locations.'),view:id,
    projection:choice('map','globe'),preset:localId,style:displayStyle},['target']))
},['presets','rules']);
const themeParts={...list(choice('defaults','rules','graphics','effects'),1),uniqueItems:true};
const markerTheme=obj({
  theme:obj({format:choice('orbital-field-markers/1'),name:label,sections:themeParts,
    defaults:obj({globe:displayStyle,map:displayStyle}),appearance:sharedAppearance,
    graphics:obj({},[],obj({...displayStyle.properties,map:displayStyle,globe:displayStyle})),
    labels:obj({},[],text),units:obj({},[],text),views:list(obj({id:localId,name:label,projection:choice('map','globe'),
      graphics:obj({},[],displayStyle),bindings:obj({},[],graphicsBinding)},['id','name','projection']))
  },['format','name','sections','views']),
  sections:themeParts,remap:obj({},[],id),windows:obj({},[],localId),append:bool
},['theme']);
const workspaceSpec=obj({time:utc,activeView:id,views:list(viewer),removeViews:list(id),controls:list(workspaceControl,1),
  markerTheme:note(markerTheme,'Apply a portable marker theme to existing windows before explicit workspace edits. Remap objects, groups and computations separately from window IDs. Append keeps existing rule and effect stacks.'),
  graphics:note(obj({},[],nullable(obj({
    ...Object.fromEntries(Object.entries(displayStyle.properties).map(([k,v])=>[k,nullable(v)])),
    globe:nullable(displayStyle),map:nullable(displayStyle)
  }))),'Per-object settings across windows. Patch color, size, label or visible individually. A map or globe entry replaces that projection only. Null clears the named property, projection or entire object entry.'),
  appearance:note(nullable(sharedAppearance),'Replace the shared graphics library. Rules can link a preset and override individual properties. Select a window or a projection, or omit both for all windows. Later rules win within each scope and target type. Clear with null.'),
  lanes:list(id),visible:bool,layout:open(),open:list(open()),height:note(nullable(positive),'Results pane height in pixels. Use null to restore automatic sizing.'),active:id,second:id,
  defaults:obj({globe:displayStyle,map:displayStyle}),units:open(),timeScale:choice('UTC','GPS','TAI','TT'),calculation:open(),
  cameras:obj({tracking:nullable(cameraTrack),keyframes:list(obj({time:utc,camera:pose,...cameraSweep,transition:choice('smooth','linear','hold','ease-in','ease-out')},['time','camera'])),animate:bool,
    books:list(obj({name:label,camera:pose,tracking:nullable(cameraTrack)},['name','camera'])),
    scenes:list(obj({rate:positive,paused:bool,time:note(utc,'UTC milliseconds for a paused comparison.'),offsetSeconds:note(number,'Signed seconds from the master clock. Clamped to scenario bounds.'),
      view:open({name:label,camera:comparisonPose,display:windowDisplay,sourceView:note(id,'Saved window whose marker rules this comparison inherits.'),
        layers:obj({},[],bool),graphics:obj({},[],displayStyle),bindings:note(obj({},[],graphicsBinding),'Complete effect stacks keyed by class, group or object ID.')},['name','camera'])},['rate','view']))}),
  task:obj({mode:choice('save','restore','remove'),name:label,selected:id},['mode','name'])});
command('configureWorkspace','Update the timeline, viewers, visible objects, layers, tracking, comparison cameras or task workspaces. Angles are radians. Set graphics entries to null to reset them.',
 {spec:workspaceSpec},['spec'],{spec:{views:[{id:'survey',name:'Ground track',camera:{view:'map',map:{x:.55,y:.44,zoom:2}},layers:{clouds:false}}],
    activeView:'survey',graphics:{[site]:{map:{color:'#88ddee',visible:true}}},controls:[{action:'focus',id:site},{action:'playback',rate:24,stepSeconds:10}],
    task:{mode:'save',name:'Inspect site',selected:site}}},[station],true);
command('configureStudy','Create, update or replace a specialist configuration. See studyConfig for typed model fields and defaults.',
  {domain:choice('pnt','engineering','spacecraft-systems','radiation'),source:id,mode:choice('create','update','replace'),spec:{...open(),minProperties:1}},
  ['domain','source','spec'],{domain:'radiation',source:'@radiation:3000000701',spec:{depth:2.54,step:60}},[seed],true);
const templateId=note({type:'string',pattern:'^[A-Za-z][A-Za-z0-9_-]*$'},'A template ID starting with a letter.');
const assignments=note({...obj({},[],number),minProperties:1},'Template property keys and numeric values in native units.');
function template(mode,properties={},required=Object.keys(properties)){
  return obj({action:{const:'template'},mode:{const:mode},templateId,...properties},['action','mode','templateId',...required]);
}
commands.push({action:'template',mutates:true,description:'Create or edit a shared numeric template, assign members and manage overrides.',
  setup:[station],example:{action:'template',mode:'create',templateId:'height',id:site,name:'Height',keys:['heightKm'],ids:[site]},
  inputSchema:{type:'object',properties:{action:{const:'template'}},oneOf:[
    template('create',{id,name:label,keys:ids,ids},['id','name','keys']),template('assign',{ids}),
    {...template('update',{name:label,values:assignments},[]),anyOf:[{required:['name']},{required:['values']}]},
    template('override',{ids,values:assignments}),template('reset',{ids,keys:ids},['ids']),
    template('detach',{ids}),template('remove')
  ]}});
for(const action of ['insert','replace']){
  const options=kinds.filter(k=>action==='insert'||k.replaceable);
  const inputSchema={type:'object',properties:{action:{const:action}},
    oneOf:options.map(k=>obj({action:{const:action},id:k.idSchema,kind:{const:k.kind},spec:k.inputSchema},
    ['action','id','kind','spec']))};
  const insertMode=action==='insert';
  commands.push({action,inputSchema,mutates:true,
    description:insertMode?'Create a typed object using a new ID. Insert dependencies first.':'Supply the complete definition of an existing object of the same kind.',
    setup:insertMode?[]:[station],example:insertMode?station:{...station,action,spec:{...station.spec,latitude:12}}});
}
command('set','Edit numeric native inputs together using keys and units from describe.',
  {id,values:{...obj({},[],number),minProperties:1}},['id','values'],{id:sat,values:{perigeeKm:525}},[seed],true);
command('rename','Change a display name without changing stable IDs or references. Use @scenario for the scenario title.',
  {id,name:label},['id','name'],{id:site,name:'Harbor station'},[station],true);
command('duplicate','Copy an authored object and its owned fields. Preview for the source-to-copy ID map. Consumers keep the original.',
  {id,newId:note(label,'Unused ID of the same kind. For a spacecraft use sat:3 followed by nine digits.'),name:label,
    attached:note(bool,'Copy attached equipment and receiver studies, or coverage outputs. Default true. Generated fields are always copied.')},
  ['id','newId'],{id:sat,newId:'sat:3000000817',name:'Second vehicle',attached:true},[seed],true);
command('constraints','Replace all endpoint constraints. Elevation mask and horizon require a fixed point.',
  {id,values:limits},['id','values'],{id:site,values:{mask:5,maxRangeKm:2400}},[station],true);
command('remove','Remove an object after updating consumers. Remove owned fields through the parent.',
  {id},['id'],{id:site},[station],true);
command('recipe','Package a selection and its dependencies into an assemble command. Review private data before sharing.',
  {id,clock:policy},['id'],{id:site,clock:'source'},[station]);
command('assemble','Import the exact recipe returned by recipe. Conflicting IDs fail.',
  {id,spec:recipe},['id','spec'],assemble,[],true);
command('tracking','Fit a civil tracking arc and score withheld observations. Keep observations after the cutoff.',
  tracking,['id','product','cutoff'],{id:sat,cutoff:epoch,product:[476561,530519].map((value,i)=>({
    utc:epoch+i*30000,station:site,kind:'range',unit:'m',value,sigma:10})),options:{model:'nominal'}},pair);
command('fitPriorForces','Estimate corrections from prior tracking for an Advanced orbit. Returns a proposal without editing.',
  fit,['id','arc'],{id:sat,kind:'density',arc:{name:'Synthetic orbit',type:'OEM',basis:'TEME',rows:prior}},
  [{...seed,spec:{...seed.spec,propagator:'advanced',forces:{drag:true,dragAreaM2:.2,massKg:20}}}]);
command('replayEdit','Replay recorded GUI changes atomically after checking each prior hash.',
  {changes},['changes'],{changes:[{scope:'targets',id:'demo-station',before:null,
    after:{id:'demo-station',label:'Demo station',latitude:12,longitude:23,heightKm:0}}]},[],true);

const requestSchema=obj({id,mode:choice('at','explain','intervals','routes','run'),time:nullable(utc),stepSeconds:nullable(step),
  includeRun:note({const:true},'Use only for named access interval requests.'),
  block:note(open({offset:{type:'integer',minimum:0},count},['offset','count']),'Requested report block, using zero-based offset.')},['id']);
const documentSchema={$schema:'https://json-schema.org/draft/2020-12/schema',
  ...obj({version:{const:1},commands:list({oneOf:commands.map(c=>c.inputSchema)}),request:nullable(requestSchema)},['version','commands'])};
import {surveyCommands} from './behavior-library.mjs';
const examples=[
  {title:'Query one look angle',commands:look,request:{mode:'at',id:'el',time:epoch}},
  {title:'Look angle report',commands:[...look,telemetry],request:{mode:'run',id:'angles',block:{offset:0,count:5}}},
  {title:'Explain power',commands:[watts],request:{mode:'explain',id:'power',time:epoch+30000}},
  {title:'Checked calculation and event',commands:[watts,
    insert('provider','usable',{kind:'formula',...meta,refs:{x:'power'},formula:'0.8*x'}),
    insert('provider','available',{kind:'event',...meta,value:'usable',relation:'gte',threshold:24})],
    request:{mode:'intervals',id:'available',stepSeconds:1}},
  {title:'Sensor pointing behavior · track a visible target and slew back to nadir',commands:[...pair,
    insert('device','camera',{name:'Survey camera',kind:'sensor',parent:sat,target:site,law:'nadir',pointingRules:[{when:'@visible',law:'target'}],
      halfCone:5,mask:5,rateDegS:3,acceleration:1,stepSeconds:.5,limitFrame:'body'}),
    insert('report','pointing',{name:'Sensor behavior',channels:['camera-visible','camera-rule','camera-mount-rate','camera-mount-acceleration','camera-command-error','camera'],stepSeconds:1})],
    request:{mode:'run',id:'pointing',block:{offset:270,count:10}}},
  {title:'Coordinated survey · Behavior Workbench spacecraft attitude and sensor pointing in sunlight, eclipse and scheduled calibration',
    commands:surveyCommands(epoch),request:{mode:'run',id:'flight-log',block:{offset:399,count:2}}}
].map(({title,...doc})=>({title,document:{version:1,...doc}}));

// Expose detached data so a consumer cannot change subsequent validation.
// Palette search needs only the examples. Keep full schemas in the console.
export function scriptExamples(){
  return [...commands,...kinds].map(({action,kind,description,example,setup,mutates})=>({
    label:kind?'insert · '+kind:action,description,
    changes:!!kind||!!mutates||!!setup?.length,
    program:()=>structuredClone({version:1,commands:[...setup??[],example]})
  }));
}
export function commandCatalog(){
  return structuredClone({version:1,commands,kinds,exampleScenario,examples,requestSchema,documentSchema});
}

// Enumerate the human and machine spellings through the same conversion
// service used by checked formulas. Compound expressions can also be parsed.
const families={'1':'dimensionless',m:'distance',kg:'mass',s:'time','°':'angle',K:'temperature',bit:'data',
  A:'electric current',T:'magnetic flux density',Hz:'frequency','m/s':'velocity','m/s²':'acceleration',sfu:'solar flux','°/s':'angular velocity',
  N:'force',Pa:'pressure',W:'power',J:'energy',Gy:'absorbed dose','Gy/s':'dose rate','m²':'area','bit/s':'data rate'};
export function unitCatalog(){
  return Object.entries(families).flatMap(([baseUnit,quantity])=>compatibleUnits(baseUnit).map(unit=>{
    const {d}=unitInfo(unit),scale=conversionFactor(unit,baseUnit);
    const dimensions=dimensionPowers(d);
    return {unit,quantity,baseUnit,dimensions,scale,example:{value:1,unit,convertedValue:scale,convertedUnit:baseUnit}};
  }));
}

// Supplied by the caller who has loaded the component package. No graph or
// propagation import is required by static authoring tools.
export function operationCatalog(operations,canBind){
  const rows=[];
  for(const [op,entry] of Object.entries(operations)){
    if(entry.internal)continue;
    const inputRefs=Object.fromEntries(entry.slots.map(s=>[s.key,note(id,s.label+' · '+s.types.join(' or '))]));
    const required=entry.slots.filter(s=>!s.optional).map(s=>s.key);
    const parameters={};
    for(const p of entry.params){
      if(canBind?.({op,type:entry.type},p))inputRefs['parameter-'+p.key]=note(id,'Scalar input for '+p.label);
      const schema=p.type==='select'?choice(...Object.keys(p.options)):p.type==='number'?
        {type:p.integer?'integer':'number',...(p.min!=null&&{minimum:p.min}),...(p.max!=null&&{maximum:p.max})}:text;
      parameters[p.key]={...schema,description:p.label,default:p.default};
    }
    const inputSchema=obj({op:{const:op},name:text,
      refs:obj(inputRefs,required,entry.dynamicInputs||entry.behaviorInputs||!canBind?id:false),params:obj(parameters)},required.length?['op','refs']:['op']);
    rows.push({op,...entry,inputSchema});
  }
  return structuredClone(rows);
}

// Structural preflight for the schema keywords used above. Keep JSON Schema
// standard and standalone for clients with their own 2020-12 validator.
const plain=v=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const matches=(t,v)=>t==='array'?Array.isArray(v):t==='integer'?Number.isSafeInteger(v):
  t==='object'?plain(v):t==='null'?v===null:t==='number'?Number.isFinite(v):typeof v===t;
const field=(path,key)=>path?path+'.'+key:key;
const issue=(code,path,message,hint)=>({code,path:path||'$',message,hint});
function shape(value,s,path,out){
  const fail=(message,hint,code='INVALID_VALUE')=>out.push(issue(code,path,message,hint??s.description??'Check the command schema and its example.'));
  if(s.type){
    const types=[s.type].flat();
    if(!types.some(t=>matches(t,value)))return fail('Expected '+types.join(' or ')+'.',s.description,'INVALID_TYPE');
  }
  if(Object.hasOwn(s,'const')&&value!==s.const)return fail('Expected '+JSON.stringify(s.const)+'.','Use '+JSON.stringify(s.const)+'.');
  if(s.enum&&!s.enum.includes(value))return fail('Unsupported value.','Choose '+s.enum.join(', ')+'.');
  if(s.pattern&&!(new RegExp(s.pattern)).test(value))return fail('Invalid string format.',s.description??'Use a non-empty string matching '+s.pattern+'.');
  for(const [key,ok,word] of [['minimum',(a,b)=>a>=b,'at least'],['maximum',(a,b)=>a<=b,'at most'],
    ['exclusiveMinimum',(a,b)=>a>b,'above'],['exclusiveMaximum',(a,b)=>a<b,'below']]){
    if(s[key]!=null&&!ok(value,s[key]))return fail('Expected a value '+word+' '+s[key]+'.');
  }
  if(Array.isArray(value)){
    if(value.length<s.minItems||value.length>s.maxItems)return fail('Unexpected item count.',
      s.minItems===s.maxItems?'Supply '+s.minItems+' entries.':'Supply at least '+s.minItems+' entries.');
    if(s.uniqueItems&&new Set(value).size!==value.length)fail('Duplicate selection.','Select each object ID only once.');
    if(s.prefixItems||s.items)for(let i=0;i<value.length;i++)shape(value[i],s.prefixItems?.[i]??s.items,path+'['+i+']',out);
  }else if(plain(value)){
    if(s.minProperties&&Object.keys(value).length<s.minProperties)fail('No properties supplied.','Use describe to find editable property keys.');
    for(const key of s.required??[])if(!Object.hasOwn(value,key)){
      out.push(issue('REQUIRED',field(path,key),'Missing required field '+key+'.',s.properties?.[key]?.description??'Supply '+key+'.'));
    }
    if(s.properties)for(const [key,v] of Object.entries(value)){
      const child=Object.hasOwn(s.properties,key)?s.properties[key]:s.additionalProperties;
      if(child===false)out.push(key==='id'&&path.endsWith('.spec')?
        issue('MISPLACED_ID',field(path,key),'Unexpected id in spec.','Place id beside spec.'):
        issue('UNKNOWN_FIELD',field(path,key),'Unknown field '+key+'.','Allowed fields are '+Object.keys(s.properties).filter(k=>s.properties[k]!==false).join(', ')+'.'));
      else if(child&&child!==true)shape(v,child,field(path,key),out);
    }
  }
  const choices=s.anyOf??s.oneOf;
  if(!choices)return;
  // Dispatch a discriminated union directly. This matters when editing long
  // command sequences and when a command includes many measurements.
  for(const key of ['kind','mode','action']){
    if(!choices.every(c=>c.properties?.[key]?.const!==undefined))continue;
    const branch=choices.find(c=>c.properties[key].const===value?.[key]);
    if(!branch)return out.push(issue('UNKNOWN_'+key.toUpperCase(),field(path,key),'Choose a supported '+key+'.',
      'Available values are '+choices.map(c=>c.properties[key].const).join(', ')+'.'));
    return shape(value,branch,path,out);
  }
  // Prefer diagnostics for the supplied type. For example a bad report
  // offset needs a correction at request.block.offset rather than "use null".
  const matching=choices.filter(c=>!c.type||[c.type].flat().some(t=>matches(t,value)));
  let best=null,success=0;
  for(const branch of matching.length?matching:choices){
    const errors=[];
    shape(value,branch,path,errors);
    if(!errors.length){success++;if(s.anyOf)return;}
    else if(!best||errors.length<best.length)best=errors;
  }
  if(!success)for(const error of best)out.push(error);
  if(success>1)fail('Conflicting alternatives.','Supply exactly one of the listed forms.');
}
function json(value,path,depth,out){
  if(depth>32){out.push(issue('DEPTH',path,'Excessive nesting.','Use at most 32 levels of JSON.'));return;}
  if(value===null||typeof value==='string'||typeof value==='boolean'||Number.isFinite(value))return;
  if(Array.isArray(value)){
    for(let i=0;i<value.length;i++)json(value[i],path+'['+i+']',depth+1,out);
  }else if(plain(value)){
    for(const [k,v] of Object.entries(value)){
      const key=field(path,k);
      if(['constructor','__proto__','prototype'].includes(k))out.push(issue('RESERVED_KEY',key,'Reserved property name.','Rename the field.'));
      else json(v,key,depth+1,out);
    }
  }else out.push(issue('NON_JSON',path,'Expected finite JSON data.','Use plain objects, arrays, numbers, strings, booleans and null.'));
}
export function validateCommands(document){
  const out=[];
  json(document,'',0,out);
  if(out.length)return out;
  shape(document,documentSchema,'',out);
  if(!Array.isArray(document?.commands))return out;
  for(const [i,c] of document.commands.entries()){
    const path='commands['+i+']';
    const provider=(c?.action==='insert'||c?.action==='replace')&&c.kind==='provider';
    if(provider||c?.action==='requireInput'){
      const operand=provider?c.spec:c,base=provider?path+'.spec':path;
      if(typeof operand?.frame==='string'&&operand.frame!=='Scalar'&&!coordinateContext(operand.frame)){
        out.push(issue('UNKNOWN_FRAME',base+'.frame','Unknown coordinate frame.','Use Scalar for a frame-independent input or select TEME, GCRF, EME2000, ITRF, RIC, LVLH, VNB or ENU.'));
      }
      if(typeof operand?.unit==='string'){
        try{unitInfo(operand.unit);}
        catch(e){out.push(issue('UNKNOWN_UNIT',base+'.unit',e.message,'Use a recognized unit such as m, km/s, W or 1 for a unitless value.'));}
      }
    }
    if(c?.action==='replayEdit'&&Array.isArray(c.changes)){
      const seen=new Set();
      for(const [j,item] of c.changes.entries()){
        if(!plain(item))continue;
        const key=JSON.stringify([item.scope,item.id]);
        if(seen.has(key))out.push(issue('DUPLICATE_CHANGE',path+'.changes['+j+']','Duplicate recorded edit.','Use one change per scope and ID.'));
        seen.add(key);
      }
    }
    if(provider&&plain(c.spec)){
      const {from,until,samples}=c.spec;
      if(from>until)out.push(issue('INVALID_SPAN',path+'.spec.until','Validity ends before it starts.','Use increasing UTC milliseconds.'));
      if(c.spec.kind==='series'&&Array.isArray(samples)&&samples.length){
        for(let j=1;j<samples.length;j++)if(samples[j]?.[0]<=samples[j-1]?.[0]){
          out.push(issue('INVALID_ORDER',path+'.spec.samples['+j+'][0]','Sample times must increase.','Sort samples by UTC and remove duplicate timestamps.'));
          break;
        }
        if(samples[0]?.[0]>until||samples.at(-1)?.[0]<from)
          out.push(issue('NO_OVERLAP',path+'.spec.samples','All samples are outside the validity range.','Align from and until with the sample times.'));
      }
    }
  }
  return out;
}
