import test from 'node:test';
import assert from 'node:assert/strict';
import {compare,replay,check,ref} from '../validation/tidewatch-compare.mjs';
import {design} from '../validation/tidewatch-studio.mjs';
import {attachTrajectory} from '../public/trajectory.mjs';
import {inertialPV} from '../public/studio-frames.mjs';

test('the advanced Tidewatch design matches the independent Orekit flight, access, footprint and coverage solutions',()=>{
  assert.equal(ref.meta.orekit,'orekit-13.1.9.jar');
  assert.equal(ref.meta.tides,'elastic');
  assert.equal(ref.meta.maxStepSeconds,8);
  check(compare(replay()));
});

test('the advanced apsis and circularization burns use physical inertial velocity at the event',()=>{
  const {records}=design(ref.environment);
  const {mission}=attachTrajectory(records[0]);
  const [initial,coast,final]=mission.segments;
  assert.equal(initial.apsisTime,coast.end);
  assert.equal(coast.end,final.start);
  const t=coast.end;
  assert.ok(Math.abs(initial.residualM)<1e-4);
  assert.equal(mission.at(Math.floor(t)).massKg,coast.massKg);
  assert.equal(mission.at(Math.ceil(t)).massKg,final.massKg);
  const s=mission.propagate(t);
  const [r,v]=inertialPV('GCRF',t,Object.values(s.position),Object.values(s.velocity),false);
  assert.ok(Math.abs(Math.hypot(...r)-6908.137)<1e-7);
  assert.ok(Math.abs(Math.hypot(...v)-Math.sqrt(398600.4418/Math.hypot(...r)))<1e-10);
  assert.ok(Math.abs(v.reduce((sum,x,i)=>sum+x*r[i],0))<1e-6);
});
