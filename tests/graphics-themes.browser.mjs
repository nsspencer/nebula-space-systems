// Run source and destination in separate guarded processes. The exported
// JSON is the only shared state between their two browser profiles.
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
const source=process.env.ORBITAL_EXPORT_GROUP!=='destination';
const workbench=process.env.ORBITAL_EXPORT_GROUP==='workbench';
const mapping=process.env.ORBITAL_EXPORT_GROUP==='mapping';
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-themes';
await mkdir(dir,{recursive:true});
const path=dir+'/Survey.markers.json';
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.setDefaultTimeout(7500);
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.setViewportSize(mapping?{width:960,height:640}:{width:1210,height:790});
  const l=s=>page.locator(s),pane=l('#sd-graphics');
  const shot=name=>page.screenshot({path:dir+'/theme-'+name+'.png'});
  const click=name=>pane.getByRole('button',{name,exact:true}).click();
  const field=id=>pane.locator('[name="'+id+'"]');
  async function open(){
    await l('[data-menu=View]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/Graphics manager/}).click();
    await field('graphicSearch').waitFor();
  }
  async function load(){
    await click('Themes');
    const [dialog]=await Promise.all([page.waitForEvent('filechooser'),click('Open theme…')]);
    await dialog.setFiles(path);
    await field('theme-group-survey').waitFor();
    if(!source){
      await field('theme-group-survey').selectOption('fleet');
      await field('theme-window-main').selectOption('main');
    }
  }
  async function stage(){
    await click('Load into draft');
    await pane.locator('.gm-notice').filter({hasText:'Loaded Survey'}).waitFor({timeout:2500});
  }
  await page.goto(server.url+'/?graphicsApi=1&earthMemory=compact&'+(source?'mode=analysis':'studio=aurora'),{waitUntil:'domcontentloaded'});
  if(source){
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
    const fixture=fileURLToPath(new URL('../output/Graphics-manager/Survey-'+(workbench?'light-time':'effects')+'.json',import.meta.url));
    if(mapping){
      const data=JSON.parse(await readFile(fixture,'utf8'));
      for(let i=0;i<105;i++)data.project.targets.push({label:'Remote station',latitude:i%81,longitude:i,heightKm:0,id:'remote-'+i});
      await picker.setFiles({name:'Stations.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    }else await picker.setFiles(fixture);
  }
  await globeReady(page);await open();
  if(mapping){
    await click('Themes');
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('Open theme…')]);
    const theme={format:'orbital-field-markers/1',name:'Remote styling',sections:['graphics'],views:[],
      labels:{'point:origin':'Remote station'},graphics:{'point:origin':{color:'#ee2277'}}};
    await chooser.setFiles({name:'Stations.markers.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(theme))});
    const target=field('theme-location-point:origin');
    assert.equal(await target.inputValue(),'');
    await pane.getByText(/Several matches/).waitFor();
    await target.fill('Remote station');
    const matches=pane.locator('.gm-references select');
    for(let i=0;i<3;i++)await click('Next matches');
    await matches.selectOption('point:remote-104');
    assert.equal(await target.inputValue(),'point:remote-104');
    await click('Load into draft');
    await pane.locator('.gm-notice').filter({hasText:'Loaded Remote styling'}).waitFor();
    await click('Apply graphics');await pane.waitFor({state:'hidden'});
    const result=await page.evaluate(async()=>[await orbitalGraphics.inspectMarker('point:remote-104'),await orbitalGraphics.inspectMarker('point:remote-0')]);
    assert.equal(result[0].style.color,'#ee2277');
    assert.notEqual(result[1].style.color,'#ee2277');
    console.log('Mapped one of 105 identically named stations by ID on the fourth results page.');
  }else if(workbench){
    await click('Themes');await field('themeName').fill('Signal delay');
    await field('themeWindow').selectOption('one');await field('themeTargets').selectOption('survey');
    for(const id of ['defaults','rules','graphics'])await field('theme-'+id).uncheck();
    const [saved]=await Promise.all([page.waitForEvent('download'),click('Export theme JSON')]);
    const file=dir+'/Signal-delay.markers.json';await saved.saveAs(file);
    const t=JSON.parse(await readFile(file,'utf8'));
    assert.equal(t.units.elevation,'°');assert.equal(t.units['survey-light-time'],'s');
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('Open theme…')]);
    await chooser.setFiles(file);
    const signal=field('theme-scalar-survey-light-time');
    await signal.selectOption('elevation');
    assert.equal(await pane.locator('.gm-references small.gm-error:visible').count(),2);
    await click('Load into draft');
    await pane.locator('.gm-notice.gm-error').filter({hasText:/Two theme inputs/}).waitFor();
    await signal.selectOption('survey-distance');await click('Load into draft');
    assert.equal(await pane.locator('.gm-references small.gm-error:visible').count(),0);
    await pane.locator('.gm-notice.gm-error').filter({hasText:/dimensions differ/}).waitFor();
    await signal.selectOption('survey-light-time');
    await field('theme-vehicle-sat:3000000403').selectOption('sat:3000000491');
    await click('Load into draft');
    await pane.locator('.gm-notice.gm-error').filter({hasText:/input of the driver/}).waitFor();
    await field('theme-vehicle-sat:3000000403').selectOption('sat:3000000403');
    await field('theme-event-west-pass').selectOption('west-pass-geometry');
    await field('theme-window-main').selectOption('surface');
    await shot('workbench');await click('Load into draft');
    await pane.locator('.gm-notice').filter({hasText:/Loaded Signal delay/}).waitFor();
    await click('Apply graphics');await pane.waitFor({state:'hidden'});
    await l('button[data-view="surface"]').click();await l('#world-map').waitFor();
    const values=await page.evaluate(async()=>{
      const api=orbitalGraphics,{time}=api.status();
      const view=await api.captureMarkerTheme('Review',{targets:['survey'],sections:['effects']});
      const members=await Promise.all([403,491,492].map(n=>api.inspectMarker('sat:'+(3000000000+n),{time})));
      return {members,events:view.views.map(v=>[v.id,v.bindings.survey.also[2].when])};
    });
    assert.deepEqual(values.events,[['main','west-pass'],['surface','west-pass-geometry']]);
    const times=values.members.map(m=>{
      const label=m.steps.find(s=>s.effect==='label'),gate=m.steps.find(s=>s.when==='west-pass-geometry');
      assert.equal(label.unit,'ms');assert.equal(label.memberInput,'sat:3000000403');
      assert.equal(typeof gate.gate,'boolean');assert.equal(gate.invert,true);
      assert.equal(gate.status,gate.gate?'outside gate':'applied');
      return label.value;
    });
    assert.equal(new Set(times).size,3);
    await page.getByRole('button',{name:'Timeline',exact:true}).first().click();
    await page.waitForFunction(values=>['Arc','Marlin','Cinder'].every((name,i)=>{
      const n=document.querySelector('.workspace-markers button[aria-label="'+name+'"]');
      return n&&!n.hidden&&n.textContent.endsWith(' · '+Number(values[i].toPrecision(5))+' ms');
    }),times);
    const callout=async()=>page.waitForFunction(()=>{
      const marker=document.querySelector('.workspace-markers button[aria-label="Marlin"]');
      if(!marker?.classList.contains('of-callout')||marker.firstElementChild.hidden)return false;
      const text=marker.firstElementChild.getBoundingClientRect();
      const panel=document.querySelector('#studio .of-readouts>.bottom-left').getBoundingClientRect();
      return text.bottom<=panel.top&&parseFloat(getComputedStyle(marker,'::after').width)>0;
    });
    await callout();
    console.log('Visible panels',await page.evaluate(()=>[...document.querySelectorAll('.workspace-markers,.of-readouts>div,#studio>aside,#studio>footer')].map(n=>{
      const {x,y,width,height}=n.getBoundingClientRect();return width?[n.id||n.className,...[x,y,width,height].map(Math.round)]:null;
    }).filter(Boolean)));
    const captions=await page.evaluate(()=>[...document.querySelectorAll('.workspace-markers button')].map(n=>{
      const {x,y,width:w}=n.getBoundingClientRect(),label=n.querySelector('span'),box=label?.getBoundingClientRect();
      return [n.getAttribute('aria-label'),Math.round(x+w/2),Math.round(y+w/2),label?.hidden?'hidden':[box?.x,box?.y,box?.width].map(Math.round)];
    }));
    console.log('Projected anchors and labels',captions);
    await shot('signal-map');
    async function changeReach(px){
      await l('#st-views').click();
      const search=l('#st-window .of-finder input');await search.fill('callout reach');await search.press('Enter');
      await l('#st-window [name=labelReach]').fill(String(px));
      await l('#st-window').getByRole('button',{name:'Apply view',exact:true}).click();
      await page.waitForFunction(px=>orbitalGraphics.status().display.labelReach===px,px);
    }
    await changeReach(0);
    await page.waitForFunction(()=>document.querySelector('.workspace-markers button[aria-label="Marlin"]>span')?.hidden);
    await changeReach(90);await callout();
    console.log('Workbench role, incompatible units, input rejection, mapped gate and per-member readouts verified.',values.events,times);
  }else if(source){
    await click('Presets');await click('New preset from preview');
    await field('presetName').fill('Polar watch');await field('size').fill('13');
    await field('color').fill('#7cf4da');
    await click('Rules');await field('graphicTarget').selectOption('survey');
    await field('ruleScope').selectOption('window');await click('Add rule');
    await field('graphicLink').selectOption({label:'Polar watch'});
    await click('Themes');await field('themeName').fill('Survey');
    await field('themeWindow').selectOption('one');await field('themeTargets').selectOption('survey');
    await field('theme-defaults').uncheck();await field('theme-graphics').uncheck();
    const [download]=await Promise.all([page.waitForEvent('download'),click('Export theme JSON')]);
    await download.saveAs(path);
    const t=JSON.parse(await readFile(path,'utf8'));
    assert.deepEqual(t.sections,['rules','effects']);assert.equal(t.views.length,1);
    assert.deepEqual(Object.keys(t.views[0].bindings),['survey']);
    assert.equal(t.views[0].bindings.survey.also[0].effect,'label');
    assert.equal(t.appearance.rules[0].preset,t.appearance.presets[0].id);
    console.log('Exported linked rule and two group effects from',t.views[0].id);
    await click('Presets');await field('presetName').fill('Local variant');await field('size').fill('19');
    await load();await stage();await click('Presets');
    assert.deepEqual(await field('graphicPreset').locator('option').allTextContents(),['Local variant','Polar watch']);
    assert.equal(await field('size').inputValue(),'19');
    await click('Rules');assert.equal(await field('graphicLink').locator('option:checked').innerText(),'Polar watch');
    await click('Cancel');console.log('Conflicting linked preset preserved. Canceled before commit.');
  }else{
    const verify=async changed=>page.waitForFunction(changed=>{
      const nodes=[...document.querySelectorAll('.workspace-markers button[aria-label^="Aurora"]')];
      const onScreen=nodes.filter(m=>!m.hidden);
      return nodes.length===3&&nodes.every(m=>m.style.getPropertyValue('--marker-size')===(changed?'13px':'7px'))&&
        onScreen.length>=2&&onScreen.every(m=>m.textContent.endsWith(' km')===changed);
    },changed);
    await load();await shot('destinations');await stage();await shot('preview');
    for(const name of ['Aurora 01','Aurora 02','Aurora 03']){
      await pane.locator('.gm-row button').filter({hasText:name}).click();
      assert.match(await pane.locator('.gm-sample strong').innerText(),/ km$/);
      assert.match(await pane.locator('.gm-source').first().innerText(),/Aurora fleet · Geodetic altitude/);
      assert.match(await pane.locator('.gm-source').nth(1).innerText(),/Polar watch/);
    }
    await pane.locator('.gm-trace button').last().click();
    assert.equal(await field('graphicDataTarget').inputValue(),'fleet');
    assert.equal(await field('effect-1').inputValue(),'label');
    await click('Edit object effects');
    assert.match(await field('graphicDataTarget').inputValue(),/^sat:/);
    await field('driver').selectOption('@latitude');await field('effect').selectOption('label');
    assert.match(await pane.locator('.gm-sample strong').innerText(),/ km · .* deg$/);
    await shot('trace');
    await click('Cancel');await verify(false);
    await open();await load();await stage();await click('Apply graphics');
    await pane.waitFor({state:'hidden'});await verify(true);
    await page.getByRole('button',{name:'Fold',exact:true}).click();await verify(true);
    await shot('applied');
    await page.keyboard.press('Control+z');await verify(false);
    await page.keyboard.press('Control+y');await verify(true);
    await l('#st-files').click();await l('#st-inspect input[type=checkbox]').check();
    const [project]=await Promise.all([page.waitForEvent('download'),l('#st-export').click()]);
    await project.saveAs(dir+'/Aurora-themed.json');
    const w=JSON.parse(await readFile(dir+'/Aurora-themed.json','utf8')).project.workspace;
    assert.equal(w.appearance.rules[0].target,'fleet');
    assert.equal(w.views.find(v=>v.id==='main').bindings.fleet.also[0].id,'@altitude');
    const p=JSON.parse(await readFile(dir+'/Aurora-themed.json','utf8')).project;
    const capture=await page.evaluate(async()=>orbitalGraphics.captureMarkerTheme('Review',{targets:['fleet'],sections:['effects']}));
    assert.equal(capture.labels.fleet,'Aurora fleet');assert.equal(capture.views[0].bindings.fleet.id,'@altitude');
    const data=await page.evaluate(async p=>Promise.all(p.records.map(r=>orbitalGraphics.inspectMarker('sat:'+r[0],{time:p.start}))),
      {start:p.start,records:p.records.map(r=>[r[0]])});
    for(const r of data){
      assert.equal(r.style.size,13);assert.equal(r.steps.length,2);
      assert.equal(r.steps[0].unit,'km');assert.equal(r.steps[0].target,'fleet');assert.equal(r.sources.color,0);
      assert.equal(r.steps[1].value,r.steps[0].value);assert.match(r.style.suffix,/ km$/);
    }
    console.log('Source markers at epoch',data.map(d=>[d.id,d.style.color,d.style.suffix]));
    console.log('Survey → Aurora remap, Cancel, Apply, rendered markers, Undo, Redo and project export passed.');
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors,await page?.locator('.gm-notice,#st-status').allTextContents());
  await page?.screenshot({path:dir+'/theme-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
