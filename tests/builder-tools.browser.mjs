// An existing report becomes a reusable tool, then inputs to a new formula.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import * as satellite from 'satellite.js';
import {start} from '../server.mjs';
import {studioExample} from '../public/studio-script.mjs';
import {newEngine} from '../public/lab-engine.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try {
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',entry=>{
    if(entry.type()==='error'&&!entry.text().startsWith('Failed to load resource'))errors.push(entry.text().slice(0,400));
  });
  page.setDefaultTimeout(10000);
  await page.route('**/api/updates',route=>route.fulfill({status:204}));
  await page.route('**/api/catalog',route=>route.fulfill({json:{
    elements:[['25544','TEST',Date.now(),15.5,.0001,51.6,50,0,70,0,0,0]],objects:{},owners:{},sources:[],offline:true,version:1,
  }}));
  await page.route('**/api/config',route=>route.fulfill({json:{observer:{label:'Test',latitude:0,longitude:0}}}));
  const click=id=>page.locator('#'+id).click();
  const tool=key=>page.locator('[data-tool="'+key+'"]').click();
  const shot=async name=>{if(process.env.MISSION_SHOTS)await page.screenshot({path:'.orbital-cache/builder-tools-'+name+'.jpg',quality:94});};
  const plotted=count=>page.waitForFunction(n=>document.querySelectorAll('#st-plot .st-traces canvas').length===n&&document.querySelector('#st-stop').hidden,count,{timeout:30000});
  const preview=count=>page.waitForFunction(n=>document.querySelectorAll('#cb-preview canvas').length===n,count,{timeout:15000});
  const name='Orbit comparison';
  try {
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await plotted(4);
    const initial=parseFloat(await page.locator('.st-traces label span').first().innerText());
    await page.locator('#st-list [data-key=survey]').click();
    await click('st-edit-builder');
    await preview(4);
    const stepCount=await page.locator('.cb-step').count();
    await click('cb-save');
    await page.fill('[name=toolName]',name);
    await page.fill('[name=description]','Compare station access and battery charge on a different orbit.');
    await page.fill('[name=input1]','Ground station');
    await page.fill('[name=input2]','Vehicle');
    assert.equal(await page.locator('.ct-chips span').count(),4);
    await shot('save');
    await tool('save');
    await page.locator('#cb-shelf').waitFor({state:'hidden'});
    await click('cb-close');
    await page.locator('#calc-builder').waitFor({state:'detached'});
    // Reload into a fresh example to prove the saved tool outlives the first draft.
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await plotted(4);
    await click('st-analysis');await click('st-tools');
    await page.locator('[data-tool=choose]').waitFor();
    await shot('list');
    await tool('choose');
    await page.selectOption('select[name=input1]','point:indian');
    await page.selectOption('select[name=input2]','sat:3000000011');
    await page.locator('.ct-tools summary').filter({hasText:'Adjust numeric'}).click();
    await page.locator('.ct-tools [name$="-mask"]').fill('14');
    await shot('bind');
    await tool('add');
    await preview(4);
    assert.equal(await page.locator('.cb-step').count(),stepCount);
    assert.equal(await page.inputValue('[name=resultName]'),name);
    await click('cb-undo');
    assert.equal(await page.locator('.cb-step').count(),0);
    await click('cb-redo');
    assert.equal(await page.locator('.cb-step').count(),stepCount);
    // User labels are independent of the numeric parameters. Keep this name
    // consistent with the override before publishing the comparison.
    const access=page.locator('.cb-step[data-op=access]');
    await access.locator('.cb-open').click();
    await access.locator('[name=name]').fill('Access above 14°');
    await page.locator('.cb-step[data-op=battery] .cb-open').click();
    await click('cb-formula');
    const calc=page.locator('.cb-step[data-op=calculate]');
    assert.match(await calc.locator('[name=ref-0] option:checked').innerText(),/Battery charge/);
    await calc.locator('[name=name]').fill('Charge fraction');
    await calc.locator('[name=formula]').fill('a / 100');
    await calc.locator('[name=unit]').fill('fraction');
    await calc.locator('[name=unit]').blur();
    await preview(5);
    await shot('draft');
    await click('cb-apply');
    const chart=page.locator('#st-plot .sd-chart');
    await chart.locator('.sd-legend span').nth(4).waitFor();
    const values=(await chart.locator('.sd-readout').innerText()).split('·').at(-1).split('/');
    assert.equal(values.length,5);
    const oracle=await studioExample();
    oracle.lab.nodes.find(n=>n.id==='elevation').refs={from:'point:indian',to:'sat:3000000011'};
    const expected=newEngine(satellite).run(oracle,{id:'elevation',mode:'at',time:oracle.start}).value;
    assert.notEqual(initial,parseFloat(values[0]));
    assert(Math.abs(parseFloat(values[0])-expected)<.001);
    assert(Math.abs(parseFloat(values[3])/100-parseFloat(values[4]))<.00001);
    assert.equal(await chart.locator('.sd-legend span').nth(1).innerText(),'Access above 14°');
    await shot('result');
    await click('st-edit-builder');
    await access.locator('.cb-open').click();
    assert.equal(await access.locator('[name=mask]').inputValue(),'14');
    assert.equal(await access.locator('[name=ref-from]').inputValue(),'point:indian');
    assert.equal(await access.locator('[name=ref-to]').inputValue(),'sat:3000000011');
    await click('cb-close');
    await page.locator('#st-list [data-key=survey]').click();
    await click('st-run');await plotted(4);
    assert.equal(parseFloat(await page.locator('.st-traces label span').first().innerText()),initial);
    // The object inspector also lets a user save and rebind a single value.
    await page.locator('#st-list [data-key=elevation]').click();
    await page.locator('#st-inspect').getByRole('button',{name:'Save as tool',exact:true}).click();
    await page.fill('[name=toolName]','Station comparison');
    await tool('save');
    await click('cb-close');
    await click('st-analysis');await click('st-tools');
    assert.equal(await page.locator('[data-tool=choose]').count(),2);
    await page.setViewportSize({width:390,height:844});
    await shot('phone-list');
    await page.locator('[data-tool=choose]').filter({hasText:'Station comparison'}).click();
    await page.selectOption('select[name=input1]','point:pacific');
    await page.selectOption('select[name=input2]','sat:3000000012');
    await shot('phone-bind');
    assert(await page.locator('#cb-shelf').evaluate(n=>n.scrollWidth===n.clientWidth));
    await tool('add');
    assert.equal(await page.locator('.cb-step').count(),1);
    assert.equal(await page.locator('.cb-step [name=ref-from]').inputValue(),'point:pacific');
    assert.equal(await page.locator('.cb-step [name=ref-to]').inputValue(),'sat:3000000012');
    await click('cb-apply');await plotted(1);
    // Reuse a saved report output as an input of a new, incomplete formula.
    await page.setViewportSize({width:1400,height:900});
    await click('st-analysis');await click('st-formula');
    await page.locator('.cb-var .cb-small').first().click();
    await click('cb-tool-input');
    await page.locator('[data-tool=choose]').filter({hasText:name}).click();
    const output=page.locator('[name=chosenOutput]');
    assert.equal(await output.locator('option').count(),3);
    await output.selectOption({label:'Battery charge'});
    await tool('add');
    const ref=page.locator('.cb-step[data-active=true] [name=ref-0]');
    assert.match(await ref.locator('option:checked').textContent(),/Battery charge/);
    await page.locator('.cb-step[data-active=true] [name=formula]').fill('100 - a');
    await preview(1);
    await click('cb-apply');await plotted(1);
    assert.deepEqual(errors,[]);
    console.log('Studio report → saved tool → new receiver and orbit → formula → five-channel plot. Undo, redo, reopened inputs and original report verified.');
  } catch(error) {
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1050)));
    await shot('error');throw error;
  }
} finally {await browser?.close();await app.close();}
