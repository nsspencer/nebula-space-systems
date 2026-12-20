// Program engineering for the integrated mission. All calculations are
// deterministic and synchronous so the browser worker can replay a baseline.
import {localSha256} from './local-sha256.mjs';
import {engineeringOrigin} from './engineering-settings.mjs';

export const programChoices={
  statistic:['summary','min','max','mean','rms','p95','p99','first','last','truePct','sum',
    'timeWeightedMean','timeWeightedRms','timeWeightedTruePct','integral'],
  operator:['atLeast','atMost'],
  method:['analysis','test','inspection','demonstration'],
  likelihood:['assumed','series','parallel'],
  covariance:['absent','assumed','provided'],
  disposition:['open','accepted','closed']
};
const engine='program-v1';
const dayS=86400, yearS=365.25*dayS, rad=Math.PI/180;
const check=(v,m)=>{if(!v)throw Error(m);};
const finite=Number.isFinite;
const numeric=v=>typeof v==='boolean'?Number(v):finite(v)?v:null;
const sum=(rows,pick)=>rows.reduce((s,r)=>s+pick(r),0);
const words=v=>v.trim().split(/[,\s]+/).filter(Boolean);
const clone=v=>structuredClone(v);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const sorted=v=>Array.isArray(v)?v.map(sorted):object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
const stable=v=>JSON.stringify(sorted(v));
const sha=v=>localSha256(new TextEncoder().encode(stable(v)));
const recordMap=rows=>new Map(rows.map(r=>[r.id,r]));
const common=(id,name,metric,operator,limit,units,statistic='summary')=>
  ({id,name,metric,statistic,operator,limit,units,mode:'',startS:0,endS:0,minValidPct:100});
const req=(id,name,metric,operator,limit,units,owner,parent='',dependsOn='')=>({
  ...common(id,name,metric,operator,limit,units),parent,owner,allocation:'Spacecraft',method:'analysis',
  dependsOn,reference:'',reviewer:'',evidenceValue:0,evidenceRevision:'',waiver:''
});
const budget=(id,name,metric,operator,limit,units,statistic='summary',growthPct=0,reserve=0,uncertainty=0,limitFrom='')=>({
  ...common(id,name,metric,operator,limit,units,statistic),limitFrom,growthPct,reserve,uncertainty
});
export const decisionDefaults=()=>({minimumPassPct:100,minimumLowerPct:0,minimumDraws:1,maxIntervalWidthPct:100,tailPct:5,ranking:'mean'});
// The physical pass boundary remains in force if a user tightens a limit,
// deletes a row or imports a workspace saved before gates were introduced.
const gate=(id,name,metric,units,limit=0,operator='atLeast')=>({
  ...common(id,name,metric,operator,limit,units),waiver:'',reviewer:'',evidenceRevision:''
});
const hardGates=()=>[
  gate('MOUNT','Launch mounting stress','minStressMarginMpa','MPa'),
  gate('LOAD','Launch response','minLaunchMarginG','g'),
  gate('DEPLOY','Panel deployment','deploymentPass','1',1),
  gate('EMC','Coupled interference','minEmcMarginDb','dB'),
  gate('TID','Component dose','minDoseMarginKrad','krad'),
  gate('CHARGE','Charging','chargeMarginV','V'),
  gate('HOT','Installed thermal nodes','minNodeMarginK','K'),
  gate('RAIL','Power rail headroom','minRailMarginW','W'),
  gate('TEST','Failed procedures','procedureFail','1',0,'atMost'),
  gate('TESTDATA','Unverified procedures','procedureUnknown','1',0,'atMost'),
  gate('TRACE','Unresolved failure modes','unresolvedModes','1',0,'atMost')
];

// Placeholder costs, component hazards and atmospheric settings are scenario
// assumptions. They are deliberately editable and never labeled as observations.
export function programDefaults(){
  return {
    gates:hardGates(),
    failureModes:[
      {id:'FM1',name:'Timing reference unavailable',part:'clock',requirementId:'CLK-01',riskId:'R2',
        modeSharePct:60,detectionPct:95,recoveryPct:65,severity:4,
        effect:'Time stamps drift during holdover',controls:'Monitor clock innovations and reacquire timing'},
      {id:'FM2',name:'Processing unavailable',part:'cpu',requirementId:'SYS-01',riskId:'',
        modeSharePct:25,detectionPct:90,recoveryPct:75,severity:3,
        effect:'Queued products miss their deadlines',controls:'Watchdog and restart'}
    ],
    requirements:[
      req('SYS-01','Deliver requests by deadline','onTimePct','atLeast',80,'%','Mission'),
      req('NAV-01','GNSS fix availability','availabilityPct','atLeast',95,'%','Navigation','SYS-01'),
      req('CLK-01','Clock error p95','clockP95Ns','atMost',100,'ns','Timing','NAV-01'),
      req('EPS-01','Battery floor','minBatteryPct','atLeast',20,'%','Power'),
      req('THM-01','Maximum temperature','peakTemperatureK','atMost',325,'K','Thermal'),
      req('MASS-01','Launch mass','initialMassKg','atMost',30,'kg','Integration','','vehicle operations.structure.harnessKg'),
      req('COST-01','Life cycle funding','programCostUsd','atMost',5000000,'USD','Program','','vehicle program.cost program.work program.risks operations.environment.designYears operations.structure.harnessKg'),
      req('OPS-01','Disposal reserve','disposalMarginMps','atLeast',0,'m/s','Operations')
    ],
    budgets:[
      budget('MASS','Wet mass','initialMassKg','atMost',30,'kg','summary',5,1),
      budget('EPS','Peak bus load','powerW','atMost',150,'W','max',10),
      budget('STOR','Recorder peak','peakStorageMB','atMost',512,'MB','summary',0,0,0,'operations.processing.recorderMB'),
      budget('THERM','Hot case','temperatureK','atMost',325,'K','max',0,3,2),
      budget('CPU','Processor occupancy','cpuPct','atMost',100,'%','max',0,5),
      budget('PROP','Fuel remaining','propellantKg','atLeast',0,'kg','last',0,.1),
      budget('TIME','Timing error','clockP95Ns','atMost',100,'ns','summary',0,5,2)
    ],
    cost:{spacecraft:1,replacements:0,launches:1,launchUsd:350000,launchPerKgUsd:6000,
      unitIntegrationUsd:120000,operationsYearUsd:175000,reservePct:15},
    work:[
      {id:'design',name:'Design baseline',after:'',optimisticDays:30,likelyDays:45,pessimisticDays:75,costUsd:220000},
      {id:'parts',name:'Parts procurement',after:'design',optimisticDays:60,likelyDays:90,pessimisticDays:180,costUsd:45000},
      {id:'software',name:'Software verification',after:'design',optimisticDays:80,likelyDays:100,pessimisticDays:120,costUsd:160000},
      {id:'test',name:'Integration and test',after:'parts software',optimisticDays:20,likelyDays:48,pessimisticDays:85,costUsd:135000}
    ],
    risks:[
      {id:'R1',name:'Delivery slip',owner:'Supply',likelihood:'assumed',parts:'',probabilityPct:15,
        commonCausePct:0,impactUsd:90000,impactDays:35,mitigation:'Second supplier',reductionPct:40},
      {id:'R2',name:'Shared clock loss',owner:'Avionics',likelihood:'series',parts:'clock',probabilityPct:0,
        commonCausePct:0,impactUsd:180000,impactDays:10,mitigation:'Contingency timing mode',reductionPct:20}
    ],
    reviews:[{id:'REV1',subject:'SYS-01',reviewer:'Systems',disposition:'open',comment:'Verify on-time delivery during an outage.'}],
    life:{dragAreaM2:.06,dragCoefficient:2.2,densityKgM3:2e-13,referenceKm:550,scaleHeightKm:62,
      densityFactor:2,decayFloorKm:150,modelCeilingKm:900,disposalPerigeeKm:140,stationkeepingMpsYear:1,reserveMps:3},
    encounters:[{id:'Demo',source:'Synthetic linear encounter',normalM:30000,normalRateMps:-3000,
      missXM:0,missYM:10,windowS:60,hardBodyM:5,covariance:'assumed',sigmaXM:25,sigmaYM:50,correlation:0}],
    lunar:{enabled:false,altitudeKm:100,inclinationDeg:90,nodeDeg:0,siteLatitudeDeg:0,siteLongitudeDeg:0,
      minimumElevationDeg:5,sunBetaDeg:10,earthDistanceKm:384400}
  };
}

