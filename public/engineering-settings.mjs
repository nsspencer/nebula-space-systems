// Physical quantities shared by the live chart and the frozen Workbench channels.
export function telemetryUnit(channel){
  const explicit={impulseNs:'N·s',momentumNms:'N·m·s',wheelTorqueNm:'N·m',time:'ms',busV:'V',batteryA:'A',tankBar:'bar',
    rfTimingCovNsPpb:'ns·ppb',responseGainDbi:'dBi',snrDb:'dB',cn0DbHz:'dB-Hz',timingCovNsPpb:'ns·ppb',jitterArcsec:'arcsec',navX:'m',navY:'m',navZ:'m',
    smoothX:'m',smoothY:'m',smoothZ:'m',costUsd:'USD'};
  if(Object.hasOwn(explicit,channel))return explicit[channel];
  if(/^(nav|smooth)V[xyz]$/.test(channel))return 'm/s';
  const table={nodeK:'K',deviceW:'W',railMarginW:'W',inertiaKgM2:'kg·m²',centerM:'m'};
  const key=channel.split('_')[0];
  if(Object.hasOwn(table,key))return table[key];
  return Object.entries({Percent:'%',Nms:'N·m·s',Nm:'N·m',Pct:'%',Ns:'ns',Ppb:'ppb',DegS:'°/s',Kg:'kg',Wh:'Wh',Deg:'°',Mps2:'m/s²',Mps:'m/s',
    Km:'km',Kms:'km/s',MB:'MB',MBps:'MB/s',W:'W',K:'K',N:'N',Hz:'Hz',M2:'m²',M:'m',S:'s'}).find(([suffix])=>channel.endsWith(suffix))?.[1]??'1';
}
// Lightweight on project load. Per-domain physical validation runs in the worker.
export function engineeringWorkspace(value){
  const visit=(x,depth=0)=>{
    if(depth>35)throw Error('Mission configuration is nested too deeply.');
    if(x===null||typeof x==='boolean'||typeof x==='string'||Number.isFinite(x))return;
    if(typeof x!=='object'||(!Array.isArray(x)&&Object.getPrototypeOf(x)!==Object.prototype))throw Error('Invalid mission property.');
    for(const [k,v] of Object.entries(x)){
      if(['constructor','prototype','__proto__'].includes(k))throw Error('Invalid mission property name.');
      visit(v,depth+1);
    }
  };
  visit(value);
  if(value?.version!==1||!value.vehicle||!value.operations||!value.program||!value.signals||!value.study||typeof value.spacecraft!=='string')
    throw Error('Choose a version 1 mission engineering definition.');
  return structuredClone(value);
}

