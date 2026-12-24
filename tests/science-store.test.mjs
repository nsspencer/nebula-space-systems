import assert from 'node:assert/strict';
import test from 'node:test';
import {openScienceStore} from '../public/science-store.mjs';
import {freezeDataset,validateDataset,scriptDataset,scriptPages,restoreDataset} from '../public/science-data.mjs';
import {freshScience,lookupDataset,withDataset} from '../public/science-model.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';
import {localSha256} from '../public/local-sha256.mjs';

const columns=[{id:'watts',unit:'W'}],rows=[[0],[1],[2]];
const memory=(id,options={})=>openScienceStore(id,{indexedDB:null,...options});
async function use(t,id,options){
  const store=await memory(id,options);
  t.after(async()=>{await store.clear();store.close()});
  return store;
}

test('project-local fallback persists only in this realm, detaches slices, never stores grants and clears exactly one namespace',async t=>{
  const a=await use(t,'p'),b=await use(t,'p:sub');
  assert.equal((await a.status()).persistent,false);
  assert.match((await a.status()).warning,/memory only/);
  const payload={values:new Float64Array([-5,0,2,4]).subarray(1,3),meta:{id:'zero'}};
  const storing=a.put('resume:one',payload);
  payload.meta.id='changed';payload.values[0]=7;
  assert.equal(await storing,true);
  await b.put('resume:one',{other:true});
  const row=await a.get('resume:one');
  assert.equal(row.meta.id,'zero');
  assert.deepEqual([...row.values],[0,2]);
  assert.equal(row.values.buffer.byteLength,16);
  row.values[1]=9;
  await a.put('case:one:0',[1,2,3]);
  await a.put('resume:two',{completed:3});
  const again=await memory('p');
  const list=await again.entries('resume:');
  assert.deepEqual(list.map(([key])=>key),['resume:one','resume:two']);
  assert.deepEqual([...list[0][1].values],[0,2]);
  await assert.rejects(again.entries('resume:',{maxBytes:1}),{code:'STORAGE_BUDGET'});
  await assert.rejects(again.put('x',{credentials:{}}),{code:'STORAGE_VALUE'});
  await assert.rejects(again.put('x',{nested:{grants:['run']}}),{code:'STORAGE_VALUE'});
  assert.equal((await again.status()).records,3);
  assert.equal(await again.delete('case:one:0'),true);
  assert.equal(await again.delete('case:one:0'),false);
  again.close();
  await assert.rejects(again.get('resume:one'),{code:'STORAGE_CLOSED'});
  await a.clear();
  assert.deepEqual(await a.entries(),[]);
  assert.deepEqual(await b.get('resume:one'),{other:true});
  await assert.rejects(memory(''),{code:'STORAGE_KEY'});
});

test('LRU uses content bytes, evicts pages only and rejects invalid hashes',async t=>{
  const store=await use(t,'lru',{cacheBytes:4});
  const [a,b,c]=[0,1,2].map(x=>new Uint8Array([10,x]));
  const [ha,hb,hc]=[a,b,c].map(localSha256);
  await store.put('resume:one',{id:'retained'});
  await assert.rejects(store.putPage(hc,a),{code:'DATASET_INTEGRITY'});
  await assert.rejects(store.getPage('resume:one'),{code:'DATASET_INTEGRITY'});
  await store.putPage(ha,a);
  await store.putPage(hb,b);
  await store.putPage(hb,b);
  (await store.getPage(ha))[0]=99;
  await store.putPage(hc,c);
  assert.deepEqual(await store.getPage(ha),a);
  assert.equal(await store.getPage(hb),undefined);
  assert.deepEqual(await store.getPage(hc),c);
  assert.deepEqual(await store.get('resume:one'),{id:'retained'});
  const stats=await store.status();
  assert.equal(stats.pages,2);
  assert.equal(stats.pageBytes,4);
  assert.equal(stats.evicted,1);
  assert.equal(stats.hits,3);
  assert.equal(stats.misses,1);
  assert.equal(stats.bytes,stats.pageBytes+stats.recordBytes);
  await store.clear();
  assert.equal(await store.getPage(ha),undefined);
  assert.equal((await store.status()).bytes,0);
});