function graphOrder(rows,links,label){
  const map=recordMap(rows),visited=new Set(),pending=new Set(),ordered=[];
  function visit(id){
    if(visited.has(id))return;
    check(map.has(id),label+' references missing ID '+id+'.');
    check(!pending.has(id),label+' includes a circular reference at '+id+'.');
    pending.add(id);
    const r=map.get(id);
    for(const dep of links(r))visit(dep);
    pending.delete(id);visited.add(id);ordered.push(r);
  }
  for(const row of rows)visit(row.id);
  return ordered;
}

export function validateProgram(p){
  check(object(p),'Enter a mission program.');
  const defaults=programDefaults();
  for(const key of Object.keys(p))check(Object.hasOwn(defaults,key),'Unsupported program section '+key+'.');
  for(const [key,base] of Object.entries(defaults)){
    if((key==='gates'||key==='failureModes')&&p[key]===undefined)continue;
    const list=Array.isArray(base),example=list?base[0]:base;
    check(list?Array.isArray(p[key]):object(p[key]),'Check program section '+key+'.');
    const ids=new Set();
    for(const row of list?p[key]:[p[key]]){
      check(object(row),'Check '+key+' inputs.');
      for(const k of Object.keys(row))check(Object.hasOwn(example,k),'Unsupported '+key+' field '+k+'.');
      for(const [k,def] of Object.entries(example)){
        const v=row[k],field=key+' '+(row.id??'')+' '+k;
        if(k==='limitFrom'&&v===undefined)continue;
        check(typeof v===typeof def,'Complete '+field+'.');
        if(typeof v==='number'){
          check(finite(v),'Enter a finite '+field+'.');
          if(!['limit','evidenceValue','normalM','normalRateMps','missXM','missYM','correlation',
            'siteLatitudeDeg','siteLongitudeDeg','nodeDeg','sunBetaDeg'].includes(k))check(v>=0,field+' must be nonnegative.');
          if(k.endsWith('Pct')&&k!=='growthPct')check(v<=100,field+' cannot exceed 100%.');
        }
        if(Object.hasOwn(programChoices,k))check(programChoices[k].includes(v),'Choose a valid '+field+'.');
      }
      if(list){
        check(/^[\p{L}\d_-]+$/u.test(row.id)&&!ids.has(row.id),'Use unique, nonblank '+key+' IDs with letters, numbers, hyphens or underscores.');
        ids.add(row.id);
      }
      if('name' in row)check(row.name.trim(),'Name '+key+' '+row.id+'.');
      if('metric' in row){
        check(row.metric.trim()&&row.units.trim(),'Choose a metric and units for '+row.id+'.');
        check(!row.endS||row.endS>=row.startS,'End must follow start for '+row.id+'.');
        check(row.statistic!=='summary'||(!row.mode.trim()&&!row.endS&&!row.startS),
          'Use a sample statistic to filter '+row.id+' by time or mode.');
      }
      if(key==='requirements'||key==='gates'){
        if(key==='requirements')check(row.owner.trim()&&row.allocation.trim(),'Enter an owner and allocation for '+row.id+'.');
        check(!row.waiver.trim()||row.reviewer.trim(),'Name the reviewer of the waiver for '+row.id+'.');
      }
      if(key==='failureModes'){
        check(row.part.trim()&&row.effect.trim()&&row.controls.trim(),'Enter a part, consequence and controls for '+row.id+'.');
        check(Number.isInteger(row.severity)&&row.severity>=1&&row.severity<=5,'Use severity 1–5 for '+row.id+'.');
      }
      if(key==='work')check(row.optimisticDays<=row.likelyDays&&row.likelyDays<=row.pessimisticDays,
        'Order optimistic, likely and pessimistic days for '+row.id+'.');
      if(key==='risks'&&row.likelihood!=='assumed'){
        const parts=words(row.parts);
        check(parts.length&&new Set(parts).size===parts.length,'Give '+row.id+' distinct component IDs.');
      }
      if(key==='encounters'){
        check(row.hardBodyM>0&&row.windowS>0,'Use positive hard-body radius and horizon for '+row.id+'.');
        if(row.covariance!=='absent')check(row.sigmaXM>0&&row.sigmaYM>0&&Math.abs(row.correlation)<1,
          'Use a positive-definite encounter covariance for '+row.id+'.');
      }
    }
  }
  const shares=new Map();
  for(const row of p.failureModes??[]){
    const n=(shares.get(row.part)??0)+row.modeSharePct;
    check(n<=100+1e-9,'Failure mode shares exceed 100% for '+row.part+'.');
    shares.set(row.part,n);
  }
  graphOrder(p.requirements,r=>r.parent?[r.parent]:[],'Requirement hierarchy');
  graphOrder(p.work,r=>words(r.after),'Work schedule');
  check([p.cost.spacecraft,p.cost.launches,p.cost.replacements].every(Number.isSafeInteger)&&p.cost.spacecraft>0&&p.cost.launches>0,
    'Use whole vehicle and launch counts and at least one spacecraft and launch.');
  const a=p.life;
  check(a.dragAreaM2>0&&a.dragCoefficient>0&&a.densityKgM3>0&&a.scaleHeightKm>0&&a.densityFactor>=1&&a.modelCeilingKm>a.decayFloorKm,
    'Check mission life, drag inputs and density bounds. Use a density factor of at least one.');
  const b=p.lunar;
  check(b.altitudeKm>0&&b.earthDistanceKm>b.altitudeKm+1737.4&&b.inclinationDeg<=180&&b.minimumElevationDeg<=90&&
    Math.abs(b.siteLatitudeDeg)<=90&&Math.abs(b.siteLongitudeDeg)<=180&&Math.abs(b.sunBetaDeg)<=90,'Check lunar orbit and station settings.');
  return p;
}