export const operationChoices={
  condition:['always','sunlight','eclipse','contact','observation','maneuver','backlog','low charge','high temperature','safe'],
  action:['observe','downlink','burn','coast','safe','charge','process'],
  kind:['component','contact','clock step','reset','cloud','safe','thermal','timing'],
  product:['radio','image','science'],axis:['forward','retrograde','radial','normal','body X'],
  order:['deadline','priority','oldest'],body:['reference','moving']
};
const site=(id,latDeg,lonDeg,maskDeg=6)=>({id,latDeg,lonDeg,heightKm:0,maskDeg,sourceId:''});
const mode=(name,condition,action,pitchDeg=0,minimumS=0)=>({name,enabled:true,condition,action,pitchDeg,rollDeg:0,yawDeg:0,minimumS,startS:0,endS:0});
export function defaultOperations(durationS=14400){
  return {
    timing:{offsetS:0,durationS,stepS:10,keepEvery:1},
    protection:{safeBelowPct:25,resumePct:40,maxK:337,resumeK:323,inhibitEclipse:false},
    modes:[mode('Recovery','safe','safe'),mode('Maneuver','maneuver','burn'),mode('Ground contact','contact','downlink'),
      mode('Survey','observation','observe'),mode('Processing','backlog','process'),mode('Sun acquisition','always','charge')],
    behavior:{parallelReception:false,parallelProcessing:true,groundTiming:true,timingLatencyS:12,timingPeriodS:60,
      startupS:10,settleDeg:6,emergencyPitchDeg:0},
    requests:{product:'radio',startS:0,stopS:0,periodS:60,windowS:50,exposureS:10,rawMB:16,compression:4,
      qualityMinPct:55,maxClockNs:250,deadlineS:2400,priority:5,requireFix:false,requireIntegrity:false},
    instrument:{pixelUm:5,focalMm:500,exposureMs:0.5,readNoiseE:15,signalE:2500,jitterArcsec:1.5,requiredGsdM:12,
      minIlluminationPct:20,scienceYieldPct:90,angularLimitDeg:65},
    processing:{recorderMB:512,throughputMBps:1.6,ceilingPct:100,busMBps:8,housekeepingPct:10,bootS:60,discardExpired:true,order:'deadline'},
    network:{downlinkMbps:9,protocolPct:85,weatherLossPct:5,scaleWithElevation:true,stationSetupS:10,
      groundProcessingS:45,relayMbps:0,relayDelayS:180,relayCapacityMB:128,relayStartS:4000,relayEndS:4500},
    beacons:[site('Sable A',20,9),site('Sable B',3,160),site('Sable C',3,-27),site('Sable D',-10,146),site('Sable E',16,-42)],
    stations:[site('Arc 1',51,95),site('Arc 2',-48,-85),site('Arc 3',51,39),site('Arc 4',-40,-91),site('Arc 5',52,40)],
    burns:[{enabled:true,startS:2490,durationS:30,axis:'forward'}],
    faults:[{enabled:false,kind:'component',target:'wheel',startS:300,durationS:1200,value:0},
      {enabled:false,kind:'contact',target:'*',startS:6500,durationS:1650,value:0},
      {enabled:false,kind:'clock step',target:'clock',startS:5970,durationS:0,value:5000},
      {enabled:false,kind:'reset',target:'cpu',startS:3050,durationS:0,value:0}],
    // Editable named commands can hold a mode, including for contingency replay.
    commands:[{enabled:false,name:'Recovery hold',startS:2700,durationS:120,action:'safe',pitchDeg:0,rollDeg:0,yawDeg:0}],
    environment:{doseKradPerYear:0,shieldFactor:1,designYears:3,upsetsPerDay:0,partLimitKrad:10,damagePctPerKrad:0,
      surfaceLossPctPerYear:0,impactRatePerYear:0,chargingLimitV:100,assumedPotentialV:0},
    structure:{clearanceMm:4,launchG:8,qualificationG:12,modeHz:65,dampingPct:3,forcingHz:15,baseJitterArcsec:0.25,
      harnessKg:0,emissionDbuv:32,immunityDbuv:42}
  };
}
export function validateOperations(o){
  const assert=(ok,m)=>{if(!ok)throw Error(m);};
  const {timing:t,requests:r,processing:c,protection:p,network:n,behavior:b,instrument:i,structure:s}=o;
  for(const [k,group] of Object.entries(o)){
    for(const row of Array.isArray(group)?group:[group])for(const [key,v] of Object.entries(row)){
      assert(v!==null&&(typeof v!=='number'||Number.isFinite(v)),k+' · Enter a value for '+key+'.');
      if(typeof v==='number'&&!['latDeg','lonDeg','pitchDeg','rollDeg','yawDeg','emergencyPitchDeg','heightKm','value','assumedPotentialV','immunityDbuv','emissionDbuv','clearanceMm','referenceMarginDb'].includes(key))
        assert(v>=0,k+' · '+key+' must be nonnegative.');
      if(key.endsWith('Pct'))assert(v<=100,k+' · '+key+' must be at most 100%.');
      if(operationChoices[key])assert(operationChoices[key].includes(v),'Unknown '+key+' in '+k+'.');
    }
  }
  assert(t.durationS>=.001&&t.stepS>=.001&&Number.isInteger(t.keepEvery)&&t.keepEvery>=1,'Choose a positive interval, a step ≥ 1 ms and a positive integer record interval.');
  assert(r.exposureS>=.001&&r.exposureS<=r.windowS&&r.windowS<=r.periodS&&r.rawMB>0&&r.compression>=1&&r.deadlineS>0,'Use 0 < exposure ≤ window ≤ request period and positive size, compression ≥ 1 and deadline.');
  assert(c.recorderMB>0&&c.throughputMBps>0&&c.busMBps>0&&b.timingPeriodS>0&&n.relayEndS>=n.relayStartS,'Check recorder, data rates and timing period.');
  assert(p.safeBelowPct<p.resumePct&&p.resumeK<p.maxK,'Recovery thresholds must include hysteresis.');
  assert(i.focalMm>0&&s.modeHz>0&&s.dampingPct>0,'Focal length, mode frequency and damping must be positive.');
  for(const arr of [o.beacons,o.stations,o.modes]){
    const names=new Set();
    for(const x of arr){
      const id=x.id??x.name;
      assert(id?.trim()&&!names.has(id),'Use unique nonempty names in each group.');names.add(id);
      if(x.latDeg!=null)assert(Math.abs(x.latDeg)<=90&&Math.abs(x.lonDeg)<=180&&x.maskDeg<=90,'Check coordinates and mask for '+id+'.');
    }
  }
}

