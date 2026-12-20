// Use an ephemeral Chrome profile and an origin-private test directory.
// This exercises real file handles without selecting a user folder.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1350,height:880}});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Test',{create:true});
  });
  await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
  const open=async()=>{
    await page.locator('[data-menu="File"]').click();
    await page.getByRole('menuitem',{name:/Project library/}).click();
  };
  await open();
  const w=page.locator('#sd-project-library'),button=name=>w.getByRole('button',{name,exact:true});
  try{
    await button('Choose folder…').click();
    await w.getByText(/Selected folder · Test/).waitFor();
    await button('Preview new version').click();
    await w.getByText(/0 locations · 0 components/).waitFor();
    const download=page.waitForEvent('download');
    await button('Download version').click();
    const portable=await (await download).path();
    const count=()=>page.evaluate(async()=>{
      const directory=await window.showDirectoryPicker();
      let n=0;
      for await(const handle of directory.values())n++;
      return n;
    });
    assert.equal(await count(),0);
    await w.locator('[name=includePrivate]').check();
    assert.equal(await button('Download version').count(),0);
    await w.locator('[name=versionLabel]').fill('Workspace test');
    await button('Preview new version').click();
    await button('Save new version in Test').click();
    await w.getByText(/Saved and verified/).waitFor();
    assert.equal(await count(),1);
    await w.locator('.sd-fields button').click();
    await w.getByText(/SHA-256 verified/).waitFor();
    await page.screenshot({path:'.orbital-cache/studio-library.jpg'});
    await button('Open as new local project').click();
    await w.waitFor({state:'detached'});
    await page.evaluate(()=>{window.showDirectoryPicker=undefined});
    await open();
    await w.getByText(/Based on revision/).waitFor();
    assert.ok(await button('Choose folder…').isHidden());
    const picker=page.waitForEvent('filechooser');
    await button('Choose project files…').click();
    await (await picker).setFiles(portable);
    await w.locator('.sd-fields button').click();
    await w.getByText(/Orbit-only version/).waitFor();
    await page.setViewportSize({width:390,height:850});
    assert.ok(await w.locator('.sd-body').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await button('Open as new local project').click();
    await w.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    console.log('Read-only selection, preview, explicit folder save, checksum, portable fallback and opening new copies passed.');
  }catch(e){
    console.error(errors,await w.innerText({timeout:3000}).catch(()=>''));await page.screenshot({path:'.orbital-cache/library-error.jpg'});throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}
