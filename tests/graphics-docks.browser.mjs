import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-docks';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
function listen(p){
  p.setDefaultTimeout(13000);
  p.on('pageerror',e=>errors.push(e.stack??e.message));
  p.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource'))errors.push(m.text());});
}
const boxes=hud=>hud.evaluate(root=>{
  const rect=n=>{const {x,y,width,height}=n.getBoundingClientRect();return {x,y,width,height};};
  return [rect(root),...[...root.children].filter(n=>n.tagName==='DIV').map(rect)];
});
async function skyReview(){
  const api=(method,...args)=>page.evaluate(([method,...args])=>orbitalGraphics[method](...args),[method,...args]);
  const {time,display:{blocks}}=await api('status');
  await api('openComparison',{source:'sky',observer:'point:west',mode:'fixed',time,fps:4,
    layers:{track:false,labels:true},display:{paths:[],blocks,legendVisible:false,panelGap:12}});
  const [child]=await Promise.all([page.context().waitForEvent('page'),page.locator('.sd-scene').getByRole('button',{name:'Detach',exact:true}).click()]);
  listen(child);
  const h=child.locator('.sd-scene > .of-readouts');
  const check=async(a,b)=>{
    await h.locator('.top-left small').filter({hasText:a+' ms'}).waitFor();
    await h.locator('.top-right small').filter({hasText:b+' ms'}).waitFor();
  };
  await child.setViewportSize({width:322,height:670});
  await check('1.89','3.08');
  const arrange=async wide=>child.waitForFunction(wide=>{
    const root=document.querySelector('.sd-scene > .of-readouts');
    const a=root.querySelector('.top-left').getBoundingClientRect(),b=root.querySelector('.top-right').getBoundingClientRect();
    return a.width&&b.width&&(wide?b.left-a.right>=11&&b.top===a.top:b.top-a.bottom>=11);
  },wide);
  await arrange(false);
  console.log('Narrow sky',await boxes(h));
  await child.screenshot({path:dir+'/docks-sky.png'});
  await child.setViewportSize({width:560,height:430});await arrange(true);
  await api('styleComparison',0,{mode:'fixed',time:time+180000});
  await check('4.13','2.47');
  await child.setViewportSize({width:322,height:670});await arrange(false);
  const [file,report]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const width=320,height=600;
    const movie=await orbitalGraphics.captureComparison(0,{format:'webm',width,height,fps:4,duration:180,step:-60,
      fit:'crop',panelPlacement:'frame',panelMargin:4,annotations:true,shots:[]});
    const url=URL.createObjectURL(movie),v=document.createElement('video');v.muted=true;
    Object.assign(document.createElement('a'),{href:url,download:'sky.webm'}).click();
    try{
      const canvas=Object.assign(document.createElement('canvas'),{width,height});
      const c=canvas.getContext('2d',{willReadFrequently:true}),counts=[];
      await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=()=>reject(Error(v.error.message));v.src=url;});
      if(Math.abs(v.duration-1)>.001||!Number.isFinite(v.duration))throw Error('Expected four frames at 4 fps.');
      for(let i=0;i<4;i++){
        await new Promise((resolve,reject)=>{v.onseeked=resolve;v.onerror=()=>reject(Error(v.error.message));v.currentTime=(i+.25)/4;});
        c.drawImage(v,0,0);
        const data=c.getImageData(0,0,width,height).data;
        const ink=[0,0],hash=[0,0];
        for(let j=0;j<data.length;j+=4){
          const y=Math.floor(j/4/width);
          const p=y<180?0:1;
          if(y>=180&&y<420)continue;
          if(!p?data[j]>160&&data[j]-data[j+2]>55:data[j+1]>158&&data[j+2]>145&&data[j+1]-data[j]>40){
            ink[p]++;hash[p]=(hash[p]*33+j)|0;
          }
        }
        counts.push({ink,hash});
      }
      return {counts,png:canvas.toDataURL().split(',')[1]};
    }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
  })]);
  await file.saveAs(dir+'/docks-sky.webm');
  await writeFile(dir+'/docks-decoded.png',Buffer.from(report.png,'base64'));
  console.log('Reverse playback',report.counts);
  for(const i of [0,1]){
    assert.ok(report.counts.every(row=>row.ink[i]>35));
    assert.equal(new Set(report.counts.map(row=>row.hash[i])).size,4);
  }
  await check('4.13','2.47');
  assert.equal((await api('comparisons'))[0].time,time+180000);
  assert.equal((await api('status')).time,time);
  const crowded=[...blocks,
    {text:'{clock}',anchor:'top-center'},
    {text:'East · {value:elevation|1}°',anchor:'bottom-left',inputMap:{'point:west':'point:east'}},
    {text:'Survey · {observer}',anchor:'bottom-center'},
    {text:'Arc · {value:survey-light-time|6} {unit:survey-light-time}',anchor:'bottom-right'}];
  const setDisplay=display=>api('styleComparison',0,{display});
  const overlaps=([root,...cards])=>cards.some((a,i)=>a.x<root.x-.1||a.y<root.y-.1||
    a.x+a.width>root.x+root.width+.1||a.y+a.height>root.y+root.height+.1||
    cards.slice(i+1).some(b=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height));
  await child.setViewportSize({width:322,height:460});
  await setDisplay({blocks:crowded,avoidPanels:false});
  await h.locator('.bottom-right').waitFor();
  assert.equal(await h.evaluate(n=>n.classList.contains('of-pack')),false);
  await setDisplay({avoidPanels:true,clearPanelCenter:false});
  await child.waitForFunction(()=>document.querySelector('.sd-scene .of-readouts .top-right')?.dockScale<1);
  await check('4.13','2.47');
  const small=await boxes(h);
  console.log('Scaled six stacks',small);
  assert.equal(small.length,7);
  assert.equal(overlaps(small),false);
  await child.screenshot({path:dir+'/docks-crowded.png'});
  const [pngFile]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const blob=await orbitalGraphics.captureComparison(0,{format:'png',width:400,height:800,fit:'crop',panelPlacement:'frame',annotations:true});
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:'six.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  })]);
  await pngFile.saveAs(dir+'/docks-six.png');
  await check('4.13','2.47');
  assert.deepEqual(await boxes(h),small);
  await child.setViewportSize({width:640,height:520});
  await child.waitForFunction(()=>document.querySelector('.sd-scene .of-readouts .top-right')?.dockScale===1);
  assert.equal(overlaps(await boxes(h)),false);
  await api('closeComparison',0);
  assert.equal((await api('comparisons')).length,0);
}
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  listen(page);
  await page.setViewportSize({width:920,height:590});
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  const reopen=process.env.ORBITAL_EXPORT_GROUP==='reopen';
  await chooser.setFiles(reopen?dir+'/Survey-switch.json':fileURLToPath(new URL('../output/Graphics-manager/verification/Survey-east.json',import.meta.url)));
  await page.locator('#world-map').waitFor();
  const hud=page.locator('#studio > .of-readouts');
  await hud.locator('.top-left small').filter({hasText:'1.89 ms'}).waitFor();
  await hud.locator('.top-right small').filter({hasText:'3.08 ms'}).waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('#studio > .of-readouts :is(.top-left,.top-right) canvas')].filter(c=>c.title.includes('samples')).length===2);
  await page.waitForFunction(()=>!document.querySelector('#studio > .of-readouts').innerText.includes('Sampling'));
  if(reopen){
    for(const [name,ms] of [['Arc',3.081243],['Cinder',3.230306],['Arc',3.081243]]){
      const marker=page.locator('.workspace-markers button[aria-label="'+name+'"]');
      const id=await marker.getAttribute('data-id');
      const button=page.locator('#st-list [data-key="'+id+'"]').first();
      if(await button.isVisible())await button.click();
      else await marker.click({position:{x:4,y:10}});
      const card=hud.locator('.of-floating').filter({hasText:name+'  ·  East'});
      await card.waitFor();
      await card.locator('small').filter({hasText:ms.toFixed(6)+' ms'}).waitFor();
      console.log('Reopened',name,await card.innerText());
    }
  }else if(process.env.ORBITAL_EXPORT_GROUP==='switch')await switchReview(hud);
  else if(['floating','drag'].includes(process.env.ORBITAL_EXPORT_GROUP))await floatingReview(hud);
  else if(process.env.ORBITAL_EXPORT_GROUP==='ride')await rideReview();
  else if(process.env.ORBITAL_EXPORT_GROUP==='sky')await skyReview();
  else await portrait(hud);
  assert.deepEqual(errors,[]);
}catch(error){
  console.log(errors.slice(0,3));
  await page?.screenshot({path:dir+'/docks-error.png'}).catch(()=>{});
  throw error;
}finally{await browser?.close();await server.close();}