// Keep the setup contract usable by the editor, the worker and module scripts.
// Legacy saved definitions have no setup object. Do not retroactively attach
// one to them, because it would change the digest of frozen flight evidence.
export function engineeringOrigin(c){
  if(c.setup?.origin==='example')return 'Example · survey mission';
  if(c.setup?.origin==='scenario'||c.setup?.origin==='empty'){
    const source=c.setup.origin==='empty'?'Blank analysis':'Scenario';
    return source+({reference:' · example 6U hardware',custom:' · reviewed hardware'}[c.setup.hardware]??' · hardware required');
  }
  const demo=c.operations?.stations?.some(s=>/^Arc [1-5]$/.test(s.id))||
    c.operations?.beacons?.some(s=>/^Sable [A-E]$/.test(s.id))||
    c.program?.requirements?.some(r=>r.id==='SYS-01'&&r.metric==='onTimePct');
  return demo?'Example-derived · saved survey inputs':'Saved definition · verify legacy inputs';
}

export function missionPoints(project){
  return project.targets.filter(t=>t.id&&(!t.geometry||t.geometry.kind==='route'&&t.geometry.vertices?.length>=2));
}
export const fixedMissionPoints=project=>missionPoints(project).filter(t=>!t.geometry);

export function assignMissionPoint(project,definition,role,pointId){
  if(!['stations','beacons'].includes(role))throw Error('Choose stations or beacons.');
  const point=missionPoints(project).find(t=>t.id===pointId);
  if(!point)throw Error('Choose a fixed scenario point or a valid moving route.');
  const rows=definition.operations[role];
  if(rows.some(s=>s.sourceId===pointId))throw Error(point.label+' is already assigned to this group.');
  const base=point.label.replaceAll(',',' ').trim()||'Site';
  let id=base,index=2;
  while(id==='Relay'||rows.some(s=>s.id===id))id=base+' '+index++;
  // Position follows the scenario ID. The editable terminal mask is initialized
  // from the point when assigned. Relationship constraints are separate.
  const maskDeg=project.workspace?.constraints?.['point:'+point.id]?.mask??project.mask??0;
  const site={id,sourceId:point.id,latDeg:point.latitude,lonDeg:point.longitude,heightKm:point.heightKm??0,maskDeg};
  rows.push(site);
  return site;
}

export function validateSetup(c,{draft=false}={}){
  const s=c.setup;
  if(s===undefined)return;
  if(!s||!['scenario','empty','example'].includes(s.origin)||!['unassigned','reference','custom'].includes(s.hardware))
    throw Error('Choose a mission source and equipment model.');
  if(!draft&&s.hardware==='unassigned')
    throw Error('Missing hardware. In Mission, choose the example 6U hardware or review your own equipment under Spacecraft.');
}
