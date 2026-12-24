import assert from 'node:assert/strict';
import test from 'node:test';
import {moduleFormat,pythonSource,validateModules} from '../public/science-modules.mjs';
import {pythonMemoryPlan} from '../public/science-memory.mjs';
import {environmentFor,freshness,scienceEnvironment} from '../public/science-environment.mjs';
import {python} from '../public/science-execution.mjs';
import {calculationKey,currentRuns,definitionOf,freshScience,outputFile,validateScience} from '../public/science-model.mjs';
import {freezeDataset,scienceDigest,scriptDataset} from '../public/science-data.mjs';

const modules=[
  {id:'gain',source:'def f(x):\n    return 2*x\n'},
  {id:'loss',source:'from .gain import f\ndef power(i):\n    return f(i)**2\n'}
];
const base={version:1,id:'calibration',name:'Calibration',engine:'python',packages:['scipy'],
  source:'from nebula_package.loss import power\ndef analyze(inputs, parameters): return {"loss":power(3)}',
  outputs:[{id:'loss',kind:'scalar',columns:[{id:'power',unit:'W'}]}]};
const {id,digest,python:version,packages}=scienceEnvironment(base.packages);
const library={id:'meter',version:'1.0.0',documentation:'Synthetic calibration',examples:[],tests:[],
  references:[],templates:[],modules,lock:{id,digest,python:version,packages}};
const d=definitionOf({...base,library});
const limits={bufferBytes:1048576,outputBytes:8192,memoryMiB:1024,automaticMemory:true};
const context=authorize=>({signal:new AbortController().signal,guard(){},progress(){},authorize,limits});

test('ordinary definitions keep the original source, environment and calculation key',()=>{
  const ordinary=definitionOf(base);
  const noModules=definitionOf({...base,library:{...library,modules:[]}});
  assert.equal(pythonSource(ordinary),base.source);
  assert.equal(pythonSource(noModules),base.source);
  assert.deepEqual(environmentFor(ordinary),scienceEnvironment(base.packages));
  assert.deepEqual(environmentFor(noModules),environmentFor(ordinary));
  const {name,description,checks,parameters,outputs,defaults,failurePolicy,...spec}=ordinary;
  assert.equal(calculationKey(ordinary),scienceDigest({...spec,parameters:[],outputs}));
  assert.deepEqual(validateModules({engine:'transform',library:{modules:[]}}),[]);
});

test('module names and source are checked as data without importing or running code',()=>{
  for(const id of ['','2valid','foo.bar','class','from','False','None','__init__','_private','../foo',
      'constructor','prototype','name-2','\u03b1','a\0']){
    assert.throws(()=>validateModules({...base,library:{modules:[{id,source:'pass'}]}}),{code:'INVALID_MODULE'});
  }
  for(const source of [null,'   ','a\0b','unpaired\ud800']){
    assert.throws(()=>validateModules({...base,library:{modules:[{id:'a',source}]}}),{code:'INVALID_MODULE'});
  }
  assert.throws(()=>validateModules({...base,library:{modules:[modules[0],modules[0]]}}),
    {code:'INVALID_MODULE',path:'library.modules[1].id'});
  for(const engine of ['external','transform'])assert.throws(()=>validateModules({engine,library}),{code:'INVALID_MODULE'});
  assert.throws(()=>definitionOf({...base,library:{...library,modules:[{id:'x',source:'pass',url:'example.invalid'}]}}),
    {code:'INVALID_PACKAGE'});
});

test('composition preserves exact module and entry text including escaped strings and future imports',()=>{
  const tricky={id:'unicode',source:'from __future__ import annotations\n# Δ 🛰\r\nx = "a\\nb"\n# """\n# \\u00ff\n'};
  const input=definitionOf({...base,library:{...library,modules:[tricky,...modules]}});
  const program=pythonSource(input);
  assert.equal(program,pythonSource(JSON.parse(JSON.stringify(input))));
  assert.ok(program.startsWith('# '+moduleFormat+'\n'));
  const prefix='    sources = ';
  const encoded=program.split('\n').find(s=>s.startsWith(prefix)).slice(prefix.length);
  assert.deepEqual(JSON.parse(encoded),Object.fromEntries([tricky,...modules].map(m=>['nebula_package.'+m.id,m.source])));
  assert.ok(program.includes('exec(compile('+JSON.stringify(base.source)));
  const key=calculationKey(input);
  const revised=changes=>calculationKey({...input,library:{...input.library,...changes}});
  assert.notEqual(key,revised({modules:[...modules,tricky]}));
  assert.notEqual(key,revised({modules:[{...tricky,source:'pass'},...modules]}));
  assert.notEqual(key,revised({version:'1.0.1'}));
  assert.equal(key,revised({documentation:'Revised description'}));
});

