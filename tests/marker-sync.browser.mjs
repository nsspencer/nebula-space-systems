// Real Studio widgets, WebGL, worker and camera. The catalog is pinned so that
// network updates cannot change the path midway through this regression.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import * as satellite from 'satellite.js';
import {satelliteRecord,rideState} from '../public/astro.mjs';
import {createScenario,exportScenario} from '../public/scenarios.mjs';
import {start} from '../server.mjs';

// NORAD 46, SOLRAD 1 (GREB), from data/full-seed.csv.gz.
const row=['46','GRAB-1',Date.parse('2026-12-01T10:20:48.006Z'),14.55069864,.0193009,
  66.6864,132.1942,169.8297,190.6811,.00014108,.00000663,0];
const epoch=Date.UTC(2026,11,1,10,24,0);
const fix=rideState(satelliteRecord(row,satellite),{latitude:0,longitude:0},epoch,satellite,null,()=>null);
const sidereal=satellite.gstime(epoch/86400000+2440587.5);
const views=['ecef','eci','map'].map((id,i)=>({
  id,name:id.toUpperCase(),layers:{clouds:false,lightning:false,shadows:false},
  camera:i===2?{view:'map',map:{x:.5+fix.longitude/360,y:.5-fix.latitude/180,zoom:2}}:
    {view:'globe',yaw:fix.longitude*Math.PI/180+(i?sidereal:0),pitch:fix.latitude*Math.PI/180,inertial:!!i},
  graphics:{'sat:46':{size:[7,48,12][i],color:'#82e1fc'}}
}));
const scenario=createScenario({name:'Marker sync',start:epoch,end:epoch+7200000,
  records:[row],selectedId:'46',workspace:{views,activeView:'ecef',
    link:{enabled:true,satelliteId:'46',metric:'outline'}}});
const file=Buffer.from(exportScenario(scenario,{includePrivate:true}));

