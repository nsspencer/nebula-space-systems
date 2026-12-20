import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-depth';
await mkdir(dir,{recursive:true});
const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
const errors=[];
async function checkDepthMovie(page){
  const [file,frames]=await Promise.all([page.waitForEvent('download',{timeout:45000}),page.evaluate(async()=>{
    const width=690,height=450,fps=5,times=[];
    const movie=await orbitalGraphics.capture({format:'webm',width,height,annotations:false,
      step:2,duration:12,fps},{progress:(i,n,t)=>{if(i<n)times.push(t);}});
    const url=URL.createObjectURL(movie),v=document.createElement('video'),out=[];
    v.muted=true;
    v.style.cssText='position:fixed;top:0;left:0;width:8px;height:8px;pointer-events:none';
    document.body.append(v);
    const c=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
    try{
      Object.assign(document.createElement('a'),{href:url,download:'ride-depth.webm'}).click();
      for(let i=0;i<times.length;i++){
        // A seek can finish before the compositor has presented the new frame.
        const media=await new Promise((resolve,reject)=>{
          const timeout=setTimeout(()=>{v.cancelVideoFrameCallback(token);reject(Error('Missing frame '+i));},4000);
          let token=v.requestVideoFrameCallback(function read(_now,m){
            if(m.mediaTime<i/fps-.0001){token=v.requestVideoFrameCallback(read);return;}
            clearTimeout(timeout);resolve(m.mediaTime);
          });
          if(i===0)v.src=url;
          else v.currentTime=(i+.25)/fps;
        });
        c.drawImage(v,0,0);
        const d=c.getImageData(0,0,width,height).data;
        let ink=0,center=0;
        for(let j=0;j<d.length;j+=4){
          if(d[j]<140||d[j+1]>95||d[j+2]<140)continue;
          ink++;
          if(Math.hypot(j/4%width-width/2,Math.floor(j/4/width)-height/2)<4)center++;
        }
        out.push({media,dt:times[i]-times[0],ink,center});
      }
      return out;
    }finally{v.remove();URL.revokeObjectURL(url);}
  })]);
  await file.saveAs(dir+'/ride-depth.webm');
  console.log('Presented frames',frames);
  assert.equal(frames.length,7);
  for(const [i,f] of frames.entries()){
    assert.ok(Math.abs(f.media-i/5)<.0001);
    assert.equal(f.dt,2000*i);
    assert.ok(f.ink>100);
    assert.equal(f.center,0);
  }
}
let browser,page;
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource'))errors.push(m.text().slice(0,1200));});
  if(process.env.ORBITAL_EXPORT_GROUP==='box'){
    await page.setViewportSize({width:1200,height:720});
    await page.route('**/depth-test',r=>r.fulfill({contentType:'text/html',body:'<style>body{margin:0}</style><script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>'}));
    await page.goto(app.url+'/depth-test');
    const res=await page.evaluate(async()=>{
      const THREE=await import('three'),{rideDepthLayer}=await import('/orbit-objects.mjs');
      const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,logarithmicDepthBuffer:true});
      const w=1200,h=720;
      renderer.setSize(w,h);document.body.append(renderer.domElement);
      const camera=new THREE.PerspectiveCamera(60,w/h,.45,2600);
      camera.position.z=50;
      const model=new THREE.Scene();
      model.add(new THREE.Mesh(new THREE.BoxGeometry(20,20,10),new THREE.MeshBasicMaterial({color:0x394964})));
      const batch=rideDepthLayer(renderer,model,camera);
      const ctx=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true});
      const guide={color:'#ff20ee',opacity:100,width:5};
      renderer.render(model,camera);
      batch.begin(w,h);
      const rows=[{y:280,a:25,b:25},{y:320,a:25,b:100},{y:370,a:70,b:70},{y:420,a:3e7,b:3e7}];
      for(const {y,a,b} of rows){
        const start={x:100,y,metres:a},end={x:1100,y,metres:b};
        batch.line(start,end,guide);
        batch.line(start,end,guide,true);
      }
      batch.draw();
      const scan=()=>rows.map(({y,a,b})=>{
        const data=ctx.getImageData(0,y,w,1).data;
        const holes=[];
        for(let x=105;x<1090;x++)if(data[4*x]<160||data[4*x+1]>100||data[4*x+2]<150)holes.push(x);
        return {y,a,b,n:holes.length,first:holes.at(0),last:holes.at(-1),alpha:data[3]};
      });
      ctx.drawImage(renderer.domElement,0,0);
      const scene=scan();
      ctx.clearRect(0,0,w,h);batch.transparent(ctx);
      const overlay=scan();
      batch.release();
      return {scene,overlay};
    });
    console.log('Depth intervals',JSON.stringify(res));
    await page.screenshot({path:dir+'/ride-depth-box.png'});
    const half=360/Math.tan(Math.PI/6)*10/45;
    for(const [name,rows] of Object.entries(res))for(const {y,a,b,n,first,last,alpha} of rows){
      assert.equal(alpha,name==='scene'?255:0);
      if(y===280){assert.equal(n,0);continue;}
      const start=y===320?100+1000*(1/45-1/a)/(1/b-1/a):600-half;
      assert.ok(Math.abs(first+.5-start)<=1&&Math.abs(last+.5-(600+half))<=1,JSON.stringify({name,first,last,start}));
      assert.equal(n,last-first+1);
    }
  }else{
    await page.setViewportSize({width:920,height:600});
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[['83111','Horizon',Date.now(),14.7,.001,50,40,0,20,0,0,0,'payload','','LEO',['Test']]],objects:{},owners:{},sources:[],offline:true,version:1}}));
    const click=id=>page.locator('#'+id).click();
    const form=page.locator('#live-graphics');
    const field=key=>form.locator('[name=geo-'+key+']').last();
    const api=(method,...args)=>page.evaluate(([key,...a])=>orbitalGraphics[key](...a),[method,...args]);
    await page.goto(app.url+'/?sat=83111&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
    await globeReady(page);await click('globe-fly');await page.locator('#ride-graphics').waitFor();
    await click('orbit-custom-rate');await page.getByRole('button',{name:'Pause here',exact:true}).click();
    await click('ride-graphics');
    await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
    await form.getByText('＋ Add geometry').click();
    await field('kind').selectOption('polyline');
    await field('frame').selectOption('model');
    await field('vertices').fill('0 0 0\n0.1 0 0\n0 0 0\n0 0.1 0\n0 0 0\n0 0 0.1');
    await field('color').fill('#fc00ed');await field('width').fill('6');
    await field('opacity').fill('100');await field('label').uncheck();
    await field('ride').selectOption('diagram');assert.equal(await field('occlude').isVisible(),false);
    await field('ride').selectOption('scene');await field('occlude').uncheck();
    await click('layer-close');
    async function capture(name,background){
      const [file,stats]=await Promise.all([page.waitForEvent('download'),page.evaluate(async background=>{
        const b=await orbitalGraphics.capture({format:'png',width:1380,height:900,annotations:false,background});
        const pic=await createImageBitmap(b),ctx=new OffscreenCanvas(pic.width,pic.height).getContext('2d');
        ctx.drawImage(pic,0,0);pic.close();
        const {width:w,height:h}=ctx.canvas;
        const d=ctx.getImageData(0,0,w,h).data;
        let ink=0,center=0,opaque=0;
        for(let i=0;i<d.length;i+=4){
          if(d[i+3]>100)opaque++;
          if(d[i]<175||d[i+1]>75||d[i+2]<145||d[i+3]<100)continue;
          ink++;
          if(Math.hypot(i/4%w-w/2,Math.floor(i/4/w)-h/2)<9)center++;
        }
        const url=URL.createObjectURL(b);
        Object.assign(document.createElement('a'),{href:url,download:'capture.png'}).click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
        return {center,ink,opaque};
      },background)]);
      await file.saveAs(dir+'/ride-depth-'+name+'.png');
      console.log(name,stats);return stats;
    }
    const video=process.env.ORBITAL_EXPORT_GROUP==='movie';
    const before=video?null:await capture('overlay','scene');
    await click('ride-graphics');await field('occlude').check();
    await field('occlude').evaluate(n=>n.scrollIntoView({block:'center'}));
    if(!video)await page.screenshot({path:dir+'/ride-depth-editor.png'});
    await click('layer-close');
    const audit=await api('inspectGeometry',0);
    assert.equal(audit.primitives[0].occlude,true);
    if(video)await checkDepthMovie(page);
    else{
      const after=await capture('model','scene');
      const png=await capture('alpha','transparent');
      assert.ok(before.center>35&&after.center===0&&png.center===0);
      assert.ok(after.ink>200&&png.ink>200&&png.opaque<40000);
      assert.ok(Math.abs(after.ink-png.ink)<after.ink*.1);
    }
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Horizon',orbitalGraphics.status(),['geometry']));
    if(!video)await writeFile(dir+'/Horizon-depth.display.json',JSON.stringify(preset,null,2));
    await api('styleLive',{geometry:[]});await api('applyDisplayPreset',preset);
    assert.equal((await api('inspectGeometry',0)).style.ride.occlude,true);
  }
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors.slice(0,3));await page?.screenshot({path:dir+'/depth-error.png'}).catch(()=>{});throw error;
}finally{await browser?.close();await app.close();}
