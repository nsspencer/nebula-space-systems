import assert from 'node:assert/strict';
import {inspectStudy} from './open-study-check.mjs';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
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
  await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
  await page.locator('[data-menu="Analysis"]').click();
  await page.getByRole('menuitem',{name:/Resource schedule/}).click();
  const w=page.locator('#sd-schedule'),btn=name=>w.getByRole('button',{name,exact:true});
  const prop=name=>w.locator('[name='+name+']');
  try{
    await prop('event').first().selectOption('contact');
    await prop('durationS').first().fill('0');
    await btn('Duplicate task').click();
    await prop('priority').nth(1).fill('3');
    await btn('Build schedule').click();
    await btn('Add scheduled intervals').waitFor();
    await inspectStudy(w,'task-0/duration');
    await w.getByText(/busy · Access/).first().waitFor();
    const summary=await w.locator('.sd-summary strong').first().innerText();
    assert.match(summary,/[1-9]\d* scheduled · [1-9]\d* rejected/);
    console.log(summary);
    const [manifest]=await Promise.all([page.waitForEvent('download'),btn('Run JSON').click()]);
    const {run}=JSON.parse(await readFile(await manifest.path(),'utf8'));
    assert.equal(run.domain,'resource-schedule');
    assert.equal(JSON.parse(run.inputs).recipe.tasks[1].priority,3);
    const [all]=await Promise.all([page.waitForEvent('download'),btn('Export all CSV').click()]);
    assert.ok(all.suggestedFilename().includes(run.revision));
    await btn('Export selection…').click();
    await page.locator('#studio-export [name=format]').selectOption('json');
    const [picked]=await Promise.all([page.waitForEvent('download'),page.locator('#se-download').click()]);
    const archive=JSON.parse(await readFile(await picked.path(),'utf8'));
    assert.equal(archive.metadata.run.revision,run.revision);
    await page.locator('#se-close').click();
    await page.screenshot({path:'.orbital-cache/schedule.jpg'});
    const dl=page.waitForEvent('download');await btn('Save recipe').click();
    const file=await (await dl).path();
    await btn('Remove task').last().click();
    const upload=page.waitForEvent('filechooser');await btn('Load recipe').click();
    await (await upload).setFiles(file);
    await w.getByText(/Recipe loaded/).waitFor();
    assert.equal(await prop('priority').nth(1).inputValue(),'3');
    await btn('Build schedule').click();
    await btn('Add scheduled intervals').click();
    await page.locator('#st-list [data-key^="plan-"]').first().waitFor();
    await page.locator('.sd-lane').filter({hasText:'Scheduled time'}).first().waitFor();
    await page.setViewportSize({width:390,height:850});
    await page.screenshot({path:'.orbital-cache/schedule-mobile.jpg'});
    assert.ok(await w.locator('.sd-body').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    assert.deepEqual(errors,[]);
    console.log('Priority, conflicts, task recipe, fixed intervals and timeline passed.');
  }catch(e){
    console.error(errors,await w.innerText({timeout:3000}).catch(()=>''));await page.screenshot({path:'.orbital-cache/schedule-error.jpg'});throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}
