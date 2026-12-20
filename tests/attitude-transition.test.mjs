import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {importScenario,validateScenario,exportScenario} from '../public/scenarios.mjs';
import {satelliteRecord,busSolution,busSchedule} from '../public/astro.mjs';
import {angle,compose,rotate} from '../public/component-math.mjs';
const X=[1,0,0],Z=[0,0,1],sun=[.5,Math.sqrt(.75),0];
const obstacle={name:'Bright object',source:'inertial',direction:sun,body:X,angle:22};
const limits={mode:'sCurve',rate:12,acceleration:4,jerk:3,step:.5,settle:3,zones:[obstacle]};
const base=readFileSync(new URL('../validation/inputs/Blue-Ridge.json',import.meta.url),'utf8');
function scenario(slew=limits,second=80,end=110){
  const p=importScenario(base),spec=p.records[0][16];
  spec.attitudeProgram={version:1,epoch:p.start,schedule:{mode:'priority',start:p.start,end:p.start+end*1000,step:2,slew},
    rules:[{kind:'fixed',frame:'TEME',start:0,stop:10},{kind:'fixed',frame:'TEME',roll:120,start:second,stop:end}]};
  return validateScenario(p);
}
const make=p=>satelliteRecord(p.records[0],lib);
const near=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);
test('both endpoints clear but the direct arc crosses a keep-out, and the planned detour stays clear on a 10 ms grid',t=>{
  const p=scenario(),orbit=make(p);
  const plan=busSchedule(orbit,lib);
  const axis=s=>busSolution(orbit,p.start+1000*s,lib).realized.axes[0];
  near(angle(axis(5),sun),60);near(angle(axis(85),sun),60);
  near(angle(rotate(X,Z,60),sun),0);
  assert.equal(plan.transitions?.length,1);
  assert.equal(plan.transitions[0].legs.length,2);
  const pose=s=>busSolution(orbit,p.start+1000*s,lib).realized;
  let least=180,speed=0,bodySpeed=0,prior=pose(10);
  for(let i=1001;i<=8000;i++){
    const current=pose(i/100);
    least=Math.min(least,angle(current.axes[0],sun)-obstacle.angle);
    speed=Math.max(speed,angle(prior.axes[0],current.axes[0])*100);
    const chord=Math.hypot(...current.q.map((v,j)=>v-prior.q[j]));
    bodySpeed=Math.max(bodySpeed,400*180/Math.PI*Math.asin(chord/2));
    prior=current;
  }
  t.diagnostic(JSON.stringify({least,speed,bodySpeed}));
  near(bodySpeed,plan.transitions[0].peakRate,.001);
  assert.ok(bodySpeed<=12+1e-7);
  assert.ok(least>0&&speed<=12+1e-7);
  near(least,plan.transitions[0].clearance,.001);
  assert.equal(plan.violations.length,0);
});

import {motionLaw,motionAt,validateSlew,zoneMargin,constraintReader,planTransitions} from '../public/attitude-transition.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createEvaluator} from '../public/components.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {solveLabTrade,labTradeProject,labTradeOptions} from '../public/lab-trade.mjs';

