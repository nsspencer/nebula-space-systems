import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const out=process.env.ORBITAL_TEST_OUTPUT??'output/Device-followup/pnt';
await mkdir(out,{recursive:true});
const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
const app=await start({port:0,offline:true,host:'127.0.0.1'});
const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
const panel=page.locator('#sd-pnt'),note=panel.locator('.sd-notice'),trials=panel.locator('[name=trials]');
const control=name=>panel.getByRole('button',{name,exact:true});
const press=name=>control(name).click();
const jobs=()=>page.evaluate(async()=> (await import('/compute-queue.mjs')).currentJobs().filter(j=>j.label==='PNT').length);
const errors=[],workers=[],pauses=[];
page.setDefaultTimeout(25000);
page.on('pageerror',e=>errors.push(e.message));
page.on('worker',worker=>{if(worker.url().endsWith('/pnt-worker.mjs'))workers.push(worker);});
const shot=name=>page.screenshot({path:join(out,name+'.jpg'),quality:92});
async function pause(){
  await note.filter({hasText:'Monte Carlo · trial'}).waitFor();
  assert.equal(await jobs(),1);
  await press('Pause');
  await control('Resume').waitFor();
  const label=await note.innerText();
  assert.match(label,/Paused · trial \d+ ·/);
  assert.equal(await jobs(),0);
  pauses.push(label);
}
async function exported(name){
  await panel.locator('.pnt-report').waitFor();
  await press('View 48 trials');
  await panel.locator('.rd-summary').filter({hasText:'10 / 48'}).waitFor();
  await shot(name);
  await press('Export…');
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#se-download').click()]);
  const bytes=await readFile(await download.path());
  assert.ok(bytes.toString().trim().split('\n').length>=49);
  await writeFile(join(out,name+'.csv'),bytes);
  await page.keyboard.press('Escape');
  return bytes;
}
try{
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  await page.goto(app.url+'/?studio=pnt',{waitUntil:'domcontentloaded'});
  await trials.fill('48');await press('Run study');
  await pause();await shot('paused');
  await press('Resume');
  const resumed=await exported('resumed');
  assert.equal(workers.length,2);
  await panel.locator('[data-tab=study]').click();await press('Run study');
  const fresh=await exported('fresh');
  // A fresh run has a different capture timestamp. Keep all other bytes,
  // including the run revision, every numerical field and all trial seeds.
  const normalized=b=>b.toString().replace(/"capturedUTC":"[0-9T:.Z-]+"/,'"capturedUTC":"<capture>"');
  assert.equal(normalized(resumed),normalized(fresh));
  await panel.locator('[data-tab=study]').click();await press('Run study');await pause();
  await trials.fill('5');
  assert.ok(await control('Resume').isHidden()&&await control('Run study').isEnabled());
  assert.equal(await jobs(),0);
  await trials.fill('48');await press('Run study');await pause();await press('Cancel run');
  assert.ok(await control('Resume').isHidden()&&await control('Run study').isEnabled());
  assert.equal(await jobs(),0);
  assert.deepEqual(errors,[]);
  const report={browser:browser.version(),pauses,workers:workers.length,queueReleased:true,
    changedInputDiscarded:true,cancelDiscarded:true,exportBytes:fresh.length,identicalExceptCaptureTime:true,
    trialTableSha256:createHash('sha256').update(fresh.toString().split('\n').slice(1).join('\n')).digest('hex')};
  console.log(report);
  await writeFile(join(out,'result.json'),JSON.stringify(report,null,2));
}catch(error){
  await shot('error');console.log(errors,await note.allInnerTexts());throw error;
}finally{await browser.close();await app.close();}
