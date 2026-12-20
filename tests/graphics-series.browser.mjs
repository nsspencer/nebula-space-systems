import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import * as lib from 'satellite.js';
import {stateAt,satelliteRecord} from '../public/astro.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-series';
await mkdir(dir,{recursive:true});
const mode=process.env.ORBITAL_EXPORT_GROUP??'studio',reopen=mode!=='studio';
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],l=s=>page.locator(s),click=id=>l('#'+id).click();
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const shot=name=>page.screenshot({path:dir+'/Duet-'+name+'.png'});
const api=(name,...args)=>page.evaluate(([name,args])=>orbitalGraphics[name](...args),[name,args]);
const input=fileURLToPath(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url));
const p=JSON.parse(await readFile(input,'utf8')).project;
const ids=['3000000403','3000000491'];
const tracks=ids.map(id=>satelliteRecord(p.records.find(row=>row[0]===id),lib));
const sites=['west','east'].map(id=>{
  const n=p.targets.find(o=>o.id===id);
  return {latitude:n.latitude*Math.PI/180,longitude:n.longitude*Math.PI/180,height:n.heightKm};
});
let checks=0,worst=0;
function verify(report){
  const lines=report.blocks[0].series;
  assert.deepEqual(lines.map(x=>x.name),['Arc · West','Arc · East','Marlin · East']);
  for(const [i,row] of lines.entries()){
    assert.equal(row.unit,'ms');assert.equal(row.pending,false);
    if(['movie','recovery'].includes(mode))assert.ok(!row.data&&row.samples===91);
    else{
      assert.equal(row.samples,row.data.length);
      if(mode!=='playback'){
        assert.ok(row.samples>=90);assert.equal(row.data[0][0],p.start);assert.equal(row.data.at(-1)[0],p.end);
      }
    }
    for(const [t,val] of [[report.time,row.value],...row.data??[]]){
      const q=stateAt(tracks[i===2?1:0],t,lib).position;
      const expected=lib.ecfToLookAngles(sites[i?1:0],lib.eciToEcf(q,lib.gstime(t/864e5+2440587.5))).rangeSat/299.792458;
      assert.ok(Number.isFinite(val));
      worst=Math.max(worst,Math.abs(val-expected));checks++;
      assert.ok(Math.abs(val-expected)<1e-7,'Mismatch '+[i,t,val,expected]);
    }
  }
  return lines;
}
async function reportAt(time,comparison){
  if(comparison===undefined){
    await l('#st-time').evaluate((n,t)=>{n.value=t;n.dispatchEvent(new Event('input',{bubbles:true}));},time);
  }else await api('styleComparison',comparison,{mode:'fixed',time});
  const r=await page.evaluate(async({comparison,time})=>{
    const signal=AbortSignal.timeout(9000);
    while(!signal.aborted){
      const r=await orbitalGraphics.readouts({comparison,waitForRender:true,samples:true,signal});
      if(r.time===time&&r.blocks[0]?.series?.every(s=>!s.pending))return r;
    }
    throw Error('Missing plot');
  },{time,comparison});
  verify(r);return r;
}
async function png(comparison){
  const [file,result]=await Promise.all([page.waitForEvent('download'),page.evaluate(async comparison=>{
    const settings={width:960,height:600,format:'png',fit:'contain',annotations:true,panelPlacement:'frame'};
    const g=orbitalGraphics;
    const b=await(comparison===undefined?g.capture(settings):g.captureComparison(comparison,settings));
    const url=URL.createObjectURL(b);
    Object.assign(document.createElement('a'),{href:url,download:'Series.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
    const image=await createImageBitmap(b),ctx=new OffscreenCanvas(960,600).getContext('2d');
    ctx.drawImage(image,0,0);image.close();
    const data=ctx.getImageData(0,0,960,600).data;
    const counts=[0,0,0];
    for(let i=0;i<data.length;i+=4){
      const r=data[i],g=data[i+1],b=data[i+2];
      if(r>210&&g>115&&g<200&&b<100)counts[0]++;
      if(r<110&&g>210&&b>200)counts[1]++;
      if(r>210&&g<145&&b>180)counts[2]++;
    }
    return counts;
  },comparison)]);
  await file.saveAs(dir+'/Duet-'+mode+'.png');
  console.log('Export ink',result);assert.ok(result.every(n=>n>15));
}
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1096,height:705});page.setDefaultTimeout(11000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
  await chooser.setFiles(reopen?dir+'/Duet.json':input);
  if(!reopen){await globeReady(page);await l('button[data-view="surface"]').click();}
  await l('#world-map').waitFor();
  const form=l('#st-window');
  const field=k=>form.locator('[name="'+k+'"]').first();
  const openText=async()=>{
    await click('st-views');
    const summary=form.locator('summary').filter({hasText:'On-screen text'}).first();
    if(!await summary.evaluate(n=>n.parentElement.open))await summary.click();
  };
  if(!reopen){
    await openText();await field('legendVisible').uncheck();
    await field('blockText').fill('ONE-WAY DELAY    /    {clock} UTC');
    await field('blockAnchor').selectOption('bottom-left');await field('blockInk').fill('#ffac4c');
    await field('blockPrecision').fill('4');await field('blockSize').fill('13');await field('blockBackground').fill('86');
    await form.locator('summary').filter({hasText:'Layout & content'}).first().click();
    await field('panel-kind').selectOption('trend');await field('panel-source').selectOption('value:survey-light-time');
    await field('panel-unit').selectOption('ms');await field('panel-sampling').selectOption('scenario');
    await field('panel-width').fill('278');await field('panel-plotHeight').fill('106');
    await field('panel-sampleSeconds').fill('2');
    const add=button(form,'＋ Add plot line');
    for(const i of [1,2]){
      await add.click();
      const row=form.locator('.of-series-list > div').last();
      const pick=key=>row.locator('[name="series-'+key+'"]');
      assert.equal(await pick('source').locator('option[value="speed"]').count(),0);
      await pick('name').fill(i===1?'Arc · East':'Marlin · East');
      await pick('ink').fill(i===1?'#41f6ed':'#ff66db');
      await pick('pattern').selectOption(i===1?'solid':'dashed');
      if(i===2)await pick('subject').selectOption('sat:'+ids[1]);
      await row.locator('summary').filter({hasText:'Line inputs'}).click();
      await pick('input-point:west').selectOption('point:east');
      if(i===2)await pick('input-sat:'+ids[0]).selectOption('@member');
    }
    await field('panel-seriesName').fill('Arc · West');
    await add.click();await button(form,'Remove line').last().click();
    await button(form,'Move line up').last().click();
    assert.equal(await field('series-name').inputValue(),'Marlin · East');
    await button(form,'Move line down').first().click();
    await form.locator('.of-series-list > div').last().evaluate(n=>n.scrollIntoView({block:'center'}));
    await shot('editor');
    const previous=await form.elementHandle();
    await button(form,'Apply view').click();
    await page.waitForFunction(old=>!old.isConnected,previous);
  }
  if(mode==='playback'){
    await openText();
    await form.locator('summary').filter({hasText:'Layout & content'}).first().click();
    await field('panel-sampling').selectOption('playback');
    await field('panel-seconds').fill('140');
    const previous=await form.elementHandle();
    await button(form,'Apply view').click();await page.waitForFunction(old=>!old.isConnected,previous);
    for(const history of [[0],[0,60],[0,60,120],[120,70],[120,70,20],[120,70,20],[120,70,20,0],[0,133],[133,180]]){
      const r=await reportAt(p.start+history.at(-1)*1000);
      for(const row of r.blocks[0].series)assert.deepEqual(row.data.map(d=>(d[0]-p.start)/1000),history);
      if(history.at(-1)===0&&history.length>1)await shot('reverse');
    }
  }else if(['movie','recovery'].includes(mode)){
    await page.evaluate(()=>orbitalGraphics.readouts({waitForRender:true}));
    const [file,data]=await Promise.all([page.waitForEvent('download',{timeout:75000}),page.evaluate(async resume=>{
      const frames=[],pixels=[],cursor=[],fps=12,width=960,height=600;
      const first={name:'Outbound',duration:180,step:5,frameCount:37,offset:0};
      const settings={format:'webm',width,height,fps,fit:'contain',annotations:true,
        panelPlacement:'frame',shots:[first,{...first,name:'Return',offset:180,step:-5}]};
      const hooks={onFrame:({time,readouts})=>frames.push({time,readouts})};
      let b,checkpoint=0;
      if(!resume)b=await orbitalGraphics.capture(settings,hooks);
      else{
        const {saveMovie,removeMovie}=await import('/display.mjs');
        const abort=new AbortController();
        let id;
        try{
          await orbitalGraphics.capture(settings,{...hooks,recovery:true,signal:abort.signal,onCheckpoint:r=>{
            id=r.id;checkpoint=r.count;if(r.count===42)abort.abort();
          }}).then(()=>{throw Error('Expected cancellation');},e=>{if(e.name!=='AbortError')throw e;});
          if(checkpoint!==42)throw Error('Interrupted at '+checkpoint);
          frames.length=checkpoint;
          await orbitalGraphics.capture({},{...hooks,recovery:id});
          b=await saveMovie(id);
        }finally{if(id)await removeMovie(id);}
      }
      const url=URL.createObjectURL(b),video=document.createElement('video');video.muted=true;
      Object.assign(document.createElement('a'),{href:url,download:'Duet.webm'}).click();
      try{
        await new Promise((ok,bad)=>{video.onloadeddata=ok;video.onerror=bad;video.src=url;});
        const ctx=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
        for(let i=0;i<frames.length;i++){
          await new Promise((ok,bad)=>{video.onseeked=ok;video.onerror=bad;video.currentTime=(i+.25)/fps;});
          ctx.drawImage(video,0,0);
          const d=ctx.getImageData(0,300,420,300).data;
          let amber=0,aqua=0,pink=0;
          for(let j=0;j<d.length;j+=4){
            const r=d[j],g=d[j+1],b=d[j+2];
            if(r>165&&r>g+28&&g>b+24)amber++;
            if(g>155&&b>145&&r<g-55)aqua++;
            if(r>154&&b>130&&r>g+40&&b>g+27)pink++;
          }
          pixels.push([amber,aqua,pink]);
          // Scan the fixed export's plot box, excluding titles, axes and keys.
          // Compression can remove chroma from the thin vertical cursor.
          let best=-1,x=-1;
          for(let col=20;col<=247;col++){
            let score=0;
            for(let y=425;y<=496;y++){
              const q=((y-300)*420+col)*4;
              if(d[q]>71&&d[q]>d[q+2]-3)score++;
            }
            if(score>best){best=score;x=col;}
          }
          cursor.push({x,score:best});
        }
        return {frames,pixels,cursor,checkpoint};
      }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
    },mode==='recovery')]);
    const stem=dir+(mode==='movie'?'/Duet':'/Duet-resumed');
    await file.saveAs(stem+'.webm');
    await writeFile(stem+'-frames.json',JSON.stringify(data,null,2));
    assert.equal(data.frames.length,74);
    console.log('Minimum decoded ink counts', [0,1,2].map(i=>Math.min(...data.pixels.map(r=>r[i]))));
    const deltas=data.cursor.map(({x},i)=>Math.abs(x-(22+223*Math.min(i,73-i)/36)));
    console.log('Worst cursor displacement px',Math.max(...deltas),'checkpoint',data.checkpoint);
    for(const [i,f] of data.frames.entries()){
      assert.equal(f.time,p.start+5000*Math.min(i,73-i));
      assert.equal(f.readouts.time,f.time);
      verify(f.readouts);
      assert.ok(deltas[i]<=2,'Cursor drift at frame '+i);
      assert.ok(data.pixels[i].every(n=>n>15));
    }
    assert.equal((await api('status')).time,p.start);
  }else{
  const baseline=await reportAt(p.start);
  const middle=await reportAt(p.start+34211);
  console.log('Cursor',middle.time,middle.blocks[0].series.map(s=>s.value));
  await reportAt(p.end);
  const again=await reportAt(p.start);
  assert.deepEqual(again.blocks[0].series,baseline.blocks[0].series);
  if(reopen){
    const pane=await api('openComparison',{source:'saved',viewId:'surface',mode:'fixed',time:p.start+60000,fps:5,
      layers:{track:false},display:{paths:[]}});
    const at=await reportAt(p.start+34211,pane.index);
    assert.deepEqual(at.blocks[0].series,middle.blocks[0].series);
    assert.equal((await api('readouts')).time,p.start);
    if(mode==='detached'){
      const [child]=await Promise.all([page.context().waitForEvent('page'),button(l('.sd-scene'),'Detach').click()]);
      child.on('pageerror',e=>errors.push(e.message));await child.setViewportSize({width:780,height:580});
      await child.locator('.sd-scene>.of-readouts .bottom-left canvas').waitFor();
      assert.equal((await api('comparisons'))[pane.index].detached,true);
      const separate=await reportAt(p.start+125012,pane.index);
      assert.equal((await api('readouts')).time,p.start);
      const lines=await child.locator('.of-plot-line').allTextContents();
      for(const [i,line] of separate.blocks[0].series.entries()){
        assert.ok(lines[i].includes(line.name)&&lines[i].includes(line.value.toFixed(4)));
      }
      await child.screenshot({path:dir+'/Duet-window.png'});
      await png(pane.index);
      await child.close();
      await l('.sd-scene .of-plot-line').first().waitFor();
      const docked=await reportAt(p.start+125012,pane.index);
      assert.deepEqual(docked.blocks[0].series,separate.blocks[0].series);
    }else{await png(pane.index);await shot('paired');}
    const b=(await api('status')).display.blocks[0];
    await api('styleComparison',pane.index,{display:{blocks:[{...b,panel:{...b.panel,series:[{...b.panel.series[0],inputMap:{}}]}}]}});
    const result=await api('readouts',{comparison:pane.index,samples:true,waitForRender:true});
    const [a,other]=result.blocks[0].series;
    assert.deepEqual(a.data,other.data);
    await api('closeComparison',pane.index);
  }else{
    await writeFile(dir+'/Duet-samples.json',JSON.stringify(middle,null,2));
    const compact=await api('readouts');assert.ok(compact.blocks[0].series.every(row=>!row.data));
    await png();await shot('map');
    await openText();await button(form,'Inspect readouts…').click();
    const dialog=page.getByRole('dialog',{name:'Readout inspector'});
    const [csv]=await Promise.all([page.waitForEvent('download'),button(dialog,'Export plot CSV').click()]);
    await csv.saveAs(dir+'/Duet.csv');await shot('inspector');
    assert.equal(await readFile(dir+'/Duet.csv','utf8'),await api('plotCSV',baseline,0));
    await button(dialog,'Close').click();await page.keyboard.press('Escape');
    await click('st-files');await l('#st-inspect input[type=checkbox]').check();
    const [saved]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
    await saved.saveAs(dir+'/Duet.json');
  }
  }
  console.log('Checked samples and cursors',checks,'worst ms',worst);assert.deepEqual(errors,[]);
}catch(e){
  console.log(errors.slice(0,3),await page?.locator('#st-status,.sd-notice').allTextContents());
  await shot('error').catch(()=>{});throw e;
}finally{await browser?.close();await app.close();}
