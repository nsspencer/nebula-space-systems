// Assess alternate Orekit settings separately from the matched-force check.
// Pass the two paths produced by the commands in TIDEWATCH.md.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {compare,check,ref,replay,dir} from './tidewatch-compare.mjs';

const load=p=>JSON.parse(readFileSync(p,'utf8'));
const finer=load(process.argv[2]),iers=load(process.argv[3]);
for(const file of [finer,iers]){
  assert.deepEqual(file.meta.sha256,ref.meta.sha256);
  assert.deepEqual(file.environment,ref.environment);
}
assert.equal(finer.meta.maxStepSeconds,4);
assert.equal(finer.diagnostics.searchStepS,.25);
assert.equal(finer.meta.tides,ref.meta.tides);
assert.equal(iers.meta.tides,'iers');
assert.equal(iers.meta.maxStepSeconds,ref.meta.maxStepSeconds);
const studio=replay();
check(compare(studio));
const result={
  referenceStep:compare(finer).summary,
  orekitTides:compare(iers).summary,
  studioVsIers:compare(studio,iers).summary
};
writeFileSync(new URL('sensitivity.json',dir),JSON.stringify(result,null,2)+'\n');
console.log('Peak GCRF displacement (m)',Object.values(result).map(x=>x.maxM));