test('lock covers runtime name and hash, Python, all package versions and transitive dependencies',()=>{
  const {lock}=library;
  assert.ok(lock.packages.numpy);
  const {numpy,...incomplete}=lock.packages;
  for(const change of [{id:'other'}, {digest:'0'.repeat(64)}, {python:'0.0.0'}, {python:undefined},
      {packages:undefined}, {packages:incomplete}, {packages:{...lock.packages,numpy:'0.0.0'}},
      {packages:{...lock.packages,unexpected:'1.0.0'}}]){
    const input={...d,library:{...library,lock:{...lock,...change}}};
    assert.throws(()=>environmentFor(input),{code:'ENVIRONMENT_MISMATCH',path:'library.lock'});
    assert.equal(freshness(()=>null).environmentKey(input),null);
    assert.throws(()=>pythonMemoryPlan({definition:input,limits}),{code:'ENVIRONMENT_MISMATCH'});
  }
  const reversed=Object.fromEntries(Object.entries(lock.packages).reverse());
  assert.deepEqual(environmentFor({...d,library:{...library,lock:{...lock,packages:reversed}}}),environmentFor(d));
  const native=environmentFor({engine:'transform'});
  assert.equal(environmentFor({engine:'transform',library:{...library,modules:[],lock:native}}).digest,native.digest);
  assert.throws(()=>environmentFor({engine:'transform',library:{...library,modules:[],lock}}),
    {code:'ENVIRONMENT_MISMATCH'});
});

test('cost and one-shot approval cover the exact composed source, and late edits are rejected',async()=>{
  const env=environmentFor(d),plans=[];
  const standalone=pythonMemoryPlan({definition:definitionOf(base),limits});
  await assert.rejects(python(d,{}, {},env,context(plan=>{plans.push(plan);return false}),{}),{code:'DENIED'});
  assert.equal(plans.length,1);
  const {program,estimate}=plans[0];
  assert.equal(program.source,pythonSource(d));
  assert.equal(program.digest,scienceDigest(program.source));
  assert.equal(program.format,moduleFormat);
  assert.ok(estimate.moduleBytes>0);
  assert.equal(estimate.capacityBytes-standalone.capacityBytes,estimate.moduleBytes);
  assert.ok(estimate.hostBytes>standalone.hostBytes);
  const changed=structuredClone(d);
  await assert.rejects(python(changed,{}, {},env,context(()=>{
    changed.library.modules[0].source='pass';return true;
  }),{}),{code:'STALE'});
  const incompatible={...d,library:{...library,lock:{...library.lock,python:'0.0.0'}}};
  await assert.rejects(python(incompatible,{}, {},env,context(()=>assert.fail()),{}),{code:'ENVIRONMENT_MISMATCH'});
});

test('opening an incompatible historical run reads its typed values and never tries to import Python',async()=>{
  const historical=definitionOf({...base,library:{...library,lock:{...library.lock,python:'3.0.0'},
    modules:[{id:'gain',source:'raise RuntimeError("Import must not run")'}]}});
  const file=await freezeDataset({name:'Power',columns:base.outputs[0].columns,rows:[[36]]},{kind:'scalar'});
  const run={id:'saved',analysis:historical.id,definition:historical,key:calculationKey(historical),created:1,parameters:{},
    inputs:[],outputs:[{id:'loss',digest:file.sha256}],environment:historical.library.lock};
  run.digest=scienceDigest(run);
  const model=validateScience({...freshScience(),definitions:[historical],files:{[file.sha256]:file},runs:[run]},{deep:true});
  assert.equal(currentRuns(model,freshness(()=>null)).size,0);
  assert.deepEqual((await scriptDataset(outputFile(model,model.runs[0],'loss'))).rows,[[36]]);
});
