import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {importScenario} from '../public/scenarios.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/ride-guides';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
const errors=[],arc='sat:3000000403';
const group=process.env.ORBITAL_EXPORT_GROUP??'',depth=group.endsWith('depth');
const api=(method,...args)=>page.evaluate(([method,...args])=>orbitalGraphics[method](...args),[method,...args]);
let browser,page;
async function configure(){
  const form=page.locator('#st-window');
  const geo=key=>form.locator('[name="geo-'+key+'"]').last();
  await page.locator('#st-views').click();
  await form.locator('summary').filter({hasText:'On-screen text'}).click();
  await form.locator('[name=legendVisible]').uncheck();
  await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
  await geo('ride').selectOption('diagram');
  await geo('span').fill('2500');
  await form.locator('summary').filter({hasText:'Data effects'}).first().click();
  await form.locator('[name=geo-effect-min]').nth(1).fill('4');
  await form.locator('[name=geo-effect-max]').nth(1).fill('1');
  await form.getByText('＋ Add geometry').click();
  await geo('kind').selectOption('axes');
  await geo('origin').selectOption(arc);
  await geo('frame').selectOption('RIC');
  await geo('km').fill('900');
  await geo('ride').selectOption('diagram');
  await geo('span').fill('2500');
  await geo('only').check();
  await geo('span').evaluate(n=>n.scrollIntoView({block:'center'}));
  if(!depth)await page.screenshot({path:dir+'/ride-guide-editor.png'});
  await form.getByText('＋ Add geometry').click();
  await geo('kind').selectOption('vector');
  await geo('origin').selectOption(arc);
  await geo('source').selectOption('@sun');
  await geo('color').fill('#ffd073');
  await geo('ride').selectOption('scene');
  await geo('only').check();
  if(depth){
    await form.getByText('＋ Add geometry').click();
    await geo('kind').selectOption('polyline');await geo('origin').selectOption(arc);
    await geo('frame').selectOption('RIC');
    await geo('vertices').fill('0 0 0\n.2 0 0\n0 0 0\n0 .2 0\n0 0 0\n0 0 .2');
    await geo('color').fill('#fc00ed');await geo('width').fill('5');
    await geo('opacity').fill('100');await geo('label').uncheck();
    await geo('ride').selectOption('scene');await geo('only').check();await geo('occlude').check();
    await geo('occlude').evaluate(n=>n.scrollIntoView({block:'center'}));
    await page.screenshot({path:dir+'/ride-guide-depth-editor.png'});
  }
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  await page.waitForFunction(length=>orbitalGraphics.status().display.geometry?.length===length,depth?4:3);
  await page.keyboard.press('Escape');
  assert.equal((await api('inspectGeometry',1)).enabled,false);
  assert.equal((await api('inspectGeometry',0)).enabled,true);
}
async function ride(){
  await page.locator('#st-list [data-key="'+arc+'"]').first().click();
  await page.locator('#st-inspect').getByRole('button',{name:/Fly alongside/}).click();
  await page.waitForFunction(()=>orbitalGraphics.status().camera.view==='ride');
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>window.axes?.length===3);
  assert.equal((await api('inspectGeometry',1)).rideId,arc);
  assert.ok((await api('inspectGeometry',1)).enabled);
}
async function check(span){
  await page.evaluate(()=>{window.axes=null;});
  await page.waitForFunction(()=>window.axes?.length===3);
  const values=await page.evaluate(()=>[window.axes,window.sun,window.captions]);
  const [axes,sun,captions]=values;
  const {w,h}=axes[0];
  const radius=Math.min(w,h)*900/span;
  let xx=0,yy=0,xy=0;
  for(const {a,b} of axes){
    assert.ok(Math.hypot(a[0]-w/2,a[1]-h/2)<.002);
    const x=b[0]-a[0],y=b[1]-a[1];
    xx+=x*x;yy+=y*y;xy+=x*y;
  }
  const residual=Math.max(Math.abs(Math.sqrt(xx)-radius),Math.abs(Math.sqrt(yy)-radius),Math.abs(xy/radius));
  assert.ok(residual<.002);
  assert.ok(sun&&Math.hypot(sun.a[0]-w/2,sun.a[1]-h/2)<.1);
  assert.ok(sun.b[0]>=-.001&&sun.b[0]<=w+.001&&sun.b[1]>=-.001&&sun.b[1]<=h+.001);
  const inspect=await api('inspectGeometry',0);
  assert.ok(captions.some(s=>s.endsWith(inspect.style.suffix)));
  console.log({span,time:inspect.time,radius,residual,delay:inspect.steps[0].value,sun:sun.b});
  return axes.map(line=>line.b);
}
async function capture(name){
  const [file,stats]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const before=orbitalGraphics.status();
    const blob=await orbitalGraphics.capture({width:800,height:490,fit:'contain',annotations:true,format:'png'});
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:'ride-guides.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    const after=orbitalGraphics.status();
    const pic=await createImageBitmap(blob),ctx=new OffscreenCanvas(800,490).getContext('2d');
    ctx.drawImage(pic,0,0);pic.close();
    const data=ctx.getImageData(0,0,800,490).data;
    let pink=0;
    for(let i=0;i<data.length;i+=4)if(data[i]>175&&data[i+1]<75&&data[i+2]>145)pink++;
    return [before.time===after.time,after.camera.view,pink];
  })]);
  await file.saveAs(dir+'/'+name+(depth?'-depth':'')+'.png');
  assert.deepEqual(stats.slice(0,2),[true,'ride']);
  if(depth){console.log(name,'depth-tested ink',stats[2]);assert.ok(stats[2]>100);}
}
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);page.setDefaultTimeout(13000);
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.setViewportSize({width:940,height:640});
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype;
    const {moveTo,lineTo,stroke,fillText,clearRect}=proto;
    const path=c=>c.canvas.classList.contains('of-paths');
    window.captions=[];
    proto.clearRect=function(...args){
      if(path(this)){this.guides=[];this.labels=[];window.sun=null;}
      return clearRect.apply(this,args);
    };
    proto.moveTo=function(...args){if(path(this))this.a=args;return moveTo.apply(this,args);};
    proto.lineTo=function(...args){if(path(this))this.b=args;return lineTo.apply(this,args);};
    proto.stroke=function(...args){
      if(path(this)&&this.a&&this.b&&this.guides){
        const {a,b,canvas}=this,item={a,b,w:canvas.clientWidth,h:canvas.clientHeight};
        if(['#ff967b','#8fefbf','#87bcff'].includes(this.strokeStyle)){
          this.guides.push(item);
          if(this.guides.length===3)window.axes=this.guides;
        }
        if(this.strokeStyle==='#ffd073')window.sun=item;
      }
      return stroke.apply(this,args);
    };
    proto.fillText=function(...args){
      if(path(this)&&this.labels){this.labels.push(args[0]);window.captions=this.labels;}
      return fillText.apply(this,args);
    };
  });
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  const path=dir+(depth?'/Survey-depth.json':'/Survey-ride.json'),reopen=group.startsWith('reopen');
  await chooser.setFiles(reopen?path:fileURLToPath(new URL('../output/Graphics-manager/verification/Survey-link.json',import.meta.url)));
  await page.locator('#world-map').waitFor();
  if(!reopen)await configure();
  await ride();
  const before=await check(reopen?3200:2500);
  if(depth){
    assert.deepEqual((await api('status')).display.geometry[3].ride,{mode:'scene',only:true,occlude:true});
    if(reopen)await capture('ride-guide-reopen');
  }
  if(!reopen){
    await capture('ride-guide-start');
    const canvas=await page.locator('#orbit-canvas').boundingBox();
    const x=canvas.x+canvas.width/2,y=canvas.y+canvas.height/2;
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+110,y-55,{steps:7});await page.mouse.up();
    const rotated=await check(2500);
    assert.ok(before.some(([x,y],i)=>Math.hypot(rotated[i][0]-x,rotated[i][1]-y)>10));
    await page.locator('#st-views').click();
    const form=page.locator('#st-window');
    await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
    const span=form.locator('[name=geo-span]').nth(1);
    await span.fill('3200');
    await form.getByRole('button',{name:'Apply view',exact:true}).click();
    await page.waitForFunction(()=>orbitalGraphics.status().display.geometry?.[1]?.ride?.spanKm===3200);
    await page.keyboard.press('Escape');
    assert.equal((await api('status')).camera.view,'ride');
    await check(3200);
    await page.locator('#st-time').press('End');
    await page.waitForFunction(()=>orbitalGraphics.status().time===Date.UTC(2026,11,15,0,3));
    await check(3200);
    await capture('ride-guide-end');
    await page.locator('#st-time').press('Home');
    await page.waitForFunction(()=>orbitalGraphics.status().time===Date.UTC(2026,11,15));
    await check(3200);
    await page.locator('#st-end-ride').click();
    await page.waitForFunction(()=>orbitalGraphics.status().camera.view==='map');
    assert.equal((await api('inspectGeometry',1)).enabled,false);
    await page.locator('#st-files').click();
    await page.locator('#st-inspect input[type=checkbox]').check();
    const [doc]=await Promise.all([page.waitForEvent('download'),page.locator('#st-export').click()]);
    await doc.saveAs(path);
    const saved=importScenario(await readFile(path,'utf8'));
    if(depth)assert.equal(saved.workspace.views.find(v=>v.id==='surface').display.geometry[3].ride.occlude,true);
    assert.deepEqual(saved.workspace.views.find(v=>v.id==='surface').display.geometry[1].ride,{mode:'diagram',spanKm:3200,only:true});
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors.slice(0,2),await page?.evaluate(()=>[window.axes,window.sun,window.captions]).catch(()=>{}));
  await page?.screenshot({path:dir+'/ride-guide-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