test('analytic rate, triangular, trapezoidal, minimum, jerk-limited and quintic times and endpoint conditions',()=>{
  const check=(mode,duration,d=120,extra={})=>{
    const law=motionLaw(d,Z,{rate:12,mode,...extra});
    near(law.duration,duration);
    const state=u=>motionAt(law,d,u);
    near(state(0).value,0);near(state(.5).value,d/2);near(state(1).value,d);
    if(mode!=='rate'){
      near(state(0).rate,0);near(state(1).rate,0);
    }
    for(let k=0;k<=1000;k++){
      const s=state(k/1000);
      assert.ok(s.rate>=-1e-10&&s.rate<=12+1e-10);
      assert.ok(Math.abs(s.acceleration)<=(extra.acceleration??Infinity)+1e-9);
      assert.ok(Math.abs(s.jerk)<=(extra.jerk??Infinity)+1e-9);
    }
  };
  check('rate',10);check('trapezoid',13,120,{acceleration:4});
  check('minimum',4,16,{acceleration:4});check('spline',18.75);
  check('sCurve',4,6,{jerk:3});check('sCurve',6,18,{jerk:3,acceleration:3});
  check('sCurve',15,120,{jerk:3,acceleration:3});
  check('minimum',24,120,{jerk:3,acceleration:3,rateAxes:[0,0,6],jerkAxes:[0,0,1.5]});
});
test('off-axis body bounds and Euler torque inequalities including gyroscopic coupling',()=>{
  const axis=[.36,.48,.8],inertia=[12,10,5],torque=[.02,.01,.004],d=143;
  const a=motionLaw(d,axis,{mode:'spline',rate:30,rateAxes:[0,2.4,0],accelerationAxes:[.36,0,0],jerkAxes:[0,0,.16]});
  assert.ok(a.rate<=5+1e-9&&a.acceleration<=1+1e-9&&a.jerk<=.2+1e-9);
  const law=motionLaw(d,axis,{mode:'torque',rate:30,inertia,torque});
  for(let k=0;k<=1000;k++){
    const state=motionAt(law,d,k/1000),v=state.rate*Math.PI/180,alpha=state.acceleration*Math.PI/180;
    for(let i=0;i<3;i++){
      const j=(i+1)%3,m=(i+2)%3;
      const moment=axis[i]*alpha*inertia[i]+v*v*axis[j]*axis[m]*(inertia[m]-inertia[j]);
      assert.ok(Math.abs(moment)<=torque[i]+1e-9);
    }
  }
});
test('settling delays acquisition, with dwell, hard start and fixed-duration failures reported',()=>{
  const opts={mode:'trapezoid',rate:12,acceleration:4,settle:2};
  const solve=(extra,dwell=0)=>{
    const p=scenario({...opts,...extra},15,40);
    p.records[0][16].attitudeProgram.rules[1].dwell=dwell;
    const plan=busSchedule(make(validateScenario(p)),lib);
    return {...plan,t:p.start};
  };
  const late=solve({},15);
  assert.equal(late.selected[1].start,late.t+25000);
  assert.equal(late.transitions[0].end,late.t+23000);
  assert.equal(late.selected[1].delayMs,10000);
  for(const r of [solve({},16),solve({allowLate:false})]){
    assert.equal(r.blocked[0].shortfallMs,10000);
    assert.equal(r.selected.length,1);
  }
  assert.match(solve({mode:'time',seconds:12}).blocked[0].reason,/Fixed duration/);
  const timed=solve({mode:'time',seconds:20});
  assert.equal(timed.transitions[0].duration,20000);
  near(timed.transitions[0].peakRate,11.25);
});
test('a 0.0001 degree cone between samples, containment, reserve and apparent disk radius',()=>{
  const solve=z=>busSchedule(make(scenario({...limits,step:90,search:'direct',reserve:.00001,zones:[z]})),lib);
  for(const z of [{...obstacle,direction:rotate(X,Z,31.123),angle:.0001},
    {...obstacle,mode:'contain',angle:140,direction:sun.map(v=>-v)},{...obstacle,angle:90,direction:Z}]){
    assert.match(solve(z).blocked[0].reason,/No clear route/);
  }
  const axes=[X,[0,1,0],Z],disk={direction:sun,radius:23};
  near(zoneMargin(obstacle,axes,disk),15);
  near(zoneMargin({...obstacle,mode:'contain'},axes,disk),-61);
});
test('a moving vector crossing between sample times blocks a hold, and a missing direction is explicit',()=>{
  const s={...limits,search:'direct',step:1,zones:[{...obstacle,angle:.005,source:'sun'}]};
  const plan={start:0,end:30000,selected:[{start:15000,end:30000,rule:0}],rejections:[]};
  const solve=get=>planTransitions(plan,{rules:[{}]},s,constraintReader(s,get),()=>({axes:[X,[0,1,0],Z]}));
  assert.match(solve(()=>null).blocked[0].reason,/Missing reference/);
  const turn=solve((_,t)=>({direction:rotate(X,Z,(t-4221)*.004)}));
  assert.match(turn.blocked[0]?.reason??'',/No clear route/);
});
test('realized telemetry can violate a cone while planned slew is safe, removing dwell credit',()=>{
  const p=scenario(),a=p.records[0][16].attitudeProgram;
  a.actualCsv='0,0,0,0.5,0.866025403784\n110,0,0,0.5,0.866025403784';
  a.schedule.assess={step:.2,settle:0,tolerance:90};
  const plan=busSchedule(make(validateScenario(p)),lib);
  assert.equal(plan.transitions.length,1);
  assert.equal(plan.violations.length,1);
  assert.equal(plan.violations[0].end-plan.violations[0].start,110000);
  assert.ok(plan.decisions.every(w=>!w.met&&w.reason==='Pointing constraint'));
});
test('reject incompatible motion settings and ambiguous identities',()=>{
  for(const patch of [{mode:'rate'},{mode:'trapezoid'},{mode:'sCurve',jerk:0},{rateAxes:[0,-1,1]},
    {mode:'torque',torque:X,inertia:X},{zones:[{...obstacle,body:[0,0,0]}]},
    {zones:[obstacle,{...obstacle,uid:1}]}])
    assert.throws(()=>validateSlew({schedule:{slew:{...limits,...patch}}}),/Slew planner/);
});
test('persist Workbench vector cone, timing, scalar outputs, trade study and promotion',()=>{
  const p=scenario(),satellite='sat:'+p.records[0][0],a=p.records[0][16].attitudeProgram;
  p.end=a.schedule.end;p.time=p.start;
  p.lab.nodes.push(makeNode('beacon','fixedVector',{refs:{object:satellite},params:{frame:'TEME',x:.5,y:Math.sqrt(.75),z:0}}));
  a.schedule.slew.zones=[{...obstacle,source:'workbench:beacon'}];
  for(const op of ['busClearance','slewRateCommand','slewAcceleration','slewJerk'])
    p.lab.nodes.push(makeNode('trace-'+op,op,{refs:{satellite}}));
  p.lab.nodes.push(makeNode('turn','assignmentWindow',{refs:{satellite},params:{series:'transitions',rule:2}}));
  const project=importScenario(exportScenario(validateScenario(p),{includePrivate:true}));
  const graph=buildGraph(project),ev=createEvaluator({project,objects:graph.objects,library:lib});
  const orbit=make(project),[w]=busSchedule(orbit,lib).transitions;
  assert.equal(w.legs.length,2);
  assert.deepEqual(ev.intervals('turn',p.start,p.start+110000,60),[{start:w.start,end:w.end}]);
  const t=w.start+500,s=busSolution(orbit,t,lib);
  near(ev.at('trace-busClearance',t),s.clearance);
  near(ev.at('trace-slewRateCommand',t),s.commanded.rate);
  near(ev.at('trace-slewAcceleration',t),s.slewAcceleration);
  near(ev.at('trace-slewJerk',t),s.slewJerk);
  assert.equal(ev.at('trace-slewRateCommand',p.start),null);
  const inputs=labTradeOptions(graph).inputs;
  for(const key of ['zone1_angle','slew_rate'])assert.ok(inputs.some(n=>n.key===key));
  const recipe={dimensions:[{node:satellite,key:'slew_rate',values:[6,12]}],metrics:[{node:'turn',stat:'duration',direction:'min'}],stepSeconds:60};
  const cases=solveLabTrade(project,recipe,lib);
  const byRate=r=>cases.rows.find(w=>w.parameters.p0===r).m0;
  assert.ok(byRate(6)>byRate(12),JSON.stringify(cases.rows.map(w=>[w.parameters,w.m0,w.missing])));
  for(const row of cases.rows){
    const saved=labTradeProject(project,recipe,row.index,lib);
    near(busSchedule(make(saved),lib).transitions[0].duration/1000,row.m0);
  }
});

