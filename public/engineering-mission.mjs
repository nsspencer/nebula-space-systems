import {planner,remainingPass,verificationStore,serviceMonths} from './engineering-service.mjs';
import {validateSetup} from './engineering-settings.mjs';
import {installedClock,installationNode} from './rf-installation.mjs';
import {deckAntenna} from './rf-antenna.mjs';
export {assignMissionPoint,engineeringOrigin} from './engineering-settings.mjs';
import {groundService,dailyService} from './engineering-ground.mjs';
import {radiationDefaults,radiationMatches} from './engineering-radiation.mjs';
import {assembledVehicle,auditDefaults,formulas,calculationDefaults,antennaDefaults} from './engineering-design.mjs';
import {startAttitude,endAttitude} from './engineering-attitude.mjs';
import {flight,makeSites,bestLink,pitchAxes,dot,flightAreas,dynamicsSettings,sequenceRecord} from './engineering-orbit.mjs';
import {routeBreaks} from './geography.mjs';
import {normalizeSequence} from './mission-sequence.mjs';
import {defaultVehicle,createVehicleState,stepVehicle,vehicleProperties,validateVehicle,panelGeometry} from './engineering-vehicle.mjs';
import {defaultSignals,createSignalState,stepSignals,validateSignals,runSignalLab} from './engineering-signals.mjs';
import {programDefaults,reviewProgram,validateProgram,decisionDefaults} from './engineering-program.mjs';
import {startLedger,log,during,reserve,housekeeping,dispatch,instrument,payloadStep,ageModel,processingRate,completionTime} from './engineering-rehearsal.mjs';
import {defaultOperations,validateOperations,engineeringWorkspace} from './engineering-settings.mjs';
import * as fit from './engineering-qualification.mjs';
import {runFleet,fleetDefaults,coupledFleet} from './engineering-fleet.mjs';
import {avionicsDefaults,initialComputer,scheduleCpu,tickComputer,endComputer,validateAvionics} from './engineering-avionics.mjs';
import {defaultNavigation,validateNavigation,createNavigation,stepNavigation,finishNavigation,
  drainNavigation,navigationScores,scoreNavigationBlock,navigationScoreMetrics} from './engineering-navigation.mjs';

// Explicit historical fixture, including its timed demonstration burn. Keep its
// original input hash for comparison against archived reference results.
export function engineeringFixture(p,id=p.selectedId??p.records[0]?.[0]){
  return {version:1,spacecraft:id,exposure:radiationDefaults(),audit:auditDefaults(),vehicle:{...defaultVehicle(),patch:antennaDefaults()},calculations:calculationDefaults(),signals:{...defaultSignals(),filter:{...defaultNavigation(),useImpulseTelemetry:true}},
    fleet:fleetDefaults(),avionics:avionicsDefaults(),program:programDefaults(),qualification:fit.qualificationDefaults(),
    operations:{...defaultOperations(Math.min(14400,(p.end-p.start)/1000)),orbit:dynamicsSettings()},
    study:{...decisionDefaults(),parallelism:1,seed:51,draws:1,confidencePct:95,objective:'onTimePct',direction:'maximize',commonFailures:false,requireCompliance:false,search:'manual',levels:3,designBudget:12,
      variables:[{enabled:true,path:'operations.instrument.angularLimitDeg',low:60,high:75},{enabled:true,path:'operations.processing.throughputMBps',low:1.2,high:2.4}],
      alternatives:[
        {name:'Opposing patches',path:'signals.navigation.layout',value:'dual',enabled:true},
        {name:'Smaller recorder',path:'operations.processing.recorderMB',value:'28',enabled:true},
        {name:'Wide survey',path:'operations.instrument.angularLimitDeg',value:'75',enabled:true},
        {name:'Clock holdover',path:'signals.clock.discipline',value:'free',enabled:true},
        {name:'Missed station',path:'operations.faults.1.enabled',value:'true',enabled:true},
        {name:'Wheel outage',path:'operations.faults.0.enabled',value:'true',enabled:true},
        {name:'Combined redesign',path:'operations.instrument.angularLimitDeg',value:'75',enabled:true},
        {name:'Combined redesign',path:'qualification.mechanics.panelLaunchDeg',value:'90',enabled:true},
        {name:'Combined redesign',path:'signals.navigation.layout',value:'dual',enabled:true},
        {name:'Combined redesign',path:'operations.processing.throughputMBps',value:'2.2',enabled:true},
        ...['operations.instrument.angularLimitDeg','qualification.mechanics.panelLaunchDeg','signals.navigation.layout','operations.processing.throughputMBps','operations.processing.ceilingPct']
          .map((path,i)=>({name:'Reserved CPU',path,value:['75','90','dual','2.2','90'][i],enabled:true})),
        {name:'Ground queue',path:'operations.network.groundProcessingS',value:'1200',enabled:true}],
      uncertainties:[{enabled:false,path:'vehicle.battery.initialPct',distribution:'uniform',low:65,high:90,group:'bus',rho:0},
        {enabled:false,path:'signals.clock.offsetPpb',distribution:'normal',low:.015,high:.01,group:'bus',rho:.35}],
      criteria:[{metric:'onTimePct',operator:'atLeast',limit:80},{metric:'minBatteryPct',operator:'atLeast',limit:25}]}};
}
export function newEngineering(p,id=p.selectedId??p.records[0]?.[0],origin='scenario'){
  const c=engineeringFixture(p,id);
  c.setup={origin,hardware:origin==='example'?'reference':'unassigned'};
  validateSetup(c,{draft:true});
  if(origin==='example'){
    for(const burn of c.operations.burns)burn.enabled=false;
    return c;
  }
  c.spacecraft=origin==='empty'?'':id??'';
  c.operations.timing.durationS=(p.end-p.start)/1000;
  for(const key of ['beacons','stations','burns','faults','commands'])c.operations[key]=[];
  if(origin==='empty')c.operations.modes=[];
  // Physical qualification checks remain visible. No user requirements,
  // programs, procedure tests, terminal assignments or trade cases are assumed.
  for(const section of [c.avionics,c.fleet,c.program,c.study]){
    for(const [key,value] of Object.entries(section))if(Array.isArray(value)&&key!=='gates')section[key]=[];
  }
  c.signals.classifier.enabled=false;
  c.signals.lab.enabled=false;
  c.study.objective='minBatteryPct';
  return c;
}
// Return a reviewable change, never apply edits to the caller. All non-bus
// installed masses and harness terms survive this reconciliation.
export function matchSequenceMass(p,x){
  const spec=p.records.find(r=>r[0]===x.spacecraft)?.[16];
  if(!spec?.sequence)throw Error('Select a spacecraft with a maneuver sequence.');
  const plan=normalizeSequence(spec.sequence,spec.forces);
  const config=structuredClone(x);
  const vehicle=assembledVehicle(config.vehicle,config.signals);
  validateVehicle(vehicle);
  const dry=vehicleProperties(vehicle).dryMassKg+config.operations.structure.harnessKg;
  const bus=config.vehicle.components.find(part=>part.type==='bus'),tank=config.vehicle.propulsion;
  const delta=plan.massKg-plan.propellantKg-dry;
  const diff=[];
  function change(object,field,value){
    if(Math.abs(object[field]-value)<=1e-9)return;
    diff.push({field,before:object[field],after:value});
    object[field]=value;
  }
  if(bus.massKg+delta<=0)throw Error('Sequence dry mass is too small for these components. Review the installation or use Studio replay.');
  change(bus,'massKg',bus.massKg+delta);
  change(tank,'ispS',plan.ispSeconds);change(tank,'propellantKg',plan.propellantKg);
  if(tank.tankVolumeL<=plan.propellantKg/tank.fluidKgPerL)
    change(tank,'tankVolumeL',1.2*plan.propellantKg/tank.fluidKgPerL);
  validateVehicle(assembledVehicle(config.vehicle,config.signals));
  return {config,diff};
}

