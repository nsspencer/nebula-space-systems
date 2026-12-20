import {session} from './cohesion-session.mjs';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
await session(import.meta.url,'reopen',async({dir,load,script,l,snap,project,menu,click,button,page})=>{
  const prior=async name=>JSON.parse(await readFile(dir+'/'+name+'.json','utf8'));
  const original=(await prior('views-project')).project;
  await load('fleet-project.json');
  await script(await prior('views-commands'));
  await l('#studio button').filter({hasText:'Operations map'}).first().waitFor();
  const next=await project('map.json');
  assert.equal(next.workspace.activeView,original.workspace.activeView);
  for(const [index,expected] of original.workspace.views.entries()){
    const view=next.workspace.views[index];
    for(const key of ['name','display','layers','graphics'])assert.deepEqual(view[key],expected[key],key);
    assert.equal(view.camera.view,expected.camera.view);
    assert.equal(view.camera.inertial,expected.camera.inertial);
    if(view.camera.rotation)assert.ok(view.camera.rotation.every((v,i)=>Math.abs(v-expected.camera.rotation[i])<1e-10));
  }
  await snap('map');await l('#studio button').filter({hasText:'Fleet orbit review'}).first().click();
  await l('#globe-eci[aria-pressed="true"]').waitFor({state:'attached'});await snap('orbit');
  console.log('Replayed globe and map, matched camera frame, rotation, layers and display');
});