test('repeated seeks reuse frozen routes across records without stale body bounds or shared mutation',t=>{
  const p=scenario({...limits,reserve:.11}),r=p.records[0],at=p.start+63000;
  const sample=record=>busSolution(satelliteRecord(structuredClone(record),lib),at,lib);
  const begin=performance.now(),first=sample(r),cold=performance.now()-begin;
  assert.equal(first.transition.legs.length,2);
  assert.throws(()=>first.transition.legs[0].law.phases[0].jerk++,TypeError);
  const start=performance.now();
  for(let i=0;i<50;i++)assert.equal(sample(r).transition,first.transition);
  t.diagnostic(JSON.stringify({cold,warm:(performance.now()-start)/50}));
  const q=structuredClone(r);
  q[16].attitudeProgram.schedule.slew.rateAxes=[3,3,3];
  const turn=sample(q).transition;
  assert.notEqual(turn,first.transition);
  assert.ok(turn.duration>first.transition.duration);
  assert.equal(sample(r).transition,first.transition);
});

import {legPose} from '../public/attitude-transition.mjs';
import {arc} from '../public/attitude-history.mjs';
import {norm,scale,sub,resolve,frameAxes} from '../public/component-math.mjs';
const tracking={mode:'sCurve',handoff:'match',minRamp:.25,handoffStep:.125,rate:15,acceleration:6,jerk:12,step:.5,settle:2};
function rolling(patch={},params={}){
  const p=scenario({...tracking,...patch},50,110);
  p.records[0][16].attitudeProgram.rules[1]={kind:'spin',frame:'TEME',start:50,stop:90,roll:60,spin:8,...params};
  return validateScenario(p);
}
test('spin acquisition, settling and release match the closed form on both sides of each handoff',t=>{
  const p=importScenario(exportScenario(rolling(),{includePrivate:true})),orbit=make(p);
  const plan=busSchedule(orbit,lib),[turn,entry,release]=plan.transitions;
  assert.deepEqual(plan.blocked,[]);
  assert.equal(plan.transitions.length,3);
  assert.equal(entry.end,p.start+50000);
  assert.equal(release.start,p.start+90000);
  for(const row of [entry,release]){
    near(row.duration,2000,.001);
    near(row.distance,8);near(row.peakRate,8);
    const l=structuredClone(row.legs[0]);
    for(let i=0;i<=100;i++){
      const u=i/100,pose=legPose(l,row===entry?l.end-20*i:l.start+20*i);
      near(pose.rate,8*(1-3*u*u+2*u**3));near(pose.acceleration,24*u*(1-u));
      near(pose.jerk,12*Math.abs(2*u-1));
      near(pose.bodyRate[2],pose.rate);
    }
  }
  const sample=ms=>busSolution(orbit,p.start+ms,lib);
  assert.equal(plan.preparations[0].start,entry.end);
  assert.equal(plan.selected[1].start,p.start+52000);
  assert.equal(sample(51000).preparing.reason,'Settle while tracking');
  assert.equal(sample(51000).assignment,null);
  assert.equal(sample(52000).assignment.rule,1);
  near(angle(sample(48000).commanded.axes[0],rotate(X,Z,52)),0);
  near(angle(sample(95000).commanded.axes[0],rotate(X,Z,388)),0);
  for(const b of [48000,50000,90000,92000]){
    const w=i=>scale(arc(sample(i).commanded.q,sample(i+1).commanded.q),1000);
    const diff=norm(sub(w(b-1),w(b)));
    assert.ok(diff<.000003,diff);
  }
  assert.equal(turn.end,entry.start);
  t.diagnostic(JSON.stringify(plan.transitions.map(r=>[r.reason,r.duration,r.peakRate])));
});
test('precessing handoff motion is consistent with independently differenced rotations and body derivatives',t=>{
  const p=rolling({rateAxes:[12,12,12],accelerationAxes:[4,4,4],jerkAxes:[11,11,11]},{precession:3,cone:57});
  const orbit=make(p),plan=busSchedule(orbit,lib);
  assert.deepEqual(plan.blocked,[]);
  const sample=t=>busSolution(orbit,t,lib).commanded;
  const spin=t=>resolve(sample(t).axes,scale(arc(sample(t-1).q,sample(t+1).q),500));
  const alpha=t=>scale(sub(spin(t+2),spin(t-2)),250);
  const jerk=t=>scale(sub(alpha(t+3),alpha(t-3)),1000/6);
  let dv=0,da=0,dj=0;
  const parts=plan.transitions.filter(w=>w.legs[0].ramp);
  assert.equal(parts.length,2);
  for(const w of parts){
    for(let time=w.start+7;time<w.end-7;time+=23){
      const pose=legPose(w.legs[0],time);
      dv=Math.max(dv,norm(sub(spin(time),pose.bodyRate)));
      da=Math.max(da,norm(sub(alpha(time),pose.bodyAcceleration)));
      dj=Math.max(dj,norm(sub(jerk(time),pose.bodyJerk)));
      assert.ok(pose.rate<=15&&pose.acceleration<=6&&pose.jerk<=12);
      assert.ok(pose.bodyAcceleration.every(x=>Math.abs(x)<=4));
    }
    const join=w.legs[0].ramp.sign===1?w.start:w.end;
    near(norm(sub(spin(join-1),spin(join+1))),0,.01);
    near(norm(sub(alpha(join-3),alpha(join+3))),0,.05);
  }
  t.diagnostic(JSON.stringify({dv,da,dj}));
  assert.ok(dv<3e-6&&da<1e-5&&dj<.0005);
});
test('matching respects hard start, minimum dwell, body-axis bounds, endpoint exclusion and torque',()=>{
  const blocked=(opts,params)=>busSchedule(make(rolling(opts,params)),lib).blocked[0]?.reason;
  assert.match(blocked({rateAxes:[0,0,6]}),/rate exceeds/);
  assert.match(blocked({mode:'torque',torque:[.0001,.0001,.0001],inertia:[5,6,7]}),/bounded tracking ramp/);
  assert.match(blocked({allowLate:false,settle:0},{start:11}),/Insufficient/);
  assert.match(blocked({allowLate:false}),/hard start/);
  assert.match(blocked({},{dwell:39}),/dwell/);
  assert.match(blocked({zones:[{...obstacle,angle:.001,direction:rotate(X,Z,56)}]}),/ramp blocked/);
  for(const opts of [{handoff:'any'},{handoffStep:.0001},{minRamp:0},{mode:'rate',acceleration:0,jerk:0}])
    assert.throws(()=>rolling(opts));
});
test('real Blue Ridge ground pass uses both ramps, with continuous boresight at geometric contact edges',t=>{
  const p=scenario({...tracking,rate:5,step:2},80,110);
  const program=p.records[0][16].attitudeProgram;
  program.schedule.end=p.end;program.schedule.step=30;
  program.rules=[{kind:'target',target:'point:'+p.targets[0].id,mask:10}];
  const orbit=make(validateScenario(p)),plan=busSchedule(orbit,lib);
  assert.ok(plan.contacts.length);
  assert.deepEqual(plan.blocked,[]);
  const sample=time=>busSolution(orbit,time,lib).commanded;
  const turn=time=>scale(arc(sample(time).q,sample(time+5).q),200);
  let peak=0;
  for(const w of plan.contacts){
    for(const time of [w.start,w.end])peak=Math.max(peak,norm(sub(turn(time),turn(time-5))));
  }
  t.diagnostic(JSON.stringify({contacts:plan.contacts.length,peak}));
  assert.ok(peak<.01);
  assert.equal(plan.transitions.filter(w=>w.legs[0].ramp).length,2*plan.contacts.length);
});

