import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';

guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-cartography';
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],counts={};
const l=s=>page.locator(s),button=(host,name)=>host.getByRole('button',{name,exact:true}).last().click();
const api=(method,...args)=>page.evaluate(([k,a])=>orbitalGraphics[k](...a),[method,args]);
const shot=name=>page.screenshot({path:dir+'/Pelican-'+name+'.png'});
const expand=async(host,name)=>{
  const summary=host.locator('summary').filter({hasText:name}).last();
  if(!await summary.evaluate(n=>n.parentNode.open))await summary.click();
};
async function capture(name,comparison,transparent=true,annotations=false){
  const [file,result]=await Promise.all([page.waitForEvent('download'),page.evaluate(async({comparison,transparent,annotations})=>{
    const settings={format:'png',background:transparent?'transparent':'scene',width:900,height:560,fit:comparison&&!transparent?'crop':'contain',annotations};
    const g=orbitalGraphics,blob=await(comparison?g.captureComparison(0,settings):g.capture(settings));
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:'Map.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    const b=await createImageBitmap(blob);
    const canvas=Object.assign(document.createElement('canvas'),{width:b.width,height:b.height});
    const c=canvas.getContext('2d',{willReadFrequently:true});c.drawImage(b,0,0);b.close();
    const p=c.getImageData(0,0,canvas.width,canvas.height).data;
    const out={grid:0,coasts:0,borders:0,states:0,ink:0};
    for(let i=0;i<p.length;i+=4){
      const r=p[i],g=p[i+1],b=p[i+2];
      if(p[i+3]<25)continue;
      out.ink++;
      if(r>180&&b>180&&g<80)out.grid++;
      if(g>180&&r<80&&b<80)out.coasts++;
      if(r>180&&g<80&&b<80)out.borders++;
      if(b>180&&r<80&&g<80)out.states++;
    }
    return out;
  },{comparison,transparent,annotations})]);
  await file.saveAs(dir+'/Pelican-'+name+'.png');
  console.log(name,result);return result;
}
const channels=['grid','coasts','borders','states'];
const ink=['#ff00ff','#00ff00','#ff0000','#0000ff'];
const field=(form,key)=>form.locator('[name="'+key+'"]').last();
const layout=()=>api('readouts',{comparison:0,waitForRender:true});
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:922,height:632});page.setDefaultTimeout(8500);
  page.on('pageerror',e=>errors.push(e.message));
  let release;
  const delayed=new Promise(resolve=>{release=resolve;});
  for(const key of ['coastlines','boundaries'])await page.route('**/orbit-assets/earth-'+key+'.json',async r=>{
    counts[key]=(counts[key]??0)+1;
    if(key==='coastlines')await delayed;
    await r.continue();
  });
  await page.goto(app.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  for(const [key,val] of Object.entries({name:'Pelican · Coastal survey',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'}))
    await field(l('#st-create'),key).fill(val);
  await l('#st-create [type=submit]').click();
  await l('#st-insert').click();await l('#st-vehicle').click();await button(l('#vehicle-presets'),'Low Earth');
  await l('#vehicle-form [name=vehicleName]').fill('Pelican');
  await l('.orbit-draft[data-state=ready]').waitFor();await l('#vehicle-add').click();
  await l('#st-list [data-key^="sat:"]').filter({hasText:'Pelican'}).first().waitFor();
  await l('#st-views').click();await l('#st-add-map').click();
  const form=l('#st-window');
  await field(form,'name').fill('Coastal survey');
  await expand(form,'2D map lines');
  await field(form,'gridSpacing').fill('15');await field(form,'gridLabels').check();
  for(const [i,k] of channels.entries()){
    await field(form,k+'Color').fill(ink[i]);await field(form,k+'Opacity').fill('100');
    await field(form,k+'Width').fill('1.6');
  }
  await field(form,'gridLabels').evaluate(n=>n.scrollIntoView({block:'center'}));await shot('styles');
  await button(form,'Add window');await l('#world-map').waitFor();
  await api('readouts',{waitForRender:true});
  const original=await api('status');
  assert.equal(original.display.gridSpacing,15);assert.equal(original.display.gridLabels,true);
  await l('#st-files').click();await l('#st-inspect input[type=checkbox]').check();
  const [project]=await Promise.all([page.waitForEvent('download'),l('#st-export').click()]);
  await project.saveAs(dir+'/Pelican-test-colors.json');
  const p=JSON.parse(await readFile(dir+'/Pelican-test-colors.json','utf8')).project;
  const view=p.workspace.views.find(v=>v.name==='Coastal survey');
  const pane=await api('openComparison',{source:'saved',viewId:view.id,mode:'fixed',time:p.start,display:{blocks:[],geometry:[],paths:[]},
    layers:{locations:false,satellites:false,track:false,clouds:false,night:false,labels:false},
    camera:{view:'map',map:{x:84/360,y:51/180,zoom:5}}});
  assert.equal(pane.layers.coasts,true);assert.equal(pane.display.gridSpacing,15);
  await l('.sd-scene').getByText(/Loading map lines/).waitFor();
  const aborted=await page.evaluate(async()=>{
    const ctrl=new AbortController();
    const capture=orbitalGraphics.capture({format:'png',width:300,height:220},{signal:ctrl.signal});
    setTimeout(()=>ctrl.abort(),30);
    try{await capture;return 'finished';}catch(error){return error.name;}
  });
  assert.equal(aborted,'AbortError');
  console.log('Primary capture canceled with coastline request pending');
  release();await layout();
  const four=await capture('primary-lines',false);
  for(const k of channels)assert.ok(four[k]>10,k);
  const fixed=await capture('paused',true);
  assert.ok(fixed.coasts>200);
  await button(page,'Comparison settings');
  const editor=l('.of-comparison-settings').last();
  await expand(editor,'Layers');
  await field(editor,'layer-coasts').uncheck();await field(editor,'layer-borders').uncheck();
  await field(editor,'layer-grid').uncheck();
  await expand(editor,'2D map lines');await button(editor,'Reset map lines');
  assert.equal(await field(editor,'gridSpacing').inputValue(),'30');
  await field(editor,'statesColor').fill('#0000ff');await field(editor,'statesOpacity').fill('100');await field(editor,'statesWidth').fill('1.6');
  await button(editor,'Apply');await editor.waitFor({state:'hidden'});await layout();
  const single=await capture('states',true);
  assert.ok(single.states>100);assert.equal(single.ink,single.states);
  const change=patch=>api('styleComparison',0,patch);
  const all=value=>Object.fromEntries(channels.map(k=>[k,value]));
  await change({layers:all(false)});await layout();
  assert.equal((await capture('empty',true)).ink,0);
  const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Coastal lines',orbitalGraphics.status(),['cartography']));
  await api('applyDisplayPreset',preset,{comparison:0});
  for(const k of channels){
    await change({layers:{...all(false),[k]:true}});await layout();
    const x=await capture('single-'+k,true);assert.ok(x[k]>100,k);
    for(const other of channels)if(other!==k)assert.equal(x[other],0);
  }
  await change({layers:{...all(false),grid:true},display:{gridOpacity:0,gridLabelSize:11,gridLabelColor:'#ff00ff'}});
  await layout();
  assert.equal((await capture('no-annotations',true)).ink,0);
  assert.ok((await capture('coordinates',true,true,true)).grid>100);
  const style={gridColor:'#c4dbef',gridSpacing:0,gridOpacity:38,gridWidth:.8,gridLabels:true,
    gridLabelColor:'#e0f2fe',gridLabelSize:10,gridLabelOpacity:95,
    bordersColor:'#ffc87c',bordersWidth:1,bordersOpacity:90,coastsColor:'#a8ebff',coastsOpacity:80,coastsWidth:.85,
    statesColor:'#eeeef5',statesOpacity:60,statesWidth:.65};
  await change({layers:all(true),display:{...style,gridLabelSize:6.5},camera:{view:'map',map:{x:84/360,y:51/180,zoom:5.8}}});await layout();
  await capture('regional',true,false,true);
  await change({camera:{view:'map',map:{x:.995,y:.20,zoom:8.2}}});await layout();
  await capture('dateline',true,false,true);
  const final=await api('status');
  assert.equal(final.display.gridColor,'#ff00ff');assert.equal(final.display.gridSpacing,15);
  assert.equal(counts.coastlines,1);assert.equal(counts.boundaries,1);
  console.log('Vector source requests',counts);
  await l('#st-views').click();await expand(form,'2D map lines');
  for(const [k,v] of Object.entries(style)){
    if(typeof v==='boolean')await field(form,k).setChecked(v);
    else await field(form,k).fill(String(v));
  }
  await button(form,'Apply view');await api('readouts',{waitForRender:true});
  const palette=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Coastal survey',orbitalGraphics.status(),['cartography']));
  assert.equal(palette.display.gridSpacing,0);
  await writeFile(dir+'/Pelican.display.json',JSON.stringify(palette,null,2));
  await shot('comparison');
  await api('closeComparison',0);
  await capture('global',false,false,true);
  await l('#st-files').click();await l('#st-inspect input[type=checkbox]').check();
  const [saved]=await Promise.all([page.waitForEvent('download'),l('#st-export').click()]);
  await saved.saveAs(dir+'/Pelican.json');
  const clean=JSON.parse(await readFile(dir+'/Pelican.json','utf8')).project;
  const display=clean.workspace.views.find(v=>v.name==='Coastal survey').display;
  for(const [k,v] of Object.entries(style))assert.equal(display[k],v,k);
  assert.deepEqual(errors,[]);
}catch(e){
  console.log(errors.slice(0,3));await shot('error').catch(()=>{});throw e;
}finally{await browser?.close();await app.close();}
