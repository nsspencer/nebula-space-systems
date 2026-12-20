// Browser-only plant for the integrated study. PNT body axes at zero pitch
// are forward, orbit normal, zenith. Seconds, metres, watts, kelvin, kilograms.
import {RAD,clamp,dot} from './component-math.mjs';
import {earthView} from './vehicle-systems-model.mjs';
import {advanceAttitude,attitudeChoices,checkDynamics,dynamicsDefaults,startAttitude,wheelLoadFraction} from './engineering-attitude.mjs';

const G0=9.80665,SIGMA=5.670374419e-8,EARTH_KM=6378.137;
const types=['bus','battery','panel','cpu','clock','receiver','recorder','wheel','payload','downlink','thruster','heater'];
export const vehicleChoices={
  ...attitudeChoices,
  type:[...types,'auxiliary'],
  tracking:['sun','fixed','hold'],
  activation:['always','collect','transmit','burn','safe','nominal','navigation'],
  surfaceNormal:['effective','+X','-X','+Y','-Y','+Z','-Z']
};
const check=(v,msg)=>{if(!v)throw new RangeError(msg);};
const wrap=a=>a-360*Math.floor((a+180)/360);
const sum=values=>values.reduce((a,b)=>a+b,0);
const sq=x=>x*x;
const xyz=o=>[o.xM,o.yM,o.zM];
const part=(type,rail,node,massKg,costUsd,xM,yM,zM,idleW,activeW,heatPct,priority,mtbfHours)=>({
  id:type,type,partNumber:'',revision:'',rail,node,massKg,costUsd,xM,yM,zM,idleW,activeW,heatPct,priority,mtbfHours,activation:'always',
  nominalV:rail==='logic'?5:12,tolerancePct:10,startupW:0,startupS:0
});

// Illustrative 6U bus. Individual cost and reliability inputs are placeholders
// for user-supplied data, not ratings or calibrated predictions.
export function defaultVehicle(){
  return {
    geometry:{widthM:0.2,depthM:0.1,heightM:0.3,clearanceM:0.003},
    components:[
      part('bus','main','bus',2.7,35000,0,0,0,6,6,98,1,300000),
      part('battery','main','cell',0.95,11500,0,0,-0.05,0,0,100,1,250000),
      part('panel','main','array',1.15,20500,0.11,0,0.18,0,0.6,100,2,190000),
      part('cpu','logic','bus',0.3,18000,-0.02,0,0.08,2,7,100,3,160000),
      part('clock','logic','oscillator',0.2,12500,0.01,0,0.05,1,1,100,4,200000),
      part('receiver','logic','bus',0.28,8500,-0.08,0,0.14,0.1,3,100,6,150000),
      part('recorder','logic','bus',0.21,6000,0.01,0,-0.02,0.6,1.4,100,7,220000),
      part('wheel','main','bus',0.64,21000,-0.04,0,-0.065,1.3,4,100,5,120000),
      part('payload','main','instrument',1.3,52000,0,0,-0.12,0.25,18,98,10,140000),
      part('downlink','main','instrument',0.72,17000,-0.04,0,0.005,0.25,26,66,9,110000),
      part('thruster','main','bus',0.88,28500,-0.1,0,0,0,32,30,8,100000),
      part('heater','main','cell',0.08,450,0,0,-0.05,0,6,100,2,250000)
    ],
    rails:[
      {id:'main',voltageV:12,maxA:8,efficiencyPct:96},
      {id:'logic',voltageV:5,maxA:4,efficiencyPct:94}
    ],
    battery:{capacityWh:96,initialPct:85,reservePct:20,resumePct:35,emptyV:12,fullV:16.6,
      resistanceOhm:0.08,minV:11.3,maxV:16.8,currentLimitA:6,chargeLimitA:3,chargeEfficiencyPct:96,
      dischargeEfficiencyPct:96,heaterOnK:277,heaterOffK:281,initialHealthPct:100,
      calendarFadePctPerYear:2,cycleFadePctPer1000:10,ageFactorPer10K:1,referenceK:298.15,
      coldResistancePctPerK:0,wearResistancePctPer10Loss:0,midChargeV:0,
      chargeMinK:0,chargeMaxK:2000,dischargeMinK:0,dischargeMaxK:2000},
    panel:{areaM2:0.52,widthM:0.52,efficiencyPct:28,tempLossPctPerK:0.34,shadowPct:0,
      initialDeg:0,tracking:'sun',fixedDeg:0,travelDeg:90,rateDegS:2},
    attitude:{initialPitchDeg:0,initialRateDegS:0,initialMomentumNms:0,wheelLimitNms:0.08,torqueNm:0.004,
      responseRadS:0.22,damping:0.88,slewDegS:2,disturbanceMicroNm:0.5,gyroBiasDegHour:0.05,
      trackerGain:0.6,trackerBiasDeg:0,trackerPeriodS:1,unloadAtPct:80,unloadMicroNm:30,safePitchDeg:0},
    dynamics:dynamicsDefaults(),
    propulsion:{propellantKg:0.55,ispS:225,thrustN:0.05,tankVolumeL:1.5,fluidKgPerL:1,initialBar:15,
      regulatedBar:8,xM:0,yM:0,zM:0},
    environment:{solarFluxWm2:1361,earthIRWm2:237,albedo:0.3,backgroundK:3},
    thermalNodes:[
      {id:'bus',capacityJPerK:5500,initialK:291,emittingAreaM2:0.18,sunAreaM2:0.039,earthAreaM2:0.053,absorptance:0.52,emissivity:0.75,maxK:345},
      {id:'cell',capacityJPerK:1350,initialK:290,emittingAreaM2:0,sunAreaM2:0,earthAreaM2:0,absorptance:0,emissivity:0,maxK:326},
      {id:'array',capacityJPerK:1550,initialK:295,emittingAreaM2:0,sunAreaM2:0,earthAreaM2:0,absorptance:0.9,emissivity:0.82,maxK:390},
      {id:'instrument',capacityJPerK:1250,initialK:290,emittingAreaM2:0.048,sunAreaM2:0.008,earthAreaM2:0.024,absorptance:0.25,emissivity:0.82,maxK:343},
      {id:'oscillator',capacityJPerK:210,initialK:291,emittingAreaM2:0,sunAreaM2:0,earthAreaM2:0,absorptance:0,emissivity:0,maxK:340}
    ].map(v=>({...v,surfaceNormal:'effective'})),
    thermalLinks:[
      {from:'bus',to:'cell',conductanceWPerK:0.85},
      {from:'bus',to:'array',conductanceWPerK:0.11},
      {from:'bus',to:'instrument',conductanceWPerK:1.1},
      {from:'bus',to:'oscillator',conductanceWPerK:0.36}
    ]
  };
}

