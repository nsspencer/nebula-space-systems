import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import * as lib from 'satellite.js';
import {stateAt,satelliteRecord} from '../public/astro.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/sky-guides';
await mkdir(dir,{recursive:true});
const data=await readFile(new URL('../output/Graphics-manager/verification/Survey-link.json',import.meta.url));
const project=importScenario(data.toString());
const arc='sat:3000000403',east='point:east',pink='#fa5cb2';
const station=project.targets.find(p=>p.id==='east');
const fixed={latitude:station.latitude*Math.PI/180,longitude:station.longitude*Math.PI/180,height:station.heightKm};
const orbit=satelliteRecord(project.records.find(r=>'sat:'+r[0]===arc),lib);
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],api=(method,...args)=>page.evaluate(([method,...args])=>orbitalGraphics[method](...args),[method,...args]);
async function ring(dt,mask,color){
  const time=project.start+dt;
  const look=lib.ecfToLookAngles(fixed,lib.eciToEcf(stateAt(orbit,time,lib).position,lib.gstime(time/864e5+2440587.5)));
  const visible=look.elevation*180/Math.PI>=mask;
  await page.evaluate(()=>window.paints.length=0);
  await api('styleComparison',0,{minElevation:mask,time,mode:'fixed'});
  await page.waitForFunction(()=>window.paints.length>0);
  const paints=await page.evaluate(()=>window.paints.slice(-1));
  for(const {w,h,rings} of paints){
    const points=rings.filter(p=>p.color===color);
    assert.equal(points.length,Number(visible),JSON.stringify({dt,mask,paints,color}));
    if(!visible)continue;
    const r=Math.min(w,h)*.39*(1-look.elevation*2/Math.PI);
    const error=Math.hypot(points[0].x-w/2-r*Math.sin(look.azimuth),points[0].y-h/2+r*Math.cos(look.azimuth));
    assert.ok(error<.05,'sky projection error '+error);
    console.log({dt,mask,error});
  }
  if(!visible)console.log({dt,mask,visible});
  return look;
}
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.setViewportSize({width:960,height:680});
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype,arc=proto.arc,fill=proto.fillText;
    window.paints=[];
    proto.fillText=function(text,x,y,...args){
      if(this.skyFrame&&text==='Arc')this.skyFrame.label={x,y,width:this.measureText(text).width};
      return fill.call(this,text,x,y,...args);
    };
    proto.arc=function(x,y,r,...args){
      const {width:w,height:h}=this.canvas;
      if(this.canvas.closest('.sd-scene')){
        if(x===w/2&&y===h/2&&r>20&&!this.skyFrame){
          const frame=this.skyFrame={w,h,rings:[]};
          queueMicrotask(()=>{
            this.skyFrame=null;
            window.paints.push(frame);
            if(window.paints.length>8)window.paints.shift();
          });
        }
        if(this.skyFrame&&this.lineCap==='round'&&Math.abs(r-6-this.lineWidth/2)<.001)
          this.skyFrame.rings.push({x,y,color:this.strokeStyle,outer:r+this.lineWidth/2});
      }
      return arc.call(this,x,y,r,...args);
    };
  });
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await chooser.setFiles({name:'Survey-link.json',mimeType:'application/json',buffer:data});
  await page.locator('#world-map').waitFor();
  const [link]=(await api('status')).display.geometry;
  await api('openComparison',{source:'sky',observer:east,mode:'fixed',time:project.start,minElevation:0,fps:4,
    layers:{track:false,grid:true},display:{geometry:[],paths:[],blocks:[],legendVisible:false}});
  const pane=page.locator('.sd-scene'),form=page.locator('.of-comparison-settings');
  const edit=async()=>{
    await pane.getByRole('button',{name:'Comparison settings'}).click();
    const section=form.locator('summary').filter({hasText:'Vectors & geometry'});
    if(!await section.evaluate(n=>n.parentElement.open))await section.click();
  };
  const apply=async()=>{
    await form.getByRole('button',{name:'Apply',exact:true}).click();
    await form.waitFor({state:'hidden'});
  };
  await edit();
  await form.getByText('＋ Add geometry').click();
  const field=name=>form.locator('[name=geo-'+name+']').last();
  await field('kind').selectOption('distance');
  await field('origin').selectOption(arc);
  await field('source').selectOption(east);
  await field('color').fill(pink);
  await apply();
  await ring(0,0,pink);
  await ring(34210,45,pink);
  await ring(34211,45,pink);
  await edit();
  await form.getByText('Remove geometry',{exact:true}).click();
  await apply();
  assert.equal((await api('comparisons'))[0].display.geometry?.length??0,0);
  const boundary={kind:'polyline',origin:east,frame:'ENU',vertices:[[400,0,600],[0,400,600],[-400,0,600],[0,-400,600]],
    closed:true,color:'#60d6ac',width:1.7,label:false};
  await api('styleComparison',0,{time:project.start+60000,minElevation:0,display:{geometry:[link,boundary]}});
  const report=await api('inspectGeometry',0,{comparison:0});
  const look=await ring(60000,0,report.style.color);
  assert.ok(Math.abs(report.steps[0].value-look.rangeSat/299.792458)<1e-7);
  const [child]=await Promise.all([page.context().waitForEvent('page'),pane.getByRole('button',{name:'Detach',exact:true}).click()]);
  child.on('pageerror',e=>errors.push(e.stack??e.message));
  await child.setViewportSize({width:760,height:680});
  await child.waitForFunction(()=>document.querySelector('.sd-scene canvas')?.width>600);
  await page.waitForFunction(()=>window.paints.some(p=>p.w>600&&p.label&&p.rings.length));
  const {label,rings:[rim]}=await page.evaluate(()=>window.paints.findLast(p=>p.w>600&&p.label&&p.rings.length));
  const gap=Math.hypot(Math.max(0,label.x-rim.x,rim.x-label.x-label.width),Math.max(0,Math.abs(rim.y-label.y)-6.5))-rim.outer;
  console.log({labelGap:gap});
  assert.ok(gap>=1);
  const [download]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const blob=await orbitalGraphics.captureComparison(0,{format:'png',width:920,height:760,annotations:true,fit:'contain'});
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:'sky.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  })]);
  await download.saveAs(dir+'/sky-guides.png');
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors.slice(0,2),await page?.evaluate(()=>window.paints?.slice(-3)).catch(()=>{}));
  await page?.screenshot({path:dir+'/sky-guide-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