function competing(mode='value',optimize=true){
  const p=scenario({...tracking,settle:0,allowLate:false,rate:5});
  const a=p.records[0][16].attitudeProgram;
  a.schedule.mode=mode;a.schedule.slew.optimize=optimize;
  const pose=(start,stop,roll,weight)=>({kind:'fixed',frame:'TEME',start,stop,roll,weight});
  a.rules=[pose(0,10,0,20),pose(15,35,150,10),pose(15,35,5,9),pose(44,64,10,5),pose(75,95,15,1)];
  return validateScenario(p);
}
test('the motion-aware optimizer replaces the unreachable winner and commands the alternative in place of the raw winner',()=>{
  for(const mode of ['value','duration']){
    const p=competing(mode),orbit=make(p),plan=busSchedule(orbit,lib),first=busSchedule(make(competing(mode,false)),lib);
    assert.deepEqual(plan.requestedAssignments.map(w=>w.rule),[0,1,3,4]);
    assert.deepEqual(plan.selected.map(w=>w.rule),[0,2,3,4]);
    assert.equal(plan.blocked[0].rule,1);
    assert.equal(plan.selectionScore,mode==='duration'?520:36);
    assert.equal(plan.score,mode==='duration'?500:35);
    assert.ok(plan.score>first.score);
    assert.ok(plan.routesChecked>=5);
    for(const i of [49,17,80,19]){
      const sample=busSolution(orbit,p.start+i*1000,lib);
      const target=i>75?4:i>40?3:2;
      assert.equal(sample.segment,target);
      assert.equal(sample.assignment.rule,target);
      near(angle(sample.realized.axes[0],rotate(X,Z,(target-1)*5)),0);
    }
    const b=competing(mode);b.records[0][16].attitudeProgram.schedule.gap=6;
    assert.deepEqual(busSchedule(make(validateScenario(b)),lib).selected.map(w=>w.rule),[0,3,4]);
  }
});
test('motion search agrees with exhaustive feasible subsequences for independent single-axis rest-to-rest windows',t=>{
  const p=competing(),a=p.records[0][16].attitudeProgram;
  a.schedule.slew={mode:'trapezoid',rate:10,acceleration:5,step:1,handoff:'match',allowLate:false,optimize:true};
  a.rules=Array.from({length:12},(_,i)=>({kind:'fixed',frame:'TEME',start:i*9,stop:i*9+4,roll:((i*i*7+3*i)%156),weight:i===0?100:1+i%5}));
  const plan=busSchedule(make(validateScenario(p)),lib);
  let best=0;
  for(let mask=1;mask<4096;mask+=2){
    let score=100,prev=a.rules[0],ok=true;
    for(let k=1;k<12;k++)if(mask&(1<<k)){
      const next=a.rules[k],d=Math.abs(prev.roll-next.roll);
      const minimum=d>=20?d/10+2:2*Math.sqrt(d/5);
      if(next.start-prev.stop<minimum){ok=false;break;}
      score+=next.weight;prev=next;
    }
    if(ok)best=Math.max(best,score);
  }
  t.diagnostic(JSON.stringify({best,score:plan.score,checked:plan.routesChecked}));
  assert.equal(plan.score,best);
});
test('duration optimization debits moving acquisition and settling, value optimization retains whole-contact reward',()=>{
  for(const mode of ['duration','value']){
    const p=rolling(),a=p.records[0][16].attitudeProgram;
    a.schedule.mode=mode;a.schedule.slew.optimize=true;
    a.rules[0].weight=100;a.rules[1].weight=10;
    a.rules.push({kind:'fixed',frame:'TEME',start:50,stop:90,roll:0,weight:9.8});
    const plan=busSchedule(make(validateScenario(p)),lib);
    assert.deepEqual(plan.selected.map(w=>w.rule),[0,mode==='duration'?2:1]);
    assert.equal(plan.score,mode==='duration'?1392:110);
  }
});

