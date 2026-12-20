import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
import {geoAnchor,normalizeGeometry} from '../public/geography.mjs';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/guide-audit';
const group=process.env.ORBITAL_EXPORT_GROUP??'studio',route=group==='route',comparison=group==='compare'||route;
const studio=group==='studio'||comparison,sky=group==='sky',ride=group==='ride';
await mkdir(dir,{recursive:true});
const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
let browser,page;
const errors=[],startTime=Date.UTC(2026,11,15);
const click=id=>page.locator('#'+id).click();
const api=(method,...args)=>page.evaluate(([key,...args])=>orbitalGraphics[key](...args),[method,...args]);
async function routeProject(source){
  const p=importScenario(await readFile(source,'utf8'));
  const geometry=normalizeGeometry({kind:'route',vertices:[[179.99,0,.02,p.start],[-179.99,0,.02,p.end]],
    attitude:[[p.start,70,0,0],[p.end,110,0,0]],gaps:[[p.start+60000,p.start+75000]]});
  p.targets.push({id:'ship',label:'Pacific survey ship',geometry,...geoAnchor(geometry)});
  const from='point:ship';
  p.lab.nodes.push(
    {id:'track-arc',name:'Ship to Arc',op:'vector',type:'vector',params:{},refs:{from,to:'sat:3000000403'}},
    {id:'to-port',name:'Ship to port',op:'vector',type:'vector',params:{},refs:{from,to:'point:east'}},
    {id:'deck-track',name:'Tracking frame',op:'namedFrame',type:'vector',params:{rollDeg:0},
      refs:{primary:'track-arc',reference:'to-port'}});
  const file=dir+'/Pacific-survey.json';await writeFile(file,exportScenario(p,{includePrivate:true}));return file;
}
async function checkRoute(){
  const origin='point:ship',base={kind:'vector',origin,km:50,frame:'FRD',source:'@x'};
  const effects=[{id:'elevation',effect:'turn',axis:[0,0,1],low:-90,high:90,min:-45,max:45}];
  const delta=a=>{
    const [from,to]=a.primitives[0].points;return to.map((x,i)=>(x-from[i])/50);
  };
  const inspect=(s,dt)=>api('inspectGeometry',s,{time:startTime+dt,comparison:0});
  const rad=Math.PI/180;
  let worst=0;
  for(const t of [0,59999,60000,74999,75000,90000,180000,0]){
    const a=await inspect({...base,effects},t);
    const b=await inspect({...base,frame:'named:deck-track',source:'@z',effects:[{...effects[0],axis:[0,1,0]}]},t);
    if(t>=60000&&t<75000){
      for(const result of [a,b]){
        assert.equal(result.enabled,false);assert.equal(result.primitives.length,0);assert.match(result.diagnostic,/endpoint/);
      }
      continue;
    }
    const yaw=(70+40*t/180000+a.steps[0].value/2)*rad,lon=(179.99+.02*t/180000)*rad;
    const expected=[-Math.sin(lon)*Math.sin(yaw),Math.cos(lon)*Math.sin(yaw),Math.cos(yaw)];
    worst=Math.max(worst,Math.hypot(...delta(a).map((x,i)=>x-expected[i])));
    const z=delta(await inspect({...base,source:'track-arc'},t));
    const u=delta(await inspect({...base,source:'to-port'},t));
    const dot=u.reduce((sum,x,i)=>sum+x*z[i],0),side=u.map((x,i)=>x-dot*z[i]);
    const angle=b.steps[0].value*rad/2;
    const target=z.map((v,i)=>v*Math.cos(angle)+side[i]*Math.sin(angle)/Math.hypot(...side));
    worst=Math.max(worst,Math.hypot(...delta(b).map((x,i)=>x-target[i])));
  }
  console.log({routeDirectionResidual:worst});assert.ok(worst<1e-8);
}
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.setViewportSize({width:1020,height:710});
  if(studio){
    await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
    const file=fileURLToPath(new URL('../output/Graphics-manager/verification/Survey-sweep.json',import.meta.url));
    await chooser.setFiles(route?await routeProject(file):file);
    await page.locator('#world-map').waitFor();
    if(comparison){
      const {display}=await api('status');
      await api('openComparison',{source:'sky',observer:'point:east',mode:'linked',fps:4,
        display:{geometry:display.geometry,blocks:[],paths:[],legendVisible:false}});
      if(route)await checkRoute();
      await page.locator('.sd-scene').getByRole('button',{name:'Comparison settings'}).click();
    }else await click('st-views');
  }else{
    const elements=[['83111','Horizon',Date.now(),14.7,.001,50,40,0,20,0,0,0,'payload','','LEO',['Test']]];
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements,objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.goto(app.url+'/?sat=83111&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
    await globeReady(page);
    if(sky){
      await click('view-sky');await click('apply-location');await page.locator('#sky-dismiss').waitFor();
      await click('open-appearance');
    }else{
      await click('globe-fly');await page.locator('#ride-graphics').waitFor();
      await click('orbit-custom-rate');await page.getByRole('button',{name:'Pause here',exact:true}).click();
      await click('ride-graphics');
    }
  }
  const form=page.locator(comparison?'.of-comparison-settings':studio?'#st-window':sky?'#sky-graphics':'#live-graphics');
  const field=k=>form.locator('[name=geo-'+k+']').last();
  const dlg=page.getByRole('dialog',{name:'Guide inspector'}),status=dlg.getByRole('status');
  const command=name=>dlg.getByRole('button',{name,exact:true}).first().click();
  const open=async()=>{
    await form.getByRole('button',{name:'Inspect effects…'}).last().click();
    await dlg.waitFor();
  };
  if(comparison){
    await form.locator('[name=mode]').selectOption('fixed');
    await form.locator('[name=utc]').fill('2026-12-15T00:01:30');
    await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
    await open();await status.filter({hasText:'00:01:30'}).waitFor();await command('Close');
    await form.locator('[name=utc]').fill('2026-12-15T00:04:00');
    await open();await status.filter({hasText:'inside the scenario'}).waitFor();await command('Close');
    if(route){
      await form.locator('[name=observer]').selectOption('point:ship');
      await form.locator('[name=utc]').fill('2026-12-15T00:01:00');
      await open();await dlg.getByText(/sky observer has no position/).waitFor();
      await page.screenshot({path:dir+'/inspector-gap.png'});
      await dlg.locator('input[type=datetime-local]').fill('2026-12-15T00:01:15');
      await status.filter({hasText:'Enabled before projection'}).waitFor();
      await command('Close');
    }
    await form.locator('[name=mode]').selectOption('offset');
    await form.locator('[name=offsetSeconds]').fill('45');
  }
  if(!comparison)await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
  if(!studio){
    await form.getByText('＋ Add geometry').click();
    await field('kind').selectOption('cone');
    await field('origin').selectOption(sky?'@observer':'@selected');
    await field('frame').selectOption(sky?'ENU':'model');
    await field('source').selectOption(sky?'@z':'@x');
    if(ride)await field('ride').selectOption('diagram');
  }
  await form.locator('summary').filter({hasText:'Data effects'}).last().click();
  if(studio){
    await form.getByText('Duplicate effect',{exact:true}).last().click();
    await field('effect-min').fill('0');
    await open();
    await status.filter({hasText:/strictly between/}).waitFor();
    assert.ok(await dlg.getByRole('button',{name:'Export JSON'}).isDisabled());
    await command('Close');
    await field('effect-min').fill('24');await field('effect-max').fill('62');
  }else{
    await form.getByText('＋ Add effect').last().click();
    await field('effect-id').selectOption('@live:latitude');
    await field('effect-effect').selectOption('turn');
    await field('effect-missing').selectOption('muted');
  }
  const saved=await api('status');
  await open();await dlg.locator('article').first().waitFor();
  const txt=await dlg.innerText();
  console.log(group,txt.slice(0,580));
  const date=dlg.locator('input[type=datetime-local]');
  if(studio){
    assert.match(txt,/replaced by #3/);
    assert.equal(await date.evaluate(n=>n.valueAsNumber),startTime+(comparison?45000:0));
    await command('End');await status.filter({hasText:'00:03:00'}).waitFor();
    await command('Use viewer time');
    await status.filter({hasText:comparison?'00:00:45':'00:00:00'}).waitFor();
    await date.fill('2026-12-15T00:04:00');
    await status.filter({hasText:'inside the scenario'}).waitFor();
    assert.equal(await dlg.locator('article').count(),0);
    await command('Start');
    await dlg.getByRole('slider').press('End');
    await status.filter({hasText:'00:03:00'}).waitFor();
  }
  if(ride)assert.ok(await date.isDisabled());
  if(sky){
    assert.match(txt,/No spacecraft selected/);
    assert.match(txt,/Unavailable · Muted gray/);
    await page.setViewportSize({width:390,height:690});
    assert.ok(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth&&d.getBoundingClientRect().width<=innerWidth));
  }
  await page.screenshot({path:dir+'/inspector-'+group+'.png'});
  const [download]=await Promise.all([page.waitForEvent('download'),command('Export JSON')]);
  const file=dir+'/inspect-'+group+'.json';await download.saveAs(file);
  const info=JSON.parse(await readFile(file,'utf8'));
  assert.ok(info.draft);assert.equal(info.index,null);
  const target=comparison?{comparison:0}:{};
  const replay=await api('inspectGeometry',info.base,{...target,time:info.time});
  assert.deepEqual(replay.style,info.style);
  assert.deepEqual(replay.steps,info.steps);
  assert.deepEqual(replay.primitives,info.primitives);
  assert.equal(info.frame,'ECEF');assert.ok(info.primitives.length>0);
  if(route){
    assert.equal(info.observer,'point:ship');
    assert.equal(replay.observer,'point:east');
  }
  if(studio){
    assert.equal(info.time,startTime+180000);
    assert.equal(info.sources.degrees,2);assert.deepEqual(info.contributors.degrees,[2]);
    assert.notEqual(info.steps[1].output.degrees,info.steps[2].output.degrees);
    assert.equal(info.steps[2].output.degrees,info.style.degrees);
    const original=await api('inspectGeometry',0,target);
    assert.equal(original.time,startTime);assert.equal(original.steps.length,2);
    await assert.rejects(api('inspectGeometry',{...info.base,origin:'point:missing'},target),/geometry origin/);
    await assert.rejects(api('inspectGeometry',{...info.base,effects:[{id:'missing',effect:'color'}]},target),/Workbench/);
    assert.equal((await api('status')).time,saved.time);
  }
  assert.deepEqual((await api('status')).display.geometry,saved.display.geometry);
  await command('Edit');await dlg.waitFor({state:'hidden'});
  await form.locator('[name=geo-effect-effect]:focus').waitFor();
  assert.ok(await form.locator('[name=geo-effect-effect]').first().evaluate(n=>n.ownerDocument.activeElement===n));
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors.slice(0,3),await page?.locator('.of-inspect-guide').allInnerTexts());
  await page?.screenshot({path:dir+'/inspector-'+group+'-error.png'});throw e;
}finally{await browser?.close();await app.close();}
