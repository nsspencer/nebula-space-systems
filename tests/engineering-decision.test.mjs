import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {engineeringFixture,runMission} from '../public/engineering-mission.mjs';
import {designCases,runComparison,summarizeStudy,tradeDraw} from '../public/engineering-trades.mjs';
import {reviewProgram,validateProgram} from '../public/engineering-program.mjs';

const project=pntExample(true);
const config=()=>engineeringFixture(project);
const near=(x,y,tol=1e-10)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<tol,x+' vs '+y);
const design=(rows,label)=>rows.find(r=>r.design===label);
const by=(rows,id)=>rows.find(r=>r.id===id);

test('Strict Wide survey clears study, requirements and budgets, but mounting stress blocks Pareto',()=>{
  const c=config(),s=c.study;
  s.requireCompliance=true;
  s.alternatives=s.alternatives.filter(x=>['Wide survey','Combined redesign','Reserved CPU'].includes(x.name));
  s.alternatives.push(...['throughputMBps','ceilingPct'].map((x,i)=>({enabled:true,name:'Wide survey',
    path:'operations.processing.'+x,value:i?'90':'2.2'})));
  const r=runComparison(project,c,lib);
  const wide=design(r.trials,'Wide survey'),cpu=design(r.trials,'Reserved CPU');
  assert.equal(wide.passed,c.program.requirements.length);
  assert.equal(wide.budgetFailures,0);
  assert.equal(wide.criteriaPass,true);
  assert.equal(wide.pass,false);
  assert.match(wide.reason,/MOUNT.*minStressMarginMpa.*bus/);
  near(wide.minStressMarginMpa,-209.048634091645,1e-6);
  assert.equal(cpu.onTimePct,wide.onTimePct);
  assert.equal(cpu.feasible,true);
  assert.equal(cpu.pass,true);
  assert.equal(design(r.trials,'Combined redesign').budgetFailures,1);
  assert.deepEqual(r.summary.filter(x=>x.pareto).map(x=>x.design),['Reserved CPU']);
  assert.equal(r.gates.find(t=>t.design==='Wide survey'&&t.id==='MOUNT').parts,'bus');
  assert.ok(r.trials.every(t=>!('_gates' in t)));
  const exploratory=summarizeStudy({...s,requireCompliance:false},r.trials.map(t=>({...t,pass:t.criteriaPass})));
  assert.equal(design(exploratory.summary,'Wide survey').passPct,100);
  assert.equal(design(exploratory.summary,'Wide survey').pareto,false);
});

function caseStudy(){
  const x=config();
  // Isolate qualification, reliability and statistical checks.
  x.vehicle.components=x.vehicle.components.filter(c=>c.id==='clock');
  x.vehicle.components[0].mtbfHours=365.25*24/Math.log(2);
  x.operations.environment.designYears=1;
  const p=x.program;
  p.budgets=[];
  p.requirements=p.requirements.filter(v=>['SYS-01','NAV-01','CLK-01'].includes(v.id));
  p.failureModes.length=1;
  const metrics={onTimePct:99,availabilityPct:99,clockP95Ns:25,initialMassKg:5,finalMassKg:5,propellantKg:.2,altitudeKm:500,
    minStressMarginMpa:10,minLaunchMarginG:1,deploymentPass:true,minEmcMarginDb:3,minDoseMarginKrad:5,chargeMarginV:20,
    procedureFail:0,procedureUnknown:0};
  const samples=[{tS:0,dtS:4,powerW:2,fix:true},{tS:4,dtS:1,powerW:5,fix:false},{tS:5,dtS:7,powerW:8,fix:false}]
    .map(r=>({...r,nodeK_oscillator:300,railMarginW_logic:5,deviceW_clock:1,mode:'Science'}));
  const qualification={components:[{part:'clock',stressMarginMpa:10,doseMarginKrad:5}]};
  const run=baseline=>reviewProgram(p,{inputs:x,metrics,samples,qualification,baseline});
  return {x,p,metrics,samples,run};
}

