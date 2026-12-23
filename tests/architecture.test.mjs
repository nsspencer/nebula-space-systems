import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {inventory} from '../validation/import-audit.mjs';
import {replayContracts} from '../validation/contract-replay.mjs';
import {inspectScenario,inspectFile} from '../public/scenario-inspect.mjs';
import {packProject} from '../public/portable-project.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {workerDispatcher,protocol,runTask} from '../public/worker-protocol.mjs';

const project=readFileSync(new URL('../examples/bundled/Aurora-scenario.json',import.meta.url),'utf8');
test('schema, inspector and provider imports stay isolated from solvers and UI',()=>{
  const data=inventory();
  assert.deepEqual(data.missing,[]);
  assert.deepEqual(data.cycles,[]);
  assert.deepEqual(data.cyclesIncludingDynamic,[]);
  // Viewer readout conversions and camera composition share two pure leaf modules.
  const view=data.files['workspace-view.mjs'];
  assert.deepEqual([...view.eager].sort(),['component-math.mjs','unit-catalog.mjs']);
  assert.deepEqual([...view.dynamic],[]);
  for(const name of ['scenario-contract','systems-schema','component-math','measurement-data','unit-catalog','worker-protocol']){
    const {eager,dynamic}=data.files[name+'.mjs'];
    assert.deepEqual([...eager,...dynamic],[],name);
  }
  const allowed=new Set(['scenario-contract','unit-catalog','worker-protocol','local-sha256','portable-index','scenario-inspect',
    'inspection-page','inspection-worker','compute-queue','compute-settings','analysis-providers','measurement-data','component-math','studio-units',
    'extension-worker','extension-schema']);
  for(const root of ['scenario-inspect','inspection-page','inspection-worker','analysis-providers','extension-worker']){
    const {eager,lazy}=data.roots[root];
    for(const file of [...eager.names,...lazy.names])assert.ok(allowed.has(file.slice(0,-4)),root+' newly imports '+file);
    assert.ok(eager.bytes+lazy.bytes<65000,root+' needs review of startup imports.');
  }
});
test('full and restricted scenario exports match the Nebula v2 serialization byte for byte',()=>{
  // Digest of the ten input, restricted and full hash records at 8768555.
  const replay=JSON.stringify(replayContracts());
  assert.equal(createHash('sha256').update(replay).digest('hex'),
    '003d2ddd2bca6ae164308bf5774ea7c14a3cfc283aa7e9aceb6d6834a735f2d4');
});
test('only the active v2 analysis label changed from the original scenario contracts',()=>{
  const prior=JSON.parse(readFileSync(new URL('../examples/bundled/Import-audit/replay-2026-12-17T05-31-26.435Z.json',import.meta.url)));
  const legacy=replayContracts(bytes=>{
    const data=JSON.parse(bytes);
    assert.equal(data.project.provenance.analysis,'Nebula Space Systems · geometric access and solar disc overlap v2');
    // Preserve embedded results, user strings, source identities and solver versions.
    data.project.provenance.analysis='Orbital Field · geometric access and solar disc overlap v2';
    return JSON.stringify(data);
  });
  assert.deepEqual(legacy,prior);
});
test('inspection preserves stored identities and handles unknown providers without evaluation',async()=>{
  const obj=JSON.parse(project),p=obj.project;
  const input={...p,lab:{nodes:[{id:'unavailable',name:'Historical channel',external:{version:400,source:'Lab',revision:'old'},params:{unit:'opaque'}}]}};
  const before=JSON.stringify(input);
  const result=inspectScenario({...obj,project:input});
  assert.equal(result.id,p.id);
  assert.equal(result.items.find(i=>i.id==='unavailable').kind,'Provider');
  assert.match(result.warnings.join(' '),/version unavailable/);
  assert.equal(JSON.stringify(input),before);
  assert.throws(()=>inspectScenario({...obj,version:50}),/Unsupported/);
  const pack=await packProject(importScenario(project),{includePrivate:true});
  const index=await inspectFile(pack.blob);
  assert.equal(index.spacecraft,p.records.length);assert.equal(index.locations,p.targets.length);
});
test('worker protocol isolates actions, structured errors, timeouts and cancellation',async()=>{
  const sent=[],handler=workerDispatcher({sum:a=>a[0]+a[1]},d=>sent.push(d));
  const req={protocol,id:4,action:'sum',input:[2,3]};
  await handler({data:req});assert.equal(sent[0].result,5);
  await handler({data:{...req,protocol:'old'}});assert.equal(sent[1].kind,'error');
  await handler({data:{...req,action:'constructor'}});assert.equal(sent[2].kind,'error');
  let terminated=0;
  const worker={postMessage(){},terminate(){terminated++}};
  await assert.rejects(runTask(worker,'hold',{}, {timeoutMs:1}),/time budget/);
  const control=new AbortController();
  const task=runTask(worker,'hold',{}, {signal:control.signal});
  control.abort();
  await assert.rejects(task,{name:'AbortError'});
  assert.equal(terminated,2);
});