const finite=(v,name,min=0,max=Infinity)=>check(Number.isFinite(v)&&v>=min&&v<=max,
  'Check '+name+' ('+(max===Infinity?'minimum '+min:min+' to '+max)+').');
const validName=(s,what)=>check(typeof s==='string'&&/^[a-zA-Z][\w.-]*$/.test(s)&&!Object.hasOwn(Object.prototype,s),'Use a unique ID beginning with a letter for '+what+'.');
function unique(items,what){
  check(Array.isArray(items)&&items.length,'Add at least one '+what+'.');
  const ids=new Set();
  for(const row of items){
    validName(row?.id,what);
    check(!ids.has(row.id),'Duplicate '+what+' ID '+row.id+'.');
    ids.add(row.id);
  }
  return ids;
}
const defaults=defaultVehicle();
// Absent extension fields preserve the original 1.0 vehicle behavior.
const optional=new Set(['startupW','startupS','surfaceNormal','ageFactorPer10K','referenceK','coldResistancePctPerK',
  'wearResistancePctPer10Loss','midChargeV','chargeMinK','chargeMaxK','dischargeMinK','dischargeMaxK']);
function checkRow(o,model,desc){
  for(const [k,v] of Object.entries(model)){
    if(optional.has(k)&&o?.[k]===undefined)continue;
    if(typeof v==='number'){
      const signed=/^([xyz]M|initial(PitchDeg|RateDegS|MomentumNms|Deg)|fixedDeg|safePitchDeg|trackerBiasDeg|gyroBiasDegHour|disturbanceMicroNm)$/.test(k);
      const positive=/^(capacityWh|widthM|heightM|depthM|capacityJPerK|initialK|voltageV|nominalV|ispS|fluidKgPerL|tankVolumeL|emptyV|trackerPeriodS|wheelLimitNms|chargeEfficiencyPct|dischargeEfficiencyPct|responseRadS)$/.test(k);
      finite(o?.[k],desc+' '+k,signed?-Infinity:positive?Number.EPSILON:0,
        /Pct$/.test(k)?100:/^(emissivity|absorptance|albedo|trackerGain)$/.test(k)?1:Infinity);
    }else if(vehicleChoices[k])check(vehicleChoices[k].includes(o?.[k]),'Choose '+desc+' '+k+'.');
  }
}
export function validateVehicle(c){
  check(c&&typeof c==='object','Missing spacecraft specification.');
  for(const [k,v] of Object.entries(defaults))if(!Array.isArray(v)&&k!=='dynamics')checkRow(c[k],v,k);
  checkDynamics(c);
  const rails=unique(c.rails,'power rail'),nodes=unique(c.thermalNodes,'thermal node');
  const ids=unique(c.components,'installed component');
  for(const r of c.rails){
    checkRow(r,defaults.rails[0],r.id);
    check(r.efficiencyPct>0,'Power rail '+r.id+' efficiency must be positive.');
    check(!ids.has(r.id)&&!types.includes(r.id),'Power rail and component IDs overlap at '+r.id+'.');
  }
  for(const o of c.thermalNodes)checkRow(o,defaults.thermalNodes[0],o.id);
  check(Array.isArray(c.thermalLinks),'Supply a list of thermal links.');
  for(const e of c.thermalLinks){
    check(nodes.has(e.from)&&nodes.has(e.to)&&e.from!==e.to,'Thermal link needs two different installed nodes.');
    finite(e.conductanceWPerK,'thermal conductance');
  }
  for(const o of c.components){
    checkRow(o,defaults.components[0],o.id);
    check(rails.has(o.rail),o.id+' references missing power rail '+o.rail+'.');
    check(nodes.has(o.node),o.id+' references missing thermal node '+o.node+'.');
    const rail=c.rails.find(r=>r.id===o.rail);
    check(Math.abs(rail.voltageV-o.nominalV)<=o.nominalV*o.tolerancePct/100+1e-10,
      o.id+' cannot use '+o.rail+' at '+rail.voltageV+' V. Check the device voltage and tolerance.');
    check(!types.includes(o.id)||o.id===o.type,'Reserved component type ID '+o.id+'.');
  }
  for(const type of types){
    const copies=c.components.filter(o=>o.type===type);
    check(copies.length>0,'The integrated plant requires a '+type+' component.');
    if(['bus','panel','battery','thruster'].includes(type))check(copies.length===1,'Choose one '+type+' in this plant.');
  }
  const {battery:b,attitude:a,panel:p,propulsion:f}=c;
  check(b.initialHealthPct>0&&b.reservePct<b.resumePct,'Set battery health above zero and resume charge above reserve.');
  check(b.minV<=b.emptyV&&b.emptyV<=b.fullV&&b.fullV<=b.maxV,'Set battery voltages in order from cut-off through empty, full and charge maximum.');
  check(!b.midChargeV||b.emptyV<=b.midChargeV&&b.midChargeV<=b.fullV,'Set the midpoint voltage inside the open-circuit bounds. Zero uses a linear curve.');
  check((b.ageFactorPer10K??1)>=1,'Use an aging factor of one or higher.');
  check((b.chargeMinK??0)<(b.chargeMaxK??2000)&&(b.dischargeMinK??0)<(b.dischargeMaxK??2000),'Check the battery charge and discharge temperature windows.');
  check(b.heaterOnK<b.heaterOffK,'Choose a higher heater switch-off temperature.');
  check(Math.abs(a.initialMomentumNms)<=a.wheelLimitNms,'Initial wheel momentum exceeds capacity.');
  check(a.responseRadS<=20&&a.damping<=5,'Check attitude gain and damping.');
  check(a.trackerPeriodS>=0.001,'Star tracker period must be at least 1 ms.');
  for(const k of ['sunPositiveDeg','sunNegativeDeg'])if(k in p)
    check(Number.isFinite(p[k])&&p[k]>=0&&p[k]<=180,'Sun tracking stops are magnitudes from 0 to 180 degrees.');
  check(Math.abs(p.initialDeg)<=p.travelDeg&&Math.abs(p.fixedDeg)<=p.travelDeg&&p.travelDeg<=180,'Check the initial angle, setpoint and hinge travel.');
  check(f.propellantKg/f.fluidKgPerL<f.tankVolumeL,'Leave gas space in the tank.');
  check(c.components.find(o=>o.type==='bus').massKg>0,'Enter a positive structural mass.');
  return c;
}

