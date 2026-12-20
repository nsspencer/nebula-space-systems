import {session} from './cohesion-session.mjs';
import assert from 'node:assert/strict';

await session(import.meta.url,'views',async({load,record,l,click,menu,fill,choose,preview,snap,button,finish,project,page})=>{
  await load('fleet-project.json');await record();
  const form='#st-window',frame=()=>l('#globe-eci').getAttribute('aria-pressed');
  await click('#st-views');
  const initial=await frame();
  await choose(form,'frame',initial==='true'?'ecef':'eci');
  await fill(form,{name:'Fleet orbit review'});
  const code=await preview(form,'globe');
  assert.equal(await frame(),initial,'Preview moved the active camera');
  await button(form,'Apply view');await l('#st-add-map').waitFor();
  await page.waitForFunction(original=>document.querySelector('#globe-eci').getAttribute('aria-pressed')!==original,initial);
  await snap('orbit');await click('#st-add-map');await fill(form,{name:'Operations map'});
  await l(form).getByLabel('Latitude / longitude grid',{exact:true}).check();
  const map=await preview(form,'map');
  await button(form,'Add window');
  await l('#st-remove-view').waitFor();
  await snap('map-result');
  await click('#st-remove-view');
  await l('#st-remove-view').waitFor({state:'detached'});
  await menu('Edit',/^Undo/);await l('#sd-recording').filter({hasText:/2/}).waitFor();
  const doc=await finish();const p=await project('project.json');
  assert.deepEqual(doc.commands,[code.commands[0],map.commands[0]]);
  assert.deepEqual(p.workspace.views.map(v=>v.name),['Fleet orbit review','Operations map']);
  assert.equal(p.workspace.views[1].layers.grid,true);assert.equal(p.workspace.activeView,map.commands[0].spec.activeView);
  console.log('Checked and recorded frame change and new map. Undo restored the removed view.');
});
