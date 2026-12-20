// Run a station and lighting study with the same controls a new user sees.
// No scenario fixtures, injected components, stored projects or server-side setup.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {readFile} from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
const app = await start({ port: 0, offline: true, host: '127.0.0.1' });
let browser;
try {
  browser = await chromium.launch({ executablePath, args: process.platform === 'win32' ? ['--enable-gpu','--use-angle=d3d11'] : [] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => {
    if (entry.type() === 'error' && !entry.text().startsWith('Failed to load resource')) errors.push(entry.text().slice(0, 500));
  });

  const loc=s=>page.locator(s);
  const click=s=>loc(s).click();
  const button=(host,name)=>loc(host).getByRole('button',{name,exact:true}).click();
  const menu=async(group,entry)=>{
    await click('[data-menu="'+group+'"]');
    await loc('.sd-popup').getByRole('menuitem',{name:entry}).click();
  };
  const fill=async(host,fields)=>{
    for(const [key,value] of Object.entries(fields))await loc(host+' [name='+key+']').fill(String(value));
  };
  const shot=name=>page.screenshot({path:'.orbital-cache/field-'+name+'.jpg',quality:96});
  const getFile=async(action,name)=>{
    const event=page.waitForEvent('download');
    await action();
    const data=await event;
    const path='.orbital-cache/field-'+name;
    await data.saveAs(path);
    return readFile(path,'utf8');
  };
  page.setDefaultTimeout(14000);
  try{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded',timeout:60000});
    await loc('#st-create').waitFor({timeout:45000});
    await fill('#st-create',{name:'Blue Ridge | Contact study',epoch:'2026-12-16T00:00'});
    await button('#st-create','6 h');
    assert.equal(await loc('#st-create [name=end]').inputValue(),'2026-12-16T06:00');
    await button('#st-create','24 h');
    await shot('create');
    await button('#st-create','Create scenario');
    await loc('#st-new').waitFor();
    assert.equal(await loc('#st-list [data-key]').count(),3);
    await click('#st-new');await click('#st-class-picker');
    await loc('#sd-insert [name=method]').selectOption('elliptical');
    await button('#sd-insert','Continue…');
    await fill('#mission',{vehicleName:'Kestrel 01',perigeeKm:520,apogeeKm:690,inclination:66,raan:42,argument:25,anomaly:0});
    await loc('#mission [name=propagator]').selectOption('j2');
    await click('#vehicle-add');await loc('#st-edit-vehicle').waitFor();
    await menu('Insert',/Ground location/);
    await fill('#st-location-form',{label:'Dulles',latitude:38.95,longitude:-77.45,height:100});
    await button('#st-location-form','Insert location');
    await click('#sd-open-access');
    await fill('#sd-access',{name:'Dulles passes',mask:10,seconds:60});
    await button('#sd-access','Compute & pin');
    await loc('.sd-summary strong').waitFor();
    assert.match(await loc('.sd-summary strong').innerText(),/4 contacts.*28.38 min/);
    await shot('contacts');
    const access=await getFile(()=>button('#sd-access','CSV'),'contacts.csv');
    assert.equal(access.trim().split('\n').length,5);
    await loc('.sd-access-list tr').nth(2).locator('button').first().click();
    await loc('.sd-access-list tr[aria-current=true]').waitFor();
    await button('#sd-access','Reports & Graphs…');
    const search=loc('#sd-reports input[type=search]');
    const add=async (key,term)=>{
      await search.fill(term);
      await click('#sd-reports [data-field="field:'+key+'"]');
      await button('#sd-reports','+ Column');
    };
    await add('range','range');await add('rangeRate','range');await add('elevation','elevation');
    await fill('#sd-reports',{title:'Station geometry'});
    await button('#sd-reports','Generate graph');
    const axis=loc('.sd-time-axis');
    await axis.waitFor();
    assert.equal(await axis.inputValue(),'passes');
    await loc('.sd-readout').filter({hasText:'Pass 2'}).waitFor();
    await shot('geometry');
    await page.setViewportSize({width:1366,height:768});
    await shot('laptop');
    assert.ok(await axis.evaluate(n=>n.getBoundingClientRect().bottom<=n.closest('.st-plot-body').getBoundingClientRect().bottom));
    await page.setViewportSize({width:1440,height:900});
    const perPass=await getFile(()=>button('#st-plot','CSV'),'geometry.csv');
    assert.equal(perPass.trim().split('\n').length,348);
    await axis.selectOption('2');
    await loc('.sd-readout').filter({hasText:'Pass 3'}).waitFor();
    const third=await getFile(()=>button('#st-plot','CSV'),'third.csv');
    assert.ok(third.trim().split('\n').slice(1).every(row=>row.includes(',"Dulles passes",3,')));
    assert.ok(third.trim().split('\n').length>70);
    await axis.selectOption('full');
    await axis.selectOption('passes');
    await button('#st-plot','Passes');
    assert.equal(await loc('.sd-pass-table tr').count(),13);
    assert.ok(await loc('.sd-pass-table').evaluate(t=>t.scrollWidth<=t.parentElement.clientWidth));
    await shot('summary');
    const summary=await getFile(()=>button('#st-plot','CSV'),'passes.csv');
    assert.equal(summary.trim().split('\n').length,13);
    assert.match(summary,/2026-12-16 03:13:57\.898/);
    await button('#st-plot','All statistics');
    assert.equal(await getFile(()=>button('#st-plot','CSV'),'expanded.csv'),summary);
    await button('#st-plot','Plot');
    await click('[data-key^="sat:"]');
    await click('#st-manager');
    await search.fill('eclipse');
    await button('#sd-reports','Pin interval');
    await loc('#sd-reports .sd-sample').filter({hasText:'UTC'}).waitFor();
    await button('#sd-reports','+ Column');
    assert.ok(await loc('#sd-reports').getByRole('button',{name:'+ Column'}).isDisabled());
    await add('sunlit','sunlit');
    await add('penumbra','penumbra');
    await fill('#sd-reports',{title:'Kestrel lighting',eventStep:2});
    await shot('settings');
    await button('#sd-reports','Generate graph');
    await loc('.st-plot-head strong').filter({hasText:'Kestrel lighting'}).waitFor();
    assert.equal(await loc('#st-list [data-key]').filter({hasText:'Full Earth shadow'}).count(),1);
    await loc('.sd-readout').filter({hasText:'Full sunlight'}).waitFor();
    await shot('lighting');
    await button('#st-plot','Events');
    const events=await getFile(()=>button('#st-plot','CSV'),'lighting.csv');
    const spans=events.trim().split('\n').slice(1).map(row=>row.split(','));
    const seconds=spans.reduce((s,v)=>s+Number(v.at(-1)),0);
    assert.ok(Math.abs(seconds-86400)<.1);
    const eclipse=spans.filter(v=>v[0].includes('Full Earth shadow'));
    const short=loc('#st-plot tr').filter({hasText:'Partial Earth shadow'}).first().locator('button');
    await short.click();
    const startAt=await short.innerText();
    await button('#st-plot','Plot');
    await loc('.sd-readout').filter({hasText:'Partial Earth shadow'}).waitFor();
    assert.ok((await loc('.sd-readout').innerText()).includes(startAt));
    await button('#st-plot','Events');
    console.log('4 station contacts · 347 samples ·',spans.length,'lighting events ·',eclipse.length,'eclipse intervals ·',eclipse.reduce((s,v)=>s+Number(v.at(-1)),0),'s in full shadow');
    await menu('Window',/Freeze report/);
    await loc('.sd-docstatus').filter({hasText:'Frozen'}).waitFor();
    await button('#st-plot','Plot');
    await loc('.sd-tablist button').filter({hasText:'Station geometry'}).click();
    await loc('.sd-time-axis').waitFor();
    await click('#st-save');
    await loc('#st-status').filter({hasText:'Saved'}).waitFor();
    await menu('File',/New \/ Open/);
    await click('#st-launch .st-files button');
    await loc('.sd-time-axis').waitFor();
    await loc('.sd-lane').first().locator('.sd-event').nth(1).click();
    await loc('.sd-readout').filter({hasText:'Pass 2'}).waitFor();
    await click('#st-files');
    await loc('#st-inspect input[type=checkbox]').check();
    const file=JSON.parse(await getFile(()=>click('#st-export'),'scenario.json'));
    const frozen=file.project.workspace.desk.frozen[0];
    assert.match(frozen.provenance.propagator,/J2/);
    assert.equal(frozen.provenance.sampleSeconds,30);
    assert.equal(frozen.searchSeconds,2);
    await loc('#st-list [data-key]').filter({hasText:'Station geometry'}).first().click();
    await shot('reopen');
    await button('#st-plot','Expand');
    await shot('detail');
    await button('#st-plot','Reduce');
    await menu('File',/New \/ Open/);
    const importing=page.waitForEvent('filechooser');
    await click('#st-import');
    await (await importing).setFiles('.orbital-cache/field-scenario.json');
    await loc('.sd-time-axis').waitFor();
    assert.equal(await loc('.sd-tablist button').count(),3);
    await loc('.sd-tablist button').filter({hasText:'❄'}).click();
    await loc('.sd-docstatus').filter({hasText:'Frozen'}).waitFor();
    await loc('#st-plot .sd-chart').waitFor();
    await loc('.sd-tablist button').filter({hasText:'Station geometry'}).click();
    await button('#st-plot','Style…');
    await loc('#sd-reports').getByLabel('Create separate report').check();
    await button('#sd-reports','Generate table');
    await loc('#st-plot table').waitFor();
    assert.equal(await loc('#st-list [data-key]').filter({hasText:'Station geometry'}).count(),2);
    assert.deepEqual(errors,[]);
  }catch(e){
    await shot('failure');
    console.error(errors,await loc('#studio').innerText().then(t=>t.slice(-730)));throw e;
  }
}finally{await browser?.close();await app.close();}
