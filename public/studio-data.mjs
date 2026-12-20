// Canonical physical fields used by the property browser, providers and studies.
// Display styles and the viewer camera never appear in this list.
import {FORCE_DEFAULTS, FORCE_LIMITS, ECOM_TERMS} from './forces.mjs';
import {yawFields} from './gnss-yaw.mjs';
import {systemsFields} from './systems-schema.mjs';
import {altimeterFields} from './civil-altimeter.mjs';

// Keep the editor and studies on the solver's limits. A disabled input is
// still a saved setting and can be reported, but is never offered as an axis.
const forceFields={
  massKg:['Mass','kg'],dragAreaM2:['Drag area','m²','drag'],cd:['Drag coefficient Cd','1','drag'],
  densityScale:['Atmospheric density scale','1','drag'],srpAreaM2:['Sunlit area · solar pressure','m²','srp'],
  cr:['Reflectivity Cr','1','srp'],antennaPowerW:['Nadir beam power','W'],
  f107:['Prior F10.7','sfu','weather'],f107a:['81-day F10.7','sfu','weather'],ap:['Daily Ap','1','weather'],
  dut1Seconds:['UT1 − UTC','s','eop'],xpArcsec:['Pole x','arcsec','eop'],ypArcsec:['Pole y','arcsec','eop'],
  rtol:['Relative tolerance','1'],maxStepSeconds:['Maximum step','s'],
  sigmaPositionM:['Position σ','m','spread'],sigmaVelocityMps:['Velocity σ','m/s','spread'],
};
const disabledForce=(f,kind)=>{
  if(kind==='spread')return 'Uncertainty preview only. This does not change the nominal trajectory.';
  if((kind==='drag'||kind==='weather')&&!f.drag)return 'Atmospheric drag is off.';
  if(kind==='srp'&&!f.srp)return 'Solar pressure is off.';
  if(kind==='weather'&&f.weather?.length)return 'Pinned space weather replaces this constant.';
  if(kind==='eop'&&f.eop?.length)return 'Pinned Earth orientation replaces this constant.';
};
const orbit={
  perigeeKm:['Perigee altitude','km',.001],apogeeKm:['Apogee altitude','km',.001],
  semiMajorAxisKm:['Semi-major axis','km',6378.137],eccentricity:['Eccentricity','1',0,.999999999],
  inclination:['Inclination','°',0,180],raan:['RAAN','°',0,360],
  argument:['Argument of perigee','°',0,360],anomaly:['Anomaly','°',0,360]
};
const station={latitude:['Latitude','°',-90,90],longitude:['Longitude','°',-180,180],heightKm:['Height','km',-.5,100000]};
const busFields={
  busRateDegS:['Maximum bus rate','°/s',0],busAcceleration:['Maximum bus acceleration','°/s²',0],
  busStepSeconds:['Bus integration step','s',.001]
};
const motionFields={rate:['Maximum rate','°/s',.000001],acceleration:['Acceleration bound','°/s²',0],
  minRamp:['Minimum tracking ramp','s',.001],handoffStep:['Tracking derivative spacing','s',.001],
  jerk:['Jerk bound','°/s³',0],seconds:['Fixed duration','s',.001],settle:['Settling time','s',0],reserve:['Clearance reserve','°',0]};
const guardFields={...yawFields,threshold:['Threshold'],deadband:['Release band',null,0],priority:['Priority','1'],
  delay:['Trip delay','s',0],recovery:['Recovery delay','s',0],roll:['Safe roll','°'],profileOffset:['Profile offset','°']};