// Margin is positive in the safe direction. Reserve uses the quantity's
// own unit and growth is a percentage of the magnitude of the current value.
const unitSuffix=[['Mps','m/s'],['MBps','MB/s'],['Pct','%'],['Usd','USD'],['Ns','ns'],['Wh','Wh'],['MB','MB'],['Kg','kg'],
  ['Km','km'],['Days','d'],['Krad','krad'],['Mpa','MPa'],['Db','dB'],['W','W'],['K','K'],['S','s']];
const exactUnits={impulseNs:'N·s',minLaunchMarginG:'g',chargeMarginV:'V',deploymentPass:'1',procedureFail:'1',
  procedureUnknown:'1',unresolvedModes:'1',thrustN:'N',fix:'1'};
function readStatistic(q,metrics,samples,inputs){
  const {metric,statistic,startS,endS}=q;
  const key=metric.trim(),at=(r,k)=>Object.hasOwn(r,k)?numeric(r[k]):null;
  const timed=statistic.startsWith('timeWeighted')||statistic==='integral';
  let value=null,tS=null,n=0,total=0,validS=0,totalS=0,badTime=false;
  if(statistic==='summary'){
    value=at(metrics,key);total=1;n=value==null?0:1;
  }else{
    let accum=0,arr=statistic==='p95'||statistic==='p99'?[]:null;
    const mode=q.mode.trim().toLowerCase();
    for(const s of (samples.channel?.(key)??samples)){
      if(mode&&String(s.mode).toLowerCase()!==mode)continue;
      let dt=1;
      if(timed){
        if(!finite(s.tS)||!finite(s.dtS)||s.dtS<=0){badTime=true;continue;}
        dt=Math.min(s.tS+s.dtS,endS||Infinity)-Math.max(s.tS,startS);
        if(dt<=0)continue;
        totalS+=dt;
      }else if(s.tS<startS||(endS&&s.tS>endS))continue;
      total++;
      const v=at(s,key);if(v===null)continue;
      n++;
      if(timed){
        validS+=dt;
        accum+=dt*(statistic==='timeWeightedTruePct'?100*Number(v!==0):statistic==='timeWeightedRms'?v*v:v);
      }else if(arr)arr.push([v,s.tS]);
      else if(['min','max','first','last'].includes(statistic)){
        if(n===1||statistic==='last'||(statistic==='max'&&v>value)||(statistic==='min'&&v<value)){
          value=v;tS=s.tS;
        }
      }else accum+=statistic==='truePct'?100*Number(v!==0):statistic==='rms'?v*v:v;
    }
    if(n&&arr){
      arr.sort((a,b)=>a[0]-b[0]);
      [value,tS]=arr[Math.ceil(n*(statistic==='p95'?.95:.99))-1];
    }else if(n&&timed)value=statistic==='integral'?accum:statistic==='timeWeightedRms'?Math.sqrt(accum/validS):accum/validS;
    else if(n&&value==null)value=statistic==='sum'?accum:statistic==='rms'?Math.sqrt(accum/n):accum/n;
  }
  const validPct=total?100*(timed?validS/totalS:n/total):0;
  const calc=key.startsWith('calc_')?inputs.calculations?.find(r=>r.enabled&&'calc_'+r.id===key):null;
  const custom=calc&&statistic==='summary'?(calc.reducer==='true duration'?'s':calc.reducer==='true fraction'?'1':calc.units):calc?.units;
  let expected=['truePct','timeWeightedTruePct'].includes(statistic)?'%':custom??(Object.hasOwn(exactUnits,key)?exactUnits[key]:
    key.startsWith('nodeK_')?'K':key.startsWith('deviceW_')||key.startsWith('railMarginW_')?'W':
    unitSuffix.find(([k])=>key.endsWith(k))?.[1]);
  if(statistic==='integral'&&expected){
    const units=q.units.trim().toLowerCase();
    if(expected==='W'&&units==='wh'){if(value!=null)value/=3600;expected='Wh';}
    else if(expected==='W'&&units==='j')expected='J';
    else expected=expected==='1'?'s':expected.endsWith('/s')?expected.slice(0,-2):expected+'·s';
  }
  let issue='';
  if(expected&&q.units.trim().toLowerCase()!==expected.toLowerCase())issue='Use '+expected+' for '+key+'.';
  else if(badTime)issue='A selected sample lacks a finite start or positive duration.';
  else if(!total)issue='No samples match the selection.';
  else if(!finite(value))issue='No finite '+key+' value.';
  else if(validPct+1e-10<q.minValidPct)issue=timed?'Too little valid time.':'Too few valid samples.';
  return {value:finite(value)?value:null,tS,valid:n,total,validPct,validS:timed?validS:null,totalS:timed?totalS:null,issue};
}

function marginFor(q,value){
  if(!finite(value))return null;
  const adverse=Math.abs(value)*(q.growthPct??0)/100+(q.uncertainty??0)+(q.reserve??0);
  return (q.operator==='atMost'?q.limit-value:value-q.limit)-adverse;
}
const verdict=(issue,margin)=>issue||margin==null?'unknown':margin<0?'fail':'pass';

function activities(work){
  const order=graphOrder(work,r=>words(r.after),'Work schedule');
  const placed=new Map();
  let finish=0;
  for(const task of order){
    const start=words(task.after).reduce((s,p)=>Math.max(s,placed.get(p).finishDays),0);
    const days=(task.optimisticDays+4*task.likelyDays+task.pessimisticDays)/6;
    const r={id:task.id,name:task.name,after:task.after,startDays:start,expectedDays:days,
      finishDays:start+days,sdDays:(task.pessimisticDays-task.optimisticDays)/6,costUsd:task.costUsd};
    finish=Math.max(finish,r.finishDays);placed.set(task.id,r);
  }
  for(const task of [...order].reverse()){
    const r=placed.get(task.id);
    r.latestFinishDays??=finish;
    r.slackDays=Math.max(0,r.latestFinishDays-r.finishDays);
    r.critical=r.slackDays<1e-8;
    for(const p of words(task.after)){
      const dep=placed.get(p);
      dep.latestFinishDays=Math.min(dep.latestFinishDays??finish,r.latestFinishDays-r.expectedDays);
    }
  }
  return {schedule:[...placed.values()],programDays:finish};
}

