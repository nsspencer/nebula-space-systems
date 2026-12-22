import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resize} from '../public/static-weather.mjs';
import {assets} from '../server.mjs';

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
    assert.equal(await hash(dest),await hash(file.replace(/^output\//,'examples/bundled/')),url);
  }
  const root='.orbital-static/feeds/';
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