async function rideReview(){
  await page.locator('.workspace-markers button[aria-label="Arc"]').click();
  await page.locator('#st-inspect').getByRole('button',{name:/Fly alongside/}).click();
  await page.waitForFunction(()=>orbitalGraphics.status().camera.view==='ride');
  const h=page.locator('#studio > .of-readouts');
  await h.locator('.top-left small').filter({hasText:'1.89 ms'}).waitFor();
  await h.locator('.top-right small').filter({hasText:'3.08 ms'}).waitFor();
  const [area,a,b]=await boxes(h);
  const tree=await page.locator('#st-tree').boundingBox(),inspector=await page.locator('#st-inspect').boundingBox();
  console.log('Ride',area,a,b,'browser and inspector edges',tree.x+tree.width,inspector.x);
  assert.ok(a.x>=tree.x+tree.width&&b.x+b.width<=inspector.x&&a.x+a.width<=b.x);
  const [file,result]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const before=orbitalGraphics.status();
    const blob=await orbitalGraphics.capture({format:'png',width:340,height:560,fit:'crop',panelPlacement:'frame',panelMargin:4,annotations:true});
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:'ride.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    const after=orbitalGraphics.status();
    return [before.time===after.time,after.camera.view,after.display.blocks[1].inputMap];
  })]);
  await file.saveAs(dir+'/docks-ride.png');
  assert.deepEqual(result,[true,'ride',{'point:west':'point:east'}]);
  await page.screenshot({path:dir+'/docks-ride-preview.png'});
}

