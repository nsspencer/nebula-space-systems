// SCENARIO_CASE=direct-compact-hold gates one essential image until
// two projects are committed. Add -live to measure the public release.
import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {chromium} from 'playwright-core';
import {launchOptions} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const mode=process.env.SCENARIO_CASE||'direct-compact-hold';
const compact=mode.includes('compact');
const home=mode.includes('home');
const wide=mode.includes('wide');
assert.ok(!wide||compact,'Use compact mode for the guarded wide viewport');
assert.ok(!home||!mode.includes('hold'),'Use direct Studio entry to test a stalled texture');
const app=mode.includes('live')?null:await (await import('../hosting/preview.mjs')).preview(0,'.orbital-cache/pages-public');
const errors=[];
let page,browser,release;
try{
  browser=await chromium.launch(wide?launchOptions:{...launchOptions,args:[...launchOptions.args,'--js-flags=--optimize-for-size',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE www.nebulaspacesystems.com, EXCLUDE 127.0.0.1']});
  page=await browser.newPage({viewport:wide?{width:1440,height:970}:{width:720,height:650}});
  page.setDefaultTimeout(24000);
  page.on('pageerror',e=>errors.push(e.message.slice(0,200)));
  page.on('console',e=>{if(/Shader Error|Keeping the initial Earth/.test(e.text()))errors.push(e.text().slice(0,350));});
  let held=0;
  const delayed=new Promise(resolve=>{release=resolve});
  if(mode.includes('hold'))await page.route('**/orbit-assets/earth-ocean.jpg*',async r=>{
    held++;
    await delayed;
    await r.continue().catch(()=>{});
  });
  await page.addInitScript(serial=>{
    const marks={},times=[],glTimes=[],long=[];
    window.perfProbe={marks,times,glTimes,long};
    const now=()=>Math.round(performance.now());
    performance.setResourceTimingBufferSize(3000);
    new PerformanceObserver(list=>{for(const t of list.getEntries())if(t.duration>95)long.push([Math.round(t.startTime),Math.round(t.duration)])}).observe({type:'longtask'});
    const gl=WebGL2RenderingContext.prototype;
    if(serial){
      const get=gl.getExtension;
      gl.getExtension=function(name){return name==='KHR_parallel_shader_compile'?null:get.call(this,name)};
    }
    const programs=new WeakMap(),shaders=new WeakMap(),names=new WeakMap();
    const source=gl.shaderSource,attach=gl.attachShader;
    gl.shaderSource=function(shader,text){
      const type=text.includes('float sunGlitter(')?'surface':text.includes('float scatteredCities(')?'clouds':text.includes('vec4 glowLookup(')?'air':'';
      if(type)shaders.set(shader,type+(text.includes('#define ORBIT_STARTUP')?' first':' full'));
      return source.call(this,shader,text);
    };
    gl.attachShader=function(prog,shader){
      if(shaders.has(shader))names.set(prog,shaders.get(shader));
      return attach.call(this,prog,shader);
    };
    for(const key of ['linkProgram','compileShader','getProgramParameter','getShaderParameter','drawElements','drawArrays','getProgramInfoLog']){
      const original=gl[key];
      gl[key]=function(...args){
        if(this.canvas.id!=='orbit-canvas')return original.apply(this,args);
        const t=now(),r=original.apply(this,args),end=now();
        marks[key]??=t;
        if(key==='linkProgram'){programs.set(args[0],t);marks.lastLink=t}
        if(key==='getProgramParameter'&&args[1]===0x91b1&&r&&programs.has(args[0])){
          glTimes.push([programs.get(args[0]),end,names.get(args[0])]);programs.delete(args[0]);
        }
        if(key.startsWith('draw')&&!marks.first3d){
          marks.first3d=t;
          requestAnimationFrame(()=>marks.nextPaint=now());
        }
        if(end-t>60)times.push([key,t,end-t]);
        return r;
      }
    }
    document.addEventListener('submit',e=>{if(e.target.id==='st-create')marks.submit=now()},true);
    document.addEventListener('scenariochange',()=>marks.scenarioChange=now());
    document.addEventListener('click',e=>{if(e.target.closest('#studio-open'))marks.open=now()},true);
    new MutationObserver(()=>{
      const quality=document.querySelector('#orbit-canvas')?.dataset.earthQuality;
      if(quality)marks[quality]??=now();
      if(document.querySelector('.globe-mode[data-phase="orbit"]'))marks.globe??=now();
      if(document.querySelector('#st-create'))marks.form??=now();
      if(marks.submit&&!document.getElementById('st-create')&&document.querySelector('#st-new')&&marks.submit!==marks.lastSubmit){
        marks.lastSubmit=marks.submit;marks.ready=now();
        requestAnimationFrame(()=>requestAnimationFrame(()=>marks.presented=now()));
      }
    }).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['class','data-phase','data-earth-quality']});
  },mode.includes('serial'));
  const loc=s=>page.locator(s);
  const report=async label=>console.log(JSON.stringify(await page.evaluate(label=>{
    const {marks,times,glTimes,long}=window.perfProbe;
    const canvas=document.querySelector('#orbit-canvas');
    const gl=canvas?.dataset.earthMemory?canvas.getContext('webgl2'):null;
    const ext=gl?.getExtension('WEBGL_debug_renderer_info');
    const entries=performance.getEntriesByType('resource');
    return {label,now:Math.round(performance.now()),marks,renderer:ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),programs:glTimes.length,slow:glTimes.sort((a,b)=>(b[1]-b[0])-(a[1]-a[0])).slice(0,4),times:times.slice(0,5),long:long.slice(0,8),
    assets:entries.filter(e=>/\/(flight\.mjs|orbit-scene\.mjs|studio\.mjs|earth-day[^/]*jpg|earth-city-lights[^/]*jpg|app\.mjs|catalog\.json)$/.test(e.name)).map(e=>[new URL(e.name).pathname,Math.round(e.startTime),Math.round(e.responseEnd)])};
  },label)));
  const url=new URL(app?.url||'https://www.nebulaspacesystems.com/');
  if(!home)url.searchParams.set('mode','analysis');
  if(compact)url.searchParams.set('earthMemory','compact');
  await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:50000});
  if(home){
    await loc('.globe-mode[data-phase="orbit"]').waitFor({timeout:45000});
    await loc('#studio-open').click();
  }
  const create=async n=>{
    await loc('#st-create').waitFor({timeout:45000});
    await loc('#st-create [name=name]').fill('Synthetic '+n);
    await loc('#st-create [type=submit]').click();
    await loc('#st-create').waitFor({state:'detached'});
    await loc('#st-new').waitFor({state:'attached'});
    await page.waitForFunction(()=>window.perfProbe.marks.presented>window.perfProbe.marks.submit);
    if(n===1)await report(mode+n);
  };
  await create(1);
  await loc('[data-menu="File"]').click({timeout:2000});
  await page.getByText('New / Open…',{exact:true}).first().click({timeout:3500});
  await create(2);
  if(mode.includes('hold')){
    if(!held || await page.evaluate(()=>!!window.perfProbe.marks.first3d))throw Error('Expected two usable scenarios before the delayed texture arrived');
    console.log('Both scenarios ready while ocean texture blocked');
  }
  release();
  await page.waitForFunction(()=>window.perfProbe.marks.full,null,{timeout:30000});
  await report(mode+'-full');
  const {preview,full}=await page.evaluate(()=>window.perfProbe.marks);
  assert.ok(preview>0&&preview<full,'Expected a preview followed by full detail');
  assert.equal(await loc('#orbit-canvas').getAttribute('data-earth-memory'),compact?'compact':'auto');
  if(errors.length)throw Error(errors.join(' | '));
}catch(e){
  console.log(errors,e.message.slice(0,230),await page?.evaluate(()=>[window.perfProbe?.marks,document.body.innerText.slice(0,130)]).catch(()=>null));
  process.exitCode=1;
}finally{release?.();await browser?.close();await app?.close()}
