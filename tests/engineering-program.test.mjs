import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {programDefaults,reviewProgram,programChoices,validateProgram,encounterRisk,lunarScreen,
  reviewPackage,inspectReviewPackage,mergeProgram} from '../public/engineering-program.mjs';
import {defaultVehicle} from '../public/engineering-vehicle.mjs';
import {defaultOperations} from '../public/engineering-settings.mjs';

const near=(a,b,tol=1e-10)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=tol,a+' vs '+b+' ± '+tol);
const clone=x=>structuredClone(x);
function fixture(){
  const inputs={program:programDefaults(),vehicle:defaultVehicle(),signals:{antenna:'Zenith',angle:0},
    operations:defaultOperations(),study:{seed:21},epoch:'2026-12-15T00:00:00Z'};
  inputs.vehicle.propulsion.propellantKg=.65;
  const metrics={onTimePct:97,availabilityPct:98,clockP95Ns:50,minBatteryPct:21,peakTemperatureK:310,
    peakStorageMB:120,initialMassKg:10,finalMassKg:9.95,propellantKg:.6,altitudeKm:550};
  const samples=Array.from({length:100},(_,i)=>({
    tS:i,mode:i<60?'Survey':'Ground',fix:i<95,powerW:i+1,temperatureK:i<97?285+i/10:310,
    cpuPct:i%10*10,propellantKg:.65-i/1980,clockNs:i<95?i:null
  }));
  return {inputs,metrics,samples};
}
const run=f=>reviewProgram(f.inputs.program,f);
const by=(rows,id)=>rows.find(r=>r.id===id);
const first=f=>run(f).requirements[0];

test('Requirements use evidence from the named metric and distinguish child failures',()=>{
  const f=fixture(),p=f.inputs.program;
  assert.equal(validateProgram(p),p);
  assert.deepEqual(programChoices.operator,['atLeast','atMost']);
  assert.equal(run(f).metrics.compliantPct,100);
  f.metrics.clockP95Ns=134;
  const r=run(f);
  assert.equal(r.metrics.failed,1);
  assert.equal(by(r.requirements,'CLK-01').margin,-34);
  assert.equal(r.requirements[0].status,'pass');
  assert.equal(r.requirements[0].subtree,'fail');
  f.metrics.clockP95Ns=null;
  const unknown=by(run(f).requirements,'CLK-01');
  assert.equal(unknown.status,'unknown');
  assert.equal(unknown.margin,null);
  p.requirements[0].metric='toString';
  assert.equal(first(f).status,'unknown');
});

test('Mode, time and population gates precede sampled statistics and missing observations remain visible',()=>{
  const f=fixture(),q=f.inputs.program.requirements[0];
  Object.assign(q,{metric:'clockNs',units:'ns',operator:'atMost',limit:100,statistic:'p95'});
  let r=first(f);
  assert.equal(r.status,'unknown');
  assert.equal(r.validPct,95);
  assert.equal(r.value,90);
  assert.equal(r.tS,90);
  q.minValidPct=95;
  assert.equal(first(f).status,'pass');
  Object.assign(q,{mode:'ground',startS:70,endS:80});
  r=first(f);assert.equal(r.total,11);assert.equal(r.tS,80);
  q.mode='absent';assert.equal(first(f).status,'unknown');
  Object.assign(q,{metric:'fix',units:'%',operator:'atLeast',limit:95,statistic:'truePct',mode:'',startS:0,endS:0});
  assert.equal(first(f).value,95);
  assert.equal(first(f).status,'pass');
  Object.assign(q,{metric:'powerW',units:'kW',operator:'atMost',limit:100,statistic:'max'});
  assert.equal(first(f).status,'unknown');
  q.units='W';
  for(const [statistic,value] of Object.entries({min:1,max:100,first:1,last:100,sum:5050,mean:50.5,rms:Math.sqrt(3383.5),p99:99})){
    q.statistic=statistic;near(first(f).value,value);
  }
});