function programEconomics(p,components,metrics){
  const {work,cost:c,life}=p,inventory=recordMap(components);
  check(inventory.size===components.length,'A physical component can only appear once in program budgets.');
  const {schedule,programDays}=activities(work);
  const risks=p.risks.map(r=>{
    let likelihoodPct=r.probabilityPct,reason='';
    if(r.likelihood!=='assumed'){
      const items=words(r.parts).map(id=>inventory.get(id));
      if(!items.every(part=>finite(part?.mtbfHours)&&part.mtbfHours>0)){
        likelihoodPct=null;reason='Missing component or MTBF.';
      }else{
        const hours=life.years*yearS/3600;
        const failed=r.likelihood==='series'?-Math.expm1(-sum(items,d=>hours/d.mtbfHours)):
          items.reduce((proba,d)=>proba*(-Math.expm1(-hours/d.mtbfHours)),1);
        likelihoodPct=r.commonCausePct+(100-r.commonCausePct)*failed;
      }
    }
    const residualPct=likelihoodPct==null?null:likelihoodPct*(1-r.reductionPct/100);
    return {id:r.id,name:r.name,owner:r.owner,source:r.likelihood,parts:r.parts,likelihoodPct,residualPct,
      expectedUsd:residualPct==null?null:residualPct/100*r.impactUsd,
      expectedDays:residualPct==null?null:residualPct/100*r.impactDays,
      mitigation:r.mitigation,reason};
  });
  const priced=components.length&&components.every(r=>finite(r.costUsd)&&r.costUsd>=0);
  const units=c.spacecraft+c.replacements;
  const hardwareUsd=priced?sum(components,r=>r.costUsd)*units:null;
  const launchUsd=finite(metrics.initialMassKg)?c.launchUsd*c.launches+c.launchPerKgUsd*metrics.initialMassKg*units:null;
  const integrationUsd=c.unitIntegrationUsd*units,operationsUsd=life.years*c.operationsYearUsd;
  const developmentUsd=sum(work,t=>t.costUsd);
  const riskUsd=risks.every(r=>finite(r.expectedUsd))?sum(risks,r=>r.expectedUsd):null;
  const networkLifeUsd=metrics.groundCostUsd>0&&metrics.durationS>0?metrics.groundCostUsd*life.years*yearS/metrics.durationS:0;
  const baseUsd=finite(hardwareUsd)&&finite(launchUsd)?hardwareUsd+integrationUsd+operationsUsd+developmentUsd+launchUsd+networkLifeUsd:null;
  const programCostUsd=finite(baseUsd)&&finite(riskUsd)?baseUsd*(1+c.reservePct/100)+riskUsd:null;
  return {schedule,risks,metrics:{hardwareUsd,integrationUsd,operationsUsd,developmentUsd,launchUsd,...(networkLifeUsd?{networkLifeUsd}:{}),
    reserveUsd:baseUsd==null?null:baseUsd*c.reservePct/100,riskUsd,programDays,programCostUsd}};
}

// A screening integral for circular drag decay. Specific orbital energy gives
// da/dt = -Cd A rho sqrt(mu a)/m. Integrating dt from the lower altitude avoids
// treating the density at injection as constant over the whole descent.
const earthMu=3.98600435507e14,earthKm=6378.137;
const legendre=[
  [.09501250983763744,.1894506104550685],[.2816035507792589,.1826034150449236],
  [.4580167776572274,.16915651939500254],[.6178762444026438,.14959598881657674],
  [.755404408355003,.12462897125553387],[.8656312023878318,.09515851168249278],
  [.9445750230732326,.06225352393864789],[.9894009349916499,.02715245941175409]
];
function integrate(f,a,b){
  let result=0;
  const mid=(b+a)/2,scale=(b-a)/2;
  for(const [x,w] of legendre)result+=w*(f(mid-scale*x)+f(mid+scale*x));
  return result*scale;
}
function missionLife(c,m,ispS){
  const alt=m.altitudeKm,mass=m.finalMassKg,fuel=m.propellantKg;
  const a=(earthKm+alt)*1000,target=(earthKm+c.disposalPerigeeKm)*1000;
  const earth=finite(alt)&&alt>0,validMass=finite(mass)&&mass>0;
  const disposalMps=earth?Math.max(0,Math.sqrt(earthMu/a)*(1-Math.sqrt(2*target/(a+target)))):null;
  const availableMps=validMass&&finite(fuel)&&fuel>=0&&fuel<mass&&finite(ispS)&&ispS>0?
    -ispS*9.80665*Math.log1p(-fuel/mass):null;
  const disposalMarginMps=availableMps!=null&&disposalMps!=null?
    availableMps-disposalMps-c.stationkeepingMpsYear*c.years-c.reserveMps:null;
  let decayYears=null;
  if(earth&&validMass&&alt<=c.modelCeilingKm&&alt>=c.decayFloorKm){
    const rho=c.densityKgM3*Math.exp((c.referenceKm-alt)/c.scaleHeightKm);
    const decay=integrate(u=>Math.exp(-u)/Math.sqrt(earthMu*(a-1000*c.scaleHeightKm*u)),
      0,Math.min(40,(alt-c.decayFloorKm)/c.scaleHeightKm))*1000*c.scaleHeightKm*mass/(rho*c.dragCoefficient*c.dragAreaM2*yearS);
    if(finite(decay)&&finite(rho)&&rho>0)decayYears=decay;
  }
  return {availableMps,disposalMps,disposalMarginMps,decayYears,
    fastDecayYears:decayYears==null?null:decayYears/c.densityFactor,
    slowDecayYears:decayYears==null?null:decayYears*c.densityFactor};
}

// A short straight pass specified in its encounter frame. X and Y span the
// miss plane and the normal coordinate has the full relative velocity. Input
// covariance is the combined relative position covariance at closest approach.
// Integrate the Gaussian inside a disk by conditional 1-D quadrature. Splitting
// the domain at the means and standard deviations resolves narrow ellipses.
const gaussian=z=>Math.exp(-.5*z*z)/Math.sqrt(2*Math.PI);
function normalArea(a,b){
  a=Math.max(-12,a);b=Math.min(12,b);
  if(a>=b)return 0;
  let area=0;
  for(let l=a;l<b;l+=3)area+=integrate(gaussian,l,Math.min(b,l+3));
  return area;
}
export function encounterRisk(e){
  const {missXM:x,missYM:y,normalM:z,normalRateMps:v,hardBodyM:r,windowS:h}=e;
  const t=v===0?0:Math.max(0,Math.min(h,-z/v));
  const row={id:e.id,source:e.source,closestS:t,missM:Math.hypot(x,y,z+v*t),covariance:e.covariance,probability:null};
  if(!v||-z/v<0||-z/v>h)return {...row,reason:'Closest plane crossing outside window or no relative motion.'};
  if(e.covariance==='absent')return {...row,reason:'Covariance unavailable.'};
  const {sigmaXM:sx,sigmaYM:sy,correlation:c}=e;
  check(sx>0&&sy>0&&Math.abs(c)<1&&r>0,'Invalid encounter uncertainty.');
  const residual=sy*Math.sqrt((1-c)*(1+c));
  // Conditional center y + c sy (X-x)/sx. Its intersections with disk
  // boundaries and nearby uncertainty bands partition the angular integral.
  const cuts=[-Math.PI/2,Math.PI/2],slope=c*sy/sx;
  const addCut=X=>{if(Math.abs(X)<r)cuts.push(Math.asin(X/r));};
  for(let k=-12;k<=12;k+=2){
    addCut(x+k*sx);
    const intercept=y-slope*x+k*residual,den=1+slope*slope;
    const gap=den*r*r-intercept*intercept;
    if(gap>=0)for(const sign of [-1,1])addCut((-intercept*slope+sign*Math.sqrt(gap))/den);
  }
  const strip=angle=>{
    const X=r*Math.sin(angle),Y=r*Math.cos(angle),u=(X-x)/sx;
    if(Math.abs(u)>12)return 0;
    const center=y+c*sy*u;
    return Y*gaussian(u)/sx*normalArea((-Y-center)/residual,(Y-center)/residual);
  };
  cuts.sort((a,b)=>a-b);
  let probability=0;
  for(let i=1;i<cuts.length;i++)if(cuts[i]>cuts[i-1])probability+=integrate(strip,cuts[i-1],cuts[i]);
  if(!finite(probability)||probability<1e-25||probability>1+1e-8)
    return {...row,reason:'Outside screening resolution.'};
  return {...row,probability:Math.min(1,probability),reason:'Short, rectilinear encounter estimate.'};
}

