import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-path-effects';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1120,height:720});page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  const shot=name=>page.screenshot({path:dir+'/Channel-'+name+'.png'});
  const l=s=>page.locator(s),form=l('#st-window');
  const choose=(scope,key)=>scope.locator('[name="'+key+'"]');
  const click=(root,text)=>root.getByRole('button',{name:text,exact:true}).click();
  const arc='sat:3000000403';
  async function complete(n,label){
    const until=Date.now()+13000;
    let frame;
    do{
      frame=await page.evaluate(async ({n,label})=>{
        const {partial,status}=await orbitalGraphics.pathEvents({includeStatus:true});
        const effects=orbitalGraphics.status().display.paths[0]?.effects??[];
        const east=effects[2]?.whenMap?.['point:west']==='point:east';
        if(partial||status.targets!==3||!status.pagesDrawn||effects.length!==n||east!==(label==='east'))return {status};
        if(!label)return {ready:true,status};
        const canvas=[...document.querySelectorAll('canvas.of-paths')].find(c=>c.clientWidth&&c.width>1);
        if(!canvas)return {status};
        const c=canvas.getContext('2d');
        let total=0,accent=0,background=0;
        for(let y=0;y<canvas.height;y+=16){
          const bytes=c.getImageData(0,y,canvas.width,Math.min(canvas.height-y,16)).data;
          for(let i=0;i<bytes.length;i+=4)if(bytes[i+3]>70){
            total++;
            if(bytes[i]>245&&bytes[i+1]<75&&bytes[i+2]>175)accent++;
            if(bytes[i+1]>150&&bytes[i+2]<170)background++;
          }
        }
        return {ready:true,status,pixels:{total,accent,background}};
      },{n,label});
      if(frame.ready)return frame;
      await page.waitForTimeout(50);
    }while(Date.now()<until);
    throw Error(JSON.stringify(frame.status));
  }
  async function measure(label){
    const {status,pixels}=await complete(3,label);
    console.log(label,JSON.stringify({...pixels,pages:status.pagesDrawn,targets:status.targets}));
    assert.ok(pixels.total>300&&pixels.accent>60&&pixels.background>60);
    await shot(label);
    return pixels;
  }
  await page.goto(server.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
  await chooser.setFiles(fileURLToPath(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url)));
  await complete(0);
  await l('button[data-view="surface"]').click();await l('#world-map').waitFor();
  await complete(0);
  await l('#st-views').click();
  await form.locator('summary').filter({hasText:'Propagated paths'}).click();
  await choose(form,'path-highlight').selectOption('');
  await choose(form,'path-dash').selectOption('solid');
  const area=form.locator('.of-path-effects');
  await area.locator('summary').first().click();
  const rows=area.locator('.of-block'),row=rows.last(),input=key=>choose(row,'path-effect-'+key);
  const set=async values=>{for(const [key,v] of Object.entries(values))await input(key).fill(String(v));};
  const mapMember=async (label,key)=>{
    await row.locator('summary').filter({hasText:label}).click();
    await input(key+'-'+arc).selectOption('@member');
  };
  await click(area,'＋ Add path effect');
  await input('id').selectOption('survey-light-time');
  await mapMember('Source inputs','input');
  await input('unit').selectOption('ms');
  assert.equal(+await input('high').inputValue(),1000);
  await set({low:1,high:6,min:12,max:1.5});
  await input('ramp').selectOption('smooth');
  await input('max').evaluate(n=>n.scrollIntoView({block:'center'}));await shot('settings');
  await click(row,'Duplicate effect');
  await input('effect').selectOption('opacity');
  await set({min:100,max:35});
  await click(row,'Move up');
  assert.equal(await choose(rows.first(),'path-effect-effect').inputValue(),'opacity');
  await click(area,'＋ Add path effect');
  await input('effect').selectOption('color');
  await input('id').selectOption('@latitude');
  await set({from:'#ff32cc',to:'#ff32cc'});
  await input('when').selectOption('high-pass');
  await mapMember('Event inputs','event');
  await click(form,'Apply view');
  const west=await measure('map');
  const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('High pass detail',orbitalGraphics.status(),['paths']));
  assert.equal(preset.display.paths[0].effects[0].inputMap[arc],'@member');
  assert.equal(preset.display.paths[0].effects[2].whenMap[arc],'@member');
  await writeFile(dir+'/Channel.display.json',JSON.stringify(preset,null,2));
  const legend=l('#studio>.of-readouts .sd-bindings');
  const labels=[];
  do{
    const result=await legend.evaluate(n=>({lines:[...n.children].filter(r=>r.tagName!=='NAV').map(r=>r.textContent),
      next:!!n.querySelector('nav button:last-child:enabled'),overflow:n.scrollHeight-n.clientHeight}));
    assert.ok(result.overflow<=1&&result.lines.length&&!labels.includes(result.lines[0]));
    labels.push(...result.lines);
    if(!result.next)break;
    await click(legend,'Next');
  }while(true);
  for(const effect of ['Stroke width','Opacity','Stroke color'])assert.ok(labels.some(x=>x.includes(effect)),effect);
  console.log('Legends',labels.slice(-3));
  await shot('legend');
  await l('#st-views').click();
  await form.locator('summary').filter({hasText:'Propagated paths'}).click();
  await area.locator('summary').first().click();
  await row.locator('summary').filter({hasText:'Event inputs'}).click();
  assert.equal(await input('event-'+arc).inputValue(),'@member');
  await input('event-point:west').selectOption('point:east');
  await click(form,'Apply view');
  const east=await measure('east');
  assert.notEqual(west.accent,east.accent);
  await l('button[data-view="main"]').click();await l('#world-map').waitFor({state:'hidden'});
  await l('#st-views').click();
  const library=form.locator('.of-presets');
  await library.locator('summary').first().click();
  const [json]=await Promise.all([page.waitForEvent('filechooser'),click(library,'Open JSON')]);
  await json.setFiles(dir+'/Channel.display.json');
  await library.getByText(/Opened High pass detail/).waitFor();
  await click(library,'Load into draft');
  await library.getByText(/Draft updated/).waitFor();
  await click(form,'Apply view');
  await measure('globe');
  await l('#st-files').click();await l('#st-inspect input[type=checkbox]').check();
  const [file]=await Promise.all([page.waitForEvent('download'),l('#st-export').click()]);
  await file.saveAs(dir+'/Channel-survey.json');
  const p=JSON.parse(await readFile(dir+'/Channel-survey.json','utf8')).project;
  const [globe,map]=p.workspace.views.map(v=>v.display.paths[0].effects);
  assert.deepEqual(globe,preset.display.paths[0].effects);
  assert.equal(map[2].whenMap['point:west'],'point:east');
  assert.deepEqual(errors,[]);
}catch(e){
  console.log('Page errors',errors.slice(0,3));await page?.screenshot({path:dir+'/Channel-error.png'}).catch(()=>{});throw e;
}finally{await browser?.close();await server.close();}
