// Run after graphics-strokes to reopen the GUI-authored Tern scenario.
import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {readFile} from 'node:fs/promises';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-strokes';
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1024,height:660});page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await chooser.setFiles(dir+'/Strait-crossing.json');
  await page.locator('#world-map').waitFor();
  const preset=JSON.parse(await readFile(dir+'/Strait.display.json','utf8'));
  const path=preset.display.paths[0];
  const master=Number(await page.locator('#st-time').inputValue());
  const ahead=628125;
  await page.evaluate(async({path,ahead})=>{
    const g=orbitalGraphics,live=g.status().display.paths[0];
    if(live.dashPattern!==path.dashPattern||live.dashOffset!==path.dashOffset)throw Error('Stroke changed on reopen');
    await g.openComparison({source:'map',name:'Tern · forecast',mode:'offset',offsetSeconds:ahead/1000,fps:5,
      display:{paths:[{...path,dashPattern:[7,4],dashOffset:1,pastColor:'#ffb73f',futureColor:'#dbffe2',eventLabels:'relative'}]}});
  },{path,ahead});
  async function verify(time){
    const {a,b,rendered}=await page.evaluate(async ({time,ahead})=>{
      const g=orbitalGraphics;
      const signal=AbortSignal.timeout(9000);
      // A completed paint can be an intermediate page for either map.
      async function settled(target,comparison){
        let frame=await g.pathEvents({comparison,includeStatus:true,waitForRender:true,signal});
        while(frame.time!==target||frame.partial){
          signal.throwIfAborted();
          await new Promise(requestAnimationFrame);
          frame=await g.pathEvents({comparison,includeStatus:true,signal});
        }
        return frame;
      }
      const b=await settled(time+ahead,0);
      const a=await settled(time);
      const [pane]=await g.comparisons();
      return {a,b,rendered:pane.renderedTime};
    },{time,ahead});
    const {status:base}=a,{status:comparison}=b;
    assert.equal(rendered,time+ahead);
    assert.equal(a.time,time);assert.equal(b.time,rendered);
    assert.ok(!a.partial&&!b.partial);
    assert.equal(base.time,time);assert.equal(comparison.time,time+ahead);
    const node=frame=>frame.groups.find(g=>g.closest.label==='DN');
    const p=node(a),q=node(b);
    assert.ok(p&&q);
    assert.ok(Math.abs(p.closest.time-q.closest.time)<1);
    assert.equal(p.caption,'DN');
    const seconds=Math.round((q.closest.time-time-ahead)/1000);
    assert.equal(q.caption,'DN '+(seconds>0?'+':'')+seconds+' s');
    console.log(JSON.stringify({time,offset:b.time-a.time,pages:[base.pagesDrawn,comparison.pagesDrawn],
      node:q.closest.time,primary:p.caption,comparison:q.caption}));
  }
  await verify(master);
  await assert.rejects(page.evaluate(()=>orbitalGraphics.pathEvents({comparison:0,waitForRender:true,signal:AbortSignal.abort()})),/abort/i);
  await assert.rejects(page.evaluate(()=>orbitalGraphics.pathEvents({waitForRender:true,signal:AbortSignal.abort()})),/abort/i);
  assert.equal((await page.evaluate(()=>orbitalGraphics.pathEvents({waitForRender:true}))).time,master);
  const seek=async t=>{
    await page.locator('#st-time').evaluate((n,t)=>{n.value=t;n.dispatchEvent(new Event('input',{bubbles:true}));},t);
    await verify(t);
  };
  await seek(master+281000);await seek(master+45678);
  await page.screenshot({path:dir+'/Strait-clocks.png'});
  await page.evaluate(()=>orbitalGraphics.closeComparison(0));
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors.slice(0,4));await page?.screenshot({path:dir+'/Strait-clocks-error.png'}).catch(()=>{});throw e;
}finally{await browser?.close();await server.close();}
