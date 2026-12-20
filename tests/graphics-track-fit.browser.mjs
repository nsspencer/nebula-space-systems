import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {mkdir,readFile} from 'node:fs/promises';

guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-track-fit';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1024,height:660});page.setDefaultTimeout(11000);
  page.on('pageerror',e=>errors.push(e.message));
  const l=s=>page.locator(s),click=id=>l('#'+id).click(),form=l('#st-window');
  const field=key=>form.locator('[name=path-'+key+']').last();
  await page.goto(server.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const open=async name=>{
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
    await chooser.setFiles(dir+'/'+name+'.json');await l('#world-map').waitFor();
    await ready();
  };
  async function ready(){
    await page.waitForFunction(async()=>{
      const r=await orbitalGraphics.pathEvents({includeStatus:true});
      return r.status.pagesDrawn>0&&!r.partial;
    });
  }
  async function inspect(label){
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())))));
    await ready();
    const fit=await page.evaluate(()=>{
    const c=[...document.querySelectorAll('canvas.of-paths')].find(n=>n.clientWidth>0&&n.width>1);
    const ctx=c.getContext('2d'),r=c.getBoundingClientRect();
    const panels=[...document.querySelectorAll('#st-tabs,#st-tree,#st-inspect,#studio>footer,.sd-cam-status span:not(:empty)')].map(n=>n.getBoundingClientRect());
    let clearance=Infinity,pixels=0,min=Infinity,max=0;
    for(let y=0;y<c.height;y+=16){
      const strip=ctx.getImageData(0,y,c.width,Math.min(16,c.height-y)).data;
      for(let i=3;i<strip.length;i+=4)if(strip[i]>128){
        const x0=r.left+((i>>2)%c.width+.5)*r.width/c.width;
        const y0=r.top+(y+Math.floor((i>>2)/c.width)+.5)*r.height/c.height;
        pixels++;min=Math.min(min,x0);max=Math.max(max,x0);
        for(const p of panels)clearance=Math.min(clearance,Math.hypot(Math.max(0,p.left-x0,x0-p.right),Math.max(0,p.top-y0,y0-p.bottom)));
      }
    }
    return {pixels,clearance,span:max-min,pose:orbitalGraphics.status().camera.map};
    });
    console.log(label,JSON.stringify(fit));
    await page.screenshot({path:dir+'/Harrier-'+label+'.png'});
    assert.ok(fit.pose.framed&&fit.pixels>80&&fit.clearance>=8&&fit.span>55);
    return fit;
  }
  await open('Strait-crossing');await click('st-views');
  await click('st-fit-selected');
  const long=await inspect('global');
  assert.ok(long.pose.zoom<1);
  await form.locator('summary').filter({hasText:'Propagated paths'}).click();
  await field('future').fill('0.035');
  await form.locator('[type=submit]').click();
  await ready();await click('st-fit-selected');
  const short=await inspect('local');
  assert.ok(short.pose.zoom>2);
  const again=await page.evaluate(()=>orbitalGraphics.fitSelected());
  assert.ok(Math.abs(again.map.zoom/short.pose.zoom-1)<.01);
  await click('st-files');await l('#st-inspect input[type=checkbox]').check();
  const [download]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  await download.saveAs(dir+'/Harrier.json');
  const p=JSON.parse(await readFile(dir+'/Harrier.json','utf8')).project;
  assert.deepEqual(p.workspace.views[1].camera.map,again.map);
  await page.reload({waitUntil:'domcontentloaded'});
  await open('Harrier');await click('st-views');
  const reopened=await inspect('reopened');
  assert.deepEqual(reopened.pose,again.map);assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors.slice(0,3));await page?.screenshot({path:dir+'/Harrier-error.png'}).catch(()=>{});throw e;
}finally{await browser?.close();await server.close();}
