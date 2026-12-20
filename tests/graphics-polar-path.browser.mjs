import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {mkdir,readFile} from 'node:fs/promises';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-polar';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let page,browser;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1120,height:720});page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  const l=s=>page.locator(s),click=id=>l('#'+id).click(),form=l('#st-window');
  const field=key=>form.locator('[name=path-'+key+']').last();
  const fill=async(host,values)=>{
    for(const [k,v] of Object.entries(values))await l(host+' [name="'+k+'"]').fill(String(v));
  };
  const shot=name=>page.screenshot({path:dir+'/Polar-'+name+'.png'});
  await page.goto(server.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  await fill('#st-create',{name:'Polar survey',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'});
  await l('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await l('#mission [name=sourceType]').selectOption('elliptical');
  await l('#mission [name=propagator]').selectOption('two-body');
  await fill('#mission',{vehicleName:'Petrel',perigeeKm:550,apogeeKm:575,inclination:90,raan:131,argument:0,anomaly:21});
  await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
  await click('st-views');
  const section=form.locator('summary').filter({hasText:'Propagated paths'});
  await section.click();await form.getByText('＋ Add path').click();
  const id=await field('target').locator('option').filter({hasText:'Petrel'}).first().getAttribute('value');
  await field('target').selectOption(id);await field('frame').selectOption('ECEF');
  for(const [key,v] of Object.entries({past:0,future:1,stepSeconds:110,width:3,opacity:100,fade:0,futureColor:'#fc36b5'}))
    await field(key).fill(String(v));
  await field('dash').selectOption('solid');await field('nodes').check();
  const estimate=form.locator('.of-path-estimate').last();
  await field('future').fill('1000');
  assert.match(await estimate.innerText(),/Above the 24 MiB viewer cache/);
  await estimate.scrollIntoViewIfNeeded();
  await shot('estimate');
  await field('future').fill('1');
  const work=await estimate.innerText();
  assert.match(work,/1 spacecraft.*steps.*pages.*KiB/);
  console.log('Editor',work);
  await form.locator('[type=submit]').click();
  const capture=async label=>{
    await page.waitForFunction(async()=>{
      const frame=await orbitalGraphics.pathEvents();
      return !frame.partial&&frame.groups.some(g=>g.closest.name==='Petrel');
    });
    const [file,stats]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
      const blob=await orbitalGraphics.capture({format:'png',width:1120,height:640,annotations:true,fit:'contain'});
      const image=await createImageBitmap(blob),ctx=new OffscreenCanvas(image.width,image.height).getContext('2d',{willReadFrequently:true});
      ctx.drawImage(image,0,0);image.close();
      let pink=0,widest=0,first=Infinity,last=-Infinity;
      for(let y=0;y<640;y+=16){
        const bytes=ctx.getImageData(0,y,1120,16).data;
        for(let j=0;j<16;j++){
          let n=0;
          for(let i=4*j*1120;i<4*(j+1)*1120;i+=4){
            if(bytes[i]>210&&bytes[i+1]<110&&bytes[i+2]>133)n++;
          }
          if(n){first=Math.min(first,y+j);last=Math.max(last,y+j);}
          widest=Math.max(n,widest);pink+=n;
        }
      }
      const url=URL.createObjectURL(blob);
      Object.assign(document.createElement('a'),{download:'Petrel.png',href:url}).click();
      setTimeout(()=>URL.revokeObjectURL(url),500);
      return {pink,widest,first,last};
    })]);
    await file.saveAs(dir+'/Polar-'+label+'.png');console.log(label,stats);
    assert.ok(stats.pink>350);
    if(label==='map')assert.ok(stats.widest<40&&stats.last-stats.first>=550);
  };
  await capture('globe');
  await click('st-add-map');await section.click();
  await field('frame').selectOption('ground');await form.locator('[type=submit]').click();
  await l('#world-map').waitFor();await capture('map');await shot('workspace');
  await click('st-files');await l('#st-inspect input[type=checkbox]').check();
  const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  await file.saveAs(dir+'/Polar-survey.json');
  const p=JSON.parse(await readFile(dir+'/Polar-survey.json','utf8')).project;
  assert.deepEqual(p.workspace.views.map(v=>v.display.paths[0].frame),['ECEF','ground']);
  const api=await page.evaluate(p=>orbitalGraphics.estimatePathWork(p.workspace.views[0].display.paths[0],p.records),p);
  assert.ok(work.includes('~'+api.intervals+' steps')&&work.includes('~'+api.pages+' pages'));
  console.log('Script',api);
  assert.equal(p.records[0][5],90);assert.deepEqual(errors,[]);
}catch(e){console.log(errors.slice(0,4));if(page)await page.screenshot({path:dir+'/Polar-error.png'});throw e;}
finally{await browser?.close();await server.close();}
