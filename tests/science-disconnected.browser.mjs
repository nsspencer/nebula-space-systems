import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {preview} from '../hosting/preview.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.SCIENCE_BUNDLE??'.orbital-cache/disconnected';
const app=await preview(0,join(dir,'www'),JSON.parse(await readFile(join(dir,'headers.json'))));
let browser,page;
try{
  browser=await chromium.launch(launchOptions);
  page=await browser.newPage({viewport:{width:1080,height:760},serviceWorkers:'block'});
  const external=[],errors=[];
  let files=0;
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{
    const u=new URL(req.url());
    if(u.protocol.startsWith('http')&&(u.origin!==app.url||!['GET','HEAD'].includes(req.method())))external.push(u.pathname);
    if(u.pathname.startsWith('/science-python/'))files++;
  });
  page.setDefaultTimeout(16000);
  await page.goto(app.url+'/?mode=analysis&earthMemory=compact',{waitUntil:'domcontentloaded'});
  await page.locator('#st-create [name=name]').fill('Local calibration');
  await page.locator('#st-create [type=submit]').click();
  await page.locator('[data-menu="Analysis"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Custom Analysis/}).click();
  const editor=page.locator('#sd-science');
  const click=name=>editor.getByRole('button',{name,exact:true}).click();
  await click('Fit example');
  await editor.getByLabel('Polynomial order').waitFor();
  assert.equal(files,0);
  await editor.getByRole('button',{name:'Dock',exact:true}).click();
  await page.setViewportSize({width:440,height:765});
  const save=editor.getByRole('button',{name:'Save & run',exact:true});
  assert.equal(await save.isVisible(),true);
  await save.focus();await save.press('Enter');
  await page.locator('.science-consent').getByRole('button',{name:'Allow this run'}).click();
  await editor.locator('.sci-run table tr').nth(5).waitFor({timeout:25000});
  assert.ok(files>0);
  assert.match(await editor.innerText(),/1 of 1 checks passed/);
  await page.setViewportSize({width:1080,height:760});
  await page.locator('#st-save').click();
  await page.waitForFunction(()=>!document.getElementById('st-save').textContent.includes('•'));
  const before=files;
  await editor.getByRole('button',{name:'Close Custom Analysis'}).click();
  await page.locator('[data-science=trend]').click();
  await click('Results');
  await editor.locator('.sci-run table tr').nth(5).waitFor();
  assert.equal(files,before);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log('Disconnected app boot, new GUI project, docking, keyboard, fit at narrow width, save and reopen passed.');
}catch(error){
  if(page){
    console.log((await page.locator('#sd-science .sd-notice,#st-status,#startup').allTextContents()).join(' ').slice(-300));
    await page.screenshot({path:'.orbital-cache/science-disconnected.jpg',quality:76,timeout:5000}).catch(()=>{});
  }
  throw error;
}finally{await browser?.close();await app.close()}
