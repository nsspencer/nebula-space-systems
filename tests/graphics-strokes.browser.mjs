import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';

guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-strokes';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1060,height:700});page.setDefaultTimeout(11000);
  page.on('pageerror',e=>errors.push(e.message));
  const l=s=>page.locator(s),click=id=>l('#'+id).click(),form=l('#st-window');
  const field=key=>form.locator('[name=path-'+key+']').last();
  const fill=async(host,values)=>{
    for(const [k,v] of Object.entries(values))await l(host+' [name="'+k+'"]').fill(String(v));
  };
  const shot=name=>page.screenshot({path:dir+'/Strait-'+name+'.png'});
  await page.goto(server.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  await fill('#st-create',{name:'Strait crossing',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'});
  await l('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await l('#mission [name=sourceType]').selectOption('elliptical');
  await l('#mission [name=propagator]').selectOption('two-body');
  await fill('#mission',{vehicleName:'Tern',perigeeKm:625,apogeeKm:680,inclination:66,raan:223,argument:20,anomaly:5});
  await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
  await click('st-views');
  const section=form.locator('summary').filter({hasText:'Propagated paths'});
  await section.click();await form.getByText('＋ Add path').click();
  await field('target').selectOption(await field('target').locator('option').filter({hasText:'Tern'}).first().getAttribute('value'));
  await field('frame').selectOption('ECEF');
  for(const [key,v] of Object.entries({past:0,future:1.18,stepSeconds:16,width:3,opacity:100,fade:0,pastColor:'#52f7ff',futureColor:'#ff73cc'}))
    await field(key).fill(String(v));
  await field('nodes').check();await field('gradient').check();
  await field('dash').selectOption('custom');await field('dashPattern').fill('14 5 2');
  assert.match(await field('dashPattern').evaluate(n=>n.validationMessage),/dash and gap/);
  await field('dashPattern').fill('14, 5, 3, 5');await field('dashOffset').fill('-4');
  await field('dashCap').selectOption('butt');
  assert.equal(await field('dashPattern').evaluate(n=>n.validationMessage),'');
  const sample=form.locator('.of-path-stroke line').last();
  assert.equal(await sample.getAttribute('stroke-dasharray'),'14 5 3 5');
  assert.equal(await sample.getAttribute('stroke-dashoffset'),'-4');
  await field('dashCap').evaluate(n=>n.scrollIntoView({block:'center'}));await shot('settings');
  await form.locator('[type=submit]').click();
  await click('st-fit-selected');
  await page.waitForFunction(async()=>!(await orbitalGraphics.pathEvents()).partial);
  await page.waitForTimeout(1250);await shot('globe');
  const fit=await page.evaluate(()=>{
    const c=[...document.querySelectorAll('canvas.of-paths')].find(n=>n.clientWidth>0&&n.width>1);
    const ctx=c.getContext('2d'),r=c.getBoundingClientRect();
    const panels=['#st-tabs','#st-tree','#st-inspect','#studio>footer'].map(id=>document.querySelector(id).getBoundingClientRect());
    let clearance=Infinity,pixels=0;
    for(let y=0;y<c.height;y+=16){
      const strip=ctx.getImageData(0,y,c.width,Math.min(16,c.height-y)).data;
      for(let i=3;i<strip.length;i+=4)if(strip[i]>128){
        const x0=r.left+((i>>2)%c.width+.5)*r.width/c.width;
        const y0=r.top+(y+Math.floor((i>>2)/c.width)+.5)*r.height/c.height;
        pixels++;
        for(const p of panels)clearance=Math.min(clearance,Math.hypot(Math.max(0,p.left-x0,x0-p.right),Math.max(0,p.top-y0,y0-p.bottom)));
      }
    }
    return {pixels,clearance};
  });
  console.log('Fit orbit',fit);assert.ok(fit.pixels>750&&fit.clearance>8);
  await click('st-add-map');await section.click();
  assert.equal(await field('dashPattern').inputValue(),'14 5 3 5');
  await field('frame').selectOption('ground');await form.locator('[type=submit]').click();
  await l('#world-map').waitFor();
  await page.waitForFunction(async()=>{
    const f=await orbitalGraphics.pathEvents();
    return !f.partial&&f.groups.some(g=>g.closest.frame==='map');
  });
  await shot('workspace');
  const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Tern dash dot',orbitalGraphics.status(),['paths']));
  await writeFile(dir+'/Strait.display.json',JSON.stringify(preset,null,2));
  const [download]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const blob=await orbitalGraphics.capture({format:'png',width:1060,height:600,annotations:true,fit:'contain'});
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{download:'map.png',href:url}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  })]);
  await download.saveAs(dir+'/Strait-map.png');
  await click('st-files');await l('#st-inspect input[type=checkbox]').check();
  const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  await file.saveAs(dir+'/Strait-crossing.json');
  const p=JSON.parse(await readFile(dir+'/Strait-crossing.json','utf8')).project;
  assert.deepEqual(p.workspace.views.map(v=>v.display.paths[0].frame),['ECEF','ground']);
  for(const view of p.workspace.views){
    const spec=view.display.paths[0];
    assert.equal(spec.dashPattern,'14 5 3 5');assert.equal(spec.dashCap,'butt');assert.equal(spec.dashOffset,-4);
  }
  // A nearly equatorial ground track crosses +180 into -180. The measured
  // alpha should follow the analytic square wave at the unwrapped distance.
  const samples=await page.evaluate(async()=>{
    const {createPathRenderer}=await import('/orbit-objects.mjs');
    const {satelliteRecord,stateAt}=await import('/astro.mjs');
    const sat=await import('/assets/satellite.mjs');
    const {pathSettings}=await import('/workspace-view.mjs');
    const time=Date.UTC(2026,11,15);
    const row=['81234','Equator',time,14.7,.001,.001,223,0,0,0,0,0];
    const orbit=satelliteRecord(row,sat);
    const longitude=t=>sat.eciToGeodetic(stateAt(orbit,t,sat).position,sat.gstime(t/86400000+2440587.5)).longitude;
    const results=[];
    for(const scale of [1,2]){
      const w=1024*scale,h=32,map={left:0,top:16-w/4,width:w,w,h};
      const left=w*(.5+longitude(time)/(2*Math.PI)),right=w*(1.5+longitude(time+2400000)/(2*Math.PI));
      const ctx=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true});
      const renderer=createPathRenderer(sat);
      const spec=pathSettings({units:'minutes',stepSeconds:6,past:0,future:40,gradient:true,width:4,opacity:100,
        fade:0,dash:'custom',dashPattern:'14 5 3 5',dashCap:'butt',dashOffset:-4});
      renderer.prepare(null,null,row,{paths:[spec]});
      const stats=renderer.render(ctx,{time,map,eventScale:scale,budget:1000});
      const strip=ctx.getImageData(0,16,w,1).data;
      let checks=0,bad=0,after=0;
      for(let i=Math.ceil(left+1);i<right-1;i++){
        const f=((i+.5-left)/scale+23)%27;
        if([0,14,19,22,27].some(boundary=>Math.abs(f-boundary)<1/scale))continue;
        const lit=strip[4*(i%w)+3]>128;
        if(lit!==(f<14||f>19&&f<22))bad++;
        checks++;if(i>=w)after++;
      }
      renderer.clear();results.push({scale,checks,bad,after,pages:stats.done});
    }
    return results;
  });
  console.log(JSON.stringify(samples));
  for(const result of samples)assert.ok(result.pages>20&&result.checks>220&&result.after>160&&result.bad===0);
  assert.deepEqual(errors,[]);
}catch(e){console.log(errors.slice(0,4));if(page&&!page.isClosed())await shotError();throw e;}
finally{await browser?.close();await server.close();}
async function shotError(){await page.screenshot({path:dir+'/Strait-error.png'}).catch(()=>{});}