export function checkEngineering(p,x,{draft=false}={}){
  validateSetup(x,{draft});
  if(x.installationId&&!draft){
    installationNode(p,x.installationId,'sat:'+x.spacecraft);
    if(x.fleet.settings.enabled)throw Error('A shared installation belongs to one spacecraft. Use local equipment for fleet runs.');
  }
  validateAvionics(x.avionics);validateNavigation(x.signals.filter);
  engineeringWorkspace(x);validateSignals(x.signals);validateVehicle(assembledVehicle(x.vehicle,x.signals));validateOperations(x.operations);validateProgram(x.program);
  if(!(draft&&x.setup&&x.spacecraft==='')&&!p.records.some(r=>r[0]===x.spacecraft))throw Error('Choose a spacecraft in the current scenario.');
  const t=x.operations.timing;
  if(x.appliedDose){
    const data=x.appliedDose.result,e=x.operations.environment,h=x.qualification.radiation;
    if(!radiationMatches(p,x.spacecraft,x.exposure,data)||!data.validated||!Number.isFinite(data.doseKradPerYear))
      throw Error('Exposure evidence is stale. Recalculate or detach it under Mission → Exposure.');
    if(x.fleet.settings.enabled)throw Error('This exposure refers to one trajectory. Detach it before a fleet run.');
    if(e.doseKradPerYear!==data.doseKradPerYear||e.shieldFactor!==1||h.doseSource!=='constant'||h.shieldModel!=='bulk'||h.doseFactor!==1||
      data.lifeYears!=null&&data.lifeYears!==e.designYears)
      throw Error('Exposure inputs changed. Detach the saved dose or match its shielded rate and design life.');
  }
  if(p.start+Math.round(1000*(t.offsetS+t.durationS))>p.end)throw Error('The run exceeds the scenario. Adjust the start offset or duration.');
  const parts=new Set(['gyro','tracker','hinge','wheelX','wheelY','wheelZ',...assembledVehicle(x.vehicle,x.signals).components.flatMap(c=>[c.id,c.type]),...x.vehicle.rails.map(r=>r.id)]);
  for(const f of x.operations.faults)if(f.enabled){
    if(f.kind==='component'&&!parts.has(f.target))throw Error('Missing fault target '+f.target+'. Choose a component ID.');
    if(f.kind==='contact'&&f.target!=='*'&&!x.operations.stations.some(s=>s.id===f.target))throw Error('Unknown station '+f.target+'.');
  }
  for(const k of ['stations','beacons'])makeSites(x.operations[k],p.targets,p.workspace?.constraints);
  const record=p.records.find(r=>r[0]===x.spacecraft);
  if(record?.[16]?.sequence&&!draft){
    const o=x.operations;
    if(o.burns.some(b=>b.enabled!==false)||o.commands.some(command=>command.enabled!==false&&command.action==='burn'))
      throw Error('Use one thrust source. Disable additional Burns and timed burn commands before running the spacecraft sequence.');
    sequenceRecord(record,o.orbit,o.campaign);
    if(o.orbit.propagation==='Campaign'&&matchSequenceMass(p,x).diff.length)
      throw Error('Campaign needs the sequence mass, propellant and specific impulse. Review the proposed match under Mission → Orbit.');
  }
}
const msRound=t=>Math.round(t*1000)/1000;
const percentile=(a,p)=>a.length?a.sort((x,y)=>x-y)[Math.ceil(a.length*p)-1]:null;
const count=(items,fn)=>items.reduce((n,item)=>n+Number(fn(item)),0);
export function installedSignals(p,config){
  const {signals,installationId}=config;
  if(!installationId)return signals;
  const node=installationNode(p,installationId,'sat:'+config.spacecraft);
  const d=node.antenna.installation;
  const t=p.start+1000*config.operations.timing.offsetS;
  return {...signals,installed:{...d,id:node.id,name:node.name},
    clock:{...signals.clock,...installedClock(d,t)},
    navigation:{...signals.navigation,installedAntenna:deckAntenna(node)}};
}
export function createMission(p,config,lib,restore,runtime){
  checkEngineering(p,config);
  if(config.installationId)config={...config,signals:installedSignals(p,config)};
  if(!runtime&&config.fleet.settings.enabled&&config.fleet.settings.coupled)
    return coupledFleet(p,config,lib,restore,createMission);
  const {operations:o,signals,program}=config,vehicle=assembledVehicle(config.vehicle,signals);
  const calc=formulas(config,restore?.derived);
  vehicle.components.find(x=>x.type==='bus').massKg+=o.structure.harnessKg;
  const node=name=>vehicle.thermalNodes.findIndex(v=>v.id===vehicle.components.find(x=>x.type===name).node);
  const {integratedKrad,years}=fit.qualificationDose(config.qualification,o);
  const clockNode=node('clock'),rfNode=node('payload'),life=ageModel({...o,environment:{...o.environment,doseKradPerYear:years?integratedKrad/years:0}},vehicle),
    {timing,requests:r,protection,behavior:b,processing:c,network:n}=o,
    record=p.records.find(x=>x[0]===config.spacecraft),epoch=p.start+Math.round(timing.offsetS*1000),duration=msRound(timing.durationS),
    orbit=flight(record,lib,restore?.orbit,o.orbit,{...o.campaign,epoch,massKg:vehicleProperties(vehicle).massKg}),reference=orbit.plan??flight(record,lib),stations=makeSites(o.stations,p.targets,p.workspace?.constraints),beacons=makeSites(o.beacons,p.targets,p.workspace?.constraints),
    props=vehicleProperties(vehicle),q=restore?.q??startLedger(),state=restore?.state??createVehicleState(vehicle),
    computer=restore?.computer??initialComputer(),filter=restore?.filter??createNavigation(signals.filter),
    receiver=restore?.receiver??createSignalState(signals),samples=restore?.samples??[],errors=restore?.errors??[],
    a=restore?.totals??{t:0,safe:false,cutout:false,labEpoch:null,fixS:0,disconnected:0,longestGapS:0,protectedS:0,
      eclipseS:0,cpuTime:0,cpuPeak:0,monitored:0,alertCount:0,excluded:0,peak:0,hot:0,maxStorage:0,offset:0,minCharge:state.batteryPct,residual:0,heatResidual:0,byteResidual:0,active:0,
      detected:0,alarms:0,observed:0,total:0,thermal:false,service:false,transfers:0,setup:0,lastFault:''};
  const timeline=orbit.timeline?.(epoch,epoch+Math.round(duration*1000));
  const matched=!!timeline&&o.orbit.propagation==='Campaign';
  function adoptBudget(budget){
    state.massKg=budget.massKg;
    state.propellantKg=budget.propellantKg;
    state.totalDeltaVMps=budget.deltaVMps-timeline.fidelity.initialDeltaVMps;
    state.totalImpulseNs=(timeline.fidelity.initialMassKg-budget.massKg)*vehicle.propulsion.ispS*9.80665;
  }
  if(matched)adoptBudget(orbit.sequence.at(epoch+Math.round(a.t*1000)));
  // Keep the complete timeline for sample statistics. Qualification reads
  // the already-computed panel shade and each installed part's channels.
  const schedule=planner(o.scheduler);
  const store=timing.keepEvery>1&&!runtime&&!config.fleet.settings.enabled&&(!restore||restore.evidence)?verificationStore(program,vehicle,restore?.evidence):null;
  const retained=i=>i%timing.keepEvery===0||(a.t===duration&&i===a.total-1);
  const evidenceKeys=[...new Set(['tS','dtS','mode','sunlightPct','blockedPct',
    ...vehicle.components.flatMap(x=>['nodeK_'+x.node,'deviceW_'+x.id,'railMarginW_'+x.rail]),
    ...[...program.requirements,...program.budgets,...(program.gates??[])]
      .filter(x=>x.statistic!=='summary').map(x=>x.metric?.trim()).filter(Boolean)])];
  // A suspended mission created before block-wise scoring still has all
  // unscored position/velocity samples on the original checkpoint.
  const scoring=restore?.scoring??{scores:navigationScores(),rows:[],index:0,truth:samples.map(x=>({
    t:x.tS,position:[x.ecefXM,x.ecefYM,x.ecefZM],velocity:[x.ecefVxMps,x.ecefVyMps,x.ecefVzMps]}))};
  function scoreBlock(rows){
    const scored=scoreNavigationBlock(rows,scoring.truth.splice(0,rows.length),scoring.scores);
    for(const row of scored){
      const i=scoring.index++,sample=samples[i];
      if(retained(i)){
        Object.assign(sample,row);
        scoring.rows.push(row);
      }else for(const key of evidenceKeys)if(Object.hasOwn(row,key))sample[key]=row[key];
      if(store){
        store.push(sample);
        if(!retained(i))samples[i]=null;
      }
    }
  }
  // Preserve discrete boundaries within each nominal integration step.
  const service=groundService(config,stations,epoch,duration,restore?.service);
  const events=[...o.faults,...o.commands,...o.burns,...o.modes].filter(f=>f.enabled)
    .flatMap(f=>[f.startS,f.endS??f.startS+f.durationS]).concat(service?.events??[],
      [...stations,...beacons].flatMap(s=>routeBreaks(s.route?.geometry).map(ms=>(ms-epoch)/1000)),
      timeline?.events.flatMap(e=>[Math.ceil(e.startMs-epoch)/1000,Math.ceil(e.endMs-epoch)/1000])??[],
      [r.startS,r.stopS,n.relayStartS,n.relayEndS,duration],signals.integrity?.faultEnabled?
      [signals.integrity.faultStartS,signals.integrity.faultStartS+signals.integrity.faultDurationS]:[],config.avionics.reference.filter(x=>x.enabled).map(x=>x.elapsedS))
    .filter(z=>z>0&&z<=duration).map(msRound).sort((x,y)=>x-y);
  const epochAt=t=>epoch+Math.round(t*1000);
  let eventIndex=0;
  function step(){
    const t=a.t,u=epochAt(t),s=orbit.at(u);
    housekeeping(q,t,c);
    if(t>=q.next&&t>=r.startS){
      const plan=bestLink(beacons,reference.at(u));
      reserve(q,r,t,plan?.id);
    }
    const job=q.products[q.active],faults=o.faults.filter(f=>during(f,t));
    const any=k=>faults.some(f=>f.kind===k),onset=o.faults.filter(f=>f.enabled&&msRound(f.startS)===t);
    const logged=faults.map(f=>f.kind+' '+f.target).join(' · ');
    if(logged!==a.lastFault){log(q,t,'Fault state',logged||'Cleared');a.lastFault=logged;}
    for(const f of onset){
      if(f.kind==='reset'){q.boot=t+c.bootS;log(q,t,'Processor reset','Reboot until '+q.boot+' s');}
      if(f.kind==='clock step')log(q,t,'Clock step',f.value+' ns');
    }
    const components=faults.filter(f=>f.kind==='component').map(f=>f.target);
    if(t<q.boot)components.push('cpu');
    const disabled=faults.filter(f=>f.kind==='contact').map(f=>f.target);
    const station=service?service.select(s,t,disabled):bestLink(stations,s,disabled);
    const via=!station&&n.relayMbps>0&&t>=n.relayStartS&&t<n.relayEndS;
    const ground=station?.id??(via?'Relay':'');
    if(q.ground!==ground){q.ground=ground;q.since=t;log(q,t,'Contact',ground||'Lost');}
    const granted=!runtime||runtime.granted===ground;
    const contact=!!ground&&granted&&t-q.since>=n.stationSetupS;
    const sight=bestLink(job?beacons.filter(f=>f.id===job.source):beacons,s);
    const burn=o.burns.find(f=>during(f,t))??orbit.control?.(t,s,state.massKg,vehicle.propulsion.thrustN);
    const hot=a.lastK??0;
    a.thermal=any('thermal')||hot>=(a.thermal?protection.resumeK:protection.maxK);
    a.cutout=state.batteryPct<(a.cutout?protection.resumePct:protection.safeBelowPct);
    a.safe=a.thermal||a.cutout||any('safe')||t<q.boot;
    const hasBacklog=q.pending.some(i=>q.products[i].status==='processing');
    q.override=computer.active;
    const rate=(via?n.relayMbps:n.downlinkMbps)/8*n.protocolPct/100*(1-n.weatherLossPct/100)*(station?.rateFactor??1)*
        (n.scaleWithElevation&&station?.elevationDeg!=null?Math.sin(station.elevationDeg*Math.PI/180):1);
    const plan=schedule?.(o,q,t,sight?job:null,contact,state.batteryPct,rate,horizon=>
      via?Math.min(horizon,n.relayEndS-t):remainingPass(s,stations.find(x=>x.id===ground),t,horizon));
    if(plan&&o.scheduler.logChoices!==false&&plan.reason!==a.lastPlan){
      a.lastPlan=plan.reason;
      if(plan.reason!=='No work')log(q,t,'Scheduler',plan.reason,job?.id??'');
    }
    const m=dispatch(o,q,t,{safe:a.safe,contact:plan?.contact??(contact&&!(service&&o.conditions.surveyFirst&&sight&&job)),observation:plan?.observation??!!(sight&&job),maneuver:!!burn,backlog:hasBacklog,
      'high temperature':a.thermal,'low charge':a.cutout,sunlight:s.sunlight>.01,eclipse:s.sunlight<=.01,always:true});
    const protect=m.action==='safe',observe=!protect&&(m.action==='observe'||b.parallelReception&&m.action==='downlink'&&job!=null)
      &&!(protection.inhibitEclipse&&s.sunlight<=.01);
    const tasks=scheduleCpu(config.avionics,m.name,protect);
    const send=m.action==='downlink'&&contact,process=hasBacklog&&!protect&&(m.action==='process'||b.parallelProcessing);
    if(!observe)a.setup=t;
    if(observe&&!a.service)a.setup=t;
    a.service=observe;
    const settled=t-a.setup>=b.startupS;
    const stepS=msRound(timing.stepS);
    while(events[eventIndex]<=t)eventIndex++;
    const stop=[t+stepS,duration,runtime?.until,process?completionTime(c,q,t,tasks.taskPct):0,events[eventIndex],job?.closesS,job?.deadlineS,
      plan?.replanS?t+Math.ceil(plan.replanS*1000)/1000:0,q.next,q.boot,q.since+n.stationSetupS,service?.nextReadyS??0,burn?.auto?t+burn.durationS:0,
      observe&&!settled?a.setup+b.startupS:0,observe&&settled&&job?t+r.exposureS-job.exposedS:0,
      q.waiting[0]?.due,computer.active?.until,q.modeSince+(m.minimumS||0)].filter(x=>msRound(x)>t);
    let boundary=Math.min(...stop);
    for(const i of q.pending){
      const deadline=q.products[i].deadlineS;
      if(deadline>t&&deadline<boundary)boundary=deadline;
    }
    const end=msRound(boundary),dt=msRound(end-t);
    if(!(dt>0))throw Error('Choose time settings resolvable to a millisecond.');
    const startPitchDeg=state.pitchDeg,startPanelDeg=state.panelDeg,clockK=state.temperature[clockNode],receiverK=state.temperature[rfNode];
    const pose=vehicle.dynamics?.threeAxis?startAttitude(vehicle,state,s):null;
    const axes=pose?.axes??pitchAxes(s.axes,startPitchDeg),massKg=state.massKg;
    const areas=flightAreas(vehicle,s,axes,panelGeometry(vehicle,startPanelDeg));
    const blockedPct=fit.panelShadePct(vehicle,config.qualification,s,startPitchDeg,startPanelDeg,pose?.bodySun);
    const v=stepVehicle(vehicle,state,{tS:t,dtS:dt,orbit:s,burnAxis:burn?.axis,rollDeg:m.rollDeg??0,yawDeg:m.yawDeg??0,blockedPct,sunlight:s.sunlight,sunAngleDeg:s.sunAngleDeg,sunProjection:s.sunProjection,
      altitudeKm:s.altitudeKm,speedMps:s.speedMps,pitchDeg:m.pitchDeg,burn:m.action==='burn'&&!!burn,receiver:!protect,
      payload:observe,downlink:send,cpu:Math.min(1,(c.housekeepingPct+tasks.taskPct)/100+(process?processingRate(c,tasks.taskPct)/c.throughputMBps:0)),safe:protect,faults:components});
    if(v.alarm!==a.alarm){if(v.alarm)log(q,t,'Hardware',v.alarm);a.alarm=v.alarm;}
    const off=sight?Math.acos(Math.max(-1,Math.min(1,-dot(axes[2],sight.direction))))*180/Math.PI:180;
    const hasTiming=!!(station&&send&&v.downlinkOn&&v.clockOn&&!any('timing')&&n.downlinkMbps>0&&n.protocolPct>0&&n.weatherLossPct<100&&
      (!n.scaleWithElevation||station.elevationDeg>0));
    for(const packet of q.waiting)if(!hasTiming||packet.station!==ground)packet.lost=true;
    if(hasTiming&&b.groundTiming&&t>=q.sync){
      q.waiting.push({due:msRound(t+b.timingLatencyS+station.rangeKm/299792.458),station:ground,lost:false});q.sync=msRound(t+b.timingPeriodS);
    }
    let timingUpdate=false;
    while(q.waiting.length&&q.waiting[0].due<=t){if(!q.waiting.shift().lost)timingUpdate=true;}
    const sig=stepSignals(signals,receiver,{t,dt,epochMs:epoch,position:s.position,velocity:s.velocity,axes,panel:panelGeometry(vehicle,startPanelDeg),
      panelAngleDeg:startPanelDeg,geometry:vehicle.geometry,temperatureK:clockK,receiverK,
      clockPowered:v.clockOn,gnssPowered:v.receiverOn,rfPowered:v.payloadOn&&observe,downlinkOn:v.downlinkOn,timingUpdate,
      clockStepNs:onset.filter(f=>f.kind==='clock step').reduce((n,f)=>n+f.value,0),
      beaconVisible:!!sight,beaconRangeKm:sight?.rangeKm??1000,beaconRateMps:sight?.rateMps??0,beaconOffDeg:off,beaconDirection:sight?.direction});
    if(sig.detected&&(!a.labEpoch||sig.snrDb>a.labEpoch.snrDb))a.labEpoch=sig;
    const keep=q.step%timing.keepEvery===0||end===duration;
    const bodyX=pose?[v.burnX,v.burnY,v.burnZ]:null;
    const bodyFixed=bodyX?s.axes[0].map((_,i)=>s.b.reduce((sum,b,j)=>sum+dot(bodyX,b)*s.axes[j][i],0)):pitchAxes(s.axes,v.pitchDeg)[0];
    const dir=burn?.axis==='normal'?s.axes[1]:burn?.axis==='radial'?s.axes[2]:burn?.axis==='body X'?bodyFixed:s.axes[0];
    const plannedDeltaVMps=signals.filter.useImpulseTelemetry?dir.map(x=>x*v.deltaVMps*(burn?.axis==='retrograde'?-1:1)):undefined;
    const nav=stepNavigation(signals.filter,filter,{t,dt,fix:receiver.observedFix,processorOn:v.cpuOn,clockOn:v.clockOn,
      clockSigmaNs:sig.navigationSigmaNs??sig.timingSigmaNs,measurementAlert:sig.gnssBlocked,keep:true,plannedDeltaVMps});
    orbit.advance(s,dt,v.deltaVMps,burn?.axis,v.pitchDeg,bodyX,{massKg,endMassKg:state.massKg,areas,thrustN:v.thrustN});
    const budget=orbit.sequence?.at(u);
    if(matched){
      const after=orbit.sequence.at(epochAt(end));
      adoptBudget(after);
      // Hardware telemetry is reported at interval end. Keep command thrust
      // separate from electrical thruster demand and achieved power.
      Object.assign(v,vehicleProperties(vehicle,state));
    }
    let visible=!!sight&&off<=o.instrument.angularLimitDeg;
    if(visible&&job&&observe&&settled){
      const next=orbit.at(epochAt(end)),last=bestLink(beacons.filter(f=>f.id===job.source),next);
      const finalAxes=pose?endAttitude(state,next).axes:pitchAxes(next.axes,v.pitchDeg);
      visible=!!last&&-dot(finalAxes[2],last.direction)>=Math.cos(o.instrument.angularLimitDeg*Math.PI/180);
    }
    const cloud=Math.min(100,Math.max(0,faults.find(f=>f.kind==='cloud')?.value??0)),
      opt=instrument(o,s,v,off,sig,cloud,sight);
    const tag=r.product==='radio'?sig.rfTagNs:sig.navigationTagNs;
    const flow=payloadStep(o,q,t,dt,v,tag==null?sig:{...sig,clockNs:tag},opt,{visible,observe,process,taskPct:tasks.taskPct,integrity:nav.navIntegrity,settled:settled&&(v.attitudeErrorDeg??v.pitchErrorDeg)<=b.settleDeg,
      send,rate,ground,delay:via?n.relayDelayS:(station?.rangeKm??0)/299792.458});
    const {panel,centerM,inertiaKgM2,nodeK,deviceW,railMarginW,...hardware}=v;
    for(const [prefix,obj] of Object.entries({nodeK,deviceW,railMarginW,centerM}))
      for(const [k,x] of Object.entries(obj))hardware[prefix+'_'+k]=x;
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)hardware['inertiaKgM2_'+i+j]=inertiaKgM2[i][j];
    service?.account(dt,rate,send&&v.downlinkOn);
    const row={tS:t,time:u,...(plan?{scheduleReason:plan.reason,...(o.scheduler.policy==='Pass planning'?{passRemainingS:plan.passS}:{}),deliverySlackS:plan.slackS,recorderFillPct:plan.fillPct}:{}),...(service?{rainMm:station?.rainMm??null,windMps:station?.windMps??null,rainFadeDb:station?.fadeDb??null}:{}),terminalGranted:!!ground&&granted,dtS:dt,mode:m.name,action:m.action,station:ground,beacon:sight?.id??'',fault:logged,
      altitudeKm:s.altitudeKm,speedMps:s.speedMps,offsetM:s.offsetM,sunlightPct:s.sunlight*100,sunAngleDeg:s.sunAngleDeg,sunProjection:s.sunProjection,sunCross:s.sunCross,
      downlinkRateMBps:ground?rate:0,propagationDelayS:ground?(via?n.relayDelayS:station.rangeKm/299792.458):0,
      ecefXM:s.position[0],ecefYM:s.position[1],ecefZM:s.position[2],ecefVxMps:s.velocity[0],ecefVyMps:s.velocity[1],ecefVzMps:s.velocity[2],
      xKm:s.p[0],yKm:s.p[1],zKm:s.p[2],vxKms:s.vel[0],vyKms:s.vel[1],vzKms:s.vel[2],
      elevationDeg:station?.elevationDeg??null,offDeg:off,absClockNs:v.clockOn&&Number.isFinite(sig.clockNs)?Math.abs(sig.clockNs):null,
      projectedWindM2:areas.dragAreaM2,projectedSunM2:areas.srpAreaM2,...hardware,...sig,...nav,...tasks,...opt,...flow,startPitchDeg,startPanelDeg,blockedPct};
    if(!v.clockOn)row.clockNs=row.rawClockNs=row.frequencyPpb=null;
    row.tS=t;row.time=u;
    if(budget)Object.assign(row,{sequenceMassKg:budget.massKg,sequenceFuelKg:budget.propellantKg,
      sequenceDeltaVMps:budget.deltaVMps,sequenceThrustN:budget.thrustN,sequenceSegment:budget.segmentIndex});
    calc.step(row);
    tickComputer(config.avionics,computer,row,q);
    scoring.truth.push({t,position:s.position,velocity:s.velocity});
    if(keep)samples.push(row);
    else samples.push(Object.fromEntries(evidenceKeys.map(k=>[k,Object.hasOwn(row,k)?row[k]:null])));
    a.cpuPeak=Math.max(a.cpuPeak,flow.cpuPct);a.cpuTime+=flow.cpuMeanPct*dt;
    if(sig.gnssTest){a.monitored++;if(sig.gnssAlert)a.alertCount++;if(sig.gnssExcluded)a.excluded++;}
    a.total++;a.fixS+=sig.fix?dt:0;a.disconnected=sig.fix?0:a.disconnected+dt;
    a.longestGapS=Math.max(a.longestGapS,a.disconnected);
    a.peak=Math.max(a.peak,v.powerW);a.lastK=v.temperatureK;a.hot=Math.max(a.hot,v.temperatureK);
    a.minCharge=Math.min(a.minCharge,v.batteryPct);a.maxStorage=Math.max(a.maxStorage,flow.storageMB);
    a.offset=Math.max(a.offset,s.offsetM);a.eclipseS+=dt*(1-s.sunlight);a.protectedS+=v.safe?dt:0;
    a.residual=Math.max(a.residual,Math.abs(v.balanceW));a.heatResidual=Math.max(a.heatResidual,Math.abs(v.thermalBalanceW));
    a.byteResidual=Math.max(a.byteResidual,Math.abs(flow.recorderResidualMB));
    if(Number.isFinite(row.absClockNs))errors.push(row.absClockNs);
    a.active+=sig.active?1:0;a.detected+=sig.detected?1:0;a.alarms+=sig.falseAlarm?1:0;a.transfers+=sig.transferAccepted?1:0;
    a.t=end;q.step++;
    // Flush only completed smoother arcs. No estimate has access to truth.
    if(filter.rows.length>=256&&(!filter.history.length||filter.history[0].index>0))scoreBlock(drainNavigation(filter));
  }
  function finish({compact=false,skipLab=false}={}){
    if(a.t!==duration)throw Error('The mission is not finished.');
    housekeeping(q,duration,c);
    for(const p of q.products)if(p.status==='requested'){p.status='unfinished';p.reason='Run ended · '+p.reason;}
    const delivered=q.products.filter(p=>p.status==='delivered'),requested=q.products.length,captured=count(q.products,p=>p.captureS!=null);
    const lab=skipLab||signals.lab.enabled===false?null:runSignalLab(signals,a.labEpoch,{compact});
    const pct=x=>requested?100*x/requested:null;
    const endState=orbit.at(epochAt(duration)),first=samples[0];
    const metrics={
      requested,captured,delivered:delivered.length,missed:requested-delivered.length,onTimePct:pct(delivered.length),
      validPct:pct(captured),availabilityPct:100*a.fixS/duration,clockP95Ns:percentile(errors,.95),
      peakCpuPct:a.cpuPeak,meanCpuPct:a.cpuTime/duration,gnssTests:a.monitored,gnssAlerts:a.alertCount,gnssExclusions:a.excluded,
      minBatteryPct:a.minCharge,peakTemperatureK:a.hot,peakPowerW:a.peak,peakStorageMB:a.maxStorage,
      initialMassKg:props.massKg,finalMassKg:state.massKg,
      propellantKg:state.propellantKg,energyUsedWh:state.usedWh,energyLostWh:state.lostWh,energyGeneratedWh:state.solarWh,
      impulseNs:state.totalImpulseNs,deltaVMps:state.totalDeltaVMps,offsetM:endState.offsetM,
      altitudeKm:first.altitudeKm,speedMps:first.speedMps,durationS:duration,steps:a.total,fixOutageS:a.longestGapS,
      meanLatencyS:delivered.length?count(delivered,p=>p.latencyS)/delivered.length:null,
      detected:a.detected,falseAlarms:a.alarms,timingPackets:a.transfers,protectedS:a.protectedS,eclipseEquivalentS:a.eclipseS,
      rawMB:q.raw,compressedAwayMB:q.saved,sentMB:q.sent,discardedMB:q.discard,remainingMB:q.storage,deliveredMB:q.delivered,
      peakElectricalResidualW:a.residual,peakThermalResidualW:a.heatResidual,peakStorageResidualMB:a.byteResidual,...life,
      ...(lab?{labErrorM:a.labEpoch?lab.summary.positionErrorM:null,labCoveragePct:a.labEpoch?lab.summary.coveragePct:null,labP95M:a.labEpoch?lab.summary.p95M:null}:{})};
    const operationsReport=service?.finish(q.products,q.transfers)??(o.scheduler?{
      daily:dailyService(q.products,epoch,Math.min(duration,r.stopS||duration)),windows:[],rows:[],metrics:{}
    }:null);
    if(operationsReport&&!service){
      const populated=operationsReport.daily.filter(x=>x.requested);
      operationsReport.metrics.worstDayPct=populated.length?populated.reduce((v,d)=>Math.min(v,d.onTimePct),100):null;
      operationsReport.metrics.unresolvedProducts=populated.reduce((v,d)=>v+d.unfinished,0);
    }
    Object.assign(metrics,orbit.metrics?.()??{});
    if(timeline){
      const f=timeline.fidelity;
      Object.assign(metrics,{sequenceInitialMassKg:f.initialMassKg,sequenceFinalMassKg:f.finalMassKg,
        sequenceDeltaVMps:f.deltaVMps,sequenceImpulseNs:f.impulseNs,sequenceFuelKg:f.propellantKg});
      if(matched)Object.assign(metrics,{initialMassKg:f.initialMassKg,executedDeltaVMps:f.deltaVMps});
    }
    if(operationsReport){
      const months=operationsReport.months=serviceMonths(q.products,epoch);
      if(o.scheduler||'groundCostUsd' in operationsReport.metrics)metrics.worstMonthPct=months.length?Math.min(...months.map(x=>x.onTimePct)):null;
    }
    if(operationsReport)Object.assign(metrics,operationsReport.metrics);
    const calculations=calc.finish(metrics);

    const avionics=endComputer(config.avionics,computer),nav=finishNavigation(signals.filter,filter);
    if(scoring.index<a.total)scoreBlock(nav.rows);
    const qualification=fit.qualify(vehicle,config.qualification,o,store?(store.data.shade==null?[]:[{sunlightPct:100,blockedPct:store.data.shade}]):samples);
    const navigation={rows:scoring.rows,metrics:navigationScoreMetrics(scoring.scores)};
    Object.assign(metrics,qualification.metrics,avionics.metrics,nav.metrics,navigation.metrics);
    const {baseline,...definition}=config;
    const fleet=!runtime&&config.fleet.settings.enabled?runFleet(p,config,lib,runMission,{samples,metrics,products:q.products,transfers:q.transfers}):null;
    if(fleet)Object.assign(metrics,fleet.metrics);
    const constraints=Object.fromEntries([...o.stations,...o.beacons].flatMap(s=>{
      const key='point:'+s.sourceId,limit=s.sourceId&&p.workspace?.constraints?.[key];
      return limit?[[key,limit]]:[];
    }));
    const inputs={...definition,context:{epoch,record,...(Object.keys(constraints).length?{constraints}:{}),...(fleet?{fleetRecords:p.records}:{}),points:p.targets.filter(x=>[...o.beacons,...o.stations].some(s=>s.sourceId===x.id))}};
    const review=reviewProgram(program,{metrics,samples:store??samples,qualification,components:vehicle.components,inputs,baseline:baseline??null});
    if(timeline)review.timeline=timeline;
    Object.assign(metrics,review.metrics);
    const output=timing.keepEvery===1?samples:samples.filter((_,i)=>retained(i));
    return {metrics,...(timeline?{timeline}:{}),...(operationsReport?{operationsReport}:{}),calculations,installation:vehicle.components,qualification,avionics,navigation,fleet,samples:output,products:q.products,events:q.events.sort((x,y)=>x.tS-y.tS),transfers:q.transfers,
      hardware:props,review,lab,labEpochS:a.labEpoch?.sampleS??null,inputs:structuredClone(inputs),finalDeviation:orbit.snapshot(),
      finalState:[epochAt(duration),...endState.p,...endState.vel]};
  }
  return {
    finalizeFleet(primary,fleet,memberGates=[]){
      const inputs=primary.inputs;
      inputs.context.fleetRecords=structuredClone(p.records);
      const metrics=primary.metrics;
      for(const key of Object.keys(primary.review.metrics))delete metrics[key];
      Object.assign(metrics,fleet.metrics);
      const receipts=fleet.queue.filter(x=>x.spacecraft===config.spacecraft&&x.receiptS<=duration).sort((a,b)=>a.receiptS-b.receiptS);
      let i=0,received=0;
      for(const row of samples){
        while(i<receipts.length&&receipts[i].receiptS<=row.tS+row.dtS+1e-7){
          const id=receipts[i++].product;received+=primary.products[id-1].sentMB;
        }
        row.deliveredMB=received;
      }
      metrics.deliveredMB=received;
      if(primary.operationsReport){
        const rep=primary.operationsReport;
        rep.daily=dailyService(primary.products,epoch,Math.min(duration,r.stopS||duration));
        rep.months=serviceMonths(primary.products,epoch);
        const days=rep.daily.filter(d=>d.requested);
        metrics.worstDayPct=rep.metrics.worstDayPct=days.length?days.reduce((v,d)=>Math.min(v,d.onTimePct),100):null;
        metrics.unresolvedProducts=rep.metrics.unresolvedProducts=days.reduce((v,d)=>v+d.unfinished,0);
        if(o.scheduler||'groundCostUsd' in rep.metrics)metrics.worstMonthPct=rep.months.length?Math.min(...rep.months.map(x=>x.onTimePct)):null;
      }
      const review=reviewProgram(program,{metrics,samples,qualification:primary.qualification,components:vehicle.components,inputs,baseline:config.baseline??null,memberGates});
      if(timeline)review.timeline=timeline;
      Object.assign(metrics,review.metrics);
      return {...primary,review,fleet};
    },
    demand(){
      const t=a.t,s=orbit.at(epochAt(t));
      const disabled=o.faults.filter(f=>f.kind==='contact'&&during(f,t)).map(f=>f.target);
      const x=service?service.select(s,t,disabled,false):bestLink(stations,s,disabled);
      const station=x?.id??(n.relayMbps>0&&t>=n.relayStartS&&t<n.relayEndS?'Relay':'');
      if(!station||t<q.boot||a.safe)return null;
      const ready=q.pending.map(i=>q.products[i]).filter(p=>p.status==='ready'&&(!c.discardExpired||p.deadlineS>t));
      return {station,ready:ready.length>0,deadlineS:ready.reduce((best,p)=>Math.min(best,p.deadlineS),Infinity),
        requestedS:ready[0]?.requestedS??t,delay:x?x.rangeKm/299792.458:n.relayDelayS};
    },
    advanceTo(end){while(a.t<end)step();},
    advance(n=128){
      for(let i=0;i<n&&a.t<duration;i++)step();
      return a.t/duration;
    },
    checkpoint:()=>structuredClone({evidence:store?.data,service:service?.checkpoint(),orbit:orbit.snapshot(),derived:calc.totals,totals:a,q,state,receiver,samples,errors,computer,filter,scoring}),
    finish
  };
}
export function runMission(project,config,lib,options){
  const run=createMission(project,config,lib);
  while(run.advance(512)<1){}
  return run.finish(options);
}