// A rectangular panel extends from the hinge along +X at zero angle.
export function panelGeometry(c,deg=c.panel.initialDeg){
  const p=c.panel,a=deg*RAD,s=Math.sin(a),k=Math.cos(a);
  return {hingeM:xyz(c.components.find(o=>o.type==='panel')),along:[k,0,-s],normal:[s,0,k],
    lengthM:p.areaM2/p.widthM,widthM:p.widthM};
}
export function panelBlocks(panel,originM,direction){
  if(!panel.lengthM)return false;
  const d=dot(panel.normal,direction);
  if(Math.abs(d)<1e-14)return false;
  const rel=originM.map((x,i)=>x-panel.hingeM[i]),t=-dot(panel.normal,rel)/d;
  const u=dot(panel.along,rel)+t*dot(panel.along,direction);
  return t>1e-10&&u>=0&&u<=panel.lengthM&&Math.abs(rel[1]+t*direction[1])<=panel.widthM/2;
}
// Separating axes for a finite panel and an axis-aligned bus with clearance.
function touches(c,p){
  if(!p.lengthM)return false;
  const g=c.geometry,half=[g.widthM,g.depthM,g.heightM].map(x=>x/2+g.clearanceM);
  const center=p.hingeM.map((v,k)=>v+p.along[k]*p.lengthM/2);
  if(Math.abs(center[1])>half[1]+p.widthM/2)return false;
  return [[1,0,0],[0,0,1],p.along,p.normal].every(a=>
    Math.abs(dot(center,a))<=half[0]*Math.abs(a[0])+half[2]*Math.abs(a[2])+p.lengthM*Math.abs(dot(p.along,a))/2);
}
export function vehicleProperties(c,s={}){
  const propellantKg=s.propellantKg??c.propulsion.propellantKg,panel=panelGeometry(c,s.panelDeg);
  const dryMassKg=sum(c.components.map(o=>o.massKg)),massKg=dryMassKg+propellantKg;
  const masses=c.components.map(o=>[o.massKg,o.type==='panel'?panel.hingeM.map((v,j)=>v+panel.along[j]*panel.lengthM/2):xyz(o)]);
  masses.push([propellantKg,xyz(c.propulsion)]);
  const centerM=[0,1,2].map(i=>sum(masses.map(([m,v])=>m*v[i]))/massKg);
  const g=c.geometry,d=[g.widthM,g.depthM,g.heightM];
  const body=c.components.find(o=>o.type==='bus'),wing=c.components.find(o=>o.type==='panel');
  const inertiaKgM2=[0,1,2].map(i=>[0,1,2].map(j=>{
    let x=i===j?body.massKg*(sq(d[(i+1)%3])+sq(d[(i+2)%3]))/12:0;
    // Rotate the centroidal tensor of a rectangular lamina into body axes.
    x+=wing.massKg/12*((i===j?sq(panel.widthM)+sq(panel.lengthM):0)-
      (i===1&&j===1?sq(panel.widthM):0)-sq(panel.lengthM)*panel.along[i]*panel.along[j]);
    for(const [m,v] of masses)x+=m*(i===j?sq(v[(i+1)%3]-centerM[(i+1)%3])+sq(v[(i+2)%3]-centerM[(i+2)%3]):
      -(v[i]-centerM[i])*(v[j]-centerM[j]));
    return x;
  }));
  const pitch=(s.pitchDeg??c.attitude.initialPitchDeg)*RAD;
  const projectedAreaM2=g.depthM*(g.heightM*Math.abs(Math.cos(pitch))+g.widthM*Math.abs(Math.sin(pitch)))+
    c.panel.areaM2*Math.abs(Math.sin(pitch+(s.panelDeg??c.panel.initialDeg)*RAD));
  return {massKg,dryMassKg,propellantKg,costUsd:sum(c.components.map(o=>o.costUsd)),centerM,inertiaKgM2,
    projectedAreaM2,peakW:sum(c.components.map(o=>Math.max(o.idleW,o.activeW))),panel,panelConflict:touches(c,panel)};
}

