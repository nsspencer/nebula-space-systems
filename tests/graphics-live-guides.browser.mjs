import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import * as lib from 'satellite.js';
import {stateAt,satelliteRecord} from '../public/astro.mjs';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/live-guides';
await mkdir(dir,{recursive:true});
const mode=process.env.ORBITAL_EXPORT_GROUP??'earth';
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],l=s=>page.locator(s);
const api=(method,...args)=>page.evaluate(([method,...args])=>orbitalGraphics[method](...args),[method,...args]);
const epoch=Date.now(),elements=Array.from({length:9},(_,i)=>[String(80001+i),'Lark '+(i+1),epoch,15.2,.002,51.5,120+i*3,0,13+i*2,0,0,0,'payload','','LEO',['Test']]);
const state=(r,t)=>stateAt(satelliteRecord(r,lib),t,lib).position;
const gmst=t=>lib.gstime(t/864e5+2440587.5);
const ground=lib.eciToGeodetic(state(elements[0],epoch),gmst(epoch));
const observer={label:'Test station',latitude:ground.latitude*180/Math.PI-5,longitude:ground.longitude*180/Math.PI+4,heightKm:.012};
const normal={latitude:observer.latitude*Math.PI/180,longitude:observer.longitude*Math.PI/180,height:observer.heightKm};
async function image(name,sky=false){
  const [dl]=await Promise.all([page.waitForEvent('download'),page.evaluate(async sky=>{
    const file=await orbitalGraphics.capture({width:sky?760:920,height:sky?760:580,format:'png',fit:sky?'map':'crop',annotations:true});
    const url=URL.createObjectURL(file);
    Object.assign(document.createElement('a'),{href:url,download:'guides.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  },sky)]);
  await dl.saveAs(dir+'/live-guides-'+name+'.png');
}
async function edit(){
  const sky=mode==='sky';
  await l(sky?'#open-appearance':mode==='ride'?'#ride-graphics':'#map-options').click();
  const root=l(sky?'#sky-graphics':'#live-graphics');
  const section=root.locator('summary').filter({hasText:'Vectors & geometry'});
  if(!await section.evaluate(n=>n.parentElement.open))await section.click();
  return {
    add:()=>root.getByText('＋ Add geometry').click(),
    field:key=>root.locator('[name="geo-'+key+'"]').last(),
    close:()=>l(sky?'#appearance-form [type=submit]':'#layer-close').click()
  };
}
async function verify(id,projection,parts){
  const report=await api('inspectGeometry',0);
  assert.equal(report.view,projection);assert.equal(report.recordId,id);
  assert.ok(report.enabled);
  assert.equal(report.primitives.length,parts);
  const expected=lib.eciToEcf(state(elements.find(e=>e[0]===id),report.time),gmst(report.time));
  const [x,y,z]=report.primitives[0].points[0];
  const km=Math.hypot(x-expected.x,y-expected.y,z-expected.z);
  assert.ok(km<1e-6,'origin error in km '+km);
  console.log({id,projection,km});
  return report;
}
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.setViewportSize({width:960,height:640});
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements,objects:{},owners:{},sources:[],offline:true,version:9}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer}}));
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype,arc=proto.arc,stroke=proto.stroke,fill=proto.fillText;
    window.rings=[];window.strokes=[];
    proto.fillText=function(text,x,y,...args){
      if(this.fillStyle==='#fa5cb2'&&text.endsWith(' ms')&&window.rings.length)
        window.rings.at(-1).caption={x,y,width:this.measureText(text).width};
      return fill.call(this,text,x,y,...args);
    };
    proto.arc=function(x,y,r,...args){
      if(this.strokeStyle==='#fa5cb2'&&r>5&&r<20){
        window.rings.push({x,y,r,w:this.canvas.clientWidth,h:this.canvas.clientHeight,t:Date.now()});
        if(window.rings.length>12)window.rings.shift();
      }
      return arc.call(this,x,y,r,...args);
    };
    proto.stroke=function(...args){
      if(this.canvas.classList.contains('of-paths')&&!window.strokes.includes(this.strokeStyle))
        window.strokes.push(this.strokeStyle);
      return stroke.apply(this,args);
    };
  });
  await page.goto(app.url+'/?sat=80001&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  if(mode==='sky'){
    await l('#view-sky').click();await l('#apply-location').click();await l('#sky-dismiss').waitFor();
    const {field,add,close}=await edit();
    await add();await field('color').fill('#fa5cb2');await field('width').fill('2.5');
    const sky=l('#sky-graphics');
    await sky.locator('summary').filter({hasText:'Data effects'}).last().click();
    await sky.getByText('＋ Add effect').click();
    await field('effect-id').selectOption('@live:delay');
    await field('effect-unit').selectOption('ms');
    assert.equal(await field('effect-high').inputValue(),'10');
    await field('effect-effect').selectOption('label');
    await field('when').selectOption('@live:visible');
    await sky.getByText('＋ Add effect').click();
    await field('effect-effect').selectOption('width');
    await field('effect-id').selectOption('@live:elevation');
    await close();
    await page.waitForFunction(()=>window.rings.length>=2);
    const audit=await verify('80001','sky',1);
    const look=lib.ecfToLookAngles(normal,lib.eciToEcf(state(elements[0],audit.time),gmst(audit.time)));
    const ms=look.rangeSat/299.792458;
    assert.equal(audit.primitives[0].text,look.rangeSat.toFixed(2)+' km · '+Number(ms.toPrecision(5))+' ms');
    assert.ok(Math.abs(audit.steps[0].value-ms)<1e-7);
    assert.ok(Math.abs(audit.style.width-(1+4*look.elevation*2/Math.PI))<1e-7);
    await l('.map .sd-bindings').filter({hasText:'Observer elevation'}).waitFor({state:'attached'});
    console.log({display:audit.primitives[0].text,width:audit.style.width});
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Lark pass',orbitalGraphics.status(),['geometry']));
    await writeFile(dir+'/Lark-pass.display.json',JSON.stringify(preset,null,2));
    await api('styleSky',{legendVisible:false});
    await image('sky',true);
    const [download,stats]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
      const frames=[],width=660,height=660,fps=5;
      const movie=await orbitalGraphics.capture({format:'webm',duration:50,step:-2.5,fps,width,height,fit:'map'},{progress:(i,n,t)=>{
        if(i>0)frames[i-1].ring=window.rings.at(-1);
        if(i<n)frames.push({t});
      }});
      const url=URL.createObjectURL(movie),video=document.createElement('video');
      video.muted=true;
      Object.assign(document.createElement('a'),{href:url,download:'Lark-pass.webm'}).click();
      const c=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
      try{
        await new Promise((res,rej)=>{video.onloadeddata=res;video.onerror=()=>rej(Error(video.error.message));video.src=url;});
        for(const [i,frame] of frames.entries()){
          await new Promise((res,rej)=>{video.onseeked=res;video.onerror=()=>rej(Error(video.error.message));video.currentTime=(i+.25)/fps;});
          c.drawImage(video,0,0);
          const {x,y,w,h,caption}=frame.ring,k=width/Math.min(w,h);
          const ink=(left,top,a,b)=>{
            const rgba=c.getImageData(width/2+(left-w/2)*k,height/2+(top-h/2)*k,a*k,b*k).data;
            let count=0,sig=0;
            for(let j=0;j<rgba.length;j+=4)if(rgba[j]>105&&rgba[j]>rgba[j+1]+40&&rgba[j+2]>rgba[j+1]+12){
              count++;sig=(31*sig+j)|0;
            }
            return [count,sig];
          };
          frame.rimInk=ink(x-10,y-10,20,20)[0];
          if(caption)[frame.textInk,frame.signature]=ink(caption.x,caption.y-7,caption.width,14);
        }
        return {frames,bytes:movie.size,duration:video.duration};
      }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
    })]);
    await download.saveAs(dir+'/Lark-pass.webm');
    assert.equal(stats.frames.length,21);
    assert.equal(stats.frames.at(-1).t-stats.frames[0].t,-50000);
    assert.ok(stats.bytes>2000);
    let worst=0;
    for(const {t,ring:{x,y,w,h,r:outer,caption}} of stats.frames){
      const {azimuth,elevation}=lib.ecfToLookAngles(normal,lib.eciToEcf(state(elements[0],t),gmst(t)));
      const scale=Math.max(.85,Math.min(1.25,Math.min(w,h)/660));
      const r=(Math.min(w,h)/2-39*scale)*(1-elevation*2/Math.PI);
      assert.ok(caption,'Missing link caption');
      for(const edge of [caption.x,caption.x+caption.width])
        assert.ok(Math.hypot(edge-w/2,Math.abs(caption.y-h/2)+7)<Math.min(w,h)/2-39*scale);
      worst=Math.max(worst,Math.hypot(x-w/2-r*Math.sin(azimuth),y-h/2+r*Math.cos(azimuth)));
      assert.ok(Math.abs(outer-(6.5+4*elevation/Math.PI))<1e-7);
    }
    const unique=new Set(stats.frames.map(f=>f.signature)).size;
    const rim=Math.min(...stats.frames.map(f=>f.rimInk)),text=Math.min(...stats.frames.map(f=>f.textInk));
    console.log({frames:stats.frames.length,bytes:stats.bytes,worst,duration:stats.duration,unique,rim,text});
    assert.ok(Math.abs(stats.duration-4.2)<.01&&unique===21&&rim>10&&text>20);
    assert.ok(worst<.05);
  }else{
    if(mode==='ride'){await l('#globe-fly').click();await l('#ride-graphics').waitFor();}
    const {field,add,close}=await edit();
    await add();await field('frame').selectOption('VNB');await field('km').fill('900');
    if(mode==='ride'){
      await field('ride').selectOption('diagram');await field('span').fill('3100');
    }
    await add();await field('kind').selectOption('vector');await field('source').selectOption('@sun');
    await field('color').fill('#ffd073');await field('km').fill('2200');
    if(mode==='ride')await field('ride').selectOption('diagram');
    await close();
    await page.waitForFunction(()=>window.strokes.includes('#ffd073'));
    const audit=await verify('80001',mode==='ride'?'ride':'globe',3);
    if(mode==='ride'){
      assert.equal(audit.primitives[0].spanKm,3100);
      await image('ride');
      const ui=await edit();
      await l('#live-graphics [name=geo-frame]').first().selectOption('model');
      await ui.close();
      await l('#orbit-attitude-button').click();
      await l('#attitude-control').selectOption('solar');
      await page.keyboard.press('Escape');
      const angle=()=>page.evaluate(async()=>{
        const a=await orbitalGraphics.inspectGeometry(0);
        const b=await orbitalGraphics.inspectGeometry(1,{time:a.time});
        const unit=({points:[p,q]})=>{
          const v=p.map((x,i)=>q[i]-x);return v.map(x=>x/Math.hypot(...v));
        };
        const y=unit(a.primitives[1]),sun=unit(b.primitives[0]);
        const degrees=Math.acos(Math.min(1,y.reduce((s,x,i)=>s+x*sun[i],0)))*180/Math.PI;
        return {frame:a.style.frame,degrees};
      });
      const until=Date.now()+12000;
      let alignment=await angle();
      while(alignment.degrees>=.03&&Date.now()<until){
        await page.evaluate(()=>new Promise(requestAnimationFrame));alignment=await angle();
      }
      console.log('Model +Y to Sun',alignment);
      assert.equal(alignment.frame,'model');
      assert.ok(alignment.degrees<.03);
      await assert.rejects(api('inspectGeometry',0,{time:audit.time-10000}),/displayed ride frame/);
      await image('model');
    }else{
      await image('globe');
      const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Lark axes',orbitalGraphics.status(),['geometry']));
      await writeFile(dir+'/Lark.display.json',JSON.stringify(preset,null,2));
      await l('#globe-find').click();await l('#globe-query').fill('80002');
      await l('#globe-results button').filter({hasText:/80002/}).first().click();
      await page.waitForFunction(()=>document.querySelector('#globe-fly')?.textContent.includes('Lark 2')||
        document.querySelector('#orbit-name')?.textContent.includes('Lark 2'));
      await verify('80002','globe',3);
      await l('#world-view').click();await l('#world-map').waitFor();
      assert.equal((await api('status')).display.geometry?.length??0,0);
      await api('applyDisplayPreset',preset);
      await verify('80002','map',3);await image('map');
      await page.reload({waitUntil:'domcontentloaded'});await globeReady(page);
      assert.equal((await api('status')).display.geometry[0].frame,'VNB');
    }
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors.slice(0,2),await page?.evaluate(()=>[window.strokes?.slice(0,8),window.rings?.length,document.querySelector('#live-graphics')?.dataset.error]).catch(()=>{}));
  await page?.screenshot({path:dir+'/live-guides-error-'+mode+'.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await app.close();}
