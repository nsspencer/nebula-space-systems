// Real browser worker, atlas, shader and camera. Only provider results are synthetic.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';
import { guardGraphics } from './guard-graphics.mjs';
import { launchOptions } from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const server = await start({ host:'127.0.0.1', port:0, offline:true, preloadCatalog:false });
let browser;
try {
  browser = await chromium.launch(launchOptions);
  const page = await browser.newPage({viewport:{width:640,height:400}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (/shader error/i.test(msg.text())) errors.push(msg.text().slice(0,500)); });
  await page.route('**/*', route => new URL(route.request().url()).origin === server.url ? route.continue() : route.abort());
  await page.route(server.url+'/', route => route.fulfill({contentType:'text/html',
    body:'<link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>'}));
  const module = (name,body) => page.route('**/'+name+'.mjs', r=>r.fulfill({contentType:'text/javascript',body}));
  const mode=await readFile(new URL('../public/site-mode.mjs',import.meta.url),'utf8');
  await module('site-mode',mode.replace('staticSite = false','staticSite = true')
    .replace('referenceClouds:true','referenceClouds:false'));
  await module('polar-clouds','export const polarFeed=()=>()=>({meta:null});');
  await module('static-weather',`
    const time=Date.now()-600000, id='abc123'.repeat(4);
    const pairs=[{name:'GOES East',width:1520,west:-110,time,current:id,coverage:true}];
    const regions={'GOES-East_ABI_GeoColor':'2026-12-12T16:40:00Z'};
    export async function readStaticScan(){return new Uint8Array(1520*3200).fill(195)}
    export async function staticWeather(){
      return {revision:id,native:true,regions,serverTime:Date.now(),status:'partial',
        tracking:{native:true,pairs,revision:id,epoch:time}};
    }
  `);
  await page.goto(server.url+'/');
  const stats = await page.evaluate(async () => {
    const T=await import('three');
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const tile=document.createElement('canvas');
    tile.width=tile.height=512;
    const ctx=tile.getContext('2d');
    ctx.fillStyle='#111'; ctx.fillRect(0,0,512,512);
    ctx.fillStyle='#fff';
    for(let i=0;i<512;i+=8)ctx.fillRect(i,0,4,512);
    const pattern=await new Promise(resolve=>tile.toBlob(resolve));
    const fetchLocal=window.fetch.bind(window), requests=[];
    window.fetch=async (url,options)=>{
      const address=new URL(url,location.href);
      if(address.origin===location.origin)return fetchLocal(url,options);
      if(!address.pathname.includes('GeoColor'))return new Response(null,{status:404});
      requests.push(address.pathname);
      return new Response(pattern,{headers:{'Content-Type':'image/png'}});
    };
    const {configureTiles}=await import('/earth-tiles.mjs');
    configureTiles('direct');
    const {loadEarth}=await import('/orbit-earth.mjs');
    const scene=new T.Scene(), renderer=new T.WebGLRenderer({logarithmicDepthBuffer:true});
    renderer.setSize(320,200);
    const camera=new T.PerspectiveCamera(48,1.6,0.0001,100);
    const sun=new T.Vector3(.04,.04,1).normalize();
    camera.position.copy(sun).multiplyScalar(1.067);
    camera.lookAt(0,0,0);
    camera.updateMatrixWorld();
    const calls=[];
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(msg,...args){
      if(msg.acquire||msg.requestImage)calls.push(msg.acquire?'acquire':'assemble');
      return post.call(this,msg,...args);
    };
    const earth=await loadEarth(scene,renderer,true,()=>sun,true);
    calls.push('prepare');
    await earth.prepare(camera);
    const until=performance.now()+12000;
    while(!earth.weather.revision && performance.now()<until)await frame();
    if(!earth.weather.revision)throw Error('Missing first observation '+JSON.stringify({calls,weather:earth.weather}));
    const u=earth.mapAssets.uniforms;
    const clouds=scene.children.find(o=>o.renderOrder===2&&o.material?.uniforms?.weatherClouds);
    if(!clouds)throw Error('Missing cloud shell');
    for(const child of scene.children)child.visible=child===clouds;
    const gl=renderer.getContext();
    function render(){
      renderer.render(scene,camera);
      const rgba=new Uint8Array(320*200*4);
      gl.readPixels(0,0,320,200,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      return rgba;
    }
    let now=performance.now()+300;
    earth.setLowDetail(true);
    function view(angle,step=200){
      camera.lookAt(0,0,0); camera.rotateY(angle); camera.updateMatrixWorld();
      earth.update(sun,camera,900,now+=step,true,null,0,undefined,0);
    }
    view(0);
    const firstBlend=u.weatherBlend.value;
    for(let i=0;i<28;i++){await frame();view(0,25);}
    const original=render(), loaded=requests.length;
    const fades=u.tileFade.value, saved=fades.slice();
    fades.fill(0);
    const globalOnly=render();
    fades.set(saved);
    const delta=(a,b)=>a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/a.length;
    let biggestChange=0;
    for(let i=0;i<4;i++){
      view(Math.PI); await frame(); view(0);
      biggestChange=Math.max(biggestChange,delta(original,render()));
    }
    const result={calls,firstBlend,loaded,repeated:requests.length-loaded,
      detailDifference:delta(original,globalOnly),biggestChange,glError:gl.getError()};
    renderer.dispose();
    return result;
  });
  console.log(stats);
  assert.deepEqual(errors,[]);
  assert.deepEqual(stats.calls,['acquire','prepare','assemble']);
  assert.equal(stats.firstBlend,1);
  assert.ok(stats.loaded>0 && stats.detailDifference>0.5,'regional pixels should affect the reduced-detail cloud shell');
  assert.equal(stats.repeated,0,'warm turns re-requested imagery');
  assert.ok(stats.biggestChange<0.25,'the first frame after returning lost cloud detail');
  assert.equal(stats.glError,0);
} finally {
  await browser?.close();
  await server.close();
}
