// Archived CelesTrak ISS rows, with controlled catalog updates and offline replay.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile,mkdir,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';
import {startTrace} from './release-support.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
const app = await start({ port: 0, offline: true, host: '127.0.0.1' });
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Catalog-capture';
let browser,finishTrace;
try {
  browser = await chromium.launch({ executablePath, args: process.platform === 'win32' ? ['--enable-gpu','--use-angle=d3d11'] : [] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  finishTrace=await startTrace(page);
  const errors = [];
  await mkdir(out,{recursive:true});
  const [a,b]=JSON.parse(await readFile('tests/live-elements.json','utf8'));
  let active=a;
  page.setDefaultTimeout(18000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{objects:{},owners:{},elements:active?[active.record]:[],
    ...active?.metadata,version:active===a?1:active?2:3,sources:active?.metadata.sources??[],offline:!active}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Home',latitude:40,longitude:-75}}}));
  const l=s=>page.locator(s),click=id=>l('#'+id).click(),sat=l('#st-list [data-key="sat:25544"]');
  const download=async id=>{const [d]=await Promise.all([page.waitForEvent('download'),click(id)]);return JSON.parse(await readFile(await d.path(),'utf8'));};
  const shot=name=>page.screenshot({path:join(out,name+'.jpg')});
  const capture=async()=>{
    await sat.click();await l('#st-inspect .st-freeze summary').click();
    return download('st-export-capture');
  };
  const reopen=async()=>{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await l('.st-files button').filter({hasText:'Station replay'}).click();
    await sat.waitFor();
  };
  await page.goto(app.url+'/?view=earth',{waitUntil:'domcontentloaded'});
  await l('#orbit-view[data-phase=orbit]').waitFor({timeout:40000});
  await click('globe-find');
  await l('#globe-query').fill('25544');
  await l('#globe-results button').filter({hasText:/25544/}).first().click();
  await l('#orbit-norad').filter({hasText:'25544'}).waitFor();
  await click('studio-open');
  await l('#st-create [name=name]').fill('Station replay');
  await l('#st-create [name=epoch]').fill('2026-12-16T00:00');
  await l('#st-create [name=start]').fill('2026-12-16T00:00');
  await l('#st-create [name=end]').fill('2026-12-17T00:00');
  await click('st-preview-live');await l('#st-confirm-pin').waitFor();
  assert.equal(await sat.count(),0);await shot('preview');
  await click('st-confirm-pin');await sat.waitFor();
  const first=await capture();
  assert.equal(first.record[2],a.record[2]);
  await click('st-save');await l('#st-status').filter({hasText:'Saved'}).waitFor();
  active=b;await reopen();
  assert.deepEqual(await capture(),first);
  await click('st-review-refresh');await l('#st-confirm-pin').waitFor();
  await shot('refresh');
  const proposed=await download('st-export-proposal');
  assert.equal(proposed.state,'newer');
  assert.ok(proposed.comparisons.every(r=>r.delta?.km>0));
  await click('st-cancel-pin');
  assert.deepEqual(await capture(),first);
  active=null;await reopen();
  const saved=await capture();
  assert.deepEqual(saved,first);
  await shot('offline');
  await click('st-script');
  await l('#st-source').fill('add h altitude {"name":"Height","refs":{"satellite":"sat:25544"}}\nrun h 60');
  await click('st-execute');await l('.st-traces canvas').first().waitFor();
  await shot('recomputed');
  assert.deepEqual(errors,[]);
  const results={a:first.evidence.revision,b:proposed.evidence.revision,states:proposed.comparisons};
  await writeFile(join(out,'replay.json'),JSON.stringify(results,null,2));
  console.log(results);
}catch(error){
  await finishTrace?.(error);
  if(browser)console.error(await pageError(browser).catch(()=>[]));
  throw error;
}finally{await finishTrace?.();await browser?.close();await app.close();}
async function pageError(browser){
  const p=browser.contexts()[0].pages()[0];
  await p.screenshot({path:join(out,'error.jpg')});
  return p.locator('#st-status,#st-launch-status').allInnerTexts();
}