test('Budget margins include growth, reserve and uncertainty in the adverse direction',()=>{
  const f=fixture(),b=f.inputs.program.budgets[1];
  Object.assign(b,{statistic:'max',mode:'Survey',growthPct:10,reserve:2,uncertainty:.5,limit:68});
  const top=run(f).budgets[1];
  near(top.value,60);near(top.margin,-.5);assert.equal(top.tS,59);
  assert.equal(run(f).metrics.budgetFailures,1);
  Object.assign(b,{statistic:'min',operator:'atLeast',mode:'Ground',limit:52});
  near(run(f).budgets[1].margin,.4);
  b.mode='invalid';assert.equal(run(f).metrics.budgetUnknown,1);
  const recorder=f.inputs.operations.processing;
  recorder.recorderMB=100;
  assert.equal(by(run(f).budgets,'STOR').margin,-20);
  delete recorder.recorderMB;
  assert.equal(by(run(f).budgets,'STOR').status,'unknown');
});

test('External evidence is revision bound to declared dependencies including physical part IDs',()=>{
  const f=fixture(),q=f.inputs.program.requirements[0];
  Object.assign(q,{method:'test',reference:'Bench 17',reviewer:'Taylor',evidenceValue:84,
    dependsOn:'vehicle.components.clock signals.angle'});
  assert.equal(first(f).status,'unknown');
  q.evidenceRevision=first(f).revision;
  assert.equal(first(f).status,'pass');
  f.inputs.vehicle.panel.areaM2*=2;
  assert.equal(first(f).status,'pass');
  f.inputs.vehicle.components.reverse();
  assert.equal(first(f).status,'pass');
  by(f.inputs.vehicle.components,'clock').massKg+=.01;
  assert.equal(first(f).status,'stale');
  assert.equal(first(f).margin,null);
  q.dependsOn='vehicle.components.missing';q.evidenceRevision=first(f).revision;
  assert.equal(first(f).status,'unknown');
  q.dependsOn='signals.angle';q.evidenceValue=2;q.evidenceRevision=first(f).revision;
  q.waiver='Temporary approval';
  assert.equal(first(f).status,'waived');
  assert.equal(first(f).verdict,'fail');
  assert.equal(run(f).metrics.waived,1);
  assert.ok(run(f).metrics.compliantPct<100);
  f.inputs.signals.angle+=30;
  assert.equal(first(f).status,'stale');
});

test('Semantic baseline reports only changed fields while distinguishing unchanged evidence',()=>{
  const f=fixture(),prior=run(f);
  f.baseline={review:prior,inputs:clone(f.inputs),metrics:clone(f.metrics)};
  f.inputs.signals.angle=25;f.metrics.clockP95Ns=100;
  const r=run(f);
  assert.deepEqual(r.changes,[{path:'signals.angle',previous:'0',current:'25'}]);
  assert.equal(by(r.requirements,'MASS-01').impact,'unchanged');
  assert.equal(by(r.requirements,'CLK-01').impact,'changed');
  assert.equal(by(r.requirements,'CLK-01').priorValue,50);
  assert.equal(r.manifest.reference,prior.manifest.inputSha256);
  assert.equal(f.baseline.inputs.signals.angle,0);
  const a=clone(f);a.inputs=Object.fromEntries(Object.entries(f.inputs).reverse());
  assert.equal(run(a).manifest.inputSha256,r.manifest.inputSha256);
});

test('Schedule respects precedence and uses the longest path. Costs count shared parts once.',()=>{
  const f=fixture(),p=f.inputs.program;
  p.cost={spacecraft:2,replacements:1,launches:2,launchUsd:500,launchPerKgUsd:100,
    unitIntegrationUsd:20,operationsYearUsd:90,reservePct:10};
  const task=(id,after,d)=>({id,name:id,after,optimisticDays:d,likelyDays:d,pessimisticDays:d,costUsd:100});
  p.work=[task('D','B C',1),task('A','',3),task('B','A',5),task('C','A',3)];
  p.risks=[];
  const r=run(f);
  assert.equal(r.metrics.programDays,9);
  assert.equal(by(r.schedule,'C').slackDays,2);
  assert.equal(by(r.schedule,'C').critical,false);
  assert.equal(by(r.schedule,'B').critical,true);
  const base=230950*3+4000+60+270+400;
  near(r.metrics.programCostUsd,1.1*base,1e-8);
  f.inputs.operations.environment.designYears=0;
  assert.equal(run(f).metrics.operationsUsd,0);
  f.inputs.vehicle.components.push(f.inputs.vehicle.components[0]);
  assert.throws(()=>run(f),/once/);
});

