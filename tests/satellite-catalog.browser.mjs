// Exercise the actual bundled release or hosted catalog, independent of UI fixtures.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {preview} from '../hosting/preview.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);

const remote=process.env.NEBULA_LIVE_SITE==='yes';
const server=remote?null:await preview(0,'.orbital-cache/pages-public');
const origin=server?.url??'https://www.nebulaspacesystems.com';
let browser;
try{
  browser=await chromium.launch({...launchOptions,args:[...launchOptions.args,'--js-flags=--optimize-for-size']});
  const page=await browser.newPage({viewport:{width:960,height:610},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[],feeds=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.context().route('**/*',route=>{
    const url=new URL(route.request().url());
    const feed=remote&&url.origin==='https://orbital-field-data.pages.dev'&&url.pathname.startsWith('/feeds/');
    return feed||url.origin===origin?route.continue():route.abort();
  });
  page.on('response',response=>{
    if(response.ok()&&response.url().includes('/feeds/'))feeds.push(new URL(response.url()).pathname.split('/')[2]);
  });
  await page.goto(origin+'/?fly=25544&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const find=id=>page.locator('#'+id),read=id=>find(id).innerText();
  await page.locator('#orbit-view:not(.globe-mode)[data-phase=orbit]').waitFor({timeout:45000});
  await find('orbit-altitude').filter({hasText:/km/}).waitFor();
  await find('ride-altitude-details').click();
  await find('sat-identity').filter({hasText:'1998-11-20'}).waitFor();
  assert.match(await read('sat-identity'),/1998-067A/);
  assert.match(await read('sat-detail-name'),/ISS/);
  assert.match(await read('sat-detail-source'),/25544.*(TLE|OMM)/);
  const height=await read('sat-height'),speed=await read('sat-speed');
  assert.ok(parseFloat(height)>180&&parseFloat(height)<600,height);
  assert.ok(parseFloat(speed)>7&&parseFloat(speed)<8,speed);
  assert.ok(Math.abs(parseFloat(height)-parseFloat(await read('orbit-altitude')))<.2);
  assert.match(await read('sat-age'),/\d/);
  const lat=await read('sat-lat');
  await page.waitForFunction(v=>document.querySelector('#sat-lat').textContent!==v,lat);
  assert.deepEqual(errors,[]);
  console.log(origin,feeds,await read('sat-detail-source'),height,speed,await read('sat-age'),await read('sat-identity'));
}finally{
  await browser?.close();
  await server?.close();
}