// Static spherical station, circular orbit and parallel sunlight. Geometry is
// stated in a Moon-centered frame with a frozen site for this revolution.
export function lunarScreen(b){
  const radius=1737.4,a=radius+b.altitudeKm,n=Math.sqrt(4902.800118/a**3);
  const phi=b.siteLatitudeDeg*rad,delta=(b.siteLongitudeDeg-b.nodeDeg)*rad,i=b.inclinationDeg*rad;
  const normal=Math.cos(i)*Math.sin(phi)-Math.sin(i)*Math.cos(phi)*Math.sin(delta);
  const elev=b.minimumElevationDeg*rad;
  const maxArc=Math.acos(radius/a*Math.cos(elev))-elev;
  const cosLat=Math.sqrt(Math.max(0,1-normal**2));
  const halfPass=cosLat>0?Math.acos(Math.min(1,Math.cos(maxArc)/cosLat)):0;
  const shadow=Math.acos(Math.min(1,Math.sqrt(1-(radius/a)**2)/Math.cos(b.sunBetaDeg*rad)));
  const d=b.earthDistanceKm;
  return {lunarPeriodS:2*Math.PI/n,lunarSpeedMps:a*n*1000,lunarVisibleS:2*halfPass/n,lunarEclipseS:2*shadow/n,
    lunarPeakElevationDeg:Math.atan2(a*cosLat-radius,a*Math.abs(normal))/rad,
    lunarMaxTideMps2:1000*earthMu/1e9*(1/(d-a)**2-1/d**2)};
}

function lifeResults(p,m,inputs){
  const life=missionLife(p.life,m,inputs.vehicle?.propulsion?.ispS);
  const lunar=p.lunar.enabled?lunarScreen(p.lunar):{};
  const encounters=p.encounters.map(encounterRisk);
  const lifecycle=[];
  function add(area,label,value,units,assumption){
    lifecycle.push({area,label,value,units,status:value==null?'unknown':'screening',assumption});
  }
  const model='Fixed area and mass, circular orbit, exponential atmosphere to '+p.life.decayFloorKm+' km';
  add('Orbit','Decay time',life.decayYears,'years',model);
  add('Orbit','High density',life.fastDecayYears,'years',model);
  add('Orbit','Low density',life.slowDecayYears,'years',model);
  add('Reserve','Available Δv',life.availableMps,'m/s','Final wet mass and usable propellant');
  add('Reserve','Perigee change',life.disposalMps,'m/s','Single circular departure to '+p.life.disposalPerigeeKm+' km perigee');
  add('Reserve','Disposal margin',life.disposalMarginMps,'m/s','Includes stationkeeping and reserve');
  for(const e of encounters){
    add(e.id,'Closest approach',e.closestS,'s',e.source);
    add(e.id,'Separation',e.missM,'m',e.source);
    add(e.id,'Encounter probability',e.probability,'1',e.covariance+' · '+e.reason);
  }
  if(p.lunar.enabled){
    for(const [key,name,u] of [
      ['lunarPeriodS','Period','s'],['lunarSpeedMps','Speed','m/s'],['lunarEclipseS','Shadow','s'],
      ['lunarVisibleS','Station above mask','s'],['lunarPeakElevationDeg','Peak elevation','deg'],
      ['lunarMaxTideMps2','Near-side Earth tidal acceleration','m/s²']
    ])add('Moon',name,lunar[key],u,'Separate circular orbit, fixed site and parallel rays');
  }
  const maxEncounterProbability=encounters.length&&encounters.every(e=>finite(e.probability))?
    encounters.reduce((v,e)=>Math.max(v,e.probability),0):null;
  return {lifecycle,encounters,metrics:{...life,...lunar,maxEncounterProbability}};
}

function byId(a){
  return Array.isArray(a)&&a.every(r=>object(r)&&typeof r.id==='string')&&new Set(a.map(r=>r.id)).size===a.length;
}
function diffInputs(before,after){
  const rows=[];
  function walk(a,b,path){
    if(a===b)return;
    if(byId(a)&&byId(b)){
      // Order can carry physical meaning (e.g., a priority list). Show order
      // changes separately from changes in the properties of an installed part.
      const ai=recordMap(a),bi=recordMap(b);
      const left=[...ai.keys()].filter(id=>bi.has(id)),right=[...bi.keys()].filter(id=>ai.has(id));
      if(stable(left)!==stable(right))rows.push({path:path+'.order',previous:left.join(', '),current:right.join(', ')});
      for(const id of new Set([...ai.keys(),...bi.keys()]))walk(ai.get(id),bi.get(id),path+'.'+id);
    }else if((object(a)&&object(b))||(Array.isArray(a)&&Array.isArray(b))){
      for(const k of new Set([...Object.keys(a),...Object.keys(b)]))
        walk(Object.hasOwn(a,k)?a[k]:undefined,Object.hasOwn(b,k)?b[k]:undefined,path?path+'.'+k:k);
    }else{
      const show=x=>x===undefined?'(absent)':object(x)||Array.isArray(x)?stable(x):String(x);
      rows.push({path,previous:show(a),current:show(b)});
    }
  }
  walk(before,after,'');
  return rows;
}

function propertyAt(scope,path){
  let node=scope;
  for(const k of path?path.split('.'):[]){
    if(Array.isArray(node)&&byId(node))node=node.find(r=>r.id===k)??(/^[0-9]+$/.test(k)?node[k]:undefined);
    else if(node!=null&&Object.hasOwn(node,k))node=node[k];
    else return undefined;
  }
  return node;
}