async function switchReview(hud){
  const lib=await import('satellite.js'),{stateAt,satelliteRecord}=await import('../public/astro.mjs');
  const {importScenario}=await import('../public/scenarios.mjs');
  const project=importScenario(await readFile(new URL('../output/Graphics-manager/verification/Survey-east.json',import.meta.url),'utf8'));
  const station=project.targets.find(p=>p.id==='east');
  const fixed={latitude:station.latitude*Math.PI/180,longitude:station.longitude*Math.PI/180,height:station.heightKm};
  const form=page.locator('#st-window'),field=key=>form.locator('[name="'+key+'"]').last();
  await page.locator('#st-views').click();
  await form.locator('summary').filter({hasText:'On-screen text'}).click();
  await form.getByText('＋ Add text').click();
  await field('blockText').fill('{name}  ·  East\n{utc}');
  await field('blockPrecision').fill('6');
  await form.locator('summary').filter({hasText:'Layout & content'}).last().click();
  await field('panel-object').selectOption('@selected');
  await field('panel-kind').selectOption('gauge');
  await field('panel-source').selectOption('value:survey-light-time');
  await field('panel-unit').selectOption('ms');
  await field('panel-low').fill('1');await field('panel-high').fill('6');
  await field('panel-x').fill('16');await field('panel-y').fill('-24');
  await field('panel-width').fill('238');
  const roles=form.locator('.of-graphic-inputs').filter({hasText:'Readout inputs'}).last();
  await roles.locator('summary').click();
  await roles.locator('[name="block-input-point:west"]').selectOption('point:east');
  await roles.locator('[name="block-input-sat:3000000403"]').selectOption('@member');
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  await page.waitForFunction(()=>orbitalGraphics.status().display.blocks.at(-1)?.panel.object==='@selected');
  await page.keyboard.press('Escape');
  await page.locator('#st-rate').selectOption('1');
  await page.locator('#st-play').click();
  let last=project.start,maxDelayError=0;
  for(const name of ['Arc','Cinder','Marlin','Arc']){
    const record=project.records.find(r=>r[1]===name),orbit=satelliteRecord(record,lib);
    if(last===project.start)await page.locator('.workspace-markers button[aria-label="'+name+'"]').click({position:{x:4,y:10}});
    else await page.locator('#st-list [data-key="sat:'+record[0]+'"]').first().click();
    await hud.locator('.of-floating').filter({hasText:name+'  ·  East'}).waitFor();
    const samples=await page.evaluate(async name=>{
      const rows=[];
      const root=document.querySelector('#studio > .of-readouts');
      for(let i=0;i<40&&rows.length<4;i++){
        await new Promise(resolve=>requestAnimationFrame(resolve));
        const floating=root.querySelector('.of-floating'),line=root.querySelector('.of-leader:not([hidden])');
        const m=document.querySelector('.workspace-markers button[aria-label="'+name+'"]');
        const t=Date.parse(floating.querySelector(':scope > div > div').textContent.split('\n').at(-1));
        if(!line||rows.at(-1)?.t===t)continue;
        const pt=new DOMMatrix(m.style.transform),layer=m.parentElement.getBoundingClientRect(),area=root.getBoundingClientRect();
        const error=Math.hypot(pt.e+layer.left-area.left-parseFloat(line.style.left),pt.f+layer.top-area.top-parseFloat(line.style.top));
        rows.push({name,t,error,value:parseFloat(floating.querySelector('small').innerText)});
      }
      return rows;
    },name);
    for(const {t,value,error} of samples){
      assert.ok(t>last&&error<.1,JSON.stringify({t,last,error,name}));
      const pos=lib.eciToEcf(stateAt(orbit,t,lib).position,lib.gstime(t/864e5+2440587.5));
      const ms=lib.ecfToLookAngles(fixed,pos).rangeSat/299.792458;
      maxDelayError=Math.max(maxDelayError,Math.abs(ms-value));
      assert.ok(Math.abs(ms-value)<.00000051,JSON.stringify({name,t,value,ms}));
      last=t;
    }
    assert.equal(samples.length,4);
    console.log('Selection',name,samples.map(({t,value,error})=>[t-project.start,value,error]));
    if(name==='Cinder')await page.screenshot({path:dir+'/floating-switch.png'});
  }
  await page.locator('#st-play').click();
  console.log('Maximum absolute delay error in ms',maxDelayError);
  await page.locator('#st-time').press('Home');
  await page.waitForFunction(t=>orbitalGraphics.status().time===t,project.start);
  await page.locator('#st-files').click();
  await page.locator('#st-inspect input[type=checkbox]').check();
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#st-export').click()]);
  const path=dir+'/Survey-switch.json';
  await download.saveAs(path);
  const copy=importScenario(await readFile(path,'utf8'));
  const block=copy.workspace.views.find(v=>v.id==='surface').display.blocks.at(-1);
  assert.equal(block.panel.object,'@selected');
  assert.equal(block.panel.source,'value:survey-light-time');
  assert.deepEqual(block.inputMap,{'sat:3000000403':'@member','point:west':'point:east'});
}

