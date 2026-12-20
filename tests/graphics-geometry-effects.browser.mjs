import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import * as lib from 'satellite.js';
import {stateAt,satelliteRecord} from '../public/astro.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/geometry-effects';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],arc='sat:3000000403';
const api=(method,...args)=>page.evaluate(([method,...args])=>orbitalGraphics[method](...args),[method,...args]);
const project=importScenario(await readFile(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url),'utf8'));
const station=project.targets.find(p=>p.id==='east');
const fixed={latitude:station.latitude*Math.PI/180,longitude:station.longitude*Math.PI/180,height:station.heightKm};
const orbit=satelliteRecord(project.records.find(r=>'sat:'+r[0]===arc),lib);
const map=project.workspace.views.find(v=>v.id==='surface');
project.workspace.activeView=map.id;
map.display={...map.display,geometry:[],paths:[],blocks:[],legendVisible:true};
map.bindings={};map.layers.track=false;
async function open(input){
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await chooser.setFiles(input);
  await page.locator('#world-map').waitFor();
}
async function configure(){
  const form=page.locator('#st-window');
  const geo=key=>form.locator('[name="geo-'+key+'"]').last();
  const effect=key=>geo('effect-'+key);
  await page.locator('#st-views').click();
  await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
  await form.getByText('＋ Add geometry').click();
  await geo('kind').selectOption('distance');
  await geo('origin').selectOption(arc);
  await geo('source').selectOption('point:east');
  await form.locator('summary').filter({hasText:'Data effects'}).last().click();
  await form.getByText('＋ Add effect').click();
  await effect('id').selectOption('survey-light-time');
  await effect('unit').selectOption('ms');
  await effect('low').fill('2');await effect('high').fill('4');
  await effect('from').fill('#45efff');await effect('to').fill('#ff6da9');
  await form.locator('summary').filter({hasText:'Calculation inputs'}).last().click();
  await geo('input-point:west').selectOption('point:east');
  await geo('input-'+arc).selectOption('@member');
  await effect('ramp').evaluate(n=>n.scrollIntoView({block:'center'}));
  await page.screenshot({path:dir+'/link-editor.png'});
  const duplicate=()=>form.getByText('Duplicate effect',{exact:true}).last().click();
  await duplicate();
  await effect('effect').selectOption('width');
  await effect('min').fill('8');await effect('max').fill('2');
  await duplicate();await effect('effect').selectOption('label');
  await effect('digits').fill('6');
  await duplicate();await effect('effect').selectOption('opacity');
  await effect('low').fill('2');await effect('high').fill('4');
  await effect('min').fill('95');await effect('max').fill('65');
  await form.getByText('Move up',{exact:true}).last().click();
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  await page.waitForFunction(()=>orbitalGraphics.status().display.geometry?.[0]?.effects?.length===4);
  await page.keyboard.press('Escape');
  const shape=(await api('status')).display.geometry[0];
  assert.deepEqual(shape.effects.map(s=>s.effect),['color','width','opacity','label']);
  for(const s of shape.effects){
    assert.equal(s.unit,'ms');
    assert.deepEqual(s.inputMap,{[arc]:'@member','point:west':'point:east'});
  }
  return shape;
}
async function verify(t,comparison=false){
  const view=comparison?'globe':'map';
  const audit=await api('inspectGeometry',0,comparison?{comparison:0}:{});
  assert.equal(audit.time,t);
  const range=lib.ecfToLookAngles(fixed,lib.eciToEcf(stateAt(orbit,t,lib).position,lib.gstime(t/864e5+2440587.5))).rangeSat;
  const ms=range/299.792458,x=Math.min(1,Math.max(0,(ms-2)/2));
  const color='#'+[69+186*x,239-130*x,255-86*x].map(c=>Math.round(c).toString(16).padStart(2,'0')).join('');
  const width=8-6*x,alpha=.95-.30*x;
  assert.equal(audit.style.color,color);
  assert.ok(Math.abs(audit.steps[0].value-ms)<1e-7);
  await page.waitForFunction(({view,color,width,alpha})=>window.lineChecks.some(r=>
    r.view===view&&r.color===color&&Math.abs(r.width-width)<.0001&&Math.abs(r.alpha-alpha)<.0001),{view,color,width,alpha});
  console.log(view,t-project.start,{ms,color,width,alpha});
  return color;
}
async function saveImage(name,comparison=false){
  const [download]=await Promise.all([page.waitForEvent('download'),page.evaluate(async({comparison})=>{
    const options={format:'png',width:880,height:540,annotations:true,fit:'crop'};
    window.tiles=[];
    const blob=await (comparison?orbitalGraphics.captureComparison(0,options):orbitalGraphics.capture(options));
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:'link.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  },{comparison})]);
  await download.saveAs(dir+'/'+name+'.png');
  if(comparison){
    const tiles=await page.evaluate(()=>window.tiles.filter(([w,h])=>w>=880&&h>=540));
    assert.ok(tiles.length>0);
    const [w,h]=tiles[0];
    assert.ok(w>=880&&h>=540);
    const coverage=new Uint8Array(880*540);
    for(const [width,height,x,y,a,b] of tiles){
      assert.equal(width,w);assert.equal(height,h);
      const left=x-Math.floor((w-880)/2),top=y-Math.floor((h-540)/2);
      for(let row=Math.max(0,top);row<Math.min(540,top+b);row++)
        coverage.fill(1,row*880+Math.max(0,left),row*880+Math.min(880,left+a));
    }
    assert.ok(coverage.every(x=>x===1));
    console.log('Native render tiles [frame w,h,x,y,w,h]',tiles);
  }
}
async function movie(file){
  await open(file);
  const shape=(await api('status')).display.geometry[0];
  // Preserve the GUI's data effects, adjusting width for the smaller pane.
  Object.assign(shape.effects.find(s=>s.effect==='width'),{min:3,max:1});
  const time=project.start;
  await api('openComparison',{source:'saved',viewId:'surface',mode:'fixed',time,fps:4,
    layers:{track:false},display:{geometry:[shape],legendVisible:false,markerScale:.7,blocks:[]}});
  const [fileEvent,result]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const width=864,height=512,fps=6;
    window.lineChecks=[];
    const movie=await orbitalGraphics.captureComparison(0,{format:'webm',width,height,fps,step:10,duration:180,annotations:true,fit:'crop',shots:[]});
    const strokes=window.lineChecks.filter(s=>s.w>=width&&s.view==='globe');
    const url=URL.createObjectURL(movie),v=document.createElement('video');v.muted=true;
    Object.assign(document.createElement('a'),{href:url,download:'link.webm'}).click();
    try{
      await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=()=>reject(Error(v.error.message));v.src=url;});
      const c=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true}),frames=[];
      for(let i=0;i<19;i++){
        await new Promise((resolve,reject)=>{v.onseeked=resolve;v.onerror=()=>reject(Error(v.error.message));v.currentTime=(i+.25)/fps;});
        c.drawImage(v,0,0);
        const data=c.getImageData(0,0,width,height).data;
        let sum=0,count=0;
        for(let j=0;j<data.length;j+=4)if(data[j+2]>145&&data[j+2]-data[j]>18&&data[j+1]>95){
          count++;sum=(sum*31+j)|0;
        }
        frames.push([count,sum]);
      }
      return {duration:v.duration,strokes,frames};
    }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
  })]);
  await fileEvent.saveAs(dir+'/Survey-link.webm');
  assert.ok(Math.abs(result.duration-19/6)<.002);
  assert.equal(new Set(result.frames.map(r=>r[1])).size,19);
  assert.ok(result.frames.every(r=>r[0]>50));
  let maxError=0;
  for(let i=0;i<19;i++){
    const t=time+i*10000;
    const ms=lib.ecfToLookAngles(fixed,lib.eciToEcf(stateAt(orbit,t,lib).position,lib.gstime(t/864e5+2440587.5))).rangeSat/299.792458;
    const x=Math.min(1,Math.max(0,(ms-2)/2));
    const color='#'+[69+186*x,239-130*x,255-86*x].map(c=>Math.round(c).toString(16).padStart(2,'0')).join('');
    const stroke=result.strokes[i];assert.equal(stroke.color,color);
    maxError=Math.max(maxError,Math.abs(stroke.width/stroke.factor-(3-2*x)),Math.abs(stroke.alpha-(.95-.30*x)));
  }
  console.log('Movie',result.duration,'s · decoded frame counts',result.frames.map(r=>r[0]),'max stroke error',maxError);
  assert.ok(maxError<.0001);
  assert.equal((await api('inspectGeometry',0,{comparison:0})).time,time);
  await api('closeComparison',0);
}
async function seams(){
  await open({name:'tiles.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(project,{includePrivate:true}))});
  for(const id of ['main','surface']){
    const pane=await api('openComparison',{source:'saved',viewId:id,mode:'fixed',time:project.start,fps:2,bindings:null,
      layers:{track:false,satellites:false,locations:false,clouds:false},display:{geometry:[],blocks:[],paths:[],legendVisible:false}});
    const result=await page.evaluate(async()=>{
      async function render(factor){
        window.tiles=[];
        const blob=await orbitalGraphics.captureComparison(0,{format:'png',width:480*factor,height:300*factor,fit:'crop',annotations:false});
        const tiles=window.tiles.filter(([w,h])=>w>=480*factor&&h>=300*factor);
        const image=await createImageBitmap(blob),c=new OffscreenCanvas(480,300).getContext('2d');
        c.drawImage(image,0,0,480,300);image.close();
        return {tiles,data:c.getImageData(0,0,480,300).data};
      }
      const small=await render(1),large=await render(2);
      const [w,h,x,y,a,b]=large.tiles[0];
      const right=(x+a-(w-960)/2)/2,bottom=(y+b-(h-600)/2)/2;
      let count=0,total=0,edges=0,diff=0,bright=0,black=0;
      for(let j=0;j<300;j++)for(let i=0;i<480;i++){
        const offset=(j*480+i)*4;
        const seam=Math.abs(i-right)<=2||Math.abs(j-bottom)<=2;
        for(let k=0;k<3;k++){
          const error=Math.abs(small.data[offset+k]-large.data[offset+k]);
          total+=error;count++;
          if(seam){diff+=error;edges++;}
          if(large.data[offset+k]>35)bright++;
        }
        if(seam&&large.data[offset+2]<=10&&small.data[offset+2]>25)black++;
      }
      return {single:small.tiles.length,native:large.tiles.length,edges,black,bright,mean:total/count,seam:diff/edges};
    });
    console.log(pane.camera.view,'absolute channel errors on a 0–255 scale',result);
    assert.equal(result.single,1);
    assert.ok(result.native>=4&&result.edges>3000&&result.bright>100);
    assert.ok(result.mean<3&&result.seam<4&&result.black<5);
    await api('closeComparison',0);
  }
}
async function devices(){
  const inputMap={[arc]:'@member','point:west':'point:east'};
  const s={id:'survey-light-time',unit:'ms',inputMap,low:2,high:4};
  const camera={kind:'device',origin:'camera',statusTint:false,color:'#fc5183',effects:[{...s,effect:'label'},{...s,effect:'width',min:4,max:6}]};
  const relay={kind:'device',origin:'relay',width:4,effects:[{id:'west-pass',effect:'highlight',to:'#34efbb'}]};
  const dish={kind:'device',origin:'dish',effects:[{id:'high-angle',effect:'visible',inputMap},{...s,effect:'opacity',min:50,max:100}]};
  map.display.geometry=[camera,dish,relay];map.display.legendVisible=false;
  await open({name:'equipment.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(project,{includePrivate:true}))});
  await page.waitForFunction(()=>['#fc5183','#34efbb'].every(c=>window.lineChecks.some(r=>r.view==='map'&&r.color===c)));
  assert.equal((await api('inspectGeometry',1)).enabled,false);
  const sample=await api('inspectGeometry',0);
  assert.ok(Math.abs(sample.style.width-5.08124333)<1e-6);
  await saveImage('link-instruments');
  const time=project.start+60000;
  const cp=await api('openComparison',{source:'saved',viewId:'main',mode:'fixed',time,fps:3,bindings:null,
    layers:{track:false,satellites:false,locations:false},display:{geometry:[dish],blocks:[],paths:[],legendVisible:false}});
  assert.equal(cp.camera.view,'globe');
  const audit=await api('inspectGeometry',0,{comparison:0});
  assert.ok(audit.enabled&&Math.abs(audit.style.opacity-53.62989)<.0001);
  assert.equal((await api('inspectGeometry',1)).enabled,false);
  await saveImage('link-pattern',true);
  // Freeze both camera and time. Reuse the mesh and change only its opacity.
  const result=await page.evaluate(async dish=>{
    const pixels=async opacity=>{
      const shape=structuredClone(dish);
      if(opacity!=null)Object.assign(shape.effects[1],{min:opacity,max:opacity});
      await orbitalGraphics.styleComparison(0,{display:{geometry:[shape]}});
      const blob=await orbitalGraphics.captureComparison(0,{format:'png',width:440,height:300,fit:'crop',annotations:false});
      const image=await createImageBitmap(blob),ctx=new OffscreenCanvas(440,300).getContext('2d');
      ctx.drawImage(image,0,0);image.close();
      return ctx.getImageData(0,0,440,300).data;
    };
    const off=await pixels(0),full=await pixels(100),mid=await pixels(null),offAgain=await pixels(0);
    let changed=0,between=0,residual=0;
    for(let i=0;i<off.length;i+=4){
      const diff=v=>Math.max(...[0,1,2].map(j=>Math.abs(v[i+j]-off[i+j])));
      const delta=diff(full);
      if(delta>35){
        changed++;
        if(diff(mid)>5&&diff(mid)<delta-4)between++;
        if(diff(offAgain)>10)residual++;
      }
    }
    return {changed,between,residual};
  },dish);
  console.log('Same-instant antenna pixels',result);
  assert.ok(result.changed>30&&result.between>result.changed*.4&&result.residual<result.changed*.1);
  await api('closeComparison',0);
}
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.setDefaultTimeout(13000);
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  const group=process.env.ORBITAL_EXPORT_GROUP;
  await page.setViewportSize(group==='movie'?{width:960,height:700}:group?{width:840,height:560}:{width:960,height:620});
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype,stroke=proto.stroke;
    const drawImage=proto.drawImage;
    proto.drawImage=function(source,...args){
      if(window.tiles&&this.canvas.closest('.sd-scene')&&args.length===8&&source instanceof HTMLCanvasElement&&source!==this.canvas)
        window.tiles.push([this.canvas.width,this.canvas.height,...args.slice(4)]);
      return drawImage.call(this,source,...args);
    };
    window.lineChecks=[];
    proto.stroke=function(...args){
      const view=this.canvas.classList.contains('of-paths')?'map':this.canvas.closest('.sd-scene')?'globe':'';
      if(view&&this.lineWidth>2&&this.lineCap==='round'){
        const {width:w,clientWidth,clientHeight}=this.canvas;
        window.lineChecks.push({view,color:this.strokeStyle,width:this.lineWidth,alpha:this.globalAlpha,w,
          factor:Math.max(864/clientWidth,512/clientHeight)});
        if(window.lineChecks.length>150)window.lineChecks.shift();
      }
      return stroke.apply(this,args);
    };
  });
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const file=dir+'/Survey-link.json';
  if(group==='seams')await seams();
  else if(group==='movie')await movie(file);
  else if(group==='devices')await devices();
  else if(group==='reopen'){
    await open(file);
    await page.waitForFunction(()=>orbitalGraphics.status()?.display?.geometry?.[0]?.effects?.length===4);
    await verify(project.start);
  }else{
    await review(file);
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors.slice(0,2),await page?.evaluate(()=>window.lineChecks?.slice(-4)).catch(()=>{}));
  await page?.screenshot({path:dir+'/link-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
async function review(file){
  await open({name:'link.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(project,{includePrivate:true}))});
  const shape=await configure();
  const legend=page.locator('#studio > .of-readouts .sd-bindings');
  await legend.getByText(/width · West/).waitFor();
  const first=await verify(project.start);
  await saveImage('link-map');
  await page.locator('#st-time').press('End');
  await page.waitForFunction(t=>orbitalGraphics.status().time===t,project.end);
  assert.notEqual(await verify(project.end),first);
  await page.evaluate(()=>window.lineChecks.length=0);
  await page.locator('#st-time').press('Home');
  await page.waitForFunction(t=>orbitalGraphics.status().time===t,project.start);
  assert.equal(await verify(project.start),first);
  const time=project.start+60000;
  const cp=await api('openComparison',{source:'saved',viewId:'main',mode:'fixed',time,fps:4,bindings:null,
    layers:{track:false},display:{geometry:[shape],blocks:[],paths:[],markerScale:.65,legendVisible:false}});
  assert.equal(cp.camera.view,'globe');
  await verify(time,true);
  await saveImage('link-globe',true);
  await api('closeComparison',0);
  await page.locator('#st-files').click();
  await page.locator('#st-inspect input[type=checkbox]').check();
  const [doc]=await Promise.all([page.waitForEvent('download'),page.locator('#st-export').click()]);
  await doc.saveAs(file);
  assert.deepEqual(importScenario(await readFile(file,'utf8')).workspace.views.find(v=>v.id==='surface').display.geometry[0],shape);
}
