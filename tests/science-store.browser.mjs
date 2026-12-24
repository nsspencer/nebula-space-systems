// Reload an isolated origin containing only the real Studio storage and data modules.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {executablePath} from './live-navigation-fixture.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);

const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
let browser;
try{
  browser=await chromium.launch({executablePath,args:['--disable-gpu','--js-flags=--optimize-for-size']});
  const page=await browser.newPage({serviceWorkers:'block'});
  const origin=new URL(app.url).origin;
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Science storage</title>'});
    return route.continue();
  });
  await page.goto(origin+'/');
  const result=await page.evaluate(async()=>{
    const {openScienceStore}=await import('/science-store.mjs');
    const {freezeDataset}=await import('/science-data.mjs');
    const a=await openScienceStore('test',{cacheBytes:18}),b=await openScienceStore('test:child');
    try{
      await a.put('resume:x',{completed:2,values:new Float64Array([7,0])});
      await a.put('case:x:0',[2,3]);
      await b.put('resume:x',{completed:1});
      const file=await freezeDataset({columns:[{id:'w',unit:'W'}],rows:[[0],[1]]},{store:a,pageRows:1});
      const [zero,one]=file.pages;
      await a.getPage(zero.sha256); // Touch zero, then insert a third page.
      const next=await freezeDataset({columns:[{id:'w',unit:'W'}],rows:[[2]]},{store:a,pageRows:1});
      const isolated=!(await b.getPage(zero.sha256));
      const lru=!(await a.getPage(one.sha256))&&!!(await a.getPage(zero.sha256));
      return {status:await a.status(),file,isolated,lru,third:next.pages[0].sha256};
    }finally{a.close();b.close()}
  });
  assert.equal(result.status.persistent,true,JSON.stringify(result.status));
  assert.equal(result.status.backend,'indexeddb');
  assert.equal(result.status.pages,2);
  assert.equal(result.status.pageBytes,18);
  assert.equal(result.status.evicted,1);
  assert.equal(result.isolated,true);
  assert.equal(result.lru,true);
  await page.reload();
  const recovered=await page.evaluate(async({file,third})=>{
    const {openScienceStore}=await import('/science-store.mjs');
    const {scriptDataset}=await import('/science-data.mjs');
    const a=await openScienceStore('test'),b=await openScienceStore('test:child');
    try{
      const keys=(await a.entries('resume:')).map(([k])=>k);
      const values=[...(await a.get(keys[0])).values];
      const page=await a.getPage(third);
      const {rows}=await scriptDataset(file,{store:a});
      const prior=await a.status();
      // Simulate a partial disk failure without changing the project.
      await new Promise((resolve,reject)=>{
        const req=indexedDB.open('nebula-science-v1');
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{
          const db=req.result,tx=db.transaction('pages','readwrite');
          tx.oncomplete=()=>{db.close();resolve()};
          tx.onabort=()=>{db.close();reject(tx.error)};
          tx.objectStore('pages').put(new Uint8Array(9),['test',file.pages[0].sha256]);
        };
      });
      const repaired=await scriptDataset(file,{store:a});
      const after=await a.status();
      await a.clear();
      return {values,keys,bytes:page?.length,rows,prior,repaired:repaired.rows,after,
        cleared:await a.status(),other:(await b.get('resume:x')).completed};
    }finally{a.close();b.close()}
  },result);
  assert.deepEqual(recovered.keys,['resume:x']);
  assert.deepEqual(recovered.values,[7,0]);
  assert.equal(recovered.bytes,9);
  assert.deepEqual(recovered.rows,[[0],[1]]);
  assert.equal(recovered.prior.hits,2);
  assert.equal(recovered.prior.misses,1);
  assert.deepEqual(recovered.repaired,recovered.rows);
  assert.equal(recovered.after.pages,1);
  assert.match(recovered.after.warning,/damaged/);
  assert.equal(recovered.cleared.bytes,0);
  assert.equal(recovered.cleared.records,0);
  assert.equal(recovered.cleared.pages,0);
  assert.equal(recovered.other,1);
  console.log('IndexedDB reload preserved typed checkpoints. LRU evicted one page, corruption fell back to verified project bytes and clearing was project-local.');
}finally{
  await browser?.close();
  await app.close();
}
