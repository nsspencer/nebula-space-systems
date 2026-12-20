// Deliberately separate from the fast test suite. Run two cold launches.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {compareStudy} from '../public/analysis-api.mjs';
import {readFileSync} from 'node:fs';
const file=fileURLToPath(new URL('../examples/replay-study.mjs',import.meta.url));
const {recipe}=JSON.parse(readFileSync(new URL('../examples/tidewatch-study.json',import.meta.url)));
function run(...args){
  const result=spawnSync(process.execPath,[file,...args],{encoding:'utf8',timeout:600000});
  assert.equal(result.status,0,result.stderr||result.error?.message||result.stdout);
  const detail=JSON.parse(result.stdout);
  assert.ok(detail.matches);
  return detail;
}
const gui=run(),script=run('--from-commands');
assert.equal(script.inputSha256,gui.inputSha256);
assert.deepEqual(script.intervals,gui.intervals);
assert.ok(Object.values(gui.intervals).some(rows=>rows.length>=2));
const fresh=compareStudy({...gui,recipe},script);
assert.equal(fresh.matches,true,JSON.stringify(fresh.differences));
console.log(JSON.stringify({inputSha256:gui.inputSha256,source:'Two fresh local Node processes',
  packageComparison:{checks:gui.comparisons,maxAbs:gui.peakError},
  commandComparison:{checks:script.comparisons,maxAbs:script.peakError},
  coldLaunchComparison:{checks:fresh.comparisons,maxAbs:fresh.peakError},
  matchingIntervalEdges:Object.values(gui.intervals).reduce((n,list)=>n+2*list.length,0),
  intervals:gui.intervals,baseline:script.baseline,rows:script.rows},null,2));