const guardUnits={charge:'%',momentum:'%',batteryT:'K',busT:'K',radiatorT:'K',panelT:'K',rate:'°/s',unservedWh:'Wh'};
const ruleFields={...yawFields,
  threshold:['Activation threshold',''],deadband:['Release band','',0],
  priority:['Priority','1'],roll:['Roll or phase','°'],ra:['Right ascension','°'],dec:['Declination','°',-90,90],
  yawDeg:['Fixed yaw','°'],pitchDeg:['Fixed pitch','°'],bankDeg:['Fixed bank','°'],
  profileOffset:['Profile offset','°'],precessionPhase:['Precession phase','°'],spin:['Spin rate','°/s'],precession:['Precession rate','°/s'],cone:['Cone half-angle','°'],
  mask:['Target elevation mask','°',-90,90],start:['Start offset','s'],stop:['End offset','s'],
  dwell:['Minimum dwell','s',0],maxDwell:['Maximum dwell','s',0],cooldown:['Reacquisition delay','s',0],
  prepare:['Preparation','s',0],delay:['Acquisition delay','s',0],weight:['Contact value','1',0],
  lead:['Eclipse preparation','s',0],recovery:['Eclipse recovery','s',0],hysteresis:['Release hysteresis','°',0],
  sunElevation:['Ground Sun threshold','°',-90,90],betaMin:['Minimum solar beta','°',-90,90],
  betaMax:['Maximum solar beta','°',-90,90],openOffset:['Event start offset','s'],closeOffset:['Event end offset','s']
};
export function nativeParameters(node){
  const custom=node.record?.[16],definition=custom?.definition,source=definition??node.point;
  if(!source)return [];
  const result=[];
  const frame=definition?(source.frame??'TEME')+' at epoch':'WGS84 geodetic';
  function add(key,label,unit,value,min,max,extra={}){
    const inactive=extra.inactive??(custom?.samples?'Recorded states protect this design from edits.':undefined);
    result.push({key,title:label,label:node.name+' · '+label+(unit?' · '+unit:''),unit,type:'number',value,node:node.id,
      ...(min!=null?{min}:{}),...(max!=null?{max}:{}),frame, ...extra,inactive,readOnly:!!inactive});
  }
  for(const [key,[name,unit,min,max]] of Object.entries(definition?orbit:station)){
    if(!Number.isFinite(source[key]))continue;
    if(key==='apogeeKm'&&source.sourceType==='circular')continue;
    const label=key==='perigeeKm'&&source.sourceType==='circular'?'Altitude':key==='anomaly'?(source.anomalyType==='true'?'True':'Mean')+' anomaly':name;
    add(key,source.geometry?'Reference '+label:label,unit,source[key],min,max,source.geometry?{inactive:'Edit vertices in Properties. Use the time-dependent location calculation for a moving route.'}:{});
  }
  for(const key of ['positionKm','velocityKmS'])source[key]?.forEach((v,i)=>{
    add(key+i,(source.frame??'TEME')+' · '+(key==='positionKm'?'Position':'Velocity')+' '+'XYZ'[i],key==='positionKm'?'km':'km/s',v);
  });
  const sequence=custom?.sequence;
  const scalar='Scalar · frame independent';
  if(custom?.propagator==='advanced'){
    const f={...FORCE_DEFAULTS,...custom.forces};
    for(const [key,[label,unit,kind]] of Object.entries(forceFields)){
      // A sequence and the integrator must share exactly one initial mass.
      if(sequence&&key==='massKg')continue;
      const constraint=key.endsWith('AreaM2')?'When enabled, area must be positive and at most 1 m² per kg of spacecraft mass.':undefined;
      add('force_'+key,label,unit,f[key],...FORCE_LIMITS[key],{force:true,constraint,inactive:disabledForce(f,kind),
        frame:kind==='eop'?'Earth orientation · UTC':kind==='spread'?'Cartesian axes at epoch':scalar});
    }
    ECOM_TERMS.forEach((term,i)=>add('force_ecom_'+term,'ECOM '+term,'nm/s²',f.ecom?.[i]??0,-500,500,
      {frame:'Sun / panel axes at 1 au',force:true,inactive:disabledForce(f,'srp')}));
  }
  if(custom?.attitudeProgram||custom?.busRateDegS||custom?.busAcceleration){
    for(const [key,[name,unit,min]] of Object.entries(busFields))
      add(key,name,unit,custom[key]??(key==='busStepSeconds'?1:0),min,undefined,{frame:scalar});
    const eng=custom.attitudeProgram?.engineering;
    if(eng){
      add('eng_minPanelPct','Thermal safe · minimum panel incidence','%',eng.minPanelPct??25,0,100,{frame:scalar});
      add('eng_radiatorKeepOut','Thermal safe · radiator Sun exclusion','°',eng.radiatorKeepOut??90,90,180,{frame:scalar});
    }
    const slew=custom.attitudeProgram?.schedule?.slew;
    if(slew){
      for(const [key,[name,unit,min]] of Object.entries(motionFields))if(Number.isFinite(slew[key]))
        add('slew_'+key,'Slew · '+name,unit,slew[key],min,undefined,{frame:scalar});
      for(const [i,z] of (slew.zones??[]).entries())
        add('zone'+(z.uid??i+1)+'_angle',(z.name||z.source)+' · Cone half-angle','°',z.angle,0,180,{frame:scalar});
    }
    for(const [i,r] of (custom.attitudeProgram?.dynamics?.guards??[]).entries()){
      const prefix='protection'+(r.uid??i+1)+'_',label=(r.name||r.source)+' · ';
      for(const [key,[name,unit,min]] of Object.entries(guardFields))
        if(Number.isFinite(r[key]))add(prefix+key,label+name,unit??guardUnits[r.source]??'',r[key],min,undefined,{frame:scalar});
    }
    for(const [i,r] of (custom.attitudeProgram?.rules??[]).entries()){
      const prefix='pointing'+(r.uid??i+1)+'_',label=(r.name||r.target||r.kind)+' · ';
      for(const [key,[name,unit,min,max]] of Object.entries(ruleFields))
        if(Number.isFinite(r[key]))add(prefix+key,label+name,['threshold','deadband'].includes(key)?custom.attitudeInputs?.units?.[r.scalarId]??'':unit,r[key],min,max,{frame:scalar});
    }
  }
  if(sequence){
    add('seq_massKg','Initial mass','kg',sequence.massKg,.1,1e7,{frame:scalar,force:custom.propagator==='advanced',
      constraint:'Must exceed propellant mass. Shared by mission and force model.'});
    add('seq_propellantKg','Initial propellant','kg',sequence.propellantKg,0,1e7,{frame:scalar});
    add('seq_ispSeconds','Specific impulse','s',sequence.ispSeconds,1,100000,{frame:scalar});
    sequence.segments.forEach((s,i)=>{
      const prefix='seq'+s.uid+'_',label=(i+1)+' · '+s.name+' · ';
      if(s.seconds!=null)add(prefix+'seconds',label+'Duration','s',s.seconds,.001,s.type==='finite'?86400:Number.MAX_SAFE_INTEGER/1000,{frame:scalar});
      if(s.thrustN!=null)add(prefix+'thrustN',label+'Thrust','N',s.thrustN,1e-8,1e7,{frame:scalar});
      if(s.altitudeKm!=null)add(prefix+'altitudeKm',label+'Opposite apsis','km',s.altitudeKm,150,150000-6378.137,{frame:scalar});
      if(s.thrustLeadSeconds!=null)add(prefix+'thrustLeadSeconds',label+'Ignition lead','s',s.thrustLeadSeconds,0);
      if(s.thrustRoll!=null)add(prefix+'thrustRoll',label+'Engine roll','°',s.thrustRoll,undefined,undefined,{frame:'Body'});
      for(const k of ['thrustAxis','thrustSecondary'])s[k]?.forEach((x,j)=>{
        add(prefix+k+j,label+(k==='thrustAxis'?'Engine force ':'Engine clocking ')+'XYZ'[j],'1',x,-1e6,1e6,{frame:'Body'});
      });
      for(const k of ['ricMps','direction'])s[k]?.forEach((x,j)=>{
        const limit=k==='direction'?1e6:20000;
        add(prefix+k+j,label+['Radial','In-track','Cross-track'][j],k==='direction'?'1':'m/s',x,-limit,limit,{frame:'RIC'});
      });
    });
  }
  return result;
}
export function assignNative(definition,key,value,custom){
  if(Object.hasOwn(busFields,key)&&custom){custom[key]=value;return;}
  if(['eng_minPanelPct','eng_radiatorKeepOut'].includes(key)&&custom?.attitudeProgram?.engineering){
    custom.attitudeProgram.engineering[key.slice(4)]=value;
    return;
  }
  const slew=custom?.attitudeProgram?.schedule?.slew;
  if(key.startsWith('slew_')){
    const field=key.slice(5);
    if(!Object.hasOwn(motionFields,field)||!Number.isFinite(slew?.[field]))throw Error('Unknown slew property '+key+'.');
    slew[field]=value;return;
  }
  const zone=/^zone(\d+)_angle$/.exec(key);
  if(zone){
    const z=slew?.zones?.find((z,i)=>(z.uid??i+1)===Number(zone[1]));
    if(!z)throw Error('Unknown pointing constraint '+key+'.');
    z.angle=value;return;
  }
  const guard=/^protection(\d+)_(\w+)$/.exec(key);
  if(guard){
    const r=custom?.attitudeProgram?.dynamics?.guards?.find((r,i)=>(r.uid??i+1)===Number(guard[1]));
    if(!r||!Object.hasOwn(guardFields,guard[2])||!Number.isFinite(r[guard[2]]))throw Error('Unknown protection rule property '+key+'.');
    r[guard[2]]=value;return;
  }
  const rule=/^pointing(\d+)_(\w+)$/.exec(key);
  if(rule){
    const r=custom?.attitudeProgram?.rules?.find((r,i)=>(r.uid??i+1)===Number(rule[1]));
    if(!r||!Object.hasOwn(ruleFields,rule[2])||!Number.isFinite(r[rule[2]]))throw Error('Unknown pointing rule property '+key+'.');
    r[rule[2]]=value;return;
  }
  if(key.startsWith('force_')){
    const field=key.slice(6),index=field.startsWith('ecom_')?ECOM_TERMS.indexOf(field.slice(5)):-1;
    if(custom?.propagator!=='advanced'||!(index>=0||Object.hasOwn(forceFields,field))||(field==='massKg'&&custom.sequence))
      throw new Error('Unknown force property '+key+'.');
    const [min,max]=index>=0?[-500,500]:FORCE_LIMITS[field];
    if(!Number.isFinite(value)||value<min||value>max)throw new Error(field+' must be between '+min+' and '+max+'.');
    const f=custom.forces??={...FORCE_DEFAULTS};
    if(index>=0)(f.ecom??=ECOM_TERMS.map(()=>0))[index]=value;
    else f[field]=value;
    return;
  }
  const seq=/^seq(\d*)_(\w+)$/.exec(key);
  if(seq&&custom?.sequence){
    const row=seq[1]?custom.sequence.segments.find(s=>s.uid===Number(seq[1])):custom.sequence;
    const field=seq[2],component=/^(ricMps|direction|thrustAxis|thrustSecondary)([012])$/.exec(field);
    if(component&&row?.[component[1]])row[component[1]][Number(component[2])]=value;
    else if(['massKg','propellantKg','ispSeconds','seconds','thrustN','thrustRoll','thrustLeadSeconds','altitudeKm'].includes(field)&&row&&Object.hasOwn(row,field)){
      row[field]=value;
      if(field==='massKg'&&custom.forces)custom.forces.massKg=value;
    } else throw new Error('Unknown mission property '+key+'.');
    return;
  }
  const match=/^(positionKm|velocityKmS)([012])$/.exec(key);
  if(match)definition[match[1]][Number(match[2])]=value;
  else if(Object.hasOwn(definition,key))definition[key]=value;
  else throw new Error('Unknown property '+key+'.');
}
export {parseMeasurements,measurementAt} from './measurement-data.mjs';
const unitByKey={
  jerk:'°/s³',driveTolerance:'°',driveLead:'s',driveSettle:'s',driveRule:'1',task:'1',
  ...Object.fromEntries(['az','tilt','roll'].flatMap(k=>Object.entries({MinDeg:'°',MaxDeg:'°',Rate:'°/s',Accel:'°/s²',Jerk:'°/s³'}).map(([suffix,u])=>[k+suffix,u]))),
  offsetS:'s',biasNs:'ns',offsetPpb:'ppb',agingPpbDay:'ppb/d',phaseSigmaNs:'ns',frequencySigmaPpb:'ppb',
  whitePpb:'ppb',walkPpb:'ppb',tauS:'s',gateS:'s',k:'1',
  axisKm:'km',eccentricity:'1',inclinationDeg:'°',nodeDeg:'°',periDeg:'°',meanDeg:'°',epochOffsetS:'s',
  latitudeDeg:'°',longitudeDeg:'°',heightKm:'km',
  bufferKm:'km',gapSeconds:'s',toleranceDeg:'°',sunKeepoutDeg:'°',earthKeepoutDeg:'°',
  x:'1',y:'1',z:'1',factor:'1',uid:'1',rule:'1',rolloff:'1',
  efficiency:'fraction',turns:'1',columns:'1',rows:'1',exponent:'1',
  circumference:'λ',pitch:'λ',spacingX:'λ',spacingY:'λ',
  stepSeconds:'s',deltaSeconds:'s',startSeconds:'s',endSeconds:'s',minSeconds:'s',maxSeconds:'s',durationSeconds:'s',
  txGainDb:'dB',txSatDbw:'dBW',
  rxMHz:'MHz',minElevation:'°',rainHeightKm:'km',txTilt:'°',rxTilt:'°',txOffset:'°',rxOffset:'°',txRoll:'°',rxRoll:'°',
  diameterM:'m',widthM:'m',heightM:'m',mountAzDeg:'°',mountOffDeg:'°',steerAzDeg:'°',steerOffDeg:'°',elementDbi:'dBi',rearDb:'dB',
  txLossDb:'dB',rxLossDb:'dB',gainDb:'dB',noiseFigureDb:'dB',feederK:'K',sensitivityDbw:'dBW',overloadDbw:'dBW',minSnrDb:'dB',signalWidthMHz:'MHz',xpdDb:'dB',
  rainRate:'mm/h',zenithDb:'dB',lossesDb:'dB',implementationDb:'dB',interferenceDbw:'dBW',symbolsMbaud:'Mbaud',bandwidthMHz:'MHz',
  halfHeight:'°',tiltDeg:'°',clockDeg:'°',gimbalDeg:'°',beamwidthDeg:'°',maxLossDb:'dB',peakDbi:'dBi',
  mask:'°',maxRangeKm:'km',frequencyMHz:'MHz',rateDegS:'°/s',capacityWh:'Wh',loadW:'W',areaM2:'m²',
  fluxWm2:'W/m²',initialPct:'%',efficiencyPct:'%',dischargePct:'%',chargePct:'%',angle:'°',rollDeg:'°',
  halfCone:'°',txPowerW:'W',txGainDbi:'dBi',rxGainDbi:'dBi',noiseK:'K',bitRateMbps:'Mbit/s',
  requiredDb:'dB',lossDb:'dB',settleSeconds:'s',acceleration:'°/s²',elevation:'°',seconds:'s'
};
export const paramRef=k=>'parameter-'+k;
export function paramUnit(node,key,readUnit){
  if(node.op==='waterAltimeter')return altimeterFields.find(f=>f[0]===key)?.[2]??'';
  if(node.op==='vehicleBus')return systemsFields.find(f=>f.key===key)?.unit??'';
  if(key==='value'&&node.op==='constant')return node.params?.unit??'';
  // Initial accumulator and integral output must use the same time basis.
  if(key==='initial'&&node.op==='integral')return (readUnit?.(node.refs?.value)||'1')+'·s';
  if(['low','high','threshold','fallback'].includes(key))return readUnit?.(node.refs?.value)??'';
  return unitByKey[key]??'';
}
export function canBind(node,field){
  return field.type==='number'&&!['stepSeconds','deltaSeconds','initial','initialPct'].includes(field.key)&&
    !['constant','measurements','property','rfAntenna','mountMotion','vehicleBus'].includes(node.op)&&node.type!=='interval';
}