export function createVehicleState(c){
  validateVehicle(c);
  const a=c.attitude,b=c.battery,prop=vehicleProperties(c);
  return {tS:0,pitchDeg:a.initialPitchDeg,estimatedPitchDeg:a.initialPitchDeg,rateDegS:a.initialRateDegS,
    pitchInertia:prop.inertiaKgM2[1][1],momentumNms:a.initialMomentumNms,trackerAgeS:0,panelDeg:c.panel.initialDeg,
    temperature:c.thermalNodes.map(o=>o.initialK),heaterOn:false,safe:b.initialPct<=b.reservePct,
    initialWh:b.capacityWh*b.initialHealthPct*b.initialPct/1e4,
    energyWh:b.capacityWh*b.initialHealthPct*b.initialPct/1e4,healthPct:b.initialHealthPct,batteryPct:b.initialPct,
    propellantKg:c.propulsion.propellantKg,massKg:prop.massKg,
    solarWh:0,usedWh:0,lostWh:0,curtailedWh:0,batteryLossWh:0,totalImpulseNs:0,totalDeltaVMps:0};
}

// Solve (C/dt + conduction Laplacian + radiation derivative) dx = residual
// by symmetric elimination. All heat links have equal and opposite ends.
function positiveSolve(A,b){
  for(let i=0;i<A.length;i++){
    const pivot=A[i][i];
    check(pivot>0&&Number.isFinite(pivot),'Thermal matrix singular. Check node capacities and conductances.');
    for(let j=i+1;j<A.length;j++){
      if(A[j][i]===0)continue;
      const f=A[j][i]/pivot;
      for(let k=i+1;k<A.length;k++)A[j][k]-=f*A[i][k];
      b[j]-=f*b[i];
    }
  }
  for(let i=A.length-1;i>=0;i--){
    for(let j=i+1;j<A.length;j++)b[i]-=A[i][j]*b[j];
    b[i]/=A[i][i];
  }
}
export function solveHeatNetwork(old,weights,edges,areaE,spaceK,Q,dt){
  const T=old.slice(),n=T.length,space4=spaceK**4;
  const C=weights.map(x=>x/dt);
  for(let iteration=0;iteration<28;iteration++){
    const emitted=T.map((v,i)=>SIGMA*areaE[i]*(v**4-space4));
    const storage=T.map((v,i)=>C[i]*(v-old[i]));
    const rhs=T.map((v,i)=>Q[i]-emitted[i]-storage[i]);
    const A=T.map((v,i)=>{
      const row=new Float64Array(n);
      row[i]=C[i]+4*SIGMA*areaE[i]*v**3;
      return row;
    });
    for(const [i,j,k] of edges){
      const exchange=k*(T[i]-T[j]);
      rhs[i]-=exchange;rhs[j]+=exchange;
      A[i][i]+=k;A[j][j]+=k;A[i][j]-=k;A[j][i]-=k;
    }
    positiveSolve(A,rhs);
    if(rhs.every(d=>Math.abs(d)<1e-10))return {T,radiatedW:sum(emitted),storedHeatW:sum(storage)};
    for(let i=0;i<n;i++){
      T[i]+=rhs[i];
      check(T[i]>0&&Number.isFinite(T[i]),'Nonphysical node temperature. Check heat capacities and integration step.');
    }
  }
  throw Error('Spacecraft heat balance did not converge. Reduce the integration step.');
}

function batteryLimits(b,s,hours,enabled,temperature){
  const capacityWh=b.capacityWh*s.healthPct/100,energyWh=s.energyWh;
  const soc=capacityWh>0?energyWh/capacityWh:0;
  const voc=!b.midChargeV?b.emptyV+(b.fullV-b.emptyV)*soc:soc<.5?
    b.emptyV+(b.midChargeV-b.emptyV)*2*soc:b.midChargeV+(b.fullV-b.midChargeV)*(2*soc-1);
  const cold=Math.max(0,(b.referenceK??298.15)-temperature);
  const R=b.resistanceOhm*(1+cold*(b.coldResistancePctPerK??0)/100)*(1+(100-s.healthPct)*(b.wearResistancePctPer10Loss??0)/1000);
  const charge=b.chargeEfficiencyPct/100,discharge=b.dischargeEfficiencyPct/100;
  const canDischarge=temperature>=(b.dischargeMinK??0)&&temperature<=(b.dischargeMaxK??2000);
  const canCharge=temperature>=(b.chargeMinK??0)&&temperature<=(b.chargeMaxK??2000);
  const ageFactor=(b.ageFactorPer10K??1)**((temperature-(b.referenceK??298.15))/10);
  check(Number.isFinite(ageFactor)&&Number.isFinite(R),'Check battery temperature and degradation coefficients.');
  const maxA=enabled&&canDischarge?Math.max(0,Math.min(b.currentLimitA,R?Math.min(voc/2,voc-b.minV)/R:Infinity,
    energyWh*discharge/(hours*voc))):0;
  const chargeA=enabled&&canCharge?Math.max(0,Math.min(b.chargeLimitA,R?(b.maxV-voc)/R:Infinity,
    (capacityWh-energyWh)/(hours*voc*charge))):0;
  return {voc,R,charge,discharge,canDischarge,canCharge,ageFactor,drawW:(voc-maxA*R)*maxA,chargeW:(voc+chargeA*R)*chargeA};
}
function batteryUpdate(b,s,limits,netW,hours){
  const {voc,R,charge,discharge}=limits;
  const watts=clamp(netW,-limits.chargeW,limits.drawW);
  // Stable small root of RI² - Voc I + P = 0. Charging uses negative I.
  const batteryA=2*watts/(voc+Math.sqrt(Math.max(0,sq(voc)-4*R*watts)));
  const busV=voc-batteryA*R,cellDrawW=voc*batteryA*(watts>0?1/discharge:charge);
  const cycles=Math.abs(cellDrawW)*hours/(2*b.capacityWh);
  s.cycles=(s.cycles??0)+cycles;
  s.healthPct=Math.max(0,s.healthPct-limits.ageFactor*b.calendarFadePctPerYear*hours/(365.25*24)-
    limits.ageFactor*b.cycleFadePctPer1000*cycles/1000);
  const capacity=b.capacityWh*s.healthPct/100;
  const energy=clamp(s.energyWh-cellDrawW*hours,0,capacity);
  const batteryLossW=Math.max(0,(s.energyWh-energy)/hours-watts);
  s.energyWh=energy;s.batteryPct=capacity>0?100*(energy/capacity):0;
  return {batteryA,busV,batteryLossW,batteryW:watts,openCircuitV:voc,cellResistanceOhm:R,
    equivalentCycles:s.cycles,agingFactor:limits.ageFactor,chargeThermalCutout:!limits.canCharge,dischargeThermalCutout:!limits.canDischarge};
}

