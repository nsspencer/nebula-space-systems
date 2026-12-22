import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {start} from '../server.mjs';
import {applyDelta,fetchRevision} from '../public/catalog-delivery.mjs';
import {catalogDelta,catalogPublisher} from '../hosting/catalog.mjs';
import {boundedWriter} from '../hosting/cache.mjs';
import {trafficGuard} from '../hosting/http.mjs';
import {EventEmitter} from 'node:events';
import {switchRelease} from '../hosting/activate.mjs';
import {existsSync} from 'node:fs';

if (!existsSync('.orbital-release/manifest.json')) await import('../hosting/build.mjs');

test('failed health check restores and verifies the prior service and static release',async()=>{
  const links={current:'good',previous:'prior'}, starts=[];
  const hooks={read:key=>links[key],point:(key,name)=>{links[key]=name;},
    restart:()=>starts.push(links.current),check:name=>assert.notEqual(name,'bad')};
  await assert.rejects(switchRelease('bad',hooks));
  assert.deepEqual(starts,['bad','good']);
  assert.deepEqual(links,{current:'good',previous:'prior'});
  await switchRelease('verified',hooks);
  assert.deepEqual(links,{current:'verified',previous:'good'});
  links.current=links.previous=null;
  let stopped=false;
  await assert.rejects(switchRelease('bad',{...hooks,stop(){stopped=true;}}));
  assert.equal(stopped,true);
  assert.equal(links.current,null);
});

const directory=async t=>{
  const path=await mkdtemp(join(tmpdir(),'orbital-check-'));
  t.after(()=>rm(path,{recursive:true,force:true}));
  return path;
};
const feed=(version,ids)=>({version,sources:[],owners:{},pushFallbacks:{},elements:ids.map(id=>[id,'example sat '+id,1234567890,0.1,12,1,3,5]),
  objects:Object.fromEntries(ids.map(id=>[id,['US','payload',[],'LEO']]))});

test('catalog insert, removal, metadata changes, reorder and invalid delta recovery',async()=>{
  const ids=Array.from({length:100},(_,i)=>String(10000+i));
  const a=feed(1,ids), b=feed(2,['20000',...ids.slice(1).reverse()]);
  b.elements[2][3]=0.2;
  b.objects[ids[2]][0]='FR';
  const delta=catalogDelta(a,b);
  assert.equal(delta.changed.length,2);
  assert.deepEqual(JSON.parse(JSON.stringify(applyDelta(a,delta))),b);
  const publisher=catalogPublisher();
  publisher.publish(a,true);
  publisher.publish(b,true);
  const {head}=publisher;
  assert.ok(head.delta);
  const item=publisher.find(head.full);
  assert.equal(item.gzip(),item.gzip());
  assert.deepEqual(JSON.parse(gunzipSync(await item.gzip())),b);
  assert.deepEqual(await fetchRevision(head,a,async path=>path===head.full?b:{...delta,from:4}),b);
  assert.equal(await fetchRevision(head,b,()=>assert.fail('unchanged revision')),b);
  publisher.publish(feed(3,ids),true);
  assert.equal(publisher.find(head.full),undefined);
});

test('disk reservation includes in-progress files, even with concurrent writes',async t=>{
  const dir=await directory(t), write=boundedWriter(10);
  const a=write(join(dir,'one'),'123456');
  const b=write(join(dir,'two'),'78901');
  await Promise.all([a,assert.rejects(b,/budget/)]);
  assert.equal(await readFile(join(dir,'one'),'utf8'),'123456');
});

test('stream admission and rate limiting release connections',()=>{
  const guard=trafficGuard({connections:1,burst:2,perSecond:0});
  const req={headers:{},socket:{remoteAddress:'127.0.0.1'}};
  const response=()=>Object.assign(new EventEmitter(),{setHeader(){},writeHead(){},end(){}});
  const a=response();
  assert.ok(guard.allow(req,a,'/api/updates'));
  assert.equal(guard.allow(req,response(),'/api/updates'),false);
  a.emit('close');
  assert.ok(guard.allow(req,response(),'/api/updates'));
  assert.equal(guard.allow(req,response(),'/api/config'),false);
  assert.equal(guard.stats.limited,2);
});

const options={host:'127.0.0.1',port:0,offline:true,preloadCatalog:false};
test('local installation retains unbuilt assets and offline proxy',async t=>{
  const app=await start({...options,cache:await directory(t)});
  t.after(()=>app.close());
  assert.match(await (await fetch(app.url)).text(),/src="\/app.mjs"/);
  assert.equal((await (await fetch(app.url+'/api/config')).json()).imagery,'proxy');
  assert.equal((await fetch(app.url+'/healthz')).status,404);
  const res=await fetch(app.url+'/orbit-tiles/stream?tile=day/4/2/2');
  assert.equal((await res.arrayBuffer()).byteLength,5);
});

test('production preview isolates observer, streams immutable files and protects operations',async t=>{
  const cache=await directory(t);
  const app=await start({...options,production:true,shared:true,cache});
  t.after(()=>app.close());
  const get=(path,init)=>fetch(app.url+path,init);
  const {release,ready}=await (await get('/healthz')).json();
  assert.ok(ready);
  const prefix='/static/'+release;
  const config=await (await get('/api/config')).json();
  assert.equal(config.observer.label,'Greenwich');
  assert.ok(config.versionedCatalog);
  const root=await get('/');
  assert.equal(root.headers.get('cache-control'),'no-cache');
  assert.ok((await root.text()).includes(prefix+'/app.mjs'));
  assert.equal((await get('/',{headers:{'if-none-match':root.headers.get('etag')}})).status,304);
  const appScript=await get(prefix+'/app.mjs',{headers:{'accept-encoding':'br'}});
  assert.equal(appScript.headers.get('content-encoding'),'br');
  assert.match(appScript.headers.get('cache-control'),/public.*immutable/);
  assert.ok((await appScript.text()).includes(prefix+'/worker.mjs'));
  assert.match((await get(prefix+'/extension-worker.mjs')).headers.get('content-security-policy'),/connect-src 'none'/);
  for(const path of ['/server.mjs','/observer.json','/.env','/data/full-seed.csv.gz','/internal/metrics']){
    assert.equal((await get(path,{headers:{'x-orbit-peer':'203.0.113.1'}})).status,404);
  }
  assert.equal((await get('/api/elements',{method:'POST'})).status,405);
  assert.ok((await (await get('/internal/metrics')).json()).requests>0);
  const head=await (await get('/api/catalog/head')).json();
  const snapshot=await get(head.full);
  assert.equal(snapshot.headers.get('content-encoding'),'gzip');
  assert.deepEqual(await snapshot.json(),await (await get('/api/catalog')).json());
  const sse=await get('/api/updates');
  const reader=sse.body.getReader();
  assert.ok(new TextDecoder().decode((await reader.read()).value).includes('data: '+head.version));
  await reader.cancel();
  const img='a'.repeat(24);
  await writeFile(join(cache,'weather','small-'+img+'.jpg'),'image');
  const weather=await get('/orbit-weather/small/'+img+'.jpg');
  assert.match(weather.headers.get('cache-control'),/immutable/);
  assert.equal(await weather.text(),'image');
  assert.equal((await get('/api/lightning')).headers.get('cache-control'),'public, max-age=0, s-maxage=3');
  assert.equal((await (await get('/api/lightning')).json()).revision,'/');
});
