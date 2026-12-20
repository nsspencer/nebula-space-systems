import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-handles';
const group=process.env.ORBITAL_EXPORT_GROUP??'diagram',studio=group==='studio',comparison=group==='compare',sky=group==='sky'||comparison;
await mkdir(dir,{recursive:true});
const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype,arc=proto.arc;
    proto.arc=function(x,y,r,...args){
      if(r===8&&this.canvas.parentElement?.classList.contains('of-vertices'))this.canvas.handle={x,y};
      return arc.call(this,x,y,r,...args);
    };
  });
  await page.setViewportSize({width:1020,height:710});
  const click=id=>page.locator('#'+id).click();
  const api=(method,...args)=>page.evaluate(([key,...args])=>orbitalGraphics[key](...args),[method,...args]);
  if(studio||comparison){
    await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
    await chooser.setFiles(fileURLToPath(new URL('../output/Graphics-manager/verification/Survey-link.json',import.meta.url)));
    await page.locator('#world-map').waitFor();
    if(comparison){
      await api('openComparison',{source:'sky',observer:'point:east',mode:'fixed',time:Date.UTC(2026,11,15),fps:4,
        display:{geometry:[],blocks:[],paths:[],legendVisible:false}});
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
  const field=key=>form.locator('[name=geo-'+key+']').last();
  await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
  const dialog=page.locator('dialog.of-vertices'),surface=dialog.locator('canvas');
  const command=name=>dialog.getByRole('button',{name,exact:true}).click();
  const open=async()=>{
    await form.getByRole('button',{name:'Edit guide in scene…'}).last().click();
    await dialog.waitFor();
    await dialog.locator('strong').filter({hasText:/./}).waitFor();
  };
  const paint=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  const dot=async()=>{
    await paint();
    return surface.evaluate(n=>{
      const {width:w,height:h}=n,{top,left}=n.getBoundingClientRect();
      const d=n.getContext('2d').getImageData(0,0,w,h).data;
      const hit=i=>d[i]===255&&d[i+1]===195&&d[i+2]===111&&d[i+3]>200;
      let count=0,x=0,y=0;
      for(let i=0;i<d.length;i+=4)if(hit(i)&&hit(i-12)&&hit(i+12)&&hit(i-12*w)&&hit(i+12*w)){
        count++;x+=i/4%w+.5;y+=Math.floor(i/4/w)+.5;
      }
      return count?{x:left+x/count,y:top+y/count,count,raw:n.handle}:null;
    });
  };
  async function drag(dx,dy,verify){
    const a=await dot();
    assert.ok(a,await dialog.innerText());
    await page.mouse.move(a.x,a.y);await page.mouse.down();
    await page.mouse.move(a.x+dx,a.y+dy,{steps:4});await page.mouse.up();
    const b=await dot(),err=b?Math.hypot(b.x-a.x-dx,b.y-a.y-dy):null;
    console.log({a,b,err});
    if(verify)assert.ok(b&&err<1.5);
    return b;
  }
  async function edit(kind){
    const cone=kind==='cone',angle=kind==='angle',model=group==='model';
    await form.getByText('＋ Add geometry').click();
    await field('kind').selectOption(kind);
    await field('origin').selectOption(studio?'sat:3000000403':comparison?'point:east':sky?'@observer':'@selected');
    await field('frame').selectOption(studio?'RIC':sky?'ENU':model?'model':'RIC');
    const source=studio?'camera-ray':sky?'@z':model?'@x':'@velocity';
    if(kind!=='axes')await field('source').selectOption(source);
    if(angle)await field('secondary').selectOption('@z');
    const length=studio?200:sky?1000:model ? .007 : 460;
    await field('km').fill(String(length));
    if(cone)await field('degrees').fill('25');
    if(group==='diagram'){await field('ride').selectOption('diagram');await field('span').fill('3200');}
    if(kind!=='axes')await field('color').fill('#fa41bb');
    await field('width').fill('3');
    if(studio){
      await form.locator('summary').filter({hasText:'Data effects'}).last().click();
      await form.getByText('＋ Add effect').last().click();
      await field('effect-id').selectOption('elevation');
      await field('effect-effect').selectOption('length');
      assert.equal(await field('effect-low').inputValue(),'-90');
      assert.equal(await field('effect-high').inputValue(),'90');
      await field('effect-unit').selectOption('rad');
      assert.ok(Math.abs(Number(await field('effect-high').inputValue())-Math.PI/2)<1e-10);
      await field('effect-unit').selectOption('');
      await field('effect-min').fill('125');await field('effect-max').fill('300');
    }
    await open();
    console.log(kind,await dialog.locator('strong').innerText());
    assert.equal(await page.locator('.of-edit-solo').count(),1);
    await command('Solo draft');assert.equal(await page.locator('.of-edit-solo').count(),0);
    await command('Solo draft');
    if(angle)await command('Next handle');
    if(studio)assert.equal(await dialog.getByRole('button',{name:'Keep length while aiming'}).getAttribute('aria-pressed'),'true');
    const a=await dot();
    await drag(comparison?9:22,comparison?-7:-18,true);
    const size=dialog.locator('input').first();
    const next=await size.inputValue();
    if(studio)assert.equal(Number(next),length);
    await command('Undo');assert.equal(Number(await size.inputValue()),length);
    const first=await dot();
    const raw=Math.hypot(first.raw.x-a.raw.x,first.raw.y-a.raw.y),raster=Math.hypot(first.x-a.x,first.y-a.y);
    console.log('Return',{raw,raster});
    assert.ok(raw<.01&&raster<1);
    assert.doesNotMatch(await dialog.locator('strong').innerText(),/offset/);
    await command('Redo');assert.equal(await size.inputValue(),next);
    if(cone||kind==='plane'){
      if(studio){
        assert.equal(await size.getAttribute('readonly'),'');
        await command('Keep length while aiming');await paint();
      }
      await command('Next handle');
      let rim=await dot();
      for(let i=0;i<3&&!rim;i++){await command('Next handle');rim=await dot();}
      assert.ok(rim);
      const input=cone?dialog.locator('input').last():size,before=await input.inputValue();
      await drag(14,-16,false);
      const after=await input.inputValue();console.log('Rim',before,after);
      assert.notEqual(before,after);
      await command('Undo');assert.equal(await input.inputValue(),before);
      await command('Redo');assert.equal(await input.inputValue(),after);
      if(studio)await command('Undo');
    }
    await paint();await page.screenshot({path:dir+'/handles-'+group+'-'+kind+'.png'});
    await command('Use guide');
    assert.equal(await page.locator('.of-edit-solo,.of-edit-source').count(),0);
    const rotation=field((angle?'secondaryRotation':'rotation')+'-degrees');
    const value=await rotation.inputValue();
    assert.ok(Math.abs(Number(value))>1e-6);
    if(angle)assert.equal(await field('rotation-degrees').inputValue(),'0');
    if(kind!=='axes')assert.equal(await field('source').inputValue(),source);
    await open();await command('Reset aim');await command('Cancel');
    assert.equal(await rotation.inputValue(),value);
    return {kind,source,turn:Number(value)};
  }
  const checks=[];
  for(const kind of studio?['plane']:sky?['cone']:group==='model'?['axes','vector']:['vector','angle','cone','plane'])checks.push(await edit(kind));
  if(comparison){
    assert.equal((await api('comparisons'))[0].display.geometry.length,0);
    await form.getByRole('button',{name:'Apply',exact:true}).click();await form.waitFor({state:'hidden'});
    const view=(await api('comparisons'))[0];
    const [guide]=view.display.geometry;
    assert.equal(guide.rotation.degrees,checks[0].turn);
    assert.equal((await api('status')).display.geometry.length,1);
    await page.screenshot({path:dir+'/handles-comparison.png'});
    await writeFile(dir+'/Handles-compare.json',JSON.stringify(view.display,null,2));
  }else{
  if(studio){
    assert.equal((await api('status')).display.geometry.length,1);
    await form.getByRole('button',{name:'Apply view',exact:true}).click();
    await page.waitForFunction(()=>orbitalGraphics.status().display.geometry.length===2);
    await page.keyboard.press('Escape');
  }else await page.locator(sky?'#appearance-form [type=submit]':'#layer-close').click();
  for(const [i,{kind,source,turn}] of checks.entries()){
    const report=await api('inspectGeometry',i+Number(studio));
    assert.ok(report.enabled);
    assert.equal(report.base.kind,kind);
    if(kind!=='axes')assert.equal(report.base.source,source);
    assert.equal((kind==='angle'?report.base.secondaryRotation:report.base.rotation).degrees,turn);
    if(studio){
      assert.equal(report.base.effects[0].id,'elevation');assert.equal(report.base.km,200);
      await click('st-files');await page.locator('#st-inspect input[type=checkbox]').check();
      const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
      const path=dir+'/Survey-rotated.json';await file.saveAs(path);
      await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
      await chooser.setFiles(path);await page.locator('#world-map').waitFor();
      assert.deepEqual((await api('inspectGeometry',1)).base,report.base);
      await page.locator('#st-time').press('End');
      await page.waitForFunction(()=>orbitalGraphics.status().time===Date.UTC(2026,11,15,0,3));
      const later=await api('inspectGeometry',1);
      assert.deepEqual(later.base,report.base);
      assert.notEqual(later.style.km,report.style.km);
      console.log('Driven length',report.style.km,later.style.km);
    }
  }
  const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Guide study',orbitalGraphics.status(),['geometry']));
  await writeFile(dir+'/Handles-'+group+'.display.json',JSON.stringify(preset,null,2));
  const [file,stats]=await Promise.all([page.waitForEvent('download'),page.evaluate(async sky=>{
    const g=orbitalGraphics,shape=g.status().display.geometry.at(-1);
    const turned=g.rotateGuide(shape,[0,0,1],20);
    const b=await g.capture({format:'png',width:850,height:sky?850:592,annotations:false,background:'transparent',fit:sky?'map':'crop'});
    const pic=await createImageBitmap(b),ctx=new OffscreenCanvas(pic.width,pic.height).getContext('2d');
    ctx.drawImage(pic,0,0);pic.close();
    const data=ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height).data;
    let ink=0;
    for(let j=0;j<data.length;j+=4)if(data[j]>180&&data[j+1]<130&&data[j+2]>140&&data[j+3]>100)ink++;
    const url=URL.createObjectURL(b);
    Object.assign(document.createElement('a'),{href:url,download:'guides.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    return {ink,old:shape.rotation.degrees,next:turned.rotation.degrees};
  },sky)]);
  await file.saveAs(dir+'/handles-'+group+'-alpha.png');console.log('Export',stats);
  assert.ok(stats.ink>35);assert.notEqual(stats.old,stats.next);
  }
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors.slice(0,3),await page?.locator('.of-vertices [role=status],.of-block [role=alert]').allTextContents());
  await page?.screenshot({path:dir+'/handles-'+group+'-error.png'});throw error;
}finally{await browser?.close();await app.close();}