// At maximum size the circle extends outside the label's line box. Check
// the painted pixels as well as the per-frame layout measurements.
async function checkCircle(page,{x,y,size}){
  const width=size+8,left=Math.round(x-width/2),top=Math.round(y-width/2);
  const png=await page.screenshot({clip:{x:left,y:top,width,height:width}});
  const rgb=await sharp(png).removeAlpha().raw().toBuffer();
  let count=0,sx=0,sy=0;
  for(let i=0;i<width*width;i++){
    if(Math.abs(rgb[i*3]-130)>3||Math.abs(rgb[i*3+1]-225)>3||Math.abs(rgb[i*3+2]-252)>3)continue;
    count++;sx+=i%width+.5;sy+=Math.floor(i/width)+.5;
  }
  assert.ok(count>Math.PI*(size/2-3)**2,'Full marker disk visible');
  const delta=Math.hypot(left+sx/count-x,top+sy/count-y);
  console.log('Painted marker centroid offset',delta.toFixed(3),'px');
  assert.ok(delta<=1,'Blue pixels centered on reticle within raster rounding');
}

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1220,height:770},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[row],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:0,longitude:0}}}));
  page.setDefaultTimeout(18000);
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  const l=selector=>page.locator(selector);
  const [chooser]=await Promise.all([page.waitForEvent('filechooser',{timeout:45000}),l('#st-import').click({timeout:45000})]);
  await chooser.setFiles({name:'grab.json',mimeType:'application/json',buffer:file});
  await l('#st-list [data-key="sat:46"]').first().waitFor();
  await l('#globe-reticle').waitFor();
  const seek=offset=>l('#st-time').evaluate((slider,time)=>{
    slider.value=String(time);slider.dispatchEvent(new Event('input',{bubbles:true}));
  },epoch+offset);
  // Read actual visual centers in a single layout, including the marker's
  // variable-size pseudo-element, without counting the text as part of it.
  const sample=frames=>page.evaluate(async n=>{
    const rows=[];
    for(let i=0;i<n;i++){
      await new Promise(requestAnimationFrame);
      const mark=document.querySelector('.workspace-markers button[aria-label="GRAB-1"]');
      const aim=document.querySelector('#globe-reticle');
      if(!mark||mark.hidden||aim.hidden)continue;
      const a=aim.getBoundingClientRect(),b=mark.getBoundingClientRect();
      const x=a.left+a.width/2,y=a.top+a.height/2;
      const dot=getComputedStyle(mark,'::before'),size=parseFloat(dot.width);
      const width=size+(dot.boxSizing==='border-box'?0:parseFloat(dot.borderLeftWidth)+parseFloat(dot.borderRightWidth));
      rows.push({x,y,size,error:Math.hypot(b.left+width/2-x,b.top+b.height/2-y)});
    }
    return rows;
  },frames);
  const all=[];
  for(const [i,view] of views.entries()){
    await seek(0);
    const tab=l('#st-tabs [data-view="'+view.id+'"]');
    if(i)await tab.click();
    await l('#st-tabs [data-view="'+view.id+'"][aria-pressed="true"]').waitFor();
    await l('#globe-reticle').waitFor();
    await l('#st-active-link').waitFor();
    const initial=(await sample(5)).at(-1);
    assert.ok(initial,'Visible marker in '+view.id);
    assert.equal(initial.size,view.graphics['sat:46'].size);
    if(initial.size===48)await checkCircle(page,initial);
    await seek(120000);
    const paused=(await sample(4)).at(-1);
    assert.ok(Math.hypot(paused.x-initial.x,paused.y-initial.y)>10,'Paused seek moved the marker');
    if(i===0){
      await page.mouse.move(675,335);await page.mouse.down();
      await page.mouse.move(709,353,{steps:5});await page.mouse.up();
    }
    const moved=(await sample(4)).at(-1);
    if(i===0)assert.ok(Math.hypot(paused.x-moved.x,paused.y-moved.y)>2,'Camera drag moved the projection');
    await l('#st-rate').selectOption('24');
    await l('#st-play').click();
    const medium=await sample(14);
    await l('#st-rate').selectOption('360');
    const fast=await sample(25);
    await l('#st-play').click();
    const samples=[initial,paused,moved,...medium,...fast];
    const worst=Math.max(...samples.map(s=>s.error));
    const travel=fast.reduce((m,s)=>Math.max(m,Math.hypot(s.x-fast[0].x,s.y-fast[0].y)),0);
    console.log(view.name,samples.length,'frames, travel',travel.toFixed(1),'px, maximum registration error',worst.toFixed(3),'CSS px');
    assert.ok(medium.length>=4&&fast.length>=6&&travel>5,'Animated samples in '+view.id);
    all.push(worst);
  }
  // The live footprint panel automatically moves the camera with the ground
  // track. Keep it open across window changes, just like a saved workspace.
  await seek(0);
  await l('#st-active-link').click();
  for(const id of ['map','ecef','eci']){
    if(id!=='map')await l('#st-tabs [data-view="'+id+'"]').click();
    await l('#st-link-panel [data-follow][aria-pressed="true"]').waitFor();
    await l('#st-link-panel [data-size]').filter({hasText:'km radius'}).waitFor();
    await seek(0);
    await l('#st-rate').selectOption('360');
    await l('#st-play').click();
    const rows=await sample(16);
    await l('#st-play').click();
    assert.ok(rows.length>=6,'Tracking samples in '+id);
    const worst=Math.max(...rows.map(s=>s.error));
    console.log(id.toUpperCase(),'following footprint, maximum registration error',worst.toFixed(3),'CSS px');
    all.push(worst);
  }
  assert.deepEqual(errors,[]);
  assert.ok(all.every(v=>v<=.1),'Marker centers must match the selected reticle within 0.1 CSS px');
}catch(error){
  console.error(await page?.locator('#st-status').allTextContents());
  throw error;
}finally{await browser?.close();await app.close();}
