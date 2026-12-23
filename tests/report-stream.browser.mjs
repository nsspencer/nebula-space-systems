// Use a private local server and temporary browser profile. No network broker,
// production data or desktop screen-placement permission is required.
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
const out='output/Report-stream';
await mkdir(out,{recursive:true});
const server=await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page,context;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  context=await browser.newContext({viewport:{width:1600,height:1000},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  context.setDefaultTimeout(16000);
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  await context.route('**/*',r=>{
    const req=r.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await context.route('**/api/updates',r=>r.fulfill({status:204}));
  await context.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await context.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  page=await context.newPage();
  page.on('response',r=>{if(r.status()>=400&&r.url().includes('.mjs')) console.error('Download failed',r.url(),r.status());});
  const btn=(host,name)=>host.getByRole('button',{name,exact:true});
  const l=s=>page.locator(s);
  const panel=l('#sd-monitors');
  const capture=async(p,name)=>p.screenshot({path:join(out,name+'.jpg'),quality:94});
  async function popup(action,expected){
    const [p]=await Promise.all([context.waitForEvent('page'),action()]);
    await p.setViewportSize({width:1024,height:650});
    await p.locator('.sm-monitor .sm-bar').waitFor();
    await p.waitForFunction(()=>getComputedStyle(document.querySelector('.sm-monitor')).display==='flex');
    await p.locator(expected).first().waitFor();
    assert.equal(await p.evaluate(()=>window.opener===null),true);
    return p;
  }
  const close=async(p,fn)=>Promise.all([p.waitForEvent('close'),fn()]);
  const manager=async()=>{
    await l('[data-menu="Window"]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/Separate windows/}).click();
    await panel.waitFor();
  };
  const screen='.sd-scene>canvas';
  const canvas=p=>p.locator(screen).first();
  const ready=async p=>{
    await p.locator('.sd-scene>small').filter({hasText:' UTC '}).waitFor({timeout:40000});
    const metrics=await canvas(p).evaluate(c=>{
      const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let hi=0;for(let i=2;i<a.length;i+=404)hi=Math.max(hi,a[i]);return [hi,c.width,c.height];
    });
    assert.ok(metrics[0]>50&&metrics[1]>280&&metrics[2]>120,metrics.join());
    console.log('Render',await p.title(),metrics);
  };

  await page.goto(server.url+'/?studio=systems',{waitUntil:'domcontentloaded'});
  await l('#sd-vehicle-systems[role="dialog"]').waitFor({timeout:65000});
  await l('#sd-vehicle-systems .sd-head button').last().click();
  const tools=l('#st-plot .sd-tools');
  await btn(tools,'Separate').waitFor({timeout:40000});

  const w=l('#sd-report-stream');
  const result=l('#st-plot .sd-document').last();
  const normal=async()=>{
    const [d]=await Promise.all([page.waitForEvent('download'),btn(result,'CSV').click()]);
    return readFile(await d.path(),'utf8');
  };
  const csv=await normal();
  await btn(result,'Stream…').click();
  await w.locator('[name=count]').fill('10');
  await btn(w,'Stream & download').click();
  await page.waitForFunction(()=>document.querySelector('#sd-report-stream progress')?.value>0);
  await btn(w,'Stop').click();
  await btn(w,'Resume & download').waitFor();
  await capture(page,'checkpoint');
  await w.locator('.sd-head button').last().click();
  await btn(result,'Stream…').click();
  await btn(w,'Resume & download').waitFor();
  await w.locator('[name=count]').fill('120');
  const [done]=await Promise.all([page.waitForEvent('download'),btn(w,'Resume & download').click()]);
  const text=await readFile(await done.path(),'utf8');
  const header=JSON.parse(text.split('\r\n')[0].replace('# Nebula Space Systems ',''));
  assert.equal(text.slice(text.indexOf('\r\n')+2),csv);
  assert.equal(header.rows,571);assert.ok(header.run.revision);
  await btn(w,'Clear saved blocks').click();
  await btn(w,'Stream & download').waitFor();
  await w.locator('[name=format]').selectOption('jsonl');
  const [json]=await Promise.all([page.waitForEvent('download'),btn(w,'Stream & download').click()]);
  const data=(await readFile(await json.path(),'utf8')).trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(data.length,572);assert.deepEqual(data[0].columns,header.columns);
  await btn(w,'Browse first block').click();
  await btn(result,'Later').waitFor();await btn(result,'Later').click();
  await result.getByText(/121–240 of 571/).waitFor();await capture(page,'block');
  assert.deepEqual(errors,[]);console.log('Stopped, resumed with a different block size, reproduced CSV byte-for-byte, exported 571 JSONL rows and browsed block 2.');
}catch(e){
  console.error(errors,await page?.locator('.sd-notice,#st-status').allInnerTexts());
  await page.screenshot({path:join(out,'error.jpg')});throw e;
}finally{await browser?.close();await server.close();}
