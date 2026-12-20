// Reduced-order projection from a completed mission. Mission results, fitted
// margins and sampled lifetimes have separate provenance and decisions.
import {sunVector} from './forces.mjs';
import {localSha256} from './local-sha256.mjs';

export const lifetimeDefaults=()=>({
  years:5,draws:1024,seed:77107,sampling:'Independent',confidencePct:95,
  monthlyGoalPct:90,dailyGoalPct:80,requiredPassPct:95,blockDays:7,seasonal:true,
  continuation:'Higher rate',loadSigmaPct:5,solarSigmaPct:5,agingSigmaPct:15,doseSigmaPct:20,dragSigmaPct:20,lifeSigmaPct:20,
  loadSolarRho:0,failureLaw:'Exponential',weibullShape:1.5,recoveryPct:80,recoveryHours:2,
  switchHours:.25,spares:0,spareParts:'downlink',commonCausePerYear:0,commonRecoveryHours:6,
  annualArrayLossPct:1,annualDoseKrad:0,batteryOptions:'',arrayOptions:'',fuelOptions:'',spareOptions:'',
  spareMassKg:.2,spareCostUsd:15000,fuelCostPerKgUsd:1000,
  paretoObjectives:'+passPct,+p05DeliveryPct,-addedCostUsd,-addedMassKg',
  runSensitivity:true,sensitivityGoal:'Delivery',sensitivitySamples:128
});
const objectiveFields={Delivery:'onTimePct',Battery:'minBatteryPct',Fuel:'disposalMarginMps',Availability:'hardwareAvailablePct',Pass:'pass'};
export const lifetimeChoices={continuation:['Higher rate','Program budget','Observed rate'],sampling:['Independent','Latin hypercube'],failureLaw:['Exponential','Weibull','Disabled'],
  sensitivityGoal:Object.keys(objectiveFields)};
