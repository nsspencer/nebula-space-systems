import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import {largeFleet} from './fleet-fixture.mjs';
import {exportScenario} from '../public/scenarios.mjs';
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-manager';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>errors.push(e.message));
  const l=s=>page.locator(s),pane=l('#sd-graphics');
  const shot=name=>page.screenshot({path:dir+'/'+name+'.png'});
  await page.goto(server.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  const project=largeFleet();
  const members=project.records.filter(r=>r[1].startsWith('Shell 1 ')).map(r=>'sat:'+r[0]);
  project.lab={nodes:[],groups:[{id:'shell1',name:'First shell',members}],grids:[],reports:[]};
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
  const buffer=Buffer.from(exportScenario(project,{includePrivate:true}));
  await chooser.setFiles({name:'fleet.json',mimeType:'application/json',buffer});
  await l('#st-list [data-key^="sat:"]').first().waitFor({timeout:45000});

  await l('#st-views').click();
  const settings=l('#st-window');
  await settings.locator('summary').filter({hasText:'Propagated paths'}).click();
  await settings.getByText('＋ Add path').click();
  const pick=key=>settings.locator('[name=path-'+key+']');
  await pick('target').selectOption('shell1');
  await pick('future').fill('1');await pick('past').fill('0');
  await pick('opacity').fill('9');await pick('width').fill('0.8');
  await pick('dash').selectOption('solid');
  await pick('frame').selectOption('ECI');
  await page.evaluate(()=>{
    window.trackFrames=[];let prev=performance.now(),frames=0;
    function next(){const now=performance.now();trackFrames[frames++%4096]=now-prev;prev=now;requestAnimationFrame(next);}
    requestAnimationFrame(next);
  });
  const start=performance.now();
  await settings.locator('[type=submit]').click();
  await l('.of-paths').waitFor({timeout:50000});
  const progress=l('.of-path-progress');
  await progress.waitFor({timeout:30000});
  console.log(await progress.innerText());
  await progress.waitFor({state:'hidden',timeout:120000});
  const elapsed=performance.now()-start;
  await shot('shell-paths');
  const stats=await page.evaluate(()=>{
    const a=trackFrames.slice().sort((a,b)=>a-b),q=p=>Math.round(a[Math.floor(p*a.length)]);
    return {frames:a.length,medianMs:q(.5),p95Ms:q(.95),maxMs:Math.round(a.at(-1)),heapMiB:Math.round(performance.memory.usedJSHeapSize/1048576),viewport:[innerWidth,innerHeight]};
  });
  Object.assign(stats,{members:members.length,total:project.records.length,buildMs:Math.round(elapsed),browser:browser.version()});
  console.log(stats);assert.equal(members.length,1584);assert.ok(stats.frames>10);
  await writeFile(dir+'/shell-paths.json',JSON.stringify(stats,null,2));
  assert.deepEqual(errors,[]);
}catch(e){console.error(errors);if(page)await page.screenshot({path:dir+'/shell-error.png'});throw e;}
finally{await browser?.close();await server.close();}