test('Waivers are revision bound, keep physical failures visible and never become feasible',()=>{
  const {x,p,metrics,run}=caseStudy(),rule=by(p.gates,'MOUNT');
  assert.equal(run().decision.feasible,true);
  metrics.minStressMarginMpa=-12;
  rule.waiver='Development fixture';rule.reviewer='Structures';
  assert.equal(run().decision.status,'unknown');
  rule.evidenceRevision=by(run().gates,'MOUNT').revision;
  const review=run();
  assert.equal(review.decision.status,'waived');
  assert.equal(review.decision.feasible,false);
  assert.equal(by(review.gates,'MOUNT').verdict,'fail');
  assert.equal(review.metrics.gateWaived,1);
  x.vehicle.components[0].massKg+=.01;
  assert.equal(run().decision.status,'stale');
  rule.waiver='';rule.limit=-30;
  assert.equal(by(run().gates,'Floor/MOUNT').status,'fail');
  delete p.gates;
  assert.equal(run().decision.status,'fail');
  metrics.minStressMarginMpa=null;
  assert.equal(run().decision.status,'unknown');
  metrics.minStressMarginMpa=0;metrics.procedureUnknown=1;
  assert.equal(run().decision.status,'unknown');
  metrics.procedureUnknown=0;metrics.deploymentPass=false;
  assert.equal(run().decision.status,'fail');
});

test('Time weights use clipped overlap, finite duration and units, independently of row counts',()=>{
  const {p,samples,run}=caseStudy(),rule=p.requirements[0],result=()=>run().requirements[0];
  Object.assign(rule,{metric:'powerW',units:'W',statistic:'timeWeightedMean',startS:3,endS:7});
  near(result().value,(2+5+16)/4);
  assert.equal(result().totalS,4);
  rule.statistic='timeWeightedRms';near(result().value,Math.sqrt((4+25+128)/4));
  rule.statistic='integral';rule.units='Wh';near(result().value,23/3600);
  rule.units='J';near(result().value,23);
  Object.assign(rule,{metric:'fix',units:'%',statistic:'timeWeightedTruePct'});
  near(result().value,25);
  samples[2].fix=null;
  assert.equal(result().validPct,50);
  assert.equal(result().status,'unknown');
  rule.minValidPct=50;
  near(result().value,50);
  rule.endS=4;near(result().value,100);
  delete samples[0].dtS;
  assert.equal(result().status,'unknown');
});

test('Physical part, common rail, recovery effectiveness and parent requirements are traceable',()=>{
  const {x,p,samples,run}=caseStudy(),row=p.failureModes[0];
  Object.assign(row,{modeSharePct:100,detectionPct:50,recoveryPct:50});
  const first=run(),fm=first.failureModes[0];
  near(fm.occurrencePct,50);
  near(fm.undetectedPct,100*(1-Math.sqrt(.5)));
  near(fm.residualPct,100*(1-.5**.75));
  assert.equal(first.hardware[0].requirements,'CLK-01');
  assert.equal(first.hardware[0].risks,'R2');
  assert.equal(first.hardware[0].thermalMarginK,40);
  const baseline={review:first,inputs:structuredClone(x)};
  x.vehicle.rails.find(q=>q.id==='logic').maxA+=1;
  const changed=run(baseline).trace.find(r=>r.relation==='Failure mode'&&r.requirementId==='SYS-01');
  assert.equal(changed.via,'CLK-01');
  assert.equal(changed.impact,'changed');
  assert.match(changed.changed,/rails.logic.maxA/);
  delete samples[1].nodeK_oscillator;
  assert.equal(by(run().gates,'HOT').status,'unknown');
  samples[1].nodeK_oscillator=350;
  assert.equal(by(run().gates,'HOT').status,'fail');
  samples[1].nodeK_oscillator=300;
  row.part='uninstalled';
  assert.equal(run().metrics.unresolvedModes,1);
  assert.equal(run().decision.status,'unknown');
  assert.equal(run().failureModes[0].residualPct,null);
  p.failureModes.push({...row,id:'FM3'});
  assert.throws(()=>validateProgram(p),/100%/);
});

test('Evidence follows installed layout hardware and ignores display-only retention',()=>{
  const c=config();
  c.operations.timing.durationS=120;
  c.vehicle.patch.enabled=true;
  const simulate=()=>runMission(project,c,lib,{compact:true}).review;
  const first=simulate();
  c.baseline={inputs:structuredClone(c),review:first};
  c.operations.timing.keepEvery=12;
  const sparse=simulate();
  assert.deepEqual(sparse.hardware,first.hardware);
  assert.equal(by(sparse.gates,'MOUNT').revision,by(first.gates,'MOUNT').revision);
  assert.equal(by(sparse.requirements,'MASS-01').impact,'unchanged');
  c.signals.navigation.layout='dual';
  const extra=simulate();
  assert.equal(extra.hardware.length,first.hardware.length+1);
  assert.equal(extra.hardware.at(-1).partNumber,c.vehicle.patch.partNumber);
  for(const id of ['MASS-01','COST-01']){
    assert.equal(by(extra.requirements,id).impact,'changed');
    assert.match(extra.trace.find(x=>x.requirementId===id).changed,/signals.navigation.layout/);
  }
});

