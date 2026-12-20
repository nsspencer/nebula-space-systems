import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';

const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-solar';
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],shot=name=>page.screenshot({path:dir+'/Solstice-'+name+'.png'});
const api=(method,...args)=>page.evaluate(([k,a])=>orbitalGraphics[k](...a),[method,args]);
const l=s=>page.locator(s);
async function capture(name,pane=false){
  const [file,counts]=await Promise.all([page.waitForEvent('download'),page.evaluate(async pane=>{
    const settings={format:'png',width:1030,height:620,fit:pane?'map':'contain',annotations:true};
    const g=orbitalGraphics,b=await(pane?g.captureComparison(0,settings):g.capture(settings));
    const url=URL.createObjectURL(b);
    Object.assign(document.createElement('a'),{href:url,download:'Shadow.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    const image=await createImageBitmap(b),c=new OffscreenCanvas(1030,620).getContext('2d',{willReadFrequently:true});
    c.drawImage(image,0,0);image.close();
    let dark=0,day=0;
    for(let y=0;y<620;y+=20){
      const p=c.getImageData(0,y,1030,20).data;
      for(let i=0;i<p.length;i+=4){
        if(p[i]>172&&p[i+1]<115&&p[i+2]>175)dark++;
        if(p[i]>223&&p[i+1]>145&&p[i+2]<95)day++;
      }
    }
    return {dark,day};
  },pane)]);
  await file.saveAs(dir+'/Solstice-'+name+'.png');console.log(name,counts);return counts;
}
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1040,height:665});
  page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const click=id=>l('#'+id).click(),form=l('#st-window');
  const field=key=>form.locator('[name=path-'+key+']').last();
  const fill=async(root,values)=>{
    for(const [key,v] of Object.entries(values))await l(root+' [name="'+key+'"]').fill(String(v));
  };
  await fill('#st-create',{name:'Solstice navigation',epoch:'2027-03-20T06:00',start:'2027-03-20T06:00',end:'2027-03-22T06:00'});
  await l('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await l('#mission [name=sourceType]').selectOption('elliptical');
  await l('#mission [name=propagator]').selectOption('two-body');
  await fill('#mission',{vehicleName:'Solstice A',perigeeKm:20100,apogeeKm:20300,inclination:55,raan:5,argument:0,anomaly:0});
  await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
  await click('st-views');
  const section=form.locator('summary').filter({hasText:'Propagated paths'});
  await section.click();await form.getByText('＋ Add path').click();
  const id=await field('target').locator('option').filter({hasText:'Solstice A'}).first().getAttribute('value');
  await field('target').selectOption(id);await field('frame').selectOption('ECI');
  await field('quantity').selectOption('@sunlight');
  assert.equal(await field('high').inputValue(),'100');
  for(const [k,v] of Object.entries({past:0,future:1,stepSeconds:600,width:4,opacity:100,fade:0,
    pastColor:'#e456ff',futureColor:'#ffca39',eventColor:'#adfff5',eventRadius:3}))await field(k).fill(String(v));
  await field('dash').selectOption('solid');
  await field('maneuvers').uncheck();
  await field('umbra').check();await field('penumbra').check();
  await field('eventLabels').selectOption('utc');
  await field('lightFilter').scrollIntoViewIfNeeded();await shot('settings');
  await form.locator('[type=submit]').click();await click('st-fit-selected');
  await page.waitForTimeout(940);await capture('globe');
  await click('st-add-map');await section.click();
  assert.equal(await field('umbra').isChecked(),true);
  await field('eventLabels').selectOption('type');
  await form.locator('[type=submit]').click();await l('#world-map').waitFor();
  for(let n=0;n<7;n++)await l('#world-map').press('ArrowLeft');
  await api('pathEvents',{waitForRender:true});
  const full=await capture('map');
  const hits=async q=>(await api('pathEvents',{...q,waitForRender:true})).groups.map(g=>g.closest);
  const all=await hits({});
  console.log('Main map',all.map(m=>[m.label,m.time,m.sunlightPercent,m.x,m.y]));
  assert.deepEqual(all.map(m=>m.label),['Shadow in','Umbra in','Umbra out','Shadow out']);
  assert.ok(full.dark>25&&full.day>200);
  await writeFile(dir+'/Solstice-contacts.json',JSON.stringify(all,null,2));
  const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Lighting',orbitalGraphics.status(),['paths']));
  await writeFile(dir+'/Solstice.display.json',JSON.stringify(preset,null,2));
  const bounds=await l('#world-map').boundingBox();
  const hit=all.find(m=>m.x+bounds.x>260&&m.x+bounds.x<830&&m.y+bounds.y>95&&m.y+bounds.y<515);
  assert.ok(hit);
  await page.keyboard.down('Shift');await page.mouse.click(hit.x+bounds.x,hit.y+bounds.y);await page.keyboard.up('Shift');
  const pop=page.getByRole('dialog',{name:'Path event details'});
  await pop.getByText('Visible Sun',{exact:true}).waitFor();await shot('event');
  await pop.getByRole('button',{name:'Close event details'}).click();
  await click('st-files');await l('#st-inspect input[type=checkbox]').check();
  const [project]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  await project.saveAs(dir+'/Solstice.json');
  const p=JSON.parse(await readFile(dir+'/Solstice.json','utf8')).project;
  const view=p.workspace.views.find(v=>v.camera.view==='map'&&v.display.paths?.[0]?.penumbra);
  assert.equal(view.display.paths[0].quantity,'@sunlight');
  const path=view.display.paths[0];
  await api('openComparison',{source:'saved',viewId:view.id,mode:'fixed',time:p.start});
  for(const [filter,indices] of Object.entries({eclipse:[1,2],sunlight:[0,3],penumbra:[0,1,2,3],shadow:[0,1,2,3],lit:[0,1,2,3],all:[0,1,2,3]})){
    await api('styleComparison',0,{display:{paths:[{...path,lightFilter:filter,width:2.2}],legendVisible:false}});
    const events=await hits({comparison:0});
    console.log(filter,events.map(e=>e.label));
    const expected=indices.map(i=>all[i]);
    assert.deepEqual(events.map(e=>e.label),expected.map(e=>e.label));
    for(const [i,event] of events.entries())assert.ok(Math.abs(event.time-expected[i].time)<2);
    if(filter==='sunlight'||filter==='eclipse'){
      const marks=await capture(filter,true);
      if(filter==='sunlight')assert.ok(marks.day>150&&marks.dark<10);
      else assert.ok(marks.dark>20&&marks.day<10);
    }
  }
  await api('closeComparison',0);
  assert.deepEqual(errors,[]);
}catch(e){console.log(errors.slice(0,3));if(page)await shot('error').catch(()=>{});throw e;}
finally{await browser?.close();await app.close();}
