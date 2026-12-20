import test from 'node:test';
import assert from 'node:assert/strict';
import {compareSablePatterns} from '../validation/sable-patterns.mjs';
import {antennaReader} from '../public/rf-antenna.mjs';

test('Sable patterns match independent complex element sums and helix power estimates',()=>{
  const result=compareSablePatterns();
  assert.equal(result.rows.length,8);
  assert.equal(result.checks,59476);
  assert.ok(result.passed,JSON.stringify(result.rows));
  const arrays=result.rows.filter(r=>r.name==='Survey array');
  assert.equal(arrays.length,2);
  assert.ok(arrays[1].widthXDeg>arrays[0].widthXDeg);
  assert.equal(arrays[1].widthYDeg,arrays[0].widthYDeg);
});

test('an array element has an exact zero on the aperture plane only for positive exponents',()=>{
  const config={model:'array',columns:1,rows:1,rearDb:45};
  for(const exponent of [.125,1,8]){
    const read=antennaReader({...config,exponent});
    const peak=read(2200,45,0);
    assert.equal(read(2200,45,90),peak-200);
    assert.equal(read(2200,45,180),peak-45);
  }
  const constant=antennaReader({...config,exponent:0});
  assert.equal(constant(2200,45,90),constant(2200,45,0));
});
