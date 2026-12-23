import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser;
try{
  browser=await chromium.launch({...launchOptions,args:[...launchOptions.args,'--js-flags=--optimize-for-size']});
  const page=await livePage(browser),requests=[];
  page.setDefaultTimeout(8000);
  page.on('request',r=>{if(new URL(r.url()).hostname==='github.com')requests.push(r.url())});
  await page.setViewportSize({width:1210,height:750});
  await page.goto(server.url+'/?earthMemory=compact',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  const check=async selector=>{
    const link=page.locator(selector+' .repo-link');
    assert.equal(await link.getAttribute('href'),'https://github.com/nsspencer/nebula-space-systems');
    assert.match(await link.getAttribute('rel'),/noopener/);
    await link.click({trial:true});
    const rect=await link.boundingBox();
    assert.ok(rect.x>=0&&rect.x+rect.width<=page.viewportSize().width+1);
  };
  await check('.mission-home');
  await page.setViewportSize({width:390,height:844});
  await page.locator('#orbit-info').click();
  await check('#orbit-sources');
  await page.locator('#sources-close').click();
  const license=await page.request.get(server.url+'/notices/nebula-space-systems.txt');
  assert.ok(license.ok());assert.match(await license.text(),/Apache License\s+Version 2\.0/);
  assert.deepEqual(requests,[]);
  console.log('Repository link accessible at desktop and mobile widths. No GitHub fetch. License available.');
}finally{await browser?.close();await server.close()}
