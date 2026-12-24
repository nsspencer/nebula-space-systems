import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resize} from '../public/static-weather.mjs';
import {assets} from '../server.mjs';
import {fileWorkerBundle} from '../hosting/science-worker.mjs';
import {publicObserver,checkPublicFile} from '../hosting/release-privacy.mjs';

test('public releases accept only the neutral observer and reject private fields',async()=>{
  const example=JSON.parse(await readFile('observer.example.json'));
  assert.equal(publicObserver(example).label,'Greenwich');
  for(const field of [{latitude:0},{label:'Personal'},{address:'Hidden'},{longitude:1},{heightKm:0}]){
    assert.throws(()=>publicObserver({...example,...field}),/Greenwich/);
  }
});

test('static release checks do not print detected credentials',()=>{
  for(const path of ['observer.json','data/.env','config/example.local.json','publisher/state.json','cert/key.pem'])
    assert.throws(()=>checkPublicFile(path,null),/Private file/);
  for(const value of ['C:/Users/demo/files','https://user:password@example.org','http://10.1.2.3:1234',
    'apiKey="synthetic123456789"','-----BEGIN PRIVATE KEY-----']){
    assert.throws(()=>checkPublicFile('app.js',value),e=>e.message==='Review possible private data in app.js');
  }
  checkPublicFile('app.js','https://data.example.com/feeds/revision.json');
});

test('browser cloud magnification agrees with the local image pipeline',async()=>{
  // Include sharp gradients in both axes and a subwindow with non-integer scaling.
  const data=Uint8Array.from({length:100*64},(_,i)=>Math.round(120+75*Math.sin(i/11)+32*Math.cos(i/380)));
  const out=await sharp(data,{raw:{width:100,height:64,channels:1}})
    .extract({left:5,top:2,width:90,height:60}).resize(127,85,{fit:'fill'}).greyscale().raw().toBuffer();
  const cmp=resize(data,100,64,5,2,90,60,127,85);
  assert.equal(cmp.length,out.length);
  const err=out.map((v,i)=>Math.abs(v-cmp[i]));
  assert.ok(Math.max(...err)<=2);
  assert.ok(err.reduce((a,b)=>a+b)/err.length<.6);
});

test('static export preserves all served assets except transport switches',{skip:!existsSync('.orbital-static/index.html')},async()=>{
  const hash=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
  for(const [url,[file]] of assets) {
    if(['/site-mode.mjs','/weather-tracker.mjs'].includes(url))continue;
    const dest='.orbital-static'+(url==='/'?'/index.html':url);
    if(url==='/science-file-worker.mjs'){
      const bytes=await fileWorkerBundle(file);
      assert.equal(await hash(dest),createHash('sha256').update(bytes).digest('hex'));
      const js=new TextDecoder().decode(bytes);
      assert.deepEqual([...js.matchAll(/\bimport\("([^"]+)"\)/g)].map(m=>m[1]),['/vendor/h5/hdf5_hl.js']);
      assert.ok(bytes.length<350*1024,'Keep orbit dynamics and HDF5 out of the base file worker');
      continue;
    }
    assert.equal(await hash(dest),await hash(file.replace(/^output\//,'examples/bundled/')),url);
  }
  const root='.orbital-static/feeds/';
  const bridgeHash=await hash('.orbital-static/nebula-mcp.mjs');
  assert.equal((await readFile('.orbital-static/nebula-mcp.sha256','utf8')).trim(),bridgeHash+'  nebula-mcp.mjs');
  const manifest=JSON.parse(await readFile(root+'aboveus-manifest.json'));
  const catalog=JSON.parse(await readFile(root+'catalog.json'));
  assert.equal(manifest.version,catalog.full.version);
  assert.ok(manifest.sources.spaceTrack);
  assert.ok(!catalog.push && !catalog.active.next);
  assert.equal(await hash(root+'catalog.json'),JSON.parse(await readFile(root+'revision.json')));
  const config=JSON.parse(await readFile(root+'config.json'));
  assert.deepEqual(config.observer,JSON.parse(await readFile('observer.example.json')));
  assert.equal(config.imagery,'direct');
});
