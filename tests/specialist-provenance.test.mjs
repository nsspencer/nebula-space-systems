import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {estimationRun,fileIdentity} from '../public/estimation-provenance.mjs';
import {radioRun} from '../public/rf-export.mjs';
import {pntAvailabilityCeiling,rfStudyCost,rfOperationsCost,rfPaths} from '../analysis.mjs';
import {rfLab} from '../examples/rf-lab.mjs';

const scenario={name:'Test',start:1000,end:11000};
test('offline scripting and GUI share RF study and schedule estimates',()=>{
  const p=rfLab(),paths=rfPaths(p);
  const study=rfStudyCost(paths[0],p.workspace.rfStudy);
  assert.ok(study.memoryMiB>0&&study.samples>0&&study.evaluations>=study.samples);
  const ops=rfOperationsCost(paths,{ids:paths.map(q=>q.id),start:p.start,end:p.end,draws:5,levels:[2,3]},true);
  assert.equal(ops.allocations,18);
});
test('PNT availability warning counts the shortened final interval and half-open outage exactly',()=>{
  const input={offsetS:0,durationS:0,stepS:3,outageStartS:6,outageDurationS:4};
  assert.deepEqual(pntAvailabilityCeiling(scenario,input),{count:5,missing:2,percent:60});
  assert.equal(pntAvailabilityCeiling(scenario,{...input,outageDurationS:4.001}).missing,3);
  assert.equal(pntAvailabilityCeiling(scenario,{...input,outageDurationS:0}).missing,0);
  assert.equal(pntAvailabilityCeiling(scenario,{...input,source:'off'}).missing,5);
});
test('tracking digests identify changed input beyond the first chunk',async()=>{
  const first=new Uint8Array(4*1024*1024),hash=x=>createHash('sha256').update(x).digest('hex');
  const a=await fileIdentity(new Blob([first,'a']));
  assert.equal(a.chunkBytes,first.length);
  assert.deepEqual(a.sha256Chunks,[hash(first),hash('a')]);
  assert.notDeepEqual(a.sha256Chunks,(await fileIdentity(new Blob([first,'b']))).sha256Chunks);
  assert.equal((await fileIdentity(new Blob(['abc']))).sha256,hash('abc'));
});
test('tracking manifest preserves the submitted solve, input file and station identities',async()=>{
  const req={trial:[24,'S'],mapping:{A:'point:alpha',B:'beta'},stepSeconds:2,file:new Blob(['a'])};
  const a=await estimationRun(scenario,'tracking',req);
  assert.ok(['sat:24','point:alpha','point:beta'].every(id=>a.dependencies.some(row=>row.id===id)));
  assert.equal(a.revision,(await estimationRun(scenario,'tracking',req)).revision);
  req.stepSeconds=3;
  assert.notEqual(a.revision,(await estimationRun(scenario,'tracking',req)).revision);
  assert.equal(JSON.parse(a.inputs).stepSeconds,2);
});
test('RF alternative settings remain frozen and change the result revision',()=>{
  const req={settings:{step:5,channels:2}},paths=[{from:'point:A',to:'sat:12',id:'test'}];
  const make=()=>radioRun(scenario,'operations',req,paths);
  const a=make();
  assert.equal(a.revision,make().revision);
  assert.ok(a.dependencies.some(row=>row.id==='point:A'));
  req.settings.channels=3;
  assert.notEqual(a.revision,make().revision);
  assert.equal(JSON.parse(a.inputs).settings.channels,2);
});
