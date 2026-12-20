import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compareGmat} from '../public/gmat-reference.mjs';
const file=name=>readFileSync(new URL('../validation/inputs/gmat-'+name+'.json',import.meta.url),'utf8');
const fixture=file('stanford-reference'),policy=JSON.parse(file('policy')),eop=JSON.parse(file('eop'));
test('GMAT reference states and clocks, independently matched Orekit frames',()=>{
  const result=compareGmat(fixture,eop,policy);
  assert.equal(result.rows.length,276);
  assert.equal(result.gates,120);
  assert.equal(result.failures,0);
  assert.equal(result.rows.filter(r=>r.model.startsWith('Orekit')&&r.pass).length,48);
  assert.ok(result.rows.some(r=>r.model==='GCRF → ITRF'&&r.error>2000&&r.pass===null));
  assert.equal(result.rows.filter(r=>r.pass===null).length,156);
});
test('reference budgets and inputs fail closed',()=>{
  assert.throws(()=>compareGmat(fixture+' ',eop,policy),/digest/);
  assert.throws(()=>compareGmat(fixture,{...eop,orekit:'edited'},policy),/digest/);
  assert.throws(()=>compareGmat(fixture,eop,policy,{positionM:NaN}),/nonnegative/);
  assert.throws(()=>compareGmat(fixture,eop,policy,{},{rotationMas:-1}),/nonnegative/);
  const result=compareGmat(fixture,eop,policy,{positionM:0},{rotationMas:0});
  assert.ok(result.failures>24);assert.equal(result.policy.limits.positionM,0.02);
});