function airlessEnvironment(c,s,input,nodeIndex,parts,failed){
  const {sunlight=1,sunAngleDeg=0,sunProjection=1,altitudeKm=550}=input;
  const b=c.environment,p=c.panel;
  const flux=b.solarFluxWm2*sunlight;
  const normal=[Math.sin(s.panelDeg*RAD),0,Math.cos(s.panelDeg*RAD)];
  const cosine=clamp(input.orientation?dot(input.orientation.bodySun,normal):
    sunProjection*Math.cos((sunAngleDeg-s.pitchDeg-s.panelDeg)*RAD),-1,1);
  const radius=EARTH_KM/(EARTH_KM+altitudeKm);
  const albedo=b.albedo*flux*Math.max(0,Math.cos(sunAngleDeg*RAD)*sunProjection);
  const areaE=c.thermalNodes.map(o=>o.emissivity*o.emittingAreaM2);
  const sun=input.orientation?.bodySun??[sunProjection*Math.sin((sunAngleDeg-s.pitchDeg)*RAD),input.sunCross??0,
    sunProjection*Math.cos((sunAngleDeg-s.pitchDeg)*RAD)];
  const up=input.orientation?.bodyUp??[-Math.sin(s.pitchDeg*RAD),0,Math.cos(s.pitchDeg*RAD)];
  const heat=c.thermalNodes.map(o=>{
    const ir=o.absorptance*albedo+o.emissivity*b.earthIRWm2;
    if(!o.surfaceNormal||o.surfaceNormal==='effective')
      return o.absorptance*o.sunAreaM2*flux+o.earthAreaM2*radius*radius*ir;
    const direction=o.surfaceNormal[0]==='+'?1:-1,k='XYZ'.indexOf(o.surfaceNormal[1]);
    const incidence=clamp(direction*sun[k],0,1);
    return o.absorptance*o.sunAreaM2*flux*incidence+
      o.earthAreaM2*earthView(clamp(-direction*up[k],-1,1),radius)*ir;
  });
  const panelIndex=nodeIndex.get(parts.panel.node),node=c.thermalNodes[panelIndex];
  const facing=clamp(input.orientation?-dot(input.orientation.bodyUp,normal):-Math.cos((s.pitchDeg+s.panelDeg)*RAD),-1,1);
  const view=earthView(facing,radius)+earthView(-facing,radius);
  const irradiance=flux*(1-p.shadowPct/100)*(1-(input.blockedPct??0)/100)*p.areaM2;
  areaE[panelIndex]+=2*p.areaM2*node.emissivity;
  heat[panelIndex]+=node.absorptance*irradiance*Math.abs(cosine)+
    view*p.areaM2*(node.absorptance*albedo+node.emissivity*b.earthIRWm2);
  const efficiency=clamp(p.efficiencyPct/100*(1-(s.temperature[panelIndex]-298)*p.tempLossPctPerK/100),0,node.absorptance);
  const solarW=failed(parts.panel)?0:irradiance*Math.max(0,cosine)*efficiency;
  return {panelIndex,areaE,heat,solarW,externalW:sum(heat),panelIncidenceDeg:Math.acos(cosine)/RAD};
}