const assert=(ok,why)=>{if(!ok)throw new Error('Lifetime · '+why);};
const finite=Number.isFinite,dayMs=86400000,yearDays=365.25,deg=Math.PI/180;
const names=['load','solar','aging','dose','drag','life'];
const dimensions=[...names,'service','equipment'];
const encoder=new TextEncoder();
// Seed independent, named SFC32 streams via SHA-256. No Math.random(), wall
// clock, worker number or design-dependent draw count enters the key.
function stream(...keys){
  const hex=localSha256(encoder.encode(JSON.stringify(['Lifetime/v1',...keys])));
  let [a,b,c,d]=[0,8,16,24].map(k=>Number.parseInt(hex.slice(k,k+8),16));
  const next=()=>{
    const t=(a+b+d)|0;
    d=d+1|0;a=b^(b>>>9);b=c+(c<<3)|0;
    c=((c<<21|c>>>11)+t)|0;
    return ((t>>>0)+.5)/4294967296;
  };
  for(let k=0;k<12;k++)next();
  return next;
}
// Inverse normal by monotone bisection. Used for confidence limits and LHS.
function quantile(p){
  let lo=-10,hi=10;
  for(let k=0;k<45;k++){
    const z=(lo+hi)/2,t=1/(1+.2316419*Math.abs(z));
    const tail=.3989422804014327*Math.exp(-z*z/2)*t*(.319381530+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
    if((z<0?tail:1-tail)<p)lo=z;else hi=z;
  }
  return (lo+hi)/2;
}
function wilson(count,n,z){
  const p=count/n,d=1+z*z/n,mid=(p+z*z/(2*n))/d,width=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/d;
  return {lowerPct:count===0?0:100*(mid-width),upperPct:count===n?100:100*(mid+width)};
}
function gaussian(rng){return Math.sqrt(-2*Math.log(rng()))*Math.cos(2*Math.PI*rng());}
function draw(seed,domain,i){
  const random=stream(seed,domain,i),row=names.map(()=>gaussian(random));
  for(let j=0;j<2;j++)row.push(Math.floor(random()*2**32)*2**21+Math.floor(random()*2**21));
  return row;
}
function correlated(load,solar,rho){return rho*load+Math.sqrt(1-rho*rho)*solar;}
function sample(s){
  const rows=Array.from({length:s.draws},(_,i)=>draw(s.seed,'trial',i));
  if(s.sampling==='Independent'){
    for(const row of rows)row[1]=correlated(row[0],row[1],s.loadSolarRho);
    return rows;
  }
  // Rank reordering gives a Gaussian copula while preserving every marginal
  // Latin stratum. The rank correlation targets the latent normals.
  const rank=rows.map(r=>r.slice(0,6));
  for(const r of rank)r[1]=correlated(r[0],r[1],s.loadSolarRho);
  for(let j=0;j<names.length;j++){
    const random=stream(s.seed,'strata',j);
    const order=rows.map((_,i)=>i).sort((a,b)=>rank[a][j]-rank[b][j]);
    for(let k=0;k<order.length;k++)rows[order[k]][j]=quantile((k+random())/rows.length);
  }
  return rows;
}
function factor(z,pct){
  const v=Math.log1p((pct/100)**2);
  return Math.exp(z*Math.sqrt(v)-v/2);
}
function validate(s){
  for(const [k,v] of Object.entries(lifetimeDefaults())){
    assert(typeof s[k]===typeof v,'Check '+k+'.');
    if(typeof v==='number')assert(finite(s[k])&&(k==='loadSolarRho'||s[k]>=0),'Check '+k+'.');
  }
  for(const [k,choices] of Object.entries(lifetimeChoices))assert(choices.includes(s[k]),'Choose an available '+k+'.');
  for(const k of ['draws','seed','blockDays','spares','sensitivitySamples'])assert(Number.isSafeInteger(s[k]),'Use a whole number for '+k+'.');
  for(const k of ['monthlyGoalPct','dailyGoalPct','requiredPassPct','recoveryPct','annualArrayLossPct'])
    assert(s[k]<=100,k+' must not exceed 100%.');
  assert(s.draws>=1&&s.blockDays>=1&&Math.round(s.years*yearDays)>0,'Use at least one day, one draw and one day per block.');
  assert(s.confidencePct>0&&s.confidencePct<100&&Math.abs(s.loadSolarRho)<=1,'Use 0 < confidence < 100%, correlation −1 to +1.');
  assert(!s.runSensitivity||s.sensitivitySamples>=2,'Use at least two independent pairs for sensitivity.');
  assert(s.failureLaw!=='Weibull'||s.weibullShape>0,'Use a positive Weibull shape.');
}
// Circular-orbit cylindrical-shadow duration from the plane/Sun angle.
// Advance the mean ascending node using J2, averaging over each sampled day.
function seasonalProfile(m,ctx,days,seasonal){
  const epoch=ctx.epoch,record=ctx.record??[],radius=6378.137+m.altitudeKm;
  const rate=Math.sqrt(398600.4418/radius**3),periodHours=2*Math.PI/rate/3600;
  const inc=record[5]*deg,node=record[6]*deg;
  if(seasonal)assert(finite(node)&&finite(inc)&&finite(record[2]),'Seasonal projection needs an inclination, node and reference epoch. Switch Seasonal off for a fixed duty cycle.');
  const drift=-1.5*1.08262668e-3*rate*(6378.137/radius)**2*Math.cos(inc);
  const edge=Math.sqrt(1-(6378.137/radius)**2),eclipse=new Float64Array(days),months=[];
  let previous='';
  for(let day=0;day<days;day++){
    const t=epoch+day*dayMs,month=new Date(t).toISOString().slice(0,7);
    if(month!==previous){months.push({month,first:day,end:days});if(months.length>1)months.at(-2).end=day;previous=month;}
    if(!seasonal){eclipse[day]=m.eclipseEquivalentS/m.durationS;continue;}
    const mid=t+dayMs/2,omega=node+drift*(mid-record[2])/1000;
    const {x,y,z}=sunVector(mid);
    const b=(Math.sin(inc)*(Math.sin(omega)*x-Math.cos(omega)*y)+Math.cos(inc)*z)/Math.hypot(x,y,z);
    const projection=Math.sqrt(Math.max(0,1-b*b));
    eclipse[day]=projection<=edge?0:Math.acos(edge/projection)/Math.PI;
  }
  return {months,eclipse,periodHours};
}
function prepare(result,s){
  const {metrics:m,inputs,installation}=result??{},v=inputs?.vehicle,env=inputs?.operations?.environment,life=inputs?.program?.life;
  assert(m&&v&&env&&life&&finite(inputs.context?.epoch),'Run a mission before projecting its lifetime.');
  const parts=installation??v.components,b=v.battery,p=v.propulsion;
  for(const k of ['durationS','altitudeKm','energyUsedWh','energyGeneratedWh','eclipseEquivalentS','finalMassKg','propellantKg','disposalMps'])
    assert(finite(m[k])&&m[k]>=0,'Missing mission value '+k+'.');
  assert(m.altitudeKm>0&&m.durationS>0&&m.eclipseEquivalentS<=m.durationS&&m.finalMassKg>m.propellantKg&&p.ispS>0,'Check altitude, elapsed time, fuel, wet mass and specific impulse.');
  assert(b.capacityWh>0&&v.panel.areaM2>0&&b.chargeEfficiencyPct>0&&b.dischargeEfficiencyPct>0,'Check battery capacity, efficiencies and panel area.');
  assert(s.failureLaw==='Disabled'||parts.every(x=>finite(x.mtbfHours)&&x.mtbfHours>0),'Set a positive MTBF on each installed part or disable failures.');
  const spareIds=s.spareParts.split(',').map(x=>x.trim()).filter(Boolean);
  if(s.spares>0||s.spareOptions.trim())assert(spareIds.length>0&&new Set(spareIds).size===spareIds.length&&spareIds.every(id=>parts.some(x=>x.id===id)),
    'Select distinct installed component IDs for cold spares.');
  const days=Math.round(s.years*yearDays);
  assert(finite(new Date(inputs.context.epoch+days*dayMs).getTime()),'The projection is outside the supported date range.');
  const daily=result.operationsReport?.daily;
  const ledger=daily?.length?daily:[{requested:m.requested,delivered:m.delivered}];
  assert(ledger.every(r=>Number.isSafeInteger(r.requested)&&Number.isSafeInteger(r.delivered)&&r.requested>=r.delivered&&r.delivered>=0),'Check daily service counts.');
  const requested=ledger.reduce((n,r)=>n+r.requested,0),delivered=ledger.reduce((n,r)=>n+r.delivered,0);
  assert(requested===m.requested&&delivered===m.delivered&&requested>0,'The daily ledger must match the mission and include at least one request.');
  const {months,eclipse,periodHours}=seasonalProfile(m,inputs.context,days,s.seasonal);
  const wear=1-(m.degradationPct??0)/100;
  assert(wear>0,'The source panel has no remaining modeled output. Revisit the design life and exposure.');
  const sunHours=(m.durationS-m.eclipseEquivalentS)/3600;
  assert(sunHours>0||m.energyGeneratedWh===0,'Check the reported sunlight and generated energy.');
  const dose=s.annualDoseKrad||(env.designYears>0&&finite(m.projectedMissionDoseKrad)?m.projectedMissionDoseKrad/env.designYears:env.doseKradPerYear*env.shieldFactor);
  const powerW=m.energyUsedWh*3600/m.durationS,solarW=sunHours?m.energyGeneratedWh/sunHours/wear:0;
  const source=daily?.length?'Daily block bootstrap':'Aggregate only · no daily history';
  const observedMpsYear=m.stationkeepingDeltaVMps>0?m.stationkeepingDeltaVMps*86400*yearDays/m.durationS:0;
  const forwardMpsYear=s.continuation==='Observed rate'?observedMpsYear:s.continuation==='Program budget'?
    life.stationkeepingMpsYear:Math.max(observedMpsYear,life.stationkeepingMpsYear);
  return {m,v,env,life,parts,b,p,days,months,eclipse,periodHours,ledger,spareIds,dose,powerW,solarW,source,observedMpsYear,forwardMpsYear,
    launchPerKgUsd:inputs.program.cost?.launchPerKgUsd??0};
}

function options(csv,initial=0,integer=false){
  const vals=csv.trim()?csv.split(',').map(v=>v.trim()===''?NaN:Number(v)):[]; 
  assert(vals.every(v=>finite(v)&&v>=0&&(!integer||Number.isSafeInteger(v))),'Use comma-separated nonnegative numbers and whole spare counts.');
  return [...new Set([initial,...vals])];
}
function designGrid(c,s){
  const {v,parts,spareIds,p,b}=c;
  const batt=parts.find(x=>x.type==='battery'),panel=parts.find(x=>x.type==='panel');
  const designs=[];
  for(const addWh of options(s.batteryOptions))for(const addM2 of options(s.arrayOptions))
    for(const addKg of options(s.fuelOptions))for(const spares of options(s.spareOptions,s.spares,true)){
      assert(!addWh||batt,'Battery options need an installed battery for mass and cost.');
      assert(!addM2||panel,'Array options need an installed panel for mass and cost.');
      assert(!addKg||p.propellantKg+addKg<p.tankVolumeL*p.fluidKgPerL,'Added propellant must leave positive ullage.');
      const nb=addWh/b.capacityWh,np=addM2/v.panel.areaM2,ns=spares*spareIds.length;
      const dryKg=nb*(batt?.massKg??0)+np*(panel?.massKg??0)+ns*s.spareMassKg;
      const addedMassKg=dryKg+addKg;
      const addedCostUsd=nb*(batt?.costUsd??0)+np*(panel?.costUsd??0)+ns*s.spareCostUsd+addKg*s.fuelCostPerKgUsd+addedMassKg*c.launchPerKgUsd;
      const id=designs.length?'Option '+designs.length:'Reference';
      designs.push({id,addWh,addM2,addKg,spares,addedMassKg,addedCostUsd});
    }
  return designs;
}
// Log gamma for positive z>=1, using recurrence and the Stirling series.
function logGamma(z){
  let below=0;
  while(z<12){below-=Math.log(z);z++;}
  const u=1/(z*z);
  return below+(z-.5)*Math.log(z)-z+.5*Math.log(2*Math.PI)+(1/12-u*(1/360-u*(1/1260-u/1680)))/z;
}
function hardware(c,s,d,lifeFactor,seed){
  const hours=c.days*24,windows=[];
  if(seed==null||s.failureLaw==='Disabled')return {windows,events:0,recoveries:0,switches:0,terminalPart:'',lostHours:0};
  const shape=s.failureLaw==='Weibull'?s.weibullShape:1;
  const scale=lifeFactor/Math.exp(logGamma(1+1/shape));
  assert(scale>0&&finite(scale),'Check the Weibull shape and lifetime scatter.');
  function add(start,end,kind,part){windows.push({start,end:Math.min(end,hours),kind,part});}
  for(const part of c.parts){
    const rng=stream(seed,'part',part.id);
    let spares=c.spareIds.includes(part.id)?d.spares:0,t=0;
    while(t<hours){
      const dt=part.mtbfHours*scale*(-Math.log(rng()))**(1/shape);
      assert(t+dt>t,'Failure intervals are below numerical precision.');
      t+=dt;
      if(t>=hours)break;
      if(rng()<s.recoveryPct/100){
        add(t,t+s.recoveryHours,'recovery',part.id);t+=s.recoveryHours;
      }else if(spares>0){
        spares--;add(t,t+s.switchHours,'switch',part.id);t+=s.switchHours;
      }else{add(t,hours,'terminal',part.id);break;}
    }
  }
  for(const [key,perYr,duration] of [['common cause',s.commonCausePerYear,s.commonRecoveryHours],
    ['upset',c.env.upsetsPerDay*yearDays,s.recoveryHours],['impact',c.env.impactRatePerYear,null]]){
    if(!(perYr>0))continue;
    const rng=stream(seed,key);
    let t=0;
    while(t<hours){
      const dt=-Math.log(rng())*yearDays*24/perYr;
      assert(t+dt>t,'Failure rate exceeds numerical precision.');
      t+=dt;
      if(t>=hours)break;
      if(duration==null){add(t,hours,'terminal',key);break;}
      add(t,t+duration,'recovery',key);
    }
  }
  // Count a simultaneous outage only once. No part can switch or recover
  // after the first permanent loss of service.
  windows.sort((a,b)=>a.start-b.start);
  let switches=0,recoveries=0,lostHours=0,events=0,terminalPart='';
  const merged=[];
  for(const w of windows){
    events++;
    if(w.kind==='switch')switches++;
    if(w.kind==='recovery')recoveries++;
    const prior=merged.at(-1);
    if(prior&&prior.end>=w.start)prior.end=Math.max(prior.end,w.end);
    else merged.push(w);
    if(w.kind==='terminal'){terminalPart=w.part;break;}
  }
  for(const w of merged)lostHours+=w.end-w.start;
  return {windows:merged,events,recoveries,switches,terminalPart,lostHours};
}
function project(c,s,d,draw,profile){
  const {m,v,b,p,env,life,days,months,eclipse,periodHours,ledger}=c;
  const factors=names.map((name,i)=>draw?factor(draw[i],s[name+'SigmaPct']):1);
  const [load,solar,aging,dose,drag,reliability]=factors;
  const faults=hardware(c,s,d,reliability,draw?.[7]);
  const bootstrap=draw?stream(draw[6],'block'):null;
  const annualDose=c.dose*dose;
  const decay=(s.annualArrayLossPct+env.surfaceLossPctPerYear)*aging+annualDose*env.damagePctPerKrad;
  const daylightW=c.solarW*solar*(1+d.addM2/v.panel.areaM2);
  const loadW=c.powerW*load,nominalWh=b.capacityWh+d.addWh;
  const charge=b.chargeEfficiencyPct/100,discharge=b.dischargeEfficiencyPct/100;
  const exhaust=9.80665*p.ispS,mass=m.finalMassKg+d.addedMassKg,fuel=m.propellantKg+d.addKg;
  const available=-exhaust*Math.log1p(-fuel/mass);
  // Already executed burns are in the source final wet mass. Do not budget
  // the same closed-loop stationkeeping intervals a second time.
  const arcYears=m.stationkeepingDeltaVMps>0?m.durationS/(86400*yearDays):0;
  const annualDv=c.forwardMpsYear*drag;
  const disposal=m.disposalMps+life.reserveMps;
  let health=b.initialHealthPct,energy=nominalWh*health*b.initialPct/10000;
  let initialSoc=b.initialPct,minBatteryPct=initialSoc,criticalDay=0,cycles=0,shortfallWh=0;
  let requested=0,timely=0,worstDayPct=100,worstMonthPct=100,daysBelow=0,monthsBelow=0;
  let populatedDays=0,populatedMonths=0,capacity=nominalWh*health/100;
  let source=0,iw=0;
  for(const {month,first,end} of months){
    let n=0,k=0,minSoc=100,shadowDays=0,generatedWh=0,outageHours=0,minimumDay=100;
    for(let day=first;day<end;day++){
      const frac=eclipse[day],sunlitH=24*(1-frac);
      const panelW=daylightW*Math.max(0,1-decay*(day+.5)/(100*yearDays));
      const drawWh=(loadW*24*frac+Math.max(0,loadW-panelW)*sunlitH)/discharge;
      const rechargeWh=Math.max(0,panelW-loadW)*sunlitH*charge;
      const initialEnergy=energy;
      // One eclipse followed by one recharge per orbit, using the day's
      // average generation and load. Handle daily drift over many orbits
      // analytically, retaining the deepest shadow deficit.
      const orbits=24/periodHours,netWh=rechargeWh-drawWh;
      const low=energy+Math.min(0,netWh)*Math.max(0,1-1/orbits)-drawWh/Math.max(1,orbits);
      const deficit=Math.max(0,-low);
      shortfallWh+=deficit;
      energy=Math.max(0,Math.min(capacity,energy+netWh+deficit));
      const used=Math.max(0,drawWh-deficit),charged=Math.max(0,used+energy-initialEnergy);
      const efc=(used+charged)/(2*nominalWh);
      cycles+=efc;
      const soc=capacity>0?Math.max(0,100*low/capacity):0;
      if(soc<minBatteryPct){minBatteryPct=soc;criticalDay=day+1;}
      minSoc=Math.min(minSoc,soc);
      health=Math.max(0,health-aging*(b.calendarFadePctPerYear/yearDays+b.cycleFadePctPer1000*efc/1000));
      capacity=nominalWh*health/100;
      energy=Math.min(energy,capacity);
      shadowDays+=frac;generatedWh+=panelW*sunlitH;
      if(bootstrap&&day%s.blockDays===0)source=Math.floor(bootstrap()*ledger.length);
      const row=ledger[source++];
      if(source===ledger.length)source=0;
      let lost=0;
      const h=day*24;
      while(iw<faults.windows.length){
        const w=faults.windows[iw];
        if(w.start>=h+24)break;
        lost+=Math.min(w.end,h+24)-Math.max(w.start,h);
        if(w.end>h+24)break;
        iw++;
      }
      outageHours+=lost;
      if(row.requested){
        // Expected timely count under uniform request placement within a
        // resampled day. Exposures lost to a fault stay in the denominator.
        const credited=row.delivered*Math.max(0,1-lost/24);
        const dayPct=100*credited/row.requested;
        n+=row.requested;k+=credited;populatedDays++;
        if(dayPct<s.dailyGoalPct)daysBelow++;
        minimumDay=Math.min(minimumDay,dayPct);
      }
    }
    const pct=n?100*k/n:null;
    requested+=n;timely+=k;
    if(n){
      populatedMonths++;worstDayPct=Math.min(worstDayPct,minimumDay);
      worstMonthPct=Math.min(worstMonthPct,pct);
      if(pct<s.monthlyGoalPct)monthsBelow++;
    }
    if(profile){
      const spent=annualDv*Math.max(0,end/yearDays-arcYears);
      profile.push({month,days:end-first,requested:n,expectedTimely:k,onTimePct:pct,worstDayPct:n?minimumDay:null,
        eclipsePct:100*shadowDays/(end-first),generatedWh,loadWh:loadW*24*(end-first),
        minBatteryPct:minSoc,batteryHealthPct:health,capacityWh:capacity,cycles,shortfallWh,
        arrayOutputPct:Math.max(0,100-decay*end/yearDays),doseKrad:annualDose*end/yearDays,
        stationkeepingMps:spent,remainingFuelKg:Math.max(0,fuel+mass*Math.expm1(-spent/exhaust)),
        disposalMarginMps:available-spent-disposal,outageHours});
    }
  }
  const doseKrad=annualDose*days/yearDays,disposalMarginMps=available-annualDv*Math.max(0,days/yearDays-arcYears)-disposal;
  const checks={
    'No service data':!requested,'Monthly delivery':monthsBelow>0,'Daily delivery':daysBelow>0,
    'Battery reserve':minBatteryPct<b.reservePct||shortfallWh>0||!health,
    'Dose limit':doseKrad>env.partLimitKrad,'Disposal reserve':disposalMarginMps<0,'Permanent loss':!!faults.terminalPart
  };
  const reasons=Object.keys(checks).filter(k=>checks[k]);
  return {pass:!reasons.length,reason:reasons.join(' | '),requested,expectedTimely:timely,onTimePct:requested?100*timely/requested:null,
    worstMonthPct:requested?worstMonthPct:null,worstDayPct:requested?worstDayPct:null,
    populatedMonths,monthsBelow,populatedDays,daysBelow,minBatteryPct,criticalDay,batteryHealthPct:health,
    cycles,shortfallWh,arrayOutputPct:Math.max(0,100-decay*days/yearDays),doseKrad,disposalMarginMps,
    hardwareAvailablePct:100*Math.max(0,1-faults.lostHours/(24*days)),failures:faults.events,
    recoveries:faults.recoveries,switches:faults.switches,terminalPart:faults.terminalPart,
    ...Object.fromEntries(names.map((name,i)=>[name+'Factor',factors[i]]))};
}

// Jansen's pick-freeze estimators on independent stochastic streams. Keep the
// two power factors together if their input normals are correlated.
function sensitivity(c,s,design){
  if(!s.runSensitivity)return [];
  const n=s.sensitivitySamples,field=objectiveFields[s.sensitivityGoal];
  const groups=s.loadSolarRho?[[0,1],[2],[3],[4],[5],[6],[7]]:dimensions.map((_,i)=>[i]);
  const first=groups.map(()=>0),total=groups.map(()=>0);
  const output=x=>{
    x[1]=correlated(x[0],x[1],s.loadSolarRho);
    const value=project(c,s,design,x)[field];
    return value==null?null:Number(value);
  };
  let count=0,mean=0,ss=0,unknown=false;
  for(let i=0;i<n;i++){
    const a=draw(s.seed,'A',i),b=draw(s.seed,'B',i);
    const ya=output(a.slice()),yb=output(b.slice());
    if(ya==null||yb==null){unknown=true;break;}
    for(const v of [ya,yb]){
      const delta=v-mean;mean+=delta/++count;ss+=delta*(v-mean);
    }
    for(let j=0;j<groups.length;j++){
      const ab=a.slice();
      for(const k of groups[j])ab[k]=b[k];
      const y=output(ab);
      if(y==null){unknown=true;break;}
      first[j]+=(yb-y)**2;
      total[j]+=(ya-y)**2;
    }
    if(unknown)break;
  }
  const variance=unknown?null:ss/(count-1);
  return groups.map((g,i)=>({
    input:g.map(k=>dimensions[k]).join(' + '),output:field,pairs:n,
    firstOrder:variance?1-first[i]/(2*n*variance):null,
    totalOrder:variance?total[i]/(2*n*variance):null,
    variance,status:unknown?'No requests in at least one resample':variance?'Estimated':'Constant output'
  }));
}
function percentile(rows,k,q){
  const values=rows.map(r=>r[k]);
  if(!values.every(finite))return null;
  values.sort((a,b)=>a-b);
  return values[Math.ceil(q*values.length)-1];
}
function aggregate(s,d,rows,z){
  const passed=rows.reduce((n,r)=>n+Number(r.pass),0),draws=rows.length;
  const ci=s.sampling==='Independent'?wilson(passed,draws,z):{lowerPct:null,upperPct:null};
  const passPct=100*passed/draws;
  const total=k=>rows.reduce((a,b)=>a+b[k],0);
  const requested=total('requested');
  const criterion=ci.lowerPct==null?'Exploratory':ci.lowerPct>=s.requiredPassPct?'Meets confidence goal':'Below confidence goal';
  return {design:d.id,draws,passed,passPct,...ci,criterion,
    pooledDeliveryPct:requested?100*total('expectedTimely')/requested:null,
    p05DeliveryPct:percentile(rows,'onTimePct',.05),p05WorstDayPct:percentile(rows,'worstDayPct',.05),
    p05WorstMonthPct:percentile(rows,'worstMonthPct',.05),
    p05MinBatteryPct:percentile(rows,'minBatteryPct',.05),p05DisposalMarginMps:percentile(rows,'disposalMarginMps',.05),
    p05AvailabilityPct:percentile(rows,'hardwareAvailablePct',.05),p95DoseKrad:percentile(rows,'doseKrad',.95),
    addedCostUsd:d.addedCostUsd,addedMassKg:d.addedMassKg,addWh:d.addWh,addM2:d.addM2,addKg:d.addKg,spares:d.spares};
}
function frontier(s,designs){
  const fields=s.paretoObjectives.split(',').map(key=>key.trim());
  const goals=fields.map(v=>v.slice(1));
  assert(new Set(goals).size===fields.length&&fields.every((f,i)=>/^[+-]/.test(f)&&Object.hasOwn(designs[0],goals[i])&&
    designs.every(d=>d[goals[i]]===null||finite(d[goals[i]]))),
    'Choose distinct numeric design columns with + for maximize or − for minimize, e.g. +passPct,-addedCostUsd.');
  const valid=d=>goals.every(k=>finite(d[k]));
  const dominates=(a,b)=>{
    let strict=false;
    for(let j=0;j<goals.length;j++){
      const k=goals[j],delta=(a[k]-b[k])*(fields[j][0]==='-'?-1:1);
      if(delta<0)return false;
      if(delta>0)strict=true;
    }
    return strict;
  };
  for(const row of designs){
    row.pareto=valid(row)?!designs.some(other=>valid(other)&&dominates(other,row)):null;
  }
  return designs.filter(d=>d.pareto);
}
export function lifetimeStudy(result,settings=result?.inputs?.lifetime){
  const s={...lifetimeDefaults(),...settings};
  validate(s);
  const c=prepare(result,s),grid=designGrid(c,s),baseline=[],designs=[],failures=[];
  const nominal=project(c,s,grid[0],null,baseline);
  const draws=sample(s),z=quantile(.5+s.confidencePct/200);
  let trials;
  for(const design of grid){
    const rows=draws.map((r,i)=>({trial:i+1,...project(c,s,design,r)}));
    if(design===grid[0])trials=rows;
    const stats=aggregate(s,design,rows,z);
    designs.push(stats);
    const counts=new Map();
    for(const row of rows)if(!row.pass){
      for(const reason of row.reason.split(' | '))counts.set(reason,(counts.get(reason)??0)+1);
    }
    for(const [reason,n] of counts)failures.push({design:design.id,reason,trials:n,draws:rows.length,incidencePct:100*n/rows.length});
  }
  const pareto=frontier(s,designs),sobol=sensitivity(c,s,grid[0]);
  const summary=[{...designs[0],projectedDays:c.days,sourceDays:c.ledger.length,service:c.source,sourceRequested:c.m.requested,
    sourceDelivered:c.m.delivered,sourceOnTimePct:100*c.m.delivered/c.m.requested,
    sampling:s.sampling,seed:s.seed,confidencePct:s.sampling==='Independent'?s.confidencePct:null,
    requiredPassPct:s.requiredPassPct,monthlyGoalPct:s.monthlyGoalPct,dailyGoalPct:s.dailyGoalPct,
    continuation:s.continuation,observedMpsYear:c.observedMpsYear,forwardMpsYear:c.forwardMpsYear,
    doseRateKradYear:c.dose,doseBasis:s.annualDoseKrad?'Specified':c.dose?'Mission average':'No dose input',
    noFaultDeliveryPct:nominal.onTimePct,noFaultMinBatteryPct:nominal.minBatteryPct,
    noFaultMarginMps:nominal.disposalMarginMps,noFaultStatus:nominal.reason||'Pass',
    candidateCount:grid.length,frontierCount:pareto.length}];
  return {summary,baseline,trials,designs,pareto,sensitivity:sobol,failures};
}