test('Single faults, redundancy, common causes and unknown MTBF propagate into the cost model',()=>{
  const f=fixture(),risk=f.inputs.program.risks[1];
  f.inputs.operations.environment.designYears=1;
  for(const id of ['cpu','clock'])by(f.inputs.vehicle.components,id).mtbfHours=365.25*24/Math.log(2);
  Object.assign(risk,{parts:'clock cpu',commonCausePct:10,reductionPct:20,impactUsd:1000});
  near(run(f).risks[1].likelihoodPct,77.5);
  risk.likelihood='parallel';
  near(run(f).risks[1].likelihoodPct,32.5);
  near(run(f).risks[1].expectedUsd,260);
  risk.parts='clock absent';
  const r=run(f);
  assert.equal(r.metrics.programCostUsd,null);
  assert.equal(r.risks[1].residualPct,null);
  assert.equal(by(r.requirements,'COST-01').status,'unknown');
});

test('Decay integral matches a separate altitude-domain sum and disposal impulse reproduces the perigee',()=>{
  const f=fixture(),life=f.inputs.program.life,m=run(f).metrics;
  const mu=3.98600435507e14,earth=6378137,a=earth+550000;
  let seconds=0;
  for(let h=150005;h<550000;h+=10){
    const rho=2e-13*Math.exp((550000-h)/62000);
    const v=Math.sqrt(mu/(earth+h)),drag=.5*2.2*.06*rho*v*v/9.95;
    seconds+=10*(.5*mu/(earth+h)**2)/(v*drag);
  }
  near(m.decayYears,seconds/(365.25*86400),2e-8);
  near(m.slowDecayYears/m.fastDecayYears,4);
  const v=Math.sqrt(mu/a)-m.disposalMps;
  const eccentricity=1-v*v*a/mu;
  near(a*(1-eccentricity)/(1+eccentricity)-earth,life.disposalPerigeeKm*1000,1e-7);
  near(f.metrics.finalMassKg*(1-Math.exp(-m.availableMps/(225*9.80665))),f.metrics.propellantKg);
  f.metrics.altitudeKm=2500;
  assert.equal(run(f).metrics.decayYears,null);
  delete f.metrics.propellantKg;assert.equal(run(f).metrics.disposalMarginMps,null);
});

test('Published Chan encounter cases match Orekit rounded references',()=>{
  // Chan 1–4 in Orekit Alfano2005Test. Published tolerances are absolute 1e-6.
  // https://raw.githubusercontent.com/CS-SI/Orekit/develop/src/test/java/org/orekit/ssa/collision/shorttermencounter/probability/twod/Alfano2005Test.java
  const e=programDefaults().encounters[0];
  for(const [missXM,missYM,sigmaYM,expected] of [
    [0,10,50,.009742],[10,0,50,.009181],[0,10,75,.006571],[10,0,75,.006125]
  ]){
    const r=encounterRisk({...e,missXM,missYM,sigmaYM});
    near(r.probability,expected,1e-6);near(r.closestS,10);near(r.missM,10);
  }
});

test('Encounter quadrature handles unequal and rotated covariance, missing data and noncrossing windows',()=>{
  const e=programDefaults().encounters[0];
  Object.assign(e,{missXM:0,missYM:0,sigmaXM:5,sigmaYM:5});
  for(const hardBodyM of [.001,1,5,30,100])near(encounterRisk({...e,hardBodyM}).probability,-Math.expm1(-(hardBodyM**2)/50),1e-12);
  // Rotating diag(1, 9) by 45 degrees gives diagonal 5 and off-diagonal 4.
  near(encounterRisk({...e,sigmaXM:1,sigmaYM:3}).probability,
    encounterRisk({...e,sigmaXM:Math.sqrt(5),sigmaYM:Math.sqrt(5),correlation:.8}).probability,1e-11);
  assert.equal(encounterRisk({...e,covariance:'absent'}).probability,null);
  assert.equal(encounterRisk({...e,normalRateMps:0}).probability,null);
  const outside=encounterRisk({...e,windowS:5});assert.equal(outside.probability,null);near(outside.missM,15000);
});

