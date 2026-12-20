import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {exportScenario,importScenario,markerInheritance} from '../analysis.mjs';
guardGraphics(import.meta.url);

// Use the real saved constellation created by graphics-inheritance.browser.
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-inheritance';
await mkdir(dir,{recursive:true});
const group=process.env.ORBITAL_EXPORT_GROUP||'small',map=group.endsWith('-map'),dense=group.startsWith('pooled');
const prefix=dir+'/Marker-'+group;
const project=importScenario(await readFile(dir+'/Tern-constellation.json','utf8'));
const w=project.workspace,v=w.views[0],id='sat:'+project.records[4][0],hidden='sat:'+project.records[7][0];
Object.assign(v.layers,{track:false,trails:false,locations:false,clouds:false});
if(map){v.camera={view:'map'};v.name='Earth map';}
v.display={markerScale:1.25};
v.graphics[hidden]={visible:false,color:'#00ff00',size:40};
// A label-free override at the exact same ephemeris in each run.
w.graphics[id]={size:32,color:'#ff00ef',label:false};
if(dense){
  for(let i=0;i<186;i++)project.records.push([String(81001+i),'Relay '+(i+1),project.start,
    14.7,.001,52,180+Math.floor(i/31)*23,0,360*(i%31)/31,0,0,0,'payload','','LEO',['Test']]);
}
const source=exportScenario(project,{includePrivate:true});
const saved=importScenario(source);
function digest(p){
  const {graphics,appearance,views}=p.workspace;
  const rules={graphics,appearance,windows:views.map(v=>[v.id,v.graphics,v.layers.labels,v.display?.markerScale]),
    groups:p.lab.groups.map(g=>[g.id,g.members]),styles:p.records.map(r=>[r[0],markerInheritance(p,'sat:'+r[0]).style])};
  return createHash('sha256').update(JSON.stringify(rules)).digest('hex');
}
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
const errors=[];
let page,browser;
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1096,height:700});
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource'))errors.push(m.text());});
  const l=s=>page.locator(s);
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
  await chooser.setFiles({name:'Tern.json',mimeType:'application/json',buffer:Buffer.from(source)});
  await globeReady(page);
  if(map)await l('#world-map').waitFor();
  await l('.workspace-markers button.caption-only:visible').first().waitFor();
  for(const key of [id,hidden]){
    const info=await page.evaluate(k=>orbitalGraphics.inspectMarker(k),key);
    assert.deepEqual(info.style,markerInheritance(saved,key).style);
    assert.equal(await l('.workspace-markers button[data-id="'+key+'"]').count(),0);
  }
  const count=await l('.workspace-markers button').count();
  assert.ok(count<saved.records.length);
  console.log('Fleet',saved.records.length,'caption buttons',count);
  const bounds=await l('#orbit-canvas').boundingBox();
  const {width,height}=bounds;
  const capture=async(background,label)=>{
    const [file,stats]=await Promise.all([page.waitForEvent('download'),page.evaluate(async({width,height,background})=>{
      const blob=await orbitalGraphics.capture({format:'png',width:Math.round(width),height:Math.round(height),
        background,annotations:false,fit:'contain'});
      const image=await createImageBitmap(blob),c=new OffscreenCanvas(image.width,image.height).getContext('2d',{willReadFrequently:true});
      c.drawImage(image,0,0);image.close();
      let pink=0,green=0,x0=Infinity,x1=0,y0=Infinity,y1=0;
      for(let y=0;y<c.canvas.height;y+=16){
        const bytes=c.getImageData(0,y,c.canvas.width,16).data;
        for(let i=0;i<bytes.length;i+=4){
          const [r,g,b,a]=[bytes[i],bytes[i+1],bytes[i+2],bytes[i+3]];
          if(a<190)continue;
          if(r<20&&g>235&&b<20)green++;
          if(r<220||g>60||b<205)continue;
          const x=(i/4)%c.canvas.width,py=y+Math.floor(i/4/c.canvas.width);
          x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(py,y0);y1=Math.max(py,y1);pink++;
        }
      }
      const url=URL.createObjectURL(blob);
      Object.assign(document.createElement('a'),{download:'marker.png',href:url}).click();
      setTimeout(()=>URL.revokeObjectURL(url),500);
      return {pink,green,x:(x0+x1+1)/2,y:(y0+y1+1)/2,dx:x1-x0+1,dy:y1-y0+1};
    },{width,height,background})]);
    await file.saveAs(prefix+'-'+label+'.png');
    console.log(label,stats);
    assert.equal(stats.green,0);
    assert.ok(stats.pink>1000&&stats.pink<1290);
    assert.ok(Math.abs(stats.dx-40)<=4&&Math.abs(stats.dy-40)<=4);
    return stats;
  };
  const normal=await capture('scene','clean'),alpha=await capture('transparent','alpha');
  assert.ok(Math.hypot(normal.x-alpha.x,normal.y-alpha.y)<.8);
  await l('#st-files').click();await l('#st-inspect input[type=checkbox]').check();
  const [download]=await Promise.all([page.waitForEvent('download'),l('#st-export').click()]);
  await download.saveAs(prefix+'.json');
  const restored=importScenario(await readFile(prefix+'.json','utf8'));
  assert.equal(digest(restored),digest(saved));console.log('Restored graphics SHA-256',digest(restored));
  await page.evaluate(()=>document.addEventListener('studio-pick',e=>window.testPicked=e.detail[0],{once:true}));
  console.log('Edge click',await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.outerHTML.slice(0,150),
    {x:bounds.x+normal.x,y:bounds.y+normal.y+15}));
  await page.mouse.click(bounds.x+normal.x,bounds.y+normal.y+15);
  await page.waitForFunction(()=>window.testPicked!=null);
  await l('#st-graphics').waitFor();
  assert.equal('sat:'+await page.evaluate(()=>window.testPicked),id);
  await page.mouse.click(bounds.x+normal.x,bounds.y+normal.y+15,{button:'right'});
  await l('.sd-popup:visible').waitFor();
  assert.equal(await l('.sd-popup:visible').getAttribute('aria-label'),project.records[4][1]);
  if(group==='small-map')await page.screenshot({path:prefix+'-menu.png'});
  await page.keyboard.press('Escape');
  await l('#st-graphics').getByLabel('Show name').check();
  await l('#st-graphics [type=submit]').click();
  await l('.workspace-markers button[data-id="'+id+'"].caption-only').waitFor();
  const labeled=await capture('scene','labeled');
  assert.ok(Math.abs(normal.pink-labeled.pink)<30);
  await page.screenshot({path:prefix+'-screen.png'});
  if(group==='small-map'){
    const other=project.records[0];
    await l('#st-list [data-key="sat:'+other[0]+'"]').first().click();
    await l('#st-inspect h2').filter({hasText:other[1]}).first().waitFor();
    await page.evaluate(({id,time})=>orbitalGraphics.openComparison({source:'saved',viewId:'main',mode:'fixed',time,fps:3,
      name:'Relative scale',graphics:{[id]:{size:40,color:'#ff00a0',label:false}},
      layers:{labels:false},display:{markerScale:1.25}}),{id,time:project.start});
    await page.waitForFunction(async t=>(await orbitalGraphics.comparisons())[0]?.renderedTime===t,project.start);
    const pane=l('.sd-scene > canvas');
    const center=await pane.evaluate(canvas=>{
      const {width:w,height:h}=canvas,c=canvas.getContext('2d'),data=c.getImageData(0,0,w,h).data;
      let n=0,x=0,y=0;
      for(let i=0;i<data.length;i+=4)if(data[i]>237&&data[i+1]<24&&Math.abs(data[i+2]-160)<10){
        n++;x+=(i/4)%w+.5;y+=Math.floor(i/4/w)+.5;
      }
      const k=Math.max(w/canvas.clientWidth,h/canvas.clientHeight);
      return {x:canvas.clientWidth/2+(x/n-w/2)/k,y:canvas.clientHeight/2+(y/n-h/2)/k,pixels:n/(k*k)};
    });
    console.log('Comparison marker in CSS pixels',center);
    assert.ok(center.pixels>1700&&center.pixels<2050);
    await pane.click({position:{x:center.x,y:center.y+19}});
    await l('#st-inspect h2').filter({hasText:project.records[4][1]}).first().waitFor();
    const [primary,otherView]=await page.evaluate(async key=>[await orbitalGraphics.inspectMarker(key),
      await orbitalGraphics.inspectMarker(key,{comparison:0})],id);
    assert.equal(primary.style.size,32);assert.equal(otherView.style.size,40);
    assert.equal(primary.style.label,true);assert.equal(otherView.style.label,false);
    await page.screenshot({path:prefix+'-comparison.png'});
  }
  assert.deepEqual(errors,[]);
} catch(e){
  console.log(errors.slice(0,3));if(page)await page.screenshot({path:prefix+'-error.png'});throw e;
} finally{await browser?.close();await server.close();}
