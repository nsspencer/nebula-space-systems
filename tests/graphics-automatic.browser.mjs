import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const sky=process.env.ORBITAL_EXPORT_GROUP==='sky',label=sky?'sky':'earth';
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-automatic';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
const epoch=Date.now(),ids=Array.from({length:10},(_,i)=>String(83001+i));
let version=4,fail=false,page,browser;
const errors=[],requests=[],l=s=>page.locator(s);
const api=(name,...args)=>page.evaluate(([name,...args])=>orbitalGraphics[name](...args),[name,...args]);
const match={query:'Lark',orbit:'LEO',type:'payload',purpose:'Imaging',owner:'USA'};
const active=new Map([[4,[1,2,3]],[5,[2,3,5,6]],[7,[]],[8,[3,6]],[10,[6,7,8]],[11,[6,7,8]],[12,[1,3,6]],[13,[4,5]]]);
function catalog(){
  const elements=ids.map((id,i)=>[id,i===9?'Other':'Lark '+(i+1),epoch,14.7,.001,53,30*i,0,34*i,0,0,0,
    'payload',i===0?'CAN':'USA','LEO',active.get(version).includes(i)||i===0||i===9?['Imaging']:['Test']]);
  return {version,elements,offline:true,objects:{},owners:{USA:'United States',CAN:'Canada'},sources:[]};
}
const emit=revision=>page.evaluate(v=>window.catalogFeed.dispatchEvent(new MessageEvent('catalog',{data:String(v)})),revision);
const settle=async v=>{
  const status=await page.evaluate(async v=>{
    const start=performance.now();
    while(true){
      const s=await orbitalGraphics.liveGroups();
      if(!s.pending&&(v===null?s.error:s.version===v&&!s.error))return s;
      if(performance.now()-start>7000)throw Error('Waiting for catalog '+v+' '+JSON.stringify(s));
      await new Promise(requestAnimationFrame);
    }
  },v);
  if(v!==null){
    const expected=active.get(v).map(i=>ids[i]);
    const display=(await api('status')).display;
    assert.deepEqual(display.fleets.find(g=>g.name==='Survey').members,expected);
    const pins=await api('livePins','ready');
    assert.equal(pins.total,expected.length);
    assert.deepEqual(pins.missing,[]);
    console.log(label,v,JSON.stringify(status.changes));
  }
  return status;
};
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.setViewportSize({width:1024,height:748});
  await page.addInitScript(()=>{
    // Only the event source and the fixture responses are controlled.
    window.EventSource=class extends EventSource{
      constructor(url,...args){super(url,...args);if(url==='/api/updates')window.catalogFeed=this;}
    };
  });
  await page.route('**/api/catalog',r=>{
    requests.push(version);
    return r.fulfill(fail?{status:503,body:'unavailable'}:{json:catalog()});
  });
  await page.goto(server.url+'/?sat=83001&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  if(sky){
    await l('#view-sky').click();await l('#apply-location').click();
    await l('#sky-dismiss').waitFor();await l('#open-appearance').click();
  }else await l('#map-options').click();
  const ui=l(sky?'#sky-graphics':'#live-graphics');
  const f=name=>ui.locator('[name="'+name+'"]').last();
  const click=name=>ui.getByRole('button',{name,exact:true}).click();
  const pin=ui.locator('summary').filter({hasText:'Pinned spacecraft'}).first();
  await pin.click();
  await f('pin-search').fill('Lark');
  for(const k of ['orbit','type','owner','purpose'])await f('pin-'+k).selectOption(match[k]);
  await f('pin-name').fill('Survey');await f('pin-auto').check();
  assert.equal(await ui.getByRole('button',{name:'Save group'}).isDisabled(),true);
  await click('Preview membership');await ui.getByText('Preview · 3 members · +3 / −0',{exact:true}).waitFor();
  assert.deepEqual((await api('liveGroups','preview',match)).members,ids.slice(1,4));
  await click('Pin path');
  await settle(4);
  assert.equal(await f('path-target').inputValue(),'fleet:Survey');
  await click('Style group');
  await f('fleet-color').fill('#70ffaf');await f('fleet-resize').check();await f('fleet-size').fill('11');
  await f('fleet-filter').selectOption('fleet:Survey');
  assert.equal((await api('inspectMarker','83002')).visible,true);
  await f('pin-owner').selectOption('CAN');
  await click('Preview membership');
  await ui.getByText('Preview · 1 members · +1 / −3',{exact:true}).waitFor();
  assert.equal((await api('status')).display.fleets[0].match.owner,'USA');
  await f('pin-groups').selectOption('');await f('pin-groups').selectOption('Survey');
  version=5;await emit(5);const refreshed=await settle(5);
  assert.deepEqual(refreshed.changes[0].added,['83006','83007']);
  assert.deepEqual(refreshed.changes[0].removed,['83002']);
  assert.equal(await f('pin-ids').inputValue(),'83003, 83004, 83006, 83007');
  await ui.getByText('1–4 of 4',{exact:true}).waitFor();
  assert.deepEqual(await f('pin-matches').evaluate(n=>Array.from(n.options,o=>o.value)),['83003','83004','83006','83007']);
  const info=ui.getByText('Survey · 4 members · +2 / −1',{exact:true});
  await info.click();
  const delta=ui.locator('[name=group-delta]').last();
  await delta.evaluate(n=>n.scrollIntoView({block:'end'}));
  if(sky)assert.ok(await delta.evaluate(n=>n.getBoundingClientRect().bottom<=document.querySelector('#appearance-form .dialog-actions').getBoundingClientRect().top));
  await page.screenshot({path:dir+'/automatic-'+label+'.png'});
  assert.equal((await api('inspectMarker','83002')).visible,false);
  assert.equal((await api('inspectMarker','83007')).visible,true);
  fail=true;version=6;await emit(6);
  assert.match((await settle(null)).error,/failed/);
  assert.equal((await api('status')).display.fleets[0].members.length,4);
  fail=false;version=7;await click('Retry group update');await settle(7);
  assert.equal((await api('inspectMarker','83007')).visible,false);
  version=8;await emit(8);await settle(8);
  assert.equal((await api('inspectMarker','83007')).style.size,11);
  if(sky)await l('#appearance-form [type=submit]').click();else await l('#layer-close').click();
  const preset=await page.evaluate(sky=>orbitalGraphics.displayPresets.create('Following Lark',orbitalGraphics.status(),
    ['paths','catalog']),sky);
  assert.deepEqual(preset.fleets[0].match,match);
  await writeFile(dir+'/automatic-'+label+'.display.json',JSON.stringify(preset,null,2));
  version=10;
  const [download,record]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const frames=[];
    const movie=await orbitalGraphics.capture({format:'webm',width:480,height:480,fit:'map',fps:5,step:10,duration:40},{
      progress:(i,n,t)=>{
        if(i===1)for(const v of [9,10])window.catalogFeed.dispatchEvent(new MessageEvent('catalog',{data:String(v)}));
        if(i<n)frames.push([t,orbitalGraphics.status().display.fleets[0].members.join(',')]);
      }
    });
    const url=URL.createObjectURL(movie);
    Object.assign(document.createElement('a'),{download:'Survey.webm',href:url}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    return {frames,bytes:movie.size};
  })]);
  await download.saveAs(dir+'/automatic-'+label+'.webm');
  assert.equal(record.frames.length,5);
  assert.ok(record.frames.every(([,s])=>s==='83004,83007'));assert.ok(record.bytes>1000);
  await settle(10);
  assert.deepEqual(requests,[4,5,6,7,8,10]);
  await api('applyDisplayPreset',preset);await settle(10);
  console.log('Recording',record,'requested versions',requests);
  version=11;
  const job=await page.evaluate(async()=>{
    const stop=new AbortController();let id;
    try{
      await orbitalGraphics.capture({format:'webm',width:480,height:480,fit:'map',fps:5,step:10,duration:40},{
        recovery:true,signal:stop.signal,onCheckpoint:row=>{
          id=row.id;
          if(row.count===2){
            window.catalogFeed.dispatchEvent(new MessageEvent('catalog',{data:'11'}));
            stop.abort();
          }
        }
      });
    }catch(e){if(e.name==='AbortError')return id;throw e;}
    throw Error('Cancellation failed');
  });
  assert.ok(job);
  await settle(11);
  await assert.rejects(page.evaluate(id=>orbitalGraphics.capture({},{recovery:id}),job),/changed/);
  await api('removeMovie',job);
  console.log('Canceled after two frames, applied the queued revision, rejected cross-revision resume with identical membership.');
  if(!sky){
    await l('#world-view').click();await l('#world-map').waitFor();
    assert.equal((await api('liveGroups')).automatic,0);
    await api('applyDisplayPreset',preset);await settle(11);
    version=12;await emit(12);await settle(12);
    await page.reload({waitUntil:'domcontentloaded'});await globeReady(page);
    await settle(12);
    assert.equal((await api('inspectMarker','83002')).visible,true);
    console.log('Independent map, preset transfer, refreshed projection and restored browser settings passed.');
  }
  const frozenMatch=(await api('status')).display.fleets[0].members;
  if(sky)await l('#open-appearance').click();else await l('#map-options').click();
  if(!await pin.evaluate(n=>n.parentNode.open))await pin.click();
  await f('pin-groups').selectOption('Survey');await f('pin-auto').uncheck();await click('Save group');
  assert.equal((await api('liveGroups')).automatic,0);
  const fixed=(await api('status')).display.fleets[0];
  assert.deepEqual(fixed.members,frozenMatch);assert.equal(fixed.match,undefined);
  version=13;await emit(13);
  await page.evaluate(async match=>{
    const start=performance.now();
    while((await orbitalGraphics.liveGroups('preview',match)).version!==13){
      if(performance.now()-start>5000)throw Error('Catalog did not update after freezing.');
      await new Promise(requestAnimationFrame);
    }
  },match);
  assert.deepEqual((await api('status')).display.fleets[0].members,frozenMatch);
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors,requests);await page?.screenshot({path:dir+'/automatic-'+label+'-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
