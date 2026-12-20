import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {initial,controls,edit,start,end,at,site,sat,document} from './workspace-control-case.mjs';
const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/workspace-controls';
await mkdir(folder,{recursive:true});
const {client,page,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,900));
  revision=response.revision;
  return response.data;
};
const batch=(commands,mode='commit')=>call('of_commands',{mode,revision,document:document(commands)});
const inspect=async()=> (await batch([{action:'workspace'}],'inspect')).responses[0];
const menu=async(group,item)=>{
  await page.locator('[data-menu="'+group+'"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:item}).click();
};
async function chartCsv(){
  const head=page.locator('#st-plot .st-plot-head:visible').filter({hasText:'Quick range / Slow range'}).last();
  const [file]=await Promise.all([page.waitForEvent('download'),head.locator('[data-run-csv]').click()]);
  return readFile(await file.path(),'utf8');
}
async function sessionDesign(){
  const {id:job}=await call('of_design',{sources:[{id:'fast',request:{id:'quick'}},{id:'coarse',request:{id:'slow'}}],
    spec:{version:1,align:{mode:'exact'}}});
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
    const status=await call('of_job',{job});
    if(status.state==='complete')return call('of_results',{job,count:100});
    assert.equal(status.state,'running',JSON.stringify(status.error));
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  throw Error('Timed out waiting for report alignment.');
}
try{
  await connect();await call('of_status');
  await call('of_new',{revision,name:'Workspace flight review',start,end,epoch:start});
  await batch(initial);
  const baseline=await inspect(),before=revision;
  const command=edit(controls,{task:{mode:'save',name:'Review'}});
  const preview=await batch([command],'preview');
  assert.equal(preview.selected,site);
  assert.equal(preview.responses[0].desk.active,'rangePair');
  assert.equal(revision,before);
  assert.deepEqual(await inspect(),baseline);
  const invalid=await client.call('of_commands',{revision,mode:'commit',document:document([command,
    edit([{action:'overlay',key:'bad',reports:['quick','anglePlot']}])])});
  assert.equal(invalid.ok,false);
  assert.match(invalid.error.message,/matching Y units/);
  assert.deepEqual(await inspect(),baseline);
  await batch([command]);
  const prepared=await inspect();
  assert.deepEqual(prepared,preview.responses[0]);
  assert.equal(prepared.time,at);
  assert.equal(prepared.activeView,'paper');
  assert.deepEqual(prepared.desk.lanes,['vis']);
  assert.equal(prepared.views.find(v=>v.id==='main').graphics[site].visible,false);
  await call('of_history',{revision,direction:'undo'});assert.deepEqual(await inspect(),baseline);
  await call('of_history',{revision,direction:'redo'});assert.deepEqual(await inspect(),prepared);
  await batch([edit([{action:'closeOverlay',key:'rangePair'},{action:'unpin',ids:['vis']},{action:'focus',id:sat}])]);
  assert.equal((await inspect()).desk.open.length,0);
  await batch([{action:'configureWorkspace',spec:{task:{mode:'restore',name:'Review'}}}]);
  const restored=await inspect();
  assert.equal(restored.desk.selected,site);
  assert.deepEqual(restored.desk.open,prepared.desk.open);
  const joined=await sessionDesign();
  const matched=joined.rows.filter(r=>r['coarse.distance']!=null);
  assert.equal(matched.length,31,JSON.stringify(joined.rows.slice(0,2)));
  assert.ok(matched.every(r=>r.distance===r['coarse.distance']));
  // The agent has never touched the user's live viewer. The operator explicitly opens a copy.
  await page.locator('#of-pair [data-open]').click();
  await page.locator('#st-focus').waitFor();
  assert.equal(await page.locator('#st-rate').inputValue(),'24');
  assert.equal(await page.getByLabel('Time step in seconds').inputValue(),'15');
  assert.equal(await page.locator('#sd-toggle-time').getAttribute('aria-pressed'),'true');
  assert.match(await page.locator('.sd-lanes').innerText(),/Visibility/);
  assert.equal(await page.locator('.sd-lanes button[aria-pressed=true]').first().innerText(),'Visibility');
  const apiCsv=await chartCsv();
  assert.equal(apiCsv.trim().split(/\r?\n/).length,93);
  await page.locator('#st-focus').click();
  await menu('Analysis',/Overlay reports/);
  await page.locator('#sd-overlay [name=first]').selectOption('quick');
  await page.locator('#sd-overlay [name=second]').selectOption('slow');
  await page.locator('#sd-overlay').getByRole('button',{name:'Overlay',exact:true}).click();
  const manualCsv=await chartCsv();
  assert.equal(manualCsv,apiCsv);
  await page.getByRole('button',{name:'Step forward'}).click();
  await menu('Utilities',/Script console/);
  await page.locator('#st-source').fill(JSON.stringify(document([{action:'workspace'}])));
  await page.locator('#st-execute').click();
  const log=page.locator('#st-log');
  await log.filter({hasText:'"desk"'}).waitFor();
  const ui=JSON.parse(await log.innerText())[0];
  assert.equal(ui.time,at+15000);
  const centered=v=>v.views.find(w=>w.id==='paper').camera.map;
  assert.deepEqual(centered(ui),centered(prepared));
  assert.equal(ui.desk.open.filter(s=>s.overlayOf).length,2);
  assert.deepEqual(ui.desk.lanes,prepared.desk.lanes);
  // The operator moves from a static location to a live spacecraft at the
  // stepped epoch. The paired project independently computes the same pose.
  const satellitePreview=await batch([edit([{action:'seek',time:ui.time},{action:'focus',id:sat}])],'preview');
  const forecast=centered(satellitePreview.responses[0]);
  await page.locator('[data-key="'+sat+'"]').first().click();
  await page.locator('#st-focus').click();
  await menu('Utilities',/Script console/);
  await page.locator('#st-source').fill(JSON.stringify(document([{action:'workspace'}])));
  await page.locator('#st-execute').click();
  await log.filter({hasText:'"selected": "'+sat+'"'}).waitFor();
  const observed=centered(JSON.parse(await log.innerText())[0]);
  for(const key of ['x','y','zoom'])assert.ok(Math.abs(observed[key]-forecast[key])<1e-9,JSON.stringify({forecast,observed}));
  await page.locator('#st-source').fill(JSON.stringify(document([edit([{action:'playback',transport:'reverse',rate:1}])])));
  await page.locator('#st-execute').click();
  await page.locator('#st-play[title=Pause]').waitFor();
  await page.waitForFunction(t=>Number(document.querySelector('#st-time').value)<t,ui.time);
  await page.locator('#st-play').click();
  await page.locator('#st-play[title=Play]').waitFor();
  const reversed=Number(await page.locator('#st-time').inputValue());
  assert.ok(reversed<ui.time);
  assert.deepEqual(errors,[]);
  await writeFile(join(folder,'overlay.csv'),apiCsv);
  const evidence={previewUnchanged:true,failedBatch:invalid.error.message,undoRedo:true,taskRestored:true,
    mapPose:centered(ui),selection:ui.desk.selected,satellite:{forecast,observed},overlayCsvIdentical:true,overlayRows:92,matched:matched.length,
    aligned:joined.total,first:joined.rows.slice(0,2),time:at,stepped:ui.time,reversed,lanes:ui.desk.lanes,playback:ui.desk.playback};
  await writeFile(join(folder,'workspace.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log(evidence);
}finally{
  if(errors.length)console.error(errors.slice(0,4));
  await close();
}