// One closed-loop pitch axis in LVLH. Internal substeps resolve rate, torque,
// saturation, attitude observations and unloading during long mission samples.
function attitudeStep(c,s,input,served,prop,thrustN,faults){
  const a=c.attitude,dt=input.dtS,command=input.safe&&input.pitchDeg!=null?input.pitchDeg:s.safe?a.safePitchDeg:(input.pitchDeg??0);
  const steps=Math.ceil(dt*Math.max(a.responseRadS*Math.max(1,a.damping)/0.35,1/a.trackerPeriodS));
  const h=dt/steps;
  const inertia=prop.inertiaKgM2[1][1];
  s.rateDegS*=s.pitchInertia/inertia;
  s.pitchInertia=inertia;
  const bodyRate=()=>s.rateDegS*RAD;
  const trackerOn=served.cpu&&!faults.has('tracker'),gyroOn=served.cpu&&!faults.has('gyro');
  const disturbance=a.disturbanceMicroNm*1e-6+thrustN*(prop.thrusterZ-prop.centerM[2]);
  let torqueSum=0,limited=false,unloaded=0;
  for(let i=0;i<steps;i++){
    const rate=gyroOn?s.rateDegS+a.gyroBiasDegHour/3600:0;
    const offset=wrap(command-s.estimatedPitchDeg);
    const target=clamp(offset*a.responseRadS/(2*Math.max(a.damping,1e-3)),-a.slewDegS,a.slewDegS);
    const requested=2*a.damping*a.responseRadS*inertia*(target-rate)*RAD;
    const max=served.wheel?a.torqueNm:0;
    const u=served.wheel&&Math.abs(s.momentumNms)>=a.wheelLimitNms*a.unloadAtPct/100?
      -Math.sign(s.momentumNms)*Math.min(Math.abs(s.momentumNms)/h,a.unloadMicroNm*1e-6):0;
    const wheel=clamp(clamp(requested-u,-max,max),(s.momentumNms-a.wheelLimitNms)/h,(s.momentumNms+a.wheelLimitNms)/h);
    s.momentumNms=clamp(s.momentumNms-wheel*h,-a.wheelLimitNms,a.wheelLimitNms);
    if(Math.abs(wheel+u-requested)>1e-10)limited=true;
    torqueSum+=wheel;unloaded+=Math.abs(u)*h;
    const start=bodyRate(),end=start+(wheel+disturbance+u)*h/inertia;
    const rotation=(start+end)*0.5*h/RAD;
    s.pitchDeg=wrap(s.pitchDeg+rotation);s.rateDegS=end/RAD;
    if(gyroOn)s.estimatedPitchDeg=wrap(s.estimatedPitchDeg+rotation+a.gyroBiasDegHour*h/3600);
    s.trackerAgeS+=h;
    if(s.trackerAgeS>=a.trackerPeriodS-1e-10){
      if(trackerOn)s.estimatedPitchDeg=wrap(s.estimatedPitchDeg+
        a.trackerGain*wrap(s.pitchDeg+a.trackerBiasDeg-s.estimatedPitchDeg));
      s.trackerAgeS=Math.max(0,s.trackerAgeS-a.trackerPeriodS);
    }
  }
  return {pitchDeg:s.pitchDeg,estimatedPitchDeg:s.estimatedPitchDeg,pitchErrorDeg:Math.abs(wrap(command-s.pitchDeg)),
    rateDegS:s.rateDegS,commandPitchDeg:command,wheelPct:100*Math.abs(s.momentumNms)/a.wheelLimitNms,
    momentumNms:s.momentumNms,wheelTorqueNm:torqueSum/steps,wheelLimited:limited,unloadedNms:unloaded,trackerOn,gyroOn};
}

// The highest-priority healthy unit in each service group is active. Identical
// backups are cold spares. Faults can name one unit, a whole role or a rail.
function selectParts(c,faults,nodeIndex,s,input){
  const requested={always:true,collect:!!input.payload&&!s.safe,transmit:!!input.downlink&&!s.safe,
    burn:!!input.burn&&!s.safe,safe:s.safe,nominal:!s.safe,navigation:input.receiver!==false};
  const inactive=o=>!requested[o.activation];
  const failed=o=>inactive(o)||faults.has(o.id)||faults.has(o.rail)||faults.has('type:'+o.type)||
    faults.has(o.type)&&!c.components.some(x=>x.id===o.type);
  const sorted=[...c.components].sort((a,b)=>a.priority-b.priority);
  const parts={},alarms=[],selected=[];
  for(const o of sorted){
    if(o.type==='auxiliary'){selected.push(o);continue;}
    if(!parts[o.type]||failed(parts[o.type])&&!failed(o))parts[o.type]=o;
  }
  for(const o of Object.values(parts))selected.push(o);
  selected.sort((a,b)=>a.priority-b.priority);
  for(const f of faults)alarms.push('Fault '+f);
  for(const o of c.thermalNodes)if(s.temperature[nodeIndex.get(o.id)]>o.maxK)alarms.push(o.id+' over temperature');
  return {parts,failed,selected,alarms,requested,inactive};
}

