// Use a private local server and temporary browser profile. No network broker,
// production data or desktop screen-placement permission is required.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out='output/Task-workspaces';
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
  const menu=async (key,name)=>{
    await l('[data-menu="'+key+'"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const camera=l('#sd-camera'),ws=l('#sd-workspaces');
  const openTask=()=>menu('Window',/Workspace layouts/),cam=()=>menu('Window',/Camera & stored/);
  const quit=w=>w.locator('.sd-head button').last().click();
  await cam();
  await btn(camera,'Capture at clock').click();
  await btn(camera,'Remove key').waitFor();
  await quit(camera);
  await menu('Window',/Compare views/);
  await l('#sd-compare [name=source]').selectOption('new-map');
  await btn(l('#sd-compare'),'Add comparison').click();
  const map=l('.sd-scenes .sd-scene canvas');
  await map.press('=');await map.press('ArrowRight');
  const result=l('#st-plot .sd-document').last();
  await btn(result,'Table').click();
  await result.locator('td button').nth(17).click();
  const when=await l('#st-time').inputValue();
  await result.getByLabel('Filter operation').selectOption('Valid');
  await btn(result,'Apply').click();
  await cam();await btn(camera,'Capture at clock').click();
  await btn(camera,'Follow clock').click();
  await openTask();await ws.locator('[name=taskName]').fill('Thermal pass');
  await btn(ws,'Save task').click();await capture(page,'task');
  await quit(ws);await btn(tools,'Fold').click();
  await map.press('ArrowLeft');
  await l('.sd-scenes [aria-label="Close comparison"]').click();
  await btn(tools,'Restore').click();
  await btn(result,'Clear').click();
  await result.locator('td button').nth(2).click();
  assert.notEqual(await l('#st-time').inputValue(),when);
  await openTask();await btn(ws,'Open task').click();
  await map.waitFor();await result.locator('td button').first().waitFor();
  assert.equal(await l('#st-time').inputValue(),when);
  assert.equal(await result.getByLabel('Filter operation').inputValue(),'Valid');
  await l('.sd-cam-status').filter({hasText:'2 keys'}).waitFor();
  await capture(page,'restored');
  await menu('Analysis',/^Dependencies/);
  await l('#st-plot .st-flow').waitFor();
  const diagram=await popup(()=>btn(tools,'Separate').click(),'.st-flow');
  await diagram.setViewportSize({width:800,height:540});
  await capture(diagram,'diagram');await close(diagram,()=>btn(diagram,'Dock').click());
  await l('#st-plot .st-flow').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Clock, selection context, linked station map, table filter, path keys, diagram detachment and docking passed.');
}catch(e){
  console.error(errors,await page?.locator('.sd-notice,#st-status').allInnerTexts());
  await page?.screenshot({path:join(out,'error.jpg')});throw e;
}finally{await browser?.close();await server.close();}
