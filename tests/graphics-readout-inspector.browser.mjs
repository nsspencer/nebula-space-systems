import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-readout-inspector';
await mkdir(dir,{recursive:true});
const file=fileURLToPath(new URL('../output/Graphics-manager/verification/Estuary.json',import.meta.url));
const {project:p}=JSON.parse(await readFile(file,'utf8'));
const arc='sat:3000000403',surface=p.workspace.views.find(v=>v.id==='surface');
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
const api=(key,...args)=>page.evaluate(([method,...args])=>orbitalGraphics[method](...args),[key,...args]);
const shot=name=>page.screenshot({path:dir+'/Estuary-review-'+name+'.png'});
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:966,height:642});page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await chooser.setFiles(file);await page.locator('#world-map').waitFor();
  await api('openComparison',{source:'saved',viewId:'surface',mode:'offset',offsetSeconds:20,
    name:'East handover',fps:6,display:{legendVisible:false}});
  const compare=()=>api('readouts',{comparison:0,diagnostics:true,waitForRender:true});
  const inspect=async(dt,state,accent)=>{
    const t=p.start+dt;
    await page.locator('#st-time').evaluate((s,t)=>{s.value=t;s.dispatchEvent(new Event('input',{bubbles:true}));},t);
    const main=await api('readouts',{diagnostics:true,waitForRender:true}),r=await compare(),d=r.diagnostics[0];
    assert.equal(r.time,t+20000);
    assert.equal(d.state,state);assert.equal(d.accent.state,accent);
    assert.equal(d.visibility.shared,false);assert.deepEqual(d.visibility.inputs,{});
    assert.deepEqual(d.accent.inputs,{'point:west':'point:east'});
    const step=(await api('inspectMarker',arc,{comparison:0})).steps.find(s=>s.target==='survey'&&s.effect==='color');
    const line=(await api('inspectGeometry',surface.display.geometry.length-1,{comparison:0})).steps[0];
    assert.equal(step.gate,line.gate);assert.equal(step.gate,dt>=14211);
    if(d.visible){
      assert.equal(d.ink,step.gate?'#ffd040':'#e3f6ff');
      assert.equal(d.text,r.blocks[0].text);
    }else assert.equal(d.text,null);
    console.log(JSON.stringify({dt,actual:main.time-p.start,main:main.diagnostics[0].accent.state,comparison:d.accent.state,state}));
    assert.equal(main.time,t);
    assert.equal(main.diagnostics[0].accent.state,dt===100000?'skipped':dt>=34211?'true':'false');
    return d;
  };
  await inspect(0,'visible','false');
  await assert.rejects(api('readouts',{diagnostics:1}),/true or false/);
  assert.equal(await page.evaluate(async()=>{
    const ctrl=new AbortController();
    const pending=orbitalGraphics.readouts({waitForRender:true,signal:ctrl.signal});
    ctrl.abort();try{await pending;}catch(e){return e.name;}
  }),'AbortError');
  await inspect(14210,'visible','false');
  await inspect(14211,'visible','true');
  assert.equal((await api('readouts',{diagnostics:true})).diagnostics[0].accent.state,'false');
  const button=(host,name)=>host.getByRole('button',{name,exact:true}).last().click();
  await button(page,'Comparison settings');
  const group=page.locator('summary').filter({hasText:'On-screen text'}).last();
  if(!await group.evaluate(n=>n.parentNode.open))await group.click();
  await button(page,'Inspect readouts…');
  const dialog=page.getByRole('dialog',{name:'Readout inspector'});
  await dialog.waitFor();await shot('inspector');
  assert.match(await dialog.innerText(),/East terminal/);
  await button(dialog,'Hidden only');assert.match(await dialog.innerText(),/No matching panels/);
  await button(dialog,'Hidden only');
  await dialog.getByRole('searchbox').fill('point:east');
  assert.equal(await dialog.locator('article').count(),1);
  await button(dialog,'Refresh');
  const [report]=await Promise.all([page.waitForEvent('download'),button(dialog,'Export JSON')]);
  await report.saveAs(dir+'/Estuary-review.json');
  assert.deepEqual(JSON.parse(await readFile(dir+'/Estuary-review.json','utf8')),await compare());
  await button(dialog,'Close');
  await page.locator('summary').filter({hasText:'Presentation & export'}).last().click();
  await page.locator('summary').filter({hasText:'Frame preview'}).last().click();
  const preview=page.locator('.of-preview').last(),number=preview.getByRole('textbox',{name:'Frame number'});
  await number.fill('41');await number.press('Enter');
  await preview.locator('canvas').waitFor();
  await button(preview,'Inspect frame readouts…');
  await dialog.waitFor();assert.match(await dialog.innerText(),/Visibility condition false/);
  await shot('frame-inspector');
  const [snapshot]=await Promise.all([page.waitForEvent('download'),button(dialog,'Export JSON')]);
  await snapshot.saveAs(dir+'/Estuary-review-frame.json');
  const frame=JSON.parse(await readFile(dir+'/Estuary-review-frame.json','utf8'));
  assert.equal(frame.index,40);assert.equal(frame.time,p.start+114211);
  assert.equal(frame.readouts.diagnostics[0].accent.state,'skipped');
  assert.equal(frame.time,frame.readouts.time);
  await button(dialog,'Close');await button(page,'Cancel');
  await inspect(100000,'outside','skipped');
  await inspect(0,'visible','false');
  await shot('compare');
  const [download,data]=await Promise.all([page.waitForEvent('download',{timeout:60000}),page.evaluate(async()=>{
    const width=396,height=512,fps=4,times=[],states=[];
    const g=orbitalGraphics;
    const movie=await g.captureComparison(0,{format:'webm',width,height,fit:'contain',fps,duration:120,step:20,shots:[],annotations:true},
      {progress:(i,n,t)=>{if(i<n)times.push(t);},async onFrame({index,frames,time,readouts}){
        if(index!==states.length||time!==readouts.time||frames!==7)throw Error('Unexpected movie readout sample');
        await new Promise(done=>setTimeout(done,5));
        const d=readouts.diagnostics[0];states.push([d.state,d.ink]);
      }});
    const url=URL.createObjectURL(movie),v=document.createElement('video');v.muted=true;
    Object.assign(document.createElement('a'),{download:'Review.webm',href:url}).click();
    try{
      const canvas=Object.assign(document.createElement('canvas'),{width,height});
      const c=canvas.getContext('2d',{willReadFrequently:true}),counts=[],frames={};
      await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=()=>reject(Error(v.error.message));v.src=url;});
      for(let i=0;i<7;i++){
        await new Promise((resolve,reject)=>{v.onseeked=resolve;v.onerror=()=>reject(Error(v.error.message));v.currentTime=(i+.25)/fps;});
        c.drawImage(v,0,0);
        if([0,2,6].includes(i))frames[i]=canvas.toDataURL().split(',')[1];
        const pixels=c.getImageData(0,0,width,height).data;
        let gold=0,white=0;
        for(let a=0;a<pixels.length;a+=4){
          const r=pixels[a],g=pixels[a+1],b=pixels[a+2];
          if(r>168&&g>132&&g-b>57&&r-b>92)gold++;
          if(r>156&&g>174&&b>182&&b>=r)white++;
        }
        counts.push({gold,white});
      }
      return {times,counts,states:await Promise.all(states),duration:v.duration,frames,restored:g.status().time};
    }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
  })]);
  await download.saveAs(dir+'/Estuary-review.webm');
  const {frames,...info}=data;
  for(const [i,bytes] of Object.entries(frames))await writeFile(dir+'/Estuary-review-'+i+'.png',Buffer.from(bytes,'base64'));
  console.log(JSON.stringify(info));
  assert.equal(info.restored,p.start);
  assert.ok(Math.abs(info.duration-1.75)<.001);
  assert.deepEqual(info.times,Array.from({length:7},(_,i)=>p.start+(i+1)*20000));
  assert.ok(info.counts[0].white>1000&&info.counts[0].gold<500);
  assert.ok(info.counts.slice(1,4).every(x=>x.gold>1000&&x.white<500));
  assert.ok(info.counts.slice(4).every(x=>x.white+x.gold<750));
  assert.deepEqual(info.states,info.times.map((t,i)=>i<4?['visible',i?'#ffd040':'#e3f6ff']:['outside',null]));
  assert.equal((await compare()).time,p.start+20000);
  await button(page,'Comparison settings');
  if(!await group.evaluate(n=>n.parentNode.open))await group.click();
  await page.locator('[name=panelCenterReserve]').last().fill('26');
  await page.locator('[name=blockText]').last().fill('{clock} UTC\nEast  {value:elevation|2}°\nWest  ≥ 45°\nGold if East ≥ 45°');
  await button(page,'Apply');
  await page.locator('[name=panelCenterReserve]').last().waitFor({state:'hidden'});
  const centered=await inspect(40000,'visible','true');
  console.log('Panel scale',centered.scale);
  assert.ok(centered.scale<1);
  const [centerFile,protectedFrame]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    let report;
    const blob=await orbitalGraphics.captureComparison(0,{format:'png',offset:0,shots:[],width:396,height:512,
      fit:'contain',annotations:true,panelPlacement:'frame'},{onFrame:r=>{report=r;}});
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{download:'Centered.png',href:url}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);return report;
  })]);
  await centerFile.saveAs(dir+'/Estuary-review-center.png');
  assert.equal(protectedFrame.time,p.start+60000);
  assert.equal(protectedFrame.readouts.diagnostics[0].ink,'#ffd040');
  console.log('Export scale',protectedFrame.readouts.diagnostics[0].scale);
  assert.ok(protectedFrame.readouts.diagnostics[0].scale<1);
  await inspect(0,'visible','false');
  const [video,recording]=await Promise.all([page.waitForEvent('download',{timeout:60000}),page.evaluate(async()=>{
    const g=orbitalGraphics,frames=[],[view]=await g.comparisons();
    const preset=g.displayPresets.create('Estuary · clear center',view,['annotations']);
    const settings={format:'webm',width:600,height:768,fit:'contain',fps:12,quality:94,shots:[],
      duration:120,step:2,offset:0,panelPlacement:'frame',annotations:true};
    const blob=await g.captureComparison(0,settings,{onFrame:f=>frames.push(f)});
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{download:'Estuary.webm',href:url}).click();
    const video=document.createElement('video');video.muted=true;
    const canvas=Object.assign(document.createElement('canvas'),{width:settings.width,height:settings.height});
    const c=canvas.getContext('2d',{willReadFrequently:true}),checks=[];
    let example;
    try{
      await new Promise((resolve,reject)=>{video.onloadeddata=resolve;video.onerror=()=>reject(Error(video.error.message));video.src=url;});
      for(const {index} of frames){
        await new Promise((resolve,reject)=>{video.onseeked=resolve;video.onerror=()=>reject(Error(video.error.message));video.currentTime=(index+.25)/settings.fps;});
        c.drawImage(video,0,0);
        if(index===20)example=canvas.toDataURL().split(',')[1];
        const pixels=c.getImageData(0,490,440,278).data;
        let gold=0,white=0;
        for(let a=0;a<pixels.length;a+=4){
          const r=pixels[a],g=pixels[a+1],b=pixels[a+2];
          if(r>168&&g>132&&g-b>57&&r-b>92)gold++;
          if(r>156&&g>174&&b>182&&b>=r)white++;
        }
        checks.push({gold,white});
      }
      return {frames,preset,settings,checks,example,duration:video.duration};
    }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
  })]);
  await video.saveAs(dir+'/Estuary-center.webm');
  assert.equal(recording.preset.display.panelCenterReserve,26);
  assert.equal(recording.frames.length,61);
  assert.ok(Math.abs(recording.duration-61/12)<.001);
  await writeFile(dir+'/Estuary-center-frame.png',Buffer.from(recording.example,'base64'));
  const states={};
  for(const [i,r] of recording.frames.entries()){
    const dt=20+i*2,d=r.readouts.diagnostics[0];
    assert.equal(r.index,i);assert.equal(r.time,p.start+dt*1000);
    assert.equal(r.time,r.readouts.time);
    assert.equal(d.ink,dt<34.211?'#e3f6ff':dt<92.5?'#ffd040':null);
    const {gold,white}=recording.checks[i];
    const ink=white>1000?'#e3f6ff':gold>1000?'#ffd040':null;
    assert.equal(ink,d.ink,JSON.stringify({i,gold,white}));
    states[ink??'hidden']=(states[ink??'hidden']??0)+1;
  }
  console.log('Decoded',states);
  await writeFile(dir+'/Estuary-center.display.json',JSON.stringify(recording.preset,null,2));
  await writeFile(dir+'/Estuary-center.frames.json',JSON.stringify({settings:recording.settings,frames:recording.frames},null,2));
  console.log('Recorded',recording.frames.length,'frames with the center reserved');
  await api('closeComparison',0);
  const still=await page.evaluate(async()=>{
    let frame;
    const blob=await orbitalGraphics.capture({width:384,height:240,format:'png',offset:60,shots:[],annotations:true},
      {onFrame:r=>{frame=r;}});
    return {time:frame.time,read:frame.readouts.time,ink:frame.readouts.diagnostics[0].ink,size:blob.size};
  });
  console.log('Main frame',still);
  assert.equal(still.time,p.start+60000);assert.equal(still.read,still.time);
  assert.equal(still.ink,'#ffd040');assert.ok(still.size>1000);
  assert.equal((await api('readouts',{waitForRender:true})).time,p.start);
  assert.deepEqual(errors,[]);
}catch(e){
  console.log(errors.slice(0,3));await shot('error').catch(()=>{});throw e;
}finally{await browser?.close();await server.close();}
