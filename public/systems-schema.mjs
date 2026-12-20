// Pure input and output metadata, independent of the simulator.
const check=(ok,why)=>{if(!ok)throw Error(why);};
const n=(key,label,unit,value,min,max)=>({key,label:label+(unit?' · '+unit:''),type:'number',default:value,step:'any',unit,min,max});
const pick=(key,label,value,options)=>({key,label,type:'select',options,default:value});
const three=(key,label,unit,value,min,max)=>['X','Y','Z'].map((axis,i)=>n(key+axis,label+' '+axis,unit,value[i],min,max));
const frac=(k,s,v)=>n(k,s,'%',v,0,100);
const coef=(k,s,v)=>n(k,s,'1',v,0,1);
const thermal=(k,label,C,T)=>[n(k+'C',label+' heat capacity','J/K',C,10,1e10),n(k+'T',label+' initial','K',T,2,1500)];
export const systemsSections=[
  ['run','Setup','Study window','Use seconds from the scenario start. Zero duration uses the rest of the scenario. For sharp transients reduce the integration and output steps together.',[
    n('offsetS','Start offset','s',0,0,Number.MAX_SAFE_INTEGER/1000),n('spanS','Duration','s',0,0,Number.MAX_SAFE_INTEGER/1000),
    n('stepS','Maximum step','s',.5,.01,10),n('sampleS','Record every','s',10,.01,86400),
    n('orbitS','Orbit interpolation','s',10,.1,60)]],
  ['run','Setup','Space environment','The selected trajectory sets the Sun, penumbra and Earth direction. Density is an assumed local value at the specified altitude with exponential falloff.',[
    n('solarFlux','Solar at 1 au','W/m²',1361,0,5000),n('earthIR','Earth thermal flux','W/m²',237,0,2500),
    coef('albedo','Earth albedo',.3),n('spaceK','Background','K',3,0,500),
    n('density','Density at reference','kg/m³',5e-13,0,.01),n('refKm','Reference altitude','km',500,0,100000),
    n('scaleKm','Scale height','km',65,1,5000),n('dragCd','Drag coefficient','1',2.2,0,8),
    coef('reflect','Reflected beam fraction',.2)]],
  ['geometry','Geometry','Rectangular body','Body axes. The +Z surface is a radiator. The panel is separate and rotates about +Y from −Z toward −X. CP is the effective offset of the center of pressure from the center of mass.',[
    ...three('size','Dimension','m',[.6,.6,.8],.01,100),
    ...three('cp','CP offset','m',[.001,0,.003],-20,20),
    n('panelArea','Panel area','m²',.85,0,10000),
    pick('drive','Array tracking','hinge',{hinge:'Rate-limited Y hinge',fixed:'Fixed on body',ideal:'Ideal Sun tracking'}),
    n('hinge0','Initial hinge','°',0,-180,180),n('hingeLimit','Travel ±','°',170,0,180),n('hingeRate','Hinge rate','°/s',1,0,30),
    frac('shade','Lost direct panel light',0),frac('cellEff','Cell efficiency at 298 K',28),
    n('tempCoeff','Power droop','%/K',.35,0,1)]],
  ['attitude','Attitude','Pointing & inertia','Body +Z points down in LVLH. A held attitude freezes the initial local frame in inertial space. Tumble starts at the mission orientation with the offsets and rates below. Wheel commands stay off. Initial offsets are body X, then Y, then Z. Rates are absolute, in body coordinates. Enter the signed symmetric inertia matrix at the center of mass. Negate integrals of xy, xz and yz over mass to get off-diagonal entries.',[
    pick('law','Reference','lvlh',{lvlh:'LVLH · local nadir',sun:'Face −Z toward Sun',inertial:'Hold initial LVLH',mission:'Mission bus · realized',tumble:'Tumble · release from mission attitude',drift:'Uncontrolled · start at LVLH'}),
    ...three('inertia','Diagonal inertia','kg·m²',[8,9,6],.0001,1e8),
    ...['XY','XZ','YZ'].map(k=>n('inertia'+k,'Tensor entry J'+k,'kg·m²',0,-1e8,1e8)),
    ...three('error','Initial misalignment','°',[2,-5,1],-180,180),
    ...three('rate','Initial body rate','°/s',[0,0,0],-360,360),
    pick('gradient','Gravity gradient','on',{on:'Apply torque',off:'Disabled'}),
    ...three('bias','Body disturbance','µN·m',[0,0,0],-1e7,1e7)]],
  ['attitude','Attitude','Wheel cluster','One wheel per body axis. Each wheel has the same torque and momentum limits. Enable magnetic unloading below to reduce stored momentum. Propulsion, drag and radiation may change body rates.',[
    n('wheelTorque','Torque per axis','N·m',.03,0,10000),n('wheelLimit','Momentum per axis','N·m·s',.65,.000001,1e6),
    ...three('spin','Initial momentum','N·m·s',[0,0,0],-1e6,1e6),
    n('gain','Response frequency','rad/s',.1,.0001,10),n('damping','Damping ratio','1',.9,.05,4),
    n('slewRate','Command rate cap','°/s',1,.001,180),
    n('wheelIdleW','Standby total','W',2,0,1e6),n('wheelPower','Extra per axis at torque limit','W',3,0,1e6)]],
  ['attitude','Attitude','Magnetic control','Offline IGRF-14 internal field, 1900.0 to 2030.0. The rods can remove momentum perpendicular to the local field. Residual dipole is passive. Peak power applies to each coil at full command.',[
    pick('magMode','Geomagnetic field','off',{off:'Disabled',field:'IGRF-14 and residual dipole',unload:'IGRF-14 and wheel unloading'}),
    ...three('residual','Residual dipole','A·m²',[0,0,0],-1e5,1e5),
    n('rodLimit','Dipole per axis','A·m²',5,.000001,1e6),n('rodPower','Peak coil power','W',2,0,1e6),
    n('unloadTime','Unloading time constant','s',600,.01,1e9),frac('unloadOn','Trip at wheel capacity',70),frac('unloadOff','Stop at wheel capacity',30)]],
  ['power','Power','Loads & battery','The bus, heater and attitude control have priority, then payload and a commanded burn. Load cycles begin at the run start. Unserved power is recorded even after complete battery depletion.',[
    n('baseW','Bus demand','W',45,0,1e7),n('payloadW','Payload demand','W',35,0,1e7),
    n('periodS','Payload cycle','s',600,.01,Number.MAX_SAFE_INTEGER/1000),frac('duty','Active fraction',25),
    n('capacityWh','Nameplate capacity','Wh',300,.01,1e10),frac('initialPct','Initial charge',85),frac('health','Initial health',100),
    n('chargeW','Charge limit','W',140,0,1e8),n('dischargeW','Discharge limit','W',200,0,1e8),
    frac('chargeEff','Charge efficiency',94),frac('dischargeEff','Discharge efficiency',95),
    n('reserve','Reserve threshold','%',20,0,100)]],
  ['power','Power','Aging & battery heat','Equivalent full cycles use total cell energy throughput divided by twice the nameplate energy. Calendar and cycling capacity fade increase by the selected factor for each 10 K above 298 K.',[
    n('calendarFade','Calendar fade','%/year',2,0,100),n('cycleFade','Cycle fade','%/1,000 cycles',10,0,100),n('ageQ10','Aging multiplier','1',2,1,5),
    n('heaterW','Heater demand','W',12,0,1e6),n('heatOn','Switch on below','K',275,1,1200),n('heatOff','Switch off above','K',279,1,1200),
    n('minT','Battery low limit','K',268,1,1200),n('maxT','Battery high limit','K',323,1,1200)]],
  ['heat','Thermal','Four thermal nodes','Bus, battery, panel and radiator exchange heat by conduction through the bus. The panel radiates on two faces and the battery is internal.',[
    ...thermal('bus','Bus',36000,295),...thermal('battery','Battery',13000,291),...thermal('panel','Panel',5500,295),...thermal('radiator','Radiator',8900,288),
    n('batteryG','Battery to bus','W/K',3,0,1e6),n('panelG','Panel to bus','W/K',1,0,1e6),n('radiatorG','Radiator to bus','W/K',6,0,1e6)]],
  ['heat','Thermal','Optical & heat properties','Absorptance acts on direct and reflected sunlight. Emissivity sets both Earth IR absorption and longwave emission. Unconverted electrical energy is accounted for as heat or as exported power.',[
    coef('busA','Bus absorptance',.5),coef('busE','Bus emissivity',.55),coef('panelA','Panel absorptance',.9),coef('panelE','Panel emissivity',.78),
    coef('radiatorA','Radiator absorptance',.2),coef('radiatorE','Radiator emissivity',.86),
    frac('busHeat','Bus heat fraction',95),frac('payloadHeat','Payload heat fraction',85)]],
  ['prop','Propulsion','Propulsion accounting','Command mode estimates an independent burn and its torque without altering the saved trajectory. Mission mode reads mass and Δv from its sequence, including impulses. A finite burn’s body force axis overrides the thrust vector below when supplied. The mount offset below always applies.',[
    pick('propulsion','Propulsion source','off',{off:'No system burn',command:'Commanded burn · what if',mission:'Replay mission sequence'}),
    n('dryKg','Dry mass','kg',90,.01,1e8),n('fuelKg','Propellant','kg',10,0,1e8),
    n('thrustN','Commanded thrust','N',.25,0,1e6),n('ispS','Specific impulse','s',240,.1,1e6),
    n('startBurnS','Ignition after start','s',300,0,Number.MAX_SAFE_INTEGER/1000),n('burnS','Duration','s',20,0,Number.MAX_SAFE_INTEGER/1000),
    n('burnW','Full thrust load','W',35,0,1e7),frac('burnHeat','Heat deposited in bus',30),
    ...three('thrustAxis','Thrust vector','1',[1,0,0],-1,1),
    ...three('mount','Nozzle offset','m',[-.3,0,0],-100,100)]],
];
export const systemsFields=systemsSections.flatMap(row=>row[4]);
export const systemsOutputs={
  sun:['Sunlight','%'],solarFlux:['Direct solar irradiance','W/m²'],albedoFlux:['Reflected flux at source','W/m²'],density:['Atmospheric density','kg/m³'],
  earthAngle:['Apparent Earth radius','°'],altitude:['Height above sphere','km'],incidence:['Panel incidence','°'],hinge:['Hinge angle','°'],
  panelProjected:['Effective illuminated area','m²'],dragArea:['Projected frontal area','m²'],radiationArea:['Solar pressure area','m²'],
  dragN:['Aerodynamic drag','N'],pressureN:['Solar pressure force','N'],
  fieldNT:['Magnetic field magnitude','nT'],rodW:['Magnetic coil power','W'],magTorque:['Total magnetic torque','N·m'],unloading:['Unloading enabled','1'],
  charge:['State of charge','%'],health:['State of health','%'],energyWh:['Stored energy','Wh'],usableWh:['Effective capacity','Wh'],cycles:['Equivalent full cycles','1'],
  generation:['Available solar power','W'],availableLoad:['Actual load served','W'],demand:['Total demand','W'],lostW:['Unserved power','W'],
  curtailed:['Curtailed solar power','W'],cellW:['Cell energy rate','W'],terminalW:['Battery input (+) / output (−)','W'],
  chargeLoss:['Battery loss','W'],heater:['Battery heater','W'],wheelW:['Wheel power','W'],payload:['Payload power','W'],thrustW:['Thruster power','W'],
  solarIn:['Absorbed sunlight','W'],reflectedIn:['Absorbed albedo','W'],infraredIn:['Absorbed Earth IR','W'],internal:['Internal heating','W'],
  radiated:['Net emitted radiation','W'],storedHeat:['Thermal storage rate','W'],balanceW:['Combined energy residual','W'],
  busT:['Bus temperature','K'],batteryT:['Battery temperature','K'],panelT:['Panel temperature','K'],radiatorT:['Radiator temperature','K'],
  batteryQ:['Bus to battery','W'],panelQ:['Bus to panel','W'],radiatorQ:['Bus to radiator','W'],
  error:['Pointing error','°'],rate:['Body rate','°/s'],momentum:['Highest wheel utilization','%'],torque:['Control torque magnitude','N·m'],
  wheelLimited:['Wheels constrained','1'],attitudeAngle:['+Z from nadir','°'],sunAngle:['−Z from Sun','°'],
  ...Object.fromEntries(['X','Y','Z'].flatMap(k=>[
    ['rate'+k,['Body rate '+k,'°/s']],['h'+k,['Wheel momentum '+k,'N·m·s']],['torque'+k,['Control torque '+k,'N·m']],
    ['field'+k,['Body magnetic field '+k,'nT']],['rod'+k,['Commanded coil dipole '+k,'A·m²']],['magTorque'+k,['Magnetic torque '+k,'N·m']],
    ['external'+k,['External torque '+k,'N·m']],['q'+k,['Quaternion '+k,'1']],['z'+k,['Body +Z in GCRF · '+k,'1']],
    ['panel'+k,['Panel normal in GCRF · '+k,'1']]])),qW:['Quaternion scalar','1'],
  fuelKg:['Propellant remaining','kg'],massKg:['Spacecraft mass','kg'],thrustN:['Actual thrust','N'],deltaV:['Cumulative Δv','m/s'],impulse:['Integrated finite impulse','N·s'],
  generatedWh:['Solar energy available','Wh'],demandWh:['Energy demand','Wh'],unservedWh:['Unserved energy','Wh'],curtailedWh:['Energy curtailed','Wh'],thermalWh:['Net heat stored','Wh']
};
export const systemsChoices=Object.fromEntries(Object.entries(systemsOutputs).map(([k,[label,u]])=>[k,label+' · '+u]));
export const controllerChannels=['charge','batteryT','busT','panelT','radiatorT','momentum','unservedWh','payload','rodW','unloading'];
export const controllerSampleBytes=8*(6+controllerChannels.length);
export const systemsVersion='Spacecraft systems 3';
export function systemsCost(c,coupled=false){
  const span=c.end-c.start,sample=Math.round(c.sampleS*1000);
  const rows=1+Math.ceil(span/sample);
  const release=c.law==='tumble'&&coupled;
  const speed=Math.hypot(c.rateX||0,c.rateY||0,c.rateZ||0)*Math.PI/180;
  const step=Math.min(Math.round(c.stepS*1000),Math.round(c.orbitS*1000),sample,
    release&&speed?Math.max(1,Math.floor(50/speed)):Infinity);
  // Changes in body rate, orbit events and load transitions can add steps.
  const steps=Math.floor(span/sample)*Math.ceil(sample/step)+Math.ceil((span%sample)/step);
  const historyMiB=coupled?Math.ceil((steps+1)/1024)*1024*controllerSampleBytes/1048576:0;
  const outputMiB=rows*(8*(1+Object.keys(systemsOutputs).length)+80)/1048576;
  const workerMiB=Math.ceil(96+historyMiB+(coupled?rows*2400/1048576:0));
  return {rows,steps,outputMiB,historyMiB,workerMiB};
}
const prefDefaults={primary:'charge',secondary:'batteryT',group:'power',scale:'fit',showDots:'off'};
export function normalizeSystemsWorkspace(project,raw){
  check(raw&&typeof raw==='object'&&!Array.isArray(raw),'Invalid spacecraft systems library.');
  const out={};
  for(const record of project.records){
    if(!Object.hasOwn(raw,record[0]))continue;
    const v=raw[record[0]];
    const pref={...prefDefaults};
    for(const k of Object.keys(pref)){
      const options=k==='group'?['all','power','thermal','attitude','orbit','prop']:k==='scale'?['fit','zero']:k==='showDots'?['off','on']:Object.keys(systemsOutputs);
      if(options.includes(v?.[k])||(k==='secondary'&&v?.[k]==='none'))pref[k]=v[k];
    }
    out[record[0]]=pref;
  }
  return out;
}

