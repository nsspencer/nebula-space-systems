import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out='output/Station-service';
await mkdir(out,{recursive:true});
const server=await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath});
  page=await browser.newPage({viewport:{width:1620,height:1120},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(18000);
  page.on('pageerror',e=>errors.push(e.message));
  const r=page.locator('#sd-engineering'),press=s=>r.getByRole('button',{name:s,exact:true}).click();
  await page.goto(server.url+'/?studio=meridian-year',{waitUntil:'domcontentloaded'});
  await press('Inspect completed year');
  const panel=r.locator('.en-network'),caption=panel.locator('.en-focus'),lanes=panel.locator('.en-outages');
  await panel.waitFor();
  assert.match(await panel.innerText(),/no transfer log/);
  await press('Load transfers');
  await panel.getByText(/Partial transfers/).waitFor();
  const field=k=>panel.getByLabel(k,{exact:true});
  await field('Station').selectOption('NorthPole');
  await r.getByLabel('Request day',{exact:true}).fill('1');
  const rect=await lanes.boundingBox();
  await lanes.click({position:{x:rect.width*(154+794*35000/86400)/960,y:rect.height*27/46}});
  assert.equal(await caption.getAttribute('data-start'),'14891');
  assert.equal(await caption.getAttribute('data-end'),'75940');
  assert.equal(await panel.locator('.en-interval canvas').getAttribute('data-station'),'NorthPole');
  assert.equal(await panel.locator('tr.active').getAttribute('data-station'),'NorthPole');
  await field('Span').selectOption('21600');
  await field('Outages').fill('#f39363');
  const report=r.locator('[name=engineering-result]');
  await report.selectOption('Station outages');
  await report.selectOption('Investigation');
  assert.equal(await field('Span').inputValue(),'21600');
  assert.equal(await field('Station').inputValue(),'NorthPole');
  assert.equal(await field('Outages').inputValue(),'#f39363');
  assert.equal(await caption.getAttribute('data-start'),'14891');
  await panel.screenshot({path:join(out,'linked.png')});
  await press('Export interval…');
  await page.locator('#studio-export [name=format]').selectOption('json');
  const file=page.waitForEvent('download');await page.locator('#se-download').click();
  const {rows,metadata}=JSON.parse(await readFile(await (await file).path(),'utf8'));
  assert.equal(metadata.run.state,'frozen');
  assert.equal(rows.find(x=>x.station==='NorthPole').outageS,61049);
  const log=JSON.parse(await readFile('output/Meridian-Year/array-design/transfers.json','utf8'));
  const sum=log.reduce((a,r)=>a+r.mb*Math.max(0,Math.min(75940,r.endS)-Math.max(14891,r.tS))/(r.endS-r.tS),0);
  assert.ok(sum>0&&Math.abs(rows.reduce((a,r)=>a+r.sentMB,0)-sum)<0.01);
  console.log({stations:rows.length,megabytes:sum,run:metadata.run.revision});
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:406,height:850});
  await panel.screenshot({path:join(out,'narrow.png')});
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors,await page?.locator('#sd-engineering .sd-notice').allInnerTexts());
  await page?.screenshot({path:join(out,'error.jpg')});throw error;
}finally{await browser?.close();await server.close();}
