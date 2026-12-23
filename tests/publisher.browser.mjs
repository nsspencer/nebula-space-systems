import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {exportFeeds} from '../hosting/feed-pages.mjs';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';
import {fixture} from '../hosting/tools/fixture.mjs';
import {preview} from '../hosting/preview.mjs';

guardGraphics(import.meta.url);
const f=fixture();
assert.deepEqual((await f.run()).issues,[]);
const files=new Map();
async function release(previous){
  const dir=await exportFeeds({publicStore:f.stores().publicStore,previous,site:'https://app.example.org',parent:tmpdir()});
  try{
    const next=new Map();
    for(const key of await readdir(join(dir,'feeds'),{recursive:true})){
      if(!/\.(json|gz)$/.test(key))continue;
      next.set('/feeds/'+key.replaceAll('\\','/'),{body:await readFile(join(dir,'feeds',key))});
    }
    files.clear();
    for(const [key,value] of next)files.set(key,value);
  }finally{await rm(dir,{recursive:true,force:true});}
}
const first=f.head();
await release();
const data=await f.serve(files);
let browser,app;
try{
  execFileSync(process.execPath,['--max-old-space-size=192','hosting/static.mjs','--publisher-test','--public-site'],
    {env:{...process.env,ORBIT_FEED_ORIGIN:data.url,ORBIT_GRAB_CLEARED:'yes',ORBIT_METEOSAT_CLEARED:'no',ORBIT_CLOUD_ASSETS_CLEARED:'no'},stdio:'inherit'});
  app=await preview(0,'.orbital-cache/pages-preview');
  f.cors=app.url;
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage({viewport:{width:920,height:600},reducedMotion:'reduce'});
  const errors=[],seeds=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/feeds/catalog.json')seeds.push(url.pathname);
    if(url.pathname.startsWith('/api/')||['aboveus.space','celestrak.org','www.space-track.org'].includes(url.hostname))
      errors.push('Unexpected request '+url);
    return [app.url,data.url].includes(url.origin)?route.continue():route.abort();
  });
  await page.goto(app.url+'/?view=sky');
  const options=await page.evaluate(async()=>{
    const {releaseAssets}=await import('/site-mode.mjs');
    const {spacecraftFor}=await import('/spacecraft.mjs');
    return {...releaseAssets,model:spacecraftFor(['46','GRAB-1']).key};
  });
  assert.deepEqual(options,{grab:true,referenceClouds:false,meteosat:false,model:'grab-1'});
  assert.equal((await fetch(app.url+'/orbit-assets/earth-weather-reference.png')).status,404);
  assert.equal((await fetch(app.url+'/orbit-assets/grab-1.glb',{method:'HEAD'})).status,200);
  await page.locator('canvas[data-propagator]').first().waitFor({state:'attached',timeout:25000});
  for(let i=0;i<75;i++){
    if(await page.evaluate(async url=>Boolean(await caches.match(url+'/feeds/cached/catalog')),data.url))break;
    await page.waitForTimeout(200);
  }
  assert.ok(f.publicReads.includes('/feeds/revision.json'));
  assert.deepEqual(seeds,[],'A healthy data CDN should avoid a second full catalog on cold startup');
  const snapshot=()=>page.evaluate(async()=>{
    const {staticCatalog,environmentTable}=await import('/static-catalog.mjs');
    const {launchSites}=await import('/site-mode.mjs');
    const catalog=await staticCatalog(true);
    const eop=await environmentTable('eop');
    const sw=await environmentTable('space');
    return {ids:catalog.elements.map(r=>r[0]).sort(),label:catalog.objects[25544][2],origin:catalog.origin,
      eop:(await eop.text()).includes('UT1-UTC'),space:(await sw.text()).includes('F10.7_OBS'),
      source:sw.headers.get('x-orbit-source'),attempts:(await launchSites()).features[0].properties.attempts};
  });
  const expected={ids:['20580','25544'],label:['Science'],origin:data.url+'/feeds/blobs/'+f.head().files.catalog.sha256+'.gz',
    eop:true,space:true,source:'published',attempts:1};
  assert.deepEqual(await snapshot(),expected);
  assert.equal(f.publicReads.filter(k=>data.url+k===expected.origin).length,1);
  f.advance(2);f.epoch=f.time;
  assert.equal((await f.run()).sequence,2);
  await release(first);
  f.corrupt=true;
  const read=()=>page.evaluate(async()=>{
    const {published}=await import('/published-feeds.mjs');
    const entry=await published('catalog');
    return [entry.sequence,!!entry.cached];
  });
  assert.deepEqual(await read(),[1,true]);
  f.corrupt=false;
  assert.deepEqual(await read(),[2,false]);
  f.down=true;
  await page.reload();
  await page.locator('canvas[data-propagator]').first().waitFor({state:'attached',timeout:20000});
  assert.deepEqual(await snapshot(),{...expected,source:'cached',origin:data.url+'/feeds/blobs/'+f.head().files.catalog.sha256+'.gz'});
  assert.deepEqual(errors,[]);
  console.log('Browser worker refresh, metadata, sites, space weather, EOP, corrupt update rejection and outage recovery passed');
}finally{
  await browser?.close();
  await app?.close();
  await data.close();
}
