// Rebuild the two workflow examples through the Aurora UI. No injected scenario or editor state.
import assert from 'node:assert/strict';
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
  const page=await browser.newPage({viewport:{width:1540,height:960},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],version:1,offline:true}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:38,longitude:-77}}}));
  const loc=selector=>page.locator(selector);
  const button=(selector,name)=>loc(selector).getByRole('button',{name,exact:true}).click();
  const shot=async name=>{if(process.env.MISSION_SHOTS)await page.screenshot({path:'.orbital-cache/workflow-'+name+'.jpg',quality:94});};
  const step=name=>loc('#cb-steps [data-active=true] [name="'+name+'"]');
  const add=async(op,name)=>{
    await loc('#cb-search').fill(op);
    await loc('#cb-items [data-key="'+op+'"]').click();
    await step('name').fill(name);
  };
  const one=loc('#st-list [data-key="sat:3000000010"]').first();
  page.setDefaultTimeout(11000);
  try{
    await page.goto(app.url+'/?studio=aurora&builder=1',{waitUntil:'domcontentloaded'});
    await loc('#calc-builder').waitFor({timeout:45000});
    await loc('#cb-formula').click();
    await step('ref-0').selectOption('elevation');
    await step('name').fill('Rounded elevation');
    await step('formula').fill('round(a*100)/100');
    await step('unit').fill('°');
    await add('threshold','Reserve below 95%');
    await step('ref-value').selectOption('panel-charge');
    await step('relation').selectOption('lte');
    await step('threshold').fill('95');
    await add('eclipse','Aurora shadow');
    await step('ref-satellite').selectOption('sat:3000000010');
    await add('and','Reserve in eclipse');
    await step('ref-a').selectOption({label:'Reserve below 95%'});
    await step('ref-b').selectOption({label:'Aurora shadow'});
    await add('northern','Ascending orbit');
    await step('ref-satellite').selectOption('sat:3000000010');
    await loc('#cb-settings [name=resultName]').fill('Power diagnostics');
    await loc('#cb-apply').click();
    await loc('#calc-builder').waitFor({state:'detached'});
    const reserve=loc('#st-list [data-key]').filter({hasText:'Reserve in eclipse'}).first();
    await reserve.click();
    await button('#st-inspect','Pin on timeline');
    const lane=loc('.sd-lane').filter({hasText:'Reserve in eclipse'});
    await lane.locator('.sd-event').nth(14).waitFor();
    assert.equal(await lane.locator('.sd-event').count(),15);
    await lane.locator('.sd-event').nth(1).click();
    await lane.getByRole('button',{name:'Orbit',exact:true}).click();
    assert.equal(await lane.getByRole('button',{name:'Orbit',exact:true}).getAttribute('aria-pressed'),'true');
    await shot('shadow');

    // Give the filtered path a distinctive color. Verify actual canvas pixels for the selected spacecraft.
    await loc('#st-views').click();
    await loc('#st-add-map').click();
    await loc('#st-window button[type=submit]').click();
    await loc('#world-map').waitFor();
    const path=async (interval,driver)=>{
      await one.dblclick();
      await button('#sd-properties','Track & model');
      await loc('#sd-properties [name=interval]').selectOption({label:interval});
      await loc('#sd-properties [name=trailColor]').fill('#ff00ff');
      if(driver!=null){
        await button('#sd-properties','Data graphics');
        await loc('#sd-properties [name=driver]').selectOption(driver);
      }
      await button('#sd-properties','OK');
      await loc('#sd-properties').waitFor({state:'detached'});
    };
    const ink=()=>loc('#world-map').evaluate(c=>{
      const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let count=0;
      for(let i=0;i<pixels.length;i+=4)if(pixels[i]>180&&pixels[i+1]<65&&pixels[i+2]>180)count++;
      return count;
    });
    const until=async check=>{
      for(let i=0;i<40;i++){
        const n=await ink();
        if(check(n))return n;
        await page.waitForTimeout(125);
      }
      assert.fail('Expected path coverage on the 2D map, found '+await ink()+' magenta pixels');
    };
    await path('Complete orbit','elevation');
    await loc('.sd-bindings button').filter({hasText:'Station elevation'}).waitFor();
    const full=await until(n=>n>300);
    await path('Reserve in eclipse','');
    assert.equal(await loc('.sd-bindings button').count(),0);
    const part=await until(n=>n>15&&n<full*.45);
    await shot('path');
    await one.click();
    await loc('#sd-browse').click();
    const search=loc('#sd-reports input[type=search]');
    for(const name of ['Battery charge','Reserve in eclipse']){
      await search.fill(name);
      await loc('#sd-reports [data-field]').filter({hasText:name}).first().click();
      await button('#sd-reports','+ Column');
    }
    await loc('#sd-reports [name=title]').fill('Reserve by revolution');
    await loc('#sd-reports summary').filter({hasText:'Period, sampling'}).click();
    await loc('#sd-reports [name=groupId]').selectOption({label:'Ascending orbit'});
    await button('#sd-reports','Generate graph');
    await button('#st-plot','Groups');
    const groups=await loc('#st-plot tr').filter({hasText:'Reserve in eclipse'}).evaluateAll(rows=>
      rows.map(row=>[...row.cells].map(td=>td.textContent)));
    assert.equal(groups.length,15);
    assert.ok(groups.every(g=>Number(g[5])>0&&Number(g[7])===0));
    for(const g of groups){
      assert.ok(g.slice(5).every(v=>/^\d+(\.\d{1,3})?$/.test(v)));
      assert.ok(Math.abs(Number(g[3])-Number(g[5])-Number(g[6]))<1e-6);
    }
    const seconds=await lane.locator('.sd-event').evaluateAll(events=>events.reduce((total,event)=>{
      const [a,b]=event.title.split(' · ')[1].split(' – ').map(Date.parse);
      return total+(b-a)/1000;
    },0));
    assert.ok(Math.abs(groups.reduce((s,g)=>s+Number(g[5]),0)-seconds)<.001);
    await shot('groups');
    await path('Complete orbit');
    await until(n=>n>full*.9);
    console.log('Battery eclipse ·',seconds.toFixed(3),'s across 15 groups ·',part,'of',full,'map pixels on the filtered path');

    await one.click();
    await loc('#sd-open-access').click();
    await loc('#sd-access [name=to]').selectOption('point:atlantic');
    await loc('#sd-access [name=name]').fill('Sunlit contacts');
    await loc('#sd-access [name=mask]').fill('20');
    await loc('#sd-access [name=lighting]').selectOption('sunlit');
    await loc('#sd-access [name=seconds]').fill('60');
    await button('#sd-access','Compute & pin');
    await loc('.sd-summary strong').filter({hasText:'2 contacts'}).waitFor();
    await button('#sd-access','Reports & Graphs…');
    await loc('#sd-reports [data-field="field:rangeRate"]').click();
    await button('#sd-reports','+ Column');
    await loc('#sd-reports input[type=search]').fill('Rounded elevation');
    await loc('#sd-reports [data-field]').filter({hasText:'Rounded elevation'}).first().click();
    await button('#sd-reports','Set X');
    await loc('#sd-reports [name=cadence]').fill('5');
    await loc('#sd-reports summary').filter({hasText:'Period, sampling'}).click();
    await loc('#sd-reports [name=display]').selectOption('points');
    await loc('#sd-reports [name=group]').selectOption('pass');
    await button('#sd-reports','Generate graph');
    await loc('.sd-chart').waitFor();
    await button('#st-plot','Expand');
    const second=loc('.sd-lane').filter({hasText:'Sunlit contacts'}).locator('.sd-event').nth(1);
    const [entry,exit]=(await second.getAttribute('title')).split(' · ')[1].split(' – ').map(Date.parse);
    const field=loc('.sd-field canvas').first();
    // The second pass is gold. Its opening and closing points have the same 20.00° X value.
    const points=await field.evaluate(c=>{
      const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      for(let x=70;x<c.width;x++){
        const rows=[];
        for(let y=0;y<c.height;y++){
          const i=4*(y*c.width+x);
          if(pixels[i]>240&&pixels[i+1]>182&&pixels[i+1]<220&&pixels[i+2]<160&&pixels[i+3]>170)rows.push(y);
        }
        if(rows.length>=4)return {x:x+1,top:rows[0]+1,bottom:rows.at(-1)-1};
      }
    });
    assert.ok(points&&points.bottom-points.top>40);
    const marker=loc('.sd-field canvas').last();
    for(const [y,time] of [[points.top,exit],[points.bottom,entry]]){
      await marker.click({position:{x:points.x,y}});
      await page.mouse.move(0,0);
      await page.waitForFunction(t=>document.getElementById('st-time').valueAsNumber===t,time);
      assert.match(await loc('.sd-readout').innerText(),/Pass 2.*20 °/);
    }
    await shot('geometry');
    console.log('Two samples at 20° selected individually ·',new Date(entry).toISOString(),new Date(exit).toISOString());
    assert.deepEqual(errors,[]);
  }catch(error){
    console.error(errors,await loc('body').innerText().then(s=>s.slice(-1250)));
    await shot('failure');throw error;
  }
}finally{await browser?.close();await app.close();}