function allocate(c,s,input,wiring,env,limits,nodeIndex,duty,hinge){
  const {parts,failed,selected,alarms,requested,inactive}=wiring;
  const rails=new Map(c.rails.map(r=>[r.id,{capacity:r.maxA*r.voltageV,efficiency:r.efficiencyPct/100,used:0,peak:0}]));
  const busNode=nodeIndex.get(parts.bus.node);
  const command={bus:1,cpu:s.safe?0:input.cpu??0,battery:1,panel:+hinge,heater:+s.heaterOn,
    recorder:+(requested.collect||requested.transmit||(!s.safe&&input.cpu>0)),clock:1,
    receiver:+(input.receiver!==false),wheel:input.wheelDuty??1,payload:+requested.collect,downlink:+requested.transmit,
    thruster:requested.burn?duty:0};
  const served={},deviceW={},resources={};
  let demandW=0,powerW=0,deliveredW=0,exportedW=0,lostW=0,throttle=0,converterLossW=0;
  const supplyW=env.solarW+limits.drawW,dt=input.dtS??1,timers={};
  let peakSupplyW=0,inrushW=0,startDenied=0;
  for(const o of selected){
    const type=o.type,active=type==='auxiliary'?1:command[type];
    const steady=inactive(o)?0:o.idleW+(o.activeW-o.idleW)*active;
    const age=s.poweredSeconds?.[o.id]??0;
    const surge=active&&!inactive(o)&&o.startupS>age?o.startupW??0:0;
    const peak=steady+surge;
    const want=steady+(surge?surge*Math.min(1,(o.startupS-age)/dt):0);
    const rail=rails.get(o.rail),eff=rail.efficiency;
    const capacity=Math.max(0,Math.min(rail.capacity-rail.peak,(supplyW-peakSupplyW)*eff));
    const failedPart=failed(o)||failed(parts.bus)||type==='thruster'&&failed(parts.cpu);
    const actual=failedPart?0:capacity+1e-10>=peak?want:!surge&&type==='thruster'&&active?capacity:0;
    const on=!failedPart&&(actual+1e-10>=want||(type==='thruster'&&actual>o.idleW));
    if(on&&active&&o.startupS>0)timers[o.id]=Math.min(o.startupS,age+dt);
    const actualPeak=on&&surge?peak:actual;
    peakSupplyW+=actualPeak/eff;rail.peak+=actualPeak;
    if(on&&surge)inrushW+=surge/eff;
    served[type]=on;
    if(type==='thruster'&&active&&on)throttle=want>o.idleW?active*((actual-o.idleW)/(want-o.idleW)):active;
    if(!on&&surge&&!failedPart){alarms.push(o.id+' startup denied');startDenied++;}
    else if(!on&&want>0&&!failedPart)alarms.push(o.id+(rail.capacity-rail.peak<peak?' rail limit':' power shed'));
    else if(actual<want-1e-9&&!failedPart)alarms.push(o.id+' power limited');
    rail.used+=actual;
    deviceW[o.id]=actual;
    demandW+=want/eff;powerW+=actual/eff;deliveredW+=actual;
    lostW+=(want-actual)/eff;
    env.heat[nodeIndex.get(o.node)]+=actual*o.heatPct/100;
    exportedW+=actual*(1-o.heatPct/100);
  }
  // The rails account for converter heat exactly once in the common bus.
  converterLossW=powerW-deliveredW;
  env.heat[busNode]+=converterLossW;
  s.poweredSeconds=timers;
  for(const [k,r] of rails)resources[k]=r.capacity-r.peak;
  for(const k of ['receiver','payload','downlink','recorder','wheel'])served[k]&&=served.bus&&served.cpu;
  served.receiver&&=served.clock&&input.receiver!==false;
  served.payload&&=requested.collect;
  served.downlink&&=requested.transmit;
  served.heater&&=s.heaterOn;
  return {served,throttle:served.cpu?throttle:0,exportedW,metrics:{demandW,powerW,lostW,converterLossW,deviceW,railMarginW:resources,peakSupplyW,inrushW,startDenied,
    servedPct:demandW===0?100:100*powerW/demandW}};
}

// Isothermal pressure-fed tank. Full chamber pressure until ullage pressure
// falls below the regulator set point. Substep duty is further limited by
// available propellant and the electrical budget before applying the rocket law.
function tank(c,s,dt){
  const f=c.propulsion;
  const emptyL=f.tankVolumeL-f.propellantKg/f.fluidKgPerL;
  const tankBar=f.initialBar*emptyL/(f.tankVolumeL-s.propellantKg/f.fluidKgPerL);
  const exhaust=G0*f.ispS,pressure=f.regulatedBar>0?Math.min(1,tankBar/f.regulatedBar):1;
  const capacity=f.thrustN*pressure;
  const duty=capacity>0?Math.min(1,s.propellantKg*exhaust/(capacity*dt)):0;
  return {exhaust,tankBar,duty,capacity};
}

