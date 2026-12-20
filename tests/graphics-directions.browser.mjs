import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {guardGraphics} from './guard-graphics.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-directions';
await mkdir(dir,{recursive:true});
const input=JSON.parse(await readFile(new URL('../output/Graphics-manager/Arc-equipment.json',import.meta.url)));
const {project}=input;
const main=project.workspace.views.find(v=>v.id==='main');
main.display.geometry=[];
main.display.blocks=[];
main.camera.zoom=-.45;
project.name='Arc directions';
const sources=['velocity','momentum','acceleration','moon','sun'];
const colors=['#68c9ff','#ffb755','#fd559f','#c9adff','#fff88a'];
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(12500);
  await page.setViewportSize({width:1120,height:744});
  await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const click=id=>page.locator('#'+id).click();
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
  await picker.setFiles({name:'Arc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
  await globeReady(page);
  const form=page.locator('#st-window'),field=k=>form.locator('[name=geo-'+k+']').last();
  await click('st-views');
  await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
  const add=async kind=>{
    await form.getByText('＋ Add geometry').click();
    await field('kind').selectOption(kind);
    await field('origin').selectOption('sat:3000000403');
  };
  for(const [i,key] of sources.entries()){
    await add('vector');
    await field('source').selectOption('@'+key);
    await field('km').fill('2500');
    await field('color').fill(colors[i]);
  }
  await add('zone');await field('zoneId').selectOption('31');
  await field('km').fill('1200');
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  await page.waitForFunction(()=>orbitalGraphics.status().display.geometry?.length===6);
  await page.keyboard.press('Escape');
  const inspect=(i,time)=>page.evaluate(([i,time])=>orbitalGraphics.inspectGeometry(i,{time}),[i,time]);
  const unit=v=>v.map(k=>k/Math.hypot(...v));
  const cross=([a,b,c],[d,e,f])=>[b*f-c*e,c*d-a*f,a*e-b*d];
  const diff=(a,b)=>a.map((x,i)=>x-b[i]);
  let worstKm=0,worstChord=0;
  const readings=[];
  for(const dt of [0,90000,179999,180000,30000,0]){
    const time=project.start+dt;
    const vectors=[];
    let radial;
    for(const [i,key] of sources.entries()){
      const row=await inspect(i,time);
      assert.equal(row.frame,'ECEF');assert.equal(row.primitives.length,1,key);
      const [from,to]=row.primitives[0].points;
      radial=unit(from);
      const delta=diff(to,from);
      worstKm=Math.max(worstKm,Math.abs(Math.hypot(...delta)-2500));
      vectors.push(unit(delta));
    }
    const [v,h,a]=vectors;
    // Two-body circular orbit. Inertial velocity expressed on Earth-fixed axes.
    worstChord=Math.max(worstChord,Math.hypot(...diff(h,unit(cross(radial,v)))),
      Math.hypot(...diff(a,radial.map(k=>-k))));
    const zone=await inspect(sources.length,time);
    const label=zone.primitives.find(p=>p.arrow)?.text;
    // The vehicle endpoint is inclusive, scheduled constraints are [start, end).
    if(time===project.end)assert.equal(zone.primitives.length,0);
    else assert.match(label??'',/Keep out/,'at '+dt+' ms');
    readings.push({time,vectors,label});
  }
  console.log({worstKm,worstChord,labels:readings.map(r=>r.label)});
  assert.ok(worstKm<1e-8&&worstChord<1e-7);
  assert.deepEqual(readings.at(-1),readings[0]);
  await writeFile(dir+'/Arc-checks.json',JSON.stringify(readings,null,2));
  await page.screenshot({path:dir+'/Arc-directions.png'});
  await click('st-files');await page.locator('#st-inspect input[type=checkbox]').check();
  const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  await file.saveAs(dir+'/Arc-directions.json');
  const result=JSON.parse(await readFile(dir+'/Arc-directions.json'));
  const g=result.project.workspace.views.find(v=>v.id==='main').display.geometry;
  assert.deepEqual(g.slice(0,-1).map(r=>r.source),sources.map(k=>'@'+k));
  assert.equal(String(g.at(-1).zoneId),'31');
  assert.deepEqual(errors,[]);
}catch(error){
  if(page)await page.screenshot({path:dir+'/Arc-debug.png'});
  throw error;
}finally{await browser?.close();await app.close();}
