import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {defineChain} from '../public/studio-chains.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/equipment';
const group=process.env.ORBITAL_EXPORT_GROUP??'sensor';
const origin={sensor:'camera',dish:'dish',relay:'relay',min:'relay',handover:'downlink'}[group];
assert.ok(origin);
const p=importScenario(await readFile(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url),'utf8'));
const map=p.workspace.views.find(v=>v.id==='surface');
p.workspace.activeView=map.id;
map.display={...map.display,geometry:[],paths:[],blocks:[],legendVisible:false};
map.bindings={};map.layers.track=false;
if(group==='min'){
  const relay=p.lab.nodes.find(n=>n.id==='relay');
  relay.params.seconds=relay.chain.seconds=240;
}
const shape={kind:'device',origin};
await mkdir(dir,{recursive:true});
if(group==='handover'){
  p.name='Carrier selection';
  const gate='reservation';
  p.lab.nodes.push({id:gate,name:'Reserved carrier',type:'interval',op:'window',refs:{},
    params:{startSeconds:45.375,endSeconds:128.625}});
  const route=(txPowerW,gate)=>({nodes:['sat:3000000403','point:east'],
    legs:[{gate,profile:{clock:'simultaneous',txPowerW,txGainDbi:24,rxGainDbi:39,minElevation:0,zenithDb:0}}]});
  p.lab=defineChain(p,{name:'Carrier selection',mode:'adaptive',
    paths:[route(1e-9),route(20,gate),route(5)]},origin).lab;
  shape.when=gate;
  shape.routeColors=['#406aff','#21fed1','#ffab41'];shape.routeLabels=true;
}
const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
const click=id=>page.locator('#'+id).click();
const api=(method,...args)=>page.evaluate(([key,...args])=>orbitalGraphics[key](...args),[method,...args]);
const target=dir+'/equipment-'+group;
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.setViewportSize({width:1020,height:710});
  if(group==='handover')await page.addInitScript(()=>{
    window.routeInk={};
    const proto=CanvasRenderingContext2D.prototype,stroke=proto.stroke;
    proto.stroke=function(...args){
      if(this.lineWidth>3&&['#21fed1','#ffab41'].includes(this.strokeStyle)){
        const view=this.canvas.closest('.sd-scene')?'comparison':this.canvas.classList.contains('of-paths')?'map':'';
        if(view)window.routeInk[view]=this.strokeStyle;
      }
      return stroke.apply(this,args);
    };
  });
  await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
  await chooser.setFiles({name:'equipment.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(p,{includePrivate:true}))});
  await page.locator('#world-map').waitFor();
  const initial=await api('inspectGeometry',shape,{time:p.start});
  if(group!=='dish'){
    assert.equal(initial.equipment.service.state,'unchecked');
    await assert.rejects(api('inspectGeometry',shape,{service:'false'}),/true or false/);
    assert.equal(await page.evaluate(async s=>{
      const c=new AbortController();
      const job=orbitalGraphics.inspectGeometry(s,{service:true,signal:c.signal});
      await new Promise(resolve=>setTimeout(resolve,1));c.abort();
      try{await job;return 'finished';}catch(e){return e.name;}
    },shape),'AbortError');
    assert.equal((await api('inspectGeometry',shape)).equipment.service.state,'unchecked');
  }
  await click('st-views');
  const form=page.locator('#st-window'),field=k=>form.locator('[name=geo-'+k+']').last();
  await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
  await form.getByText('＋ Add geometry').click();
  await field('kind').selectOption('device');
  await field('origin').selectOption(origin);
  if(shape.when)await field('when').selectOption(shape.when);
  if(shape.routeColors){
    await field('routeLabels').check();await field('routeTint').check();
    for(const [i,c] of shape.routeColors.entries())await form.locator('[name=geo-routeColor]').nth(i).fill(c);
    await field('width').fill('5');
  }
  await form.getByRole('button',{name:'Inspect effects…'}).last().click();
  const dlg=page.getByRole('dialog',{name:'Guide inspector'}),card=dlg.locator('.of-equipment-info');
  const command=name=>dlg.getByRole('button',{name,exact:true}).click();
  const save=async ext=>{
    const [f]=await Promise.all([page.waitForEvent('download'),command('Export '+ext.toUpperCase())]);
    await f.saveAs(target+'.'+ext);return readFile(target+'.'+ext,'utf8');
  };
  await command('Start');
  if(group==='dish'){
    const limit=card.locator('input');
    await limit.fill('181');await command('Update cuts');
    assert.match(await card.locator('output').innerText(),/180°/);
    await limit.fill('20');await command('Update cuts');
    await card.locator('canvas').press('End');
    assert.match(await card.locator('output').innerText(),/^20°/);
    await card.locator('canvas').press('Home');
    assert.match(await card.locator('output').innerText(),/^-20°/);
    const csv=(await save('csv')).trim().split(/\r?\n/);
    assert.equal(csv[0],'utc,frequency_MHz,angle_deg,xz_dBi,yz_dBi');assert.equal(csv.length,362);
    assert.equal(Date.parse(csv[181].split(',')[0]),p.start);
    assert.equal(Number(csv[181].split(',')[2]),0);
  }else{
    await command('Check service');
    await card.getByText(/service window/).waitFor();
  }
  const report=JSON.parse(await save('json')),info=report.equipment;
  assert.equal(report.time,p.start);
  const cached=await api('inspectGeometry',report.base,{time:p.start,extentDeg:20});
  assert.deepEqual(JSON.parse(JSON.stringify(cached.equipment)),info);
  if(group==='dish'){
    const expected=10*Math.log10(.65*(Math.PI*.65*2200/299.792458)**2);
    assert.ok(Math.abs(expected-info.boresightDbi)<1e-9);
    assert.equal(info.cuts.extentDeg,20);assert.equal(info.cuts.samples.length,361);
    assert.equal(info.projection,'contours');
    for(const [i,[deg,x,y]] of info.cuts.samples.entries()){
      assert.equal(x,y);assert.equal(x,info.cuts.samples[360-i][1]);
      if(!deg)assert.equal(x,info.boresightDbi);
    }
    await assert.rejects(api('inspectGeometry',shape,{extentDeg:181}),/180/);
    await card.locator('canvas').press('Shift+ArrowRight');
    console.log('Boresight dBi',info.boresightDbi);
  }else if(group==='sensor'){
    const [x,y,z]=info.interceptKm;
    const error=Math.abs(Math.hypot(x,y,z/(1-1/298.257223563))-6378.137);
    console.log('Axis intercept error km',error,'service',info.service.state);
    assert.ok(error<1e-5);assert.ok(report.primitives.length);
    assert.equal(info.kind,'sensor');
    assert.ok(['active','inactive'].includes(info.service.state));
  }else if(group==='handover'){
    const expected=[0,45375,128625,180000].map(t=>p.start+t);
    const history=dlg.locator('.of-guide-history');
    const jump=async(name,t)=>{
      await command(name);
      await history.locator('canvas[aria-valuenow="'+t+'"]').waitFor();
    };
    const getHistory=async(source,t)=>api('inspectGeometry',shape,{time:t,history:source});
    const s=await getHistory('service',p.start);
    console.log('Service',s.history,'hops',s.equipment.routes.map(r=>r.hops[0]));
    assert.deepEqual(s.history.segments.map(r=>r.path),[2,1,2]);
    assert.deepEqual(report.base.routeColors,shape.routeColors);
    assert.equal(report.base.routeLabels,true);
    assert.equal(s.history.handovers,2);
    assert.equal(s.equipment.routes[0].hops[0].quality,false);
    assert.ok(s.equipment.routes[0].hops[0].marginDb<0);
    assert.equal(s.equipment.routes[1].hops[0].gateOpen,false);
    assert.equal(s.enabled,false);assert.equal(s.equipment.service.state,'active');
    for(const i of [2,1,0]){
      for(const t of [expected[i],expected[i+1]-1]){
        const row=await api('inspectGeometry',shape,{time:t,history:'service',historyToken:s.historyToken});
        assert.equal(row.historyToken,s.historyToken);assert.equal(row.history,undefined);
        assert.equal(row.equipment.service.window.path,i===1?1:2);
        assert.equal(row.style.color,shape.routeColors[i===1?1:2]);
        assert.equal(row.primitives.length,i===1?1:0);
        if(i===1){
          assert.equal(row.primitives[0].color,shape.routeColors[1]);
          assert.match(row.primitives[0].text,/Route 2/);
        }
      }
    }
    await jump('Next boundary',expected[1]);
    assert.match(await history.locator('output').innerText(),/Route 2 · handover/);
    await jump('Next boundary',expected[2]);
    await jump('Previous boundary',expected[1]);
    await page.screenshot({path:target+'-route.png'});
    await page.setViewportSize({width:390,height:800});
    await history.locator('canvas').click({position:{x:12,y:10}});
    await history.getByText(/Route 3 · 00:00:00/).waitFor();
    assert.ok(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().width<=innerWidth));
    await jump('Next boundary',expected[1]);
    await page.screenshot({path:target+'-narrow.png'});
    await page.setViewportSize({width:1020,height:710});
    const [download]=await Promise.all([page.waitForEvent('download'),command('Export windows')]);
    await download.saveAs(target+'.csv');
    const csv=(await readFile(target+'.csv','utf8')).trim().split(/\r?\n/).slice(1).map(line=>line.split(','));
    assert.deepEqual(csv.map(r=>Date.parse(r[0])),expected.slice(0,3));
    assert.deepEqual(csv.map(r=>Date.parse(r[1])),expected.slice(1));
    assert.deepEqual(csv.map(r=>r.slice(3)),[['active','3','false'],['active','2','true'],['active','3','true']]);
    await command('Condition timeline');
    await history.getByText(/Show when · 83.25 s active/).waitFor();
    const g=await getHistory('gate',expected[1]);
    assert.deepEqual(g.history.segments.map(r=>r.state),['inactive','active','inactive']);
    assert.notEqual(g.historyToken,s.historyToken);
    await history.locator('canvas').press('ArrowRight');
    await history.locator('canvas[aria-valuenow="'+expected[2]+'"]').waitFor();
    assert.match(await dlg.getByRole('status').first().innerText(),/Show when is false/);
    await page.screenshot({path:target+'-gate.png'});
    await command('Hide');await history.waitFor({state:'hidden'});
    await command('Start');
    await command('Service timeline');await history.waitFor();
    assert.equal(await history.locator('canvas').getAttribute('aria-valuenow'),String(p.start));
  }else{
    const route=info.routes[0];
    assert.deepEqual(route.hops.map(h=>h.geometry),[true,true]);
    assert.equal(route.active,group==='relay');
    assert.equal(info.service.state,group==='relay'?'active':'inactive');
    assert.equal(report.primitives.length,group==='relay'?2:0);
    if(route.active)assert.ok(route.delayMs>0);
    assert.equal((await api('inspectGeometry',shape,{time:p.end})).equipment.service.state,'unknown');
    console.log(group,info.service,route.delayMs);
  }
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({path:target+'.png'});
  await command('Close');
  assert.deepEqual((await api('status')).display.geometry,[]);
  if(group==='handover'){
    await field('when').selectOption('');
    await form.getByRole('button',{name:'Apply view',exact:true}).click();
    await page.waitForFunction(()=>window.routeInk.map==='#ffab41');
    const applied=(await api('status')).display.geometry[0];
    assert.deepEqual(applied.routeColors,shape.routeColors);
    map.display.geometry=[applied];
    const portable=exportScenario(p,{includePrivate:true});
    assert.deepEqual(importScenario(portable).workspace.views.find(v=>v.id===map.id).display.geometry[0].routeColors,shape.routeColors);
    await writeFile(dir+'/Carrier-selection.json',portable);
    const cp=await api('openComparison',{source:'saved',viewId:'main',mode:'fixed',time:p.start+60000,fps:3,bindings:null,
      layers:{track:false},display:{geometry:[applied],blocks:[],paths:[],legendVisible:false}});
    assert.equal(cp.camera.view,'globe');
    await page.waitForFunction(()=>window.routeInk.comparison==='#21fed1');
    const other=await api('inspectGeometry',0,{comparison:0});
    assert.equal(other.primitives[0].color,shape.routeColors[1]);
    const header=page.locator('.sd-scene-head');
    const layout=await header.evaluate(head=>{
      const icons=[...head.querySelectorAll('button svg')].filter(svg=>svg.clientWidth>0);
      const buttons=[...head.querySelectorAll('button')].filter(b=>b.clientWidth);
      return {width:head.clientWidth,icons:icons.length,buttons:buttons.length,
        clipped:buttons.filter(b=>b.scrollWidth>b.clientWidth||b.scrollHeight>b.clientHeight).map(b=>b.title)};
    });
    console.log('Docked controls',layout);
    assert.equal(layout.icons,3);assert.equal(layout.buttons,5);assert.deepEqual(layout.clipped,[]);
    await header.getByRole('button',{name:'Resume',exact:true}).click();
    await header.getByRole('button',{name:'Pause',exact:true}).waitFor();
    await page.waitForFunction(()=>window.routeInk.comparison==='#ffab41');
    await header.getByRole('button',{name:'Pause',exact:true}).click();
    await header.getByRole('button',{name:'Resume',exact:true}).waitFor();
    await api('closeComparison',0);
    await api('openComparison',{source:'saved',viewId:'main',mode:'fixed',time:p.start+60000,fps:3,bindings:null,
      layers:{track:false},display:{geometry:[applied],blocks:[],paths:[],legendVisible:false}});
    await page.waitForFunction(()=>window.routeInk.comparison==='#21fed1');
    const highlighted=await api('inspectGeometry',{...applied,effects:[{id:'reservation',effect:'highlight',to:'#aa22ff'}]},
      {time:p.start+60000});
    assert.equal(highlighted.style.color,'#aa22ff');
    assert.equal(highlighted.primitives[0].color,'#aa22ff');
    await page.screenshot({path:target+'-views.png'});
    console.log('Applied route colors',await page.evaluate(()=>window.routeInk));
  }
  if(group==='dish'){
    const time=p.start+60000;
    const cp=await api('openComparison',{source:'saved',viewId:'main',mode:'fixed',time,fps:3,bindings:null,
      layers:{track:false,satellites:false,locations:false},display:{geometry:[shape],blocks:[],paths:[],legendVisible:false}});
    assert.equal(cp.camera.view,'globe');
    const other=await api('inspectGeometry',0,{comparison:0,extentDeg:30});
    assert.equal(other.equipment.projection,'pattern');
    assert.equal(other.time,time);
    assert.equal(other.equipment.cuts.extentDeg,30);
    assert.equal(other.equipment.boresightDbi,info.boresightDbi);
    assert.notDeepEqual(other.equipment.originKm,info.originKm);
    assert.deepEqual(other.equipment.originKm,(await api('inspectGeometry',shape,{time})).equipment.originKm);
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors.slice(0,3),await page?.locator('.of-inspect-guide').allInnerTexts());
  await page?.screenshot({path:target+'-error.png'});throw e;
}finally{await browser?.close();await app.close();}
