// Count actual full-fleet instanced WebGL draws, independently of browser refresh rate.
import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import { existsSync } from 'node:fs';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { largeFleet } from './fleet-fixture.mjs';
import { createScenario, exportScenario } from '../public/scenarios.mjs';
import {prepareCatalog} from '../public/astro.mjs';
import {orbitalSnapshot} from '../public/orbit-catalog.mjs';
import * as satellite from 'satellite.js';
import { start } from '../server.mjs';

// Optional second workload. Pin this run to one locally cached GP revision.
const catalogRun=process.argv.includes('--starlink');
async function fromCache(){
  const data=JSON.parse(await readFile('.orbital-cache/active.json','utf8'));
  const records=data.elements.filter(r=>r[1].startsWith('STARLINK-'));
  assert.ok(records.length>=1000,'Expected a populated active GP cache');
  const start=Date.parse(data.publishedAt);
  return createScenario({name:'Starlink · catalog replay',start,end:start+86400000,
    records,selectedId:records[0][0],workspace:{}});
}
const project=catalogRun?await fromCache():largeFleet(),fleetSize=project.records.length;
// Do not require the renderer to invent a position for an invalid GP state.
let expected=fleetSize;
if(catalogRun){
  const cat=prepareCatalog(project.records,satellite);
  const sample=orbitalSnapshot(cat,project.start,null,{globe:true},false,satellite);
  const good=new Set(sample.ids);
  expected=good.size;
  console.log('No valid position at the catalog epoch',project.records.filter(r=>!good.has(+r[0])).map(r=>r[1]));
  assert.ok(expected>fleetSize*.99);
}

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
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => {
    if (entry.type() === 'error' && !entry.text().startsWith('Failed to load resource')) errors.push(entry.text().slice(0, 500));
  });
  // The synthetic catalog has its own version. Never mix in a server revision.
  await page.route('**/api/updates', route => route.fulfill({ status: 204 }));
  await page.route('**/api/catalog', route => route.fulfill({ json: {elements:[],objects:{},owners:{},sources:[],offline:true,version:1} }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  page.setDefaultTimeout(45000);
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();

  const dir='.orbital-cache/'+(catalogRun?'fleet-starlink':'fleet-render');
  await mkdir(dir,{recursive:true});
  await page.addInitScript(count=>{
    const gl=WebGL2RenderingContext.prototype,original=gl.drawElementsInstanced;
    window.fleetFrames=[];
    gl.drawElementsInstanced=function(mode,n,format,start,instances){
      if(instances===count)window.fleetFrames.push(performance.now());
      return original.call(this,mode,n,format,start,instances);
    };
  },expected);
  try{
    const buffer=Buffer.from(exportScenario(project,{includePrivate:true}));
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),loc('#st-import').click()]);
    const opened=performance.now();
    await chooser.setFiles({name:'fleet.json',mimeType:'application/json',buffer});
    await loc('#st-list [data-key^="sat:"]').first().waitFor();
    const openMs=Math.round(performance.now()-opened);
    console.log({fleetSize,openMs,solver:project.provenance.propagator});
    const rendered=async(name)=>{
      await page.waitForFunction(()=>window.fleetFrames.length>4);
      const points=loc('.workspace-markers button:visible');
      await points.first().waitFor();
      await loc('#st-rate').selectOption('360');await loc('#st-play[title="Play"]').click();
      await loc('#st-play[title="Pause"]').waitFor();
      await page.waitForTimeout(750);
      const before=await loc('#st-time').inputValue();
      await page.evaluate(()=>window.fleetFrames.length=0);
      await page.waitForTimeout(3000);
      const frames=await page.evaluate(()=>window.fleetFrames.slice());
      const after=await loc('#st-time').inputValue();
      await loc('#st-play').click();
      const markers=await points.count();
      const stats={name,markers,frames:frames.length,fps:+((frames.length-1)*1000/(frames.at(-1)-frames[0])).toFixed(1),
        simulatedSeconds:Math.round((Number(after)-Number(before))/1000)};
      assert.ok(frames.length>5&&stats.simulatedSeconds>0,'Expected full-fleet draws and advancing simulation time '+JSON.stringify(stats));
      assert.ok(markers>0&&markers<100,'Expected a bounded pool of labels');
      // The inspector and tree can obscure edge-of-map markers.
      const i=await points.evaluateAll(rows=>rows.findIndex(b=>{
        const {left,top,width,height}=b.getBoundingClientRect();
        return document.elementFromPoint(left+width/2,top+height/2)===b;
      }));
      assert.ok(i>=0,'Expected a pickable label in the central viewport');
      const target=await points.nth(i).getAttribute('aria-label');
      await points.nth(i).click();
      await loc('#st-inspect h2').filter({hasText:target}).first().waitFor();
      await page.screenshot({path:join(dir,name+'.jpg'),quality:94});
      console.log(stats);return stats;
    };
    const globe=await rendered('globe');
    await loc('#st-views').click();
    await loc('#st-window [name=frame]').selectOption('eci');
    const previous=await loc('#st-window').elementHandle();
    // Send Play in the same task as Apply, before the worker can return.
    await loc('#st-window [type=submit]').evaluate(b=>{
      b.click();
      document.getElementById('st-play').click();
    });
    await previous.waitForElementState('hidden');
    assert.equal(await loc('#st-play').getAttribute('title'),'Pause','Play during view activation must survive clock reset');
    await loc('#st-play').click();
    await loc('#globe-eci[aria-pressed=true]').waitFor({state:'attached'});
    await page.evaluate(()=>window.fleetFrames.length=0);
    const inertial=await rendered('inertial');
    await loc('#st-views').click();await loc('#st-add-map').click();
    await loc('#st-window [name=name]').fill('Fleet map');
    await loc('#st-window [type=submit]').click();
    await loc('#st-tabs [aria-pressed=true]').filter({hasText:'Fleet map'}).waitFor();
    await loc('#world-map').waitFor();
    await page.evaluate(()=>window.fleetFrames.length=0);
    const map=await rendered('map');
    if(catalogRun){
      await loc('#st-play').click();
      const filters=[];
      for(const term of ['starlink',project.records.at(-1)[1],'spacecraft','']){
        const result=await loc('#st-find').evaluate(async(field,value)=>{
          const start=performance.now();
          field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));
          const rows=document.querySelectorAll('#st-list [data-key^="sat:"]');
          const height=document.getElementById('st-list').scrollHeight;
          const layoutMs=Math.round(performance.now()-start);
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          return {term:value,layoutMs,paintMs:Math.round(performance.now()-start),mounted:rows.length,first:rows[0]?.dataset.key,height};
        },term);
        assert.ok(result.mounted>0&&result.mounted<100);
        if(term===project.records.at(-1)[1])assert.equal(result.first,'sat:'+project.records.at(-1)[0]);
        filters.push(result);
      }
      await loc('#st-play').click();
      console.log(filters);
      await writeFile(join(dir,'timings.json'),JSON.stringify({fleetSize,expected,openMs,solver:project.provenance.propagator,
        epoch:new Date(project.start).toISOString(),globe,inertial,map,filters},null,2));
    }else{
      await loc('[data-menu=Analysis]').click();
      const t0=await page.evaluate(()=>performance.now());
      await loc('.sd-popup').getByRole('menuitem',{name:/Parameter study/}).click();
      await loc('#lab-trade[open]').waitFor();
      const studyMs=Math.round(await page.evaluate(()=>performance.now())-t0);
      const mounted=await loc('#lab-trade option').count();
      assert.ok(mounted<500,'Do not eagerly mount all orbital elements across all spacecraft');
      await button('#lab-trade','Find input 1');
      await loc('#lab-trade [aria-label="Search input 1"]').fill('shell 5 plane 8 unit 32 altitude');
      const last='Shell 5 · Plane 8 · Unit 32';
      await button('#lab-trade',last+' · Altitude · km');
      assert.match(await loc('.lt-axis select').first().inputValue(),/^\d+$/);
      assert.equal(await loc('.lt-axis select').first().getAttribute('title'),last+' · Altitude · km');
      await button('#lab-trade','Find object');
      await loc('#lab-trade [aria-label="Search object"]').fill('shell 5 plane 8 unit 32');
      await button('#lab-trade',last);
      assert.equal(await loc('#lt-owner').inputValue(),'sat:'+project.records.at(-1)[0]);
      await loc('#lt-close').click();
      console.log('Study opened in',studyMs,'ms with',mounted,'native options and searchable fields for every object.');
      await writeFile(join(dir,'timings.json'),JSON.stringify({fleetSize,globe,inertial,map,studyMs,mounted},null,2));
      await loc('[data-menu=Insert]').click();
      await loc('.sd-popup').getByRole('menuitem',{name:/^Group/}).click();
      await loc('#st-form [name=label]').fill('All shells');
      await loc('#st-form [name=filterItems]').fill('spacecraft');
      await button('#st-form','Select matches');
      assert.match(await loc('#st-form [role=status]').innerText(),new RegExp(fleetSize+' selected'));
      await loc('#st-form [type=submit]').click();
      await loc('#st-inspect .st-links [name=filterItems]').fill('shell 5 plane 8 unit 32');
      await loc('#st-inspect .st-links').getByRole('button',{name:/Shell 5 · Plane 8 · Unit 32/}).waitFor();
      await loc('#st-module').click();await loc('#st-insert-coverage').click();
      await loc('#study-scope').click();
      assert.equal(await loc('#study-assets input').count(),40);
      await loc('#study-all-assets').uncheck();
      const filter=loc('#def-scope [aria-label="Filter spacecraft"]');
      await filter.fill('shell 1');
      await button('#def-scope','Select matches');
      assert.match(await loc('#study-scope').innerText(),/1584 spacecraft/);
      await filter.fill('shell 5 plane 8 unit 32');
      await loc('#study-assets input').check();
      assert.match(await loc('#study-scope').innerText(),/1585 spacecraft/);
      await filter.fill('shell 1');
      await button('#def-scope','Next');
      assert.equal(await loc('#study-assets input:checked').count(),40);
      await loc('#study-all-assets').check();
      await loc('#study-scope').click();
      await loc('#study-sensor').selectOption('@assets');
      const group=await loc('#study-member option').filter({hasText:'All shells'}).getAttribute('value');
      await loc('#study-member').selectOption(group);
      await loc('#study-member-add').click();
      await loc('#study-required').fill('257');
      assert.match(await loc('#study-member-status').textContent(),new RegExp('257 of '+fleetSize+' simultaneous'));
      assert.equal(await loc('#study-required').evaluate(e=>e.checkValidity()),true);
      console.log('Selected, inspected and assigned a full group to coverage.');
    }
    assert.deepEqual(errors,[]);
  }catch(error){
    console.log(errors,await loc('#st-status').allInnerTexts(),await page.evaluate(()=>window.fleetFrames?.length));
    await page.screenshot({path:join(dir,'error.jpg')});throw error;
  }
}finally{await browser?.close();await app.close();}
