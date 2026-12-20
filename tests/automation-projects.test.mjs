import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {artifactTools,artifactEdit,createArtifacts} from '../public/automation-artifacts.mjs';
import {createScenario,scenarioForSave} from '../public/scenarios.mjs';
import {makeLibraryRevision,inspectLibraryRevision} from '../public/studio-library.mjs';

test('version transactions require a write grant and the active revision before starting a worker',async()=>{
  const api=createArtifacts({check(scope){if(scope!=='read')throw Error('Denied '+scope)}});
  const schema=artifactTools().find(t=>t.name==='of_portable').inputSchema.properties;
  const lock=['copy','save','reopen','removeVersion','importVersion'];
  const context={signal:new AbortController().signal,checkRevision(value){if(value!=='active')throw Error('Stale')}};
  const writer=createArtifacts({check(){}});
  for(const action of [...lock,'versions','exportVersion']){
    assert.ok(schema.action.enum.includes(action));
    assert.equal(artifactEdit('of_portable',{action}),lock.includes(action));
  }
  for(const action of lock){
    await assert.rejects(api.execute('of_portable',{action},context),/Denied write/);
    await assert.rejects(writer.execute('of_portable',{action,revision:'old'},context),/Stale/);
  }
  await assert.rejects(api.execute('of_portable',{action:'exportVersion',versionId:'guess'},context),/Denied export/);
  const query=args=>writer.execute('of_portable',args,context);
  for(const args of [{action:'versions',transfer:'unknown'},{action:'copy',scenarioName:'Example',private:true},
    {action:'save',label:'line\nbreak'},{action:'save',label:'a'.repeat(101)},{action:'reopen'},
    {action:'importVersion'},{action:'removeVersion'}]){
    await assert.rejects(query({...args,...(args.action!=='versions'&&{revision:'active'})}),{code:'INVALID_ARGUMENT'});
  }
  assert.deepEqual(await query({action:'versions'}),{total:0,offset:0,next:null,rows:[]});
  writer.close();
  await assert.rejects(query({action:'versions'}),{code:'REVOKED'});
  api.close();
});

test('isolated project copies use Studio naming, independent scenario preferences and fresh identity',()=>{
  const source=createScenario({name:'M'.repeat(120),updatedAt:1700000000000,workspace:{
    timeScale:'GPS',units:{distance:'m'},calculation:{stepSeconds:5,eventStep:2,inputFrame:'ITRF'}
  }});
  const unchanged=structuredClone(source);
  const current=scenarioForSave(source),copy=scenarioForSave(source,{copy:true});
  assert.equal(current.id,source.id);
  assert.equal(current.name,source.name);
  assert.notEqual(copy.id,current.id);
  assert.equal(copy.updatedAt,undefined);
  assert.equal(copy.name,'M'.repeat(115)+' copy');
  assert.deepEqual(copy.workspace,source.workspace);
  copy.workspace.calculation.eventStep=50;
  assert.deepEqual(source,unchanged);
  assert.equal(scenarioForSave(source,{copy:true,name:'  Trial B  '}).name,'Trial B');
  for(const name of ['','x'.repeat(121),'a\nb'])assert.throws(()=>scenarioForSave(source,{copy:true,name}),/scenario name/);
});

test('Studio files verify in both directions without Web Crypto and catch changed project or revision data',async()=>{
  const source=createScenario({name:'Synthetic mission',workspace:{},lab:{}});
  const native=await makeLibraryRevision(source,{label:'July • baseline',includePrivate:true});
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'crypto');
  const getRandomValues=crypto.getRandomValues.bind(crypto);
  let local;
  try{
    Object.defineProperty(globalThis,'crypto',{configurable:true,value:{getRandomValues}});
    assert.equal((await inspectLibraryRevision(native.json)).integrity,'SHA-256 verified');
    await assert.rejects(inspectLibraryRevision(native.json.replace('July','June')),/checksum/);
    await assert.rejects(inspectLibraryRevision(native.json.replace('Synthetic','Adjusted')),/checksum/);
    local=await makeLibraryRevision(source,{label:'Trial A',parent:native.meta.id});
    const parsed=JSON.parse(local.json);
    delete parsed.revision.sha256;
    assert.equal(local.meta.sha256,createHash('sha256').update(JSON.stringify(parsed)).digest('hex'));
    assert.equal((await inspectLibraryRevision(JSON.stringify(parsed))).integrity,'No integrity hash');
  }finally{Object.defineProperty(globalThis,'crypto',descriptor)}
  const imported=await inspectLibraryRevision(local.json);
  assert.equal(imported.integrity,'SHA-256 verified');
  assert.equal(imported.meta.parent,native.meta.id);
});