async function floatingReview(hud){
  const form=page.locator('#st-window');
  await page.locator('#st-views').click();
  const expand=async label=>form.locator('summary').filter({hasText:label}).click();
  await expand('On-screen text');
  for(const [title,object,x,y,width,color] of [
    ['Survey · {clock}','',0,0,166,'#ffc782'],
    ['Cinder','sat:3000000492',15,-24,94,'#ff7dcb'],
    ['Arc','sat:3000000403',-30,20,70,'#83edff']
  ]){
    await form.getByText('＋ Add text').click();
    const field=key=>form.locator('[name="'+key+'"]').last();
    await field('blockText').fill(title);
    await field('blockInk').fill(color);
    await field('blockBackground').fill('88');
    await form.locator('summary').filter({hasText:'Layout & content'}).last().click();
    await field('panel-free').check();
    if(object)await field('panel-object').selectOption(object);
    for(const [key,value] of Object.entries({x,y,width}))await field('panel-'+key).fill(String(value));
  }
  await expand('Presentation & export');
  await form.locator('[name=output-floatingPlacement]').selectOption('frame');
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  await page.waitForFunction(()=>orbitalGraphics.status().display.capture.floatingPlacement==='frame');
  await page.keyboard.press('Escape');
  await hud.locator('.of-floating').filter({hasText:'Cinder'}).waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('#studio > .of-readouts .of-leader:not([hidden])').length===2);
  const settled=()=>page.waitForFunction(()=>document.querySelector('.of-path-progress').hidden&&
    document.querySelector('.sd-equipment-status').offsetHeight===0&&
    getComputedStyle(document.querySelector('#studio')).getPropertyValue('--sd-equipment-height')==='0px');
  await settled();
  const positions=await boxes(hud);
  if(process.env.ORBITAL_EXPORT_GROUP==='drag'){
    const card=hud.locator('.of-floating').filter({hasText:'Cinder'});
    const before=await card.boundingBox();
    const patch=()=>page.evaluate(()=>orbitalGraphics.status().display.blocks[3].panel);
    const original=await patch();
    const chart=await hud.locator('.top-left canvas').elementHandle();
    const begin=async()=>{
      await page.mouse.move(before.x+15,before.y+16);await page.mouse.down();
      await page.mouse.move(before.x+56,before.y+55,{steps:4});
      const d=await card.evaluate(n=>{
        const root=n.parentNode,area=root.getBoundingClientRect(),box=n.getBoundingClientRect();
        const l=[...root.querySelectorAll('.of-leader:not([hidden])')].find(e=>getComputedStyle(e).backgroundColor==='rgb(255, 125, 203)');
        if(!l)throw Error('Missing Cinder leader or incorrect solid color');
        const x=area.x+parseFloat(l.style.left),y=area.y+parseFloat(l.style.top);
        const theta=parseFloat(l.style.transform.slice(7)),length=parseFloat(l.style.width);
        return Math.hypot(x+Math.cos(theta)*length-Math.max(box.left,Math.min(box.right,x)),
          y+Math.sin(theta)*length-Math.max(box.top,Math.min(box.bottom,y)));
      });
      assert.ok(d<.1,'Leader lost during drag by '+d+' px');
    };
    await begin();await page.keyboard.press('Escape');await page.mouse.up();
    assert.deepEqual(await card.boundingBox(),before);
    assert.deepEqual(await patch(),original);
    await begin();await page.mouse.up();
    const moved=await patch();
    assert.notEqual(moved.x,original.x);
    assert.notEqual(moved.y,original.y);
    await page.waitForFunction(()=>document.activeElement?.classList.contains('of-floating'));
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Alt+ArrowLeft');
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForFunction(()=>document.activeElement?.getBoundingClientRect().width===102);
    const final=await patch(),after=await card.boundingBox();
    assert.ok(Math.abs((final.x-moved.x)*positions[0].width/100-15)<.15);
    assert.equal(final.width,original.width+8);
    assert.equal(final.y,moved.y);
    assert.ok(await chart.evaluate(n=>n.isConnected));
    console.log('Canceled drag restored position. Move and four keys',before,after,'saved',final.x,final.y,final.width);
    await page.screenshot({path:dir+'/floating-drag.png'});
    return;
  }
  await page.screenshot({path:dir+'/floating-preview.png'});
  const run=async(floatingPlacement,format='png')=>{
    const [file,stats]=await Promise.all([page.waitForEvent('download'),page.evaluate(async({floatingPlacement,format})=>{
      const width=336,height=660,proto=CanvasRenderingContext2D.prototype;
      const {fillRect,roundRect,fillText}=proto,frames=[];
      let blob;
      const source=document.querySelector('#orbit-canvas').getBoundingClientRect();
      const k=Math.max(width/source.width,height/source.height);
      const marker=name=>{
        const node=document.querySelector('.workspace-markers button[aria-label="'+name+'"]');
        const m=new DOMMatrix(node.style.transform),layer=node.parentElement.getBoundingClientRect();
        return [(layer.left+m.e-source.left-source.width/2)*k+width/2,(layer.top+m.f-source.top-source.height/2)*k+height/2];
      };
      const outputs=new WeakMap();
      const frame=c=>{
        if(c.canvas.width!==width||c.canvas.height!==height)return;
        const time=orbitalGraphics.status().time;
        let state=outputs.get(c);
        if(!state||state.time!==time){
          state={time,marker:marker('Cinder'),other:marker('Arc'),cards:[],lines:[],text:[]};
          outputs.set(c,state);frames.push(state);
        }
        return state;
      };
      try{
        proto.roundRect=function(x,y,w,h,...args){
          const f=frame(this);
          if(f){const m=this.getTransform();f.cards.push([m.e+m.a*x,m.f+m.d*y,w*m.a,h*m.d]);}
          return roundRect.call(this,x,y,w,h,...args);
        };
        proto.fillRect=function(x,y,w,h){
          if(y===-.5&&h===1){
            const f=frame(this),m=this.getTransform();
            f?.lines.push([this.fillStyle,m.e,m.f,m.e+w*m.a,m.f+w*m.b]);
          }
          return fillRect.call(this,x,y,w,h);
        };
        proto.fillText=function(text,...args){
          if(['#ff7dcb','#83edff','#ffc782'].includes(this.fillStyle))frame(this)?.text.push(text);
          return fillText.call(this,text,...args);
        };
        blob=await orbitalGraphics.capture({format,width,height,fit:'crop',panelPlacement:'frame',panelMargin:4,
          floatingPlacement,annotations:true,shots:[],step:5,duration:15,fps:4,offset:0});
      }finally{Object.assign(proto,{fillRect,roundRect,fillText});}
      const url=URL.createObjectURL(blob);
      if(format==='webm'){
        const video=document.createElement('video');video.muted=true;
        const c=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
        try{
          await new Promise((ok,fail)=>{video.onloadeddata=ok;video.onerror=()=>fail(Error(video.error.message));video.src=url;});
          if(Math.abs(video.duration-1)>.001||!Number.isFinite(video.duration))throw Error('Wrong movie duration');
          for(const [i,f] of frames.entries()){
            await new Promise((ok,fail)=>{video.onseeked=ok;video.onerror=()=>fail(Error(video.error.message));video.currentTime=(i+.3)/4;});
            c.drawImage(video,0,0);
            const data=c.getImageData(0,0,width,height).data;
            const [,x,y,tx,ty]=f.lines.find(([ink])=>ink==='#ff7dcb');
            // Check the decoded line along its length, away from its two
            // endpoints. Allow a pixel of drift for VP8 chroma subsampling.
            f.decodedHits=0;
            for(let j=4;j<24;j++){
              const u=Math.floor(x+(tx-x)*j/28),v=Math.floor(y+(ty-y)*j/28);
              let found=false;
              for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
                const k=4*((v+a)*width+u+b);
                if(data[k]>85&&data[k+2]>95&&data[k]-data[k+1]>8)found=true;
              }
              if(found)f.decodedHits++;
            }
          }
        }finally{video.removeAttribute('src');video.load();}
      }
      Object.assign(document.createElement('a'),{href:url,download:'survey.'+format}).click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      return frames;
    },{floatingPlacement,format})]);
    await file.saveAs(dir+'/floating-'+floatingPlacement+'.'+format);
    return stats;
  };
  const raw=await run('viewer');
  const [still]=await run('frame');
  console.log('Floating crop',JSON.stringify({raw:raw[0],still}));
  assert.ok(raw[0].cards.some(([x,y,w,h])=>x<0||y<0||x+w>336||y+h>660));
  assert.ok(still.other[0]<0);
  assert.deepEqual(still.text,['Survey · 00:00:00','Cinder']);
  const check=f=>{
    const [line]=f.lines.filter(([color])=>color==='#ff7dcb');
    assert.ok(line);
    const [,x,y,tx,ty]=line;
    const miss=Math.hypot(x-f.marker[0],y-f.marker[1]);
    assert.ok(miss<.1,'Leader error '+miss+' px');
    assert.ok(Math.hypot(tx-x,ty-y)>1);
    assert.ok(f.cards.some(([a,b,w,h])=>Math.hypot(tx-Math.max(a,Math.min(x,a+w)),ty-Math.max(b,Math.min(y,b+h)))<.1));
    for(const [i,[a,b,w,h]] of f.cards.entries()){
      assert.ok(a>13&&b>13&&a+w<323&&b+h<647);
      for(const [u,v,r,s] of f.cards.slice(i+1))assert.ok(a+w<=u||u+r<=a||b+h<=v||v+s<=b);
    }
    return miss;
  };
  check(still);
  const frames=await run('auto','webm');
  console.log('Movie [ms, marker x, y, leader error, decoded hits out of 20]',frames.map(f=>[f.time-still.time,...f.marker,check(f),f.decodedHits]));
  assert.equal(frames.length,4);
  assert.deepEqual(frames.map(f=>f.time-still.time),[0,5000,10000,15000]);
  assert.ok(frames.every(f=>f.decodedHits>=14));
  assert.ok(Math.abs(frames[0].marker[0]-frames[3].marker[0])>1);
  assert.equal((await page.evaluate(()=>orbitalGraphics.status().time)),still.time);
  await settled();
  await page.waitForFunction(()=>document.querySelector('#studio > .of-readouts .of-floating').innerText.includes('00:00:00'));
  assert.deepEqual(await boxes(hud),positions);
}

