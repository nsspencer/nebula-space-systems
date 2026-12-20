import test from 'node:test';
import assert from 'node:assert/strict';
import {check,compare,reference,studio} from '../validation/compare.mjs';
import {solarIllumination} from '../public/astro.mjs';

test('four studies agree with independent Orekit orbits, topocentric observations, lighting, grid cells and trades',()=>{
  const results=compare(studio());
  check(results);
  assert.match(reference.metadata.orekit,/orekit-13[.]/);
  assert.equal(results.blue.samples,347);
  assert.equal(results.coastal.samples,171);
  assert.equal(results.atlantic.refinedContacts,321);
  assert.equal(results.atlantic.sampledContacts,320);
  assert.deepEqual([results.atlantic.worst.lat,results.atlantic.worst.lon],[37,-73]);
});

test('WGS84 limb matches analytic meridian and equatorial tangents with stable axial limits',()=>{
  const a=6378.137,b=a*(1-1/298.257223563),r=a+550;
  const sat={x:r,y:0,z:0};
  for(const [y,z,limit] of [[1,0,Math.asin(a/r)],[0,1,Math.atan2(b,Math.sqrt(r*r-a*a))]]){
    const sun={x:r-1e8*Math.cos(limit),y:y*1e8*Math.sin(limit),z:z*1e8*Math.sin(limit)};
    const result=solarIllumination(sat,sun);
    assert.ok(Math.abs(result.clearance)<1e-12);
    assert.equal(result.light,'penumbra');
  }
  for(const p of [sat,{x:0,y:0,z:-r}]){
    for(const sign of [-1,1]){
      const sun={x:p.x*2e4*sign,y:0,z:p.z*2e4*sign};
      const s=solarIllumination(p,sun);
      assert.ok(Number.isFinite(s.clearance));
      assert.equal(s.light,sign<0?'eclipse':'sunlight');
    }
  }
});
