import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {flight} from '../public/engineering-orbit.mjs';
import {defaultSignals,createSignalState,stepSignals} from '../public/engineering-signals.mjs';
import {createNavigation,defaultNavigation,stepNavigation,finishNavigation,scoreNavigation,validateNavigation}
  from '../public/engineering-navigation.mjs';

const near=(a,b,t)=>assert.ok(Math.abs(a-b)<t,'expected '+a+' near '+b);
const diagonal=d=>[[d,0,0],[0,d,0],[0,0,d]];
function circular(t,j2=false){
  const r=6928137,omega=7.29211514670698e-5;
  const factor=j2?1+1.5*1.08262668e-3*(6378137/r)**2:1;
  const n=Math.sqrt(398600441800000/r**3*factor)-omega;
  const x=r*Math.cos(n*t),y=r*Math.sin(n*t);
  return {t,position:[x,y,0],velocity:[-n*y,n*x,0],
    positionCovariance:diagonal(4),velocityCovariance:diagonal(.003)};
}
const config=edits=>({...defaultNavigation(),...edits});
const xyz=(state,velocity)=>velocity?[state.navVx,state.navVy,state.navVz]:[state.navX,state.navY,state.navZ];

test('Two-body and J2 coasts match analytic rotating equatorial circular solutions',()=>{
  for(const j2 of [false,true]){
    const c=config({filterGravity:j2?'J2':'two body',integrationStepS:5}),s=createNavigation(c);
    stepNavigation(c,s,{t:0,fix:circular(0,j2)});
    const expected=circular(180,j2),row=stepNavigation(c,s,{t:180});
    assert.ok(row.navAvailable&&!row.navAccepted);
    xyz(row).forEach((v,k)=>near(v,expected.position[k],.0002));
    xyz(row,true).forEach((v,k)=>near(v,expected.velocity[k],.000001));
    assert.ok(row.navSigmaM>Math.sqrt(12));
  }
});
test('Variational covariance matches finite differences of the nonlinear propagated state',()=>{
  const c=config({filterGravity:'J2',integrationStepS:10,initialBiasMps2:.0002,
    accelerationNoiseMpsRootS:0,biasWalkMps2RootS:0,positionFloorM:0,velocityFloorMps:0});
  const x=circular(0);
  x.position[2]=400000;x.velocity[2]=290;
  function trial(i,d){
    const s=createNavigation(c);
    stepNavigation(c,s,{t:0,fix:x});
    s.x[i]+=d;
    stepNavigation(c,s,{t:90});
    return s;
  }
  const columns=[];
  for(let i=0;i<9;i++){
    const h=i<3?1:i<6?.02:.0004;
    const a=trial(i,h),b=trial(i,-h);
    columns.push(a.x.map((v,j)=>(v-b.x[j])/(2*h)*(i<3?2:i<6?Math.sqrt(.003):c.initialBiasMps2)));
  }
  const actual=trial(0,0);
  for(let i=0;i<9;i++)for(let j=0;j<9;j++){
    const expected=columns.reduce((s,x)=>s+x[i]*x[j],0);
    near(actual.p[i*9+j],expected,Math.max(1e-7,1e-6*Math.abs(expected)));
  }
});
test('An isolated fix outlier is rejected while a fresh fix recovers with no future leakage',()=>{
  const c=config({}),s=createNavigation(c);
  const initial=stepNavigation(c,s,{t:0,fix:circular(0)});
  const x=circular(10);x.position[2]+=5000;
  const a=stepNavigation(c,s,{t:10,fix:x});
  assert.ok(a.navRejected&&!a.navAccepted&&!a.navIntegrity);
  near(a.navZ,0,1e-9);
  const snapshot=structuredClone([initial,a]),before=finishNavigation(c,s);
  const b=stepNavigation(c,s,{t:20,fix:circular(20)});
  assert.ok(b.navAccepted&&b.navIntegrity);
  const after=finishNavigation(c,s);
  assert.deepEqual([initial,a],snapshot);
  assert.equal(before.rows[1].navSigmaM,after.rows[1].navSigmaM);
  assert.ok(after.rows[1].smoothSigmaM<before.rows[1].smoothSigmaM);
  assert.equal(after.metrics.navRejections,1);
});
test('Clock uncertainty, coast expiry and cold starts change service availability',()=>{
  const c=config({maxCoastS:15,reacquireS:30}),s=createNavigation(c);
  const step=(t,x={})=>stepNavigation(c,s,{t,dt:10,...x});
  assert.equal(step(0).navStatus,'Waiting for GNSS');
  assert.equal(step(10,{fix:circular(10)}).navStatus,'Initialized');
  const timed=step(20,{clockSigmaNs:500});
  assert.ok(timed.navAvailable&&!timed.navIntegrity&&timed.navStatus==='Clock alert');
  assert.ok(!step(30,{fix:circular(10)}).navAvailable); // stale solution
  assert.equal(step(41,{fix:circular(41)}).navStatus,'Initialized');
  const lost=step(51,{processorOn:false,fix:circular(51)});
  assert.equal(lost.navStatus,'Unpowered');assert.equal(lost.navX,null);
  assert.equal(step(61,{clockOn:false}).navAvailable,false);
  assert.equal(step(71,{fix:circular(71)}).navStatus,'Initialized');
  const {metrics}=finishNavigation(c,s);
  assert.equal(metrics.navAvailabilityPct,50);
  assert.equal(metrics.navIntegrityPct,37.5);
  assert.equal(metrics.navResets,2);
});
test('Planned command is applied to the next interval and can be omitted without a truth dependency',()=>{
  const c=config({}),s=createNavigation(c),other=createNavigation(c);
  const a=stepNavigation(c,s,{t:0,fix:circular(0),plannedDeltaVMps:[0,0,1]});
  const b=stepNavigation(c,other,{t:0,fix:circular(0)});
  assert.deepEqual(a,b);
  const future=stepNavigation(c,s,{t:10});
  near(future.navZ,5,.001);near(future.navVz,1,.001);
  near(stepNavigation(c,other,{t:10}).navZ,0,.001);
});
test('Independent scoring flags a hazardous initialization without feeding truth into the estimate',()=>{
  const c=config({}),s=createNavigation(c);
  const input=circular(0);input.position[2]+=1000;
  stepNavigation(c,s,{t:0,fix:input});
  const f=finishNavigation(c,s),prior=structuredClone(f.rows);
  assert.equal(scoreNavigation(f.rows,[circular(0)]).metrics.navHazards,1);
  assert.equal(scoreNavigation(f.rows,[input]).metrics.navHazards,0);
  assert.equal(scoreNavigation(f.rows,[null]).metrics.navP95M,null);
  assert.deepEqual(f.rows,prior);
  assert.throws(()=>scoreNavigation(f.rows,[circular(1)]),/times/);
});
test('Only newly solved GNSS epochs are eligible, with no hidden receiver truth or masked-state reuse',()=>{
  const g=defaultSignals(),state=createSignalState(g);
  const fixed={epochMs:Date.UTC(2026,11,15),temperatureK:290,receiverK:290,rfPowered:false,
    axes:[[0,1,0],[0,0,1],[1,0,0]]};
  const first=stepSignals(g,state,{...fixed,...circular(0)});
  assert.ok(first.fix);
  assert.deepEqual(Object.keys(state.observedFix).sort(),['position','positionCovariance','t','velocity','velocityCovariance']);
  assert.notDeepEqual(state.observedFix.position,circular(0).position);
  const held=stepSignals(g,state,{...fixed,...circular(5)});
  assert.ok(held.fix&&held.fixAgeS===5);assert.equal(state.observedFix,null);
  stepSignals(g,state,{...fixed,...circular(10),gnssPowered:false});assert.equal(state.observedFix,null);
});
test('Four-hour Meridian GNSS history with an outage, bounded smoother and checkpoint resumption',()=>{
  const p=pntExample(true),reference=flight(p.records[0],lib);
  const c=config({}),g=defaultSignals(),signals=createSignalState(g),s=createNavigation(c);
  const truth=[],rawErrors=[],retained=[],sparse=createNavigation(c);
  let replay;
  for(let t=0;t<14400;t+=10){
    const x=reference.at(p.start+t*1000);
    const o=stepSignals(g,signals,{...x,t,epochMs:p.start,temperatureK:290,receiverK:290,
      gnssPowered:t<500||t>=680,rfPowered:false});
    const input={t,dt:10,fix:signals.observedFix,clockSigmaNs:o.timingSigmaNs};
    const nav=stepNavigation(c,s,input);
    stepNavigation(c,sparse,{...input,keep:t%60===0});
    if(replay)assert.deepEqual(stepNavigation(c,replay,input),nav);
    if(t===590)replay=JSON.parse(JSON.stringify(s));
    truth.push(x);if(t%60===0)retained.push(x);
    if(o.fix)rawErrors.push(o.positionErrorM);
    assert.ok(s.history.length<=360);
  }
  const report=finishNavigation(c,s),scored=scoreNavigation(report.rows,truth);
  const decimated=scoreNavigation(finishNavigation(c,sparse).rows,retained);
  assert.deepEqual(decimated.rows,scored.rows.filter(r=>r.tS%60===0));
  assert.deepEqual(finishNavigation(c,replay),report);
  assert.equal(report.metrics.navFixes,1422);
  assert.equal(report.metrics.navMaxCoastS,180);
  assert.equal(report.metrics.navAvailabilityPct,100);
  assert.equal(scored.rows[64].navStatus,'Coasting');
  const raw=rawErrors.sort((a,b)=>a-b)[Math.ceil(.95*rawErrors.length)-1];
  assert.ok(scored.metrics.navP95M<raw&&scored.metrics.smoothP95M<scored.metrics.navP95M);
  assert.equal(scored.metrics.navHazards,0);
});
test('Invalid limits and invalid measurement covariance fail before an estimate is published',()=>{
  assert.throws(()=>validateNavigation(config({maxCoastS:9999})),/Reset time/);
  assert.throws(()=>validateNavigation(config({integrationStepS:0})),/integration step/);
  const c=config({}),s=createNavigation(c),fix=circular(0);fix.velocityCovariance[0][0]=-1;
  assert.throws(()=>stepNavigation(c,s,{t:0,fix}),/positive definite/);
});