async function portrait(hud){
  const preview=await boxes(hud);
  console.log('Preview',preview);
  assert.ok(preview[1].x+preview[1].width<=preview[2].x);
  await page.screenshot({path:dir+'/docks-preview.png'});
  const stats=await page.evaluate(async()=>{
    const time=orbitalGraphics.status().time;
    const proto=CanvasRenderingContext2D.prototype,{fillText,drawImage}=proto;
    const ticks=[];
    let snapshots=0,blob;
    try{
      proto.fillText=function(text,...args){
        if(this.canvas.width===360&&this.canvas.height===660&&/^00:0[03]:00$/.test(text))ticks.push(text);
        return fillText.call(this,text,...args);
      };
      proto.drawImage=function(source,...args){
        if(source.closest?.('.of-readouts'))snapshots++;
        return drawImage.call(this,source,...args);
      };
      blob=await orbitalGraphics.capture({format:'png',width:360,height:660,annotations:true,fit:'crop',panelPlacement:'frame',panelMargin:4});
    }finally{Object.assign(proto,{fillText,drawImage});}
    const bitmap=await createImageBitmap(blob),{width,height}=bitmap;
    const c=new OffscreenCanvas(width,height).getContext('2d');
    c.drawImage(bitmap,0,0);bitmap.close();
    const data=c.getImageData(0,0,width,height).data;
    const rows=[[],[]];
    for(let j=0;j<data.length;j+=4){
      const y=Math.floor(j/4/width);
      // Tight tolerance distinguishes the panel ink from map labels,
      // city lights and the survey track beneath the translucent cards.
      if(data[j]>244&&Math.abs(data[j+1]-191)<10&&Math.abs(data[j+2]-132)<10)rows[0].push(y);
      if(Math.abs(data[j]-114)<10&&Math.abs(data[j+1]-232)<10&&Math.abs(data[j+2]-223)<10)rows[1].push(y);
    }
    return {time,ticks,snapshots,after:orbitalGraphics.status().time,extent:rows.map(a=>[a.length,a[Math.floor(a.length*.05)],a[Math.floor(a.length*.95)]]),png:await new Promise(resolve=>{
      const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(blob);
    })};
  });
  const {png,extent,time,after}=stats;
  await writeFile(dir+'/docks-portrait.png',Buffer.from(png,'base64'));
  console.log('Ink by chart [pixels, 5th and 95th percentile row]',extent);
  console.log('Chart ticks drawn directly on output',stats.ticks,'scaled panel bitmaps',stats.snapshots);
  assert.deepEqual(stats.ticks,['00:00:00','00:03:00','00:00:00','00:03:00']);
  assert.equal(stats.snapshots,0);
  assert.equal(time,after);
  assert.deepEqual(errors,[]);
  assert.ok(extent.every(([n])=>n>35)&&extent[0][2]<220&&extent[1][1]>440);
  const form=page.locator('#st-window');
  await page.locator('#st-views').click();
  await form.locator('summary').filter({hasText:'On-screen text'}).click();
  const auto=form.locator('[name=avoidPanels]');
  assert.ok(await auto.isChecked());
  await auto.uncheck();await auto.check();
  await form.locator('[name=clearPanelCenter]').uncheck();
  await form.locator('[name=panelGap]').fill('20');
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  await page.waitForFunction(()=>orbitalGraphics.status().display.panelGap===20&&!orbitalGraphics.status().display.clearPanelCenter);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>{
    const a=document.querySelector('#studio > .of-readouts .top-left')?.getBoundingClientRect();
    const b=document.querySelector('#studio > .of-readouts .top-right')?.getBoundingClientRect();
    return a?.width&&b?.width&&(b.left-a.right>18||b.top-a.bottom>18);
  });
  console.log('Applied panel gap',await boxes(hud));
  assert.deepEqual(errors,[]);
}
