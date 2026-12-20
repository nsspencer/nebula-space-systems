import {mkdir,writeFile,readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(path=>path && existsSync(path));
const app = await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try {
  browser = await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error') errors.push(e.text().slice(0,500));});
  await page.route(app.url+'/', route=>route.fulfill({contentType:'text/html',
    body:'<link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>'}));
  await page.goto(app.url+'/');
  const dir=process.env.ORBITAL_TEST_OUTPUT||join('.orbital-cache','nightglow');
  await mkdir(dir,{recursive:true});
  const reference=process.env.ORBITAL_GLOW_REFERENCE;
  if(reference){
    const body=await readFile(reference,'utf8');
    await page.route('**/previous-earth.mjs',r=>r.fulfill({contentType:'text/javascript',body:body+'\nexport {groundFragment,cloudFragment,atmosphereFragment};'}));
  }
  await page.route('**/api/weather**',r=>r.fulfill({json:{}}));
  await page.route('**/orbit-tiles/**',r=>r.fulfill({body:'',status:204}));
  const {images,...metrics}=await page.evaluate(async reference=>{
    const T=await import('three');
    const {loadEarth}=await import('/orbit-earth.mjs');
    const renderer=new T.WebGLRenderer({logarithmicDepthBuffer:true,preserveDrawingBuffer:true});
    const w=1280,h=720,R=6378.137;
    renderer.setSize(w,h);
    const scene=new T.Scene(),eye=new T.PerspectiveCamera(24,w/h,.000001,360);
    const earth=await loadEarth(scene,renderer,true,()=>new T.Vector3(1,0,0));
    earth.setLowDetail(true);earth.setBorders(false);
    const air=scene.children.find(n=>n.renderOrder===-2&&n.material?.uniforms?.glowColumns);
    const gl=renderer.getContext();
    const base=new T.Vector3(0,0,-1),time=Date.UTC(2026,2,20,4),images={};
    const swaps=[];
    if(reference){
      const prev=await import('/previous-earth.mjs');
      for(const node of scene.children){
        const frag=node===air?prev.atmosphereFragment:node.renderOrder===-3?prev.groundFragment:node.renderOrder===2?prev.cloudFragment:null;
        if(frag&&node.material.uniforms===air.material.uniforms){
          const m=node.material;
          swaps.push({node,current:m,old:new T.ShaderMaterial({vertexShader:m.vertexShader,fragmentShader:frag,uniforms:m.uniforms,
            side:m.side,transparent:m.transparent,depthWrite:m.depthWrite})});
        }
      }
      if(swaps.length!==3)throw Error('Could not identify Earth programs');
    }
    function setup(alt,solarDepression,wide=false){
      const angle=Math.acos(R/(R+alt)),a=angle+solarDepression*Math.PI/180;
      eye.position.set(0,0,1+alt/R);eye.up.set(0,wide?1:0,wide?0:1);
      eye.lookAt(wide?new T.Vector3():eye.position.clone().add(new T.Vector3(Math.cos(angle-.04),0,-Math.sin(angle-.04))));
      eye.fov=wide?45:19;eye.updateProjectionMatrix();eye.updateMatrixWorld();
      earth.update(wide||solarDepression===90?base:new T.Vector3(Math.cos(a),0,-Math.sin(a)),eye,h,1000,false,null,0,eye.position.length(),0,null,null,eye.fov);
      earth.setAtmosphereTime(time);
      earth.exposure.value=solarDepression>30?2.2:1;
    }
    function render(key,old=false){
      for(const item of swaps)item.node.material=old?item.old:item.current;
      renderer.render(scene,eye);
      if(key)images[key]=renderer.domElement.toDataURL('image/png').split(',')[1];
    }
    function profile(alt){
      const pixels=new Uint8Array(4*h);
      gl.readPixels(w/2,0,1,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      const result=[];
      for(let j=0;j<h;j++){
        const aim=Math.acos(R/(R+alt))-.04-Math.atan(((j+.5)*2/h-1)*Math.tan(eye.fov*Math.PI/360));
        result.push({z:aim>=0?(R+alt)*Math.cos(aim)-R:alt,r:pixels[j*4],g:pixels[j*4+1],b:pixels[j*4+2]});
      }
      return result;
    }
    setup(420,90);
    let before;
    if(reference){render('original',true);before=profile(420);}
    render('night');const night=profile(420);
    earth.setAtmosphereTime(time+17*60000);render('later');
    const later=profile(420);
    earth.setAtmosphereTime(time);render();const replay=profile(420);
    setup(180,90);render('low');
    // The observer is above the green layer. An outward ray must not see it.
    eye.lookAt(eye.position.clone().add(new T.Vector3(1,0,.35)));
    eye.updateMatrixWorld();render();
    const center=new Uint8Array(4);
    gl.readPixels(w/2,h/2,1,1,gl.RGBA,gl.UNSIGNED_BYTE,center);
    const outward={r:center[0],g:center[1],b:center[2]};
    setup(420,9);render('twilight');
    setup(420,-28);render('day');
    setup(12900,90,true);render('globe');
    const {auroraPole}=await import('/orbit-imagery.mjs');
    const views={},lights=[],polar={on:[],off:[],adaptive:[]};
    earth.setLowDetail(false);
    for(const sign of [1,-1]){
      const axis=new T.Vector3(...auroraPole).multiplyScalar(sign);
      const away=new T.Vector3(0,0,1).projectOnPlane(axis).normalize();
      const east=new T.Vector3().crossVectors(axis,away);
      const up=axis.clone().multiplyScalar(.90).addScaledVector(away,Math.sqrt(.19));
      eye.position.copy(up).multiplyScalar(1+420/R);eye.up.copy(up);
      eye.lookAt(eye.position.clone().add(east).addScaledVector(up,-.42).addScaledVector(axis,.12));
      eye.fov=36;eye.updateProjectionMatrix();eye.updateMatrixWorld();
      const sun=away.negate().addScaledVector(axis,-.18).normalize();
      const refresh=()=>earth.update(sun,eye,h,1000,false,null,0,eye.position.length(),0,null,null,eye.fov);
      refresh();earth.exposure.value=2.2;
      const energy=()=>{
        const data=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
        let total=0;for(let i=1;i<data.length;i+=4)total+=data[i];return total;
      };
      earth.setAurora(0);render();const off=energy();
      earth.setAurora(.45);render(sign>0?'north':'south');const on=energy();
      earth.setAtmosphereTime(time+60000);render();const moved=energy();
      earth.setAtmosphereTime(time);render();const replay=energy();
      if(sign>0){
        const pixel=new Uint8Array(4);
        const flush=()=>gl.readPixels(1,1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        for(let i=0;i<7;i++)for(const key of i%2?['on','off','adaptive']:['adaptive','off','on']){
          earth.setLowDetail(key==='adaptive');
          earth.setAurora(key!=='off'?.45:0);render();flush();
          const t=performance.now();
          for(let j=0;j<60;j++){
            earth.setAtmosphereTime(time+j*1000);
            renderer.render(scene,eye);
          }
          flush();polar[key].push((performance.now()-t)/60);
        }
        earth.setLowDetail(false);earth.setAtmosphereTime(time);
      }
      if(sign>0){
        const orbitCamera=eye.clone();
        const capture=(name,distance,latitude,fov,levels)=>{
          const radial=axis.clone().multiplyScalar(Math.sqrt(1-latitude*latitude)).addScaledVector(away.clone().negate(),latitude);
          eye.position.copy(radial).multiplyScalar(1+distance/R);
          eye.up.copy(axis);eye.lookAt(0,0,0);eye.fov=fov;eye.updateProjectionMatrix();eye.updateMatrixWorld();
          refresh();earth.exposure.value=2.2;
          const data=new Uint8Array(w*h*4);
          const read=()=>gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
          earth.setAurora(0);render();read();
          const dark=data.slice();
          for(const [label,activity] of Object.entries(levels)){
            earth.setAurora(activity);render(name+'-'+label);read();
            let total=0,peak=0,lit=0,bright=0;
            for(let i=1;i<data.length;i+=4){
              const diff=Math.max(0,data[i]-dark[i]);
              total+=diff;peak=Math.max(peak,diff);
              if(diff>=8)lit++;
              if(diff>=35)bright++;
            }
            views[name+'-'+label]={mean:total/(w*h),peak,lit:lit/(w*h),bright:bright/(w*h)};
          }
        };
        capture('oval',9400,.24,44,{quiet:.18,moderate:.45,storm:1});
        capture('close',3380,.434,40,{moderate:.45});
        for(const minutes of [6,23,67]){
          earth.setAtmosphereTime(time+minutes*60000);
          capture('plus'+minutes,3380,.434,40,{moderate:.45});
        }
        earth.setAtmosphereTime(time);
        eye.copy(orbitCamera);eye.updateMatrixWorld();
      }
      sun.negate();refresh();earth.setAurora(0);render();const dayOff=energy();
      earth.setAurora(.45);render();const dayOn=energy();
      lights.push({off,on,moved,replay,dayOff,dayOn});
    }
    earth.setLowDetail(true);setup(420,90);
    const frames=60,ms={current:[],old:[]},pixel=new Uint8Array(4);
    const flush=()=>gl.readPixels(1,1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    for(let cycle=0;cycle<9;cycle++){
      for(const key of reference?(cycle%2?['current','old']:['old','current']):['current']){
        render(null,key==='old');flush();
        const t=performance.now();
        for(let i=0;i<frames;i++){
          earth.setAtmosphereTime(time+cycle*60000+i*1000);
          renderer.render(scene,eye);
        }
        flush();
        ms[key].push((performance.now()-t)/frames);
      }
    }
    const median=a=>a.sort((x,y)=>x-y)[Math.floor(a.length/2)];
    const sample=(arr,z)=>arr.reduce((p,q)=>Math.abs(p.z-z)<Math.abs(q.z-z)?p:q);
    const picked=arr=>[4,22,55,83,87,93,99,110,160,217,265,330,388].map(z=>sample(arr,z));
    return {images,views,lights,polarMs:{off:median(polar.off),on:median(polar.on),adaptive:median(polar.adaptive)},outward,night:picked(night),old:before&&picked(before),later:picked(later),
      repeat:JSON.stringify(replay)===JSON.stringify(night),frames,ms,medianMs:[median(ms.old),median(ms.current)],glError:gl.getError()};
  },!!reference);
  for(const [name,data] of Object.entries(images))await writeFile(join(dir,name+'.png'),Buffer.from(data,'base64'));
  await writeFile(join(dir,'measurement.json'),JSON.stringify(metrics,null,2));
  console.log(JSON.stringify({polarMs:metrics.polarMs,ms:metrics.medianMs,night:metrics.night}));
  assert.deepEqual(errors,[]);assert.equal(metrics.glError,0);
  // Compare against an off render of the same scene. Limit the area of
  // pronounced green in the default view while keeping local peaks visible.
  const views=metrics.views,close=views['close-moderate'];
  assert.ok(views['oval-quiet'].mean<views['oval-moderate'].mean);
  assert.ok(views['oval-moderate'].mean<views['oval-storm'].mean);
  assert.ok(close.peak>25 && close.bright<.01 && close.lit<.06);
  for(const minutes of [6,23,67]){
    const later=views['plus'+minutes+'-moderate'];
    assert.ok(later.mean!==close.mean && later.bright<.02 && later.lit<.08);
  }
  for(const l of metrics.lights){
    assert.ok(l.on>l.off+10000);assert.equal(l.on,l.replay);assert.notEqual(l.on,l.moved);
    assert.equal(l.dayOff,l.dayOn);
  }
  const green=metrics.night[5],red=metrics.night[9];
  assert.ok(green.g>green.b&&green.g>green.r);
  assert.ok(red.r>red.g);
  assert.ok(metrics.outward.g<=4);
  assert.ok(metrics.night[0].b<green.g);
  assert.ok(metrics.repeat);assert.notDeepEqual(metrics.night,metrics.later);
  if(reference)assert.ok(metrics.night[0].b<metrics.old[0].b*.7);
}finally{await browser?.close();await app.close();}
