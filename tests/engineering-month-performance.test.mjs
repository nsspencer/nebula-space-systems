import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {meridianFleet} from '../public/pnt-example.mjs';
import {engineeringFixture,createMission,runMission} from '../public/engineering-mission.mjs';
import {designCases} from '../public/engineering-trades.mjs';
import {scoreNavigation} from '../public/engineering-navigation.mjs';

const options={compact:true,skipLab:true};
function setup(){
  const p=meridianFleet();
  p.end=p.start+30*86400000;
  const c=designCases(engineeringFixture(p)).find(x=>x.name==='Reserved CPU').config;
  Object.assign(c.operations.stations[1],{latDeg:-37,lonDeg:175});
  c.operations.timing.durationS=9900;
  c.signals.filter.smoothingWindowS=900;
  c.operations.faults.push({kind:'component',target:'clock',enabled:true,startS:4927.75,durationS:235.5,value:0});
  c.program.requirements.push({...c.program.requirements[0],id:'NAVTEST',name:'Smoothed navigation',
    metric:'smoothErrorM',statistic:'p95',limit:500,operator:'atMost',units:'m',minValidPct:80});
  return {p,c};
}
test('sparse telemetry scores every navigation fix across smoothing blocks, an outage and checkpoint resume',()=>{
  const {p,c}=setup();
  const full=runMission(p,c,lib,options);
  const score=scoreNavigation(full.navigation.rows,full.samples.map(x=>({
    t:x.tS,position:[x.ecefXM,x.ecefYM,x.ecefZM],velocity:[x.ecefVxMps,x.ecefVyMps,x.ecefVzMps]
  })));
  for(const [k,value] of Object.entries(score.metrics))assert.equal(full.metrics[k],value,k);
  assert.ok(full.metrics.navResets>=1);
  c.operations.timing.keepEvery=127;
  const a=createMission(p,c,lib);a.advance(700);
  const snap=structuredClone(a.checkpoint());
  assert.ok(snap.scoring.index>400);
  assert.equal(snap.scoring.index+snap.filter.rows.length,700);
  assert.equal(snap.scoring.truth.length,snap.filter.rows.length);
  assert.ok(snap.scoring.rows.length<=6);
  const b=createMission(p,c,lib,snap);
  while(b.advance(57)<1){}
  const sparse=b.finish(options);
  assert.deepEqual(sparse.metrics,full.metrics);
  assert.deepEqual(sparse.products,full.products);
  assert.deepEqual(sparse.review.hardware,full.review.hardware);
  const retained=(_,i)=>i%127===0||i===full.samples.length-1;
  assert.deepEqual(sparse.navigation.rows,score.rows.filter(retained));
  assert.deepEqual(sparse.samples,full.samples.filter(retained));
  const check=review=>review.requirements.at(-1);
  assert.equal(check(sparse.review).status,'pass');
  for(const k of ['valid','total','tS','value','margin'])assert.equal(check(sparse.review)[k],check(full.review)[k],k);
  assert.ok(check(sparse.review).valid>800);
});

test('last hour of a monthly scenario supports exact boundaries, including disabled smoothing',()=>{
  const {p,c}=setup();
  Object.assign(c.operations.timing,{offsetS:30*86400-3600,durationS:3600,keepEvery:100});
  c.signals.filter.smoothing=false;
  const r=runMission(p,c,lib,options);
  assert.equal(r.finalState[0],p.end);
  assert.equal(r.samples[0].time,p.end-3600000);
  assert.ok(r.metrics.steps>=360);
  assert.equal(r.navigation.rows.length,r.samples.length);
  assert.equal(r.metrics.smoothP95M,null);
  assert.equal(r.review.requirements.at(-1).status,'unknown');
  assert.equal(r.metrics.navScored,r.metrics.steps);
});