// One interval [tS,tS+dtS). Flows are average rates over that interval. State
// readings and the physical panel transform apply at the end of the interval.
// Inputs from the orbit / planner are piecewise constant. Split at events.
export function stepVehicle(c,s,input={}){
  const dt=input.dtS??1;
  finite(dt,'vehicle time step',Number.EPSILON);
  finite(input.sunlight??1,'sunlight fraction',0,1);
  finite(input.sunProjection??1,'Sun projection',0,1);
  finite(input.blockedPct??0,'panel blockage',0,100);
  finite(input.altitudeKm??550,'altitude',0);
  finite(input.cpu??0,'CPU utilization',0,1);
  finite(input.pitchDeg??0,'commanded pitch',-Infinity);
  finite(input.sunAngleDeg??0,'Sun direction',-Infinity);
  const hours=dt/3600,initial=s.energyWh,b=c.battery,p=c.panel;
  const faults=new Set(input.faults??[]);
  const idx=new Map(c.thermalNodes.map((o,i)=>[o.id,i]));
  s.lowCharge=s.batteryPct<=b.reservePct||!!s.lowCharge&&s.batteryPct<b.resumePct;
  s.safe=!!input.safe||s.lowCharge;
  const full=c.dynamics?.threeAxis,initialPanelDeg=s.panelDeg,initialFuel=s.propellantKg;
  const initialInstall=full?vehicleProperties(c,s):null;
  if(full){
    const orientation=startAttitude(c,s,input.orbit??input);
    input={...input,initialPanelDeg,orientation,orbit:input.orbit??input,
      wheelDuty:wheelLoadFraction(c,s,input,initialInstall)};
  }
  const wiring=selectParts(c,faults,idx,s,input);
  const {parts,alarms,failed}=wiring;
  const cell=idx.get(parts.battery.node);
  if(s.lowCharge)alarms.push('Low battery reserve');
  s.heaterOn=s.temperature[cell]<=b.heaterOnK||s.heaterOn&&s.temperature[cell]<b.heaterOffK;
  const supply=batteryLimits(b,s,hours,!failed(parts.battery),s.temperature[cell]);
  if(!supply.canCharge)alarms.push('Charge temperature cutout');
  if(!supply.canDischarge)alarms.push('Discharge temperature cutout');
  const env=airlessEnvironment(c,s,input,idx,parts,failed);
  const sunBody=input.orientation?.bodySun;
  const target=p.tracking==='fixed'?p.fixedDeg:p.tracking==='sun'&&(input.sunlight??1)>0&&
    (sunBody?Math.hypot(sunBody[0],sunBody[2]):input.sunProjection??1)>1e-12?
    clamp(sunBody?Math.atan2(sunBody[0],sunBody[2])/RAD:wrap((input.sunAngleDeg??0)-s.pitchDeg),-Math.min(p.travelDeg,p.sunNegativeDeg??180),Math.min(p.travelDeg,p.sunPositiveDeg??180)):s.panelDeg;
  const hinge=target!==s.panelDeg&&p.rateDegS>0&&!faults.has('hinge');
  const feed=tank(c,s,dt);
  if(input.burn&&!s.safe&&!feed.duty)alarms.push('No thrust available');
  const {served,throttle,exportedW,metrics}=allocate(c,s,input,wiring,env,supply,idx,feed.duty,hinge);
  const {powerW,lostW}=metrics;
  const battery=batteryUpdate(b,s,supply,powerW-env.solarW,hours);
  const curtailedW=Math.max(0,env.solarW+battery.batteryW-powerW);
  const balanceW=env.solarW-curtailedW-powerW-battery.batteryLossW-(s.energyWh-initial)/hours;
  env.heat[cell]+=battery.batteryLossW;
  env.heat[env.panelIndex]-=env.solarW-curtailedW;
  const heat=solveHeatNetwork(s.temperature,c.thermalNodes.map(o=>o.capacityJPerK),
    c.thermalLinks.map(o=>[idx.get(o.from),idx.get(o.to),o.conductanceWPerK]),env.areaE,c.environment.backgroundK,env.heat,dt);
  s.temperature=heat.T;
  const thermalBalanceW=env.externalW-heat.radiatedW-exportedW-heat.storedHeatW-(s.energyWh-initial)/hours;
  if(hinge&&served.panel)s.panelDeg+=clamp(target-s.panelDeg,-p.rateDegS*dt,p.rateDegS*dt);

  const usedKg=Math.min(s.propellantKg,feed.capacity*throttle*dt/feed.exhaust);
  const impulseNs=usedKg*feed.exhaust,thrustN=impulseNs/dt;
  const deltaVMps=-feed.exhaust*Math.log1p(-usedKg/s.massKg);
  s.propellantKg-=usedKg;
  s.totalImpulseNs+=impulseNs;s.totalDeltaVMps+=deltaVMps;
  const prop=vehicleProperties(c,s);s.massKg=prop.massKg;
  const installAt=f=>s.panelDeg===initialPanelDeg&&usedKg===0?prop:vehicleProperties(c,{
    panelDeg:initialPanelDeg+(s.panelDeg-initialPanelDeg)*f,propellantKg:initialFuel-usedKg*f});
  const adcs=full?advanceAttitude(c,s,{...input,dtS:dt},served,initialInstall,prop,installAt,thrustN,faults):
    attitudeStep(c,s,{...input,dtS:dt},served,{...prop,thrusterZ:parts.thruster.zM},thrustN,faults);
  if(prop.panelConflict)alarms.push('Panel clearance');
  if(adcs.wheelLimited)alarms.push('Wheel authority limited');
  const thermMarginK=Math.min(...c.thermalNodes.map((o,i)=>o.maxK-s.temperature[i]));
  if(thermMarginK<0)alarms.push('Thermal limit');
  s.tS=(input.tS??s.tS)+dt;
  s.solarWh+=env.solarW*hours;s.usedWh+=powerW*hours;s.lostWh+=lostW*hours;
  s.curtailedWh+=curtailedW*hours;s.batteryLossWh+=battery.batteryLossW*hours;
  const temperature=key=>s.temperature[idx.get(parts[key].node)];
  return {...metrics,...battery,...prop,...adcs,
    tS:s.tS,solarW:env.solarW,blockedPct:input.blockedPct??0,curtailedW,balanceW,thermalBalanceW,thermalMarginK:thermMarginK,
    solarWh:s.solarWh,usedWh:s.usedWh,lostWh:s.lostWh,curtailedWh:s.curtailedWh,batteryLossWh:s.batteryLossWh,
    batteryPct:s.batteryPct,healthPct:s.healthPct,energyWh:s.energyWh,panelDeg:s.panelDeg,panelIncidenceDeg:env.panelIncidenceDeg,
    temperatureK:temperature('payload'),busK:temperature('bus'),batteryK:temperature('battery'),panelK:temperature('panel'),
    clockK:temperature('clock'),nodeK:Object.fromEntries(c.thermalNodes.map((o,i)=>[o.id,s.temperature[i]])),
    thrustN,impulseNs,deltaVMps,tankBar:feed.tankBar,burnOn:thrustN>0,
    cpuOn:served.cpu,clockOn:served.clock,receiverOn:served.receiver,payloadOn:served.payload,downlinkOn:served.downlink,
    recorderOn:served.recorder,heaterOn:served.heater,lowCharge:s.lowCharge,safe:s.safe,
    degraded:alarms.length>0,alarm:alarms.join(' · ')};
}
