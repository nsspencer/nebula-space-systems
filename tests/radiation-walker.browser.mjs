import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {readFile} from 'node:fs/promises';

guardGraphics(import.meta.url);
const remote=process.env.NEBULA_LIVE_SITE==='yes';
const server=remote?null:await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
const origin=server?.url??'https://www.nebulaspacesystems.com';
let browser;
try{
  browser=await chromium.launch({...launchOptions,args:[...launchOptions.args,'--js-flags=--optimize-for-size']});
  const page=await livePage(browser),errors=[];
  page.setDefaultTimeout(remote?45000:16000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.context().route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const publishedAt=new Date().toISOString(),active={publishedAt,fetchedAt:publishedAt,elements:[]};
  // The published static catalog rejects empty snapshots. The imported
  // Walker orbits are independent of this synthetic background object.
  const row=['25544','ISS (TEST)',Date.now()-3600000,15.2,.002,51.5,40,0,0,0,0,0];
  await page.route('**/feeds/catalog.json',r=>r.fulfill({json:{active,full:{...active,elements:[row]},labels:{objects:{},owners:{}},version:Date.now()}}));
  await page.goto(origin+'/?mode=analysis&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const l=s=>page.locator(s),panel=l('#sd-radiation');
  const [dialog]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
  await dialog.setFiles('examples/walker-dose.json');
  await l('#st-list [data-key="sat:3500000010"]').click();
  await l('#sd-radiation-open').click();
  await panel.getByRole('button',{name:'Run study',exact:true}).click();
  await panel.locator('.rd-summary').waitFor();
  const field=k=>panel.locator('[name="'+k+'"]');
  assert.equal(await field('case').locator('option').count(),5);
  await field('output').selectOption('map');
  await panel.getByText(/103 samples.*both 103/).waitFor();
  assert.match(await panel.locator('.rd-summary').innerText(),/1\.512/);
  assert.match(await panel.innerText(),/Electrons dominate/);
  for(const k of ['electron','brems','proton','total'])await field('mapRate').selectOption(k);
  await field('output').selectOption('trades');
  await panel.locator('.rd-scroll:visible tbody').getByRole('button',{name:'LEO',exact:true}).click();
  assert.equal(await field('case').inputValue(),'4');
  await field('output').selectOption('map');
  await field('mapRate').selectOption('proton');
  await panel.getByRole('img',{name:'Protons dose rate along the spacecraft ground track'}).waitFor();
  const exp=panel.getByRole('button',{name:'Export…',exact:true});
  await exp.click();
  const [download]=await Promise.all([page.waitForEvent('download'),l('#se-download').click()]);
  const csv=await readFile(await download.path(),'utf8');
  assert.match(csv,/Protons peak rad/);
  assert.match(csv,/outside table/);
  assert.deepEqual(errors,[]);
  console.log('Walker orbit comparison, cutoffs, component maps, LEO drill-down and CSV passed',origin);
}finally{await browser?.close();await server?.close()}