function dependencyStamp(inputs,program,parts){
  // Hash the declared subtrees once. External approvals and review notes are
  // excluded from physical inputs so signing evidence cannot invalidate itself.
  const {requirements,reviews,gates,...settings}=program;
  const {study,lifetime,...scope}=inputs;
  scope.program=settings;
  if(scope.operations?.timing){
    // Retention changes output size only. It must not revoke a test approval.
    const {keepEvery,recoveryPct,...timing}=scope.operations.timing;
    scope.operations={...scope.operations,timing};
  }
  // Include physical accessories instantiated from a selected layout even
  // when the saved component array contains just the base vehicle.
  if(scope.vehicle?.components&&parts.length>scope.vehicle.components.length){
    const base=recordMap(scope.vehicle.components);
    scope.vehicle={...scope.vehicle,components:[...base.values(),...parts.filter(x=>!base.has(x.id))]};
  }
  const cache=new Map();
  function stamp(path){
    if(!cache.has(path)){
      const node=propertyAt(scope,path);
      cache.set(path,node===undefined?null:sha(node));
    }
    return cache.get(path);
  }
  return row=>{
    const {waiver,reviewer,reference,evidenceValue,evidenceRevision,...definition}=row;
    const paths=words(row.dependsOn??'');
    // Allocations and weather can change terminal costs. Include those inputs
    // even for pre-network funding rules with a legacy list of dependencies.
    if(paths.length&&row.metric==='programCostUsd'&&scope.operations?.conditions?.enabled){
      const o=scope.operations,billed=o.conditions.leaseUsdPerDay||o.conditions.usageUsdPerMin||
        o.stations?.some(s=>s.extraLeaseUsdPerDay||s.extraUsageUsdPerMin);
      if(billed)paths.push('operations',...['context','groundArchive','signals','avionics','fleet'].filter(k=>scope[k]));
    }
    const dependencies=Object.fromEntries((paths.length?paths:['']).map(k=>[k,stamp(k)]));
    const missing=Object.keys(dependencies).filter(k=>!dependencies[k]);
    return {revision:sha({engine,definition,dependencies}).slice(0,16),missing};
  };
}

function verification(p,m,samples,inputs,baseline,installed,qualification,parts,memberGates){
  const stamp=dependencyStamp(inputs,p,parts);
  const prior=recordMap(baseline?.review?.requirements??[]);
  const requirements=p.requirements.map(q=>{
    const {revision,missing}=stamp(q),previous=prior.get(q.id);
    const analysis=q.method==='analysis';
    const observation=analysis?readStatistic(q,m,samples,inputs):
      {value:q.evidenceValue,tS:null,valid:null,total:null,validPct:null,issue:''};
    let {value,issue}=observation;
    const stale=!analysis&&!!q.evidenceRevision&&q.evidenceRevision!==revision;
    if(missing.length)issue='Unresolved dependency '+missing.join(', ')+'.';
    else if(stale)issue='Evidence applies to a different revision.';
    else if(!analysis&&(!q.evidenceRevision||!q.reference.trim()||!q.reviewer.trim()))issue='Record reference, reviewer and matching revision.';
    if(issue&&!analysis&&!q.reference.trim())value=null;
    const margin=issue?null:marginFor(q,value);
    const verdictNow=stale?'stale':verdict(issue,margin);
    let status=verdictNow;
    if(q.waiver.trim()&&!missing.length){
      if(q.evidenceRevision===revision)status='waived';
      else{
        status=q.evidenceRevision?'stale':'unknown';
        issue='Waiver needs a matching revision.';
      }
    }
    const impact=previous?(previous.revision===revision?'unchanged':'changed'):baseline?'added':'';
    return {id:q.id,name:q.name,status,value,limit:q.limit,margin,units:q.units,tS:observation.tS,
      issue,metric:q.metric,operator:q.operator,statistic:q.statistic,validPct:observation.validPct,valid:observation.valid,total:observation.total,
      validS:observation.validS??null,totalS:observation.totalS??null,
      owner:q.owner,parent:q.parent,allocation:q.allocation,method:q.method,revision,reference:q.reference,reviewer:q.reviewer,
      waiver:q.waiver,verdict:verdictNow,impact,priorStatus:previous?.status??'',priorValue:previous?.value??null};
  });
  // Keep the independent verdict and the effective subtree verdict separate.
  const order=graphOrder(requirements,r=>r.parent?[r.parent]:[],'Requirements');
  const rankings=['pass','waived','unknown','stale','fail'],map=recordMap(order);
  for(const row of order)row.subtree=row.status;
  for(const r of order.reverse())if(r.parent){
    const parent=map.get(r.parent);
    if(rankings.indexOf(r.subtree)>rankings.indexOf(parent.subtree))parent.subtree=r.subtree;
  }
  const budgets=p.budgets.map(q=>{
    const obs=readStatistic(q,m,samples,inputs);
    const limitFrom=q.limitFrom?.trim()??'';
    const limit=limitFrom?propertyAt(inputs,limitFrom):q.limit;
    if(!finite(limit))obs.issue='Missing numeric budget allocation '+limitFrom+'.';
    const margin=obs.issue?null:marginFor({...q,limit},obs.value);
    return {id:q.id,name:q.name,status:verdict(obs.issue,margin),value:obs.value,limit:finite(limit)?limit:null,margin,units:q.units,limitFrom,
      tS:obs.tS,mode:q.mode,metric:q.metric,statistic:q.statistic,operator:q.operator,growthPct:q.growthPct,reserve:q.reserve,
      uncertainty:q.uncertainty,validPct:obs.validPct,valid:obs.valid,total:obs.total,validS:obs.validS,totalS:obs.totalS,issue:obs.issue};
  });
  const priorGates=recordMap(baseline?.review?.gates??[]);
  const binding={minNodeMarginK:'thermalMarginK',minRailMarginW:'railMarginW',
    minStressMarginMpa:'stressMarginMpa',minDoseMarginKrad:'doseMarginKrad'};
  const gates=qualificationRules(p).map(rule=>{
    const {revision}=stamp(rule),obs=readStatistic(rule,m,samples,inputs);
    // Counted unknowns cannot be treated as measured engineering failures.
    const unknown=['procedureUnknown','unresolvedModes'].includes(rule.metric)&&obs.value>0;
    const margin=obs.issue?null:marginFor(rule,obs.value);
    let issue=obs.issue||(unknown?'Unresolved evidence.':'');
    const raw=verdict(issue,margin);
    let status=raw;
    if(rule.waiver.trim()){
      status=rule.evidenceRevision===revision?'waived':rule.evidenceRevision?'stale':'unknown';
      if(status!=='waived')issue='Waiver needs a matching revision.';
    }
    const previous=priorGates.get(rule.id);
    const affected=Object.hasOwn(binding,rule.metric)?installed.hardware.filter(x=>x[binding[rule.metric]]===obs.value).map(x=>x.part):
      rule.metric==='minEmcMarginDb'?(qualification?.interfaces??[]).filter(x=>x.marginDb===obs.value).map(x=>x.victim):
      rule.metric==='deploymentPass'?(qualification?.deployment??[]).filter(x=>!x.pass).map(x=>x.part):[];
    return {id:rule.id,name:rule.name,status,value:obs.value,limit:rule.limit,margin,units:rule.units,issue,
      parts:[...new Set(affected)].join(', '),priorStatus:previous?.status??'',priorMargin:previous?.margin??null,
      impact:baseline?previous?previous.revision===revision?'unchanged':'changed':'added':'',
      metric:rule.metric,operator:rule.operator,statistic:rule.statistic,tS:obs.tS,validPct:obs.validPct,
      validS:obs.validS,totalS:obs.totalS,revision,verdict:raw,waiver:rule.waiver,reviewer:rule.reviewer};
  });
  const count=s=>requirements.filter(r=>r.status===s).length,passed=count('pass');
  const localDecision=decide({requirements,budgets,gates});
  gates.push(...memberGates);
  const decision=memberGates.length?decide({requirements,budgets,gates}):localDecision;
  return {requirements,budgets,gates,decision,localDecision,metrics:{passed,failed:count('fail'),unknown:count('unknown'),stale:count('stale'),
    engineeringFeasible:decision.feasible,gateFailures:gates.filter(g=>g.status==='fail').length,
    gateUnknown:gates.filter(g=>g.status==='unknown'||g.status==='stale').length,gateWaived:gates.filter(g=>g.status==='waived').length,
    waived:count('waived'),compliantPct:requirements.length?100*passed/requirements.length:null,
    budgetFailures:budgets.filter(b=>b.status==='fail').length,budgetUnknown:budgets.filter(b=>b.status==='unknown').length}};
}

