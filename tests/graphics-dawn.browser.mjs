import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-dawn';
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
const errors=[];
let browser,page;
const l=s=>page.locator(s),click=id=>l('#'+id).click();
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const shot=s=>page.screenshot({path:dir+'/Dawn-'+s+'.png'});
const api=(name,...args)=>page.evaluate(([name,args])=>orbitalGraphics[name](...args),[name,args]);
const fill=async(form,spec)=>{for(const [k,v] of Object.entries(spec))await l(form+' [name="'+k+'"]').fill(String(v));};
const epoch=Date.UTC(2027,2,8,10);
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1030,height:670});page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const mode=process.env.ORBITAL_EXPORT_GROUP;
  if(mode==='Deck'||mode==='Dawn'){
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
    await chooser.setFiles(dir+'/'+mode+'.json');
    const sky=mode==='Deck';
    await l((sky?'.sd-scene':'#studio')+' .of-plot-line').first().waitFor();
    const [viewer]=await api('comparisons');
    if(sky)assert.equal(viewer.camera.view,'sky');
    const r=await api('readouts',{comparison:sky?0:undefined,waitForRender:true,samples:true});
    const rows=r.blocks.find(x=>x.series)?.series;
    assert.equal(rows.length,2);
    if(sky){
      const saved=JSON.parse(await readFile(dir+'/Deck-rates.json','utf8')).at(-1);
      assert.equal(r.time,saved.time);
      assert.deepEqual(rows,saved.blocks[0].series);
    }else{
      assert.equal(r.time,epoch+900000);
      assert.match(rows[0].name,/Dawn B/);
      assert.ok(rows[0].value>730&&rows[1].value<700);
      assert.ok(rows.every(s=>s.samples===1));
    }
    console.log('Reopened',mode,r.time,rows.map(row=>[row.name,row.value,row.samples]));
    await shot('reload-'+mode);assert.deepEqual(errors,[]);
  }else{
  await fill('#st-create',{name:'Dawn · altitude monitoring',epoch:'2027-03-08T10:00',start:'2027-03-08T10:00',end:'2027-03-08T13:00'});
  await l('#st-create [type=submit]').click();
  for(const [i,name] of ['Dawn A','Dawn B'].entries()){
    await click('st-insert');await click('st-vehicle');
    await l('#mission [name=sourceType]').selectOption('elliptical');
    await l('#mission [name=propagator]').selectOption('two-body');
    await fill('#mission',{vehicleName:name,perigeeKm:550+i*210,apogeeKm:670+i*210,inclination:97+i,raan:30+i*12,argument:0,anomaly:50+i*125});
    await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
  }
  const form=l('#st-window'),field=k=>form.locator('[name="'+k+'"]').last();
  await click('st-views');await click('st-add-map');await fill('#st-window',{name:'Altitude review'});
  await button(form,'Add window').click();await l('#world-map').waitFor();
  await click('st-views');
  const reveal=async text=>{
    const n=form.locator('summary').filter({hasText:text}).last();
    if(!await n.evaluate(n=>n.parentNode.open))await n.click();
  };
  await reveal('On-screen text');
  if(!await field('blockText').count())await button(form,'＋ Add text').click();
  await field('blockText').fill('{name}   /   {clock} UTC');
  await field('blockAnchor').selectOption('top-left');
  await field('blockInk').fill('#72eddb');await field('blockBackground').fill('88');
  await reveal('Layout & content');await field('panel-kind').selectOption('trend');
  await field('panel-source').selectOption('altitude');await field('panel-sampling').selectOption('playback');
  await field('panel-seconds').fill('2400');await field('panel-width').fill('280');await field('panel-plotHeight').fill('100');
  await button(form,'＋ Add plot line').click();
  const target=field('series-subject');
  const [a,b]=await target.evaluate(n=>['Dawn A','Dawn B'].map(name=>[...n.options].find(o=>o.text.includes(name))?.value));
  assert.ok(a&&b&&a!==b);await target.selectOption(a);
  await field('series-ink').fill('#ffad51');await field('series-pattern').selectOption('dashed');
  await field('series-name').fill('Dawn A · reference');
  const previous=await form.elementHandle();await button(form,'Apply view').click();
  await page.waitForFunction(old=>!old.isConnected,previous);
  const pick=id=>l('#st-list [data-key="'+id+'"]').first().click();
  const records=[];
  async function inspect(offset,selected,history,pinned){
    const t=epoch+offset*1000;
    await l('#st-time').evaluate((n,t)=>{n.value=t;n.dispatchEvent(new Event('input',{bubbles:true}));},t);
    const r=await api('readouts',{waitForRender:true,samples:true});
    assert.equal(r.time,t);
    const rows=r.blocks.find(x=>x.series)?.series;
    assert.equal(rows?.length,2);records.push(r);
    for(const [i,row] of rows.entries()){
      const id=i?a:selected;
      assert.equal(row.recordId,id.slice(4));
      assert.ok(row.value>(id===a?520:730)&&row.value<(id===a?700:910),row.value);
      assert.deepEqual(row.data.map(([t])=>(t-epoch)/1000),i?pinned:history);
      assert.deepEqual(row.data.at(-1),[t,row.value]);
    }
    if(selected===a)assert.ok(Math.abs(rows[0].value-rows[1].value)<1e-6);
  }
  await pick(b);
  let history=[0];await inspect(0,b,history,history);
  for(const t of [600,1200,1800,2400]){
    history.push(t);await inspect(t,b,history,history);
  }
  await shot('forward');
  history=[2400];
  for(const t of [2100,1800,1500]){
    history.push(t);await inspect(t,b,history,history);
  }
  await pick(a);await inspect(1500,a,[1500],history);
  history.push(1200);await inspect(1200,a,[1500,1200],history);
  await pick(b);await inspect(1200,b,[1200],history);
  history.push(900);await inspect(900,b,[1200,900],history);
  await shot('reverse');
  await writeFile(dir+'/Dawn-history.json',JSON.stringify(records,null,2));
  await click('st-files');await l('#st-inspect input[type=checkbox]').check();
  const [saved]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  await saved.saveAs(dir+'/Dawn.json');
  console.log('Dawn histories',records.length,'frames checked',a,b);
  assert.deepEqual(errors,[]);
  }
}catch(e){
  console.log(errors.slice(0,3),await page?.locator('#st-status,.sd-notice').allTextContents());
  await shot('error').catch(()=>{});throw e;
}finally{await browser?.close();await app.close();}
