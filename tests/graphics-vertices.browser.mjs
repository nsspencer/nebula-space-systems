import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-vertices';
const group=process.env.ORBITAL_EXPORT_GROUP??'ride';
await mkdir(dir,{recursive:true});
const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
let page,browser;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  let viewer=page;
  page.setDefaultTimeout(9500);page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:1020,height:710});
  const click=id=>page.locator('#'+id).click();
  const elements=[['83111','Horizon',Date.now(),14.7,.001,50,40,0,20,0,0,0,'payload','','LEO',['Test']]];
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements,objects:{},owners:{},sources:[],offline:true,version:1}}));
  const comparison=group.startsWith('compare'),studio=group==='studio'||comparison;
  const sky=group==='sky'||group==='compare-sky'||group==='compare-detached',ride=group==='ride'||group==='diagram';
  if(studio){
    await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
    await chooser.setFiles(fileURLToPath(new URL('../output/Graphics-manager/verification/Survey-link.json',import.meta.url)));
    await page.locator('#world-map').waitFor();
    if(comparison){
      await page.evaluate(sky=>orbitalGraphics.openComparison({
        ...(sky?{source:'sky',observer:'point:east'}:{source:'saved',viewId:'main'}),
        mode:'fixed',time:Date.UTC(2026,11,15),fps:4,display:{geometry:[],blocks:[],paths:[],legendVisible:false}}),sky);
      if(group==='compare-detached'){
        [viewer]=await Promise.all([page.context().waitForEvent('page'),page.locator('.sd-scene').getByRole('button',{name:'Detach'}).click()]);
        viewer.on('pageerror',e=>errors.push(e.message));viewer.setDefaultTimeout(9500);
        await viewer.setViewportSize({width:780,height:580});
      }
      await viewer.locator('.sd-scene').getByRole('button',{name:'Comparison settings'}).click();
    }else await click('st-views');
  }else{
    await page.goto(app.url+'/?sat=83111&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
    await globeReady(page);
  }
  if(!studio&&sky){
    await click('view-sky');await click('apply-location');await page.locator('#sky-dismiss').waitFor();
    await click('open-appearance');
  }else if(!studio){
    if(ride){await click('globe-fly');await page.locator('#ride-graphics').waitFor();}
    if(group==='map'){await click('world-view');await page.locator('#world-map').waitFor();}
    await click('orbit-custom-rate');await page.getByRole('button',{name:'Pause here',exact:true}).click();
    await click(ride?'ride-graphics':'map-options');
  }
  const form=viewer.locator(comparison?'.of-comparison-settings':studio?'#st-window':sky?'#sky-graphics':'#live-graphics');
  const field=key=>form.locator('[name=geo-'+key+']').last();
  await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
  await form.getByText('＋ Add geometry').click();
  await field('kind').selectOption('polyline');
  await field('origin').selectOption(ride?'@selected':sky?(studio?'point:east':'@observer'):'earth');
  await field('frame').selectOption(ride?'model':sky?'ENU':'ECEF');
  if(group==='diagram')await field('ride').selectOption('diagram');
  await field('closed').check();
  const open=form.getByRole('button',{name:'Edit points in scene…'}).last();
  const dialog=viewer.locator('dialog.of-vertices');
  const command=name=>dialog.getByRole('button',{name,exact:true}).click();
  const values=()=>dialog.locator('input').evaluateAll(ns=>ns.slice(0,3).map(n=>n.valueAsNumber));
  const handles=async()=>dialog.locator('canvas').evaluate(n=>{
    const {left,top}=n.getBoundingClientRect(),{width:w,height:h}=n;
    const d=n.getContext('2d').getImageData(0,0,w,h).data;
    let count=0,x=0,y=0;
    for(let j=0;j<d.length;j+=4)if(d[j]===255&&d[j+1]===195&&d[j+2]===111&&d[j+3]>200){
      count++;x+=(j/4)%w+.5;y+=Math.floor(j/4/w)+.5;
    }
    return {count,x:x/count+left,y:y/count+top};
  });
  await open.click();
  await dialog.waitFor();
  const start=await handles();
  assert.ok(start.count>90,JSON.stringify(start));
  const before=await values();
  const dx=comparison?14:34,dy=comparison?-9:-25;
  await viewer.mouse.move(start.x,start.y);await viewer.mouse.down();
  await viewer.mouse.move(start.x+dx,start.y+dy,{steps:5});await viewer.mouse.up();
  await viewer.waitForFunction(v=>document.querySelector('.of-vertices input').valueAsNumber!==v,before[0]);
  const after=await values(),end=await handles();
  console.log({group,before,after,start,end});
  assert.ok(Math.hypot(end.x-start.x-dx,end.y-start.y-dy)<2);
  await command('Undo');assert.deepEqual(await values(),before);
  await command('Redo');assert.deepEqual(await values(),after);
  await command('Insert vertex after selection');await command('Delete vertex');
  await command('Previous vertex');assert.deepEqual(await values(),after);
  await command('Undo');await command('Undo');assert.deepEqual(await values(),after);
  await viewer.screenshot({path:dir+'/vertices-'+group+'.png'});
  await command('Use points');
  const stored=await field('vertices').inputValue();
  assert.deepEqual(stored.split('\n')[0].split(', ').map(Number),after);
  await open.click();
  await dialog.getByLabel('X in km',{exact:true}).fill('123');await viewer.keyboard.press('Tab');
  assert.notDeepEqual(await values(),after);
  await command('Undo');assert.deepEqual(await values(),after);
  if(ride){
    const spacing=group==='diagram'?1:.00001;
    await dialog.getByLabel('Snap in km',{exact:true}).fill(String(spacing));
    await dialog.locator('canvas').focus();await viewer.keyboard.press('Shift+ArrowRight');
    const snapped=await values();assert.notDeepEqual(snapped,after);
    for(const n of snapped)assert.ok(Math.abs(n/spacing-Math.round(n/spacing))<1e-8);
    await viewer.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  }else{
    await command('Redo');await command('Cancel');
  }
  assert.equal(await field('vertices').inputValue(),stored);
  if(studio){
    const count=comparison?1:2;
    const values=()=>page.evaluate(async comparison=>(comparison?(await orbitalGraphics.comparisons())[0]:orbitalGraphics.status()).display.geometry,comparison);
    assert.equal((await values()).length,count-1);
    await form.getByRole('button',{name:comparison?'Apply':'Apply view',exact:true}).click();
    await page.waitForFunction(async([cp,n])=>(cp?(await orbitalGraphics.comparisons())[0]:orbitalGraphics.status()).display.geometry?.length===n,[comparison,count]);
    const shape=(await values()).at(-1);
    assert.deepEqual(shape.vertices[0],after);
    assert.equal(shape.surface,!sky||undefined);
    if(!comparison){
      await page.keyboard.press('Escape');await click('st-files');
      await page.locator('#st-inspect input[type=checkbox]').check();
      const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
      const path=dir+'/Survey-outline.json';
      await file.saveAs(path);
      await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
      await chooser.setFiles(path);await page.locator('#world-map').waitFor();
      assert.deepEqual((await values()).at(-1),shape);
      console.log('Reopened Studio project with edited outline');
    }
  }else{
  await page.locator(sky?'#appearance-form [type=submit]':'#layer-close').click();
  const result=await page.evaluate(async()=>{
    const api=orbitalGraphics,report=await api.inspectGeometry(0);
    const preset=api.displayPresets.create('Horizon outline',api.status(),['geometry']);
    const edit=api.editVertices(report.base,[{op:'set',index:0,point:[10,20,30]}]);
    return {preset,base:report.base.vertices[0],edit:edit.vertices[0],count:report.primitives[0]?.points.length};
  });
  assert.equal(result.count,4);
  assert.deepEqual(result.base,after);
  if(group==='map'||group==='globe'){
    for(const value of [result.edit,result.base]){
      assert.ok(Math.abs(Math.hypot(value[0],value[1],value[2]/(1-1/298.257223563))-6378.137)<1e-8);
    }
    assert.ok(Math.abs(result.edit[2]/result.edit[0]-3)<1e-9);
    const [file,ink]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
      const blob=await orbitalGraphics.capture({width:1020,height:710,format:'png',background:'transparent',annotations:false});
      const url=URL.createObjectURL(blob),image=await createImageBitmap(blob);
      const ctx=new OffscreenCanvas(1020,710).getContext('2d');
      ctx.drawImage(image,0,0);image.close();
      const data=ctx.getImageData(0,0,1020,710).data;
      let count=0;
      for(let j=0;j<data.length;j+=4)if(data[j+3]>70&&data[j+1]>200&&data[j+2]>175&&data[j]<160)count++;
      Object.assign(document.createElement('a'),{href:url,download:'surface.png'}).click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);return count;
    })]);
    await file.saveAs(dir+'/vertices-'+group+'-alpha.png');
    console.log('Exported surface pixels',ink);assert.ok(ink>220);
  }else assert.deepEqual(result.edit,[10,20,30]);
  await writeFile(dir+'/Horizon-'+group+'-outline.display.json',JSON.stringify(result.preset,null,2));
  }
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors.slice(0,3),await page?.locator('.of-vertices [role=status],.of-block [role=alert]').allTextContents());
  await page?.screenshot({path:dir+'/vertices-'+group+'-error.png'});throw error;
}finally{await browser?.close();await app.close();}