test('quota and interrupted checkpoints preserve earlier records and can reclaim replaceable page bytes',async t=>{
  const store=await use(t,'tiny',{memoryBytes:168});
  const page=new Uint8Array(100),key=localSha256(page);
  await store.putPage(key,page);
  await store.put('resume:old','old');
  await store.put('resume:head','checkpoint two');
  assert.equal((await store.status()).pages,0);
  await assert.rejects(store.put('resume:head','x'.repeat(60)),{code:'STORAGE_QUOTA'});
  assert.equal(await store.get('resume:head'),'checkpoint two');
  assert.equal(await store.get('resume:old'),'old');
  assert.equal((await store.status()).records,2);
  const controller=new AbortController();
  const putting=store.put('resume:head','canceled',{signal:controller.signal});
  controller.abort();
  await assert.rejects(putting,{name:'AbortError'});
  assert.equal(await store.get('resume:head'),'checkpoint two');
  const warning=[];
  const file=await freezeDataset({columns,rows},{store:await use(t,'no-cache',{cacheBytes:0}),
    pageRows:1,onStorageWarning:w=>warning.push(w)});
  assert.equal(warning.length,1);
  assert.deepEqual((await scriptDataset(file)).rows,rows);
});

test('freezing awaits each full binary page before pulling another and reads preserve exact snapshot identity',async t=>{
  const store=await use(t,'pipeline');
  let produced=0,written=0;
  async function* source(){
    for(const row of rows){
      assert.equal(produced,written);
      produced++;
      yield {rows:[row]};
    }
  }
  const trace={async putPage(...args){
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(produced,written+1);
    const ok=await store.putPage(...args);
    written++;
    return ok;
  }};
  const file=await freezeDataset({columns,pages:source()},{store:trace,pageRows:1});
  assert.equal(written,3);
  assert.deepEqual(file,await freezeDataset({columns,rows},{pageRows:1}));
  assert.equal((await store.status()).pageBytes,file.bytes);
  assert.equal((await restoreDataset(file,{store})).total,3);
  const batch=[];
  for await(const page of scriptPages(file,{store}))batch.push(...page.rows);
  assert.deepEqual(batch,rows);
  assert.equal((await store.status()).hits,6);
  const altered=structuredClone(file);
  altered.pages[0].data=altered.pages[2].data;
  await assert.rejects(scriptDataset(altered,{store}),{code:'DATASET_INTEGRITY'});
  const wrongCache={async getPage(){return new Uint8Array(9)}};
  assert.deepEqual((await scriptDataset(file,{store:wrongCache})).rows,rows);
  const state=withDataset(freshScience(),'w','Power',file);
  const {blob}=await packProject(createScenario({science:state}),{includePrivate:true});
  await store.clear();
  const {project}=await unpackProject(blob);
  const reopened=lookupDataset(project.science,'w');
  assert.equal(reopened.sha256,file.sha256);
  validateDataset(reopened);
  assert.deepEqual((await scriptDataset(reopened,{store})).rows,rows);
  assert.equal((await store.status()).misses,3);
});

test('cancellation closes the producer and optional cache failures leave standalone data intact',async()=>{
  const controller=new AbortController();
  let pulled=0,closed=false;
  async function* incoming(){
    try{for(const row of rows){pulled++;yield {rows:[row]}}}
    finally{closed=true}
  }
  await assert.rejects(freezeDataset({columns,pages:incoming()},{pageRows:1,signal:controller.signal,
    store:{async putPage(){controller.abort()}}}),{name:'AbortError'});
  assert.equal(pulled,1);
  assert.equal(closed,true);
  const warnings=[];
  const unavailable=async()=>{throw new DOMException('Unavailable test store','InvalidStateError')};
  const options={store:{putPage:unavailable,getPage:unavailable},onStorageWarning:w=>warnings.push(w),pageRows:1};
  const file=await freezeDataset({columns,rows},options);
  assert.deepEqual((await scriptDataset(file,options)).rows,rows);
  assert.deepEqual(warnings,['Unavailable test store','Unavailable test store']);
});