test('independent Orekit LVLH_CCSDS rates and accelerations at acquisition and release across LEO, GEO, HEO',t=>{
  const cases=JSON.parse(readFileSync(new URL('../validation/inputs/attitude-handoff.json',import.meta.url),'utf8'));
  assert.equal(cases.length,15);
  const s={...tracking,step:45,settle:0},field=constraintReader(s,()=>null);
  const w={start:50000,end:90000,rule:0},peaks={};
  for(const {regime,truth,samples} of cases){
    const read=time=>({axes:time===0?[X,[0,1,0],Z]:frameAxes('LVLH',samples[time])});
    const plan=planTransitions({start:0,end:110000,selected:[w],rejections:[]},{rules:[{}]},s,field,read);
    assert.deepEqual(plan.blocked,[]);
    const ramps=plan.transitions.filter(w=>w.legs[0].ramp);
    assert.equal(ramps.length,2);
    const peak=peaks[regime]??={axis:0,rate:0,acceleration:0};
    for(const [i,time] of [50000,90000].entries()){
      const pose=legPose(ramps[i].legs[0],time),ref=truth[time];
      peak.axis=Math.max(peak.axis,...pose.axes.map((v,k)=>angle(v,ref.axes[k])));
      peak.rate=Math.max(peak.rate,norm(sub(pose.bodyRate,ref.rate)));
      peak.acceleration=Math.max(peak.acceleration,norm(sub(pose.bodyAcceleration,ref.acceleration)));
    }
  }
  t.diagnostic(JSON.stringify(peaks));
  for(const p of Object.values(peaks)){
    assert.ok(p.axis<1e-9);
    assert.ok(p.rate<1e-8);
    assert.ok(p.acceleration<1e-8);
  }
});
