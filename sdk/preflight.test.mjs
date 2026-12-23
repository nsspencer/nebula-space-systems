import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {checkStatic,allowedRequest} from './preflight.mjs';
import {permissions} from './headless.mjs';

test('only a local static Studio and the paired bridge are reachable',()=>{
  const studio='http://127.0.0.1:4180',bridge='http://127.0.0.1:4181';
  const allow=(url,method)=>allowedRequest(url,method,studio,4181);
  assert.ok(allow(studio+'/app.mjs','GET'));
  assert.ok(allow(bridge+'/poll','POST'));
  assert.ok(allow(bridge+'/progress','OPTIONS'));
  for(const [url,method] of [[bridge+'/poll','GET'],[bridge+'/other','POST'],[bridge+'/poll?public=yes','POST'],
    [studio,'POST'],['https://example.org/','GET'],['http://127.0.0.1:4182/poll','POST'],
    ['http://user@127.0.0.1:4180','GET'],['file:///tmp/example','GET']])assert.equal(allow(url,method),false);
  assert.deepEqual([...permissions()],['read']);
  assert.throws(()=>permissions('write,export'));
  assert.throws(()=>permissions('read,admin'));
});

test('stale lazy imports and modified static scripts fail before pairing',async t=>{
  const base=resolve(tmpdir()),root=await mkdtemp(join(base,'nebula-sdk-'));
  assert.equal(dirname(root),base);
  t.after(()=>rm(root,{recursive:true,force:true}));
  const src=join(root,'public'),dest=join(root,'.orbital-static');
  await mkdir(src);
  await mkdir(dest);
  const fixture=[
    [src,'site-mode.mjs',"staticSite = false; feedOrigin = ''",'staticSite = true; feedOrigin = ""'],
    [src,'weather-tracker.mjs',"'../cloud-motion.mjs'","'./cloud-motion.mjs'"],
    [root,'elements.mjs',"'csv-parse/sync'","'./vendor/csv/sync.js'"],
    [root,'lightning.mjs',"'h5wasm'","'./vendor/h5/hdf5_hl.js'"],
    [root,'catalog-records.mjs','catalog'],[root,'cloud-motion.mjs','motion'],
    [src,'index.html','<html>'],[src,'compute-kernel.wasm','wasm'],
    [src,'agent-camera.mjs','ready']
  ];
  for(const [folder,name,input,output=input] of fixture){
    await writeFile(join(folder,name),input);
    await writeFile(join(dest,name),output);
  }
  assert.equal(await checkStatic(root),dest);
  await writeFile(join(dest,'agent-camera.mjs'),'stale');
  await assert.rejects(checkStatic(root),/agent-camera.mjs/);
  await writeFile(join(dest,'agent-camera.mjs'),'ready');
  await writeFile(join(src,'new-worker.mjs'),'new');
  await assert.rejects(checkStatic(root),/new-worker.mjs/);
  await writeFile(join(dest,'new-worker.mjs'),'new');
  await writeFile(join(dest,'site-mode.mjs'),'staticSite = true; feedOrigin = "https://example.org"');
  await assert.rejects(checkStatic(root),/site-mode.mjs/);
  await writeFile(join(dest,'site-mode.mjs'),fixture[0][3]);
  await writeFile(join(dest,'unused.mjs'),'obsolete');
  await assert.rejects(checkStatic(root),/unused.mjs/);
});