const trials=(name,values)=>values.map((objective,i)=>({design:name,trial:i+1,objective,
  status:'pass',pass:true,feasible:true,programCostUsd:10,reason:''}));
test('Paired statistics match by draw, rank the exact adverse tail, and exclude unconverged designs',()=>{
  const s=config().study;
  Object.assign(s,{draws:4,ranking:'tail mean',tailPct:37.5});
  const rows=[...trials('Reference',[1,4,3,9]),...trials('Alternate',[1,5,3,7]).reverse()];
  const result=summarizeStudy(s,rows);
  const pair=result.paired[0];
  near(pair.meanDelta,-.25);
  near(pair.deltaSE,Math.sqrt(4.75/12));
  assert.deepEqual([pair.pairs,pair.wins,pair.losses,pair.ties],[4,1,1,2]);
  near(pair.winPct,50);
  near(result.summary[0].rankObjective,(1+.5*3)/1.5);
  near(result.summary[0].lowPct,51.010916,1e-4);
  assert.deepEqual(result.convergence.filter(x=>x.design==='Reference').map(x=>x.draws),[1,2,4]);
  s.minimumLowerPct=80;
  assert.ok(summarizeStudy(s,rows).summary.every(x=>!x.pareto&&x.status==='criteria'));
  s.minimumLowerPct=0;
  s.maxIntervalWidthPct=10;
  assert.ok(summarizeStudy(s,rows).summary.every(x=>!x.pareto&&!x.converged&&x.status==='unconverged'));
  s.maxIntervalWidthPct=100;s.minimumDraws=5;
  assert.ok(summarizeStudy(s,rows).summary.every(x=>!x.pareto));
  s.minimumDraws=1;s.direction='minimize';
  near(design(summarizeStudy(s,rows).summary,'Alternate').rankObjective,(7+.5*5)/1.5);
  s.ranking='worst case';
  assert.deepEqual(summarizeStudy(s,rows).summary.filter(x=>x.pareto).map(x=>x.design),['Alternate']);
  rows[4].objective=null;
  const invalid=summarizeStudy(s,rows);
  assert.equal(invalid.paired[0].excluded,1);
  assert.equal(design(invalid.summary,'Alternate').status,'invalid');
  assert.equal(design(invalid.summary,'Alternate').pareto,false);
  assert.throws(()=>summarizeStudy(s,[...rows,rows[0]]),/duplicate/);
});

test('Common draws recover a known covariance and reveal drivers of ranking changes',()=>{
  const study=config().study;
  const draws=4096,paths=['vehicle.battery.initialPct','signals.clock.offsetPpb'];
  Object.assign(study,{draws,alternatives:[],uncertainties:paths.map((path,i)=>({
    path,enabled:true,distribution:'normal',low:0,high:i?3:2,group:'common',rho:i?-.5:1
  }))});
  const c={study,signals:{clock:{seed:18,offsetPpb:0}},vehicle:{battery:{initialPct:0}}};
  const rows=[];
  let meanX=0,meanY=0,xy=0;
  for(let i=0;i<draws;i++){
    const {vars}=tradeDraw(c,i);
    const x=vars[paths[0]],y=vars[paths[1]];
    meanX+=x/draws;meanY+=y/draws;xy+=x*y/draws;
    for(const design of ['Reference','Derived'])rows.push({design,trial:i+1,...vars,
      status:'pass',pass:true,feasible:true,programCostUsd:10,objective:design==='Reference'?x:x+y});
  }
  near(xy-meanX*meanY,-3,.25);
  const result=summarizeStudy(study,rows);
  near(result.sensitivity.find(x=>x.design==='Derived'&&x.input===paths[1]).deltaCorrelation,1);
  const before=tradeDraw(c,0).vars;
  study.seed++;
  assert.notDeepEqual(tradeDraw(c,0).vars,before);
});

test('Neither physical alternatives nor random draws can quietly change the decision rules',()=>{
  const c=config();
  c.study.alternatives[0].path='program.gates.0.limit';
  assert.throws(()=>designCases(c),/verification/);
  c.study.alternatives[0].path=c.study.uncertainties[0].path;
  c.study.uncertainties[0].enabled=true;
  assert.throws(()=>designCases(c),/overwrite/);
});
