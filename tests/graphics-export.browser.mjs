import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-export';
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  const group=process.env.ORBITAL_EXPORT_GROUP||'all';
  assert.ok(['all','globe','ride','studio'].includes(group));
  const compact=process.env.ORBITAL_EARTH_MEMORY==='compact';
  if(compact)await page.setViewportSize(group==='studio'?{width:1120,height:860}:{width:1200,height:760});
  const url=query=>app.url+'/?'+query+'&graphicsApi=1'+(compact?'&earthMemory=compact':'');
  console.log('Presentation workflow',group,compact?'compact':'default');
  page.setDefaultTimeout(18000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error'&&!e.text().startsWith('Failed to load resource'))errors.push(e.text());});
  const l=s=>page.locator(s),form=l('#st-window'),live=l('#live-graphics');
  const section=(box,label)=>box.locator('summary').filter({hasText:label}).click();
  const setting=(box,key)=>box.locator('[name=output-'+key+']');
  async function capture(host,name){
    const [file]=await Promise.all([page.waitForEvent('download',{timeout:55000}),host.getByText('Export viewer',{exact:true}).click()]);
    await file.saveAs(dir+'/'+name);
    const data=await readFile(dir+'/'+name);
    console.log(name,data.length);
    return data;
  }
  if(group!=='studio'){
  await page.goto(url('sat=25544'),{waitUntil:'domcontentloaded'});await globeReady(page);
  if(group!=='ride'){
  await l('#map-options').click();
  await section(live,'On-screen text');
  await live.getByText('＋ Add text').click();
  await live.locator('[name=blockText]').fill('{name}   /   {clock} UTC\n{altitude|1} km');
  await section(live,'On-screen text');
  await section(live,'Presentation & export');
  const png=await capture(live,'globe.png');
  assert.equal(png.readUInt32BE(16),1920);assert.equal(png.readUInt32BE(20),1080);
  await setting(live,'background').selectOption('transparent');
  const overlay=await capture(live,'overlay.png');
  assert.ok(overlay.length<png.length);
  const api=await page.evaluate(async()=>{
    const g=window.orbitalGraphics;
    g.styleLive({paths:[{target:'@selected',past:0.25,future:0.5}]});
    const blob=await g.capture({format:'png',width:640,height:360});
    const out=await createImageBitmap(blob);
    return [g.status().display.paths[0].future,out.width,out.height];
  });
  assert.deepEqual(api,[.5,640,360]);
  await l('#layer-close').click();
  }
  if(group!=='globe'){
  await l('#globe-fly').click();await l('#ride-graphics').click();
  await section(live,'Motion trails & markers');
  await live.locator('[name=trailSeconds]').fill('135');
  if(!await live.locator('[name=blockText]').isVisible()&&!await live.locator('summary').filter({hasText:'On-screen text'}).evaluate(n=>n.parentNode.open))await section(live,'On-screen text');
  await live.getByText('＋ Add text').click();
  await live.locator('[name=blockText]').fill('{name}  /  {altitude|1} km');
  await l('.of-readouts').getByText(/ISS.*km/).first().waitFor();
  if(!await setting(live,'format').isVisible())await section(live,'Presentation & export');
  await setting(live,'width').fill('1280');await setting(live,'height').fill('720');
  await capture(live,'ride.png');
  assert.equal(await page.evaluate(()=>window.orbitalGraphics.status().display.trailSeconds),135);
  }
  }
  if(group==='all'||group==='studio'){
  await page.goto(url('studio=aurora'),{waitUntil:'domcontentloaded'});
  await globeReady(page);
  await l('#st-views').click({timeout:45000});
  await l('#st-add-map').click();
  await section(form,'On-screen text');await form.getByText('＋ Add text').click();
  await form.locator('[name=blockText]').fill('AURORA    /    {clock} UTC\nElevation   {value:elevation|2}°');
  await section(form,'Propagated paths');await form.getByText('＋ Add path').click();
  await form.locator('[name=path-target]').selectOption('fleet');
  await form.locator('[name=path-future]').fill('1.25');
  await form.locator('[name=path-gradient]').check();
  await form.getByRole('button',{name:'Add window',exact:true}).click();
  await l('#world-map').waitFor();await l('.of-paths').waitFor();
  await section(form,'Presentation & export');
  const before=await l('#st-time').inputValue();
  await setting(form,'format').selectOption('webm');
  await setting(form,'fit').selectOption('map');
  await setting(form,'width').fill('960');await setting(form,'height').fill('540');
  await setting(form,'fps').fill('12');await setting(form,'step').fill('12');
  await setting(form,'duration').fill('564');
  await form.getByText('Export viewer',{exact:true}).click();
  await form.getByText('Cancel export',{exact:true}).click();
  await form.getByText('Export canceled.',{exact:true}).waitFor();
  assert.equal(await l('#st-time').inputValue(),before);
  assert.equal(await page.evaluate(()=>window.orbitalGraphics.status().time),Number(before));
  // Record text bounds at the compositor's own final transform. A label
  // that fits the full Studio viewport may collide after the map is fitted.
  await page.evaluate(()=>{
    const proto=CanvasRenderingContext2D.prototype,paint=proto.fillText;
    const audit=window.exportAudit={frames:0,stationLabels:0,collisions:0,first:'',last:''};
    let names=[];
    proto.fillText=function(text,x,y,...args){
      if(this.canvas.width===960&&this.canvas.height===540&&!this.canvas.isConnected){
        const p=this.getTransform(),w=this.measureText(text).width;
        const box={left:x*p.a+p.e,right:(x+w)*p.a+p.e,y:y*p.d+p.f};
        if(/^Aurora 0|^(North Atlantic|South Pacific|Indian Ocean)$/.test(text)){
          names.push(box);
          if(text==='North Atlantic')audit.stationLabels++;
        }
        if(text.startsWith('AURORA')){
          audit.frames++;
          if(!audit.first)audit.first=text;
          audit.last=text;
          if(names.some(r=>r.right>box.left&&r.left<box.right&&Math.abs(r.y-box.y)<10*p.d))audit.collisions++;
          names=[];
        }
      }
      return paint.call(this,text,x,y,...args);
    };
  });
  const video=await capture(form,'aurora.webm');
  assert.equal(video.readUInt32BE(0),0x1a45dfa3);
  assert.equal(await l('#st-time').inputValue(),before);
  assert.equal(await page.evaluate(()=>window.orbitalGraphics.status().time),Number(before));
  const audit=await page.evaluate(()=>window.exportAudit);
  console.log('Compositor',audit);
  const source=await page.evaluateHandle(()=>{
    const input=document.createElement('input');input.type='file';input.hidden=true;
    document.body.append(input);return input;
  });
  await source.setInputFiles(dir+'/aurora.webm');
  const rendered=await source.evaluate(async input=>{
    const v=document.createElement('video');v.muted=true;
    v.src=URL.createObjectURL(input.files[0]);
    await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=()=>reject(Error(v.error.message));});
    const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;
    const ctx=c.getContext('2d');ctx.drawImage(v,0,0);
    const a=ctx.getImageData(0,0,c.width,c.height).data;v.currentTime=3.96;
    await new Promise((resolve,reject)=>{v.onseeked=resolve;v.onerror=()=>reject(Error(v.error.message));});
    ctx.drawImage(v,0,0);
    const b=ctx.getImageData(0,0,c.width,c.height).data;
    const result={image:c.toDataURL().split(",")[1],duration:v.duration,w:v.videoWidth,h:v.videoHeight,changed:b.some((value,i)=>a[i]!==value)};
    URL.revokeObjectURL(v.src);v.removeAttribute('src');v.load();input.remove();return result;
  });
  await writeFile(dir+'/movie-frame.png',Buffer.from(rendered.image,'base64'));delete rendered.image;
  console.log(rendered);
  assert.deepEqual(rendered,{duration:4,w:960,h:540,changed:true});
  assert.equal(audit.frames,48);
  assert.match(audit.first,/00:00:00/);
  assert.match(audit.last,/00:09:24/);
  assert.ok(audit.stationLabels>0);
  assert.equal(audit.collisions,0);
  }
  assert.deepEqual(errors,[]);
}catch(e){console.error(errors);if(page)await page.screenshot({path:dir+'/export-error.png'});throw e;}
finally{await browser?.close();await app.close();}
