import {chromium} from 'playwright-core';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {start} from '../server.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {guardGraphics} from './guard-graphics.mjs';

export async function session(file,tag,run){
  guardGraphics(file);
  const dir=process.env.ORBITAL_TEST_OUTPUT||'output/Cohesion/current';
  await mkdir(dir,{recursive:true});
  const server=await start({port:0,offline:true,host:'127.0.0.1',preloadCatalog:false});
  let browser,page;
  const errors=[],posts=[],dialogs=[],daySources=[];
  const path=name=>join(dir,tag+'-'+name);
  const save=(name,value)=>writeFile(path(name),typeof value==='string'?value:JSON.stringify(value,null,2));
  const read=name=>readFile(path(name),'utf8');
  const l=s=>page.locator(s),click=s=>l(s).click();
  const button=(s,name)=>l(s).getByRole('button',{name,exact:true}).click();
  const snap=async name=>{await page.waitForTimeout(150);await page.screenshot({path:path(name+'.png')});};
  const fill=async (s,data)=>{for(const [k,v] of Object.entries(data))await l(s+' [name="'+k+'"]').fill(String(v));};
  const choose=(s,key,value)=>l(s+' [name="'+key+'"]').selectOption(value);
  async function menu(group,item){
    await click('[data-menu="'+group+'"]');
    await l('.sd-popup').getByRole('menuitem',{name:item}).click();
  }
  async function download(name,action){
    const [file]=await Promise.all([page.waitForEvent('download'),action()]);
    await file.saveAs(path(name));
    return read(name);
  }
  async function project(name){
    await click('#st-files');
    await l('#st-inspect input[type=checkbox]').check();
    return JSON.parse(await download(name,()=>click('#st-export'))).project;
  }
  async function load(name){
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('#st-import')]);
    await chooser.setFiles(join(dir,name));
    await l('#st-insert').waitFor();
    await lowMemory();
  }
  async function blank(name,start,end){
    await fill('#st-create',{name,start,epoch:start,end});
    await click('#st-create [type=submit]');
    await l('#st-insert').waitFor();
    await lowMemory();
  }
  async function lowMemory(){
    await menu('Utilities',/Computation/);
    await choose('#sd-compute','parallel','never');
    await fill('#sd-compute',{totalWorkers:1,scratchMiB:4,cacheMiB:8,stateCache:1024});
    await click('#cp-apply');
    if(await l('#sd-compute').isVisible())await page.keyboard.press('Escape');
    console.log('Local execution · one worker, 4 MiB scratch, 8 MiB checkpoints');
  }
  async function record(){
    await menu('Utilities',/Console/i);await button('#st-inspect','Record');
    await l('#st-script[data-recording]').waitFor({state:'attached'});
  }
  async function finish(name='commands.json'){
    await click('#sd-recording');
    await button('#st-inspect','End');
    assert.ok(!await l('#sd-recording').isVisible());
    await button('#st-inspect','Use edits');
    const doc=JSON.parse(await l('#st-source').inputValue());
    assert.ok(doc.commands.length);
    await save(name,doc);
    console.log('Replay',doc.commands.map(c=>c.action+' '+(c.changes?.map(x=>x.scope).join(',')||'')).join(' | '));
    return doc;
  }
  async function script(doc,{check=true}={}){
    await menu('Utilities',/Console/i);
    await l('#st-source').fill(JSON.stringify(doc,null,2));
    if(check){
      await button('#st-inspect','Check');
      await l('.se-status').filter({hasText:/Ready/}).waitFor({timeout:20000});
    }
    await click('#st-execute');
  }
  async function preview(host,name,label='Show script'){
    await button(host,label);
    const dialog='dialog.se-preview';
    await button(dialog,'Check');
    await l(dialog+' [role=status]').filter({hasText:/Checked \d+ command/}).waitFor({timeout:18000});
    const program=JSON.parse(await l(dialog+' textarea').inputValue());
    await save(name+'.json',program);await snap(name);
    await page.keyboard.press('Escape');
    return program;
  }
  async function vehicle(spec,setup){
    await click('#st-insert');await click('#st-vehicle');
    const {sourceType='circular',propagator='j2',attitude='lvlh',model,...fields}=spec;
    for(const [k,v] of Object.entries({sourceType,propagator,attitude}))await choose('#mission',k,v);
    if(model)await choose('#mission','model',{label:model});
    await fill('#mission',fields);
    await setup?.();
    await click('#vehicle-add');
    await l('#st-edit-vehicle').waitFor({timeout:18000});
  }
  async function site(label,latitude,longitude){
    await click('#st-insert');await click('#st-location');
    await fill('#st-location-form',{label,latitude,longitude});
    await click('#st-location-form [type=submit]');
    await l('#st-edit-location').waitFor();
  }
  try{
    browser=await chromium.launch(launchOptions);
    page=await livePage(browser);
    page.setDefaultTimeout(10500);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.url().endsWith('/orbit-assets/earth-day-mobile.jpg'))daySources.push(r.resourceType());});
    page.on('dialog',d=>{dialogs.push(d.message());return d.dismiss();});
    page.on('request',r=>{if(!['GET','HEAD'].includes(r.method())||r.url().includes('/api/studio-study'))posts.push(r.method()+' '+new URL(r.url()).pathname);});
    await page.setViewportSize({width:1160,height:720});
    await page.goto(server.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
    await l('#st-create').waitFor({timeout:30000});
    await run({dir,page,path,l,click,button,snap,fill,choose,menu,download,project,blank,load,lowMemory,record,finish,script,preview,vehicle,site,save,read,dialogs,daySources});
    assert.deepEqual(posts,[]);assert.deepEqual(errors,[]);assert.deepEqual(dialogs,[]);
  }catch(e){
    await snap('failure').catch(()=>{});
    console.error(errors,posts,dialogs,(await l('.se-status,#st-status,.sd-warning,.sd-popup:visible').allTextContents().catch(()=>[])).join(' ').slice(-450));
    throw e;
  }finally{await browser?.close();await server.close();}
}
