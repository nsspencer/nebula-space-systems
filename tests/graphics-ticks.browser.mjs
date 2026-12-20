import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';

const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-ticks';
const reopen=process.env.ORBITAL_EXPORT_GROUP==='reopen';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],epoch=Date.UTC(2026,11,15),origin=epoch+60125;
const shot=name=>page.screenshot({path:dir+'/Clock-'+name+'.png'});
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1160,height:740});
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  const l=s=>page.locator(s),form=l('#st-window'),click=id=>l('#'+id).click();
  const field=key=>form.locator('[name=path-'+key+']').last();
  const fill=async(host,values)=>{
    for(const [k,v] of Object.entries(values))await l(host+' [name="'+k+'"]').fill(String(v));
  };
  async function marks(frame){
    await page.waitForFunction(async f=>{
      const snapshot=await orbitalGraphics.pathEvents();
      return !snapshot.partial&&snapshot.groups.some(g=>g.closest.frame===f&&g.closest.label==='Time mark');
    },frame);
    const snapshot=await page.evaluate(()=>orbitalGraphics.pathEvents());
    const items=snapshot.groups.filter(g=>g.closest.label==='Time mark');
    const count=items.reduce((s,g)=>s+g.count,0);
    assert.ok(count>3);
    for(const {closest:m,caption} of items){
      assert.equal(m.time,origin+900000*m.tickIndex);
      assert.equal(m.major,m.tickIndex%4===0);
      if(frame==='map')assert.equal(caption,m.major?'T+'+m.tickIndex/4+':00:00':'');
    }
    console.log(frame,'visible marks',count,'screen groups',items.length);
    return items;
  }
  await page.goto(server.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  let globe=[];
  if(!reopen){
    await fill('#st-create',{name:'Clock relay',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-18T00:00'});
    await l('#st-create [type=submit]').click();
    await click('st-insert');await click('st-vehicle');
    await l('#mission [name=sourceType]').selectOption('elliptical');
    await l('#mission [name=propagator]').selectOption('two-body');
    await fill('#mission',{vehicleName:'Clock A',perigeeKm:600,apogeeKm:39600,inclination:63.4,raan:42,argument:270,anomaly:175});
    await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
    await click('st-views');
    const section=form.locator('summary').filter({hasText:'Propagated paths'});
    await section.click();await form.getByText('＋ Add path').click();
    const id=await field('target').locator('option').filter({hasText:'Clock A'}).first().getAttribute('value');
    await field('target').selectOption(id);await field('frame').selectOption('ECI');
    await field('past').fill('0');await field('future').fill('1');
    await field('stepSeconds').fill('600');await field('dash').selectOption('solid');
    for(const k of ['apsides','projections','ticks','tickMajorDrops'])await field(k).check();
    await field('tickSeconds').fill('900');await field('tickEvery').fill('4');
    await field('tickColor').fill('#ff57db');await field('tickRadius').fill('4');
    await form.getByRole('button',{name:'Use scenario epoch'}).click();
    assert.equal(await field('tickEpoch').evaluate(n=>n.valueAsNumber),epoch);
    await field('tickClock').fill('00:01:00.125');
    await field('tickPrecision').selectOption('3');
    await field('tickLabels').scrollIntoViewIfNeeded();
    await shot('settings');
    await form.locator('[type=submit]').click();await click('st-fit-selected');
    await page.waitForTimeout(920);globe=await marks('eci');await shot('globe');
    await click('st-add-map');await section.click();
    await field('tickLabels').selectOption('clock');
    await field('tickPrecision').selectOption('0');
    await form.locator('[type=submit]').click();
  }else{
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
    await chooser.setFiles(dir+'/Clock-relay.json');
  }
  await l('#world-map').waitFor();
  const items=await marks('map');
  const coords=[...globe,...items].flatMap(g=>[g.first,g.closest,g.last]);
  const period=2*Math.PI*Math.sqrt((6378.137+20100)**3/398600.4418);
  const count=Math.floor((period-60.125)/900)+1;
  assert.equal(items.reduce((n,g)=>n+g.count,0),count);
  const unique=new Set(coords.map(m=>m.time));
  if(!reopen)assert.equal(unique.size,count);
  console.log('Distinct first, closest or last times available for radius check',unique.size);
  assert.equal(Math.min(...unique),origin);
  assert.equal(Math.max(...unique),origin+900000*(count-1));
  // Solve the eccentric anomaly directly from the entered elements. Compare
  // geocentric radius reconstructed from each reported geodetic position.
  const a=6378.137+20100,e=19500/a,n=Math.sqrt(398600.4418/a**3),b2=(1-1/298.257223563)**2;
  let worst=0;
  for(const m of coords){
    const M=175*Math.PI/180+n*(m.time-epoch)/1000;
    let E=M;
    for(let i=0;i<20;i++)E-=(E-e*Math.sin(E)-M)/(1-e*Math.cos(E));
    const lat=m.latitude*Math.PI/180,s=Math.sin(lat),c=Math.cos(lat),N=6378.137/Math.sqrt(c*c+b2*s*s);
    const r=Math.hypot((N+m.altitudeKm)*c,(N*b2+m.altitudeKm)*s);
    worst=Math.max(worst,Math.abs(r-a*(1-e*Math.cos(E))));
  }
  console.log('Worst radius difference (km)',worst);
  assert.ok(worst<.005);
  if(!reopen){
    await shot('map');
    await click('st-files');await l('#st-inspect input[type=checkbox]').check();
    const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
    await file.saveAs(dir+'/Clock-relay.json');
    const data=JSON.parse(await readFile(dir+'/Clock-relay.json','utf8')).project;
    assert.ok(data.workspace.views.some(v=>v.display.paths?.some(s=>s.ticks&&s.tickLabels==='clock'&&s.tickPrecision==='0'&&Date.parse(s.tickEpoch)===origin)));
    assert.ok(data.workspace.views.some(v=>v.display.paths?.some(s=>s.ticks&&s.tickMajorDrops&&s.tickLabels==='utc'&&s.tickPrecision==='3')));
  }else{
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Hourly marks',orbitalGraphics.status(),['paths']));
    await writeFile(dir+'/Clock.display.json',JSON.stringify(preset,null,2));
    const [file,pixels]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
      const blob=await orbitalGraphics.capture({format:'png',width:1160,height:740,annotations:true,fit:'contain'});
      const image=await createImageBitmap(blob),c=new OffscreenCanvas(1160,740).getContext('2d');
      c.drawImage(image,0,0);image.close();
      let pink=0;
      for(let y=0;y<740;y+=20){
        const bytes=c.getImageData(0,y,1160,20).data;
        for(let i=0;i<bytes.length;i+=4)if(bytes[i]>205&&bytes[i+1]<145&&bytes[i+2]>175)pink++;
      }
      const url=URL.createObjectURL(blob);
      Object.assign(document.createElement('a'),{download:'clock.png',href:url}).click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      return pink;
    })]);
    await file.saveAs(dir+'/Clock-export.png');console.log('Export mark pixels',pixels);assert.ok(pixels>300);
    const bounds=await l('#world-map').boundingBox();
    const hit=items.map(g=>g.closest).find(m=>m.major&&m.x+bounds.x>290&&m.x+bounds.x<870&&m.y+bounds.y>90&&m.y+bounds.y<530);
    assert.ok(hit);
    await page.keyboard.down('Shift');await page.mouse.click(hit.x+bounds.x,hit.y+bounds.y);await page.keyboard.up('Shift');
    const pop=page.getByRole('dialog',{name:'Path event details'});
    const nearby=pop.getByLabel('Nearby path events');
    const label=new Date(hit.time).toISOString().slice(11);
    const option=nearby.locator('option').filter({hasText:label});
    await nearby.selectOption({label:await option.innerText()});
    await pop.getByText('Grid index',{exact:true}).waitFor();
    assert.match(await pop.locator('time').innerText(),new RegExp(label.slice(0,-1)));
    await shot('inspect');
    await pop.getByRole('button',{name:'Pause at event',exact:true}).click();
    await page.waitForFunction(t=>orbitalGraphics.status().time===t,hit.time);
    console.log('Seek verified',new Date(hit.time).toISOString());
  }
  assert.deepEqual(errors,[]);
}catch(e){console.error(errors.slice(0,3));if(page)await shot(reopen?'reopen-error':'error');throw e;}
finally{await browser?.close();await server.close();}
