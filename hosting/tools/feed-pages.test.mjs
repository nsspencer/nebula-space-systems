import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fixture} from './fixture.mjs';
import {inventory,maximumRequests} from './usage.mjs';
import {exportFeeds,feedHeaders} from '../feed-pages.mjs';
import {preflight} from '../preflight.mjs';

const site='https://www.example.org';
const workspace=async t=>{
  const dir=await mkdtemp(join(tmpdir(),'orbital-feeds-test-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  return dir;
};
const xml=n=>'<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>1</KeyCount><Contents><Size>'+n+'</Size></Contents></ListBucketResult>';

test('billing guards reject uncertain inventories, oversized writes and excess operations before dispatch',async()=>{
  const f=fixture();
  assert.deepEqual(inventory(xml(78)),{count:1,bytes:78});
  for(const bad of ['bad',xml('abc'),xml(0).replace('false','true'),xml(0).replace('>1<','>0<')])
    assert.throws(()=>inventory(bad));
  f.inventory=xml(960000000);
  await assert.rejects(f.guarded(),/storage safety/);
  assert.ok(f.operations.every(([m])=>m==='GET'));
  f.inventory=xml(935999999);
  const tight=await f.guarded();
  await assert.rejects(tight.publicStore.put('feeds/test',Buffer.alloc(3)),/safety/);
  assert.equal(f.files.size,0);
  f.inventory=null;f.operations.length=0;
  const stores=await f.guarded();
  for(let i=2;i<maximumRequests;i++)await stores.privateStore.get('publisher/state.json');
  await assert.rejects(stores.privateStore.get('publisher/state.json'),/request safety/);
  assert.equal(f.operations.length,maximumRequests);
});

test('large cleanup queues drain across runs without locking the publisher',async()=>{
  const f=fixture();
  await f.run(await f.guarded());
  const state=f.ledger();
  for(let i=0;i<53;i++)state.retired['feeds/blobs/'+String(i).padStart(64,'0')+'.gz']=f.time-8*86400000;
  f.files.get('/private-data/publisher/state.json').body=Buffer.from(JSON.stringify(state));
  for(const count of [29,5,0]){
    const stores=await f.guarded();
    await f.run(stores);
    assert.ok(stores.usage().requests<maximumRequests);
    assert.equal(f.ledger().lockedUntil,0);
    assert.equal(Object.keys(f.ledger().retired).length,count);
  }
});

test('cached public snapshots survive outages, failed delivery, traffic and integrity errors with no R2 reads per visitor',async t=>{
  const f=fixture(),parent=await workspace(t);
  const stores=await f.guarded();
  const args={...stores,site,parent};
  assert.deepEqual((await f.run(stores)).issues,[]);
  const first=await exportFeeds(args);
  const previous=JSON.parse(await readFile(join(first,'feeds/revision.json')));
  assert.equal(await exportFeeds({...args,previous}),null);
  f.advance(3);f.epoch=f.time;
  assert.equal((await f.run(stores)).sequence,2);
  const next=await exportFeeds({...args,previous});
  const retry=await exportFeeds({...args,previous});
  assert.ok(retry&&next!==retry);
  await assert.rejects(exportFeeds({...args,previous:{...previous,sequence:3}}),/newer/);
  const paths=(await readdir(next,{recursive:true})).map(p=>p.replaceAll('\\','/'));
  assert.ok(paths.every(k=>/^(?:404\.html|_headers|feeds|feeds\/revision.json|feeds\/blobs(?:\/[a-f0-9]{64}\.gz)?)$/.test(k)));
  assert.ok(paths.includes('feeds/blobs/'+previous.files.catalog.sha256+'.gz'));
  const headers=await readFile(join(next,'_headers'),'utf8');
  assert.ok(headers.includes('Access-Control-Allow-Origin: '+site));
  assert.match(headers,/no-store/);
  assert.match(headers,/immutable, no-transform/);
  assert.throws(()=>feedHeaders('https://www.example.org/\nX: value'));
  const files=new Map();
  for(const k of paths.filter(p=>/\.(json|gz)$/.test(p))){
    files.set('/'+k,{body:await readFile(join(next,k)),headers:{'cache-control':k.endsWith('.json')?'no-store':'immutable'}});
  }
  const data=await f.serve(files);
  t.after(()=>data.close());
  const n=f.operations.length;
  f.fail=()=>true;
  assert.equal(await preflight(data.url,site,{local:true}),2);
  for(let i=0;i<100;i++){
    const response=await fetch(data.url+'/feeds/revision.json');
    assert.equal((await response.json()).sequence,2);
  }
  assert.equal(f.operations.length,n);
  assert.equal(f.publicReads.length,106);
  f.fail=null;
  const path='/public-data/feeds/blobs/'+f.head().files.catalog.sha256+'.gz';
  f.files.get(path).body=Buffer.from('damage');
  await assert.rejects(exportFeeds(args),/integrity/);
  assert.equal(await preflight(data.url,site,{local:true}),2);
  assert.ok(stores.usage().requests<maximumRequests);
});
