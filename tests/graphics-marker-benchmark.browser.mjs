import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);

// Exercise real CPU propagation, instancing buffers, projected label layout
// and DOM in isolation. No earth, GPU draw, WebGL context or network feeds.
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-manager';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
const errors=[];
let browser;
try{
  browser=await chromium.launch({...launchOptions,args:['--disable-gpu']});
  const page=await browser.newPage({viewport:{width:1024,height:576},serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/measure',r=>r.fulfill({contentType:'text/html',body:`<!doctype html>
    <link rel="stylesheet" href="/studio.css"><script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>
    <div id="box" style="position:absolute;inset:0;background:#060e1e"></div>`}));
  await page.goto(server.url+'/measure');
  const result=await page.evaluate(async()=>{
    const [sat,THREE,{largeFleet,fleetSize},{workspaceMarkers},{mapWindow,projectMap},
      {createGlobeObjects},{renderedRecords,activeWindow,visualDefaults}]=await Promise.all([
      import('/assets/satellite.mjs'),import('three'),import('/fleet-fixture.mjs'),
      import('/workspace-markers.mjs'),import('/world-map.mjs'),import('/orbit-objects.mjs'),import('/workspace-view.mjs')]);
    const p=largeFleet(sat),v=activeWindow(p),box=document.querySelector('#box');
    const w=box.clientWidth,h=box.clientHeight;
    v.camera={view:'map'};v.layers.labels=true;
    const t=performance.now();
    const groups=[1,2,3,4,5].map(i=>({id:'shell'+i,name:'Shell '+i,
      members:p.records.filter(r=>r[1].startsWith('Shell '+i+' ')).map(r=>'sat:'+r[0])}));
    p.lab={...p.lab,groups};
    p.workspace.appearance={presets:[],rules:groups.map(g=>({target:g.id,style:{size:6}}))};
    const overlay=workspaceMarkers(box),scene=new THREE.Scene(),fleet=createGlobeObjects(scene,sat);
    const styles=overlay.load(p);
    fleet.setCustomRecords(renderedRecords(p),styles);
    const setupMs=performance.now()-t,frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const stats=values=>{
      const x=values.slice().sort((a,b)=>a-b);
      return {median:x[Math.floor(x.length/2)],p95:x[Math.ceil(x.length*.95)-1],max:x.at(-1)};
    };
    const samples=[];
    let index=0;
    await frame();await frame();
    for(const zoom of [1,4]){
      const view=mapWindow(w,h,{zoom,x:.5,y:.42}),world={pathMap:view,project:point=>projectMap(view,point)};
      const data=[],costs=[],labels=[];
      for(let i=0;i<26;i++){
        await frame();
        const time=p.start+index++*1000,begin=performance.now();
        const count=fleet.update(time,w,h,4,0,false,false,null,visualDefaults);
        if(count!==fleetSize)throw Error('Lost a shell member at '+time+' ('+count+').');
        const tick=performance.now();
        overlay.paint(time,true,true,world,fleet);
        const layout=performance.now();
        if(i>=2){
          data.push(tick-begin);costs.push(layout-tick);
          labels.push(box.querySelectorAll('button:not([hidden])').length);
        }
        if(i%6===0)await new Promise(resolve=>setTimeout(resolve,155));
      }
      samples.push({zoom,frames:data.length,propagateAndPackMs:stats(data),labelUpdateMs:stats(costs),
        visibleLabels:stats(labels),allocatedButtons:box.querySelectorAll('button').length});
    }
    const mesh=scene.children.find(c=>c.geometry.instanceCount===fleetSize);
    const instances=mesh?.geometry.instanceCount;
    v.layers.labels=false;
    const noNames=overlay.load(p);
    return {width:w,height:h,setupMs,members:styles.size,instances,groups:groups.map(g=>g.members.length),
      samples,unlabeledMembers:noNames.size,unlabeledButtons:box.querySelectorAll('button').length};
  });
  result.browser=browser.version();
  console.log(JSON.stringify(result));
  assert.equal(result.members,4480);assert.equal(result.members,result.instances);
  assert.equal(result.unlabeledMembers,result.members);assert.equal(result.unlabeledButtons,0);
  for(const s of result.samples)assert.ok(s.allocatedButtons<result.members/10);
  assert.ok(result.samples[1].visibleLabels.max>0);
  assert.deepEqual(errors,[]);
  await writeFile(dir+'/Marker-benchmark.json',JSON.stringify(result,null,2));
}finally{await browser?.close();await server.close();}
