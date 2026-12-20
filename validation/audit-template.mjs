// Build an imaging mission exclusively with visible Studio controls in a fresh profile.
import {writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';

import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(p=>p&&existsSync(p));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1536,height:928},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[],submitted=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      submitted.push(req.method()+' '+new URL(req.url()).pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:37.93,longitude:-75.47}}}));
  const loc=selector=>page.locator(selector);
  const click=id=>loc('#'+id).click();
  const button=(panel,name)=>loc(panel).getByRole('button',{name,exact:true}).click();
  const menu=async (group,name)=>{
    await loc('[data-menu="'+group+'"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name}).click();
  };
  async function fill(parent,fields) {
    for(const [key,value] of Object.entries(fields))await loc(parent+' [name="'+key+'"]').fill(String(value));
  }

  const out='output/Product-audit/';
  const sequence=process.argv.includes('--sequence');
  const shot=async name=>{await page.waitForTimeout(200);await page.screenshot({path:out+name+'.jpg',quality:92});};
  const evidence={errors,submitted,cases:[]};
  page.setDefaultTimeout(9500);
  for(const [key,title,source,orbit,site,mask] of [
    ['relay','Pacific relay','circular',{perigeeKm:35786,inclination:0,raan:0,anomaly:300},['Honolulu',21.31,-157.86],10],
    ['north','Arctic telemetry','elliptical',{perigeeKm:600,apogeeKm:39700,inclination:63.435,argument:270,raan:20,anomaly:0},['Longyearbyen',78.22,15.65],15],
    ['polar','Polar survey','circular',{perigeeKm:450,inclination:97.2,raan:190,anomaly:120},['McMurdo',-77.85,166.67],5]
  ]){
    const entry={key,title,source,orbit,site,mask};evidence.cases.push(entry);
    try{
      await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
      await loc('#st-create').waitFor({timeout:45000});
      await fill('#st-create',{name:title,epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'});
      await loc('#st-create [type=submit]').click();
      await click('st-insert');
      await click('st-vehicle');
      const f=k=>loc('#mission [name='+k+']');
      await f('sourceType').selectOption(source);
      await f('propagator').selectOption(key==='relay'?'two-body':'j2');
      if(sequence){
        await fill('#mission',{vehicleName:'Survey A',perigeeKm:475,inclination:97.55,raan:285,anomaly:0});
        const seq=loc('#vehicle-sequence');
        await seq.locator('[data-sequence]').check();
        for(const [k,v] of Object.entries({kg:145,fuel:18,isp:230}))await seq.locator('[data-'+k+']').fill(String(v));
        await button('#vehicle-sequence','Append orbit raise');
        await button('#vehicle-sequence','Run sequence');await shot('transfer-burns');
      }else await fill('#mission',{vehicleName:title+' A',...orbit});
      
      await click('vehicle-add');await loc('#st-edit-vehicle').waitFor();
      await click('st-edit-vehicle');
      entry.reopened={};for(const k of Object.keys(orbit))entry.reopened[k]=await f(k).inputValue();
      await click('vehicle-add');
      await click('st-insert');await click('st-location');
      await fill('#st-location-form',{label:site[0],latitude:site[1],longitude:site[2]});
      await loc('#st-location-form [type=submit]').click();await loc('#st-edit-location').waitFor();
      await loc('#st-list [data-key^="sat:"]').first().click();
      await click('sd-engineering-open');
      const tool=loc('#sd-engineering'), tab=key=>tool.locator('[data-section="'+key+'"]').click(), group=key=>tool.locator('[data-group="'+key+'"]').click();
      await tool.waitFor();
      if(sequence){
        await group('operations.orbit');
        await button('#sd-engineering','Use matched campaign');
        await button('#sd-engineering','Run mission');
        await tool.locator('.en-cards,.sd-warning').first().waitFor({timeout:35000});
        await shot('transfer-result');const result=await tool.locator('.sd-notice').innerText();
        console.log(result);await writeFile(out+'transfer.txt',result);
        break;
      }
      entry.timing=(await tool.innerText()).slice(0,1000);
      await shot('engineering-new');
      await tab('ops');await group('operations.stations');entry.stations=(await tool.innerText()).slice(0,800);await shot('engineering-stations');
      await tab('trade');await group('study.alternatives');entry.alternatives=(await tool.innerText()).slice(0,850);await shot('engineering-designs');
      await button('#sd-engineering','Run mission');
      await tool.locator('.en-cards,.sd-warning').first().waitFor({timeout:35000});
      entry.result=(await tool.innerText()).slice(-1300);await shot('engineering-result');
      if(await tool.locator('.en-cards').count()){
        await tool.locator('[name=engineering-result]').selectOption('Verification');await shot('engineering-checks');
        entry.verification=(await tool.locator('table').first().innerText()).slice(0,1100);
      }
    }catch(e){entry.error=e.message.slice(0,500);await shot('engineering-error');if(sequence)throw e;}
    await writeFile(out+'engineering.json',JSON.stringify(evidence,null,2));
    console.log(entry.error??entry.result);
    break;
  }
}finally{await browser?.close();await app.close();}
