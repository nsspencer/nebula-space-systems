// One local browser and one same-origin child. The guarded job also owns
// the ephemeral server. No desktop placement permission is required.
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-comparison-markers';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page,child;
const errors=[];
const button=(parent,name)=>parent.getByRole('button',{name,exact:true});
function listen(surface){
  surface.setDefaultTimeout(11000);
  surface.on('pageerror',e=>errors.push(e.stack??e.message));
  surface.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource'))errors.push(m.text());});
}
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  listen(page);
  const compact=process.env.ORBITAL_EARTH_MEMORY==='compact';
  if(compact)await page.setViewportSize({width:920,height:580});
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1'+(compact?'&earthMemory=compact':''),{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await chooser.setFiles(fileURLToPath(new URL('../output/Graphics-manager/Survey-light-time.json',import.meta.url)));
  await globeReady(page);
  const api=(method,...args)=>page.evaluate(([method,...args])=>orbitalGraphics[method](...args),[method,...args]);
  const arc='sat:3000000403',state=async()=>(await api('comparisons'))[0];
  const primary=await api('inspectMarker',arc);
  const initial=await api('openComparison',{source:'map',name:'Survey review',mode:'offset',offsetSeconds:15,fps:4,
    layers:{locations:false,trails:false,track:false,night:false,clouds:false,labels:true}});
  const pane=page.locator('.sd-scene');
  [child]=await Promise.all([page.context().waitForEvent('page'),button(pane,'Detach').click()]);
  listen(child);
  await child.setViewportSize({width:824,height:620});
  if(process.env.ORBITAL_EXPORT_GROUP==='callouts'){
    await child.locator('.sd-scene > canvas').waitFor();
    const screen=child.locator('.sd-scene'),box=await screen.locator(':scope > canvas').boundingBox();
    const panel={free:true,object:arc,x:-10000/box.width,y:-4600/box.height,width:200,leader:false,avoid:false,snap:false};
    await api('styleComparison',0,{graphics:{[arc]:{color:'#ff19ea',size:18},'sat:3000000491':{visible:false},'sat:3000000492':{visible:false}},
      bindings:{survey:{id:'@altitude',effect:'label'}},display:{legendVisible:false,labelReach:0,
        blocks:[{text:'SURVEY  /  WEST\nTelemetry review\n{clock}\nAltitude · km',background:84,panel}]}});
    const floating=screen.locator('.of-floating').first();
    await floating.waitFor();
    const capture=async reach=>{
      await api('styleComparison',0,{display:{labelReach:reach}});
      await page.waitForFunction(async t=>(await orbitalGraphics.comparisons())[0].renderedTime===t,initial.time);
      await child.screenshot({path:dir+'/comparison-reach-'+reach+'.png'});
      const box=await screen.locator(':scope > canvas').boundingBox();
      const rect=await floating.boundingBox();
      const width=2*Math.round(box.width/2),height=2*Math.round(box.height/2);
      const [file,{counts,frame}]=await Promise.all([page.waitForEvent('download'),page.evaluate(async({width,height,x,y,w,h})=>{
        const movie=await orbitalGraphics.captureComparison(0,{format:'webm',width,height,fps:4,duration:3,step:-1,annotations:true});
        const url=URL.createObjectURL(movie),v=document.createElement('video');v.muted=true;
        Object.assign(document.createElement('a'),{href:url,download:'callouts.webm'}).click();
        try{
          const canvas=Object.assign(document.createElement('canvas'),{width,height});
          const c=canvas.getContext('2d',{willReadFrequently:true}),counts=[];
          await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=()=>reject(Error(v.error.message));v.src=url;});
          if(Math.abs(v.duration-1)>.001||!Number.isFinite(v.duration))throw Error('Expected four frames at 4 fps.');
          for(let i=0;i<4;i++){
            await new Promise((resolve,reject)=>{v.onseeked=resolve;v.onerror=()=>reject(Error(v.error.message));v.currentTime=(i+.25)/4;});
            c.drawImage(v,0,0);
            const data=c.getImageData(0,0,width,height).data;
            let ink=0;
            for(let j=0;j<data.length;j+=4){
              const px=(j/4)%width,py=Math.floor(j/4/width);
              if(px<x-35||px>x+w+35||py<y-40||py>y+h+40||px>x-3&&px<x+w+3&&py>y-3&&py<y+h+3)continue;
              if(data[j]>110&&data[j]-data[j+1]>40&&data[j+2]-data[j+1]>35)ink++;
            }
            counts.push(ink);
          }
          return {counts,frame:canvas.toDataURL().split(',')[1]};
        }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
      },{width,height,x:rect.x-box.x,y:rect.y-box.y,w:rect.width,h:rect.height})]);
      await file.saveAs(dir+'/comparison-reach-'+reach+'.webm');
      await writeFile(dir+'/comparison-decoded-'+reach+'.png',Buffer.from(frame,'base64'));
      console.log({reach,width,height,counts});
      return counts;
    };
    const off=await capture(0),on=await capture(90);
    assert.ok(Math.min(...on)>Math.max(...off)+15);
    assert.equal((await state()).time,initial.time);
    assert.deepEqual(errors,[]);
  }else{
    const setup=async()=>{
      await button(child,'Comparison settings').click();
      const form=child.locator('dialog .of-comparison-settings'),gm=form.locator('.gm-comparison');
      await gm.locator('summary').first().click();
      const field=name=>gm.locator('[name='+name+']');
      await field('graphicSearch').fill('Arc');
      await button(gm,'Clear').click();
      await button(gm,'Select matches').click();
      await field('sizeMode').selectOption('set');
      await field('size').fill('18');
      await field('colorMode').selectOption('set');
      await field('color').fill('#ff19ea');
      return {form,gm,field};
    };
    const draft=await setup();
    await button(draft.form,'Cancel').click();
    assert.deepEqual((await state()).graphics,initial.graphics);
    const {form,gm,field}=await setup();
    await button(gm,'Data effects').click();
    await field('graphicDataTarget').selectOption('survey');
    await field('driver').first().selectOption('@altitude');
    await field('effect').first().selectOption('label');
    const preview=async()=>Date.parse(await field('effectPreview').inputValue()+'Z');
    assert.equal(await preview(),initial.time);
    await form.locator('[name=offsetSeconds]').fill('25');
    await form.locator('[name=offsetSeconds]').press('Tab');
    assert.equal(await preview(),primary.time+25000);
    await gm.locator('summary').first().evaluate(n=>n.scrollIntoView({block:'start'}));
    await child.screenshot({path:dir+'/comparison-effects.png'});
    assert.ok(await gm.locator('.gm-row button span').first().evaluate(n=>n.clientWidth>50));
    assert.deepEqual(await form.locator(':invalid').evaluateAll(ns=>ns.map(n=>n.name)),[]);
    await button(form,'Apply').click();
    await form.waitFor({state:'hidden',timeout:2500});
    const updated=await api('inspectMarker',arc,{comparison:0});
    assert.equal(updated.time,primary.time+25000);
    assert.equal(updated.style.size,18);
    assert.equal(updated.style.color,'#ff19ea');
    assert.match(updated.style.suffix,/ km/);
    assert.deepEqual(await api('inspectMarker',arc),primary);
    const committed=await state();
    await assert.rejects(api('styleComparison',0,{name:'invalid',bindings:{survey:{id:'@speed',effect:'label',unit:'ms'}}}));
    assert.equal((await state()).name,initial.name);
    console.log('Detached comparison preview, cancel, apply, clock, effects, isolation and rollback passed.');
    await child.screenshot({path:dir+'/comparison-map.png'});
    await child.close();
    await pane.waitFor();
    await page.locator('#st-files').click();await page.locator('#st-inspect input[type=checkbox]').check();
    const [saved]=await Promise.all([page.waitForEvent('download'),page.locator('#st-export').click()]);
    await saved.saveAs(dir+'/Survey-comparison.json');
    const w=JSON.parse(await readFile(dir+'/Survey-comparison.json','utf8')).project.workspace;
    const stored=w.desk.cameras.scenes[0].view;
    assert.deepEqual(stored.graphics,committed.graphics);
    assert.deepEqual(stored.bindings,committed.bindings);
    assert.deepEqual(errors,[]);
  }
}catch(e){
  console.error(errors);
  const surface=child&&!child.isClosed()?child:page;
  await surface?.screenshot({path:dir+'/comparison-marker-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
