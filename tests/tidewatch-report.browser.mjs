import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const browser=await chromium.launch({executablePath});
try{
  for(const width of [1360,390]){
    const page=await browser.newPage({viewport:{width,height:950}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const local=pathToFileURL(resolve('output/Tidewatch-validation/index.html')).href;
    const host=process.env.TIDEWATCH_HOST;
    await page.goto(host&&width>400?host+'/tidewatch-validation.html':local);
    const l=s=>page.locator(s);
    assert.deepEqual(errors,[]);
    assert.equal(await l('#grid button').count(),120);
    assert.equal(await l('#contacts tr').count(),6);
    assert.equal(await l('#burns tr').count(),3);
    assert.ok(await l('#photo').evaluate(i=>i.naturalWidth>0));
    await page.screenshot({path:'.orbital-cache/tide-report-'+width+'.jpg',quality:90});
    await l('#time').press('Home');
    assert.match(await l('#instant').innerText(),/15 DEC · 00:00/i);
    await l('#time').press('End');
    assert.match(await l('#instant').innerText(),/17 DEC · 00:00/i);
    await l('#fine').click();
    assert.equal(await l('#grid button').count(),480);
    await l('#grid button[data-hits="0"]').first().click();
    assert.match(await l('#inspect').innerText(),/Neither/);
    await l('#grid button[data-hits="2"]').first().click();
    assert.equal(await l('#inspect p').count(),2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await l('#grid').scrollIntoViewIfNeeded();
    await page.screenshot({path:'.orbital-cache/tide-report-grid-'+width+'.jpg',quality:90});
    assert.deepEqual(errors,[]);
    console.log('Interactive validation report passed',width,page.url());
    await page.close();
  }
}finally{await browser.close()}
