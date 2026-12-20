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
const out=process.env.SAVE_MONITORS==='1'?'output/Separate-windows':'.orbital-cache/monitor-tests';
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
  await manager();
  await capture(page,'manager');
  await btn(tools,'Fold').click();
  const open=()=>btn(panel,'Open Earth window').click();
  const globe=await popup(open,screen);
  await ready(globe);
  await btn(globe,'ECEF').click();await btn(globe,'ECI').waitFor();
  const middle=await canvas(globe).boundingBox();
  await globe.mouse.move(middle.width*.38,middle.y+middle.height*.55);
  await globe.mouse.down();await globe.mouse.move(middle.width*.62,middle.y+middle.height*.41,{steps:8});
  await globe.mouse.up();await canvas(globe).press('=');
  await btn(globe,'Clouds').click();await btn(globe,'Clouds').click();
  await capture(globe,'globe');
  await panel.locator('[name="source"]').selectOption('new-map');
  const map=await popup(open,screen);
  await ready(map);
  await canvas(map).hover();await map.mouse.wheel(0,-140);await canvas(map).press('ArrowDown');
  assert.equal(await btn(panel,'Open Earth window').isDisabled(),false);
  const extra=await popup(open,screen);
  await ready(extra);
  await close(extra,()=>btn(extra,'Close comparison').click());
  await btn(globe,'Pause').click();
  await btn(globe,'Resume').waitFor();
  await capture(map,'map');
  assert.equal(await btn(map,'Pause').isVisible(),true);
  assert.equal(await l('.sd-scenes').isVisible(),false);
  await close(map,()=>btn(map,'Dock').click());
  await l('.sd-scenes .sd-scene').waitFor();
  const map2=await popup(()=>btn(l('.sd-scenes'),'Detach').click(),screen);
  await ready(map2);
  const plot=await popup(()=>btn(panel,'Open plot').click(),'.st-plot-body canvas');
  const table=await popup(()=>btn(panel,'Open table').click(),'.st-plot-body table');
  await table.locator('.st-plot-body td button').nth(20).click();
  for(const p of [page,plot,table,globe,map2]){
    if(p===page)await p.waitForFunction(()=>+document.querySelector('#st-time').value===Date.parse('2026-12-15T00:03:20Z'));
    else await p.locator('.sm-bar time').filter({hasText:'00:03:20'}).waitFor();
  }
  assert.equal(await btn(globe,'Resume').isVisible(),true);
  assert.match(await globe.locator('.sd-scene>small').innerText(),/Paused.*00:00:00/);
  await map2.locator('.sd-scene>small').filter({hasText:'00:03:20'}).waitFor();
  await btn(globe,'Resume').click();
  await globe.locator('.sd-scene>small').filter({hasText:'00:03:20'}).waitFor();
  await capture(plot,'plot');await capture(table,'table');
  await btn(table,'Plot').click();await table.locator('.st-plot-body canvas').first().waitFor();
  await btn(plot,'Table').click();await plot.locator('.st-plot-body table').waitFor();
  await btn(table,'Refresh').click();
  await table.locator('.sd-docstatus').filter({hasText:'Current'}).waitFor();
  await plot.locator('.sd-docstatus').filter({hasText:'Current'}).waitFor();
  await btn(plot,'Export…').click();
  await l('#studio-export #se-close').click();
  const revision=await plot.locator('.sd-docstatus').textContent();
  await l('#st-plot .sd-tablist [role=tab]').first().click();
  await l('#st-plot .st-traces canvas').first().waitFor();
  await l('[data-menu="Analysis"]').click();
  await l('.sd-popup').getByRole('menuitem',{name:/Spacecraft systems/}).click();
  const engineering=l('#sd-vehicle-systems[role="dialog"]');
  await engineering.locator('[data-vs="heat"]').click();
  await engineering.locator('[name="batteryT"]').fill('282');
  await engineering.locator('#vs-save').click();
  await plot.waitForFunction(old=>{
    const text=document.querySelector('.sd-docstatus')?.textContent;
    return text?.startsWith('Current')&&text!==old;
  },revision,{timeout:40000});
  assert.match(await plot.locator('td').nth(2).innerText(),/282/);
  assert.equal(await table.locator('.sd-docstatus').textContent(),await plot.locator('.sd-docstatus').textContent());
  await engineering.locator('.sd-head button').last().click();
  assert.match(await l('.sd-tablist [aria-selected=true]').innerText(),/Power/);
  await btn(plot,'Show source').click();
  await globe.close();
  await l('.sd-scenes .sd-scene').waitFor();
  await close(map2,()=>btn(map2,'Close comparison').click());
  await l('.sd-scenes .sd-scene').waitFor();
  await panel.locator('.sd-head button').last().click();
  await Promise.all([plot.waitForEvent('close'),table.waitForEvent('close'),tools.locator('[title="Close active document"]').click()]);
  const original=await page.evaluate(()=>{window.__normalOpen=window.open;window.open=()=>null;return document.querySelectorAll('.sd-scenes .sd-scene').length;});
  await manager();await open();
  await panel.locator('.sd-notice').filter({hasText:'blocked'}).waitFor();
  assert.equal(await l('.sd-scenes .sd-scene').count(),original+1);
  await page.evaluate(()=>{window.open=window.__normalOpen;delete window.__normalOpen;});
  const final=await popup(()=>btn(panel,'Detach').first().click(),screen);
  await close(final,()=>page.goto('about:blank'));
  assert.equal(context.pages().length,1);
  assert.deepEqual(errors,[]);
  console.log('Independent globe and map, linked charts and tables, clock, active and background refresh, export, pop-up recovery and cleanup passed.');
}catch(e){
  console.error(errors,await page?.locator('.sd-notice,#st-status').allInnerTexts());
  await mkdir('.orbital-cache/monitor-tests',{recursive:true});
  for(const [i,p] of (context?.pages()??[]).entries())await p.screenshot({path:'.orbital-cache/monitor-tests/error-'+i+'.jpg',timeout:2000}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