function qualificationRules(p){
  const rows=[...(p.gates??[])];
  for(const floor of hardGates()){
    const safe=rows.some(x=>x.metric===floor.metric&&x.statistic==='summary'&&x.operator===floor.operator&&
      x.units===floor.units&&(x.operator==='atMost'?x.limit<=floor.limit:x.limit>=floor.limit));
    if(!safe)rows.push({...floor,id:'Floor/'+floor.id});
  }
  return rows;
}

function decide(tables){
  const blockers=Object.values(tables).flat().filter(r=>r.status!=='pass');
  const status=['fail','stale','unknown','waived'].find(s=>blockers.some(r=>r.status===s))??'pass';
  const reason=blockers.map(r=>r.id+' '+r.status+' · '+r.metric+(r.parts?' ['+r.parts+']':'')+
    (r.issue?' ('+r.issue+')':finite(r.margin)?' margin '+Number(r.margin.toPrecision(5))+' '+r.units:'')).join(' | ');
  return {status,feasible:status==='pass',reason};
}

function installation(p,parts,scenario,samples,qualification,years){
  const partsById=recordMap(parts),nodes=recordMap(scenario.vehicle?.thermalNodes??[]),risks=recordMap(p.risks);
  const fits=new Map((qualification?.components??[]).map(x=>[x.part,x]));
  const requirements=recordMap(p.requirements);
  const failureModes=(p.failureModes??[]).map(row=>{
    const part=partsById.get(row.part),risk=risks.get(row.riskId),requirement=requirements.get(row.requirementId);
    const issues=[];
    if(!(finite(part?.mtbfHours)&&part.mtbfHours>0))issues.push('Missing part or positive MTBF');
    if(!requirement)issues.push('Missing requirement');
    if(row.riskId&&!risk)issues.push('Missing risk');
    if(risk&&risk.likelihood!=='assumed'&&!words(risk.parts).includes(row.part))issues.push('Part absent from linked risk');
    // Constant, independently thinned Poisson hazards, with recovery
    // conditional on detection. Do not discount the separate budget risk again.
    const events=issues.length?null:years*yearS/3600/part.mtbfHours*row.modeSharePct/100;
    const probability=f=>events==null?null:-100*Math.expm1(-events*f);
    const residualPct=probability(1-row.detectionPct*row.recoveryPct/10000);
    return {...row,issue:issues.join(' · '),expectedEvents:events,occurrencePct:probability(1),
      undetectedPct:probability(1-row.detectionPct/100),residualPct,owner:requirement?.owner??'',
      riskOwner:risk?.owner??'',rail:part?.rail??'',node:part?.node??''};
  });
  const cache=new Map();
  function peak(key,minimum=false){
    if(samples.peak)return samples.peak(key);
    if(!cache.has(key)){
      let value=null;
      for(const sample of samples){
        const v=sample[key];
        if(!finite(v)){value=null;break;}
        if(value==null||(minimum?v<value:v>value))value=v;
      }
      cache.set(key,value);
    }
    return cache.get(key);
  }
  const hardware=parts.map(x=>{
    const fit=fits.get(x.id),node=nodes.get(x.node);
    const peakK=peak('nodeK_'+x.node),maxK=node?.maxK;
    const thermalMarginK=finite(maxK)&&finite(peakK)?maxK-peakK:null;
    const railMarginW=peak('railMarginW_'+x.rail,true);
    const stressMarginMpa=fit?.stressMarginMpa??null,doseMarginKrad=fit?.doseMarginKrad??null;
    const margins=[thermalMarginK,railMarginW,stressMarginMpa,doseMarginKrad];
    const status=margins.some(y=>finite(y)&&y<0)?'fail':margins.every(finite)?'pass':'unknown';
    const modes=failureModes.filter(y=>y.part===x.id);
    return {part:x.id,type:x.type??'',status,partNumber:x.partNumber??'',revision:x.revision??'',massKg:x.massKg??null,costUsd:x.costUsd??null,rail:x.rail??'',node:x.node??'',
      peakW:peak('deviceW_'+x.id),railMarginW,peakK,thermalMarginK,stressMarginMpa,doseMarginKrad,
      loadScope:fit?.scope??'',mtbfHours:x.mtbfHours??null,modeSharePct:sum(modes,m=>m.modeSharePct),
      modes:modes.map(v=>v.id).join(', '),requirements:[...new Set(modes.map(v=>v.requirementId))].join(', '),
      risks:p.risks.filter(v=>words(v.parts).includes(x.id)).map(v=>v.id).join(', ')};
  });
  const low=k=>hardware.length&&hardware.every(x=>finite(x[k]))?hardware.reduce((v,x)=>Math.min(v,x[k]),Infinity):null;
  const unresolvedModes=failureModes.filter(x=>x.issue).length;
  return {failureModes,hardware,metrics:{unresolvedModes,minNodeMarginK:low('thermalMarginK'),minRailMarginW:low('railMarginW'),
    maxResidualModePct:!failureModes.length||unresolvedModes?null:failureModes.reduce((v,x)=>Math.max(v,x.residualPct),0)}};
}

// Explicit links preserve IDs across row reordering. "Inherited" indicates a
// child allocation on a parent, never an independently measured requirement.
function traceability(p,evidence,installation,changes,baseline,scenario){
  const links=[],reqs=recordMap(evidence.requirements);
  const affected=paths=>changes.filter(change=>change.path!=='operations.timing.keepEvery'&&paths.some(k=>k===change.path||change.path.startsWith(k+'.')||
    k.startsWith(change.path+'.'))).map(x=>x.path);
  function link(id,relation,source,paths,issue=''){
    const changed=affected(paths);
    let current=reqs.get(id);
    do{
      links.push({requirementId:current?.id??id,relation,source,via:current&&current.id!==id?id:'',
        status:issue?'unknown':current?.subtree??'unknown',owner:current?.owner??'',issue,
        dependencies:paths.join(', '),impact:!baseline?'':changed.length?'changed':'unchanged',changed:changed.join(', ')});
      current=current?.parent?reqs.get(current.parent):null;
    }while(current);
  }
  for(const row of p.requirements){
    const keys=words(row.dependsOn),check=reqs.get(row.id);
    if((scenario.vehicle?.patch?.enabled||baseline?.inputs?.vehicle?.patch?.enabled)&&keys.includes('vehicle'))keys.push('signals.navigation');
    link(row.id,'Verification',row.metric,['program.requirements.'+row.id,...(keys.length?keys:
      ['spacecraft','vehicle','operations','qualification','signals','calculations','avionics','fleet','context','program.cost','program.life','program.work',
        'program.risks','program.failureModes','program.budgets','program.lunar','program.encounters'])],check.issue);
  }
  for(const m of installation.failureModes){
    const item=reqs.get(m.requirementId);
    m.verification=item?.status??'unknown';
    const paths=['vehicle.components.'+m.part,'program.failureModes.'+m.id,'operations.environment.designYears',
      'program.requirements.'+m.requirementId];
    if(m.rail)paths.push('vehicle.rails.'+m.rail);
    if(m.node)paths.push('vehicle.thermalNodes.'+m.node);
    if(m.riskId)paths.push('program.risks.'+m.riskId);
    if(!scenario.vehicle?.components?.some(x=>x.id===m.part))paths.push('signals.navigation','vehicle.patch');
    link(m.requirementId,'Failure mode',m.id+' · '+m.part,paths,m.issue);
  }
  return links;
}

