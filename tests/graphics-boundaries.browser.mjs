import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import * as sat from 'satellite.js';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {start as serve} from '../server.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-boundaries';
await mkdir(dir,{recursive:true});
const mode=process.env.ORBITAL_EXPORT_GROUP??'studio';
const app=await serve({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],l=s=>page.locator(s),click=id=>l('#'+id).click();
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const shot=s=>page.screenshot({path:dir+'/Sundial-'+s+'.png'});
const api=(name,...args)=>page.evaluate(([name,args])=>orbitalGraphics[name](...args),[name,args]);
const fill=async(form,spec)=>{for(const [k,v] of Object.entries(spec))await l(form+' [name="'+k+'"]').fill(String(v));};
const epoch=Date.UTC(2027,3,9),hour=3600000;
const start=epoch+1800123,end=epoch+8100456;
const iso=t=>new Date(t).toISOString();
const radius=6378.137+20200,n=Math.sqrt(398600.4418/radius**3),period=2000*Math.PI/n;
const angular=x=>x*Math.PI/180;
let worstTime=0,worstMeters=0,checked=0;
const saved=[];
function subpoint(t){
  const node=angular(22),inc=angular(55),u=angular(45)+n*(t-epoch)/1000;
  const x=radius*Math.cos(u),y=radius*Math.sin(u)*Math.cos(inc);
  const p={x:x*Math.cos(node)-y*Math.sin(node),y:x*Math.sin(node)+y*Math.cos(node),z:radius*Math.sin(u)*Math.sin(inc)};
  return sat.eciToGeodetic(p,sat.gstime(t/864e5+2440587.5));
}
function verify(r,t,times=[start,end,t-.5*hour,t+.25*period]){
  assert.equal(r.time,t);assert.equal(r.partial,false);
  assert.equal(r.groups.length,times.length);
  const expected=times.map((time,i)=>({time,label:i%2?'End':'Start'})).sort((a,b)=>a.time-b.time);
  for(const [i,g] of r.groups.entries()){
    const e=g.closest;assert.equal(e.label,expected[i].label);
    assert.equal(g.count,1);assert.match(g.caption,/Z$/);
    const delta=Math.abs(e.time-expected[i].time);
    worstTime=Math.max(worstTime,delta);assert.ok(delta<.01,'Time difference (ms) '+delta);
    const gnd=subpoint(e.time);
    const err=Math.hypot(angular(e.latitude)-gnd.latitude,
      Math.atan2(Math.sin(angular(e.longitude)-gnd.longitude),Math.cos(angular(e.longitude)-gnd.longitude))*Math.cos(gnd.latitude))*6378137;
    worstMeters=Math.max(worstMeters,err);assert.ok(err<.1,'Ground error (m) '+err);checked++;
  }
  saved.push(r);
}
async function at(t,comparison,times){
  if(comparison===undefined)await l('#st-time').evaluate((el,t)=>{el.value=t;el.dispatchEvent(new Event('input',{bubbles:true}));},t);
  else await api('styleComparison',comparison,{mode:'fixed',time:t});
  const r=await page.evaluate(async([comparison,time])=>{
    const signal=AbortSignal.timeout(8000);
    while(!signal.aborted){
      const r=await orbitalGraphics.pathEvents({comparison,includeStatus:true,waitForRender:true,signal});
      if(r.time===time&&!r.partial)return r;
    }
    throw Error('Unfinished path');
  },[comparison,t]);
  verify(r,t,times);return r;
}
async function capture(label){
  const [file]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const blob=await orbitalGraphics.capture({format:'png',width:1120,height:600,fit:'map',annotations:true});
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:'Sundial.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  })]);
  await file.saveAs(dir+'/Sundial-'+label+'.png');
}
async function renderMovie(){
  const width=896,height=504,fps=12;
  const expected=Array.from({length:82},(_,i)=>{
    const time=epoch+4*hour+360000*Math.min(i,81-i);
    return {time,markers:[start,end,time-.5*hour,time+.25*period].map(t=>{
      const {latitude,longitude}=subpoint(t);
      return [Math.floor(width*(.5+longitude/(2*Math.PI))),Math.floor(height/2-width*latitude/(2*Math.PI))];
    })};
  });
  const [file,data]=await Promise.all([page.waitForEvent('download',{timeout:75000}),page.evaluate(async({width,height,fps,expected})=>{
    const times=[],shot={name:'Forward',duration:14400,step:360,frameCount:41};
    const b=await orbitalGraphics.capture({format:'webm',width,height,fps,fit:'map',annotations:true,
      shots:[shot,{...shot,name:'Reverse',step:-360,offset:14400}]},{onFrame:({time})=>times.push(time)});
    const url=URL.createObjectURL(b),video=document.createElement('video');video.muted=true;
    Object.assign(document.createElement('a'),{href:url,download:'Sundial.webm'}).click();
    try{
      await new Promise((ok,bad)=>{video.onloadeddata=ok;video.onerror=bad;video.src=url;});
      const ctx=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
      const rows=[];
      for(const [i,e] of expected.entries()){
        await new Promise((ok,bad)=>{video.onseeked=ok;video.onerror=bad;video.currentTime=(i+.25)/fps;});
        ctx.drawImage(video,0,0);
        const d=ctx.getImageData(0,0,width,height).data;
        const pixels=e.markers.map(([x,y],k)=>{
          let ink=0;
          for(let j=y-3;j<=y+3;j++)for(let col=x-3;col<=x+3;col++){
            const p=4*(j*width+(col+width)%width);
            const r=d[p],g=d[p+1],b=d[p+2];
            if(k<2?r>170&&r>g+25&&g>b+25:b>165&&g>150&&b>r+37&&g>r+27)ink++;
          }
          return ink;
        });
        rows.push({...e,rendered:times[i],pixels});
      }
      return {frames:times.length,duration:video.duration,rows};
    }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
  },{width,height,fps,expected})]);
  await file.saveAs(dir+'/Sundial.webm');await writeFile(dir+'/Sundial-frames.json',JSON.stringify(data,null,2));
  const minimum=Math.min(...data.rows.flatMap(r=>r.pixels));
  console.log('Decoded',data.frames,'Duration',data.duration,'Minimum matching pixels in 7x7',minimum);
  assert.equal(data.frames,82);assert.ok(Math.abs(data.duration-82/fps)<.002);
  assert.ok(data.rows.every(r=>r.time===r.rendered));assert.ok(minimum>=8);
  assert.equal((await api('status')).time,epoch+4*hour);
}
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1070,height:670});page.setDefaultTimeout(9500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  if(mode==='studio'){
    await fill('#st-create',{name:'Sundial · navigation arcs',epoch:'2027-04-09T00:00',start:'2027-04-09T00:00',end:'2027-04-10T00:00'});
    await l('#st-create [type=submit]').click();
    await click('st-insert');await click('st-vehicle');
    await l('#mission [name=sourceType]').selectOption('circular');await l('#mission [name=propagator]').selectOption('two-body');
    await fill('#mission',{vehicleName:'Sundial',perigeeKm:20200,inclination:55,raan:22,anomaly:45});
    await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
    await click('st-views');await click('st-add-map');await fill('#st-window',{name:'Arc windows'});
    const form=l('#st-window');
    await button(form,'Add window').click();await l('#world-map').waitFor();await click('st-views');
    await form.locator('summary').filter({hasText:'Propagated paths'}).first().click();
    const field=k=>form.locator('[name=path-'+k+']').last();
    for(const fixed of [true,false]){
      await button(form,'＋ Add path').click();
      const option=field('target').locator('option').filter({hasText:'Sundial'}).first();
      await field('target').selectOption(await option.getAttribute('value'));
      if(fixed){
        await field('units').selectOption('scenario');
        assert.ok(await field('past').isHidden()&&await field('future').isHidden());
        await field('units').selectOption('utc');
        await button(form,'Use viewer time').first().click();
        assert.equal(Date.parse(await field('startUTC').inputValue()+'Z'),epoch);
        await field('startUTC').fill(iso(start).slice(0,-1));await field('endUTC').fill(iso(end).slice(0,-1));
      }else{
        await field('units').selectOption('minutes');await field('futureUnits').selectOption('orbits');
        await field('past').fill('30');await field('future').fill('0.25');
      }
      await field('stepSeconds').fill('60');
      const estimate=form.locator('.of-path-estimate').last();
      assert.ok((await estimate.textContent()).includes(fixed?'~106 steps':'~210 steps'),await estimate.textContent());
      await form.locator('.of-path-edges').last().evaluate(el=>el.scrollIntoView({block:'center'}));
      await shot(fixed?'interval':'duration');
      await field('pastColor').fill(fixed?'#ffac5b':'#70edff');await field('futureColor').fill(fixed?'#ffac5b':'#81f6b6');
      await field('width').fill('3');await field('fade').fill('0');await field('dash').selectOption(fixed?'solid':'dashed');
      await field('endpoints').check();await field('eventLabels').selectOption('utc');
      await field('eventColor').fill(fixed?'#ffac5b':'#70edff');await field('eventRadius').fill('4');
    }
    const previous=await form.elementHandle();
    await button(form,'Apply view').click();await page.waitForFunction(el=>!el.isConnected,previous);
    await at(epoch+4*hour);await capture('early');
    await at(epoch+8*hour);await capture('late');
    const frame=await at(epoch+5*hour);await shot('workspace');
    const bounds=await l('#world-map').boundingBox(),point=frame.groups.find(g=>g.closest.time===end).closest;
    await page.keyboard.down('Shift');await page.mouse.click(bounds.x+point.x,bounds.y+point.y);await page.keyboard.up('Shift');
    const pop=page.getByRole('dialog',{name:'Path event details'});
    assert.match(await pop.innerText(),/Path end/);
    assert.match(await pop.innerText(),/02:15:00\.456 UTC/);await shot('inspector');
    await button(pop,'Pause at event').click();await page.waitForFunction(time=>orbitalGraphics.status().time===time,end);
    await at(epoch+5*hour);
    await click('st-files');await l('#st-inspect input[type=checkbox]').check();
    const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
    await file.saveAs(dir+'/Sundial.json');
  }else{
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
    await chooser.setFiles(dir+'/Sundial.json');await l('#world-map').waitFor();await at(epoch+5*hour);
    if(mode==='movie'){
      await at(epoch+4*hour);await renderMovie();
    }else{
    const {display,camera}=await api('status');assert.equal(display.paths.length,2);
    const pane=await api('openComparison',{source:'map',camera,display,mode:'fixed',time:epoch+6*hour,fps:6});
    await at(epoch+7*hour,pane.index);
    const spec={...display.paths[1],units:'scenario',futureUnits:'hours',future:1};
    await api('styleComparison',pane.index,{display:{paths:[spec]}});
    await at(epoch+3*hour,pane.index,[epoch,epoch+4*hour]);
    await at(epoch+6*hour,pane.index,[epoch,epoch+7*hour]);
    assert.equal((await api('status')).time,epoch+5*hour);
    await shot('comparison');
    }
  }
  await writeFile(dir+'/Sundial-'+mode+'.json',JSON.stringify(saved,null,2));
  console.log({period,checked,worstTime,worstMeters});assert.deepEqual(errors,[]);
}catch(e){
  console.log(errors.slice(0,3),await page?.locator('#st-status,.sd-notice').allTextContents());
  await shot('error').catch(()=>{});throw e;
}finally{await browser?.close();await app.close();}
