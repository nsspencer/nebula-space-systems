import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults} from '../public/compute-settings.mjs';
import {mixedDefaults,mixedEstimate,mixedTables,executeBenchmark} from '../public/automation-benchmark.mjs';

test('Mixed workload estimates use exact millisecond OEM cadence and clipped world grid dimensions',()=>{
  const standard=mixedEstimate({},defaults);
  assert.deepEqual(standard.workload,mixedDefaults);
  assert.equal(standard.estimate.perPass.oemSamples,10081);
  assert.equal(standard.estimate.perPass.centers,7200);
  assert.equal(standard.estimate.perPass.pairs,86400);
  const policy={...defaults,scratchMiB:16,cacheMiB:0};
  const plan=mixedEstimate({days:1/24,stepSeconds:59.9996,hours:.2,spacing:7},policy);
  assert.equal(plan.estimate.perPass.oemSamples,61);
  assert.equal(plan.estimate.perPass.centers,26*52);
  assert.equal(plan.estimate.scheduler.gridMiB,80);
  assert.equal(plan.estimate.scheduler.exportMiB,96);
  assert.equal(defaults.scratchMiB,32);
});
test('Workload validation rejects impossible sizes and unknown compute changes before allocating workers',()=>{
  for(const input of [{days:0},{hours:.001},{spacing:0},{spacing:91},{days:1e100},{stepSeconds:.0001},
    {fps:0},{comparison:1},{measureCancellation:'always'},{engine:'js'}]){
    assert.throws(()=>mixedEstimate(input,defaults),e=>e.code==='INVALID_ARGUMENT'&&e.path==='workload.'+Object.keys(input)[0]);
  }
});
test('Typed benchmarks preserve measurements, handle unavailable cancellation, and omit operator telemetry',()=>{
  const run={phase:'Cold',grid:{mean:20,sha256:'grid',cachedPairs:0},export:{samples:100,sha256:'arc'},
    comparisonFrames:4,graphicsEnd:{textures:13},batteryStartPct:32,p95InputMs:2,concurrentInputs:22,
    operator:'local',powerChanged:true,device:{browser:'secret'}};
  const input={runs:[run],cancellation:{reason:'Only one tile.'}};
  const rows=mixedTables(input,true);
  assert.deepEqual(rows.map(r=>r.id),mixedEstimate({},defaults).tables);
  assert.equal(rows[0].rows[0].comparisonFrames,4);
  assert.equal(rows[0].rows[0].textures,13);
  assert.equal(rows[1].rows[0].meanCoveragePct,20);
  assert.equal(rows[1].rows[0].cachedPairs,0);
  assert.equal(rows[2].rows[0].samples,100);
  assert.equal(rows[3].rows[0].identical,null);
  assert.equal(rows[3].rows[0].reason,'Only one tile.');
  assert.doesNotMatch(JSON.stringify(rows),/battery|powerChanged|concurrentInputs|p95Input|secret|operator/);
  const plain=mixedTables({runs:[run]},false);
  assert.equal(plain[3].rows.length,0);
  assert.doesNotMatch(JSON.stringify(plain),/comparisonFrames|textures/);
});
test('OEM export needs both run and export even for a previously finished job',async()=>{
  const check=scope=>{if(scope!=='run')throw Error('Missing '+scope)};
  await assert.rejects(executeBenchmark({mode:'oem',job:'prior'},{check}),/Missing export/);
  await assert.rejects(executeBenchmark({mode:'mixed'},{check:scope=>{throw Error('Missing '+scope)}}),/Missing run/);
});