test('Lunar circular screen agrees with independent vector counting for one revolution',()=>{
  const b={...programDefaults().lunar,inclinationDeg:0,siteLatitudeDeg:5,sunBetaDeg:20,minimumElevationDeg:10};
  const r=lunarScreen(b),a=1837.4,radius=1737.4,N=200000,rad=Math.PI/180;
  let visible=0,shadow=0;
  for(let j=0;j<N;j++){
    const theta=2*Math.PI*(j+.5)/N,X=a*Math.cos(theta),Y=a*Math.sin(theta),toSun=X*Math.cos(20*rad);
    const along=X*Math.cos(5*rad)-radius,perp=Math.hypot(Y,X*Math.sin(5*rad));
    if(Math.atan2(along,perp)>=10*rad)visible++;
    if(toSun<0&&Math.hypot(X*Math.sin(20*rad),Y)<radius)shadow++;
  }
  near(r.lunarVisibleS,visible*r.lunarPeriodS/N,2*r.lunarPeriodS/N);
  near(r.lunarEclipseS,shadow*r.lunarPeriodS/N,2*r.lunarPeriodS/N);
  near(r.lunarSpeedMps*r.lunarPeriodS/1000,2*Math.PI*a,1e-9);
  near(lunarScreen({...b,siteLatitudeDeg:90,sunBetaDeg:90}).lunarVisibleS,0);
  near(lunarScreen({...b,siteLatitudeDeg:90,sunBetaDeg:90}).lunarEclipseS,0);
  const f=fixture();f.inputs.program.lunar.enabled=true;
  assert.ok(run(f).metrics.lunarVisibleS>0);
});

test('Review exchange preserves private fields and detects changed files, redacted output contains only counts',()=>{
  const f=fixture(),r=run(f);
  const full=reviewPackage(f.inputs,r),body=inspectReviewPackage(full);
  assert.deepEqual(body.inputs,f.inputs);
  assert.deepEqual(body.review,r);
  assert.throws(()=>inspectReviewPackage(full.replace('Zenith','Nadir')),/checksum/);
  const safe=reviewPackage(f.inputs,r,{redacted:true});
  assert.doesNotMatch(safe,/Zenith|SYS-01|Sable|programCostUsd|latDeg|reference|user|name|epoch|owner|2026-/i);
  assert.equal(inspectReviewPackage(safe).counts.passed,r.metrics.passed);
  const forged=JSON.parse(safe);
  delete forged.checksum;
  forged.extra='private';
  const sort=v=>v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])])):v;
  forged.checksum=createHash('sha256').update(JSON.stringify(sort(forged))).digest('hex');
  assert.throws(()=>inspectReviewPackage(JSON.stringify(forged)),/Unexpected/);
  f.inputs.vehicle.panel.areaM2++;
  assert.throws(()=>reviewPackage(f.inputs,r),/Recalculate/);
});

test('Review merge preserves local edits and reports concurrent edits or cross-branch cycles',()=>{
  const base=programDefaults(),a=clone(base),b=clone(base);
  a.requirements[0].owner='Mission operations';
  b.requirements[0].limit=99;
  b.reviews[0].comment='Complete';
  const {program,conflicts}=mergeProgram(base,a,b);
  assert.deepEqual(conflicts,[]);
  assert.equal(program.requirements[0].owner,'Mission operations');
  assert.equal(program.requirements[0].limit,99);
  b.requirements[0].owner='Planning';
  const conflict=mergeProgram(base,a,b);
  assert.equal(conflict.conflicts[0].path,'requirements.SYS-01.owner');
  assert.equal(conflict.program.requirements[0].owner,'Mission operations');
  const c=clone(base),d=clone(base);
  c.work[1].after='software';d.work[2].after='parts';
  assert.match(mergeProgram(base,c,d).conflicts[0].incoming,/circular/);
});

test('Program validation rejects impossible settings before solving',()=>{
  for(const [edit,pattern] of [
    [p=>p.requirements[0].parent='CLK-01',/circular/],
    [p=>p.requirements[0].parent='no-such-parent',/missing/],
    [p=>p.requirements[0].mode='Sweep',/sample statistic/],
    [p=>p.requirements[0].minValidPct=101,/100%/],
    [p=>p.budgets[1].id=p.budgets[0].id,/unique/],
    [p=>p.encounters[0].correlation=1,/positive-definite/],
    [p=>p.risks[1].parts='cpu cpu',/distinct/],
    [p=>p.work[0].after='test',/circular/],
    [p=>p.life.scaleHeightKm=0,/density/],
    [p=>p.lunar.siteLatitudeDeg=91,/lunar/],
    [p=>p.cost.launches=1.5,/whole/],
    [p=>p.reviews[0].extra='unsupported',/Unsupported/]
  ]){
    const p=programDefaults();edit(p);assert.throws(()=>validateProgram(p),pattern);
  }
});