export function reviewProgram(program,{metrics={},samples=[],components,inputs={},baseline=null,qualification=null,memberGates=[]}={}){
  const p=validateProgram(program);
  const parts=components??inputs.vehicle?.components??[];
  const scenario={...inputs,program:p};
  const years=inputs.operations?.environment?.designYears??0;
  check(finite(years)&&years>=0,'Use a nonnegative mission life.');
  const calendar={...p,life:{...p.life,years}};
  const economics=programEconomics(calendar,parts,metrics);
  const life=lifeResults(calendar,metrics,inputs);
  const installed=installation(p,parts,scenario,samples,qualification,years);
  const rolled={...metrics,...economics.metrics,...life.metrics,...installed.metrics};
  const evidence=verification(p,rolled,samples,scenario,baseline,installed,qualification,parts,memberGates);
  const changes=baseline?.inputs?diffInputs(baseline.inputs,scenario):[];
  const trace=traceability(p,evidence,installed,changes,baseline,scenario);
  const summary={...economics.metrics,...life.metrics,...installed.metrics,...evidence.metrics,
    unresolvedReviews:p.reviews.filter(v=>v.disposition==='open').length};
  const manifest={engine,source:engineeringOrigin(scenario),inputSha256:sha(scenario),metricSha256:sha({...rolled,...summary}),
    reference:baseline?.review?.manifest?.inputSha256??'',rows:samples.length,
    changedInputs:changes.length,affectedRequirements:evidence.requirements.filter(r=>r.impact==='changed'||r.impact==='added').length};
  return {metrics:summary,requirements:evidence.requirements,budgets:evidence.budgets,risks:economics.risks,
    gates:evidence.gates,decision:evidence.decision,localDecision:evidence.localDecision,hardware:installed.hardware,failureModes:installed.failureModes,trace,
    schedule:economics.schedule,lifecycle:life.lifecycle,encounters:life.encounters,changes,manifest,reviews:clone(p.reviews)};
}

// A redacted export is a new, strictly allow-listed counts-only report. User
// labels, notes, source paths, coordinates and clocks stay in the private file.
const legacyCounts=['passed','failed','unknown','waived','stale','budgetFailures','budgetUnknown','unresolvedReviews'];
const publicCounts=[...legacyCounts,'gateFailures','gateUnknown','gateWaived','unresolvedModes'];
const publicKeys=['format','redacted','counts','omitted'];
const omitted='All definitions, measurements, geometry, metadata, labels and review notes omitted.';
const format='orbital-field/program-review-1';
export function reviewPackage(inputs,review,{redacted=false}={}){
  check(object(review?.manifest)&&review.manifest.engine===engine,'Run the mission before exporting the review.');
  check(sha(inputs)===review.manifest.inputSha256,'Mission inputs changed. Recalculate before exporting the review.');
  const content=redacted?
    {format,redacted:true,counts:Object.fromEntries(publicCounts.map(k=>[k,review.metrics[k]])),omitted}:
    {format,redacted:false,inputs,review};
  const text=JSON.stringify({...content,checksum:sha(content)},null,2);
  inspectReviewPackage(text);
  return text;
}
export function inspectReviewPackage(text){
  const parsed=JSON.parse(text,(key,v)=>{
    check(!['__proto__','constructor','prototype'].includes(key)&&!(typeof v==='number'&&!finite(v)),'Invalid review property.');
    return v;
  });
  check(parsed?.format===format&&typeof parsed.redacted==='boolean','Choose a version 1 mission review.');
  const {checksum,...body}=parsed;
  check(checksum===sha(body),'Review checksum mismatch.');
  if(body.redacted){
    check(body.omitted===omitted&&object(body.counts)&&Object.keys(body).every(k=>publicKeys.includes(k))&&
      [legacyCounts,publicCounts].some(keys=>Object.keys(body.counts).length===keys.length&&
        keys.every(k=>Number.isSafeInteger(body.counts[k])&&body.counts[k]>=0)),
      'Unexpected field in counts-only review.');
  }else{
    check(Object.keys(body).every(k=>['format','redacted','inputs','review'].includes(k)),'Unsupported review field.');
    validateProgram(body.inputs?.program);
    check(body.review?.manifest?.engine===engine&&body.review.manifest.inputSha256===sha(body.inputs),
      'The mission review does not match its inputs.');
    for(const key of ['requirements','budgets','risks','schedule','lifecycle','changes','encounters','reviews'])
      check(Array.isArray(body.review[key]),'Missing review table '+key+'.');
  }
  return body;
}

// Three-way merge by permanent row ID. Never silently discard a local change.
// On conflicts, preserve the local value and return both proposed alternatives.
export function mergeProgram(base,local,incoming){
  for(const p of [base,local,incoming])validateProgram(p);
  const conflicts=[];
  function merge(a,b,c,path){
    const aa=stable(a),bb=stable(b),cc=stable(c);
    if(aa===bb)return c;
    if(aa===cc||bb===cc)return b;
    if(byId(a)&&byId(b)&&byId(c)){
      const [before,ours,theirs]=[a,b,c].map(recordMap);
      const ids=new Set([...ours.keys(),...theirs.keys()]);
      return [...ids].map(k=>merge(before.get(k),ours.get(k),theirs.get(k),path+'.'+k)).filter(v=>v!==undefined);
    }
    if(object(a)&&object(b)&&object(c)){
      return Object.fromEntries(Object.keys(b).map(k=>[k,merge(a[k],b[k],c[k],path?path+'.'+k:k)]));
    }
    conflicts.push({path,previous:aa??'(absent)',local:bb??'(removed)',incoming:cc??'(removed)'});
    return b;
  }
  let program=clone(merge(base,local,incoming,''));
  try{validateProgram(program);}
  catch(error){
    // Individually valid dependency changes can form a cycle in combination.
    conflicts.push({path:'program',previous:'',local:'Kept local program',incoming:error.message});
    program=clone(local);
  }
  return {program,conflicts};
}