// Shared geometry for ideal pointing objectives and the systems integrator.
// The design hinge angle is a reference posture. Only the integrator evolves it.
export function arrayNormal(angleRad){
  return [-Math.sin(angleRad),0,-Math.cos(angleRad)];
}
export function faceAreas({sizeX:x,sizeY:y,sizeZ:z}){return [y*z,x*z,x*y];}
export function boxProjection(area,v){
  return area[0]*Math.abs(v[0])+area[1]*Math.abs(v[1])+area[2]*Math.abs(v[2]);
}
export const engineeringDefaults={minPanelPct:25,radiatorKeepOut:90,dragClock:'nadir'};
export const dragClocks={nadir:'Nadir reference',power:'Favor panel illumination'};
const dimensions=['sizeX','sizeY','sizeZ','panelArea','drive','hinge0','shade'];
export const designDefaults=Object.fromEntries(systemsFields.filter(f=>dimensions.includes(f.key)).map(f=>[f.key,f.default]));
export function guidanceGeometry(spec={}){
  const p=spec.attitudeProgram,settings=p?.engineering,inputs=spec.attitudeInputs;
  const selected=settings?.modelId??p?.dynamics?.modelId;
  const model=inputs?.geometry??inputs?.controller;
  if(selected&&selected!==model?.id)throw Error('Resolve the selected spacecraft systems geometry in the scenario before evaluating engineering pointing.');
  const params=selected?model.params:designDefaults;
  const {hinge0,drive,panelArea,shade}=params;
  return {...engineeringDefaults,...settings,areas:faceAreas(params),panel:arrayNormal(hinge0*Math.PI/180),drive,panelArea,shade};
}
// Fraction of a one-sided Lambertian hemisphere occupied by Earth's angular disk.
export function earthView(c,s){
  if(c>=s)return c*s*s;
  if(c<=-s)return 0;
  const l=Math.sqrt(1-c*c),u=Math.sqrt(1-s*s);
  const t=Math.acos(Math.max(-1,Math.min(1,c*u/(l*s))));
  return Math.max(0,Math.min(1,(Math.acos(Math.max(-1,Math.min(1,u/l)))+c*s*s*(Math.PI-t)-u*l*s*Math.sin(t))/Math.PI));
}
